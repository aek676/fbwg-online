import "./amd-guard.ts"; // must run before the game loads
import { Sync } from "./game/sync.ts";
import type { Transport } from "./net/transport.ts";
import { type Panel, showPanel } from "./panel.ts";
import { newCode, openRoom, type RoomStatus } from "./room/index.ts";

declare global {
  const VERSION: string; // see build.ts
  interface Window {
    fbwg?: { sync: Sync; room: Transport }; // for the match test
  }
}

const STATUS: Record<RoomStatus, string> = {
  searching: "esperando a tu amigo",
  connected: "conectado",
  reconnecting: "conexión perdida, reconectando…",
  full: "la sala está llena",
  "other-game": "tu amigo tiene abierto otro juego",
  "other-version": "tu amigo tiene otra versión de la extensión",
  blocked: "vuestras redes no permiten la conexión directa",
};

function play(panel: Panel, isHost: boolean, code: string) {
  const game = "Phaser" in window ? Phaser.GAMES.find(Boolean) : undefined;
  if (!game?.progress) return panel.status("Espera a que cargue el juego");
  panel.hideSetup();
  const show = (text: string) => panel.status(`Sala ${code} · ${text}`);
  const room = openRoom({
    code,
    isHost,
    game: location.pathname.split("/")[2] ?? "", // …/rvvASMiM/<game>/index.html
    version: VERSION,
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

addEventListener("DOMContentLoaded", () => {
  const panel = showPanel({
    create: () => play(panel, true, newCode()),
    join: (code) => play(panel, false, code),
  });
});
