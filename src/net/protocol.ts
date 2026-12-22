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
  keys: number; // 1 left + 2 right + 4 up
  pose: Pose; // character of the sender
  objects: ObjectState[]; // only the ones the sender owns
}

/** Sent once. Always arrives, and in order with other events. */
export type GameEvent =
  | { type: "level"; round: number; file: string }
  | { type: "menu"; round: number }
  | { type: "ready"; round: number }
  | { type: "pause"; round: number; paused: boolean }
  | { type: "diamond"; round: number; index: number }
  | { type: "death"; round: number }
  | { type: "finish"; round: number };
