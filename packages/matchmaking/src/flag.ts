// Ranked live play stays off until the F10 release gate. The queue module
// and simulations still run with this flag false.

export const RANKED_MATCHMAKING_LIVE = false;

export function rankedMatchmakingEnabled(
  env: Record<string, string | undefined> = {},
): boolean {
  if (!RANKED_MATCHMAKING_LIVE) return false;
  const raw = env.EXPEDITION_RANKED_LIVE;
  return raw === "1" || raw === "true";
}
