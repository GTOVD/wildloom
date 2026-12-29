// F08 — isolated ladders, unique match IDs, and exactly-once settlement.

import { describe, expect, it } from "vitest";

import {
  createMemoryRatingStore,
  eloUpdate,
  emptyLedger,
  emptyRatedPlayer,
  loadLedger,
  ratingKey,
  settleLedger,
  settleMatch,
  snapshotLedger,
  type EstablishedPlayer,
  type MatchResult,
} from "../src/index";

const GAME = "expedition";
const FORMAT = "ladder";

function established(rating: number): EstablishedPlayer {
  return { phase: "established", rating };
}

function result(overrides: Partial<MatchResult> = {}): MatchResult {
  return {
    id: "match-1",
    game: GAME,
    format: FORMAT,
    playerId: "alice",
    opponentId: "bob",
    outcome: "win",
    ...overrides,
  };
}

async function placeToEstablished(
  store: ReturnType<typeof createMemoryRatingStore>,
  playerId: string,
): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await store.settle(
      result({
        id: `place-${playerId}-${i}`,
        playerId,
        opponentId: "pat",
        outcome: "draw",
      }),
    );
  }
}

describe("F08 isolated ladders", () => {
  it("keeps (game, format) ratings independent", async () => {
    const store = createMemoryRatingStore();
    await store.settle(result({ id: "std-1", format: "standard", outcome: "win" }));
    const standard = await store.getRating("alice", GAME, "standard");
    const open = await store.getRating("alice", GAME, "open");
    const otherGame = await store.getRating("alice", "other-game", "standard");

    expect(standard).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1500, outcome: "win" }],
    });
    expect(open).toEqual(emptyRatedPlayer());
    expect(otherGame).toEqual(emptyRatedPlayer());
  });
});

describe("F08 unique match result id", () => {
  it("settles a new id once and records both seats", async () => {
    const store = createMemoryRatingStore();
    const receipt = await store.settle(result());
    expect(receipt.applied).toBe(true);
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1500, outcome: "win" }],
    });
    expect(await store.getRating("bob", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1500, outcome: "loss" }],
    });
  });

  it("returns the original receipt for a duplicate id without a second delta", async () => {
    const store = createMemoryRatingStore();
    const first = await store.settle(result());
    const second = await store.settle(result());
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(second.playerAfter).toEqual(first.playerAfter);
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual(first.playerAfter);
    const alice = await store.getRating("alice", GAME, FORMAT);
    expect(alice.phase).toBe("placement");
    if (alice.phase === "placement") expect(alice.games).toHaveLength(1);
  });

  it("rejects a reused id with a different payload", async () => {
    const store = createMemoryRatingStore();
    await store.settle(result());
    await expect(store.settle(result({ outcome: "loss" }))).rejects.toThrow(
      /different payload/,
    );
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1500, outcome: "win" }],
    });
  });

  it("settles a published calibration-bot rating without storing the bot as a player", async () => {
    const store = createMemoryRatingStore();
    const receipt = await store.settlePublishedOpponent(
      result({ id: "bot-1", opponentId: "cal-1800", outcome: "loss" }),
      1800,
    );
    expect(receipt.applied).toBe(true);
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1800, outcome: "loss" }],
    });
    expect(receipt.opponentBefore).toEqual({ phase: "established", rating: 1800 });
    expect(receipt.opponentAfter).toEqual({ phase: "established", rating: 1800 });
    expect(await store.getRating("cal-1800", GAME, FORMAT)).toEqual(emptyRatedPlayer());
  });

  it("drops leftover calibration-bot player rows on load and inspect", async () => {
    const leftover = {
      ratings: [
        {
          playerId: "alice",
          game: GAME,
          format: FORMAT,
          player: { phase: "placement" as const, games: [{ opponentRating: 1800, outcome: "loss" as const }] },
        },
        {
          playerId: "cal-1800",
          game: GAME,
          format: FORMAT,
          player: { phase: "established" as const, rating: 1420 },
        },
      ],
      settled: [],
    };

    const loaded = loadLedger(leftover);
    expect(loaded.ratings.has(ratingKey("cal-1800", GAME, FORMAT))).toBe(false);
    expect(loaded.ratings.has(ratingKey("alice", GAME, FORMAT))).toBe(true);
    expect(snapshotLedger(loaded).ratings.some((row) => row.playerId === "cal-1800")).toBe(false);

    const seeded = emptyLedger();
    seeded.ratings.set(
      ratingKey("alice", GAME, FORMAT),
      { phase: "placement", games: [{ opponentRating: 1800, outcome: "loss" }] },
    );
    seeded.ratings.set(ratingKey("cal-1800", GAME, FORMAT), { phase: "established", rating: 1420 });
    const store = createMemoryRatingStore(seeded);
    expect(await store.getRating("cal-1800", GAME, FORMAT)).toEqual(emptyRatedPlayer());
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [{ opponentRating: 1800, outcome: "loss" }],
    });
    expect(seeded.ratings.has(ratingKey("cal-1800", GAME, FORMAT))).toBe(false);

    const receipt = await store.settlePublishedOpponent(
      result({ id: "bot-after-leftover", opponentId: "cal-1800", outcome: "win" }),
      1800,
    );
    expect(receipt.applied).toBe(true);
    expect(receipt.opponentBefore).toEqual({ phase: "established", rating: 1800 });
    expect(receipt.opponentAfter).toEqual({ phase: "established", rating: 1800 });
    expect(await store.getRating("alice", GAME, FORMAT)).toEqual({
      phase: "placement",
      games: [
        { opponentRating: 1800, outcome: "loss" },
        { opponentRating: 1800, outcome: "win" },
      ],
    });
    expect(await store.getRating("cal-1800", GAME, FORMAT)).toEqual(emptyRatedPlayer());
  });

  it("rejects guest keys as player ids or match ids", async () => {
    const store = createMemoryRatingStore();
    const guest = "a".repeat(64);
    await expect(store.settle(result({ playerId: guest }))).rejects.toThrow(/guest key/);
    await expect(store.settle(result({ id: guest }))).rejects.toThrow(/guest key/);
  });
});

describe("F08 duplicate races", () => {
  it("applies exactly one delta when the same id is submitted concurrently", async () => {
    const store = createMemoryRatingStore();
    const submissions = Array.from({ length: 24 }, () => store.settle(result({ id: "race-1" })));
    const receipts = await Promise.all(submissions);
    const applied = receipts.filter((receipt) => receipt.applied);
    expect(applied).toHaveLength(1);
    expect(receipts.every((receipt) => receipt.matchId === "race-1")).toBe(true);

    const alice = await store.getRating("alice", GAME, FORMAT);
    const bob = await store.getRating("bob", GAME, FORMAT);
    expect(alice).toEqual(applied[0]?.playerAfter);
    expect(bob).toEqual(applied[0]?.opponentAfter);
    if (alice.phase === "placement") expect(alice.games).toHaveLength(1);
    if (bob.phase === "placement") expect(bob.games).toHaveLength(1);
  });
});

describe("F08 ledger settlement math", () => {
  it("uses F07 settleMatch for established players", () => {
    const ledger = emptyLedger();
    ledger.ratings.set(`alice\0${GAME}\0${FORMAT}`, established(1500));
    ledger.ratings.set(`bob\0${GAME}\0${FORMAT}`, established(1500));
    const receipt = settleLedger(ledger, result());
    const expected = settleMatch(established(1500), established(1500), "win");
    expect(receipt.playerAfter).toEqual(expected.player);
    expect(receipt.opponentAfter).toEqual(expected.opponent);
    expect((receipt.playerAfter as EstablishedPlayer).rating).toBeCloseTo(
      eloUpdate(1500, 1500, "win"),
      12,
    );
  });

  it("applies two concurrent distinct matches without dropping a delta", async () => {
    const store = createMemoryRatingStore();
    await placeToEstablished(store, "alice");
    await placeToEstablished(store, "bob");
    await placeToEstablished(store, "cara");

    const before = await store.getRating("alice", GAME, FORMAT);
    expect(before.phase).toBe("established");

    const receipts = await Promise.all([
      store.settle(result({ id: "elo-ab", playerId: "alice", opponentId: "bob", outcome: "win" })),
      store.settle(result({ id: "elo-ac", playerId: "alice", opponentId: "cara", outcome: "win" })),
    ]);
    expect(receipts.every((receipt) => receipt.applied)).toBe(true);

    const after = await store.getRating("alice", GAME, FORMAT);
    expect(after.phase).toBe("established");
    if (before.phase === "established" && after.phase === "established") {
      expect(after.rating).toBeGreaterThan(before.rating + 10);
    }
  });
});

describe("F08 placement formula through the store", () => {
  const SCALE = 400;

  function publishedPlacement(
    games: Array<{ opponentRating: number; outcome: "win" | "draw" | "loss" }>,
  ): number {
    const n = games.length;
    let opponentSum = 0;
    let score = 0;
    for (const game of games) {
      opponentSum += game.opponentRating;
      score += game.outcome === "win" ? 1 : game.outcome === "draw" ? 0.5 : 0;
    }
    return opponentSum / n + SCALE * ((2 * score - n) / n);
  }

  async function establish(
    store: ReturnType<typeof createMemoryRatingStore>,
    playerId: string,
    dummyId: string,
  ): Promise<EstablishedPlayer> {
    for (let i = 0; i < 10; i++) {
      await store.settle(result({
        id: `seed-${playerId}-${i}`,
        playerId,
        opponentId: dummyId,
        outcome: "draw",
      }));
    }
    const player = await store.getRating(playerId, GAME, FORMAT);
    expect(player.phase).toBe("established");
    return player as EstablishedPlayer;
  }

  it("publishes the stored opponent mean after ten draws", async () => {
    const store = createMemoryRatingStore();
    const helper = await establish(store, "helper", "dummy");
    expect(helper.rating).toBe(1500);

    const recorded = [];
    for (let i = 0; i < 10; i++) {
      const receipt = await store.settle(result({
        id: `place-draw-${i}`,
        playerId: "placer",
        opponentId: "helper",
        outcome: "draw",
      }));
      recorded.push({ opponentRating: helper.rating, outcome: "draw" as const });
      if (i < 9) expect(receipt.playerAfter.phase).toBe("placement");
    }

    const placer = await store.getRating("placer", GAME, FORMAT);
    expect(placer.phase).toBe("established");
    if (placer.phase === "established") {
      expect(placer.rating).toBeCloseTo(publishedPlacement(recorded), 12);
      expect(placer.rating).toBeCloseTo(1500, 12);
    }
    expect(await store.getRating("helper", GAME, FORMAT)).toEqual(helper);
  });

  it("adds 400 after a 10-0 sweep against a stored established rating", async () => {
    const store = createMemoryRatingStore();
    await establish(store, "helper", "dummy-a");
    await establish(store, "mover", "dummy-b");
    await store.settle(result({
      id: "elo-helper-mover",
      playerId: "helper",
      opponentId: "mover",
      outcome: "win",
    }));
    const helper = await store.getRating("helper", GAME, FORMAT);
    expect(helper.phase).toBe("established");
    if (helper.phase !== "established") throw new Error("helper should be established");
    expect(helper.rating).toBeCloseTo(eloUpdate(1500, 1500, "win"), 12);

    const recorded = [];
    for (let i = 0; i < 10; i++) {
      await store.settle(result({
        id: `place-sweep-${i}`,
        playerId: "placer",
        opponentId: "helper",
        outcome: "win",
      }));
      recorded.push({ opponentRating: helper.rating, outcome: "win" as const });
    }

    const placer = await store.getRating("placer", GAME, FORMAT);
    expect(placer.phase).toBe("established");
    if (placer.phase === "established") {
      expect(placer.rating).toBeCloseTo(publishedPlacement(recorded), 12);
      expect(placer.rating).toBeCloseTo(helper.rating + 400, 12);
    }
    expect(await store.getRating("helper", GAME, FORMAT)).toEqual(helper);
  });
});
