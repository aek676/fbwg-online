import type { Pose } from "./protocol.ts";

/** A pose at a moment of the sender's clock. */
export interface Sample extends Pose {
  time: number;
  keys: number;
}

const MAX_GUESS = 100; // ms to extrapolate when data is missing
const JUMP = 1; // farther than this from where its speed leads: it went through a portal

/** Recent snapshots of one body. */
export class Track {
  private items: Sample[] = [];

  add(item: Sample) {
    let i = this.items.length;
    while (i > 0 && (this.items[i - 1] as Sample).time > item.time) i--;
    this.items.splice(i, 0, item);
    if (this.items.length > 90) this.items.shift();
  }

  /** `late` is how long ago the data ran out, or 0. */
  at(time: number): (Sample & { late: number }) | undefined {
    const last = this.items.at(-1);
    if (!last) return undefined;
    const next = this.items.findIndex((s) => s.time > time);
    if (next < 0) {
      const late = time - last.time;
      const dt = Math.min(late, MAX_GUESS) / 1000;
      return { ...last, x: last.x + last.vx * dt, y: last.y + last.vy * dt, late };
    }
    const b = this.items[next] as Sample;
    const a = this.items[next - 1];
    if (!a) return { ...b, late: 0 };
    const dt = (b.time - a.time) / 1000;
    if (Math.hypot(b.x - a.x - a.vx * dt, b.y - a.y - a.vy * dt) > JUMP) return { ...a, late: 0 };
    const k = (time - a.time) / (b.time - a.time);
    const mix = (from: number, to: number) => from + (to - from) * k;
    return { ...a, x: mix(a.x, b.x), y: mix(a.y, b.y), angle: mix(a.angle, b.angle), late: 0 };
  }
}
