// A level shared with a player who only exists as messages.
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { SharedLevel } from "../../src/game/level.ts";
import type { Body, Diamond, Fairy, Game, Level } from "../../src/game/types.ts";
import { PlaybackClock } from "../../src/net/clock.ts";
import type { GameEvent, ObjectState, Snapshot } from "../../src/net/protocol.ts";
import { fakeBody, fakeCharacter, fakeDevice } from "./fakes.ts";

const pose = { x: 0, y: 0, angle: 0, vx: 0, vy: 0 };

function share(isHost: boolean, parts: Partial<Level> = {}, diamonds: Diamond[] = []) {
  const [fireboy, watergirl] = [fakeCharacter(), fakeCharacter()];
  const world = { Step(_: number) {} };
  const game = {
    layers: { underGround: { children: diamonds } },
    physics: { box2d: { paused: false, world } },
    gameConfig: { canRevive: true },
  };
  const level = {
    ...{ pers1: fireboy, pers2: watergirl, objects: [], animateFinish: jest.fn() },
    ...parts,
  };
  const clock = new PlaybackClock();
  const snapshots: Snapshot[] = [];
  const events: GameEvent[] = [];
  const shared = new SharedLevel({
    game: game as unknown as Game,
    level: level as unknown as Level,
    isHost,
    round: 1,
    clock,
    stats: { frames: 0, late: 0, snaps: 0 },
    transport: {
      sendSnapshot: (snapshot) => snapshots.push(snapshot),
      sendEvent: (event) => events.push(event),
      ping: undefined,
      disconnect() {},
    },
  });
  /** The other player sends something, which is shown some time later. */
  const receive = (snapshot: Partial<Snapshot>) => {
    const time = performance.now();
    clock.onPacket(time, time);
    shared.receive({ round: 1, time, keys: 0, pose, objects: [], ...snapshot });
    jest.advanceTimersByTime(100);
  };
  const step = (times = 1) => {
    for (let i = 0; i < times; i++) world.Step(1 / 60);
  };
  /** The objects that this player owns. */
  const mine = () => snapshots.at(-1)?.objects.map(({ index }) => index);
  const [me, other] = isHost ? [fireboy, watergirl] : [watergirl, fireboy];
  return { shared, game, level, me, other, snapshots, events, receive, step, mine };
}

const moved = (index: number, x: number, version = 0): ObjectState => ({
  index,
  version,
  pose: { ...pose, x },
});

describe("SharedLevel", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test("frees the other character when something keeps it from its place", () => {
    const { other, receive, step } = share(true);
    receive({ pose: { ...pose, x: 1 } });
    step(10);
    expect(other.body.data.GetPosition().x).toBe(0);
    step(20);
    expect(other.body.data.GetPosition().x).toBe(1);
  });

  test("moves what belongs to the other player, until they leave", () => {
    const box = fakeBody();
    const { shared, receive, step } = share(false, { objects: [fakeDevice("box", box)] });
    receive({ objects: [moved(0, 5)] });
    step();
    expect(box.GetPosition().x).toBe(5);

    shared.leaveAlone();
    box.SetTransformXYRadians(1, 0, 0);
    step();
    expect(box.GetPosition().x).toBe(1);
  });

  test("portals only act on what is simulated here", () => {
    const box = fakeBody();
    const { me, other, receive, step } = share(false, { objects: [fakeDevice("box", box)] });
    receive({ objects: [moved(0, 0)] });
    step();
    expect(me.body.data.parent.lastTransport).toBe(0);
    expect(other.body.data.parent.lastTransport).toBe(Date.now());
    expect(box.parent.lastTransport).toBe(Date.now());
  });

  test("moves your character with the keys of both", () => {
    const [pers1, pers2] = [fakeCharacter(), fakeCharacter()];
    const keys = [pers1.cursors.up, pers2.cursors.left];
    const { snapshots, step } = share(false, { pers1, pers2 });
    for (const key of keys) key.isDown = true;
    step();
    expect(snapshots.at(-1)?.keys).toBe(0b101_000);
    expect(pers1.cursors.up.isDown).toBe(false); // the other character stays still
  });

  test("takes both platforms of a pulley by stepping on one", () => {
    const [left, right] = [fakeBody(), fakeBody()];
    const pulley = {
      ...{ platform1: { body: { data: left } }, platform2: { body: { data: right } } },
      ...{ options: { type: "pulley" }, state: 0 },
    };
    const { me, step, mine } = share(false, { objects: [pulley, fakeDevice("pusher")] });
    step();
    expect(mine()).toEqual([]); // everything starts being the host's
    me.body.data.touched.push(right);
    step();
    expect(mine()).toEqual([0, 1]);
  });

  test("takes the mirrors of a slider with it, but not the other way round", () => {
    const device = (type: string, group: number) => {
      const plain = fakeDevice(type);
      return { ...plain, options: { type, properties: { group } } };
    };
    const [slider, mirror] = [device("slider", 1), device("infinitemirror", 1)];
    const touching = (body: Body) => {
      const objects = [slider, mirror, device("infinitemirror", 2)];
      const { me, step, mine } = share(false, { objects });
      me.body.data.touched.push(body);
      step();
      return mine();
    };
    expect(touching(slider.body.data)).toEqual([0, 1]);
    expect(touching(mirror.body.data)).toEqual([1]);
  });

  describe("friends", () => {
    /** A friend that moves with these keys. */
    function fakeFriend() {
      const keyboard = { left: false, right: false, up: false };
      const friend = fakeCharacter();
      const { cursors } = friend;
      const updateKeys = () => {
        for (const key of ["left", "right", "up"] as const) cursors[key].isDown = keyboard[key];
      };
      return Object.assign(friend, { keyboard, cursors: Object.assign(cursors, { updateKeys }) });
    }

    test("belong to whoever moves them, even if the other player touches them", () => {
      const friend = fakeFriend();
      const { me, other, step, mine, receive, snapshots } = share(false, { friends: [friend] });
      const frame = () => {
        friend.cursors.updateKeys();
        step();
      };
      other.body.data.touched.push(friend.body.data);
      me.body.data.touched.push(friend.body.data);
      frame();
      expect(mine()).toEqual([]);
      friend.keyboard.left = true;
      frame();
      expect(mine()).toEqual([0]);
      expect(snapshots.at(-1)?.keys).toBe(0b001_000_000);

      // Now the other player moves it, and their keys are the ones that count.
      receive({ keys: 0b010_000_000, objects: [moved(0, 0, 2)] });
      frame();
      frame();
      expect(mine()).toEqual([]);
      expect(friend.cursors.left.isDown).toBe(false);
      expect(friend.cursors.right.isDown).toBe(true);
    });

    test("only die and take diamonds where they are simulated", () => {
      const friend = fakeFriend();
      const { kill } = friend;
      const grabbed = jest.fn();
      const diamond = { grabbed } as unknown as Diamond;
      const { shared, events, step } = share(false, { friends: [friend] }, [diamond]);
      friend.kill();
      diamond.grabbed(friend);
      expect(events).toEqual([]);
      shared.takeDiamond(0, 2);
      shared.kill(2);
      expect(grabbed).toHaveBeenCalledWith(friend);
      expect(kill).toHaveBeenCalledTimes(1);

      friend.keyboard.up = true;
      friend.cursors.updateKeys();
      step();
      friend.kill();
      expect(events).toEqual([{ type: "death", round: 1, who: 2 }]);
    });
  });

  test("a fairy belongs to the last one who started to drag it, with what it pushes", () => {
    const box = fakeBody();
    const bodies = { ball: fakeBody(), elbow: fakeBody(), anchor: fakeBody() };
    const fairy: Fairy = { ...bodies, dragTarget: { x: 0, y: 0 } };
    const parts = { objects: [fakeDevice("box", box)], fairies: [fairy] };
    const { receive, step, mine } = share(false, parts);
    bodies.ball.touched.push(box);
    step(2);
    expect(mine()).toEqual([]);
    fairy.dragging = true;
    step(2);
    expect(mine()).toEqual([0, 1, 2, 3]);

    receive({ objects: [0, 1, 2, 3].map((index) => moved(index, 5, 2)) });
    step();
    expect(mine()).toEqual([]);
    expect(fairy).toMatchObject({ dragging: "canceled" });
    fairy.dragging = false;
    step();
    expect(fairy.dragTarget).toMatchObject({ x: 5 }); // it stays where the other player leaves it
    fairy.dragging = true;
    step();
    expect(mine()).toEqual([1, 2, 3]);
  });

  test("nobody can go back to a moment before the death", () => {
    expect(share(true).game.gameConfig.canRevive).toBe(false);
  });
});
