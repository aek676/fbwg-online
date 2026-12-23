// Each simulated computer is a podman container with its own network. Only the
// browser runs inside; its outgoing packets are delayed and some of them lost.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type BrowserType, chromium, firefox } from "playwright-core";

import { FIREFOX, FIREFOX_PREFS, installFirefox } from "./firefox.ts";

const IMAGE = "localhost/fbwg-computer";
const SIDES = ["a", "b"] as const;

/** How the containers reach the servers of the test, which run here. */
export const HOST = "host.containers.internal";

export type Side = (typeof SIDES)[number];
export type Browser = "chromium" | "firefox";
export type LaunchOptions = NonNullable<Parameters<BrowserType["launchPersistentContext"]>[1]>;

export interface Network {
  ping: number; // ms, half of it is added in each direction
  jitter: number; // ms
  loss: number; // %
}

interface Options extends Network {
  mounts: string[]; // folders that the browsers read
  window: boolean; // shows the browsers on this Wayland session
}

/** The browser of each computer: BROWSERS=firefox,chromium. By default, Chromium in both. */
export function chosenBrowsers(): [Browser, Browser] {
  const [a = "chromium", b = a] = process.env.BROWSERS?.split(",") ?? [];
  const known = (name: string) => name === "chromium" || name === "firefox";
  if (!known(a) || !known(b)) throw new Error(`Unknown browser in ${a},${b}`);
  return [a, b];
}

/** Does nothing if the image is up to date. The first time takes a few minutes. */
export function buildImage() {
  const file = path.join(import.meta.dirname, "Containerfile");
  if (Bun.spawnSync(["podman", "image", "exists", IMAGE]).exitCode !== 0)
    console.log("Building the image of the computers, this takes a few minutes…");
  podman("build", "--tag", IMAGE, "--file", file, import.meta.dirname);
}

/**
 * Creates the network of the two computers. Everything is removed by `close()`,
 * and also if the test dies.
 */
export function createComputers(options: Options) {
  buildImage();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fbwg-"));
  const name = path.basename(dir);
  const remove = () => {
    const containers = SIDES.map((side) => `${name}-${side}`);
    podman("rm", "--force", "--ignore", "--time", "0", ...containers);
    podman("network", "rm", "--force", name);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  process.once("exit", remove);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.once(signal, () => process.exit(130));
  podman("network", "create", name);

  /** The browser's traffic with the other container goes through this address. */
  const address = (side: Side) => {
    const format = "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}";
    return podman("inspect", "--format", format, `${name}-${side}`);
  };

  return {
    /** A self-signed certificate: the game page is https, so servers must be too. */
    certificate() {
      const request = "openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=test".split(" ");
      const files = ["-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem")];
      const container = ["run", "--rm", "--network", "none", "--security-opt", "label=disable"];
      podman(...container, "--volume", `${dir}:${dir}`, IMAGE, ...request, ...files);
      const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf8");
      return { key: read("key.pem"), cert: read("cert.pem") };
    },
    /** Where Firefox listens to `addExtension`. */
    debugSocket: (side: Side) => path.join(dir, `debug-${side}`),
    /** Starts the browser of one computer. */
    async launch(side: Side, browser: Browser, { args = [], ...playwright }: LaunchOptions) {
      if (browser === "firefox") installFirefox();
      const script = path.join(dir, `browser-${side}`);
      const container = `${name}-${side}`;
      const profile = path.join(dir, side);
      fs.writeFileSync(script, launcher(container, name, dir, browser, options), { mode: 0o755 });
      const common = {
        ...playwright,
        executablePath: script,
        ignoreHTTPSErrors: true,
        // Interrupting must go through `remove`, which also removes the containers.
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
      };
      if (browser === "firefox")
        return firefox.launchPersistentContext(profile, {
          ...common,
          headless: false, // it has no WebGL without a screen, so it gets a virtual one
          args: ["-start-debugger-server", this.debugSocket(side), ...args],
          firefoxUserPrefs: FIREFOX_PREFS,
        });
      return chromium.launchPersistentContext(profile, {
        ...common,
        args: [
          "--no-sandbox",
          // The simulated network has private addresses only.
          "--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks,LocalNetworkAccessChecksWebRTC",
          "--disable-background-timer-throttling",
          "--disable-renderer-backgrounding",
          ...args,
        ],
      });
    },
    /** Stops or restores the traffic between the two computers, not with this one. */
    cut(on: boolean) {
      for (const [side, other] of [SIDES, ["b", "a"] as const]) {
        const route = ["ip", "route", on ? "add" : "del", "blackhole", address(other)];
        podman("exec", `${name}-${side}`, ...route);
      }
    },
    close() {
      process.off("exit", remove);
      remove();
    },
  };
}

/** A script that runs a browser in a container of its own. */
function launcher(
  container: string,
  network: string,
  dir: string,
  browser: Browser,
  options: Options,
) {
  const { ping, jitter, loss, window } = options;
  const mounts = [dir, ...options.mounts];
  if (browser === "firefox") mounts.push(path.dirname(FIREFOX));
  const run = [
    "podman run --rm --interactive",
    // Playwright controls the browser through these pipes, not through the network.
    "--preserve-fds=2",
    `--name ${container} --network ${network}`,
    "--cap-add NET_ADMIN --user root --shm-size=1g",
    // Otherwise SELinux keeps the container away from the folders and the GPU.
    "--security-opt label=disable",
    ...mounts.map((folder) => `--volume '${folder}:${folder}'`),
  ];
  if (fs.existsSync("/dev/dri")) run.push("--device /dev/dri");
  const command = [browser === "firefox" ? FIREFOX : "chromium-browser", '"$@"'];
  if (window) {
    const { XDG_RUNTIME_DIR = "", WAYLAND_DISPLAY } = process.env;
    if (!WAYLAND_DISPLAY) throw new Error("Showing the windows needs a Wayland session");
    const socket = path.resolve(XDG_RUNTIME_DIR, WAYLAND_DISPLAY);
    run.push(`--volume '${socket}:/run/wayland' --env WAYLAND_DISPLAY=/run/wayland`);
    run.push("--env XDG_RUNTIME_DIR=/tmp");
    if (browser === "chromium") command.push("--ozone-platform=wayland");
  }
  const screen =
    "(Xvfb :9 -screen 0 1280x800x24 &) && until [ -e /tmp/.X11-unix/X9 ]; do sleep 0.1; done" +
    " && export DISPLAY=:9";
  const netem = `tc qdisc add dev eth0 root netem delay ${ping / 2}ms ${jitter}ms loss ${loss}%`;
  const setup = browser === "firefox" && !window ? `${netem} && ${screen}` : netem;
  const inside = `${setup} && exec ${command.join(" ")}`;
  return `#!/bin/sh\nexec ${run.join(" ")} ${IMAGE} sh -c '${inside}' ${browser} "$@"\n`;
}

function podman(...args: string[]) {
  // Errors are shown only if it fails: otherwise it is noise in the report of a test.
  const result = Bun.spawnSync(["podman", ...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`podman ${args[0]} failed: ${result.stderr}`);
  return result.stdout.toString().trim();
}
