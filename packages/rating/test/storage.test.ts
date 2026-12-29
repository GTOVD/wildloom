// F08 — isolated ladders, unique match IDs, and exactly-once settlement.

import { describe, expect, it } from "vitest";

import {
  createMemoryRatingStore,
  eloUpdate,
  emptyLedger,
  emptyRatedPlayer,
  settleLedger,
  settleMatch,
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
