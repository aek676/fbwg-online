import { expect, test } from "bun:test";

import type { GameEvent } from "../../src/net/protocol.ts";
import { parseEvent } from "../../src/room/event.ts";
import { decide, isControl } from "../../src/room/rules.ts";
import { Watchdog } from "../../src/room/watchdog.ts";

test("the host takes one guest, which can come back", () => {
  expect(decide(true, undefined, "a", "join")).toBe("welcome");
  expect(decide(true, "a", "a", "join")).toBe("welcome");
  expect(decide(true, "a", "b", "join")).toBe("turn away");
  expect(decide(true, undefined, "a", "welcome")).toBe("ignore");
});

test("a guest only listens to a host", () => {
  expect(decide(false, undefined, "b", "join")).toBe("ignore");
  expect(decide(false, undefined, "h", "welcome")).toBe("accept");
  expect(decide(false, undefined, "h", "full")).toBe("full");
  expect(decide(false, "h", "x", "welcome")).toBe("ignore");
  expect(decide(false, "h", "x", "full")).toBe("ignore");
});

test("knows the control messages", () => {
  expect(isControl("join")).toBe(true);
  expect(isControl("leave")).toBe(false);
  expect(isControl({})).toBe(false);
});

test("accepts every game event", () => {
  const events: GameEvent[] = [
    { type: "level", round: 1, file: "a.json" },
    { type: "menu", round: 1 },
    { type: "ready", round: 0 },
    { type: "pause", round: 1, paused: false },
    { type: "diamond", round: 1, index: 4 },
    { type: "death", round: 1 },
    { type: "finish", round: 1 },
  ];
  for (const event of events) expect(parseEvent(event)).toEqual(event);
});

test("rejects malformed events", () => {
  for (const data of [
    null,
    "menu",
    [],
    {},
    { type: "menu" },
    { type: "other", round: 1 },
    { type: "menu", round: -1 },
    { type: "menu", round: 1.5 },
    { type: "menu", round: Number.NaN },
    { type: "level", round: 1 },
    { type: "pause", round: 1, paused: "yes" },
    { type: "diamond", round: 1, index: Number.POSITIVE_INFINITY },
  ])
    expect(parseEvent(data)).toBeUndefined();
});

test("drops extra fields of events", () => {
  expect(parseEvent({ type: "death", round: 2, extra: 1 })).toEqual({ type: "death", round: 2 });
});

test("6 s of silence means disconnected", () => {
  const watchdog = new Watchdog(0);
  for (let now = 1000; now <= 6000; now += 1000) expect(watchdog.isSilent(now)).toBe(false);
  expect(watchdog.isSilent(7000)).toBe(true);
  watchdog.heard(7500);
  expect(watchdog.isSilent(8000)).toBe(false);
});

test("a late timer does not count as silence", () => {
  const watchdog = new Watchdog(0);
  expect(watchdog.isSilent(60_000)).toBe(false);
  for (let now = 61_000; now <= 66_000; now += 1000) expect(watchdog.isSilent(now)).toBe(false);
  expect(watchdog.isSilent(67_000)).toBe(true);
});
