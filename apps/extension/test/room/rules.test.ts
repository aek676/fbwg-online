import { expect, test } from "bun:test";

import type { GameEvent } from "../../src/net/protocol.ts";
import { parseEvent } from "../../src/room/event.ts";
import { decide, parseControl } from "../../src/room/rules.ts";
import { Watchdog } from "../../src/room/watchdog.ts";

const mine = { game: "1", protocol: 2 };
const [join, welcome, full] = (["join", "welcome", "full"] as const).map((type) => ({
  type,
  ...mine,
}));

test("the host takes one guest, which can come back", () => {
  expect(decide(true, mine, undefined, "a", join)).toBe("welcome");
  expect(decide(true, mine, "a", "a", join)).toBe("welcome");
  expect(decide(true, mine, "a", "b", join)).toBe("turn away");
  expect(decide(true, mine, undefined, "a", welcome)).toBe("ignore");
});

test("a guest only listens to a host", () => {
  expect(decide(false, mine, undefined, "b", join)).toBe("ignore");
  expect(decide(false, mine, undefined, "h", welcome)).toBe("accept");
  expect(decide(false, mine, undefined, "h", full)).toBe("full");
  expect(decide(false, mine, "h", "x", welcome)).toBe("ignore");
  expect(decide(false, mine, "h", "x", full)).toBe("ignore");
});

test("both need the same game and protocol", () => {
  for (const [isHost, type] of [
    [true, "join"],
    [false, "welcome"],
    [false, "full"],
  ] as const) {
    const say = (setup: object) => ({ type, ...mine, ...setup });
    const other = (setup: object) => decide(isHost, mine, undefined, "a", say(setup));
    expect(other({ game: "2" })).toBe("other-game");
    expect(other({ protocol: 3 })).toBe("outdated");
    expect(other({ protocol: 1 })).toBe("friend-outdated");
    expect(other({ game: "2", protocol: 1 })).toBe("other-game");
  }
});

test("what it does not understand comes from an old version", () => {
  expect(parseControl(join)).toEqual(join);
  expect(parseControl({ ...join, extra: 1 })).toEqual(join);
  const from063 = { type: "join", game: "1", version: "0.6.3" };
  for (const data of [null, "join", {}, { ...join, type: "leave" }, from063])
    expect(parseControl(data)).toBeUndefined();
  expect(decide(true, mine, undefined, "a", undefined)).toBe("friend-outdated");
  expect(decide(true, mine, "a", "b", undefined)).toBe("ignore");
});

test("accepts every game event", () => {
  const events: GameEvent[] = [
    { type: "level", round: 1, file: "a.json" },
    { type: "menu", round: 1 },
    { type: "ready", round: 0 },
    { type: "pause", round: 1, paused: false },
    { type: "diamond", round: 1, index: 4, who: 0 },
    { type: "death", round: 1, who: 3 },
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
    { type: "diamond", round: 1, index: Number.POSITIVE_INFINITY, who: 0 },
    { type: "diamond", round: 1, index: 4 },
    { type: "death", round: 1, who: "fireboy" },
  ])
    expect(parseEvent(data)).toBeUndefined();
});

test("drops extra fields of events", () => {
  expect(parseEvent({ type: "menu", round: 2, extra: 1 })).toEqual({ type: "menu", round: 2 });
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
