// F07 rating math.
//
// Placement (first 10 games):
//   rating = opponentMean + 400 * (wins - losses) / games
//   A draw counts as 0.5 win and 0.5 loss, so it contributes 0 to (wins - losses)
//   and 0.5 to score.
//
// After placement, published Elo with K=20:
//   E = 1 / (1 + 10^((R_opp - R) / 400))
//   R' = R + 20 * (S - E)
//   S = 1 win, 0.5 draw, 0 loss.
//
// One-way protection: when an established player faces a placer, the
// established rating does not change. The placer still records the game
// against the established rating.

export const PLACEMENT_GAMES = 10;
export const ELO_K = 20;
export const ELO_SCALE = 400;
export const DRAW_SCORE = 0.5;
/** Rating recorded for a still-placing opponent (placer vs placer). */
export const PROVISIONAL_RATING = 1500;

export type GameOutcome = "win" | "draw" | "loss";

export interface PlacementGame {
  opponentRating: number;
  outcome: GameOutcome;
}

export interface PlacingPlayer {
  phase: "placement";
  games: readonly PlacementGame[];
}

export interface EstablishedPlayer {
  phase: "established";
  rating: number;
}

export type RatedPlayer = PlacingPlayer | EstablishedPlayer;

export interface MatchSettlement {
  player: RatedPlayer;
  opponent: RatedPlayer;
}

export function isPlacing(player: RatedPlayer): player is PlacingPlayer {
  return player.phase === "placement";
}

export function isEstablished(player: RatedPlayer): player is EstablishedPlayer {
  return player.phase === "established";
}

export function outcomeScore(outcome: GameOutcome): number {
  if (outcome === "win") return 1;
  if (outcome === "draw") return DRAW_SCORE;
  return 0;
}

function invertOutcome(outcome: GameOutcome): GameOutcome {
  if (outcome === "win") return "loss";
  if (outcome === "loss") return "win";
  return "draw";
}

/** Rating an opponent presents for placement records and Elo. */
export function playerRatingForOpponent(player: RatedPlayer): number {
  return isEstablished(player) ? player.rating : PROVISIONAL_RATING;
}

function assertFiniteRating(rating: number, label: string): void {
  if (!Number.isFinite(rating)) {
    throw new RangeError(`${label} must be a finite number`);
  }
}

/**
 * Placement rating after exactly 10 games:
 * opponent mean + 400 * (wins - losses) / games, with draw = 0.5.
 */
export function placementRating(games: readonly PlacementGame[]): number {
  if (games.length !== PLACEMENT_GAMES) {
    throw new RangeError(
      `placement rating requires exactly ${PLACEMENT_GAMES} games, got ${games.length}`,
    );
  }

  let opponentSum = 0;
  let score = 0;
  for (const game of games) {
    assertFiniteRating(game.opponentRating, "opponentRating");
    opponentSum += game.opponentRating;
    score += outcomeScore(game.outcome);
  }

  const n = games.length;
  const opponentMean = opponentSum / n;
  const winsMinusLosses = 2 * score - n;
  return opponentMean + ELO_SCALE * (winsMinusLosses / n);
}

/** Finish placement if the 10th game has been recorded. */
export function completePlacement(player: PlacingPlayer): RatedPlayer {
  if (player.games.length < PLACEMENT_GAMES) return player;
  if (player.games.length > PLACEMENT_GAMES) {
    throw new RangeError(
      `placement cannot exceed ${PLACEMENT_GAMES} games, got ${player.games.length}`,
    );
  }
  return { phase: "established", rating: placementRating(player.games) };
}

/** Published Elo expected score E = 1 / (1 + 10^((R_opp - R) / 400)). */
export function expectedScore(rating: number, opponentRating: number): number {
  assertFiniteRating(rating, "rating");
  assertFiniteRating(opponentRating, "opponentRating");
  return 1 / (1 + 10 ** ((opponentRating - rating) / ELO_SCALE));
}

/** Published Elo update with K=20: R' = R + K * (S - E). */
export function eloUpdate(
  rating: number,
  opponentRating: number,
  outcome: GameOutcome,
): number {
  const expected = expectedScore(rating, opponentRating);
  return rating + ELO_K * (outcomeScore(outcome) - expected);
}

function recordPlacementGame(
  player: PlacingPlayer,
  opponent: RatedPlayer,
  outcome: GameOutcome,
): RatedPlayer {
  if (player.games.length >= PLACEMENT_GAMES) {
    throw new RangeError("placing player already has 10 games");
  }
  const games = [
    ...player.games,
    {
      opponentRating: playerRatingForOpponent(opponent),
      outcome,
    },
  ];
  return completePlacement({ phase: "placement", games });
}

/**
 * Apply one match.
 * Established vs established: both sides take published Elo (K=20).
 * Anyone still placing records the game; placement completes after game 10.
 * Established vs placer: one-way protection, established rating unchanged.
 */
export function settleMatch(
  player: RatedPlayer,
  opponent: RatedPlayer,
  outcome: GameOutcome,
): MatchSettlement {
  const opponentOutcome = invertOutcome(outcome);

  if (isEstablished(player) && isEstablished(opponent)) {
    return {
      player: {
        phase: "established",
        rating: eloUpdate(player.rating, opponent.rating, outcome),
      },
      opponent: {
        phase: "established",
        rating: eloUpdate(opponent.rating, player.rating, opponentOutcome),
      },
    };
  }

  const nextPlayer = isPlacing(player)
    ? recordPlacementGame(player, opponent, outcome)
    : player;
  const nextOpponent = isPlacing(opponent)
    ? recordPlacementGame(opponent, player, opponentOutcome)
    : opponent;

  return { player: nextPlayer, opponent: nextOpponent };
}

/** Alias kept for callers that prefer apply-* naming. */
export const applyMatch = settleMatch;
