import type { Snapshot } from "../net/protocol.ts";
import { decode, encode } from "./codec.ts";
import { Watchdog } from "./watchdog.ts";

// Old positions are worthless: better to drop new ones than to queue them.
const MAX_BUFFERED_BYTES = 1024;

interface LinkListener {
  /** Something arrived that proves that the channel works both ways. */
  onAlive(): void;
  onSnapshot(snapshot: Snapshot): void;
}

/** Our own channel to the other player, which never resends lost packets. */
export class Link {
  ping: number | undefined;
  private channel: RTCDataChannel;
  private watchdog = new Watchdog(performance.now());

  constructor(
    readonly peerId: string,
    connection: RTCPeerConnection,
    private listener: LinkListener,
  ) {
    // Negotiated: Trystero would take an announced channel as the new one of its own.
    this.channel = connection.createDataChannel("snapshots", {
      negotiated: true,
      id: 100,
      ordered: false,
      maxRetransmits: 0,
    });
    this.channel.binaryType = "arraybuffer";
    this.channel.onopen = () => this.sendPing();
    this.channel.onmessage = ({ data }) => this.receive(data);
  }

  send(snapshot: Snapshot) {
    if (this.channel.readyState !== "open") return;
    if (this.channel.bufferedAmount <= MAX_BUFFERED_BYTES) this.channel.send(encode(snapshot));
  }

  /** Sends the heartbeat. False if the other player has been silent for too long. */
  beat(): boolean {
    if (this.watchdog.isSilent(performance.now())) return false;
    this.sendPing();
    return true;
  }

  close() {
    this.channel.onopen = this.channel.onmessage = null;
    this.channel.close();
  }

  private sendPing() {
    this.sendText(`ping ${performance.now()}`);
  }

  private sendText(text: string) {
    if (this.channel.readyState === "open") this.channel.send(text);
  }

  private receive(data: unknown) {
    this.watchdog.heard(performance.now());
    if (data instanceof ArrayBuffer) {
      const snapshot = decode(data);
      if (!snapshot) return;
      this.listener.onAlive(); // only sent once the other side is connected
      this.listener.onSnapshot(snapshot);
    } else if (typeof data === "string") {
      const [kind, sent] = data.split(" ");
      const time = Number(sent);
      if (!Number.isFinite(time)) return;
      if (kind === "ping") this.sendText(`pong ${time}`);
      if (kind !== "pong") return;
      this.ping = Math.round(performance.now() - time);
      this.listener.onAlive();
    }
  }
}
