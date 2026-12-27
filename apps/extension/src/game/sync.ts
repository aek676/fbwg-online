import { PlaybackClock } from "../net/clock.ts";
import type { GameEvent, Snapshot } from "../net/protocol.ts";
import { Rounds } from "../net/rounds.ts";
import type { Transport, TransportListener } from "../net/transport.ts";
import { SharedLevel, type Stats } from "./level.ts";
import type { Game, Level, LevelData } from "./types.ts";

/** Takes both players to the same level, at the same time. */
export class Sync implements TransportListener {
  running = false; // a level is loaded and on screen
  shared: SharedLevel | undefined; // that level, if the other player plays it too
  clock = new PlaybackClock();
  stats: Stats = { frames: 0, late: 0, snaps: 0 };
  private rounds: Rounds;
  private paused = false;

  constructor(
    private game: Game,
    readonly isHost: boolean,
    private transport: Transport,
  ) {
    this.rounds = new Rounds(isHost, (event) => transport.sendEvent(event));
    game.state.onStateChange.add((current) => this.onScreen(current));
    setInterval(() => {
      this.goToDestination();
      this.sharePause();
    }, 100);
  }

  get online() {
    return this.rounds.online;
  }

  get round() {
    return this.rounds.round;
  }

  private get level(): Level {
    return this.game.state.states.level;
  }

  // ---- Connection ----

  onConnect() {
    this.clock = new PlaybackClock();
    const { current, fading } = this.game.state;
    const loading = current === "level" && !this.running;
    const level = loading ? "loading" : fading ? "changing" : this.running ? "running" : "none";
    if (this.rounds.connect(level)) this.restart(this.level.levelData);
  }

  onDisconnect() {
    this.shared?.leaveAlone();
    this.rounds.disconnect();
  }

  onSnapshot(snapshot: Snapshot) {
    this.clock.onPacket(snapshot.time, performance.now());
    if (snapshot.round === this.round) this.shared?.receive(snapshot);
  }

  onEvent(event: GameEvent) {
    if (event.type === "level" || event.type === "menu" || event.type === "ready") {
      this.rounds.receive(event);
      return;
    }
    if (event.round !== this.round) return;
    switch (event.type) {
      case "pause":
        this.applyPause(event.paused);
        break;
      case "diamond":
        this.shared?.takeDiamond(event.index, event.who);
        break;
      case "death":
        this.shared?.kill(event.who);
        break;
      case "finish":
        this.shared?.finish();
        break;
    }
  }

  // ---- Level changes ----

  private onScreen(current: string) {
    this.running = false;
    this.shared = undefined;
    if (current === "level") {
      const following = this.rounds.openLevel();
      const level = this.level;
      const start = level.startLevel;
      level.startLevel = () =>
        this.rounds.loaded(() => {
          this.attach(level);
          start();
        });
      // levelData is not set yet.
      if (!following) setTimeout(() => this.rounds.announce(this.level.levelData.filename));
    } else if (current === "levelMenu") {
      this.rounds.openMenu();
    } else if (current === "gameComplete") {
      // The menu opens this screen while it is still fading in. That stops the fade,
      // and its black overlay would hide everything for ever.
      this.game.state.overlay?.kill();
    }
  }

  private attach(level: Level) {
    this.running = true;
    this.paused = false;
    if (!this.online) return;
    const { game, isHost, round, clock, stats, transport } = this;
    this.shared = new SharedLevel({ game, level, isHost, round, clock, stats, transport });
  }

  /** Follows the other player as soon as the game allows it. */
  private goToDestination() {
    const { game, rounds } = this;
    const { destination } = rounds;
    const { current, fading } = game.state;
    // While fading, a level cannot be left and another fade is ignored: wait.
    if (!destination || destination.following || fading) return;
    if (current === "boot" || current === "load") return;
    if (current === "level" && !this.running && !rounds.waiting) return; // loading
    const inLevel = current === "level" || current === "endGame";
    this.prepareMenu();

    if (destination.file === undefined) {
      if (inLevel) {
        this.cancelMusic();
        this.level.quit();
      } else rounds.destination = undefined;
      return;
    }
    const temples = game.progress?.get("temples") ?? [];
    for (const temple of temples) {
      const data = temple.levels.find((level) => level.filename === destination.file);
      if (!data) continue;
      rounds.follow();
      game.currentTemple = temple; // the pictures of a level depend on it
      if (inLevel) this.restart(data);
      else {
        game.menuMusic?.stop();
        game.state.add("level", requirejs("States/Level/Level"));
        game.state.fade("level", true, false, data);
      }
      return;
    }
  }

  /**
   * The game only adds the level menu when the player opens it. Whoever followed the
   * other one from the main menu lacks it, and the game would hang on leaving the level.
   */
  private prepareMenu() {
    const { state, config, progress } = this.game;
    if (state.states.levelMenu || !progress) return;
    const name = config?.hybridMenu ? "HybridMenu" : "LevelMenu";
    state.add("levelMenu", requirejs(`States/LevelMenu/${name}`));
    // The first time, the menu opens a tutorial by itself, unless it was played.
    const temples = progress.get("temples");
    const initial = temples.flatMap(({ levels }) => levels.filter((level) => level.initial));
    const fifthGame = temples[1]?.levels.slice(0, 1) ?? []; // it has no initial levels
    for (const level of initial.length ? initial : fifthGame)
      if (!level.played) progress.setPlayed(level);
  }

  private restart(data: LevelData) {
    this.cancelMusic();
    this.level.levelData = data;
    this.level.retry();
  }

  /** The game hangs if the music of a level finishes loading after leaving it. */
  private cancelMusic() {
    this.game.sound.setDecodedCallback([], () => {});
  }

  // ---- Pause ----

  private get canPause() {
    // While fading, the level on screen is already replaced by one not yet started.
    return this.running && !this.game.state.fading && !this.level.ended;
  }

  /** Polled because Phaser's onResume signal does not always arrive. */
  private sharePause() {
    if (!this.canPause || this.game.paused === this.paused) return;
    this.paused = this.game.paused;
    this.transport.sendEvent({ type: "pause", round: this.round, paused: this.paused });
  }

  private applyPause(paused: boolean) {
    if (!this.canPause) return;
    this.paused = paused;
    if (this.game.paused !== paused) this.level.togglePause();
  }
}
