// F09 — queue by public rating proximity, widen with wait, isolate placers,
// honour helper opt-out, offer calibration bots, and preview wait + stakes.

import { describe, expect, it } from "vitest";

import {
  ELO_K,
  createMemoryRatingStore,
  eloUpdate,
  PROVISIONAL_RATING,
} from "@wildloom/rating";

import {
  BASE_WINDOW,
  CALIBRATION_BOT_AFTER_MS,
  DEFAULT_CALIBRATION_BOTS,
  MAX_WINDOW,
  RANKED_MATCHMAKING_LIVE,
  WIDEN_EVERY_MS,
  WIDEN_STEP,
  MatchmakingQueue,
  previewMatch,
  publicRatingOf,
  rankedMatchmakingEnabled,
  ratingWindow,
  ticketFromRatedPlayer,
  ticketFromStore,
  type QueueTicket,
} from "../src/index";

const GAME = "expedition";
const FORMAT = "ladder";

function established(
  playerId: string,
  publicRating: number,
  extras: Partial<QueueTicket> = {},
): QueueTicket {
  return {
    playerId,
    game: GAME,
    format: FORMAT,
    phase: "established",
    publicRating,
    helperOptOut: true,
    queuedAt: 0,
    ...extras,
  };
}

function placer(
  playerId: string,
  extras: Partial<QueueTicket> = {},
): QueueTicket {
  return {
    playerId,
    game: GAME,
    format: FORMAT,
    phase: "placement",
    publicRating: PROVISIONAL_RATING,
    placementGamesPlayed: 0,
    helperOptOut: true,
    queuedAt: 0,
    ...extras,
  };
}

describe("F09 live flag", () => {
  it("keeps ranked matchmaking off by default", () => {
    expect(RANKED_MATCHMAKING_LIVE).toBe(false);
    expect(rankedMatchmakingEnabled()).toBe(false);
    expect(rankedMatchmakingEnabled({ EXPEDITION_RANKED_LIVE: "1" })).toBe(
      false,
    );
  });
});

describe("F09 public rating", () => {
  it("uses published rating for established players and provisional 1500 for placers", () => {
    expect(publicRatingOf({ phase: "established", rating: 1725 })).toBe(1725);
    expect(publicRatingOf({ phase: "placement", games: [] })).toBe(
      PROVISIONAL_RATING,
    );
  });

  it("snapshots an F08 store rating into a queue ticket", async () => {
    const seeded = createMemoryRatingStore();
    for (let i = 0; i < 10; i += 1) {
      await seeded.settle({
        id: `place-${i}`,
        game: GAME,
        format: FORMAT,
        playerId: "vet",
        opponentId: `cal-${i}`,
        outcome: "win",
      });
    }
    const ticket = await ticketFromStore(seeded, {
      playerId: "vet",
      game: GAME,
      format: FORMAT,
      queuedAt: 50,
    });
    expect(ticket.phase).toBe("established");
    expect(ticket.publicRating).toBeGreaterThan(PROVISIONAL_RATING);
    expect(ticket.helperOptOut).toBe(true);

    const placerTicket = ticketFromRatedPlayer(
      {
        playerId: "new",
        game: GAME,
        format: FORMAT,
        queuedAt: 0,
      },
      { phase: "placement", games: [{ opponentRating: 1500, outcome: "win" }] },
    );
    expect(placerTicket.phase).toBe("placement");
    expect(placerTicket.publicRating).toBe(PROVISIONAL_RATING);
    expect(placerTicket.placementGamesPlayed).toBe(1);
  });
});

describe("F09 window widens with wait", () => {
  it("starts at the base window and grows by the step after each interval", () => {
    expect(ratingWindow(0)).toBe(BASE_WINDOW);
    expect(ratingWindow(WIDEN_EVERY_MS - 1)).toBe(BASE_WINDOW);
    expect(ratingWindow(WIDEN_EVERY_MS)).toBe(BASE_WINDOW + WIDEN_STEP);
    expect(ratingWindow(WIDEN_EVERY_MS * 3)).toBe(BASE_WINDOW + WIDEN_STEP * 3);
  });

  it("caps the window", () => {
    expect(ratingWindow(WIDEN_EVERY_MS * 10_000)).toBe(MAX_WINDOW);
  });
});

describe("F09 proximity matching", () => {
  it("pairs two established players inside the opening window", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500));
    queue.enqueue(established("b", 1540));

    const matches = queue.tick(0);
    expect(matches).toHaveLength(1);
    const ids = [matches[0]!.a.playerId, matches[0]!.b.playerId].sort();
    expect(ids).toEqual(["a", "b"]);
    expect(matches[0]!.ratingGap).toBe(40);
    expect(queue.size()).toBe(0);
  });

  it("does not pair ratings outside the current window", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500));
    queue.enqueue(established("b", 1600));

    expect(queue.tick(0)).toEqual([]);
    expect(queue.size()).toBe(2);
  });

  it("pairs the same distant ratings after both windows widen", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500, { queuedAt: 0 }));
    queue.enqueue(established("b", 1600, { queuedAt: 0 }));

    expect(queue.tick(0)).toEqual([]);
    const later = WIDEN_EVERY_MS * 2;
    expect(ratingWindow(later)).toBeGreaterThanOrEqual(100);
    const matches = queue.tick(later);
    expect(matches).toHaveLength(1);
    expect(matches[0]!.ratingGap).toBe(100);
  });

  it("requires both windows to cover the gap", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("long", 1500, { queuedAt: 0 }));
    queue.enqueue(
      established("fresh", 1580, { queuedAt: WIDEN_EVERY_MS * 2 }),
    );

    const now = WIDEN_EVERY_MS * 2;
    expect(ratingWindow(now)).toBeGreaterThanOrEqual(80);
    expect(ratingWindow(0)).toBeLessThan(80);
    expect(queue.tick(now)).toEqual([]);
  });

  it("prefers the closest public rating, then the longer wait", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("seeker", 1500, { queuedAt: 0 }));
    queue.enqueue(established("far", 1540, { queuedAt: 0 }));
    queue.enqueue(established("near", 1510, { queuedAt: 1 }));

    const matches = queue.tick(1);
    expect(matches).toHaveLength(1);
    const ids = [matches[0]!.a.playerId, matches[0]!.b.playerId].sort();
    expect(ids).toEqual(["near", "seeker"]);
  });

  it("never matches across game or format", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500));
    queue.enqueue(established("b", 1500, { format: "open" }));
    queue.enqueue(established("c", 1500, { game: "other" }));

    expect(queue.tick(0)).toEqual([]);
    expect(queue.size()).toBe(3);
  });

  it("ignores hidden skill fields and matches only on public rating", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    const sneaky = established("hidden", 1500) as QueueTicket & {
      hiddenMmr: number;
      winRate: number;
    };
    sneaky.hiddenMmr = 2100;
    sneaky.winRate = 0.9;
    queue.enqueue(established("plain", 1510));
    queue.enqueue(sneaky);

    const matches = queue.tick(0);
    expect(matches).toHaveLength(1);
    expect(matches[0]!.ratingGap).toBe(10);
  });
});

describe("F09 wait and stakes preview before play", () => {
  it("shows wait, window and unknown stakes while queued", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    const preview = queue.enqueue(established("a", 1500, { queuedAt: 0 }));
    expect(preview.waitMs).toBe(0);
    expect(preview.window).toBe(BASE_WINDOW);
    expect(preview.publicRating).toBe(1500);
    expect(preview.stakes).toBeNull();
    expect(preview.opponent).toBeNull();

    const later = queue.preview("a", WIDEN_EVERY_MS);
    expect(later.waitMs).toBe(WIDEN_EVERY_MS);
    expect(later.window).toBe(BASE_WINDOW + WIDEN_STEP);
  });

  it("shows equal-rating Elo win/loss stakes on the match preview", () => {
    const stakes = previewMatch(
      established("a", 1500),
      established("b", 1500),
      1200,
    );
    expect(stakes.waitMs).toBe(1200);
    expect(stakes.opponent.publicRating).toBe(1500);
    expect(stakes.opponent.kind).toBe("human");
    expect(stakes.stakes.rated).toBe(true);
    expect(stakes.stakes.win).toBeCloseTo(eloUpdate(1500, 1500, "win") - 1500, 12);
    expect(stakes.stakes.loss).toBeCloseTo(
      eloUpdate(1500, 1500, "loss") - 1500,
      12,
    );
    expect(stakes.stakes.win).toBeCloseTo(ELO_K / 2, 12);
    expect(stakes.stakes.loss).toBeCloseTo(-ELO_K / 2, 12);
    expect(stakes.stakes.draw).toBeCloseTo(0, 12);
  });

  it("shows asymmetric stakes when ratings differ", () => {
    const underdog = previewMatch(
      established("u", 1400),
      established("f", 1600),
      0,
    );
    expect(underdog.stakes.win).toBeGreaterThan(ELO_K / 2);
    expect(underdog.stakes.loss).toBeGreaterThan(-ELO_K / 2);
    expect(underdog.stakes.win).toBeCloseTo(
      eloUpdate(1400, 1600, "win") - 1400,
      12,
    );
  });

  it("shows placement progress instead of Elo deltas for a placer", () => {
    const preview = previewMatch(
      placer("p", { placementGamesPlayed: 3 }),
      placer("q"),
      500,
    );
    expect(preview.stakes.rated).toBe(false);
    expect(preview.stakes.win).toBeNull();
    expect(preview.stakes.loss).toBeNull();
    expect(preview.stakes.placementGame).toBe(4);
    expect(preview.stakes.placementGames).toBe(10);
  });

  it("shows zero established stakes against a placer", () => {
    const preview = previewMatch(established("vet", 1800), placer("p"), 0);
    expect(preview.stakes.rated).toBe(false);
    expect(preview.stakes.win).toBe(0);
    expect(preview.stakes.loss).toBe(0);
    expect(preview.stakes.draw).toBe(0);
  });

  it("attaches the before-play preview to both seats of a found match", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500, { queuedAt: 0 }));
    queue.enqueue(established("b", 1500, { queuedAt: 0 }));
    const [match] = queue.tick(2500);
    expect(match).toBeDefined();
    expect(match!.a.preview.waitMs).toBe(2500);
    expect(match!.b.preview.waitMs).toBe(2500);
    expect(match!.a.preview.stakes.win).toBeCloseTo(10, 12);
    expect(match!.b.preview.stakes.loss).toBeCloseTo(-10, 12);
    expect(match!.a.preview.opponent.playerId).toBe(match!.b.playerId);
  });
});

describe("F09 placer isolation", () => {
  it("does not pair a placer with a nearby established player", () => {
    const queue = new MatchmakingQueue({
      now: () => 0,
      placerIsolation: true,
    });
    queue.enqueue(placer("p"));
    queue.enqueue(established("vet", 1500, { helperOptOut: false }));

    expect(queue.tick(0)).toEqual([]);
    expect(queue.size()).toBe(2);
  });

  it("pairs two placers with each other", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(placer("p1"));
    queue.enqueue(placer("p2"));
    const matches = queue.tick(0);
    expect(matches).toHaveLength(1);
    expect(matches[0]!.a.preview.stakes.placementGame).toBe(1);
  });
});

describe("F09 helper opt-out", () => {
  it("still refuses placer-helper pairing when isolation is on, even if the helper opted in", () => {
    const queue = new MatchmakingQueue({
      now: () => 0,
      placerIsolation: true,
    });
    queue.enqueue(placer("p"));
    queue.enqueue(established("helper", 1500, { helperOptOut: false }));
    expect(queue.tick(0)).toEqual([]);
  });

  it("pairs a placer with an opted-in helper only when isolation is off", () => {
    const queue = new MatchmakingQueue({
      now: () => 0,
      placerIsolation: false,
    });
    queue.enqueue(placer("p"));
    queue.enqueue(established("helper", 1500, { helperOptOut: false }));
    const matches = queue.tick(0);
    expect(matches).toHaveLength(1);
    const helperSeat =
      matches[0]!.a.playerId === "helper" ? matches[0]!.a : matches[0]!.b;
    expect(helperSeat.preview.stakes.win).toBe(0);
  });

  it("does not pair a placer with an established player who opted out", () => {
    const queue = new MatchmakingQueue({
      now: () => 0,
      placerIsolation: false,
    });
    queue.enqueue(placer("p"));
    queue.enqueue(established("optout", 1500, { helperOptOut: true }));
    expect(queue.tick(0)).toEqual([]);
  });
});

describe("F09 calibration bots", () => {
  it("does not offer a bot before the calibration wait", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(placer("p", { queuedAt: 0 }));
    expect(queue.tick(CALIBRATION_BOT_AFTER_MS - 1)).toEqual([]);
    expect(queue.size()).toBe(1);
  });

  it("offers the closest calibration bot to a lonely placer after the wait", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(placer("p", { queuedAt: 0 }));
    const matches = queue.tick(CALIBRATION_BOT_AFTER_MS);
    expect(matches).toHaveLength(1);
    const botSeat =
      matches[0]!.a.kind === "calibration-bot" ? matches[0]!.a : matches[0]!.b;
    const humanSeat =
      matches[0]!.a.kind === "human" ? matches[0]!.a : matches[0]!.b;
    expect(humanSeat.playerId).toBe("p");
    expect(botSeat.kind).toBe("calibration-bot");
    expect(DEFAULT_CALIBRATION_BOTS.map((bot) => bot.publicRating)).toContain(
      botSeat.publicRating,
    );
    expect(humanSeat.preview.waitMs).toBe(CALIBRATION_BOT_AFTER_MS);
    expect(humanSeat.preview.opponent.kind).toBe("calibration-bot");
    expect(humanSeat.preview.stakes.placementGame).toBe(1);
    expect(queue.size()).toBe(0);
  });

  it("prefers a human match over a calibration bot", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(placer("p1", { queuedAt: 0 }));
    queue.enqueue(placer("p2", { queuedAt: 0 }));
    const matches = queue.tick(CALIBRATION_BOT_AFTER_MS);
    expect(matches).toHaveLength(1);
    expect(matches[0]!.a.kind).toBe("human");
    expect(matches[0]!.b.kind).toBe("human");
  });

  it("does not change established rating stakes against a calibration bot", () => {
    const preview = previewMatch(
      established("vet", 1500),
      {
        playerId: "bot-1500",
        game: GAME,
        format: FORMAT,
        phase: "bot",
        publicRating: 1500,
        helperOptOut: true,
        queuedAt: 0,
        kind: "calibration-bot",
      },
      20_000,
    );
    expect(preview.stakes.rated).toBe(false);
    expect(preview.stakes.win).toBe(0);
    expect(preview.stakes.loss).toBe(0);
  });
});

describe("F09 queue bookkeeping", () => {
  it("rejects a duplicate enqueue and drops a cancelled ticket", () => {
    const queue = new MatchmakingQueue({ now: () => 0 });
    queue.enqueue(established("a", 1500));
    expect(() => queue.enqueue(established("a", 1500))).toThrow(/already queued/);
    queue.dequeue("a");
    expect(queue.size()).toBe(0);
    expect(queue.tick(0)).toEqual([]);
  });
});
