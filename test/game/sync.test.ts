// The game layer against a fake game with one level and one box.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { Sync } from "../../src/game/sync.ts";
import type { Game, Level } from "../../src/game/types.ts";
import type { GameEvent, Snapshot } from "../../src/net/protocol.ts";

Object.assign(globalThis, {
  box2d: { b2Vec2: class {}, b2BodyType: { b2_dynamicBody: 2 } },
  Phaser: { Keyboard: {} },
  requirejs: () => {},
});

function fakeBody() {
  const position = { x: 0, y: 0 };
  const touched: object[] = [];
  return {
    touched,
    m_force: { SetZero() {} },
    GetPosition: () => position,
    GetAngle: () => 0,
    GetLinearVelocity: () => ({ x: 0, y: 0 }),
    GetType: () => 2,
    GetContactList: () =>
      touched.reduceRight<object | null>(
        (next, other) => ({ other, next, contact: { IsTouching: () => true } }),
        null,
      ),
    SetTransformXYRadians: (x: number, y: number) => Object.assign(position, { x, y }),
    SetLinearVelocity() {},
    SetAngularVelocity() {},
    SetAwake() {},
  };
}

function fakeCharacter() {
  const key = { isDown: false };
  return { body: { data: fakeBody() }, cursors: { left: key, right: key, up: key }, kill() {} };
}

const box = fakeBody();
const BOX = { body: { data: box }, options: { type: "box" } };

function fakeGame(isHost: boolean, objects: object[] = [BOX]) {
  const newLevel = () => ({
    pers1: fakeCharacter(),
    pers2: fakeCharacter(),
    objects,
    levelData: { filename: "a" },
    startLevel() {},
    animateFinish() {},
    togglePause: jest.fn(),
    retry: jest.fn(),
    quit: jest.fn(),
  });
  let onScreen = (_: string) => {};
  const state = {
    current: "menu",
    fading: false,
    states: { level: newLevel() },
    onStateChange: { add: (listener: (current: string) => void) => (onScreen = listener) },
    add: jest.fn(),
    fade: jest.fn(),
  };
  const game = {
    paused: false,
    time: { elapsed: 16 },
    layers: { underGround: { children: [] } },
    physics: { box2d: { paused: false, update() {} } },
    input: { keyboard: { addKey: () => ({ isDown: false }) } },
    progress: { get: () => [{ levels: [{ filename: "a" }] }] },
    sound: { setDecodedCallback: jest.fn() },
    state,
  };
  const snapshots: Snapshot[] = [];
  const events: GameEvent[] = [];
  const sync = new Sync(game as unknown as Game, isHost, {
    sendSnapshot: (snapshot) => snapshots.push(snapshot),
    sendEvent: (event) => events.push(event),
    ping: undefined,
    disconnect() {},
  });
  /** Opens and loads a level, with the other player ready. */
  const play = () => {
    state.current = "level";
    state.states.level = newLevel();
    game.physics.box2d.update = () => {}; // the game installs a new one
    onScreen("level");
    (state.states.level as unknown as Level).startLevel();
    jest.advanceTimersByTime(1); // announces the level
    sync.onEvent({ type: "ready", round: sync.round });
  };
  return { sync, game, snapshots, events, play, step: () => game.physics.box2d.update() };
}

describe("Sync", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("keeps sending one snapshot per frame after a restart", () => {
    const { sync, snapshots, play, step } = fakeGame(true);
    sync.onConnect();
    play();
    play();
    play();
    step();
    expect(snapshots).toHaveLength(1);
  });

  test("lets go of the other player's objects on disconnect", () => {
    const { sync, play, step } = fakeGame(false);
    sync.onConnect();
    play();
    const pose = { x: 5, y: 0, angle: 0, vx: 0, vy: 0 };
    const objects = [{ index: 0, version: 0, pose }];
    sync.onSnapshot({ round: sync.round, time: performance.now(), keys: 0, pose, objects });
    step();
    expect(box.GetPosition().x).toBe(5);

    sync.onDisconnect();
    box.SetTransformXYRadians(1, 0);
    step();
    expect(box.GetPosition().x).toBe(1);
  });

  test("frees the other character when something keeps it from its place", () => {
    const { sync, game, play, step } = fakeGame(true);
    sync.onConnect();
    play();
    // Velocities do nothing to a fake body, as if it were against a wall.
    const { body } = game.state.states.level.pers2;
    const pose = { x: 1, y: 0, angle: 0, vx: 0, vy: 0 };
    sync.onSnapshot({ round: sync.round, time: performance.now(), keys: 0, pose, objects: [] });
    for (let i = 0; i < 10; i++) step();
    expect(body.data.GetPosition().x).toBe(0);
    for (let i = 0; i < 20; i++) step();
    expect(body.data.GetPosition().x).toBe(1);
  });

  test("takes both platforms of a pulley by stepping on one", () => {
    const [left, right] = [fakeBody(), fakeBody()];
    const pulley = {
      platform1: { body: { data: left } },
      platform2: { body: { data: right } },
      options: { type: "pulley" },
    };
    const { sync, snapshots, play, step } = fakeGame(false, [pulley, BOX]);
    sync.onConnect();
    play();
    step();
    expect(snapshots.at(-1)?.objects).toEqual([]); // everything starts being the host's

    (sync.local.body.data as unknown as typeof left).touched.push(right);
    step();
    expect(snapshots.at(-1)?.objects.map(({ index }) => index)).toEqual([0, 1]);
  });

  test("leaves the level alone while the screen fades", () => {
    const { sync, game, play } = fakeGame(true);
    sync.onConnect();
    play();
    game.state.fading = true;
    sync.onEvent({ type: "pause", round: sync.round, paused: true });
    sync.onConnect();
    expect(game.state.states.level.togglePause).not.toHaveBeenCalled();
    expect(game.state.states.level.retry).not.toHaveBeenCalled();

    game.state.fading = false;
    sync.onConnect();
    expect(game.state.states.level.retry).toHaveBeenCalledTimes(1);
  });

  test("cancels the level's music before leaving it", () => {
    const { sync, game, play } = fakeGame(true);
    const { setDecodedCallback } = game.sound;
    sync.onConnect();
    play();
    sync.onConnect();
    expect(setDecodedCallback).toHaveBeenCalledTimes(1);
    expect(game.state.states.level.retry).toHaveBeenCalledTimes(1);

    sync.onEvent({ type: "menu", round: sync.round });
    jest.advanceTimersByTime(100);
    expect(game.state.states.level.quit).toHaveBeenCalled();
    expect(setDecodedCallback).toHaveBeenCalledTimes(2);
  });

  test("waits for a fade to end before following, as the game would ignore it", () => {
    const { sync, game } = fakeGame(false);
    sync.onConnect();
    game.state.fading = true;
    sync.onEvent({ type: "level", round: 1, file: "a" });
    jest.advanceTimersByTime(500);
    expect(game.state.fade).not.toHaveBeenCalled();

    game.state.fading = false;
    jest.advanceTimersByTime(500);
    expect(game.state.fade).toHaveBeenCalledTimes(1);
  });
});
