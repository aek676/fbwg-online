// Starts two browsers with the extension, one on each simulated computer.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { BrowserContext, Page, Route } from "playwright-core";

import manifest from "../../static/manifest.json";
import { startRelay } from "../room/relay.ts";
import {
  type Browser,
  createComputers,
  HOST,
  type LaunchOptions,
  type Network,
  type Side,
} from "./containers.ts";
import { addExtension } from "./firefox.ts";

const root = path.resolve(import.meta.dirname, "../..");
const cache = path.join(root, ".cache");

/** The games leave timers when a level ends: the shine of a diamond, the sound of a platform. */
const LATE_TIMERS =
  /of null \(reading '(add|level|createBufferSource)'\)$|property "(add|level|createBufferSource)", .+ is null$/;

export interface Computer {
  page: Page;
  errors: string[];
}

interface Options extends Network {
  game: number; // its number in the saga
  browsers: [Browser, Browser];
  headless: boolean;
  beforeLoad?: () => void;
}

export async function twoComputers(options: Options) {
  const extension = path.join(root, "dist");
  const { headless, ping, jitter, loss } = options;
  const computers = createComputers({ ping, jitter, loss, window: !headless, mounts: [extension] });
  const relay = startRelay(computers.certificate()); // puts both players in touch
  const start = async (side: Side, browser: Browser) => {
    const context = await computers.launch(
      side,
      browser,
      browserOptions(extension, headless, browser),
    );
    if (browser === "firefox") await addExtension(computers.debugSocket(side), extension);
    return open(context, `wss://${HOST}:${relay.port}`, options);
  };
  const [a, b] = await Promise.all([
    start("a", options.browsers[0]),
    start("b", options.browsers[1]),
  ]);
  const close = async () => {
    await Promise.all([a, b].map(({ page }) => page.context().close()));
    relay.stop(true);
    computers.close();
  };
  return { a, b, close };
}

function browserOptions(extension: string, headless: boolean, browser: Browser): LaunchOptions {
  const common = { headless, viewport: headless ? { width: 800, height: 500 } : null };
  if (browser === "firefox") return common;
  return {
    ...common,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      "--mute-audio",
      "--use-angle=gl-egl",
      "--ignore-gpu-blocklist",
      "--disable-backgrounding-occluded-windows",
    ],
  };
}

async function open(context: BrowserContext, relay: string, options: Options) {
  await context.route("**/*", serve);
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(8000);
  const computer: Computer = { page, errors: [] };
  page.on("pageerror", (error) => {
    if (LATE_TIMERS.test(error.message)) return;
    computer.errors.push(error.stack ?? error.message);
  });
  const servers = { urls: [relay], iceServers: [] };
  await page.addInitScript((s) => localStorage.setItem("fbwg-relay", s), JSON.stringify(servers));
  if (options.beforeLoad) await page.addInitScript(options.beforeLoad);
  const site = manifest.content_scripts[0]?.matches[options.game - 1];
  if (!site) throw new Error(`There is no game ${options.game}`);
  await page.goto(site.replace("*", "index.html"));
  await page.waitForFunction(() => window.Phaser?.GAMES[0]?.progress, null, { timeout: 30_000 });
  return computer;
}

/** Game files are downloaded once; ads and trackers are blocked. */
async function serve(route: Route) {
  const url = new URL(route.request().url());
  if (url.hostname === HOST) return route.continue();
  if (url.hostname !== "html5.gamedistribution.com") return route.abort();
  const file = path.join(cache, createHash("sha1").update(url.pathname).digest("hex"));
  if (!fs.existsSync(file)) {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(`${file}.type`, response.headers()["content-type"] ?? "");
    fs.writeFileSync(file, await response.body());
  }
  const contentType = fs.readFileSync(`${file}.type`, "utf8");
  return route.fulfill({ body: fs.readFileSync(file), contentType });
}
