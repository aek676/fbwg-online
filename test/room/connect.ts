// Connects real browsers on the two simulated computers:
//   test/match/net.sh <delay> <jitter> <loss> bun test/room/connect.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { chromium, type Page } from "playwright-core";

import { newCode, type RoomStatus } from "../../src/room/index.ts";
import { startRelay } from "./relay.ts";

const BROWSER = process.env.CHROMIUM ?? "chromium-browser";
const PAGE_URL = "https://fbwg.test/";
const SECONDS = 10;

const started = performance.now();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fbwg-room-"));
const relay = startRelay(tmp, 9001);
const bundle = await Bun.build({ entrypoints: [path.join(import.meta.dirname, "page.ts")] });
const script = await bundle.outputs[0]?.text();
const code = newCode();
const errors: string[] = [];

async function computer(side: string, gateway: string) {
  const browser = path.join(tmp, `browser-${side}`);
  const launcher = `#!/bin/sh\nexec ip netns exec ${side} ${BROWSER} "$@"\n`;
  fs.writeFileSync(browser, launcher, { mode: 0o755 });
  const context = await chromium.launchPersistentContext(path.join(tmp, side), {
    executablePath: browser,
    ignoreHTTPSErrors: true,
    args: [
      "--no-sandbox",
      // The simulated network has private addresses only.
      "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,LocalNetworkAccessChecksWebRTC",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
    ],
  });
  await context.route(`${PAGE_URL}**`, (route) =>
    route.request().url() === PAGE_URL
      ? route.fulfill({ contentType: "text/html", body: '<script src="page.js"></script>' })
      : route.fulfill({ contentType: "text/javascript", body: script }),
  );
  const servers = { urls: [`wss://${gateway}:9001`], iceServers: [] };
  await context.addInitScript(
    (s) => localStorage.setItem("fbwg-relay", s),
    JSON.stringify(servers),
  );
  const tab = async () => {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${side}: ${error.message}`));
    await page.goto(PAGE_URL);
    return page;
  };
  return { context, tab };
}

const open = (page: Page, isHost: boolean) =>
  page.evaluate(([c, h]) => window.player.open(c, h), [code, isHost] as const);
const seen = (page: Page) => page.evaluate(() => window.player.seen);

async function waitFor(page: Page, status: RoomStatus) {
  await page.waitForFunction((s) => window.player.seen.status === s, status, { timeout: 20_000 });
}

async function step(name: string, run: () => Promise<string | undefined>) {
  const start = performance.now();
  const detail = await run();
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`ok ${name} (${seconds} s)${detail ? `: ${detail}` : ""}`);
}

/** Cuts or restores the traffic between the two computers, not to the relay. */
function cut(on: boolean) {
  const commands = on
    ? [
        "add table ip cut",
        "add chain ip cut forward { type filter hook forward priority 0; policy drop; }",
      ]
    : ["delete table ip cut"];
  for (const command of commands) assert.equal(Bun.spawnSync(["nft", command]).exitCode, 0);
}

const [a, b] = await Promise.all([computer("a", "10.77.1.1"), computer("b", "10.77.2.1")]);
try {
  const [host, guest] = await Promise.all([a.tab(), b.tab()]);
  const both = (status: RoomStatus) => Promise.all([waitFor(host, status), waitFor(guest, status)]);

  await step("connect", async () => {
    await open(host, true);
    await open(guest, false);
    await both("connected");
    return undefined;
  });

  await step("snapshots and events", async () => {
    const pages = [host, guest];
    await Promise.all(pages.map((page) => page.evaluate((s) => window.player.play(s), SECONDS)));
    await Bun.sleep(1000); // let the last ones arrive
    const report: string[] = [];
    for (const [i, page] of pages.entries()) {
      const { events, delays } = await seen(page);
      assert.deepEqual(events, [...Array(SECONDS * 10).keys()], "events lost or out of order");
      delays.sort((x, y) => x - y);
      const at = (q: number) => delays[Math.floor(delays.length * q)] ?? Number.NaN;
      const ping = await page.evaluate(() => window.player.ping());
      report.push(
        `${["host", "guest"][i]} got ${delays.length}/${SECONDS * 60} snapshots, ` +
          `median ${at(0.5).toFixed(0)} ms, p99 ${at(0.99).toFixed(0)} ms, ping ${ping} ms`,
      );
      assert(delays.length > SECONDS * 60 * 0.85, "too many snapshots lost");
      assert(at(0.99) < 100, `p99 too high: ${at(0.99)} ms`);
    }
    return report.join("; ");
  });

  await step("third player waits until the seat is free", async () => {
    const third = await b.tab();
    await open(third, false);
    await waitFor(third, "full");
    assert.equal((await seen(host)).disconnects, 0);
    assert.equal((await seen(guest)).disconnects, 0);
    // It gets in as soon as the seat is free.
    await guest.evaluate(() => window.player.leave());
    await waitFor(third, "connected");
    await third.evaluate(() => window.player.leave());
    await third.close();
    await open(guest, false);
    await both("connected");
    return undefined;
  });

  for (const [name, leaver, stayer, isHost] of [
    ["guest leaves and returns", guest, host, false],
    ["host leaves and returns", host, guest, true],
  ] as const)
    await step(name, async () => {
      await leaver.evaluate(() => window.player.leave());
      await waitFor(stayer, "reconnecting");
      await open(leaver, isHost);
      await both("connected");
      return undefined;
    });

  await step("guest reloads the page", async () => {
    await guest.reload();
    await waitFor(host, "reconnecting");
    await open(guest, false);
    await both("connected");
    return undefined;
  });

  await step("disconnect() sets the connection up again", async () => {
    const before = (await seen(guest)).connects;
    await host.evaluate(() => window.player.disconnect());
    await guest.waitForFunction((n) => window.player.seen.connects > n, before);
    await both("connected");
    return undefined;
  });

  await step("network cut is noticed and recovered from", async () => {
    const start = performance.now();
    cut(true);
    await both("reconnecting");
    const noticed = ((performance.now() - start) / 1000).toFixed(1);
    cut(false);
    await both("connected");
    return `noticed after ${noticed} s`;
  });

  assert.deepEqual(errors, []);
  console.log(`passed in ${((performance.now() - started) / 1000).toFixed(0)} s`);
} finally {
  await Promise.all([a, b].map(({ context }) => context.close()));
  relay.stop(true);
  fs.rmSync(tmp, { recursive: true, force: true });
}
