// Connects the two players: Trystero finds them and carries the events, and the
// snapshots go through a channel of our own.
import { joinRoom, type Room } from "trystero";

import type { GameEvent } from "../net/protocol.ts";
import type { Transport, TransportListener } from "../net/transport.ts";
import { parseEvent } from "./event.ts";
import { Link } from "./link.ts";
import { type Control, decide, parseControl, type Setup } from "./rules.ts";

const APP_ID = "fbwg-online-9c41d7e2";
const RETRY_MS = 3000;
/** A failed attempt may be bad luck. After these, it is probably the networks. */
const MAX_FAILURES = 3;
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

export type RoomStatus =
  | "searching"
  | "connected"
  | "reconnecting"
  | "retrying"
  | "full"
  | "other-game"
  | "outdated"
  | "friend-outdated"
  | "blocked";

export interface RoomOptions extends Setup {
  code: string;
  isHost: boolean;
  listener: TransportListener;
  onStatus(status: RoomStatus): void;
}

export const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) =>
    LETTERS.charAt(n % LETTERS.length),
  ).join("");

export const isCode = (value: unknown): value is string =>
  typeof value === "string" && value.length === 5 && [...value].every((l) => LETTERS.includes(l));

interface Partner {
  link: Link;
  connected: boolean;
  sendEvent(event: GameEvent): void;
}

export function openRoom(options: RoomOptions): Transport & { leave(): Promise<void> } {
  const { code, isHost, game, protocol, listener, onStatus } = options;
  const config = {
    appId: APP_ID,
    password: code, // encrypts what goes through the relays
    identity: "none" as const, // a stored one would make two tabs the same player
    ...testServers(),
  };
  let room: Room | undefined; // undefined while leaving
  let leaving = Promise.resolve();
  let closed = false;
  let partner: Partner | undefined;
  let refused: string | undefined; // the peer that we cannot play with, as the status says
  let status: RoomStatus | undefined;
  let hasConnected = false;
  let failures = 0; // attempts to connect in a row

  const report = (next: RoomStatus) => {
    if (next === status) return;
    status = next;
    onStatus(next);
  };
  const reportWaiting = () => report(hasConnected ? "reconnecting" : "searching");
  const refuse = (peerId: string, reason: RoomStatus) => {
    refused = peerId;
    report(reason);
  };

  const connect = () => {
    if (!partner || partner.connected) return;
    partner.connected = hasConnected = true;
    failures = 0;
    report("connected");
    listener.onConnect();
  };

  const dropPartner = () => {
    if (!partner) return;
    const { connected, link } = partner;
    partner = undefined;
    link.close();
    reportWaiting();
    if (connected) listener.onDisconnect();
  };

  function join() {
    const current = joinRoom(config, code);
    room = current;
    const control = current.makeAction("control");
    const events = current.makeAction("event");
    // Sending only fails if the peer is gone, which is noticed elsewhere.
    const tell = (type: Control["type"], target: string) => {
      control.send({ type, game, protocol }, { target }).catch(() => {});
    };

    const pair = (peerId: string) => {
      const connection = current.getPeers()[peerId]?.connection;
      if (!connection) return;
      const link = new Link(peerId, connection, {
        onAlive: connect,
        onSnapshot: (snapshot) => listener.onSnapshot(snapshot),
      });
      const sendEvent = (event: GameEvent) => {
        events.send({ ...event }, { target: peerId }).catch(() => {});
      };
      refused = undefined;
      partner = { link, connected: false, sendEvent };
    };

    current.onPeerJoin(({ peerId }) => {
      if (room === current && !isHost) tell("join", peerId);
    });
    current.onPeerLeave(({ peerId }) => {
      if (room !== current) return;
      if (partner?.link.peerId === peerId) dropPartner();
      if (refused === peerId) {
        refused = undefined;
        reportWaiting();
      }
    });
    control.onMessage((data, { peerId }) => {
      if (room !== current) return;
      const message = parseControl(data);
      const move = decide(isHost, { game, protocol }, partner?.link.peerId, peerId, message);
      switch (move) {
        case "welcome":
          if (!partner) pair(peerId);
          tell("welcome", peerId);
          break;
        case "turn away":
          tell("full", peerId);
          break;
        case "accept":
          pair(peerId);
          break;
        case "full":
          // The seat may belong to a tab of ours that crashed: the host will notice soon.
          setTimeout(() => {
            if (room === current && !partner) tell("join", peerId);
          }, RETRY_MS);
          refuse(peerId, move);
          break;
        case "other-game":
        case "outdated":
        case "friend-outdated":
          if (isHost) tell("welcome", peerId); // the guest will see it too
          refuse(peerId, move);
          break;
      }
    });
    events.onMessage((data, { peerId }) => {
      const event = parseEvent(data);
      if (room !== current || partner?.link.peerId !== peerId || !event) return;
      connect(); // the other side only sends events once it is connected
      listener.onEvent(event);
    });
    current.onError((error) => {
      if (room !== current || partner || error.code !== "peer-connect-failed") return;
      failures++;
      // Once it has worked, a failure is a network that went away, not an impossible one.
      if (!hasConnected) report(failures < MAX_FAILURES ? "retrying" : "blocked");
      rejoin(); // by itself, Trystero may take a minute to try again
    });
  }

  const exit = () => {
    if (room) leaving = room.leave();
    room = undefined;
  };

  /** Trystero cannot drop a single peer, so we leave the room and enter again. */
  const rejoin = () => {
    dropPartner();
    if (!room) return;
    exit();
    leaving.then(() => {
      if (!closed) join();
    });
  };

  const heartbeat = setInterval(() => {
    if (partner && !partner.link.beat()) rejoin();
  }, 1000);

  reportWaiting();
  join();

  return {
    sendSnapshot(snapshot) {
      if (partner?.connected) partner.link.send(snapshot);
    },
    sendEvent(event) {
      if (partner?.connected) partner.sendEvent(event);
    },
    get ping() {
      return partner?.link.ping;
    },
    disconnect() {
      if (partner) rejoin();
    },
    leave() {
      closed = true;
      clearInterval(heartbeat);
      partner?.link.close();
      partner = undefined;
      exit();
      return leaving;
    },
  };
}

/** The tests use a local relay and no STUN servers. */
function testServers() {
  const stored = localStorage.getItem("fbwg-relay");
  if (!stored) return {};
  const { urls, iceServers }: { urls: string[]; iceServers: RTCIceServer[] } = JSON.parse(stored);
  return { relayConfig: { urls }, rtcConfig: { iceServers } };
}
