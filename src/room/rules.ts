/** A guest asks to join; only the host answers. */
export type Control = "join" | "welcome" | "full";

/** What to do about a control message of another player. */
export type Move = "welcome" | "turn away" | "accept" | "full" | "ignore";

export const isControl = (data: unknown): data is Control =>
  data === "join" || data === "welcome" || data === "full";

/** A room has one host and one guest; `partner` is the peer we play with. */
export function decide(
  isHost: boolean,
  partner: string | undefined,
  from: string,
  message: Control,
): Move {
  if (isHost) {
    if (message !== "join") return "ignore";
    return partner === undefined || partner === from ? "welcome" : "turn away";
  }
  if (message === "join" || partner !== undefined) return "ignore";
  return message === "welcome" ? "accept" : "full";
}
