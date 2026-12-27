// What screens both players see, against a fake game with one level.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { Sync } from "../../src/game/sync.ts";
import type { Game, Level, Temple } from "../../src/game/types.ts";
import type { GameEvent, Snapshot } from "../../src/net/protocol.ts";
import { fakeCharacter } from "./fakes.ts";

const temples = [{ levels: [{ filename: "a" }] }, { levels: [{ filename: "b" }] }];

function fakeGame(isHost: boolean) {
  const newLevel = () => ({
    pers1: fakeCharacter(),
    pers2: fakeCharacter(),
    objects: [],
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
    overlay: { kill: jest.fn() },
    states: { level: newLevel() },
    onStateChange: { add: (listener: (current: string) => void) => (onScreen = listener) },
    add: jest.fn((_name: string, _state: unknown) => {}),
    fade: jest.fn(),
  };
  const game = {
    paused: false,
    layers: { underGround: { children: [] } },
    physics: { box2d: { paused: false, world: { Step(_: number) {} } } },
    currentTemple: undefined as object | undefined,
    progress: { get: (): Temple[] => temples, setPlayed: jest.fn() },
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
    game.physics.box2d.world = { Step() {} };
    onScreen("level");
    (state.states.level as unknown as Level).startLevel();
    jest.advanceTimersByTime(1); // announces the level
    sync.onEvent({ type: "ready", round: sync.round });
  };
  const step = () => game.physics.box2d.world.Step(1 / 60);
  const open = (screen: string) => {
    state.current = screen;
    onScreen(screen);
  };
  return { sync, game, snapshots, events, play, step, open };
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

  test("follows to the temple of the level", () => {
    const { sync, game } = fakeGame(false);
    sync.onConnect();
    game.currentTemple = temples[0];
    sync.onEvent({ type: "level", round: 1, file: "b" });
    jest.advanceTimersByTime(100);
    expect(game.currentTemple).toBe(temples[1]);
    expect(game.state.fade).toHaveBeenCalledWith("level", true, false, { filename: "b" });
  });

  test("has the level menu ready before following from the main menu", () => {
    const { sync, game } = fakeGame(false);
    const tutorial = { filename: "a", initial: true };
    const other = { filename: "b" };
    game.progress.get = () => [{ levels: [tutorial, other] }];
    sync.onConnect();
    sync.onEvent({ type: "level", round: 1, file: "b" });
    jest.advanceTimersByTime(100);
    expect(game.state.add.mock.calls.map(([name]) => name)).toEqual(["levelMenu", "level"]);
    // Otherwise the menu would open the tutorial by itself.
    expect(game.progress.setPlayed.mock.calls).toEqual([[tutorial]]);
  });

  test("keeps the level menu that the game already has", () => {
    const { sync, game } = fakeGame(false);
    Object.assign(game.state.states, { levelMenu: {} });
    sync.onConnect();
    sync.onEvent({ type: "level", round: 1, file: "b" });
    jest.advanceTimersByTime(100);
    expect(game.state.add.mock.calls.map(([name]) => name)).toEqual(["level"]);
    expect(game.progress.setPlayed).not.toHaveBeenCalled();
  });

  test("uncovers the screen for finishing the whole game", () => {
    const { game, open } = fakeGame(true);
    open("levelMenu");
    expect(game.state.overlay.kill).not.toHaveBeenCalled();
    open("gameComplete");
    expect(game.state.overlay.kill).toHaveBeenCalledTimes(1);
  });
});
