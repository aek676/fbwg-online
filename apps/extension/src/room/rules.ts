/** What a player has open: both need the same game and protocol. */
export interface Setup {
  game: string;
  protocol: number; // see PROTOCOL
}

/** A guest asks to join; only the host answers. */
export interface Control extends Setup {
  type: "join" | "welcome" | "full";
}

/** What to do about a control message of another player. */
export type Move =
  | "welcome"
  | "turn away"
  | "accept"
  | "full"
  | "other-game"
  | "outdated"
  | "friend-outdated"
  | "ignore";

/** The data comes from the network: anything unknown gives undefined. */
export function parseControl(data: unknown): Control | undefined {
  if (typeof data !== "object" || data === null) return;
  const { type, game, protocol }: Partial<Record<string, unknown>> = { ...data };
  if (type !== "join" && type !== "welcome" && type !== "full") return;
  if (typeof game !== "string" || typeof protocol !== "number") return;
  return { type, game, protocol };
}

/** A room has one host and one guest; `partner` is the peer we play with. */
export function decide(
  isHost: boolean,
  mine: Setup,
  partner: string | undefined,
  from: string,
  message: Control | undefined,
): Move {
  // The first versions did not say their protocol.
  if (!message) return partner === undefined ? "friend-outdated" : "ignore";
  const { type, game, protocol } = message;
  if (isHost) {
    if (type !== "join") return "ignore";
    if (partner !== undefined && partner !== from) return "turn away";
  } else if (type === "join" || partner !== undefined) return "ignore";
  if (game !== mine.game) return "other-game";
  if (protocol > mine.protocol) return "outdated";
  if (protocol !== mine.protocol) return "friend-outdated";
  if (isHost) return "welcome";
  return type === "full" ? "full" : "accept";
}
