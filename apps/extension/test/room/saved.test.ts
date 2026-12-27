import { afterEach, beforeEach, expect, test } from "bun:test";

import { newCode } from "../../src/room/index.ts";
import { savedRoom, saveRoom } from "../../src/room/saved.ts";

const KEY = "fbwg-room";
const room = { game: "1", code: "BCDFG", isHost: true };
const real = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
let stored: Map<string, string>;

const replaceStorage = (get: () => object) =>
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get });

beforeEach(() => {
  stored = new Map();
  replaceStorage(() => ({
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  }));
});

afterEach(() => {
  if (real) Object.defineProperty(globalThis, "sessionStorage", real);
  else Reflect.deleteProperty(globalThis, "sessionStorage");
});

test("remembers the last room, with its role", () => {
  expect(savedRoom("1")).toBeUndefined();
  saveRoom(room);
  expect(savedRoom("1")).toEqual(room);
  const other = { game: "1", code: newCode(), isHost: false };
  saveRoom(other);
  expect(savedRoom("1")).toEqual(other);
});

test("a room belongs to one game", () => {
  saveRoom(room);
  expect(savedRoom("2")).toBeUndefined();
});

test("ignores a malformed room", () => {
  for (const value of [
    "",
    "{",
    "null",
    '"BCDFG"',
    "[]",
    "{}",
    JSON.stringify({ ...room, code: undefined }),
    JSON.stringify({ ...room, code: 12345 }),
    JSON.stringify({ ...room, code: "BCDF" }),
    JSON.stringify({ ...room, code: "bcdfg" }),
    JSON.stringify({ ...room, code: ["B", "C", "D", "F", "G"] }),
    JSON.stringify({ ...room, isHost: "true" }),
  ]) {
    stored.set(KEY, value);
    expect(savedRoom("1")).toBeUndefined();
  }
});

test("does without a storage that the browser blocks", () => {
  replaceStorage(() => {
    throw new Error("SecurityError");
  });
  expect(() => saveRoom(room)).not.toThrow();
  expect(savedRoom("1")).toBeUndefined();
});
