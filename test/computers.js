// Starts two browsers with the extension, one on each simulated computer.
import { chromium } from "playwright-core";
import { PeerServer } from "peer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(root, ".cache");
const GAME = "https://html5.gamedistribution.com/rvvASMiM/a55c9cc9c21e4fc683c8c6857f3d0c75/index.html";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fbwg-"));

function startSignaling() {
  const [key, cert] = [path.join(tmp, "key.pem"), path.join(tmp, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
    "-subj", "/CN=test", "-keyout", key, "-out", cert], { stdio: "ignore" });
  PeerServer({ port: 9000, ssl: { key: fs.readFileSync(key, "utf8"), cert: fs.readFileSync(cert, "utf8") } });
}

// Game files are downloaded once; ads and trackers are blocked.
async function serve(route) {
  const url = new URL(route.request().url());
  if (url.hostname.startsWith("10.77.")) return route.continue();
  if (url.hostname !== "html5.gamedistribution.com") return route.abort();
  const file = path.join(cache, createHash("sha1").update(url.pathname).digest("hex"));
  if (!fs.existsSync(file)) {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(file + ".type", response.headers()["content-type"] ?? "");
    fs.writeFileSync(file, await response.body());
  }
  const contentType = fs.readFileSync(file + ".type", "utf8");
  return route.fulfill({ body: fs.readFileSync(file), contentType });
}

async function open(side, gateway, { headless, beforeLoad }) {
  const wrapper = path.join(tmp, `browser-${side}`);
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ip netns exec ${side} chromium-browser "$@"\n`, { mode: 0o755 });
  const extension = path.join(root, "extension");
  const context = await chromium.launchPersistentContext(path.join(tmp, side), {
    executablePath: wrapper,
    headless,
    ignoreHTTPSErrors: true,
    viewport: headless ? { width: 800, height: 500 } : null,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, "--no-sandbox",
      "--use-angle=gl-egl", "--ignore-gpu-blocklist", "--mute-audio", "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,LocalNetworkAccessChecksWebRTC",
      "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  await context.route("**/*", serve);
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  if (process.env.DEBUG) page.on("console", (m) => /error|warn/.test(m.type()) && console.log(side, m.text()));
  const server = { host: gateway, port: 9000, path: "/", secure: true, config: { iceServers: [] } };
  await page.addInitScript((s) => localStorage.setItem("fbwg-server", s), JSON.stringify(server));
  if (beforeLoad) await page.addInitScript(beforeLoad);
  await page.goto(GAME);
  await page.waitForFunction(() => window.Phaser?.GAMES?.[0]?.progress, null, { timeout: 30000 });
  return page;
}

export async function twoComputers(options = {}) {
  startSignaling();
  const pages = await Promise.all([open("a", "10.77.1.1", options), open("b", "10.77.2.1", options)]);
  const close = async () => {
    await Promise.all(pages.map((p) => p.context().close()));
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { a: pages[0], b: pages[1], close };
}
