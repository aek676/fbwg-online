// What we do with the bodies of Box2D.
import type { Pose } from "../net/protocol.ts";
import type { Body, Device } from "./types.ts";

/** A moving part of a device. The parts of one device change owner together. */
export interface Part {
  body: Body;
  siblings: Body[]; // all the parts of the device, this one too
}

/** What players move. The other devices follow from these, so each copy works them out alone. */
const SHARED_DEVICES =
  "ball box boxheavy boxmirror hanging lever platform pulley roman rotmirror slider".split(" ");

/** The parts of a device that both players have to share. */
export function partsOf(device: Device): Part[] {
  if (!SHARED_DEVICES.includes(device.options.type)) return [];
  const siblings = bodiesOf(device);
  return siblings.map((body) => ({ body, siblings }));
}

function bodiesOf({ body, joint, platform, platform1, platform2 }: Device): Body[] {
  if (platform1 && platform2) return [platform1.body.data, platform2.body.data]; // pulley
  if (platform) return [platform.body.data]; // hanging platform
  const own = body?.data ?? joint?.GetBodyA(); // seesaws and sliders only keep it in the joint
  return own ? [own] : [];
}

/** Puts a body of the other player where it is in their copy. */
export function place(body: Body, goal: Pose) {
  keepFromPortals(body);
  const now = body.GetPosition();
  const error = Math.hypot(goal.x - now.x, goal.y - now.y) + Math.abs(goal.angle - body.GetAngle());
  if (error < 0.005) return;
  body.SetTransformXYRadians(goal.x, goal.y, goal.angle);
  body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
  body.SetAngularVelocity(0);
  body.SetAwake(true);
}

/** What comes from the other player has already been through the portal in their copy. */
export function keepFromPortals(body: Body) {
  if (body.parent) body.parent.lastTransport = Date.now(); // portals wait 200 ms after a trip
}

export function poseOf(body: Body): Pose {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const { x, y } = body.GetPosition();
  const velocity = body.GetLinearVelocity();
  return {
    x: round(x),
    y: round(y),
    angle: round(body.GetAngle()),
    vx: round(velocity.x),
    vy: round(velocity.y),
  };
}

export function touching(body: Body): Set<Body> {
  const bodies = new Set<Body>();
  for (let edge = body.GetContactList(); edge; edge = edge.next)
    if (edge.contact.IsTouching()) bodies.add(edge.other);
  return bodies;
}
