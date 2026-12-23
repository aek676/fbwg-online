/**
 * Players can have different versions of the extension, but not of this. To be increased with
 * any change that makes the new version unable to play with the old one: what they send each
 * other, or what they do with it.
 */
export const PROTOCOL = 1;

/** Position, angle and speed of a body, in Box2D units. */
export interface Pose {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
}

export interface ObjectState {
  index: number;
  version: number; // increases with every change of owner
  pose: Pose;
}

/** Sent every frame. May get lost or arrive out of order. */
export interface Snapshot {
  round: number; // increases every time a level starts
  time: number; // clock of the sender, in ms
  keys: number; // what the sender presses: three bits for each character, see keys.ts
  pose: Pose; // character of the sender
  objects: ObjectState[]; // only the ones the sender owns
}

/** Sent once. Always arrives, and in order with other events. */
export type GameEvent =
  | { type: "level"; round: number; file: string }
  | { type: "menu"; round: number }
  | { type: "ready"; round: number }
  | { type: "pause"; round: number; paused: boolean }
  | { type: "diamond"; round: number; index: number; who: number } // who: which character
  | { type: "death"; round: number; who: number }
  | { type: "finish"; round: number };
