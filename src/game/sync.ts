import { PlaybackClock } from "../net/clock.ts";
import { SharedObjects } from "../net/objects.ts";
import type { GameEvent, Pose, Snapshot } from "../net/protocol.ts";
import { Rounds } from "../net/rounds.ts";
import { Track } from "../net/track.ts";
import type { Transport, TransportListener } from "../net/transport.ts";
import type { Body, Character, Device, Diamond, Game, Key, Level, LevelData } from "./types.ts";

interface SharedDiamond {
  taken: boolean;
  take(character: Character): void;
}

/** A moving part of a device. The parts of one device change owner together. */
interface Part {
  body: Body;
  siblings: Body[]; // all the parts of the device, this one too
}

/** These follow from the other bodies, so both copies work them out alone. */
const DERIVED_DEVICES = ["pusher", "timedpusher", "lightpusher"];
const SNAP_DISTANCE = 1.5;
const STUCK_DISTANCE = 0.1;
const STUCK_TIME = 0.3; // seconds

/**
 * Keeps two copies of the game equal. Each player simulates their own
 * character; boxes and levers belong to whoever touched them last.
 */
export class Sync implements TransportListener {
  running = false;
  clock = new PlaybackClock();
  stats = { frames: 0, late: 0, snaps: 0 };
  diamonds: SharedDiamond[] = [];
  local!: Character;
  private remote!: Character;
  private rounds: Rounds;
  private shared: { parts: Part[]; owners: SharedObjects } | undefined;
  private track = new Track();
  private goal: Pose | undefined; // where the remote character had to be in the last frame
  private stuck = 0; // seconds that something has kept it from getting there
  private paused = false;
  private killRemote = () => {};
  private finish = () => {};

  constructor(
    private game: Game,
    readonly isHost: boolean,
    private transport: Transport,
  ) {
    this.rounds = new Rounds(isHost, (event) => transport.sendEvent(event));
    game.state.onStateChange.add((current) => this.onScreen(current));
    setInterval(() => {
      this.goToDestination();
      this.sharePause();
    }, 100);
  }

  get online() {
    return this.rounds.online;
  }

  get round() {
    return this.rounds.round;
  }

  private get level(): Level {
    return this.game.state.states.level;
  }

  // ---- Connection ----

  onConnect() {
    this.clock = new PlaybackClock();
    const { current, fading } = this.game.state;
    const loading = current === "level" && !this.running;
    const level = loading ? "loading" : fading ? "changing" : this.running ? "running" : "none";
    if (this.rounds.connect(level)) this.restart(this.level.levelData);
  }

  onDisconnect() {
    this.shared = undefined; // nobody left to own them
    this.rounds.disconnect();
  }

  onSnapshot({ round, time, keys, pose, objects }: Snapshot) {
    this.clock.onPacket(time, performance.now());
    if (round !== this.round || !this.running) return;
    this.track.add({ time, keys, ...pose });
    this.shared?.owners.receive(time, objects);
  }

  onEvent(event: GameEvent) {
    if (event.type === "level" || event.type === "menu" || event.type === "ready") {
      this.rounds.receive(event);
      return;
    }
    if (event.round !== this.round || !this.running) return;
    switch (event.type) {
      case "pause":
        this.applyPause(event.paused);
        break;
      case "diamond":
        this.takeDiamond(event.index, this.remote);
        break;
      case "death":
        this.killRemote();
        break;
      case "finish":
        this.finish();
        break;
    }
  }

  // ---- Level changes ----

  private onScreen(current: string) {
    this.running = false;
    if (current === "level") {
      const following = this.rounds.openLevel();
      const level = this.level;
      const start = level.startLevel;
      level.startLevel = () =>
        this.rounds.loaded(() => {
          this.attach(level);
          start();
        });
      // levelData is not set yet.
      if (!following) setTimeout(() => this.rounds.announce(this.level.levelData.filename));
    } else if (current === "levelMenu") {
      this.rounds.openMenu();
    }
  }

  /** Follows the other player as soon as the game allows it. */
  private goToDestination() {
    const { game, rounds } = this;
    const { destination } = rounds;
    const { current, fading } = game.state;
    // While fading, a level cannot be left and another fade is ignored: wait.
    if (!destination || destination.following || fading) return;
    if (current === "boot" || current === "load") return;
    if (current === "level" && !this.running && !rounds.waiting) return; // loading
    const inLevel = current === "level" || current === "endGame";

    if (destination.file === undefined) {
      if (inLevel) {
        this.cancelMusic();
        this.level.quit();
      } else rounds.destination = undefined;
      return;
    }
    const temples = game.progress?.get("temples") ?? [];
    for (const temple of temples) {
      const data = temple.levels.find((level) => level.filename === destination.file);
      if (!data) continue;
      rounds.follow();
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

  // ---- Pause ----

  private get canPause() {
    // While fading, the level on screen is already replaced by one not yet started.
    return this.running && !this.game.state.fading && !this.level.ended;
  }

  /** Polled because Phaser's onResume signal does not always arrive. */
  private sharePause() {
    if (!this.canPause || this.game.paused === this.paused) return;
    this.paused = this.game.paused;
    this.transport.sendEvent({ type: "pause", round: this.round, paused: this.paused });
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
    this.goal = undefined;
    this.shared = undefined;
    if (!this.online) return;

    this.setupControls();
    const parts = level.objects.flatMap(partsOf);
    this.shared = { parts, owners: new SharedObjects(parts.length, this.isHost) };
    this.diamonds = this.game.layers.underGround.children
      .filter((child): child is Diamond => child.grabbed !== undefined)
      .map((diamond, index) => this.shareDiamond(diamond, index));
    this.shareDeath();
    this.shareFinish(level);

    // The game installs a new update in every level, so wrap each one.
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

  // Each player decides about their own diamonds and death.

  private shareDiamond(diamond: Diamond, index: number): SharedDiamond {
    const take = diamond.grabbed;
    diamond.grabbed = (character) => {
      if (character !== this.local) return;
      this.takeDiamond(index, character);
      this.transport.sendEvent({ type: "diamond", round: this.round, index });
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
      if (!local.dying) this.transport.sendEvent({ type: "death", round: this.round });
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
        this.transport.sendEvent({ type: "finish", round: this.round });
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
    const { shared } = this;
    shared?.parts.forEach(({ body }, index) => {
      const target = shared.owners.target(index, time);
      if (target) place(body, target);
    });
  }

  /** Moves a body with velocity, so that it still pushes what is in its way. */
  private drive(body: Body, goal: Pose, dt: number) {
    const now = body.GetPosition();
    const [dx, dy] = [goal.x - now.x, goal.y - now.y];
    body.m_force.SetZero();
    // While moving, being held back is normal: both may be pushing the same box.
    const resting = Math.hypot(goal.vx, goal.vy) < 0.5;
    const missed = this.goal ? Math.hypot(this.goal.x - now.x, this.goal.y - now.y) : 0;
    this.stuck = resting && missed > STUCK_DISTANCE ? this.stuck + dt : 0;
    this.goal = goal;
    if (Math.hypot(dx, dy) > SNAP_DISTANCE || this.stuck > STUCK_TIME) {
      this.stuck = 0;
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
    const { shared } = this;
    const time = performance.now();
    shared?.parts.forEach(({ siblings }, index) => {
      const touched = (bodies: Set<Body>) => siblings.some((body) => bodies.has(body));
      shared.owners.touch(index, touched(mine), touched(theirs), time);
    });
    const { left, right, up } = this.local.cursors;
    this.transport.sendSnapshot({
      round: this.round,
      time,
      keys: Number(left.isDown) + Number(right.isDown) * 2 + Number(up.isDown) * 4,
      pose: poseOf(this.local.body.data),
      objects: shared?.owners.owned((index) => poseOf((shared.parts[index] as Part).body)) ?? [],
    });
  }
}

/** The parts of a device that both players have to share. */
function partsOf(device: Device): Part[] {
  if (DERIVED_DEVICES.includes(device.options.type)) return [];
  const siblings = bodiesOf(device).filter(
    (body) => body.GetType() === box2d.b2BodyType.b2_dynamicBody,
  );
  return siblings.map((body) => ({ body, siblings }));
}

function bodiesOf({ body, joint, platform, platform1, platform2 }: Device): Body[] {
  if (platform1 && platform2) return [platform1.body.data, platform2.body.data]; // pulley
  if (platform) return [platform.body.data]; // hanging platform
  const own = body?.data ?? joint?.GetBodyA(); // a seesaw only keeps its plank in the joint
  return own ? [own] : [];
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
