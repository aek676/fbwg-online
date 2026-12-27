// Just enough of the game and of Box2D for the unit tests.
import { jest } from "bun:test";

import type { Body, Character } from "../../src/game/types.ts";

class Vec2 {
  constructor(
    public x: number,
    public y: number,
  ) {}
}
Object.assign(globalThis, { box2d: { b2Vec2: Vec2 }, requirejs: (module: string) => module });

export function fakeBody() {
  const position = { x: 0, y: 0 };
  const touched: object[] = [];
  const body = {
    parent: { lastTransport: 0 },
    m_force: { SetZero() {} },
    GetPosition: () => position,
    GetAngle: () => 0,
    GetLinearVelocity: () => ({ x: 0, y: 0 }),
    GetContactList: () =>
      touched.reduceRight<object | null>(
        (next, other) => ({ other, next, contact: { IsTouching: () => true } }),
        null,
      ),
    SetTransformXYRadians: (x: number, y: number) => Object.assign(position, { x, y }),
    SetLinearVelocity() {}, // so nothing moves by itself, as if it were against a wall
    SetAngularVelocity() {},
    SetAwake() {},
  };
  return { ...(body as unknown as Body), parent: body.parent, touched };
}

export function fakeCharacter() {
  const [left, right, up] = [{ isDown: false }, { isDown: false }, { isDown: false }];
  const body = fakeBody();
  const character: Character = {
    body: { data: body },
    cursors: { left, right, up },
    data: { diamonds: 0, silverDiamond: 0 },
    kill: jest.fn(),
  };
  return { ...character, body: { data: body }, cursors: { left, right, up } };
}

export const fakeDevice = (type: string, body = fakeBody()) => ({
  body: { data: body },
  options: { type },
  state: 0,
});
