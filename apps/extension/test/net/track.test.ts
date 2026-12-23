import { describe, expect, test } from "bun:test";

import { Track } from "../../src/net/track.ts";

/** Moving right at 1 unit per 100 ms. */
const sample = (time: number) => ({ time, keys: 0, x: time / 100, y: 0, angle: 0, vx: 10, vy: 0 });

function track(...times: number[]) {
  const result = new Track();
  for (const time of times) result.add(sample(time));
  return result;
}

describe("Track", () => {
  test("is empty at first", () => {
    expect(new Track().at(0)).toBeUndefined();
  });

  test("interpolates, also with packets out of order, repeated or missing", () => {
    for (const data of [
      track(0, 100, 200),
      track(200, 0, 100),
      track(0, 100, 100, 0, 200, 200),
      track(0, 200),
    ])
      expect(data.at(150)).toMatchObject({ x: 1.5, late: 0 });
  });

  test("shows the oldest sample before it", () => {
    expect(track(100, 200).at(50)).toMatchObject({ x: 1, late: 0 });
  });

  test("extrapolates for 100 ms at most", () => {
    expect(track(0, 100).at(150)).toMatchObject({ x: 1.5, late: 50 });
    expect(track(0, 100).at(900)).toMatchObject({ x: 2, late: 800 });
  });

  test("shows nothing between both ends of a portal", () => {
    const data = track(0, 100);
    data.add({ ...sample(200), x: 9 });
    expect(data.at(190)).toMatchObject({ x: 1, late: 0 });
    expect(data.at(200)).toMatchObject({ x: 9, late: 0 });
  });

  test("forgets old samples", () => {
    const times = Array.from({ length: 100 }, (_, i) => i * 10);
    expect(track(...times).at(0)?.time).toBe(100);
  });
});
