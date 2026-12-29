import {
  ELO_K,
  PLACEMENT_GAMES,
  PROVISIONAL_RATING,
  eloUpdate,
  playerRatingForOpponent,
  type RatedPlayer,
} from "@wildloom/rating";

import type {
  OpponentKind,
  SeatPhase,
  StakesPreview,
} from "./types";

export interface StakeSubject {
  playerId: string;
  phase: SeatPhase;
  publicRating: number;
  placementGamesPlayed?: number;
  kind?: OpponentKind;
}

export function publicRatingOf(player: RatedPlayer): number {
  return playerRatingForOpponent(player);
}

function opponentRatingForElo(opponent: StakeSubject): number {
  if (opponent.phase === "established" || opponent.phase === "bot") {
    return opponent.publicRating;
  }
  return PROVISIONAL_RATING;
}

function placementNote(gameNumber: number): string {
  return `Placement game ${gameNumber} of ${PLACEMENT_GAMES}. Rating is published after game ${PLACEMENT_GAMES}.`;
}

/**
 * Win/loss/draw stakes for `player` against `opponent`.
 * Established vs established uses published Elo K=20.
 * Placers see placement progress, not Elo deltas.
 * Established vs placer or vs calibration bot is unrated (one-way / anti-farm).
 */
export function stakesFor(
  player: StakeSubject,
  opponent: StakeSubject,
): StakesPreview {
  if (player.phase === "placement") {
    const played = player.placementGamesPlayed ?? 0;
    const gameNumber = Math.min(PLACEMENT_GAMES, played + 1);
    return {
      rated: false,
      win: null,
      loss: null,
      draw: null,
      placementGame: gameNumber,
      placementGames: PLACEMENT_GAMES,
      note: placementNote(gameNumber),
    };
  }

  if (player.phase !== "established") {
    return {
      rated: false,
      win: 0,
      loss: 0,
      draw: 0,
      placementGame: null,
      placementGames: PLACEMENT_GAMES,
      note: "Calibration bots do not hold a ladder rating.",
    };
  }

  if (opponent.phase === "placement") {
    return {
      rated: false,
      win: 0,
      loss: 0,
      draw: 0,
      placementGame: null,
      placementGames: PLACEMENT_GAMES,
      note: "Established rating does not change against a placer.",
    };
  }

  if (opponent.phase === "bot" || opponent.kind === "calibration-bot") {
    return {
      rated: false,
      win: 0,
      loss: 0,
      draw: 0,
      placementGame: null,
      placementGames: PLACEMENT_GAMES,
      note: "Calibration bots do not change established ratings.",
    };
  }

  const rating = player.publicRating;
  const opp = opponentRatingForElo(opponent);
  return {
    rated: true,
    win: eloUpdate(rating, opp, "win") - rating,
    loss: eloUpdate(rating, opp, "loss") - rating,
    draw: eloUpdate(rating, opp, "draw") - rating,
    placementGame: null,
    placementGames: PLACEMENT_GAMES,
    note: `Published Elo, K=${ELO_K}.`,
  };
}

