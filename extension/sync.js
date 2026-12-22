// Keeps two copies of the game equal. Each player simulates their own
// character; boxes and levers belong to whoever touched them last.
FBWG.Sync = class {
  // These follow from the other bodies, so both copies work them out alone.
  static DERIVED = ["platform", "pusher", "timedpusher", "lightpusher"];

  epoch = 0; // increases every time a level starts
  peerReady = -1;
  stats = { frames: 0, late: 0, snaps: 0 };

  constructor(game, isHost, send) {
    Object.assign(this, { game, isHost, send });
    game.state.onStateChange.add(this.onState, this);
    setInterval(() => {
      this.tryFollow();
      this.sharePause();
    }, 100);
  }

  get level() {
    return this.game.state.states.level;
  }

  // ---- Connection ----

  connected() {
    this.online = true;
    this.clock = new FBWG.PlaybackClock();
    if (!this.isHost) return;
    // Joining halfway is not supported: restart so both begin together.
    if (this.running) this.level.retry();
    else if (this.game.state.current === "level") this.announce();
  }

  disconnected() {
    this.online = false;
    this.releaseStart();
  }

  receive(m) {
    switch (m.k) {
      case "state": return this.onSnapshot(m);
      case "level": return this.onLevel(m);
      case "menu": return void (m.e >= this.epoch && (this.follow = { menu: true, e: m.e }));
      case "ready":
        this.peerReady = Math.max(this.peerReady, m.e);
        return this.releaseStart();
      case "pause": return this.onPause(m);
    }
    if (m.e !== this.epoch || !this.running) return;
    if (m.k === "gem") this.takeGem(m.i, this.remote);
    if (m.k === "die") this.remoteKill();
    if (m.k === "win") this.finish();
  }

  // ---- Level changes ----

  onState(current) {
    this.running = false;
    if (current === "level") {
      const follow = this.follow;
      this.follow = null;
      this.epoch = follow?.file ? follow.e : this.epoch + 1;
      const level = this.level;
      const start = level.startLevel;
      level.startLevel = () => this.onLoaded(level, start);
      if (!follow?.file) setTimeout(() => this.announce());
    } else if (current === "levelMenu") {
      if (!this.follow?.menu) this.send({ k: "menu", e: this.epoch });
      this.follow = null;
    }
  }

  announce() {
    this.send({ k: "level", e: this.epoch, file: this.level.levelData.filename });
    if (this.pendingStart) this.send({ k: "ready", e: this.epoch });
  }

  onLevel({ e, file }) {
    const conflict = e === this.epoch && !this.isHost && file !== this.level?.levelData?.filename;
    if (e > this.epoch || conflict) this.follow = { e, file };
  }

  // The other player changed screen: go there as soon as the game allows it.
  tryFollow() {
    const { game, follow, level } = this;
    if (!follow) return;
    const current = game.state.current;
    if (current === "boot" || current === "load") return;
    if (current === "level" && !this.running && !this.pendingStart) return; // loading
    if (follow.menu) {
      if (current === "level" || current === "endGame") level.quit();
      else this.follow = null;
      return;
    }
    if (follow.started) return;
    const temples = game.progress.get("temples");
    const temple = temples.find((t) => t.levels.some((l) => l.filename === follow.file));
    if (!temple) return;
    const data = temple.levels.find((l) => l.filename === follow.file);
    follow.started = true;
    this.pendingStart = null;
    game.currentTemple ??= temple;
    if (current === "level" || current === "endGame") {
      level.levelData = data;
      level.retry();
    } else {
      game.menuMusic?.stop();
      game.state.add("level", requirejs("States/Level/Level"));
      game.state.fade("level", true, false, data);
    }
  }

  // Wait until both players have loaded the level.
  onLoaded(level, start) {
    this.pendingStart = () => {
      this.attach(level);
      start();
    };
    this.send({ k: "ready", e: this.epoch });
    this.releaseStart();
  }

  releaseStart() {
    if (!this.pendingStart || (this.online && this.peerReady < this.epoch)) return;
    const start = this.pendingStart;
    this.pendingStart = null;
    start();
  }

  get canPause() {
    return this.running && !this.level.ended;
  }

  // Polled because Phaser's onResume signal does not always arrive.
  sharePause() {
    if (!this.canPause || this.game.paused === this.paused) return;
    this.paused = this.game.paused;
    this.send({ k: "pause", e: this.epoch, paused: this.paused });
  }

  onPause({ e, paused }) {
    if (e !== this.epoch || !this.canPause) return;
    this.paused = paused;
    if (this.game.paused !== paused) this.level.togglePause();
  }

  // ---- Hooks into a loaded level ----

  attach(level) {
    this.running = true;
    this.paused = false;
    this.local = this.isHost ? level.pers1 : level.pers2;
    this.remote = this.isHost ? level.pers2 : level.pers1;
    this.track = new FBWG.Track();
    if (!this.online) return;

    this.setupControls();
    this.remote.body.data.SetGravityScale(0);
    this.objects = level.objects
      .filter((o) => o.body?.data?.GetType() === box2d.b2BodyType.b2_dynamicBody)
      .filter((o) => !FBWG.Sync.DERIVED.includes(o.options.type))
      .map((o) => ({ body: o.body.data, mine: this.isHost, version: 0, track: new FBWG.Track() }));

    // Each player decides about their own diamonds and death.
    this.gems = level.game.layers.underGround.children.filter((c) => c.grabbed);
    this.gems.forEach((gem, i) => {
      gem.take = gem.grabbed;
      gem.grabbed = (character) => {
        if (character !== this.local) return;
        this.takeGem(i, character);
        this.send({ k: "gem", e: this.epoch, i });
      };
    });
    const kill = this.local.kill;
    this.local.kill = () => {
      if (!this.local.dying) this.send({ k: "die", e: this.epoch });
      kill();
    };
    this.remoteKill = this.remote.kill;
    this.remote.kill = () => {};

    // The host decides when both have reached the doors.
    const animate = level.animateFinish;
    this.finish = () => {
      level.ended = true;
      level.game.physics.box2d.paused = true;
      animate();
    };
    level.animateFinish = () => {
      if (this.isHost) {
        this.send({ k: "win", e: this.epoch });
        return animate();
      }
      level.ended = false;
      level.game.physics.box2d.paused = false;
    };

    const physics = level.game.physics.box2d;
    const step = physics.update;
    physics.update = () => {
      if (physics.paused) return;
      const dt = Math.min(0.04, this.game.time.elapsed / 1000);
      if (dt > 0) this.beforeStep(dt);
      step.call(physics);
      this.afterStep();
    };
  }

  // You can use the arrows or A/W/D, whichever character you are.
  setupControls() {
    const { keyboard } = this.game.input;
    const either = (own, ...codes) => {
      const keys = [own, ...codes.map((c) => keyboard.addKey(c))];
      return { get isDown() { return keys.some((k) => k.isDown); } };
    };
    const K = Phaser.Keyboard;
    const mine = this.local.cursors;
    mine.left = either(mine.left, K.LEFT, K.A);
    mine.right = either(mine.right, K.RIGHT, K.D);
    mine.up = either(mine.up, K.UP, K.W);
    for (const key of ["left", "right", "up"]) this.remote.cursors[key] = { isDown: false };
  }

  takeGem(i, character) {
    const gem = this.gems[i];
    if (gem.taken) return;
    gem.taken = true;
    gem.take(character);
  }

  // ---- Every frame ----

  beforeStep(dt) {
    if (this.clock?.offset === undefined) return;
    // Aim at where the body must be once this step is done.
    const t = this.clock.time(performance.now());
    const goal = this.track.at(t);
    if (goal) {
      const { cursors, body } = this.remote;
      const pressed = this.online && goal.late < 300 ? goal.keys : 0;
      cursors.left.isDown = !!(pressed & 1);
      cursors.right.isDown = !!(pressed & 2);
      cursors.up.isDown = !!(pressed & 4);
      this.stats.frames++;
      if (goal.late > 0) this.stats.late++;
      this.drive(body.data, goal, dt);
    }
    for (const object of this.objects) {
      if (object.mine) continue;
      const target = object.track.at(t);
      if (target) this.place(object.body, target);
    }
  }

  // Moves a body with velocity, so that it still pushes what is in its way.
  drive(body, goal, dt) {
    const now = body.GetPosition();
    const [dx, dy] = [goal.x - now.x, goal.y - now.y];
    body.m_force.SetZero();
    if (Math.hypot(dx, dy) > 1.5) {
      this.stats.snaps++;
      body.SetTransformXYRadians(goal.x, goal.y, body.GetAngle());
      body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
      body.SetAwake(true);
    } else {
      body.SetLinearVelocity(new box2d.b2Vec2(dx / dt, dy / dt));
    }
  }

  place(body, goal) {
    const now = body.GetPosition();
    const error = Math.hypot(goal.x - now.x, goal.y - now.y) + Math.abs(goal.a - body.GetAngle());
    if (error < 0.005) return;
    body.SetTransformXYRadians(goal.x, goal.y, goal.a);
    body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
    body.SetAngularVelocity(0);
    body.SetAwake(true);
  }

  afterStep() {
    if (!this.online) return;
    const mine = FBWG.touching(this.local.body.data);
    const theirs = FBWG.touching(this.remote.body.data);
    const o = [];
    this.objects.forEach((object, i) => {
      const { body } = object;
      if (!object.mine && mine.has(body) && !theirs.has(body)) {
        object.mine = true;
        object.version++;
      }
      if (object.mine) o.push([i, object.version, ...FBWG.pose(body)]);
    });
    const { left, right, up } = this.local.cursors;
    const keys = left.isDown * 1 + right.isDown * 2 + up.isDown * 4;
    const c = FBWG.pose(this.local.body.data);
    this.send({ k: "state", e: this.epoch, t: performance.now(), keys, c, o });
  }

  onSnapshot({ e, t, keys, c, o }) {
    this.clock.onPacket(t, performance.now());
    if (e !== this.epoch || !this.running || !this.objects) return;
    const [x, y, a, vx, vy] = c;
    this.track.add({ t, keys, x, y, a, vx, vy });
    for (const [i, version, x, y, a, vx, vy] of o) {
      const object = this.objects[i];
      if (version < object.version) continue;
      if (object.mine) {
        if (version === object.version && this.isHost) continue; // host wins ties
        object.mine = false;
        object.track = new FBWG.Track();
      }
      object.version = version;
      object.track.add({ t, x, y, a, vx, vy });
    }
  }
};

FBWG.pose = (body) => {
  const [p, v] = [body.GetPosition(), body.GetLinearVelocity()];
  return [p.x, p.y, body.GetAngle(), v.x, v.y].map((n) => Math.round(n * 1000) / 1000);
};

FBWG.touching = (body) => {
  const bodies = new Set();
  for (let edge = body.GetContactList(); edge; edge = edge.next)
    if (edge.contact.IsTouching()) bodies.add(edge.other);
  return bodies;
};
