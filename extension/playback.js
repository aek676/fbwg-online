// Turns timestamped snapshots that arrive late and unevenly into smooth motion.
window.FBWG = {};

// Decides which moment of the remote game to show now. It stays behind the
// newest data by just enough to hide the jitter seen recently.
FBWG.PlaybackClock = class {
  samples = [];
  delay = 60;

  onPacket(sentAt, now) {
    this.samples.push(now - sentAt);
    if (this.samples.length > 300) this.samples.shift();
    const sorted = [...this.samples].sort((a, b) => a - b);
    this.offset = sorted[0]; // clock difference + fastest trip
    this.wanted = sorted[Math.floor((sorted.length - 1) * 0.97)] - this.offset + 20;
  }

  // Grows fast when the network gets worse, shrinks slowly when it improves.
  time(now) {
    const speed = this.wanted > this.delay ? 0.1 : 0.01;
    this.delay += (Math.min(this.wanted, 400) - this.delay) * speed;
    return now - this.offset - this.delay;
  }
};

// Snapshots of one body: { t, x, y, a, vx, vy, ... }
FBWG.Track = class {
  static MAX_GUESS = 100; // ms to extrapolate when data is missing
  items = [];

  add(item) {
    let i = this.items.length;
    while (i > 0 && this.items[i - 1].t > item.t) i--;
    this.items.splice(i, 0, item);
    if (this.items.length > 90) this.items.shift();
  }

  at(t) {
    const next = this.items.findIndex((s) => s.t > t);
    if (next === 0 || !this.items.length) return this.items[0];
    if (next < 0) {
      const last = this.items.at(-1);
      const dt = Math.min(t - last.t, FBWG.Track.MAX_GUESS) / 1000;
      return { ...last, x: last.x + last.vx * dt, y: last.y + last.vy * dt, late: t - last.t };
    }
    const [a, b] = [this.items[next - 1], this.items[next]];
    const k = (t - a.t) / (b.t - a.t);
    const mix = (key) => a[key] + (b[key] - a[key]) * k;
    return { ...a, x: mix("x"), y: mix("y"), a: mix("a"), late: 0 };
  }
};
