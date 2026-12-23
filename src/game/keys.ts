import type { Cursors } from "./types.ts";

// Three bits for each character: left, right and up.
const BITS = 3;

export const keysOf = ({ left, right, up }: Cursors, who: number) =>
  (Number(left.isDown) + Number(right.isDown) * 2 + Number(up.isDown) * 4) << (who * BITS);

export const isDriving = (keys: number, who: number) => ((keys >> (who * BITS)) & 7) !== 0;

/** Presses on a character what the other player presses for it. */
export function press(cursors: Cursors, keys: number, who: number) {
  const mine = keys >> (who * BITS);
  cursors.left = { isDown: (mine & 1) !== 0 };
  cursors.right = { isDown: (mine & 2) !== 0 };
  cursors.up = { isDown: (mine & 4) !== 0 };
}
