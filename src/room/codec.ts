import type { Pose, Snapshot } from "../net/protocol.ts";

// Header: round u32, time f64, keys u8, pose. Each object: index u16, version u32, pose.
// A pose is five f32, more than precise enough for the 0.001 units the game needs.
const POSE_SIZE = 20;
const HEADER_SIZE = 13 + POSE_SIZE;
const OBJECT_SIZE = 6 + POSE_SIZE;

export function encode({ round, time, keys, pose, objects }: Snapshot): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(HEADER_SIZE + objects.length * OBJECT_SIZE));
  view.setUint32(0, round);
  view.setFloat64(4, time);
  view.setUint8(12, keys);
  writePose(view, 13, pose);
  objects.forEach((object, i) => {
    const at = HEADER_SIZE + i * OBJECT_SIZE;
    view.setUint16(at, object.index);
    view.setUint32(at + 2, object.version);
    writePose(view, at + 6, object.pose);
  });
  return view.buffer;
}

/** The data comes from the network: anything malformed gives undefined. */
export function decode(data: ArrayBuffer): Snapshot | undefined {
  const count = (data.byteLength - HEADER_SIZE) / OBJECT_SIZE;
  if (!Number.isInteger(count) || count < 0) return;
  const view = new DataView(data);
  const time = view.getFloat64(4);
  const keys = view.getUint8(12);
  const pose = readPose(view, 13);
  if (!Number.isFinite(time) || keys > 7 || !pose) return;
  const objects: Snapshot["objects"] = [];
  for (let i = 0; i < count; i++) {
    const at = HEADER_SIZE + i * OBJECT_SIZE;
    const objectPose = readPose(view, at + 6);
    if (!objectPose) return;
    objects.push({ index: view.getUint16(at), version: view.getUint32(at + 2), pose: objectPose });
  }
  return { round: view.getUint32(0), time, keys, pose, objects };
}

function writePose(view: DataView, at: number, { x, y, angle, vx, vy }: Pose) {
  [x, y, angle, vx, vy].forEach((value, i) => {
    view.setFloat32(at + i * 4, value);
  });
}

function readPose(view: DataView, at: number): Pose | undefined {
  const read = (i: number) => view.getFloat32(at + i * 4);
  const pose = { x: read(0), y: read(1), angle: read(2), vx: read(3), vy: read(4) };
  return Object.values(pose).every(Number.isFinite) ? pose : undefined;
}
