// Playwright only controls its own build of Firefox. It is downloaded once, into
// .cache/ (see mise.toml), and runs inside the containers.
import fs from "node:fs";
import path from "node:path";

import { firefox } from "playwright-core";

export const FIREFOX = firefox.executablePath();

export const FIREFOX_PREFS = {
  // The simulated network has private addresses only.
  "media.peerconnection.ice.obfuscate_host_addresses": false,
  // For `addExtension`.
  "devtools.chrome.enabled": true,
  "devtools.debugger.remote-enabled": true,
  "devtools.debugger.prompt-connection": false,
  "media.volume_scale": "0",
  "webgl.force-enabled": true,
};

/** Does nothing if it is already there. */
export function installFirefox() {
  if (fs.existsSync(FIREFOX)) return;
  console.log("Downloading Firefox…");
  const cli = path.resolve(import.meta.dirname, "../../node_modules/playwright-core/cli.js");
  const result = Bun.spawnSync(["bun", cli, "install", "firefox"], { stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`Firefox was not downloaded: ${result.stderr}`);
}

/**
 * Does what "Load Temporary Add-on" does, in a Firefox started with
 * `-start-debugger-server <socket>`. Its messages look like `<bytes>:<json>`.
 */
export async function addExtension(socket: string, folder: string) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  let received = "";
  const connection = await Bun.connect({
    unix: socket,
    socket: {
      open: (firefox) => send(firefox, { to: "root", type: "getRoot" }),
      data(firefox, data) {
        received += data.toString("latin1"); // one character per byte, as they count
        for (;;) {
          const start = received.indexOf(":") + 1;
          const end = start + Number.parseInt(received, 10);
          if (start === 0 || received.length < end) return;
          const message = JSON.parse(received.slice(start, end));
          received = received.slice(end);
          if (message.error) reject(new Error(`Firefox: ${message.message}`));
          if (message.addon) resolve();
          if (message.addonsActor)
            send(firefox, {
              to: message.addonsActor,
              type: "installTemporaryAddon",
              addonPath: folder,
            });
        }
      },
      close: () => reject(new Error("Firefox closed the connection")),
    },
  });
  await promise.finally(() => connection.end());
}

function send(firefox: Bun.Socket, message: object) {
  const text = JSON.stringify(message);
  firefox.write(`${text.length}:${text}`);
}
