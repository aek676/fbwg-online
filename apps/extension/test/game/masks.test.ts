import { expect, jest, test } from "bun:test";

import { ignoreDestroyedMasks } from "../../src/game/masks.ts";

test("destroyed masks are ignored, and the others are used", () => {
  const pushMask = jest.fn();
  const manager = { pushMask };
  const session = { context: { save: jest.fn() } };
  ignoreDestroyedMasks(manager);
  manager.pushMask({ worldTransform: null }, session);
  expect(pushMask).not.toHaveBeenCalled();
  expect(session.context.save).toHaveBeenCalledTimes(1);
  const mask = { worldTransform: {} };
  manager.pushMask(mask, session);
  expect(pushMask).toHaveBeenCalledWith(mask, session);
  expect(session.context.save).toHaveBeenCalledTimes(1);
});
