// Turns timestamped snapshots that arrive late and unevenly into smooth motion.

export interface Pose {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
}

export interface Snapshot extends Pose {
  time: number;
  keys: number;
}

/**
 * Decides which moment of the remote game to show now. It stays behind the
 * newest data by just enough to hide the jitter seen recently.
 */
export class PlaybackClock {
  private samples: number[] = [];
  private offset: number | undefined; // clock difference + fastest trip
  private wanted = 0;
  delay = 60;

  onPacket(sentAt: number, now: number) {
    this.samples.push(now - sentAt);
    if (this.samples.length > 300) this.samples.shift();
    const sorted = this.samples.toSorted((a, b) => a - b);
    const fastest = sorted[0] as number;
    const slowest = sorted[Math.floor((sorted.length - 1) * 0.97)] as number;
    this.offset = fastest;
    this.wanted = slowest - fastest + 20;
  }

  /** Grows fast when the network gets worse, shrinks slowly when it improves. */
  time(now: number): number | undefined {
    if (this.offset === undefined) return undefined;
    const speed = this.wanted > this.delay ? 0.1 : 0.01;
    this.delay += (Math.min(this.wanted, 400) - this.delay) * speed;
    return now - this.offset - this.delay;
  }
}

/** Recent snapshots of one body. */
export class Track {
  private static readonly MAX_GUESS = 100; // ms to extrapolate when data is missing
  private items: Snapshot[] = [];

  add(item: Snapshot) {
    let i = this.items.length;
    while (i > 0 && (this.items[i - 1] as Snapshot).time > item.time) i--;
    this.items.splice(i, 0, item);
    if (this.items.length > 90) this.items.shift();
  }

  /** `late` is how long ago the data ran out, or 0. */
  at(time: number): (Snapshot & { late: number }) | undefined {
    const last = this.items.at(-1);
    if (!last) return undefined;
    const next = this.items.findIndex((s) => s.time > time);
    if (next < 0) {
      const late = time - last.time;
      const dt = Math.min(late, Track.MAX_GUESS) / 1000;
      return { ...last, x: last.x + last.vx * dt, y: last.y + last.vy * dt, late };
    }
    const b = this.items[next] as Snapshot;
    const a = this.items[next - 1];
    if (!a) return { ...b, late: 0 };
    const k = (time - a.time) / (b.time - a.time);
    const mix = (from: number, to: number) => from + (to - from) * k;
    return { ...a, x: mix(a.x, b.x), y: mix(a.y, b.y), angle: mix(a.angle, b.angle), late: 0 };
  }
}
