import Peer, { type DataConnection, type PeerJSOption } from "peerjs";

import type { Message } from "./sync.ts";

const PREFIX = "fbwg-online-";
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const SILENCE_MS = 6000; // no packets for this long means disconnected

type Packet = Message | { k: "ping"; time: number } | { k: "pong"; time: number };

interface Listener {
  status(text: string): void;
  connected(): void;
  disconnected(): void;
  receive(message: Message): void;
}

export const newCode = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(5)),
    (n) => LETTERS[n % LETTERS.length] as string,
  ).join("");

/** A room for two players, connected directly to each other. */
export class Room {
  private peer: Peer;
  private connection: DataConnection | undefined;
  private lastPacket = 0;
  private ping: number | undefined;

  constructor(
    readonly code: string,
    private isHost: boolean,
    private listener: Listener,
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
        listener.status(`No existe la sala ${code}. Reintentando…`);
        setTimeout(() => this.join(), 3000);
      } else if (!this.connection?.open) listener.status(`Error de conexión: ${type}`);
    });
    setInterval(() => this.heartbeat(), 1000);
  }

  send(packet: Packet) {
    if (this.connection?.open) this.connection.send(packet);
  }

  /** Drops the connection; the guest then joins again. */
  disconnect() {
    this.connection?.close();
  }

  private wait() {
    this.listener.status(`Sala ${this.code} · esperando a tu amigo`);
  }

  private join() {
    // Unordered: a lost packet must not hold back the newer ones.
    this.use(this.peer.connect(PREFIX + this.code, { reliable: false, serialization: "json" }));
  }

  private use(connection: DataConnection) {
    this.connection = connection;
    connection.on("open", () => {
      this.lastPacket = performance.now();
      this.listener.status(`Sala ${this.code} · conectado`);
      this.listener.connected();
    });
    connection.on("data", (data) => {
      this.lastPacket = performance.now();
      const packet = data as Packet;
      if (packet.k === "ping") this.send({ k: "pong", time: packet.time });
      else if (packet.k === "pong") this.ping = Math.round(performance.now() - packet.time);
      else this.listener.receive(packet);
    });
    connection.on("close", () => {
      if (connection === this.connection) this.lost();
    });
  }

  private lost() {
    this.connection = undefined;
    this.listener.disconnected();
    if (this.isHost) return this.wait();
    this.listener.status("Conexión perdida. Reconectando…");
    setTimeout(() => this.join(), 1000);
  }

  private heartbeat() {
    if (!this.connection?.open) return;
    if (performance.now() - this.lastPacket > SILENCE_MS) return this.disconnect();
    this.send({ k: "ping", time: performance.now() });
    if (this.ping !== undefined) this.listener.status(`Sala ${this.code} · ${this.ping} ms`);
  }
}
