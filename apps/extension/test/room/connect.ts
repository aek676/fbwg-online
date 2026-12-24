// Connects real browsers on the two simulated computers.
// Usage: bun test/room/connect.ts <ping ms> <jitter ms> <loss %>
// BROWSERS=firefox,chromium chooses the browsers.
import assert from "node:assert/strict";
import path from "node:path";

import type { Page } from "playwright-core";

import { newCode, type RoomStatus } from "../../src/room/index.ts";
import {
  type Browser,
  chosenBrowsers,
  createComputers,
  HOST,
  type Side,
} from "../match/containers.ts";
import { startRelay } from "./relay.ts";

const PAGE_URL = "https://fbwg.test/";
const SECONDS = 10;

const started = performance.now();
const [ping, jitter, loss] = process.argv.slice(2, 5).map(Number);
const [browserA, browserB] = chosenBrowsers();
assert(ping !== undefined && jitter !== undefined && loss !== undefined, "missing arguments");
const computers = createComputers({ ping, jitter, loss, window: false, mounts: [] });
const relay = startRelay(computers.certificate());
const bundle = await Bun.build({ entrypoints: [path.join(import.meta.dirname, "page.ts")] });
const script = await bundle.outputs[0]?.text();
const code = newCode();
const errors: string[] = [];

async function computer(side: Side, browser: Browser) {
  const context = await computers.launch(side, browser, {});
  await context.route(`${PAGE_URL}**`, (route) =>
    route.request().url() === PAGE_URL
      ? route.fulfill({ contentType: "text/html", body: '<script src="page.js"></script>' })
      : route.fulfill({ contentType: "text/javascript", body: script }),
  );
  const servers = { urls: [`wss://${HOST}:${relay.port}`], iceServers: [] };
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
const leave = (page: Page) => page.evaluate(() => window.player.leave());

async function waitFor(page: Page, status: RoomStatus) {
  await page.waitForFunction((s) => window.player.seen.status === s, status, { timeout: 40_000 });
}

async function step(name: string, run: () => Promise<string | undefined>) {
  const start = performance.now();
  const detail = await run();
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(`ok ${name} (${seconds} s)${detail ? `: ${detail}` : ""}`);
}

const [a, b] = await Promise.all([computer("a", browserA), computer("b", browserB)]);
try {
  const [host, guest] = await Promise.all([a.tab(), b.tab()]);
  const both = (status: RoomStatus) => Promise.all([waitFor(host, status), waitFor(guest, status)]);

  for (const [name, setup, hostStatus, guestStatus] of [
    ["another game", { game: "2", protocol: 2 }, "other-game", "other-game"],
    ["an old protocol", { game: "1", protocol: 1 }, "friend-outdated", "outdated"],
    ["a new protocol", { game: "1", protocol: 3 }, "outdated", "friend-outdated"],
  ] as const)
    await step(`says when the other has ${name}`, async () => {
      await open(host, true);
      const args = [code, false, setup] as const;
      await guest.evaluate((args) => window.player.open(...args), args);
      await Promise.all([waitFor(host, hostStatus), waitFor(guest, guestStatus)]);
      await leave(guest);
      await waitFor(host, "searching");
      await leave(host);
      return undefined;
    });

  await step("tries again after a failure", async () => {
    computers.cut(true);
    await open(host, true);
    await open(guest, false);
    await both("retrying");
    computers.cut(false);
    const start = performance.now();
    await both("connected");
    await leave(guest);
    await leave(host);
    return `connected ${((performance.now() - start) / 1000).toFixed(1)} s after the network allowed it`;
  });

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
    const lost = async () => [(await seen(host)).disconnects, (await seen(guest)).disconnects];
    const before = await lost();
    const third = await b.tab();
    await open(third, false);
    await waitFor(third, "full");
    assert.deepEqual(await lost(), before);
    // It gets in as soon as the seat is free.
    await leave(guest);
    await waitFor(third, "connected");
    await leave(third);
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
      await leave(leaver);
      await waitFor(stayer, "reconnecting");
      await open(leaver, isHost);
      await both("connected");
      return undefined;
    });

  for (const [name, leaver, stayer, isHost] of [
    ["guest reloads the page", guest, host, false],
    ["host reloads the page", host, guest, true],
  ] as const)
    await step(name, async () => {
      await leaver.reload();
      await waitFor(stayer, "reconnecting");
      await open(leaver, isHost);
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
    computers.cut(true);
    await both("reconnecting");
    const noticed = ((performance.now() - start) / 1000).toFixed(1);
    computers.cut(false);
    await both("connected");
    return `noticed after ${noticed} s`;
  });

  assert.deepEqual(errors, []);
  console.log(`passed in ${((performance.now() - started) / 1000).toFixed(0)} s`);
} finally {
  await Promise.all([a, b].map(({ context }) => context.close()));
  relay.stop(true);
  computers.close();
}
