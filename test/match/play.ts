// Plays a real match between two simulated computers and compares both games.
// Usage: bun play.ts <ping ms> <jitter ms> <loss %> <game> <part...>, see PARTS
import type { Page } from "playwright-core";

import type { Vec2 } from "../../src/game/types.ts";
import type { Computer } from "./computers.ts";
import type { Frame } from "./page.ts";
import {
  a,
  args,
  b,
  both,
  check,
  enterRoom,
  hold,
  levelFiles,
  openMenu,
  playing,
  run,
  startLevel,
  status,
  until,
} from "./session.ts";

const near = (p: Vec2, q: Vec2 | undefined, max: number) =>
  q !== undefined && Math.hypot(p.x - q.x, p.y - q.y) < max;

/** Both move at once with the keyboard. */
async function testMovement() {
  await both(() => {
    helpers.record();
    if (window.fbwg) Object.assign(window.fbwg.sync.stats, { frames: 0, late: 0, snaps: 0 });
  });
  const fireboy = async ({ page }: Computer) => {
    await page.keyboard.down("ArrowRight");
    await Bun.sleep(700);
    await hold(page, "ArrowUp", 80);
    await Bun.sleep(300);
    await page.keyboard.up("ArrowRight");
    await Bun.sleep(300);
    await hold(page, "ArrowLeft", 600);
  };
  const watergirl = async ({ page }: Computer) => {
    await hold(page, "d", 500);
    await Bun.sleep(200);
    await hold(page, "w", 80);
    await Bun.sleep(500);
    await hold(page, "ArrowLeft", 400); // the guest may use the arrows too
  };
  await Promise.all([fireboy(a), watergirl(b)]);
  await Bun.sleep(900);

  const [framesA, framesB] = await both(() => helpers.stopRecording());
  const [worldA, worldB] = await both(() => helpers.world());
  check(
    "characters end in the same place",
    near(worldA.fireboy, worldB.fireboy, 0.1) && near(worldA.watergirl, worldB.watergirl, 0.1),
  );
  await report("host ", a, framesA, framesB, "watergirl");
  await report("guest", b, framesB, framesA, "fireboy");
}

async function report(
  name: string,
  { page }: Computer,
  seen: Frame[],
  real: Frame[],
  who: "fireboy" | "watergirl",
) {
  const { shift, error } = delayOf(real, seen, who);
  const stats = await page.evaluate(() => {
    const sync = window.fbwg?.sync;
    return { ...sync?.stats, buffer: sync?.clock.delay, fps: helpers.game().time.fps };
  });
  const late = (100 * (stats.late ?? 0)) / (stats.frames ?? 1);
  console.log(
    `     ${name}: sees the other ${shift} ms behind, path error ${error.toFixed(3)}, ` +
      `late frames ${late.toFixed(1)}%, snaps ${stats.snaps}, buffer ${stats.buffer?.toFixed()} ms, ` +
      `${stats.fps} fps, biggest step ${biggestStep(seen, who).toFixed(2)} ` +
      `(real ${biggestStep(real, who).toFixed(2)}) | ${await status(page)}`,
  );
}

/** How far behind each player sees the other: the shift that fits best. */
function delayOf(real: Frame[], seen: Frame[], who: "fireboy" | "watergirl") {
  let best = { shift: 0, error: Number.POSITIVE_INFINITY };
  for (let shift = 0; shift <= 600; shift += 5) {
    let [sum, count, i] = [0, 0, 0];
    for (const frame of seen) {
      const time = frame.time - shift;
      while ((real[i + 1]?.time ?? time) < time) i++;
      const match = real[i];
      if (!match || match.time > time) continue;
      sum += Math.hypot(match[who].x - frame[who].x, match[who].y - frame[who].y);
      count++;
    }
    if (count && sum / count < best.error) best = { shift, error: sum / count };
  }
  return best;
}

function biggestStep(frames: Frame[], who: "fireboy" | "watergirl") {
  const steps = frames.slice(1).map((frame, i) => {
    const before = (frames[i] as Frame)[who];
    return Math.hypot(frame[who].x - before.x, frame[who].y - before.y);
  });
  return Math.max(...steps);
}

// How long things take to move depends on the frame rate: no fixed times.

/** Holds a key until something happens. If it never does, the next check says so. */
async function holdUntil(page: Page, key: string, reaction: () => Promise<unknown>) {
  await page.keyboard.down(key);
  await reaction().catch(() => {});
  await page.keyboard.up(key);
}

/** Waits until what `read` returns stops changing in both games. */
async function atRest(read: () => unknown) {
  let last: unknown;
  for (let i = 0; i < 40; i++) {
    const now = await both(read);
    if (Bun.deepEquals(now, last)) return;
    last = now;
    await Bun.sleep(500);
  }
}

/** The guest moves things that both can touch. */
async function testObjects() {
  await b.page.evaluate(() => {
    const { x, y } = helpers.where(helpers.device("lever"));
    helpers.jump(x - 2.5, y + 0.3);
  });
  await Bun.sleep(500);
  const pulled = () => helpers.device("lever")?.state === 1;
  await holdUntil(b.page, "a", () => b.page.waitForFunction(pulled));
  await atRest(() => helpers.world().platforms);
  let [worldA, worldB] = await both(() => helpers.world());
  check("guest moves the lever", worldA.lever === 1 && worldB.lever === 1);
  check(
    "platforms match",
    worldA.platforms.every((p, i) => near(p, worldB.platforms[i], 0.15)),
    [worldA.platforms, worldB.platforms],
  );

  const before = worldB.box;
  await b.page.evaluate(() => {
    const { x, y } = helpers.where(helpers.device("box"));
    helpers.jump(x + 2.2, y);
  });
  await Bun.sleep(400);
  const pushed = (from: Vec2) => {
    const { x, y } = helpers.world().box;
    return Math.hypot(x - from.x, y - from.y) > 1;
  };
  await holdUntil(b.page, "d", () => b.page.waitForFunction(pushed, before));
  await atRest(() => helpers.world().box);
  [worldA, worldB] = await both(() => helpers.world());
  check("guest moves the box", !near(before, worldB.box, 0.5));
  check("box matches", near(worldA.box, worldB.box, 0.15), [worldA.box, worldB.box]);
}

/** Waits until something is there in both games: slow computers need a while. */
async function reaches(
  name: string,
  position: () => Promise<number[]>,
  there: (x: number) => boolean,
) {
  const limit = Date.now() + 10_000;
  let at = await position();
  while (!at.every(there) && Date.now() < limit) {
    await Bun.sleep(100);
    at = await position();
  }
  check(name, at.every(there), at);
  return at;
}

/** A fairy follows the last player who grabbed it. */
async function testFairies() {
  const position = async () => {
    const found = await both(() => helpers.level().fairies?.[0]?.ball.GetPosition().x);
    return found.map(Number);
  };
  const drag = async ({ page }: Computer, distance: number) => {
    const { x, y } = await page.evaluate(() => helpers.pointAt(0));
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + distance, y, { steps: 10 });
  };
  // The x axis of the game grows to the left.
  const [start = 0] = await position();
  await drag(b, 100);
  await reaches("the guest drags a fairy", position, (x) => x < start - 2);
  await drag(a, -100); // the guest has not let go of it yet
  await reaches("the host takes it", position, (x) => x > start - 1);
  const dragging = await b.page.evaluate(() => helpers.level().fairies?.[0]?.dragging);
  check("the guest drops it", dragging === "canceled");
  await Promise.all([a.page.mouse.up(), b.page.mouse.up()]);
}

/** A friend obeys the first player who moves it, until they stop. */
async function testFriends() {
  const position = async () => await both(() => helpers.where(helpers.level().friends?.[0]).x);
  // The x axis of the game grows to the left.
  const [start] = await position();
  await b.page.keyboard.down("j");
  await reaches("the guest moves a friend", position, (x) => x < start - 0.5);
  await a.page.keyboard.down("g");
  const right = await reaches("it does not obey the host yet", position, (x) => x < start - 2);
  await b.page.keyboard.up("j");
  await reaches("then it does", position, (x) => x > Math.max(...right) + 1);
  await a.page.keyboard.up("g");

  const kill = () => void helpers.level().friends?.[0]?.kill();
  await b.page.evaluate(kill);
  await Bun.sleep(2500);
  const [endedA, endedB] = await both(() => helpers.level().ended);
  check("only the one who moves a friend can lose it", !endedA && !endedB);
  await a.page.evaluate(kill);
  await until("the death of a friend is shared", () => helpers.level().ended, 6000);
}

async function testRules() {
  await b.page.evaluate(() => {
    const { children } = helpers.game().layers.underGround;
    const { x, y } = helpers.where(children.find((c) => c.grabbed && c.data?.char === "wg"));
    helpers.jump(x, y);
  });
  await Bun.sleep(1000);
  const [worldA, worldB] = await both(() => helpers.world());
  check(
    "diamonds match",
    worldB.taken.includes(true) &&
      Bun.deepEquals([worldA.taken, worldA.diamonds], [worldB.taken, worldB.diamonds]),
    worldB.diamonds,
  );

  await a.page.keyboard.press("p");
  await until("pause is shared", () => helpers.game().paused, 3000);
  await b.page.keyboard.press("p");
  await until("resume is shared", () => !helpers.game().paused, 3000);

  await b.page.evaluate(() => void window.fbwg?.sync.shared?.local.kill());
  await until("death is shared", () => helpers.level().ended, 6000);
  await Bun.sleep(500);
  await b.page.evaluate(() => void helpers.level().retry());
  await until("restart is shared", playing);
  const [roundA, roundB] = await both(() => window.fbwg?.sync.round);
  check("same round", roundA === roundB, `(${roundA}, ${roundB})`);

  // The guest chooses another level while the host is already restarting.
  await a.page.evaluate(() => void helpers.level().retry());
  await Bun.sleep(300);
  await b.page.evaluate(() => {
    const other = helpers.game().progress?.get("temples")[0]?.levels[1];
    if (!other) throw new Error("No second level");
    helpers.level().levelData = other;
    helpers.level().retry();
  });
  await until("both start again", () => {
    const sync = window.fbwg?.sync;
    return sync?.running && sync.round > 2;
  });
  await Bun.sleep(1500);
  const [levelA, levelB] = await both(() => helpers.level().levelData.filename);
  check("the host's level wins", levelA === levelB, `(${levelA}, ${levelB})`);

  await b.page.evaluate(() => window.fbwg?.room.disconnect());
  await Bun.sleep(500);
  const back = () => window.fbwg?.sync.online && window.fbwg.sync.running;
  await until("reconnects", back, 20_000);
  await until("both play again", playing);

  await Bun.sleep(500);
  await both(() => {
    const { door1, door2 } = helpers.level();
    const { x, y } = helpers.where(window.fbwg?.sync.isHost ? door1 : door2);
    helpers.jump(x, y + 1.2);
  });
  const finished = () => helpers.level().ended && helpers.game().state.current === "endGame";
  await until("both finish", finished, 10_000);
}

/** Each part, with its level if it is not the first one. */
const PARTS: Record<string, { test(): Promise<void>; level?: string }> = {
  move: { test: testMovement },
  rules: { test: testRules },
  objects: { test: testObjects }, // made for the first level of the first game
  fairies: { test: testFairies, level: "tutorials/levels/fairies_000.json" }, // of the sixth
  friends: { test: testFriends, level: "friends/levels/tut_fat.json" }, // of the seventh
};

await run(async () => {
  await enterRoom();
  await openMenu();
  const [first = ""] = await levelFiles();
  for (const name of args) {
    const part = PARTS[name];
    if (!part) throw new Error(`There is no part called ${name}`);
    await startLevel(part.level ?? first);
    await part.test();
  }
});
