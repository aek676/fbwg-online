import Peer, { type DataConnection, type PeerJSOption } from "peerjs";

import type { GameEvent, Snapshot } from "./net/protocol.ts";
import type { Transport, TransportListener } from "./net/transport.ts";

const PREFIX = "fbwg-online-";
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const SILENCE_MS = 6000; // no packets for this long means disconnected

type Packet = { snapshot: Snapshot } | { event: GameEvent } | { ping: number } | { pong: number };

export const newCode = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(5)),
    (n) => LETTERS[n % LETTERS.length] as string,
  ).join("");

/** A room for two players, connected directly to each other. */
export class Room implements Transport {
  private peer: Peer;
  private connection: DataConnection | undefined;
  private lastPacket = 0;
  ping: number | undefined;

  constructor(
    readonly code: string,
    private isHost: boolean,
    private listener: TransportListener,
    private status: (text: string) => void,
  ) {
    const server: PeerJSOption = JSON.parse(localStorage.getItem("fbwg-server") ?? "{}"); // for tests
    this.peer = isHost ? new Peer(PREFIX + code, server) : new Peer(server);
    this.peer.on("open", () => (isHost ? this.wait() : this.join()));
    this.peer.on("connection", (connection) => {
      if (isHost && !this.connection?.open) this.use(connection);
      else connection.close();
    });
    this.peer.on("disconnected", () => {
      setTimeout(() => this.peer.destroyed || this.peer.reconnect(), 2000);
    });
    this.peer.on("error", ({ type }) => {
      if (type === "peer-unavailable") {
        this.status(`No existe la sala ${code}. Reintentando…`);
        setTimeout(() => this.join(), 3000);
      } else if (!this.connection?.open) this.status(`Error de conexión: ${type}`);
    });
    setInterval(() => this.heartbeat(), 1000);
  }

  sendSnapshot(snapshot: Snapshot) {
    this.send({ snapshot });
  }

  sendEvent(event: GameEvent) {
    this.send({ event });
  }

  /** Drops the connection; the guest then joins again. */
  disconnect() {
    this.connection?.close();
  }

  private send(packet: Packet) {
    if (this.connection?.open) this.connection.send(packet);
  }

  private wait() {
    this.status(`Sala ${this.code} · esperando a tu amigo`);
  }

  private join() {
    // Unordered: a lost packet must not hold back the newer ones.
    this.use(this.peer.connect(PREFIX + this.code, { reliable: false, serialization: "json" }));
  }

  private use(connection: DataConnection) {
    this.connection = connection;
    connection.on("open", () => {
      this.lastPacket = performance.now();
      this.status(`Sala ${this.code} · conectado`);
      this.listener.onConnect();
    });
    connection.on("data", (data) => {
      this.lastPacket = performance.now();
      const packet = data as Packet;
      if ("snapshot" in packet) this.listener.onSnapshot(packet.snapshot);
      else if ("event" in packet) this.listener.onEvent(packet.event);
      else if ("ping" in packet) this.send({ pong: packet.ping });
      else this.ping = Math.round(performance.now() - packet.pong);
    });
    connection.on("close", () => {
      if (connection === this.connection) this.lost();
    });
  }

  private lost() {
    this.connection = undefined;
    this.listener.onDisconnect();
    if (this.isHost) return this.wait();
    this.status("Conexión perdida. Reconectando…");
    setTimeout(() => this.join(), 1000);
  }

  private heartbeat() {
    if (!this.connection?.open) return;
    if (performance.now() - this.lastPacket > SILENCE_MS) return this.disconnect();
    this.send({ ping: performance.now() });
    if (this.ping !== undefined) this.status(`Sala ${this.code} · ${this.ping} ms`);
  }
}
