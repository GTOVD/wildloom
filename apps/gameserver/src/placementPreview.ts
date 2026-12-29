// F10 placement preview. Ranked stays off.
//
// A host flag or harness can settle 10 placement games against stored
// ratings. Friendly nearby duels stay unrated unless rankedLive() is true.
// This path does not open a queue, a public ladder, or ranked play.
// Placements stay fail on the ranked gate until a live ladder exists.

import {
  PLACEMENT_GAMES,
  emptyRatedPlayer,
  isEstablished,
  isPlacing,
  placementRating,
  playerRatingForOpponent,
  type GameOutcome,
  type MatchResult,
  type PlacementGame,
  type RatedPlayer,
  type RatingStore,
  type SettlementReceipt,
} from "@wildloom/rating";
import { rankedLive, type RankedGateItem } from "./rankedGate";
import { RATING_FORMAT, RATING_GAME } from "./ratingHttp";

export const EXPEDITION_PLACEMENT_GAME = RATING_GAME;
export const EXPEDITION_PLACEMENT_FORMAT = RATING_FORMAT;

export type PlacementPreviewGame = {
  id: string;
  opponentId: string;
  outcome: GameOutcome;
};

export type PlacementPreviewReport = {
  playerId: string;
  game: string;
  format: string;
  ranked: false;
  preview: true;
  gamesSettled: number;
  recorded: PlacementGame[];
  playerBefore: RatedPlayer;
  playerAfter: RatedPlayer;
  receipts: SettlementReceipt[];
};

function flagOn(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

/** Host flag for the isolated placement preview harness. Does not open ranked. */
export function placementPreviewRequested(
  raw: string | undefined = process.env.EXPEDITION_PLACEMENT_PREVIEW,
): boolean {
  return flagOn(raw);
}

/**
 * Nearby friendly duels write ratings only when ranked is actually live.
 * The placement preview flag cannot rate those duels, and a ranked request
 * cannot override a failing gate.
 */
export function friendlyNearbyDuelsRated(
  rankedRaw: string | undefined = process.env.EXPEDITION_RANKED,
  items?: readonly RankedGateItem[],
): boolean {
  return items ? rankedLive(rankedRaw, items) : rankedLive(rankedRaw);
}

export function assertPlacementPreviewAllowed(
  preview: boolean = placementPreviewRequested(),
): void {
  if (!preview) {
    throw new Error("Placement preview is off");
  }
}

/**
 * Seed an established opponent by settling 10 draws against a dummy placer.
 * Ten draws publish the opponent mean, which is the provisional 1500.
 */
export async function establishPreviewPlayer(
  store: RatingStore,
  playerId: string,
  dummyId: string,
  idPrefix: string,
  game: string = EXPEDITION_PLACEMENT_GAME,
  format: string = EXPEDITION_PLACEMENT_FORMAT,
): Promise<RatedPlayer> {
  for (let i = 0; i < PLACEMENT_GAMES; i++) {
    await store.settle({
      id: `${idPrefix}-seed-${playerId}-${i}`,
      game,
      format,
      playerId,
      opponentId: dummyId,
      outcome: "draw",
    });
  }
  const established = await store.getRating(playerId, game, format);
  if (!isEstablished(established)) {
    throw new Error("Preview seed did not establish the stored opponent");
  }
  return established;
}

/**
 * Settle placement preview games against whatever ratings the store holds.
 * Requires the preview flag (or an explicit preview grant from a test).
 * Nearby friendly duels stay unrated; this harness writes only the preview
 * match IDs it is given.
 */
export async function runPlacementPreview(
  store: RatingStore,
  input: {
    playerId: string;
    games: readonly PlacementPreviewGame[];
    game?: string;
    format?: string;
    preview?: boolean;
  },
): Promise<PlacementPreviewReport> {
  assertPlacementPreviewAllowed(input.preview ?? placementPreviewRequested());
  if (friendlyNearbyDuelsRated()) {
    throw new Error("Placement preview refuses to run while ranked is live");
  }

  const game = input.game ?? EXPEDITION_PLACEMENT_GAME;
  const format = input.format ?? EXPEDITION_PLACEMENT_FORMAT;
  const playerBefore = await store.getRating(input.playerId, game, format);
  if (!isPlacing(playerBefore)) {
    throw new Error("Placement preview requires a still-placing player");
  }
  const remaining = PLACEMENT_GAMES - playerBefore.games.length;
  if (input.games.length !== remaining) {
    throw new Error(
      `Placement preview requires exactly ${remaining} games, got ${input.games.length}`,
    );
  }

  const receipts: SettlementReceipt[] = [];
  const recorded: PlacementGame[] = [...playerBefore.games];
  for (const previewGame of input.games) {
    const opponentBefore = await store.getRating(previewGame.opponentId, game, format);
    const receipt = await store.settle({
      id: previewGame.id,
      game,
      format,
      playerId: input.playerId,
      opponentId: previewGame.opponentId,
      outcome: previewGame.outcome,
    } satisfies MatchResult);
    receipts.push(receipt);
    recorded.push({
      opponentRating: playerRatingForOpponent(opponentBefore),
      outcome: previewGame.outcome,
    });
  }

  const playerAfter = await store.getRating(input.playerId, game, format);
  if (recorded.length === PLACEMENT_GAMES) {
    if (!isEstablished(playerAfter)) {
      throw new Error("Placement preview did not publish a rating after 10 games");
    }
    const expected = placementRating(recorded);
    if (Math.abs(playerAfter.rating - expected) > 1e-9) {
      throw new Error("Stored placement rating does not match the published formula");
    }
  }

  return {
    playerId: input.playerId,
    game,
    format,
    ranked: false,
    preview: true,
    gamesSettled: receipts.filter((receipt) => receipt.applied).length,
    recorded,
    playerBefore: playerBefore.games.length === 0 ? emptyRatedPlayer() : playerBefore,
    playerAfter,
    receipts,
  };
}

/** Ten preview games with the given outcomes against one stored opponent. */
export function tenPreviewGames(
  idPrefix: string,
  opponentId: string,
  outcomes: readonly GameOutcome[],
): PlacementPreviewGame[] {
  if (outcomes.length !== PLACEMENT_GAMES) {
    throw new Error(`Placement preview needs ${PLACEMENT_GAMES} outcomes`);
  }
  return outcomes.map((outcome, index) => ({
    id: `${idPrefix}-place-${index}`,
    opponentId,
    outcome,
  }));
}
