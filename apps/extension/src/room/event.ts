import type { GameEvent } from "../net/protocol.ts";

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The data comes from the network: anything malformed gives undefined. */
export function parseEvent(data: unknown): GameEvent | undefined {
  if (typeof data !== "object" || data === null) return;
  const { type, round, file, paused, index, who }: Partial<Record<string, unknown>> = { ...data };
  if (!isCount(round)) return;
  switch (type) {
    case "menu":
    case "ready":
    case "finish":
      return { type, round };
    case "level":
      return typeof file === "string" ? { type, round, file } : undefined;
    case "pause":
      return typeof paused === "boolean" ? { type, round, paused } : undefined;
    case "diamond":
      return isCount(index) && isCount(who) ? { type, round, index, who } : undefined;
    case "death":
      return isCount(who) ? { type, round, who } : undefined;
  }
}
