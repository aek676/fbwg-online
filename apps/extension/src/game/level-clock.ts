export interface LevelClock {
  startTime?: number; // missing until the level starts
  pauseTime?: number | null;
  resume(): void;
}

/**
 * The ads resume the game when they end, but also when they fail or are blocked, without
 * having paused it. The clock of the first games then shows NaN:NaN until the next level.
 */
export function ignoreUnpairedResumes(clock: LevelClock) {
  const { resume } = clock;
  clock.resume = function () {
    if (this.startTime == null || this.pauseTime == null) {
      this.pauseTime = null;
      return;
    }
    // A pause from before the level started only counts since then.
    this.pauseTime = Math.max(this.pauseTime, this.startTime);
    resume.call(this);
  };
}
