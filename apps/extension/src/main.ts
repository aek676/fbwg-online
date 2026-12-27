import "./amd-guard.ts"; // must run before the game loads
import { ignoreUnpairedResumes, type LevelClock } from "./game/level-clock.ts";
import { ignoreDestroyedMasks } from "./game/masks.ts";
import { Sync } from "./game/sync.ts";
import { PROTOCOL } from "./net/protocol.ts";
import type { Transport } from "./net/transport.ts";
import { type Panel, showPanel } from "./panel.ts";
import { newCode, openRoom, type RoomStatus } from "./room/index.ts";
import { savedRoom, saveRoom } from "./room/saved.ts";

declare global {
  interface Window {
    fbwg?: { sync: Sync; room: Transport }; // for the match test
  }
}

const STATUS: Record<RoomStatus, string> = {
  searching: "waiting for your friend",
  connected: "connected",
  reconnecting: "connection lost, reconnecting…",
  retrying: "could not connect, trying again…",
  full: "the room is full",
  "other-game": "your friend has another game open",
  outdated: "update the extension to play with your friend",
  "friend-outdated": "your friend has to update the extension",
  blocked: "your networks do not allow a direct connection",
};

const gameId = location.pathname.split("/")[2] ?? ""; // …/rvvASMiM/<game>/index.html

function play(panel: Panel, isHost: boolean, code: string) {
  const game = "Phaser" in window ? Phaser.GAMES.find(Boolean) : undefined;
  if (!game?.progress) return panel.status("Wait until the game loads");
  panel.hideSetup();
  saveRoom({ game: gameId, code, isHost });
  ignoreDestroyedMasks(PIXI.CanvasMaskManager.prototype);
  const show = (text: string) => panel.status(`Room ${code} · ${text}`);
  const room = openRoom({
    code,
    isHost,
    game: gameId,
    protocol: PROTOCOL,
    listener: {
      onConnect: () => sync.onConnect(),
      onDisconnect: () => sync.onDisconnect(),
      onSnapshot: (snapshot) => sync.onSnapshot(snapshot),
      onEvent: (event) => sync.onEvent(event),
    },
    onStatus: (status) => show(STATUS[status]),
  });
  const sync: Sync = new Sync(game, isHost, room);
  setInterval(() => {
    if (sync.online && room.ping !== undefined) show(`${room.ping} ms`);
  }, 1000);
  window.fbwg = { sync, room };
}

// Also for who plays alone. The game defines its modules long before opening a level.
const CLOCK = "States/Level/Clock";
const waitForClock = setInterval(() => {
  if (!("requirejs" in window) || !requirejs.defined(CLOCK)) return;
  clearInterval(waitForClock);
  ignoreUnpairedResumes((requirejs(CLOCK) as { prototype: LevelClock }).prototype);
}, 100);

addEventListener("DOMContentLoaded", () => {
  const panel = showPanel({
    create: () => play(panel, true, newCode()),
    join: (code) => play(panel, false, code),
  });
  const saved = savedRoom(gameId);
  if (saved) panel.offerReturn(saved.code, () => play(panel, saved.isHost, saved.code));
});
