// A match in virtual time: two players at 60 fps running the netcode over a
// link with delay, jitter and loss. Everything is derived from a seed.

import { PlaybackClock } from "../../src/net/clock.ts";
import { GRIP, LET_GO, SharedObjects } from "../../src/net/objects.ts";
import type { Pose, Snapshot } from "../../src/net/protocol.ts";
import { Track } from "../../src/net/track.ts";

export interface Network {
  delay: number; // one way, ms
  jitter: number;
  loss: number; // %
}

const FRAME = 1000 / 60;
const DURATION = 20_000;
const CALM = 2000; // at the end nobody touches anything
const WARM_UP = 1000; // not measured while the clock learns the network
const OBJECTS = 3;

/** Walks back and forth and jumps: where a character really is. */
function path(time: number, phase: number): Pose {
  const walk = (time / 1000 + phase) % 3; // right for 1.5 s, then left
  const jump = ((time / 1000 + phase) % 1.1) / 0.6; // a jump lasts 0.6 s
  const air = jump < 1;
  return {
    x: walk < 1.5 ? 4 * walk : 4 * (3 - walk),
    y: air ? 6 * jump * (1 - jump) : 0,
    angle: 0,
    vx: walk < 1.5 ? 4 : -4,
    vy: air ? 10 * (1 - 2 * jump) : 0,
  };
}

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function player(isHost: boolean) {
  return {
    offset: isHost ? 0 : 123_456, // their clocks disagree
    phase: isHost ? 0 : 0.7,
    clock: new PlaybackClock(),
    track: new Track(),
    objects: new SharedObjects(OBJECTS, isHost),
    inbox: [] as { arrives: number; snapshot: Snapshot }[],
    stats: { frames: 0, late: 0, error: 0, worst: 0, buffer: 0 },
  };
}

export function simulate(network: Network, seed = 1) {
  const next = random(seed);
  const players = [player(true), player(false)] as const;
  // Who is touching each object; changes now and then, sometimes both at once.
  const touching = Array.from({ length: OBJECTS }, () => [false, false]);
  const lastTouch = Array.from({ length: OBJECTS }, () => [-Infinity, -Infinity]);
  const lastAlone = Array.from({ length: OBJECTS }, () => 0);

  for (let frame = 0; frame * FRAME < DURATION; frame++) {
    const start = frame * FRAME;
    const calm = start > DURATION - CALM;
    touching.forEach((touch, index) => {
      for (const who of [0, 1]) if (next() < 0.03) touch[who] = next() < 0.4;
      if (calm) touch.fill(false);
      const last = lastTouch[index] as number[];
      for (const who of [0, 1]) if (touch[who]) last[who] = start;
      for (const who of [0, 1])
        if (touch[who] && start - (last[1 - who] as number) >= LET_GO) lastAlone[index] = who;
    });

    players.forEach((me, who) => {
      const other = players[1 - who] as (typeof players)[number];
      const now = start + who * 7; // the screens are not in step
      const local = now + me.offset;

      me.inbox.sort((a, b) => a.arrives - b.arrives);
      while ((me.inbox[0]?.arrives ?? Number.POSITIVE_INFINITY) <= now) {
        const { snapshot } = me.inbox.shift() as (typeof me.inbox)[number];
        me.clock.onPacket(snapshot.time, local);
        me.track.add({ time: snapshot.time, keys: snapshot.keys, ...snapshot.pose });
        me.objects.receive(snapshot.time, snapshot.objects);
      }

      const time = me.clock.time(local);
      const seen = time === undefined ? undefined : me.track.at(time);
      if (time !== undefined && seen && now > WARM_UP) {
        const real = path(time - other.offset, other.phase);
        const error = Math.hypot(seen.x - real.x, seen.y - real.y);
        me.stats.frames++;
        if (seen.late > 0) me.stats.late++;
        me.stats.error += error;
        me.stats.worst = Math.max(me.stats.worst, error);
        me.stats.buffer += me.clock.delay;
      }

      touching.forEach((touch, index) => {
        const [mine, theirs] = [who, 1 - who].map((i) => (touch[i] ? GRIP.TOUCH : GRIP.NONE));
        me.objects.hold(index, mine ?? GRIP.NONE, theirs ?? GRIP.NONE, start);
      });
      const snapshot: Snapshot = {
        round: 1,
        time: local,
        keys: 0,
        pose: path(now, me.phase),
        objects: me.objects.owned(() => path(now, me.phase)),
      };
      const copies = next() < 0.01 ? 2 : 1;
      for (let i = 0; i < copies; i++) {
        if (next() * 100 < network.loss) continue;
        const trip = network.delay + (next() * 2 - 1) * network.jitter;
        other.inbox.push({ arrives: now + trip, snapshot });
      }
    });
  }

  const [host, guest] = players.map((p) => p.objects.owned(() => path(0, 0)));
  return {
    owners: { host: host ?? [], guest: guest ?? [] },
    lastAlone,
    replays: players.map(({ stats }) => ({
      late: stats.late / stats.frames,
      error: stats.error / stats.frames,
      worst: stats.worst,
      buffer: stats.buffer / stats.frames,
    })),
  };
}
