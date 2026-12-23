// What every automatic test needs: two computers in a room, and checks.
// The arguments start with <ping ms> <jitter ms> <loss %> <game>.
import type { Page } from "playwright-core";

import type { Game } from "../../src/game/types.ts";
import { type Computer, twoComputers } from "./computers.ts";
import { chosenBrowsers } from "./containers.ts";
import { installHelpers } from "./page.ts";

const [ping, jitter, loss, game, ...rest] = process.argv.slice(2);
/** The arguments of each test, after the network and the game. */
export const args = rest;
export const { a, b, close } = await twoComputers({
  headless: true,
  game: Number(game),
  browsers: chosenBrowsers(),
  ping: Number(ping),
  jitter: Number(jitter),
  loss: Number(loss),
});
let failures = 0;

export const both = <T>(fn: () => T) => Promise.all([a.page.evaluate(fn), b.page.evaluate(fn)]);
export const status = (page: Page) => page.locator("#fbwg-online #status").textContent();
export const playing = () => window.fbwg?.sync.running && !helpers.game().physics.box2d.paused;

export function check(name: string, ok: boolean, detail: unknown = "") {
  if (!ok) failures++;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${text}`);
}

/** Checks that something becomes true in both games. */
export async function until(name: string, condition: () => unknown, timeout = 15_000) {
  const wait = ({ page }: Computer) =>
    page.waitForFunction(condition, null, { timeout }).then(
      () => true,
      () => false,
    );
  const [okA, okB] = await Promise.all([wait(a), wait(b)]);
  check(name, okA && okB, okA && okB ? "" : `(a: ${okA}, b: ${okB})`);
}

export async function hold(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  await Bun.sleep(ms);
  await page.keyboard.up(key);
}

export async function enterRoom() {
  await both(installHelpers);
  await a.page.click("#fbwg-online #create");
  await a.page.waitForFunction(() => {
    const panel = document.querySelector("#fbwg-online")?.shadowRoot;
    return panel?.getElementById("status")?.textContent?.startsWith("Room");
  });
  const code = (await status(a.page))?.match(/Room (\w+)/)?.[1] ?? "";
  await b.page.fill("#fbwg-online #code", code);
  await b.page.click("#fbwg-online #join");
  await until("room connects", () => window.fbwg?.sync.online);
}

/** Skips the splash screen, which all but the last game have. A new profile may go into level 1. */
export async function openMenu() {
  await until("game loads", () => {
    const game = helpers.game() as unknown as {
      state: { current: string };
      load: { hasLoaded: boolean };
    };
    return !["boot", "load"].includes(game.state.current) || game.load.hasLoaded;
  });
  await both(() => {
    const { config, state } = helpers.game() as Game & { config: { devSkipAds: boolean } };
    config.devSkipAds = true;
    // The visible button needs a third-party script that the tests block.
    if (state.current === "load" && "h5branding" in window)
      h5branding.SplashLoader.getInstance().onPlayButtonClick();
  });
  await until("menu opens", () =>
    ["menu", "levelMenu", "level"].includes(helpers.game().state.current),
  );
}

/** The files of all the levels of the game. */
export const levelFiles = () =>
  a.page.evaluate(() => {
    const temples = helpers.game().progress?.get("temples") ?? [];
    return temples.flatMap(({ levels }) => levels.map(({ filename }) => filename));
  });

/** The host opens a level, from wherever it is, and both play it. */
export async function startLevel(file: string) {
  const before = await a.page.evaluate((file) => {
    const game = helpers.game();
    const temples = game.progress?.get("temples") ?? [];
    game.currentTemple = temples.find(({ levels }) => levels.some((l) => l.filename === file));
    const data = game.currentTemple?.levels.find((level) => level.filename === file);
    if (!data) throw new Error(`There is no level ${file}`);
    if (["level", "endGame"].includes(game.state.current)) {
      helpers.level().levelData = data;
      helpers.level().retry();
    } else {
      game.state.add("level", requirejs("States/Level/Level"));
      game.state.fade("level", true, false, data);
    }
    return window.fbwg?.sync.round ?? 0;
  }, file);
  await Promise.all(
    [a, b].map(({ page }) =>
      page.waitForFunction(
        ([file, before]) =>
          window.fbwg?.sync.running &&
          !helpers.game().physics.box2d.paused &&
          window.fbwg.sync.round > before &&
          helpers.level().levelData.filename === file,
        [file, before] as const,
        { timeout: 25_000 },
      ),
    ),
  );
}

/** Runs a test, reports page errors and exits. */
export async function run(test: () => Promise<void>) {
  try {
    await test();
  } catch (error) {
    const [statusA, statusB] = await Promise.all([status(a.page), status(b.page)]);
    check(String(error).split("\n")[0] ?? "", false, `(a: ${statusA} | b: ${statusB})`);
  }
  for (const [name, { errors }] of Object.entries({ a, b }))
    for (const error of new Set(errors)) check(`no page errors in ${name}`, false, error);
  await close();
  console.log(failures ? `${failures} failures` : "all ok");
  process.exit(failures ? 1 : 0);
}
