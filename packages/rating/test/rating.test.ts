// F07 - independent checks of placement math, published Elo, and one-way protection.
// Expected Elo values are computed here from the published formula, not by
// importing expectedScore from the module under test.

import { describe, expect, it } from "vitest";

import {
  ELO_K,
  ELO_SCALE,
  PLACEMENT_GAMES,
  PROVISIONAL_RATING,
  eloUpdate,
  placementRating,
  settleMatch,
  type EstablishedPlayer,
  type GameOutcome,
  type PlacementGame,
  type PlacingPlayer,
} from "../src/index";

const K = 20;
const SCALE = 400;

function publishedExpected(rating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - rating) / SCALE));
}

function publishedElo(
  rating: number,
  opponentRating: number,
  score: number,
): number {
  return rating + K * (score - publishedExpected(rating, opponentRating));
}

function established(rating: number): EstablishedPlayer {
  return { phase: "established", rating };
}

function placing(games: readonly PlacementGame[] = []): PlacingPlayer {
  return { phase: "placement", games };
}

function gamesVs(
  opponentRating: number,
  outcomes: readonly GameOutcome[],
): PlacementGame[] {
  return outcomes.map((outcome) => ({ opponentRating, outcome }));
}

describe("F07 constants", () => {
  it("uses 10 placement games, Elo K=20, scale 400", () => {
    expect(PLACEMENT_GAMES).toBe(10);
    expect(ELO_K).toBe(K);
    expect(ELO_SCALE).toBe(SCALE);
  });
});

describe("F07 placement formula", () => {
  it("equals opponent mean when wins equal losses", () => {
    const games = gamesVs(1500, [
      "win",
      "loss",
      "win",
      "loss",
      "win",
      "loss",
      "win",
      "loss",
      "win",
      "loss",
    ]);
    expect(placementRating(games)).toBeCloseTo(1500, 12);
  });

  it("adds 400 for a 10-0 sweep and subtracts 400 for 0-10", () => {
    const wins = gamesVs(1600, Array<GameOutcome>(10).fill("win"));
    const losses = gamesVs(1600, Array<GameOutcome>(10).fill("loss"));
    expect(placementRating(wins)).toBeCloseTo(2000, 12);
    expect(placementRating(losses)).toBeCloseTo(1200, 12);
  });

  it("counts a draw as 0.5 so ten draws stay at the opponent mean", () => {
    const draws = gamesVs(1700, Array<GameOutcome>(10).fill("draw"));
    expect(placementRating(draws)).toBeCloseTo(1700, 12);
  });

  it("treats 5 wins and 5 draws as (wins - losses) = 5", () => {
    const games = gamesVs(1500, [
      "win",
      "win",
      "win",
      "win",
      "win",
      "draw",
      "draw",
      "draw",
      "draw",
      "draw",
    ]);
    // score = 7.5, wins - losses = 5, 1500 + 400 * 0.5 = 1700
    expect(placementRating(games)).toBeCloseTo(1700, 12);
  });

  it("uses the mean of mixed opponent ratings", () => {
    const games: PlacementGame[] = [
      { opponentRating: 1400, outcome: "win" },
      { opponentRating: 1600, outcome: "win" },
      { opponentRating: 1400, outcome: "win" },
      { opponentRating: 1600, outcome: "win" },
      { opponentRating: 1400, outcome: "win" },
      { opponentRating: 1600, outcome: "loss" },
      { opponentRating: 1400, outcome: "loss" },
      { opponentRating: 1600, outcome: "loss" },
      { opponentRating: 1400, outcome: "loss" },
      { opponentRating: 1600, outcome: "loss" },
    ];
    expect(placementRating(games)).toBeCloseTo(1500, 12);
  });
});

describe("F07 published Elo - equal ratings", () => {
  it("gives +10 / -10 when equal 1500s play a decisive game", () => {
    const a = 1500;
    const b = 1500;
    expect(publishedExpected(a, b)).toBeCloseTo(0.5, 12);

    const nextA = eloUpdate(a, b, "win");
    const nextB = eloUpdate(b, a, "loss");
    expect(nextA).toBeCloseTo(1510, 12);
    expect(nextB).toBeCloseTo(1490, 12);
    expect(nextA).toBeCloseTo(publishedElo(a, b, 1), 12);
    expect(nextB).toBeCloseTo(publishedElo(b, a, 0), 12);

    const settled = settleMatch(established(a), established(b), "win");
    expect(settled.player).toEqual({ phase: "established", rating: nextA });
    expect(settled.opponent).toEqual({ phase: "established", rating: nextB });
  });
});

describe("F07 published Elo - upset", () => {
  it("awards the underdog more than K/2 for beating a higher-rated opponent", () => {
    const underdog = 1400;
    const favorite = 1600;
    const expectedUnderdog = publishedExpected(underdog, favorite);
    expect(expectedUnderdog).toBeLessThan(0.5);

    const nextUnderdog = eloUpdate(underdog, favorite, "win");
    const nextFavorite = eloUpdate(favorite, underdog, "loss");
    const underdogGain = nextUnderdog - underdog;
    const favoriteLoss = favorite - nextFavorite;

    expect(underdogGain).toBeGreaterThan(K / 2);
    expect(underdogGain).toBeCloseTo(favoriteLoss, 12);
    expect(nextUnderdog).toBeCloseTo(publishedElo(underdog, favorite, 1), 12);
    expect(nextFavorite).toBeCloseTo(publishedElo(favorite, underdog, 0), 12);

    const settled = settleMatch(
      established(underdog),
      established(favorite),
      "win",
    );
    expect(settled.player).toEqual({
      phase: "established",
      rating: nextUnderdog,
    });
    expect(settled.opponent).toEqual({
      phase: "established",
      rating: nextFavorite,
    });
  });
});

describe("F07 published Elo - draw", () => {
  it("leaves equal ratings unchanged on a draw", () => {
    expect(eloUpdate(1500, 1500, "draw")).toBeCloseTo(1500, 12);

    const settled = settleMatch(established(1500), established(1500), "draw");
    expect(settled.player).toEqual({ phase: "established", rating: 1500 });
    expect(settled.opponent).toEqual({ phase: "established", rating: 1500 });
  });

  it("moves rating toward the opponent when unequal players draw", () => {
    const favorite = 1600;
    const underdog = 1400;
    const nextFavorite = eloUpdate(favorite, underdog, "draw");
    const nextUnderdog = eloUpdate(underdog, favorite, "draw");

    expect(nextFavorite).toBeLessThan(favorite);
    expect(nextUnderdog).toBeGreaterThan(underdog);
    expect(nextFavorite).toBeCloseTo(publishedElo(favorite, underdog, 0.5), 12);
    expect(nextUnderdog).toBeCloseTo(publishedElo(underdog, favorite, 0.5), 12);
    expect(nextFavorite + nextUnderdog).toBeCloseTo(favorite + underdog, 10);

    const settled = settleMatch(
      established(favorite),
      established(underdog),
      "draw",
    );
    expect(settled.player).toEqual({
      phase: "established",
      rating: nextFavorite,
    });
    expect(settled.opponent).toEqual({
      phase: "established",
      rating: nextUnderdog,
    });
  });
});

describe("F07 established-vs-placer one-way protection", () => {
  it("does not change the established rating when the placer wins", () => {
    const veteran = established(1800);
    const placer = placing(
      gamesVs(1500, ["win", "loss", "win", "draw", "loss"]),
    );

    const settled = settleMatch(veteran, placer, "loss");

    expect(settled.player).toEqual(veteran);
    expect(isPlacingResult(settled.opponent)).toBe(true);
    if (settled.opponent.phase !== "placement") {
      throw new Error("placer should still be in placement");
    }
    expect(settled.opponent.games).toHaveLength(6);
    expect(settled.opponent.games[5]).toEqual({
      opponentRating: 1800,
      outcome: "win",
    });

    // Without protection, 1800 losing to a provisional 1500 would drop.
    expect(eloUpdate(1800, PROVISIONAL_RATING, "loss")).toBeLessThan(1800);
  });

  it("does not change the established rating when the established player wins", () => {
    const veteran = established(1800);
    const placer = placing(gamesVs(1500, ["loss", "loss", "draw"]));

    const settled = settleMatch(veteran, placer, "win");

    expect(settled.player).toEqual(veteran);
    if (settled.opponent.phase !== "placement") {
      throw new Error("placer should still be in placement");
    }
    expect(settled.opponent.games[3]).toEqual({
      opponentRating: 1800,
      outcome: "loss",
    });
    expect(eloUpdate(1800, PROVISIONAL_RATING, "win")).toBeGreaterThan(1800);
  });

  it("does not change the established rating on a draw vs a placer", () => {
    const veteran = established(1650);
    const placer = placing();

    const settled = settleMatch(veteran, placer, "draw");

    expect(settled.player).toEqual(veteran);
    if (settled.opponent.phase !== "placement") {
      throw new Error("placer should still be in placement");
    }
    expect(settled.opponent.games).toEqual([
      { opponentRating: 1650, outcome: "draw" },
    ]);
  });

  it("still protects the established player on the placer's 10th game", () => {
    const veteran = established(1725);
    const prior = gamesVs(1600, [
      "win",
      "win",
      "win",
      "win",
      "win",
      "loss",
      "loss",
      "loss",
      "loss",
    ]);
    const placer = placing(prior);

    const settled = settleMatch(veteran, placer, "loss");

    expect(settled.player).toEqual(veteran);
    expect(settled.opponent.phase).toBe("established");
    if (settled.opponent.phase !== "established") {
      throw new Error("10th game should complete placement");
    }

    const completed = [
      ...prior,
      { opponentRating: 1725, outcome: "win" as const },
    ];
    expect(settled.opponent.rating).toBeCloseTo(placementRating(completed), 12);
  });
});

function isPlacingResult(player: { phase: string }): boolean {
  return player.phase === "placement";
}
