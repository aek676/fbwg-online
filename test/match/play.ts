// Plays a real match between two simulated computers and compares both games.
// Usage: bun play.ts <ping ms> <jitter ms> <loss %> [move] [objects] [rules]
import type { Page } from "playwright-core";

import type { Vec2 } from "../../src/game/types.ts";
import { type Computer, twoComputers } from "./computers.ts";
import { type Frame, installHelpers } from "./page.ts";

const [ping, jitter, loss, ...parts] = process.argv.slice(2);
const { a, b, close } = await twoComputers({
  headless: true,
  ping: Number(ping),
  jitter: Number(jitter),
  loss: Number(loss),
});
let failures = 0;

const wants = (part: string) => parts.length === 0 || parts.includes(part);
const both = <T>(fn: () => T) => Promise.all([a.page.evaluate(fn), b.page.evaluate(fn)]);
const status = (page: Page) => page.locator("#fbwg-online #status").textContent();
const near = (p: Vec2, q: Vec2 | undefined, max: number) =>
  q !== undefined && Math.hypot(p.x - q.x, p.y - q.y) < max;

function check(name: string, ok: boolean, detail: unknown = "") {
  if (!ok) failures++;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${text}`);
}

/** Checks that something becomes true in both games. */
async function until(name: string, condition: () => unknown, timeout = 15_000) {
  const wait = ({ page }: Computer) =>
    page.waitForFunction(condition, null, { timeout }).then(
      () => true,
      () => false,
    );
  const [okA, okB] = await Promise.all([wait(a), wait(b)]);
  check(name, okA && okB, okA && okB ? "" : `(a: ${okA}, b: ${okB})`);
}

async function hold(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await Bun.sleep(ms);
  await page.keyboard.up(key);
}

const playing = () => window.fbwg?.sync.running && !helpers.game().physics.box2d.paused;

async function enterRoom() {
  await both(installHelpers);
  await a.page.click("#fbwg-online #create");
  await a.page.waitForFunction(() => {
    const panel = document.querySelector("#fbwg-online")?.shadowRoot;
    return panel?.getElementById("status")?.textContent?.startsWith("Sala");
  });
  const code = (await status(a.page))?.match(/Sala (\w+)/)?.[1] ?? "";
  await b.page.fill("#fbwg-online #code", code);
  await b.page.click("#fbwg-online #join");
  await until("room connects", () => window.fbwg?.sync.online);
}

async function startLevel() {
  await until("game loads", () => {
    const game = helpers.game() as unknown as {
      state: { current: string };
      load: { hasLoaded: boolean };
    };
    return game.state.current === "load" && game.load.hasLoaded;
  });
  await both(() => {
    (helpers.game() as unknown as { config: { devSkipAds: boolean } }).config.devSkipAds = true;
    // The visible button needs a third-party script that the tests block.
    h5branding.SplashLoader.getInstance().onPlayButtonClick();
  });
  await until("menu opens", () =>
    ["menu", "levelMenu", "level"].includes(helpers.game().state.current),
  );
  await a.page.evaluate(() => {
    const game = helpers.game();
    const temple = game.progress?.get("temples")[0];
    const level = temple?.levels[0];
    if (!level) throw new Error("No levels");
    game.currentTemple = temple;
    game.state.add("level", requirejs("States/Level/Level"));
    game.state.fade("level", true, false, level);
  });
  await until("both start the level", playing, 25_000);
}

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

  await b.page.evaluate(() => window.fbwg?.sync.local.kill());
  await until("death is shared", () => helpers.game().state.current === "endGame", 6000);
  await Bun.sleep(500);
  await b.page.evaluate(() => helpers.level().retry());
  await until("restart is shared", playing);
  const [roundA, roundB] = await both(() => window.fbwg?.sync.round);
  check("same round", roundA === roundB, `(${roundA}, ${roundB})`);

  // The guest chooses another level while the host is already restarting.
  await a.page.evaluate(() => helpers.level().retry());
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

try {
  await enterRoom();
  await startLevel();
  if (wants("move")) await testMovement();
  if (wants("objects")) await testObjects();
  if (wants("rules")) await testRules();
} catch (error) {
  const [statusA, statusB] = await Promise.all([status(a.page), status(b.page)]);
  check(String(error).split("\n")[0] ?? "", false, `(a: ${statusA} | b: ${statusB})`);
}
for (const [name, { errors }] of Object.entries({ a, b }))
  for (const error of new Set(errors)) check(`no page errors in ${name}`, false, error);
await close();
console.log(failures ? `${failures} failures` : "all ok");
process.exit(failures ? 1 : 0);
