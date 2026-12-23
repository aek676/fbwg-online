// Boxes, levers, platforms, friends… Each one is simulated by the last player who
// touched it, who sends its pose; the other one replays it.

import type { ObjectState, Pose } from "./protocol.ts";
import { Track } from "./track.ts";

/** Characters bounce a little on what they stand on, which is not letting go of it. */
export const LET_GO = 300; // ms

/** How a player holds an object. Driving a friend is stronger than touching it. */
export const GRIP = { NONE: 0, TOUCH: 1, DRIVE: 2 } as const;
export type Grip = (typeof GRIP)[keyof typeof GRIP];

interface SharedObject {
  mine: boolean;
  version: number; // increases with every change of owner
  track: Track; // what the other player sent, while it is theirs
  touchedByThem: number; // when, in ms
  drivenByThem: number;
}

/** Who owns each object of a level, known by its index. */
export class SharedObjects {
  private objects: SharedObject[];

  constructor(
    count: number,
    private isHost: boolean,
  ) {
    this.objects = Array.from({ length: count }, () => ({
      mine: isHost,
      version: 0,
      track: new Track(),
      touchedByThem: -Infinity,
      drivenByThem: -Infinity,
    }));
  }

  isMine(index: number) {
    return this.objects[index]?.mine ?? false;
  }

  /** Call every frame with how each player holds an object. `time` is in ms, of any clock. */
  hold(index: number, mine: Grip, theirs: Grip, time: number) {
    const object = this.objects[index];
    if (!object) return;
    if (theirs >= GRIP.TOUCH) object.touchedByThem = time;
    if (theirs >= GRIP.DRIVE) object.drivenByThem = time;
    const rival = mine === GRIP.DRIVE ? object.drivenByThem : object.touchedByThem;
    if (object.mine || mine === GRIP.NONE || time - rival < LET_GO) return;
    object.mine = true;
    object.version++;
  }

  /** The states to send: only the objects that are mine. */
  owned(poseOf: (index: number) => Pose): ObjectState[] {
    return this.objects.flatMap(({ mine, version }, index) =>
      mine ? [{ index, version, pose: poseOf(index) }] : [],
    );
  }

  /** Takes in what the other player sent at that time of their clock. */
  receive(time: number, states: ObjectState[]) {
    for (const { index, version, pose } of states) {
      const object = this.objects[index];
      if (!object || version < object.version) continue;
      if (object.mine) {
        if (version === object.version && this.isHost) continue; // the host wins ties
        object.mine = false;
        object.track = new Track();
      }
      object.version = version;
      object.track.add({ time, keys: 0, ...pose });
    }
  }

  /** Where an object of the other player is at that time of their clock. */
  target(index: number, time: number): Pose | undefined {
    const object = this.objects[index];
    return object?.mine ? undefined : object?.track.at(time);
  }
}
