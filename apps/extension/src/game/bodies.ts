// What we do with the bodies of Box2D.
import type { Pose } from "../net/protocol.ts";
import type { Body, Device, Level } from "./types.ts";

/** Something that moves in a level. */
export interface Part {
  body: Body;
  handles: Body[]; // whoever touches one of them takes this part
}

/** What players move. The other devices follow from these, so each copy works them out alone. */
const SHARED_DEVICE =
  /^(ball|box(heavy|mirror)?|hanging|infinitemirror|lever|platform|pulley|roman|rotmirror|slider)$/;

// A ray of light reaches a sensor or not by the slightest turn of a mirror.
const PRECISION = 0.0001;

/** What both players have to share of a level, always in the same order. */
export function partsOf({ objects, fairies = [], friends = [] }: Level): Part[] {
  const together = (bodies: Body[], handles = bodies) => bodies.map((body) => ({ body, handles }));
  return [
    ...objects
      .filter(({ options }) => SHARED_DEVICE.test(options.type))
      .flatMap((device) =>
        together(bodiesOf(device), [device, ...slidersOf(device, objects)].flatMap(bodiesOf)),
      ),
    ...fairies.flatMap(({ ball, elbow, anchor }) => together([ball, elbow, anchor])),
    ...friends.flatMap(({ body }) => together([body.data])),
  ];
}

/** What turns a mirror of the endless kind, which also gives way when somebody leans on it. */
function slidersOf(device: Device, objects: Device[]) {
  if (device.options.type !== "infinitemirror") return [];
  const { group } = device.options.properties ?? {};
  return objects.filter(
    ({ options }) => options.type === "slider" && options.properties?.group === group,
  );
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
  if (error < PRECISION) return; // so that it can rest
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
  const { x, y } = body.GetPosition();
  const { x: vx, y: vy } = body.GetLinearVelocity();
  return { x, y, angle: body.GetAngle(), vx, vy };
}

export function touching(body: Body): Set<Body> {
  const bodies = new Set<Body>();
  for (let edge = body.GetContactList(); edge; edge = edge.next)
    if (edge.contact.IsTouching()) bodies.add(edge.other);
  return bodies;
}
