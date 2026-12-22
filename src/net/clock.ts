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
