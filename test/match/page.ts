// Helpers that run inside the page, next to the game.
import type { Body, Character, Device, Fairy, Game, Level, Vec2 } from "../../src/game/types.ts";

export interface Frame {
  time: number;
  fireboy: Vec2;
  watergirl: Vec2;
}

interface HasBody {
  body?: { data?: { GetPosition(): Vec2 } };
}

export interface Place {
  at: number[]; // x, y, angle
  speed: number;
}

/** Everything that must end up equal in both games. */
export interface World {
  characters: Place[]; // friends too
  fairies: Place[]; // they never stop
  objects: { type: string; state: number; bodies: Place[] }[];
  taken: boolean[];
  diamonds: number[];
}

/** What only the tests use of the physics engine. */
interface Fixture {
  GetBody(): SolidBody;
  GetNext(): Fixture | null;
  GetAABB(child: number): { upperBound: Vec2 };
  IsSensor(): boolean;
}
interface SolidBody extends Body {
  GetType(): number;
  GetFixtureList(): Fixture | null;
  GetWorld(): {
    RayCast(
      seen: (fixture: Fixture, point: Vec2, normal: Vec2, fraction: number) => number,
      from: Vec2,
      to: Vec2,
    ): void;
  };
}

/** What only the tests use of the screen. */
interface Screen {
  camera: { scale: Vec2 };
  realWidth: number;
  realHeight: number;
  level: { root: Vec2 & { scale: Vec2 } };
}

interface Helpers {
  game(): Game;
  level(): Level;
  where(thing: HasBody | undefined): Vec2;
  device(type: string): Level["objects"][number] | undefined;
  /** Puts this player's own character somewhere, as if they had walked there. */
  jump(x: number, y: number): void;
  world(): {
    fireboy: Vec2;
    watergirl: Vec2;
    lever: number | undefined;
    box: Vec2;
    platforms: Vec2[];
    taken: boolean[];
    diamonds: number[];
  };
  /** Positions of the moving parts of every device of one type. */
  parts(type: string): Vec2[];
  /** Puts this player's character above or beside one of them, if there is room. */
  approach(type: string, index: number, from: "above" | "beside", side: 1 | -1): boolean;
  /** Whether this player's character is touching one of them. */
  touches(type: string, index: number): boolean;
  /** What happens during a moment, frame by frame. */
  film(): Promise<World[]>;
  /** Makes everyone immortal, as dying ends the level. */
  protect(): void;
  /** Chooses the friend that this player moves with G, J and Y. */
  choose(index: number): void;
  /** Where a fairy is on the screen, for the mouse. */
  pointAt(index: number): Vec2;
  record(): void;
  stopRecording(): Frame[];
}

declare global {
  interface Window {
    Phaser?: typeof Phaser;
  }
  const h5branding: {
    SplashLoader: { getInstance(): { onPlayButtonClick(): void } };
  };
  var helpers: Helpers;
}

export function installHelpers() {
  const shared = () => {
    const level = window.fbwg?.sync.shared;
    if (!level) throw new Error("The players are not in the same level");
    return level;
  };
  const everyone = () => {
    const { pers1, pers2, friends = [] } = helpers.level();
    return [pers1, pers2, ...friends];
  };
  const bodies = ({ body, joint, platform, platform1, platform2 }: Device): Body[] => {
    if (platform1 && platform2) return [platform1.body.data, platform2.body.data];
    if (platform) return [platform.body.data];
    if (body?.data) return [body.data];
    return joint ? [joint.GetBodyA()] : [];
  };
  const solid = (body: Body) => body as SolidBody;
  const placeOf = (body: Body): Place => {
    const { x, y } = body.GetPosition();
    const { x: vx, y: vy } = body.GetLinearVelocity();
    return { at: [x, y, body.GetAngle()], speed: Math.hypot(vx, vy) };
  };
  const partsOf = (type: string) =>
    helpers
      .level()
      .objects.filter((o) => o.options.type === type)
      .flatMap(bodies);
  /** The distance from a point to the first wall in a direction, up to 3. */
  const roomFrom = (x: number, y: number, dx: number, dy: number) => {
    let room = 3;
    const seen = (fixture: Fixture, _point: Vec2, _normal: Vec2, fraction: number) => {
      if (fixture.IsSensor() || fixture.GetBody().GetType() !== 0) return -1; // go through
      room = 3 * fraction;
      return fraction;
    };
    const end = new box2d.b2Vec2(x + 3 * dx, y + 3 * dy);
    solid(shared().local.body.data).GetWorld().RayCast(seen, new box2d.b2Vec2(x, y), end);
    return room;
  };
  /** Half the width and height of a body. */
  const size = (body: Body) => {
    const { x, y } = body.GetPosition();
    const half = { width: 0, height: 0 };
    for (let part = solid(body).GetFixtureList(); part; part = part.GetNext()) {
      if (part.IsSensor()) continue;
      const { upperBound } = part.GetAABB(0);
      half.width = Math.max(half.width, upperBound.x - x);
      half.height = Math.max(half.height, upperBound.y - y);
    }
    return half;
  };
  const snapshot = (): World => {
    const { objects, fairies = [] } = helpers.level();
    return {
      characters: everyone().map(({ body }) => placeOf(body.data)),
      fairies: fairies.map(({ ball }) => placeOf(ball)),
      objects: objects.map((o) => ({
        type: o.options.type,
        state: o.state,
        bodies: bodies(o).map(placeOf),
      })),
      taken: shared().diamonds.map((d) => d.taken),
      diamonds: everyone().flatMap(({ data }) => [data.diamonds, data.silverDiamond]),
    };
  };
  let frames: Frame[] = [];
  let request = 0;
  window.helpers = {
    game: () => Phaser.GAMES[0] as Game,
    level: () => helpers.game().state.states.level,
    where: (thing) => {
      const position = thing?.body?.data?.GetPosition();
      return { x: position?.x ?? Number.NaN, y: position?.y ?? Number.NaN };
    },
    device: (type) => helpers.level().objects.find((o) => o.options.type === type),
    jump: (x, y) => {
      const body = shared().local.body.data;
      body.SetTransformXYRadians(x, y, 0);
      body.SetLinearVelocity(new box2d.b2Vec2(0, 0));
      body.SetAwake(true);
    },
    world: () => {
      const { pers1, pers2, objects } = helpers.level();
      return {
        fireboy: helpers.where(pers1),
        watergirl: helpers.where(pers2),
        lever: helpers.device("lever")?.state,
        box: helpers.where(helpers.device("box")),
        platforms: objects.filter((o) => o.options.type === "platform").map(helpers.where),
        taken: shared().diamonds.map((d) => d.taken),
        diamonds: [pers1.data.diamonds, pers2.data.diamonds],
      };
    },
    parts: (type) => partsOf(type).map((body) => body.GetPosition()),
    approach: (type, index, from, side) => {
      const part = partsOf(type)[index];
      if (!part) return false;
      const { x, y } = part.GetPosition();
      const [me, it] = [size(shared().local.body.data), size(part)];
      if (from === "beside") {
        const room = roomFrom(x, y + 0.2, side, 0) - me.width;
        const touching = me.width + it.width;
        if (room < touching) return false;
        helpers.jump(x + Math.min(touching + 0.7, room) * side, y + 0.2);
        return true;
      }
      const room = roomFrom(x + 0.5 * side, y, 0, 1) - me.height;
      const touching = me.height + it.height;
      if (room < touching - 0.1) return false;
      helpers.jump(x + 0.5 * side, y + Math.min(touching + 0.2, room));
      return true;
    },
    touches: (type, index) => {
      const part = partsOf(type)[index];
      for (let edge = shared().local.body.data.GetContactList(); edge; edge = edge.next)
        if (edge.other === part && edge.contact.IsTouching()) return true;
      return false;
    },
    protect: () => {
      for (const character of everyone()) character.kill = () => {};
    },
    choose: (index) => {
      const friend = helpers.level().friends?.[index] as
        (Character & { onSelect(): void }) | undefined;
      friend?.onSelect();
    },
    pointAt: (index) => {
      // The inverse of what the game does with the mouse.
      const { camera, realWidth, realHeight, level } = helpers.game() as unknown as Screen;
      const { x = Number.NaN, y = Number.NaN } =
        (helpers.level().fairies as Fairy[])[index]?.ball.GetPosition() ?? {};
      const { root } = level;
      return {
        x: (root.x + realWidth / 2 - x * 32 * root.scale.x) * camera.scale.x,
        y: (root.y + realHeight / 2 - y * 32 * root.scale.y) * camera.scale.y,
      };
    },
    film: async () => {
      const frames: World[] = [];
      const end = performance.now() + 400;
      while (performance.now() < end) {
        frames.push(snapshot());
        await new Promise(requestAnimationFrame);
      }
      return frames;
    },
    record: () => {
      frames = [];
      const tick = () => {
        const { pers1, pers2 } = helpers.level();
        frames.push({
          time: performance.timeOrigin + performance.now(),
          fireboy: helpers.where(pers1),
          watergirl: helpers.where(pers2),
        });
        request = requestAnimationFrame(tick);
      };
      tick();
    },
    stopRecording: () => {
      cancelAnimationFrame(request);
      return frames;
    },
  };
}
