import { describe, expect, test } from "bun:test";

import { PlaybackClock } from "../../src/net/clock.ts";

/** Runs some frames and returns the playback time of the last one. */
function frames(clock: PlaybackClock, now: number, count = 300) {
  let time: number | undefined;
  for (let i = 0; i < count; i++) time = clock.time(now);
  return time;
}

describe("PlaybackClock", () => {
  test("has no time before the first packet", () => {
    expect(new PlaybackClock().time(1000)).toBeUndefined();
  });

  test("stays 20 ms behind a steady link, whatever the clocks say", () => {
    const clock = new PlaybackClock();
    for (let t = 0; t < 1000; t += 16) clock.onPacket(t + 90_000, t + 30);
    // Sent at now - 30 by a clock 90 s ahead.
    expect(frames(clock, 2000, 1000)).toBeCloseTo(2000 - 30 + 90_000 - 20, 0);
  });

  test("grows fast when jitter appears and shrinks slowly", () => {
    const clock = new PlaybackClock();
    for (let t = 0; t < 100; t++) clock.onPacket(t, t + 30 + (t % 2) * 80);
    frames(clock, 200, 30);
    expect(clock.delay).toBeGreaterThan(90);

    for (let t = 0; t < 300; t++) clock.onPacket(t, t + 30);
    frames(clock, 700, 30);
    expect(clock.delay).toBeGreaterThan(70);
  });

  test("never waits more than 400 ms", () => {
    const clock = new PlaybackClock();
    for (let t = 0; t < 100; t++) clock.onPacket(t, t + (t % 2) * 2000);
    frames(clock, 5000);
    expect(clock.delay).toBeLessThanOrEqual(400);
  });
});
