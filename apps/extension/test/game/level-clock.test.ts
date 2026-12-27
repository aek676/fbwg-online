import { beforeEach, expect, test } from "bun:test";

import { ignoreUnpairedResumes, type LevelClock } from "../../src/game/level-clock.ts";

let now: number;
let clock: LevelClock & { startTime?: number };

beforeEach(() => {
  now = 1000;
  // As in the first four games.
  const prototype: LevelClock = {
    resume() {
      this.startTime = Number(this.startTime) + (now - Number(this.pauseTime));
      this.pauseTime = null;
    },
  };
  ignoreUnpairedResumes(prototype);
  clock = Object.create(prototype);
});

test("a pause does not count as played time", () => {
  clock.startTime = 1000;
  clock.pauseTime = 3000;
  now = 8000;
  clock.resume();
  expect(clock).toMatchObject({ startTime: 6000, pauseTime: null });
});

test("resuming without a pause changes nothing", () => {
  clock.startTime = 1000;
  now = 5000;
  clock.resume();
  expect(clock.startTime).toBe(1000);
  clock.pauseTime = 5000;
  now = 6000;
  clock.resume();
  clock.resume(); // the ads may say it twice
  expect(clock).toMatchObject({ startTime: 2000, pauseTime: null });
});

test("what happens before the level starts does not count", () => {
  clock.resume();
  expect(clock.startTime).toBeUndefined();
  clock.pauseTime = 1000;
  clock.startTime = 4000;
  now = 5000;
  clock.resume();
  expect(clock).toMatchObject({ startTime: 5000, pauseTime: null });
});
