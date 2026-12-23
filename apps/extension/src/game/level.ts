import type { PlaybackClock } from "../net/clock.ts";
import { GRIP, type Grip, SharedObjects } from "../net/objects.ts";
import type { Snapshot } from "../net/protocol.ts";
import { Track } from "../net/track.ts";
import type { Transport } from "../net/transport.ts";
import { type Part, partsOf, place, poseOf, touching } from "./bodies.ts";
import { isDriving, keysOf, press } from "./keys.ts";
import { Puppet } from "./puppet.ts";
import type { Body, Character, Diamond, Fairy, Game, Key, Level } from "./types.ts";

export interface Stats {
  frames: number;
  late: number; // frames without fresh data of the other player
  snaps: number; // times that their character had to jump to its place
}

interface Options {
  game: Game;
  level: Level;
  isHost: boolean;
  round: number;
  clock: PlaybackClock;
  stats: Stats;
  transport: Transport;
}

interface SharedDiamond {
  taken: boolean;
  take(character: Character): void;
}

/**
 * Keeps two copies of a level equal. Each player simulates their own character;
 * boxes, levers, fairies and friends belong to whoever held them last.
 */
export class SharedLevel {
  readonly diamonds: SharedDiamond[];
  private characters: Character[]; // Fireboy, Watergirl and their friends
  private me: number; // which one of them
  private other: number;
  private parts: Part[];
  private owners: SharedObjects;
  private track = new Track(); // the character of the other player
  private puppets: Map<Body, Puppet>;
  private keys: number[] = []; // what this player presses for each character
  private theirKeys = 0;
  private dragged = new Set<Fairy>(); // by this player
  private kills: (() => void)[] = [];
  private animateFinish: () => void;
  private alone = false;

  constructor(private options: Options) {
    const { game, level, isHost } = options;
    this.characters = [level.pers1, level.pers2, ...(level.friends ?? [])];
    [this.me, this.other] = isHost ? [0, 1] : [1, 0];
    this.puppets = new Map(this.characters.map(({ body }) => [body.data, new Puppet(body.data)]));
    this.parts = partsOf(level);
    this.owners = new SharedObjects(this.parts.length, isHost);
    this.diamonds = game.layers.underGround.children
      .filter((child): child is Diamond => child.grabbed !== undefined)
      .map((diamond, index) => this.shareDiamond(diamond, index));
    this.animateFinish = level.animateFinish;
    this.shareKeys();
    this.shareDeaths();
    this.shareFinish();
    // Each copy would go back to a moment of its own.
    if (game.gameConfig) game.gameConfig.canRevive = false;

    const { world } = game.physics.box2d; // a new one in every level
    const step = world.Step;
    world.Step = (dt, ...iterations) => {
      const time = options.clock.time(performance.now()); // what to show of the other player
      if (time !== undefined && dt > 0) this.moveCharacters(time, dt);
      step.call(world, dt, ...iterations);
      if (this.alone) return;
      if (time !== undefined) this.placeObjects(time);
      this.send();
    };
  }

  get local() {
    return this.characters[this.me] as Character;
  }

  private get remote() {
    return this.characters[this.other] as Character;
  }

  receive({ time, keys, pose, objects }: Snapshot) {
    this.track.add({ time, keys, ...pose });
    this.owners.receive(time, objects);
  }

  /** The other player has gone: nobody else moves anything. */
  leaveAlone() {
    this.alone = true;
  }

  /** Whether this player simulates a character, and so decides what happens to it. */
  private isMine(who: number) {
    if (who === this.me || who === this.other) return who === this.me;
    const body = this.characters[who]?.body.data;
    return body !== undefined && (this.alone || this.owns(body));
  }

  private owns(body: Body) {
    return this.owners.isMine(this.parts.findIndex((part) => part.body === body));
  }

  // ---- What the game asks or tells ----

  private shareKeys() {
    const { pers1, pers2 } = this.options.level;
    const either = (one: Key, other: Key): Key => ({
      get isDown() {
        return one.isDown || other.isDown;
      },
    });
    // You can use the arrows or A/W/D, whichever character you are.
    const [arrows, letters] = [pers1.cursors, pers2.cursors];
    Object.assign(this.local.cursors, {
      left: either(arrows.left, letters.left),
      right: either(arrows.right, letters.right),
      up: either(arrows.up, letters.up),
    });
    press(this.remote.cursors, 0, this.other);
    // Each player chooses a friend and moves it with the same keys.
    this.characters.forEach(({ cursors }, who) => {
      const { updateKeys } = cursors;
      if (who === this.me || who === this.other || !updateKeys) return;
      cursors.updateKeys = () => {
        updateKeys();
        this.keys[who] = keysOf(cursors, who);
        if (!this.isMine(who)) press(cursors, this.theirKeys, who);
      };
    });
  }

  private shareDiamond(diamond: Diamond, index: number): SharedDiamond {
    const take = diamond.grabbed;
    diamond.grabbed = (character) => {
      const who = this.characters.indexOf(character);
      if (!this.isMine(who)) return;
      this.takeDiamond(index, who);
      const { transport, round } = this.options;
      transport.sendEvent({ type: "diamond", round, index, who });
    };
    return { taken: false, take };
  }

  takeDiamond(index: number, who: number) {
    const diamond = this.diamonds[index];
    const character = this.characters[who];
    if (!diamond || !character || diamond.taken) return;
    diamond.taken = true;
    diamond.take(character);
  }

  private shareDeaths() {
    const { transport, round } = this.options;
    this.kills = this.characters.map((character, who) => {
      const { kill } = character;
      character.kill = () => {
        if (!this.isMine(who)) return;
        if (!character.dying) transport.sendEvent({ type: "death", round, who });
        kill();
      };
      return kill;
    });
  }

  kill(who: number) {
    this.kills[who]?.();
  }

  /** The host decides when both have reached the doors. */
  private shareFinish() {
    const { game, level, isHost, round, transport } = this.options;
    level.animateFinish = () => {
      if (isHost) {
        transport.sendEvent({ type: "finish", round });
        this.animateFinish();
      } else {
        level.ended = false;
        game.physics.box2d.paused = false;
      }
    };
  }

  finish() {
    const { game, level } = this.options;
    level.ended = true;
    game.physics.box2d.paused = true;
    this.animateFinish();
  }

  // ---- Every frame ----

  /** Before each step, because characters push what is in their way. */
  private moveCharacters(time: number, dt: number) {
    const { stats } = this.options;
    const goal = this.track.at(time);
    if (goal) {
      stats.frames++;
      if (goal.late > 0) stats.late++;
      this.theirKeys = !this.alone && goal.late < 300 ? goal.keys : 0;
      press(this.remote.cursors, this.theirKeys, this.other);
      if (this.puppets.get(this.remote.body.data)?.follow(goal, dt)) stats.snaps++;
    }
    if (this.alone) return;
    this.parts.forEach(({ body }, index) => {
      const puppet = this.puppets.get(body);
      const target = puppet && this.owners.target(index, time);
      if (target) puppet.follow(target, dt);
    });
  }

  /** After each step, so that what this copy worked out for them is not even seen. */
  private placeObjects(time: number) {
    this.parts.forEach(({ body }, index) => {
      const target = this.puppets.has(body) ? undefined : this.owners.target(index, time);
      if (target) place(body, target);
    });
  }

  private send() {
    const { round, transport } = this.options;
    this.keys[this.me] = keysOf(this.local.cursors, this.me);
    const keys = this.keys.reduce((all, some) => all | some, 0);
    const [mine, theirs] = [
      this.gripsOf(this.local, keys),
      this.gripsOf(this.remote, this.theirKeys),
    ];
    this.dragFairies(mine);

    const time = performance.now();
    this.parts.forEach(({ handles }, index) => {
      const grip = (grips: Map<Body, Grip>) =>
        handles.reduce<Grip>((most, body) => {
          const own = grips.get(body) ?? GRIP.NONE;
          return own > most ? own : most;
        }, GRIP.NONE);
      this.owners.hold(index, grip(mine), grip(theirs), time);
    });
    const objects = this.owners.owned((index) => poseOf((this.parts[index] as Part).body));
    transport.sendSnapshot({ round, time, keys, pose: poseOf(this.local.body.data), objects });
  }

  /** What a player holds: the friend they drive and what both characters touch. */
  private gripsOf(character: Character, keys: number) {
    const grips = new Map<Body, Grip>();
    const friends = this.characters.filter(
      (friend, who) => friend !== character && isDriving(keys, who),
    );
    for (const { body } of [character, ...friends])
      for (const touched of touching(body.data)) grips.set(touched, GRIP.TOUCH);
    for (const { body } of friends) grips.set(body.data, GRIP.DRIVE);
    return grips;
  }

  /** Starting to drag a fairy takes it, and the other player has to drop it. */
  private dragFairies(grips: Map<Body, Grip>) {
    for (const fairy of this.options.level.fairies ?? []) {
      const mine = this.owns(fairy.ball);
      if (fairy.dragging !== true) {
        this.dragged.delete(fairy);
        if (mine) continue;
        const { x, y } = fairy.anchor.GetPosition();
        fairy.dragTarget = new box2d.b2Vec2(x, y); // or it would go back when it is mine again
      } else if (!this.dragged.has(fairy)) {
        this.dragged.add(fairy);
        grips.set(fairy.ball, GRIP.DRIVE);
      } else if (mine) {
        for (const pushed of touching(fairy.ball))
          grips.set(pushed, grips.get(pushed) ?? GRIP.TOUCH);
      } else fairy.dragging = "canceled"; // as portals do
    }
  }
}
