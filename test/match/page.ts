// Helpers that run inside the page, next to the game.
import type { Game, Level, Vec2 } from "../../src/game/types.ts";

export interface Frame {
  time: number;
  fireboy: Vec2;
  watergirl: Vec2;
}

interface HasBody {
  body?: { data?: { GetPosition(): Vec2 } };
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
  const sync = () => {
    if (!window.fbwg) throw new Error("No room yet");
    return window.fbwg.sync;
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
      const body = sync().local.body.data;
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
        taken: sync().diamonds.map((d) => d.taken),
        diamonds: [pers1.data.diamonds, pers2.data.diamonds],
      };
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
