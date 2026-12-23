import { describe, expect, test } from "bun:test";

import type { GameEvent } from "../../src/net/protocol.ts";
import { Rounds } from "../../src/net/rounds.ts";

/** A player's game, reduced to what rounds need. Events arrive when delivered. */
class Player {
  queue: GameEvent[] = [];
  started = 0; // times a level started
  level: string | undefined; // on screen
  playing: string | undefined; // last one that started
  rounds: Rounds;
  other!: Player;

  constructor(isHost: boolean) {
    this.rounds = new Rounds(isHost, (event) => {
      if (this.rounds.online) this.other.queue.push(event);
    });
  }

  receive() {
    for (const event of this.queue.splice(0))
      if (event.type === "level" || event.type === "menu" || event.type === "ready")
        this.rounds.receive(event);
  }

  /** Delivers only the oldest event. */
  receiveOne() {
    const rest = this.queue.splice(1);
    this.receive();
    this.queue = rest;
  }

  /** A level appears on screen: our choice, or the one we follow. */
  open(file: string) {
    this.level = file;
    if (!this.rounds.openLevel()) this.rounds.announce(file);
  }

  quit() {
    this.level = undefined;
    this.rounds.openMenu();
  }

  load() {
    this.rounds.loaded(() => {
      this.started++;
      this.playing = this.level;
    });
  }

  /** What the game layer does with a destination. */
  follow() {
    const { destination } = this.rounds;
    if (!destination?.file) return false;
    this.rounds.follow();
    this.open(destination.file);
    return true;
  }
}

function players({ connected = true } = {}) {
  const host = new Player(true);
  const guest = new Player(false);
  host.other = guest;
  guest.other = host;
  if (connected) {
    host.rounds.connect("none");
    guest.rounds.connect("none");
    guest.receive();
    guest.rounds.destination = undefined;
  }
  return { host, guest };
}

/** Delivers everything and lets both follow until nothing moves. */
function settle(...both: Player[]) {
  for (let i = 0; i < 5; i++)
    for (const player of both) {
      player.receive();
      if (player.follow()) player.load();
    }
}

function expectTogether(host: Player, guest: Player, round: number) {
  expect([host.rounds.round, guest.rounds.round]).toEqual([round, round]);
  expect([host.rounds.waiting, guest.rounds.waiting]).toEqual([false, false]);
}

describe("Rounds", () => {
  test("the other player follows and both start together", () => {
    const { host, guest } = players();
    host.open("a");
    host.load();
    expect(host.started).toBe(0);
    settle(host, guest);
    expect([host.started, guest.started]).toEqual([1, 1]);
    expectTogether(host, guest, 1);
  });

  test("both choosing the same level at once need no restart", () => {
    const { host, guest } = players();
    host.open("a");
    guest.receive();
    guest.rounds.openLevel();
    guest.load();
    guest.rounds.announce("a");
    host.load();
    settle(host, guest);
    expect([host.started, guest.started]).toEqual([1, 1]);
    expectTogether(host, guest, 1);
  });

  test("ready may arrive before the level", () => {
    const { host, guest } = players();
    host.rounds.receive({ type: "ready", round: 1 });
    host.open("a");
    host.load();
    expect(host.started).toBe(1);
    guest.receive();
    expect(guest.rounds.destination).toEqual({ round: 1, file: "a" });
  });

  test("repeated and old events change nothing", () => {
    const { host, guest } = players();
    host.open("a");
    settle(host, guest);
    host.load();
    settle(host, guest);
    guest.rounds.receive({ type: "level", round: 1, file: "a" });
    guest.rounds.receive({ type: "menu", round: 0 });
    expect(guest.rounds.destination).toBeUndefined();
  });

  test("the menu is shared", () => {
    const { host, guest } = players();
    host.open("a");
    settle(host, guest);
    guest.rounds.openMenu();
    host.receive();
    expect(host.rounds.destination).toEqual({ round: 1 });
    host.rounds.openMenu();
    expect(host.rounds.destination).toBeUndefined();
    expect(guest.queue).not.toContainEqual({ type: "menu", round: 1 });
  });

  test("a pending level survives a visit to the menu", () => {
    const { host, guest } = players();
    host.open("a");
    guest.receive();
    guest.rounds.openMenu();
    expect(guest.rounds.destination).toEqual({ round: 1, file: "a" });
    host.load();
    settle(host, guest);
    expectTogether(host, guest, 1);
  });

  test("disconnecting at the barrier starts the level", () => {
    const { host } = players();
    host.open("a");
    host.load();
    host.rounds.disconnect();
    expect(host.started).toBe(1);
  });

  test("offline levels start at once", () => {
    const { host } = players({ connected: false });
    host.open("a");
    host.load();
    expect(host.started).toBe(1);
  });

  test("connecting restarts a running level and announces a loading one", () => {
    const { host, guest } = players({ connected: false });
    host.open("a");
    guest.rounds.connect("none");
    expect(host.rounds.connect("running")).toBe(true);
    expect(host.rounds.connect("loading")).toBe(false);
    guest.receive();
    expect(guest.rounds.destination).toEqual({ round: 1, file: "a" });
  });

  test("a guest that played alone follows the host again", () => {
    const { host, guest } = players();
    host.open("a");
    settle(host, guest);
    host.load();
    settle(host, guest);
    host.rounds.disconnect();
    guest.rounds.disconnect();
    for (const file of ["b", "c", "d"]) guest.open(file);

    host.rounds.connect("running");
    guest.rounds.connect("running");
    host.open("a"); // the restart
    host.load();
    expect(host.started).toBe(1);
    settle(host, guest);
    expect(host.started).toBe(2);
    expectTogether(host, guest, 2);
  });

  test("a guest that reloaded the page can choose the next level", () => {
    const { host, guest } = players();
    for (const file of ["a", "b"]) host.open(file);
    settle(host, guest);
    host.rounds.openMenu();
    guest.rounds.openMenu();
    host.queue = [];
    host.rounds.disconnect();
    const reloaded = new Player(false);
    host.other = reloaded;
    reloaded.other = host;

    host.rounds.connect("none");
    reloaded.rounds.connect("none");
    reloaded.receive();
    reloaded.rounds.destination = undefined;
    reloaded.open("c");
    reloaded.load();
    settle(host, reloaded);
    expectTogether(host, reloaded, 3);
  });

  test("nothing heard on an earlier connection counts on a new one", () => {
    const { guest } = players();
    guest.rounds.receive({ type: "ready", round: 3 });
    guest.rounds.receive({ type: "level", round: 3, file: "a" });
    guest.rounds.connect("none");
    expect(guest.rounds.destination).toBeUndefined();
    guest.open("b");
    guest.load();
    expect(guest.started).toBe(0);
  });
});

/** Both chose a level at about the same time: everybody must end in the host's. */
describe("Rounds, both choosing at once", () => {
  function expectHostLevel(host: Player, guest: Player, round: number) {
    settle(host, guest);
    expect([host.level, guest.level]).toEqual(["a", "a"]);
    expect([host.started, guest.playing]).toEqual([1, "a"]);
    expectTogether(host, guest, round);
  }

  test("the guest hears of the host's level while its own is fading in", () => {
    const { host, guest } = players();
    host.open("a");
    host.load();
    guest.receive(); // level a, ready: the fade to b goes on
    guest.open("b");
    guest.load();
    expect(host.queue).toEqual([]); // nothing about b
    expect(guest.started).toBe(0);
    expectHostLevel(host, guest, 1);
  });

  test("the host hears of the guest's level while its own is fading in", () => {
    const { host, guest } = players();
    guest.open("b");
    guest.load();
    host.receive(); // level b, ready
    host.open("a");
    expect(guest.queue).toEqual([{ type: "level", round: 2, file: "a" }]);
    host.load();
    expect(host.started).toBe(0); // that "ready" was for b
    expectHostLevel(host, guest, 2);
  });

  test("crossed announcements, the guest's level already loaded", () => {
    const { host, guest } = players();
    host.open("a");
    guest.open("b");
    guest.load(); // sends ready 1 before hearing of a
    host.load();
    host.receive(); // level b, ready 1
    expect(host.started).toBe(0);
    expectHostLevel(host, guest, 2);
  });

  test("crossed announcements, the host's level loaded after them", () => {
    const { host, guest } = players();
    host.open("a");
    guest.open("b");
    host.receive();
    guest.load();
    host.receive();
    host.load();
    expect(host.started).toBe(0);
    expectHostLevel(host, guest, 2);
  });

  test("the guest's messages arrive before the host knows its own file", () => {
    const { host, guest } = players();
    host.rounds.openLevel();
    host.level = "a";
    guest.open("b");
    guest.load();
    host.receive();
    host.load();
    expect(host.started).toBe(0);
    host.rounds.announce("a");
    expectHostLevel(host, guest, 2);
  });

  test("the guest loads its level before knowing its own file", () => {
    const { host, guest } = players();
    host.open("a");
    host.load();
    guest.rounds.openLevel();
    guest.load();
    expect(host.queue).toEqual([]);
    guest.rounds.announce("b");
    guest.level = "b";
    expectHostLevel(host, guest, 2);
  });

  test("the guest already plays the host's level when it moves to another round", () => {
    const { host, guest } = players();
    host.open("a");
    host.load();
    guest.open("b");
    guest.receive(); // level a, ready
    guest.follow();
    guest.load(); // starts a: the host's "ready" is there
    expect(guest.started).toBe(1);
    host.receive();
    expect(host.started).toBe(0);
    settle(host, guest);
    expect([host.started, guest.started]).toEqual([1, 2]);
    expectTogether(host, guest, 2);
  });

  test("a level beats the menu, whoever chooses it", () => {
    for (const chooser of ["host", "guest"] as const) {
      const both = players();
      both.host.open("a");
      settle(both.host, both.guest);
      both.host.load();
      settle(both.host, both.guest);
      const quitter = chooser === "host" ? both.guest : both.host;
      both[chooser].open("b");
      quitter.quit();
      both[chooser].load();
      settle(both.host, both.guest);
      expect([both.host.level, both.guest.level]).toEqual(["b", "b"]);
      expectTogether(both.host, both.guest, 2);
    }
  });

  test("a level announced during the fade to the menu beats it", () => {
    const { host, guest } = players();
    host.open("a");
    settle(host, guest);
    host.load();
    settle(host, guest);
    host.open("b");
    guest.receive(); // level b while quitting
    guest.quit();
    expect(host.queue).toEqual([]);
    host.load();
    settle(host, guest);
    expectTogether(host, guest, 2);
  });

  test("the host restarting the level we are already opening needs one start", () => {
    const { host, guest } = players();
    host.open("a");
    guest.receive();
    guest.rounds.follow();
    host.open("a"); // the next round, before the guest's fade ends
    guest.receive();
    guest.open("a");
    guest.load();
    expect(guest.rounds.destination).toBeUndefined();
    host.load();
    expectHostLevel(host, guest, 2);
    expect(guest.started).toBe(1);
  });

  test("a repeated announcement does not restart the level", () => {
    const { host, guest } = players();
    host.open("a");
    host.load();
    const level = host.rounds.round;
    guest.receiveOne();
    guest.rounds.follow(); // fading to a
    guest.rounds.receive({ type: "level", round: level, file: "a" });
    guest.open("a");
    guest.load();
    guest.rounds.receive({ type: "level", round: level, file: "a" });
    expect(guest.rounds.destination).toBeUndefined();
    expectHostLevel(host, guest, 1);
    expect(guest.started).toBe(1);
  });
});
