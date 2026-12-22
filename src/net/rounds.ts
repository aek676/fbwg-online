// Keeps both players in the same level. A round is one start of a level; the
// host's numbering and choices win.
//
// "ready" only names a round, so two levels must never share one: when the host
// hears of a different level with its own round, it moves its level to the next
// round. Both send "level" before "ready", so the old "ready" no longer counts.

import type { GameEvent } from "./protocol.ts";

type RoundEvent = Extract<GameEvent, { type: "level" | "menu" | "ready" }>;

/** A screen the other player moved to, and we still have to. */
interface Destination {
  round: number;
  file?: string; // the menu if missing
  following?: boolean; // the game is already opening it
}

export class Rounds {
  round = 0; // increases every time a level starts
  online = false;
  destination: Destination | undefined;
  private file: string | undefined; // level on screen
  private peerReady = -1;
  private peerLevel: { round: number; file: string } | undefined; // last one they announced
  private start: (() => void) | undefined; // loaded level waiting for the other player

  constructor(
    private isHost: boolean,
    private send: (event: GameEvent) => void,
  ) {}

  /** A level is loaded and waits for the other player. */
  get waiting() {
    return this.start !== undefined;
  }

  /**
   * `level` says what is on screen here; "changing" means fading to another one,
   * which will be announced by itself. Returns true if the running level has to
   * restart, because joining halfway is not supported.
   */
  connect(level: "running" | "loading" | "changing" | "none"): boolean {
    this.online = true;
    this.peerReady = -1;
    this.peerLevel = undefined;
    this.destination = undefined;
    // The guest may have been playing alone, or have reloaded the page: it
    // forgets its own count and takes the host's.
    if (!this.isHost) this.round = 0;
    else if (level === "running") return true;
    else if (level === "none") this.send({ type: "menu", round: this.round });
    else if (level === "loading" && this.file !== undefined) this.announce(this.file);
    return false;
  }

  disconnect() {
    this.online = false;
    this.startIfReady();
  }

  receive(event: RoundEvent) {
    const { round } = event;
    if (event.type === "ready") {
      this.peerReady = Math.max(this.peerReady, round);
      this.startIfReady();
    } else if (event.type === "menu") {
      if (round < this.round) return;
      this.round = round;
      this.destination = { round };
    } else {
      this.onLevel(round, event.file);
    }
  }

  private onLevel(round: number, file: string) {
    this.peerLevel = { round, file };
    if (this.wins({ round }) && (round > this.round || file !== this.file))
      this.destination = { round, file };
    else if (this.file !== undefined && this.clashes(this.file)) this.announce(this.file);
  }

  /**
   * The game opened a level. Returns true if the other player chose it;
   * otherwise it has to be announced once its file is known.
   */
  openLevel(): boolean {
    this.file = undefined;
    this.start = undefined;
    const destination = this.destination;
    if (destination?.following) {
      this.round = destination.round;
      this.file = destination.file;
      this.destination = undefined;
      return true;
    }
    this.round++;
    if (destination && !this.wins(destination)) this.destination = undefined;
    return false;
  }

  /** The file of the level opened here is known. */
  announce(file: string) {
    this.file = file;
    const { destination } = this;
    if (destination?.file === file) {
      // They chose the same one: no need to start it again.
      this.round = destination.round;
      this.destination = undefined;
    } else if (destination) return; // about to leave this level
    if (this.clashes(file)) this.round++;
    const { round } = this;
    this.send({ type: "level", round, file });
    if (this.start) this.send({ type: "ready", round });
    this.startIfReady();
  }

  /** The game opened the level menu. */
  openMenu() {
    this.file = undefined;
    this.start = undefined;
    if (!this.destination) this.send({ type: "menu", round: this.round });
    else if (this.destination.file === undefined) this.destination = undefined;
  }

  /** The level on screen is loaded: `start` runs when both players have it. */
  loaded(start: () => void) {
    this.start = start;
    // An unannounced level sends "ready" after "level", in `announce`.
    if (this.file !== undefined && !this.destination)
      this.send({ type: "ready", round: this.round });
    this.startIfReady();
  }

  /** The game started to open the destination. */
  follow() {
    this.start = undefined;
    if (this.destination) this.destination.following = true;
  }

  private clashes(file: string) {
    const peer = this.peerLevel;
    return this.isHost && peer?.round === this.round && peer.file !== file;
  }

  private wins({ round }: Destination) {
    return round > this.round || (round === this.round && !this.isHost);
  }

  private startIfReady() {
    const unsettled = this.file === undefined || this.destination !== undefined;
    if (this.online && (unsettled || this.peerReady < this.round)) return;
    const start = this.start;
    this.start = undefined;
    start?.();
  }
}
