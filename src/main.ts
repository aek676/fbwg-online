import "./amd-guard.ts"; // must run before the game loads
import { Sync } from "./game/sync.ts";
import { type Panel, showPanel } from "./panel.ts";
import { newCode, Room } from "./room.ts";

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
  const room = new Room(
    code,
    isHost,
    {
      onConnect: () => sync.onConnect(),
      onDisconnect: () => sync.onDisconnect(),
      onSnapshot: (snapshot) => sync.onSnapshot(snapshot),
      onEvent: (event) => sync.onEvent(event),
    },
    panel.status,
  );
  const sync: Sync = new Sync(game, isHost, room);
  window.fbwg = { sync, room };
}

addEventListener("DOMContentLoaded", () => {
  const panel = showPanel({
    create: () => play(panel, true, newCode()),
    join: (code) => play(panel, false, code),
  });
});
