const SILENCE_MS = 6000;
const LATE_MS = 3000;

/** Tells whether the other player stopped answering. */
export class Watchdog {
  private lastPacket: number;
  private lastCheck: number;

  constructor(now: number) {
    this.lastPacket = this.lastCheck = now;
  }

  heard(now: number) {
    this.lastPacket = now;
  }

  /** To be called every second. */
  isSilent(now: number): boolean {
    // Background tabs run timers late or not at all for a while. After such a gap we
    // were not listening, and packets may still be queued: start counting again.
    if (now - this.lastCheck > LATE_MS) this.lastPacket = now;
    this.lastCheck = now;
    return now - this.lastPacket > SILENCE_MS;
  }
}
