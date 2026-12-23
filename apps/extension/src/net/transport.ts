import type { GameEvent, Snapshot } from "./protocol.ts";

/** A connection to the other player. Sending while offline does nothing. */
export interface Transport {
  sendSnapshot(snapshot: Snapshot): void;
  sendEvent(event: GameEvent): void;
  /** Round trip in ms, once measured. */
  readonly ping: number | undefined;
  /** Drops the connection, which is then set up again. */
  disconnect(): void;
}

export interface TransportListener {
  onConnect(): void;
  onDisconnect(): void;
  onSnapshot(snapshot: Snapshot): void;
  onEvent(event: GameEvent): void;
}
