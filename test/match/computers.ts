// Starts two browsers with the extension, one on each simulated computer.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { PeerServer } from "peer";
import { chromium, type Page, type Route } from "playwright-core";

const root = path.resolve(import.meta.dirname, "../..");
const cache = path.join(root, ".cache");
const GAME =
  "https://html5.gamedistribution.com/rvvASMiM/a55c9cc9c21e4fc683c8c6857f3d0c75/index.html";
const BROWSER = process.env.CHROMIUM ?? "chromium-browser";

export interface Computer {
  page: Page;
  errors: string[];
}

interface Options {
  headless: boolean;
  beforeLoad?: () => void;
}

export async function twoComputers(options: Options) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fbwg-"));
  startSignaling(tmp);
  const [a, b] = await Promise.all([
    open(tmp, "a", "10.77.1.1", options),
    open(tmp, "b", "10.77.2.1", options),
  ]);
  const close = async () => {
    await Promise.all([a, b].map(({ page }) => page.context().close()));
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { a, b, close };
}

/** The server that puts both players in touch. */
function startSignaling(tmp: string) {
  const [key, cert] = [path.join(tmp, "key.pem"), path.join(tmp, "cert.pem")];
  const options = "req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=test".split(" ");
  Bun.spawnSync(["openssl", ...options, "-keyout", key, "-out", cert]);
  PeerServer({
    port: 9000,
    ssl: { key: fs.readFileSync(key, "utf8"), cert: fs.readFileSync(cert, "utf8") },
  });
}

async function open(tmp: string, side: string, gateway: string, options: Options) {
  const browser = path.join(tmp, `browser-${side}`);
  const script = `#!/bin/sh\nexec ip netns exec ${side} ${BROWSER} "$@"\n`;
  fs.writeFileSync(browser, script, { mode: 0o755 });
  const extension = path.join(root, "dist");
  const context = await chromium.launchPersistentContext(path.join(tmp, side), {
    executablePath: browser,
    headless: options.headless,
    ignoreHTTPSErrors: true,
    viewport: options.headless ? { width: 800, height: 500 } : null,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      "--no-sandbox",
      "--mute-audio",
      "--use-angle=gl-egl",
      "--ignore-gpu-blocklist",
      // The simulated network has private addresses only.
      "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,LocalNetworkAccessChecksWebRTC",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  await context.route("**/*", serve);
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(8000);
  const computer: Computer = { page, errors: [] };
  page.on("pageerror", (error) => {
    // The game animates its diamonds up to 2 s after creating them, even if the level is gone.
    if (error.message.endsWith("reading 'add')")) return;
    computer.errors.push(error.stack ?? error.message);
  });
  const server = {
    host: gateway,
    port: 9000,
    path: "/",
    secure: true,
    config: { iceServers: [] },
  };
  await page.addInitScript((s) => localStorage.setItem("fbwg-server", s), JSON.stringify(server));
  if (options.beforeLoad) await page.addInitScript(options.beforeLoad);
  await page.goto(GAME);
  await page.waitForFunction(() => window.Phaser?.GAMES[0]?.progress, null, { timeout: 30_000 });
  return computer;
}

/** Game files are downloaded once; ads and trackers are blocked. */
async function serve(route: Route) {
  const url = new URL(route.request().url());
  if (url.hostname.startsWith("10.77.")) return route.continue();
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
