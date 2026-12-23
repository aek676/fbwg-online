import type { Pose } from "../net/protocol.ts";
import { keepFromPortals } from "./bodies.ts";
import type { Body } from "./types.ts";

const SNAP_DISTANCE = 1.5;
const STUCK_DISTANCE = 0.1;
const STUCK_TIME = 0.3; // seconds

/** A character that the other player moves. */
export class Puppet {
  private goal: Pose | undefined; // where it had to be in the last frame
  private stuck = 0; // seconds that something has kept it from getting there

  constructor(readonly body: Body) {}

  /**
   * Moves it with velocity, so that it still pushes what is in its way.
   * Returns whether it had to jump instead.
   */
  follow(goal: Pose, dt: number): boolean {
    const { body } = this;
    const now = body.GetPosition();
    const [dx, dy] = [goal.x - now.x, goal.y - now.y];
    keepFromPortals(body);
    body.m_force.SetZero();
    // While moving, being held back is normal: both may be pushing the same box.
    const resting = Math.hypot(goal.vx, goal.vy) < 0.5;
    const missed = this.goal ? Math.hypot(this.goal.x - now.x, this.goal.y - now.y) : 0;
    this.stuck = resting && missed > STUCK_DISTANCE ? this.stuck + dt : 0;
    this.goal = goal;
    if (Math.hypot(dx, dy) <= SNAP_DISTANCE && this.stuck <= STUCK_TIME) {
      body.SetLinearVelocity(new box2d.b2Vec2(dx / dt, dy / dt));
      return false;
    }
    this.stuck = 0;
    body.SetTransformXYRadians(goal.x, goal.y, body.GetAngle());
    body.SetLinearVelocity(new box2d.b2Vec2(goal.vx, goal.vy));
    body.SetAwake(true);
    return true;
  }
}
