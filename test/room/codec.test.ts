import { expect, test } from "bun:test";

import { type Pose, PROTOCOL, type Snapshot } from "../../src/net/protocol.ts";
import { decode, encode } from "../../src/room/codec.ts";

const pose: Pose = { x: 12.345, y: -0.001, angle: 100.5, vx: -9.999, vy: 0 };
const snapshot: Snapshot = {
  round: 3,
  time: 123456.789,
  keys: 0b100_010_001_000_101,
  pose,
  objects: [{ index: 7, version: 70000, pose }],
};

test("keeps the values, poses to 0.001", () => {
  const copy = decode(encode(snapshot));
  expect(copy).toMatchObject({ round: 3, time: 123456.789, keys: snapshot.keys });
  expect(copy?.objects[0]).toMatchObject({ index: 7, version: 70000 });
  for (const decoded of [copy?.pose, copy?.objects[0]?.pose])
    for (const name of ["x", "y", "angle", "vx", "vy"] as const)
      expect(Math.abs((decoded?.[name] ?? Number.NaN) - pose[name])).toBeLessThan(0.0005);
});

test("rejects a wrong size", () => {
  const data = encode(snapshot);
  for (const size of [0, 1, 33, 35, data.byteLength - 1])
    expect(decode(data.slice(0, size))).toBeUndefined();
  expect(decode(new ArrayBuffer(data.byteLength + 1))).toBeUndefined();
});

test("rejects numbers that are not finite", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const broken = { ...pose, vy: bad };
    expect(decode(encode({ ...snapshot, time: bad }))).toBeUndefined();
    expect(decode(encode({ ...snapshot, pose: broken }))).toBeUndefined();
    const objects = [{ index: 0, version: 0, pose: broken }];
    expect(decode(encode({ ...snapshot, objects }))).toBeUndefined();
  }
});

test("a change of the format needs another PROTOCOL", () => {
  const bytes = new Uint8Array(encode(snapshot)).toHex();
  expect({ PROTOCOL, bytes }).toMatchInlineSnapshot(`
    {
      "PROTOCOL": 1,
      "bytes": "0000000340fe240c9fbe76c944454145851fba83126f42c90000c11ffbe7000000000007000111704145851fba83126f42c90000c11ffbe700000000",
    }
  `);
});
