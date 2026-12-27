import { isCode } from "./index.ts";

const KEY = "fbwg-room";

/** The room of this tab, to return to it after reloading the page. */
export interface SavedRoom {
  game: string;
  code: string;
  isHost: boolean;
}

export function saveRoom(room: SavedRoom) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(room));
  } catch {
    // The browser may block it: the room works anyway.
  }
}

/** The last room of this tab, if it was in this game. Anything malformed gives undefined. */
export function savedRoom(game: string): SavedRoom | undefined {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (typeof data !== "object" || data === null) return;
    const { code, isHost, ...rest }: Partial<Record<string, unknown>> = { ...data };
    if (rest.game !== game || !isCode(code) || typeof isHost !== "boolean") return;
    return { game, code, isHost };
  } catch {
    return;
  }
}
