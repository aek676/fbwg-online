// Opens two windows, one per simulated computer, already in the same room.
// Usage: mise run try [ping ms] [jitter ms] [loss %] [game]
import type { Game } from "../../src/game/types.ts";
import { twoComputers } from "./computers.ts";
import { chosenBrowsers } from "./containers.ts";

const [ping = "50", jitter = "5", loss = "0", game = "1"] = process.argv.slice(2);
const { a, b, close } = await twoComputers({
  headless: false,
  game: Number(game),
  browsers: chosenBrowsers(),
  ping: Number(ping),
  jitter: Number(jitter),
  loss: Number(loss),
  beforeLoad: () => {
    const wait = setInterval(() => {
      const game = window.Phaser?.GAMES[0] as
        (Game & { load: { hasLoaded: boolean }; config: object }) | undefined;
      if (!game?.load.hasLoaded || game.state.current === "boot") return;
      clearInterval(wait);
      // Only one of the windows can have the focus.
      Object.assign(game.config, { devSkipAds: true, pauseOnBlur: false });
      if (game.state.current === "load" && "h5branding" in window)
        h5branding.SplashLoader.getInstance().onPlayButtonClick();
    }, 200);
  },
});
const status = () => a.page.locator("#fbwg-online #status").textContent();
await a.page.click("#fbwg-online #create");
let code: string | undefined;
while (!code) {
  await Bun.sleep(100);
  code = (await status())?.match(/Room (\w+)/)?.[1];
}
await b.page.fill("#fbwg-online #code", code);
await b.page.click("#fbwg-online #join");
console.log("Window 1: Fireboy. Window 2: Watergirl. Close one to finish.");
await Promise.race([a, b].map(({ page }) => page.waitForEvent("close", { timeout: 0 })));
await close().catch(() => {});
process.exit(0);
