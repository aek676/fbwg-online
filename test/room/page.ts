// The page of the connection test: one player, whose doings the test can read.
import type { Transport } from "../../src/net/transport.ts";
import { openRoom, type RoomStatus } from "../../src/room/index.ts";

/** Comparable between browsers: they run on the same machine. */
const clock = () => performance.timeOrigin + performance.now();
const pose = { x: 1.5, y: 2.25, angle: 0, vx: -3, vy: 0 };

let transport: (Transport & { leave(): Promise<void> }) | undefined;
const seen = {
  status: undefined as RoomStatus | undefined,
  connects: 0,
  disconnects: 0,
  events: [] as number[],
  delays: [] as number[],
};

const player = {
  seen,
  open(code: string, isHost: boolean, setup = { game: "1", version: "1.0.0" }) {
    transport = openRoom({
      code,
      isHost,
      ...setup,
      onStatus: (status) => {
        seen.status = status;
      },
      listener: {
        onConnect: () => seen.connects++,
        onDisconnect: () => seen.disconnects++,
        onSnapshot: ({ time }) => seen.delays.push(clock() - time),
        onEvent: ({ round }) => seen.events.push(round),
      },
    });
  },
  leave: () => transport?.leave(),
  disconnect: () => transport?.disconnect(),
  ping: () => transport?.ping,
  /** 60 snapshots and 10 events per second, like a game. */
  play(seconds: number) {
    seen.events.length = seen.delays.length = 0;
    return new Promise<void>((resolve) => {
      let frame = 0;
      const timer = setInterval(() => {
        transport?.sendSnapshot({ round: 1, time: clock(), keys: 1, pose, objects: [] });
        if (frame % 6 === 0) transport?.sendEvent({ type: "ready", round: frame / 6 });
        if (++frame < seconds * 60) return;
        clearInterval(timer);
        resolve();
      }, 1000 / 60);
    });
  },
};

declare global {
  interface Window {
    player: typeof player;
  }
}
window.player = player;
