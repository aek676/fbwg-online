import "./amd-guard.ts"; // must run before the game loads
import { type Panel, showPanel } from "./panel.ts";
import { newCode, Room } from "./room.ts";
import { Sync } from "./sync.ts";

declare global {
  interface Window {
    fbwg?: { sync: Sync; room: Room }; // for the match test
  }
}

function play(panel: Panel, isHost: boolean, code: string) {
  const game = "Phaser" in window ? Phaser.GAMES.find(Boolean) : undefined;
  if (!game?.progress) return panel.status("Espera a que cargue el juego");
  panel.hideSetup();
  panel.status("Conectando…");
  const sync: Sync = new Sync(game, isHost, (message) => room.send(message));
  const room = new Room(code, isHost, {
    status: panel.status,
    connected: () => sync.connected(),
    disconnected: () => sync.disconnected(),
    receive: (message) => sync.receive(message),
  });
  window.fbwg = { sync, room };
}

addEventListener("DOMContentLoaded", () => {
  const panel = showPanel({
    create: () => play(panel, true, newCode()),
    join: (code) => play(panel, false, code),
  });
});
