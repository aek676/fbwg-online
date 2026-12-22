import type { Body, Character, Device, Diamond, Game, Key, Level, LevelData } from "./game.ts";
import { PlaybackClock, type Pose, Track } from "./playback.ts";

/** Index, version and pose of an object. */
type ObjectState = [index: number, version: number, pose: Pose];

export type Message =
  | { k: "state"; round: number; time: number; keys: number; pose: Pose; objects: ObjectState[] }
  | { k: "level"; round: number; file: string }
  | { k: "pause"; round: number; paused: boolean }
  | { k: "diamond"; round: number; index: number }
  | { k: "menu" | "ready" | "death" | "finish"; round: number };

interface SharedObject {
  body: Body;
  mine: boolean;
  version: number; // increases with every change of owner
  track: Track;
}

interface SharedDiamond {
  taken: boolean;
  take(character: Character): void;
}

/** A screen the other player moved to, and we still have to. */
interface Destination {
  round: number;
  file?: string; // the menu if missing
  started?: boolean;
}

/** These follow from the other bodies, so both copies work them out alone. */
const DERIVED_DEVICES = ["platform", "pusher", "timedpusher", "lightpusher"];
const SNAP_DISTANCE = 1.5;

/**
 * Keeps two copies of the game equal. Each player simulates their own
 * character; boxes and levers belong to whoever touched them last.
 */
export class Sync {
  round = 0; // increases every time a level starts
  online = false;
  running = false;
  clock = new PlaybackClock();
  stats = { frames: 0, late: 0, snaps: 0 };
  diamonds: SharedDiamond[] = [];
  local!: Character;
  private remote!: Character;
  private objects: SharedObject[] = [];
  private track = new Track();
  private peerReady = -1;
  private paused = false;
  private destination: Destination | undefined;
  private pendingStart: (() => void) | undefined;
  private killRemote = () => {};
  private finish = () => {};

  constructor(
    private game: Game,
    readonly isHost: boolean,
    private send: (message: Message) => void,
  ) {
    game.state.onStateChange.add((current) => this.onScreen(current));
    setInterval(() => {
      this.goToDestination();
      this.sharePause();
    }, 100);
  }

  private get level(): Level {
    return this.game.state.states.level;
  }

  // ---- Connection ----

  connected() {
    this.online = true;
    this.clock = new PlaybackClock();
    if (!this.isHost) return;
    const { current, fading } = this.game.state;
    // Joining halfway is not supported: restart so both begin together.
    if (!this.running && current === "level") this.announceLevel();
    else if (this.running && !fading) this.restart(this.level.levelData);
  }

  disconnected() {
    this.online = false;
    this.startIfReady();
  }

  receive(message: Message) {
    const { round } = message;
    const current = round === this.round && this.running;
    switch (message.k) {
      case "state":
        this.clock.onPacket(message.time, performance.now());
        if (current) this.applyState(message);
        break;
      case "level":
        this.onRemoteLevel(round, message.file);
        break;
      case "menu":
        if (round >= this.round) this.destination = { round };
        break;
      case "ready":
        this.peerReady = Math.max(this.peerReady, round);
        this.startIfReady();
        break;
      case "pause":
        if (current) this.applyPause(message.paused);
        break;
      case "diamond":
        if (current) this.takeDiamond(message.index, this.remote);
        break;
      case "death":
        if (current) this.killRemote();
        break;
      case "finish":
        if (current) this.finish();
        break;
    }
  }

  // ---- Level changes ----

  private onScreen(current: string) {
    const destination = this.destination;
    this.running = false;
    if (current === "level") {
      const following = destination?.file !== undefined;
      this.round = following ? destination.round : this.round + 1;
      const level = this.level;
      const start = level.startLevel;
      level.startLevel = () => this.onLevelLoaded(level, start);
      if (!following) setTimeout(() => this.announceLevel()); // levelData is not set yet
      // This may be a level we chose before knowing about the destination.
      if (!following || destination.started) this.destination = undefined;
    } else if (current === "levelMenu") {
      if (!destination) this.send({ k: "menu", round: this.round });
      if (destination?.file === undefined) this.destination = undefined;
    }
  }

  private announceLevel() {
    this.send({ k: "level", round: this.round, file: this.level.levelData.filename });
    if (this.pendingStart) this.send({ k: "ready", round: this.round });
  }

  private onRemoteLevel(round: number, file: string) {
    // Both chose a level at once: the host wins.
    const conflict =
      round === this.round && !this.isHost && file !== this.level?.levelData?.filename;
    if (round > this.round || conflict) this.destination = { round, file };
  }

  /** Follows the other player as soon as the game allows it. */
  private goToDestination() {
    const { game, destination } = this;
    const { current, fading } = game.state;
    if (!destination || fading || current === "boot" || current === "load") return;
    if (current === "level" && !this.running && !this.pendingStart) return; // loading
    const inLevel = current === "level" || current === "endGame";

    if (destination.file === undefined) {
      if (inLevel) {
        this.cancelMusic();
        this.level.quit();
      } else this.destination = undefined;
      return;
    }
    if (destination.started) return;
    const temples = game.progress?.get("temples") ?? [];
    for (const temple of temples) {
      const data = temple.levels.find((level) => level.filename === destination.file);
      if (!data) continue;
      destination.started = true;
      this.pendingStart = undefined;
      game.currentTemple ??= temple;
      if (inLevel) this.restart(data);
      else {
        game.menuMusic?.stop();
        game.state.add("level", requirejs("States/Level/Level"));
        game.state.fade("level", true, false, data);
      }
      return;
    }
  }

  private restart(data: LevelData) {
    this.cancelMusic();
    this.level.levelData = data;
    this.level.retry();
  }

  /** The game hangs if the music of a level finishes loading after leaving it. */
  private cancelMusic() {
    this.game.sound.setDecodedCallback([], () => {});
  }

  private onLevelLoaded(level: Level, start: () => void) {
    this.pendingStart = () => {
      this.attach(level);
      start();
    };
    if (this.destination) return; // about to leave this level
    this.send({ k: "ready", round: this.round });
    this.startIfReady();
  }

  private startIfReady() {
    if (this.online && this.peerReady < this.round) return;
    const start = this.pendingStart;
    this.pendingStart = undefined;
    start?.();
  }

  // ---- Pause ----

  private get canPause() {
    // While fading, the level on screen is already replaced by one not yet started.
    return this.running && !this.game.state.fading && !this.level.ended;
  }

  /** Polled because Phaser's onResume signal does not always arrive. */
  private sharePause() {
    if (!this.canPause || this.game.paused === this.paused) return;
    this.paused = this.game.paused;
    this.send({ k: "pause", round: this.round, paused: this.paused });
  }

  private applyPause(paused: boolean) {
    if (!this.canPause) return;
    this.paused = paused;
    if (this.game.paused !== paused) this.level.togglePause();
  }

  // ---- Hooks into a loaded level ----

  private attach(level: Level) {
    this.running = true;
    this.paused = false;
    this.local = this.isHost ? level.pers1 : level.pers2;
    this.remote = this.isHost ? level.pers2 : level.pers1;
    this.track = new Track();
    if (!this.online) return;

    this.setupControls();
    this.remote.body.data.SetGravityScale(0);
    this.objects = level.objects.flatMap((device) => this.shareDevice(device));
    this.diamonds = this.game.layers.underGround.children
      .filter((child): child is Diamond => child.grabbed !== undefined)
      .map((diamond, index) => this.shareDiamond(diamond, index));
    this.shareDeath();
    this.shareFinish(level);

    const physics = this.game.physics.box2d;
    const step = physics.update;
    physics.update = () => {
      if (physics.paused) return;
      const dt = Math.min(0.04, this.game.time.elapsed / 1000);
      if (dt > 0) this.beforeStep(dt);
      step.call(physics);
      this.afterStep();
    };
  }

  /** You can use the arrows or A/W/D, whichever character you are. */
  private setupControls() {
    const { keyboard } = this.game.input;
    const anyOf = (own: Key, ...codes: number[]): Key => {
      const keys = [own, ...codes.map((code) => keyboard.addKey(code))];
      return {
        get isDown() {
          return keys.some((key) => key.isDown);
        },
      };
    };
    const { left, right, up } = this.local.cursors;
    const { LEFT, RIGHT, UP, A, D, W } = Phaser.Keyboard;
    this.local.cursors.left = anyOf(left, LEFT, A);
    this.local.cursors.right = anyOf(right, RIGHT, D);
    this.local.cursors.up = anyOf(up, UP, W);
    this.pressRemoteKeys(0);
  }

  private pressRemoteKeys(keys: number) {
    const { cursors } = this.remote;
    cursors.left = { isDown: (keys & 1) !== 0 };
    cursors.right = { isDown: (keys & 2) !== 0 };
    cursors.up = { isDown: (keys & 4) !== 0 };
  }

  private shareDevice(device: Device): SharedObject[] {
    const body = device.body?.data;
    if (body?.GetType() !== box2d.b2BodyType.b2_dynamicBody) return [];
    if (DERIVED_DEVICES.includes(device.options.type)) return [];
    return [{ body, mine: this.isHost, version: 0, track: new Track() }];
  }

  // Each player decides about their own diamonds and death.

  private shareDiamond(diamond: Diamond, index: number): SharedDiamond {
    const take = diamond.grabbed;
    diamond.grabbed = (character) => {
      if (character !== this.local) return;
      this.takeDiamond(index, character);
      this.send({ k: "diamond", round: this.round, index });
    };
    return { taken: false, take };
  }

  private takeDiamond(index: number, character: Character) {
    const diamond = this.diamonds[index];
    if (!diamond || diamond.taken) return;
    diamond.taken = true;
    diamond.take(character);
  }

  private shareDeath() {
    const { local, remote } = this;
    const kill = local.kill;
    local.kill = () => {
      if (!local.dying) this.send({ k: "death", round: this.round });
      kill();
    };
    this.killRemote = remote.kill;
    remote.kill = () => {};
  }

  /** The host decides when both have reached the doors. */
  private shareFinish(level: Level) {
    const physics = this.game.physics.box2d;
    const animate = level.animateFinish;
    this.finish = () => {
      level.ended = true;
      physics.paused = true;
      animate();
    };
    level.animateFinish = () => {
      if (this.isHost) {
        this.send({ k: "finish", round: this.round });
        animate();
      } else {
        level.ended = false;
        physics.paused = false;
      }
    };
  }

  // ---- Every frame ----

  private beforeStep(dt: number) {
    const time = this.clock.time(performance.now());
    if (time === undefined) return;
    const goal = this.track.at(time);
    if (goal) {
      this.pressRemoteKeys(this.online && goal.late < 300 ? goal.keys : 0);
      this.stats.frames++;
      if (goal.late > 0) this.stats.late++;
      this.drive(this.remote.body.data, goal, dt);
    }
    for (const object of this.objects) {
      const target = object.mine ? undefined : object.track.at(time);
      if (target) place(object.body, target);
    }
  }

  /** Moves a body with velocity, so that it still pushes what is in its way. */
  private drive(body: Body, goal: Pose, dt: number) {
    const now = body.GetPosition();
    const [dx, dy] = [goal.x - now.x, goal.y - now.y];
    body.m_force.SetZero();
    if (Math.hypot(dx, dy) > SNAP_DISTANCE) {
      this.stats.snaps++;
      body.SetTransformXYRadians(goal.x, goal.y, body.GetAngle());
      body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
      body.SetAwake(true);
    } else {
      body.SetLinearVelocity(new box2d.b2Vec2(dx / dt, dy / dt));
    }
  }

  private afterStep() {
    if (!this.online) return;
    const mine = touching(this.local.body.data);
    const theirs = touching(this.remote.body.data);
    const objects: ObjectState[] = [];
    this.objects.forEach((object, index) => {
      const { body } = object;
      if (!object.mine && mine.has(body) && !theirs.has(body)) {
        object.mine = true;
        object.version++;
      }
      if (object.mine) objects.push([index, object.version, poseOf(body)]);
    });
    const { left, right, up } = this.local.cursors;
    const keys = Number(left.isDown) + Number(right.isDown) * 2 + Number(up.isDown) * 4;
    const pose = poseOf(this.local.body.data);
    this.send({ k: "state", round: this.round, time: performance.now(), keys, pose, objects });
  }

  private applyState({ time, keys, pose, objects }: Extract<Message, { k: "state" }>) {
    this.track.add({ time, keys, ...pose });
    for (const [index, version, pose] of objects) {
      const object = this.objects[index];
      if (!object || version < object.version) continue;
      if (object.mine) {
        if (version === object.version && this.isHost) continue; // the host wins ties
        object.mine = false;
        object.track = new Track();
      }
      object.version = version;
      object.track.add({ time, keys: 0, ...pose });
    }
  }
}

function place(body: Body, goal: Pose) {
  const now = body.GetPosition();
  const error = Math.hypot(goal.x - now.x, goal.y - now.y) + Math.abs(goal.angle - body.GetAngle());
  if (error < 0.005) return;
  body.SetTransformXYRadians(goal.x, goal.y, goal.angle);
  body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
  body.SetAngularVelocity(0);
  body.SetAwake(true);
}

function poseOf(body: Body): Pose {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const { x, y } = body.GetPosition();
  const velocity = body.GetLinearVelocity();
  return {
    x: round(x),
    y: round(y),
    angle: round(body.GetAngle()),
    vx: round(velocity.x),
    vy: round(velocity.y),
  };
}

function touching(body: Body): Set<Body> {
  const bodies = new Set<Body>();
  for (let edge = body.GetContactList(); edge; edge = edge.next)
    if (edge.contact.IsTouching()) bodies.add(edge.other);
  return bodies;
}
