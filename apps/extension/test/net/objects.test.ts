import { describe, expect, test } from "bun:test";

import { GRIP, SharedObjects } from "../../src/net/objects.ts";

const { NONE, TOUCH, DRIVE } = GRIP;
const pose = (x: number) => ({ x, y: 0, angle: 0, vx: 0, vy: 0 });

/** One object, seen by both players. */
function players() {
  const host = new SharedObjects(1, true);
  const guest = new SharedObjects(1, false);
  const states = (from: SharedObjects, x = 0) => from.owned(() => pose(x));
  return { host, guest, states };
}

describe("SharedObjects", () => {
  test("the host owns everything at the start", () => {
    const { host, guest, states } = players();
    expect(states(host)).toHaveLength(1);
    expect(states(guest)).toHaveLength(0);
  });

  test("the last to touch owns it, unless the other one is touching too", () => {
    const { host, guest, states } = players();
    guest.hold(0, TOUCH, TOUCH, 0);
    guest.hold(0, TOUCH, NONE, 100); // the other one only bounced
    expect(states(guest)).toHaveLength(0);
    guest.hold(0, TOUCH, NONE, 400);
    guest.hold(0, TOUCH, NONE, 416);
    expect(states(guest)).toMatchObject([{ index: 0, version: 1 }]);
    host.receive(10, states(guest, 5));
    expect(states(host)).toHaveLength(0);
    expect(host.target(0, 10)?.x).toBe(5);
  });

  test("driving is stronger than touching", () => {
    const { guest, states } = players();
    guest.hold(0, DRIVE, DRIVE, 0); // the other one was first
    guest.hold(0, DRIVE, TOUCH, 100);
    expect(states(guest)).toHaveLength(0);
    guest.hold(0, DRIVE, TOUCH, 300);
    expect(states(guest)).toHaveLength(1);
  });

  test("both taking it in turns, faster than the network, ends with one owner", () => {
    const { host, guest, states } = players();
    const stale = states(host, 1);
    guest.hold(0, TOUCH, NONE, 0); // version 1, the host does not know yet
    guest.receive(0, stale);
    expect(states(guest)).toHaveLength(1);

    const first = states(guest, 2);
    host.receive(10, first);
    host.hold(0, TOUCH, NONE, 0); // takes it back: version 2
    guest.receive(20, states(host, 3));
    host.receive(20, first); // repeated and late
    expect(states(host)).toMatchObject([{ version: 2 }]);
    expect(states(guest)).toHaveLength(0);
  });

  test("equal versions: the guest gives up and the host does not", () => {
    const { guest, states } = players();
    const host = new SharedObjects(1, true);
    guest.hold(0, TOUCH, NONE, 0); // version 1
    const tie = [{ index: 0, version: 1, pose: pose(7) }];
    guest.receive(0, tie);
    expect(states(guest)).toHaveLength(0);
    host.receive(0, tie);
    host.hold(0, TOUCH, NONE, 0); // version 2
    host.receive(0, [{ index: 0, version: 2, pose: pose(7) }]);
    expect(states(host)).toHaveLength(1);
  });

  test("ignores stale versions and unknown objects", () => {
    const { host, guest, states } = players();
    const old = states(host, 9);
    guest.receive(0, old);
    guest.hold(0, TOUCH, NONE, 0);
    guest.receive(10, old);
    expect(states(guest)).toHaveLength(1);
    guest.receive(10, [{ index: 4, version: 1, pose: pose(0) }]);
    expect(guest.target(4, 10)).toBeUndefined();
  });

  test("has no target for my own objects or before any data", () => {
    const { host, guest } = players();
    expect(host.target(0, 0)).toBeUndefined();
    expect(guest.target(0, 0)).toBeUndefined();
  });
});
