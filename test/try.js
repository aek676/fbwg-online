// Opens two windows, one per simulated computer, already in the same room.
import { twoComputers } from "./computers.js";

const { a, b, close } = await twoComputers({
  headless: false,
  beforeLoad: () => {
    const wait = setInterval(() => {
      const game = window.Phaser?.GAMES?.[0];
      if (!game?.load.hasLoaded || game.state.current !== "load") return;
      clearInterval(wait);
      game.config.devSkipAds = true;
      h5branding.SplashLoader.getInstance().onPlayButtonClick();
    }, 200);
  },
});
const status = (page) => page.locator("#fbwg-online #status").textContent();
await a.click("#fbwg-online #create");
let code;
while (!(code = (await status(a)).match(/Sala (\w+)/)?.[1])) await a.waitForTimeout(100);
await b.fill("#fbwg-online #code", code);
await b.click("#fbwg-online #join");
console.log("Ventana 1: Fireboy. Ventana 2: Watergirl. Cierra una para terminar.");
if (process.env.SECONDS_OPEN) {
  await a.waitForTimeout(process.env.SECONDS_OPEN * 1000);
  console.log(await status(a), "|", await status(b));
} else await Promise.race([a, b].map((p) => p.waitForEvent("close", { timeout: 0 })));
await close().catch(() => {});
process.exit(0);
