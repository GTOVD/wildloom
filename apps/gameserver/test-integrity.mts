// Ranked-gate integrity — farm pairs, clean matches, replay mismatches,
// smurf-like streaks, and one-match rating jumps.
// Run from apps/gameserver: node --import tsx --test test-integrity.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { eloUpdate, isEstablished, type RatingStore } from "@wildloom/rating";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import { guestDigest } from "./src/account.js";
import {
  ACTIONS, aiChooseAction, applyReplacement, buildTeam, createBattle, needsReplacement,
} from "./src/arcadeBattle.js";
import { resolveV2Turn } from "./src/v2Battle.js";
import { createExpedition } from "./src/expedition.js";
import {
  FARM_PAIR_MATCHES, INTEGRITY_AUTO_BAN, RATING_JUMP_BOUND, SMURF_MIN_GAMES,
  WIN_TRADE_MATCHES, createIntegrityMonitor, integrityPlayerId, listHostIntegrityFlags,
  observeHostDuel,
} from "./src/integrity.js";
import {
  configuredModeration, createModerationStore,
} from "./src/moderation.js";
import { establishPreviewPlayer } from "./src/placementPreview.js";
import { RATING_FORMAT, RATING_GAME, ratingPlayerId } from "./src/ratingHttp.js";
import { createFileRatingStore } from "./src/ratingStore.js";
import { finishReplay, recordReplacement, recordTurn, startReplay, writeReplay, type Replay } from "./src/replay.js";
import { RANKED_GATE_ITEMS, rankedLive } from "./src/rankedGate.js";

function playRecorded(id: string, seed: number): Replay {
  const battle = createBattle(seed, "A", buildTeam(seed, "A", 5, ["A1", "A2", "A3"], 3),
    "B", buildTeam(seed + 1, "B", 5, ["B1", "B2", "B3"], 3));
  const draft = startReplay(id, battle, "duel");
  for (let n = 0; n < 4 && !battle.over; n++) {
    const a = ACTIONS[n % ACTIONS.length]!;
    const b = ACTIONS[(n + 1) % ACTIONS.length]!;
    // Production records hold the KO window open, so the recorded battle must
    // resolve with autoReplace off or the replay re-simulation diverges.
    resolveV2Turn(battle, a, b, { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
    recordTurn(draft, battle, [a, b], [false, false]);
  }
  while (!battle.over && battle.turn < 65) {
    const a = aiChooseAction(battle, "p1");
    const b = aiChooseAction(battle, "p2");
    // Production records hold the KO window open, so the recorded battle must
    // resolve with autoReplace off or the replay re-simulation diverges.
    resolveV2Turn(battle, a, b, { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
    recordTurn(draft, battle, [a, b], [false, false]);
    // Production holds the KO window open and records each send-in, so the
    // recorded battle has to do the same or the re-simulation diverges.
    for (const [seat, side] of [[0, battle.p1], [1, battle.p2]] as const) {
      if (!needsReplacement(side)) continue;
      applyReplacement(side);
      recordReplacement(draft, seat, side.activeIndex);
    }
  }
  assert.equal(battle.over, true);
  assert.ok(battle.result === "p1" || battle.result === "p2" || battle.result === "draw");
  return finishReplay(draft, "ko", battle.result);
}

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-integrity-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let now = 1_000_000;
  const monitor = createIntegrityMonitor({ directory, now: () => now });
  return {
    directory,
    monitor,
    tick(ms = 1_000) { now += ms; },
    at() { return now; },
  };
}

test("clean match records no flags and does not ban", (t) => {
  const { monitor } = fixture(t);
  const replay = playRecorded("clean-1", 19);
  const report = monitor.observe({
    matchId: "clean-1",
    p1Id: "alice",
    p2Id: "bob",
    result: replay.terminal.result as "p1" | "p2" | "draw",
    replay,
  });
  assert.equal(INTEGRITY_AUTO_BAN, false);
  assert.equal(report.banned, false);
  assert.equal(report.duplicate, false);
  assert.deepEqual(report.flags, []);
  assert.equal(report.flags.some((flag) => flag.kind === "smurf"), false);
  assert.equal(report.flags.some((flag) => flag.kind === "rating_anomaly"), false);
  assert.deepEqual(monitor.listOpenFlags(), []);
});

test("repeated farm pair raises a review flag and does not ban", (t) => {
  const { monitor, tick, at } = fixture(t);
  const reports = [];
  for (let i = 0; i < FARM_PAIR_MATCHES; i++) {
    tick();
    reports.push(monitor.observe({
      matchId: `farm-${i + 1}`,
      p1Id: "farmer",
      p2Id: "feeder",
      result: "p1",
      at: at(),
    }));
  }
  for (const report of reports.slice(0, FARM_PAIR_MATCHES - 1)) {
    assert.equal(report.banned, false);
    assert.equal(report.flags.some((flag) => flag.kind === "farm_pair"), false);
  }
  const last = reports.at(-1)!;
  assert.equal(last.banned, false);
  const farm = last.flags.find((flag) => flag.kind === "farm_pair");
  assert.ok(farm, "expected a farm_pair flag");
  assert.equal(farm.status, "open");
  assert.equal(farm.disposition, "review");
  assert.equal(farm.matchIds.length, FARM_PAIR_MATCHES);
  assert.equal(monitor.listOpenFlags().some((flag) => flag.kind === "farm_pair"), true);
  assert.equal(monitor.listOpenFlags().some((flag) => flag.kind === "win_trade"), false);
});

test("traded wins between the same pair raise a win-trade review flag", (t) => {
  const { monitor, tick, at } = fixture(t);
  let last = monitor.observe({ matchId: "trade-1", p1Id: "pat", p2Id: "quinn", result: "p1", at: at() });
  for (let i = 2; i <= WIN_TRADE_MATCHES; i++) {
    tick();
    last = monitor.observe({
      matchId: `trade-${i}`,
      p1Id: "pat",
      p2Id: "quinn",
      result: i % 2 === 0 ? "p2" : "p1",
      at: at(),
    });
  }
  const trade = last.flags.find((flag) => flag.kind === "win_trade");
  assert.ok(trade, "expected a win_trade flag");
  assert.equal(trade.disposition, "review");
  assert.equal(last.banned, false);
});

test("claimed result that disagrees with the replay is flagged", (t) => {
  const { monitor } = fixture(t);
  const replay = playRecorded("mismatch-1", 23);
  const claimed = replay.terminal.result === "p1" ? "p2" : "p1";
  const report = monitor.observe({
    matchId: "mismatch-1",
    p1Id: "alice",
    p2Id: "cara",
    result: claimed,
    replay,
  });
  const mismatch = report.flags.find((flag) => flag.kind === "result_mismatch");
  assert.ok(mismatch, "expected a result_mismatch flag");
  assert.equal(mismatch.disposition, "review");
  assert.equal(report.banned, false);
});

test("smurf-like streak raises a review flag and does not ban", (t) => {
  const { monitor, tick, at } = fixture(t);
  const reports = [];
  for (let i = 0; i < SMURF_MIN_GAMES; i++) {
    tick();
    reports.push(monitor.observe({
      matchId: `smurf-${i + 1}`,
      p1Id: "rookie",
      p2Id: `opp-${i + 1}`,
      result: "p1",
      at: at(),
    }));
  }
  for (const report of reports.slice(0, SMURF_MIN_GAMES - 1)) {
    assert.equal(report.banned, false);
    assert.equal(report.flags.some((flag) => flag.kind === "smurf"), false);
  }
  const last = reports.at(-1)!;
  assert.equal(last.banned, false);
  const smurf = last.flags.find((flag) => flag.kind === "smurf");
  assert.ok(smurf, "expected a smurf flag");
  assert.equal(smurf.status, "open");
  assert.equal(smurf.disposition, "review");
  assert.equal(smurf.matchIds.length, SMURF_MIN_GAMES);
  assert.equal(monitor.listOpenFlags().some((flag) => flag.kind === "smurf"), true);
  assert.equal(monitor.listOpenFlags().some((flag) => flag.kind === "farm_pair"), false);
});

test("honest Elo update within the documented bound is not a rating anomaly", (t) => {
  const { monitor } = fixture(t);
  const before = 1500;
  const after = eloUpdate(before, before, "win");
  assert.ok(Math.abs(after - before) <= RATING_JUMP_BOUND);
  const report = monitor.observe({
    matchId: "elo-clean-1",
    p1Id: "alice",
    p2Id: "bob",
    result: "p1",
    p1Rating: { before, after },
    p2Rating: { before, after: eloUpdate(before, before, "loss") },
  });
  assert.equal(report.banned, false);
  assert.equal(report.flags.some((flag) => flag.kind === "rating_anomaly"), false);
});

test("rating jump past the documented bound raises a review flag", (t) => {
  const { monitor } = fixture(t);
  const report = monitor.observe({
    matchId: "jump-1",
    p1Id: "alice",
    p2Id: "bob",
    result: "p1",
    p1Rating: { before: 1500, after: 1500 + RATING_JUMP_BOUND + 5 },
    p2Rating: { before: 1500, after: 1490 },
  });
  const jump = report.flags.find((flag) => flag.kind === "rating_anomaly");
  assert.ok(jump, "expected a rating_anomaly flag");
  assert.equal(jump.status, "open");
  assert.equal(jump.disposition, "review");
  assert.equal(report.banned, false);
  assert.equal(INTEGRITY_AUTO_BAN, false);
});

test("guest keys are rejected and never written to the flag store", (t) => {
  const { directory, monitor } = fixture(t);
  const guest = "ab".repeat(32);
  assert.throws(() => monitor.observe({
    matchId: "secret-1",
    p1Id: guest,
    p2Id: "bob",
    result: "p1",
  }), /guest key/);
  monitor.observe({ matchId: "ok-1", p1Id: "alice", p2Id: "bob", result: "draw" });
  const json = readFileSync(join(directory, "integrity.json"), "utf8");
  assert.equal(json.includes(guest), false);
  assert.equal(integrityPlayerId(guest).includes(guest), false);
});

test("host observer hashes guest digests and keeps ranked off", (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-integrity-host-"));
  t.after(() => rmSync(saves, { recursive: true, force: true }));
  const replays = join(saves, "replays");
  const replay = playRecorded("host-clean-1", 11);
  writeReplay(replays, replay);
  const digestA = "11".repeat(32);
  const digestB = "22".repeat(32);
  const report = observeHostDuel({
    matchId: "host-clean-1",
    replayDir: replays,
    p1Digest: digestA,
    p2Digest: digestB,
    result: replay.terminal.result as "p1" | "p2" | "draw",
  });
  assert.equal(report.banned, false);
  assert.deepEqual(report.flags, []);
  const stored = readFileSync(join(saves, "integrity", "integrity.json"), "utf8");
  assert.equal(stored.includes(digestA), false);
  assert.equal(stored.includes(digestB), false);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "integrity")?.result, "fail");
  assert.equal(rankedLive("1"), false);
});

test("farm flag appears on the moderation review queue and does not ban", (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-integrity-queue-"));
  t.after(() => rmSync(saves, { recursive: true, force: true }));
  const monitor = createIntegrityMonitor({ directory: join(saves, "integrity") });
  const mods = createModerationStore(saves, configuredModeration({}, { secret: "review-secret", allowlist: [] }));
  let lastFlags: ReturnType<typeof monitor.listOpenFlags> = [];
  for (let i = 0; i < FARM_PAIR_MATCHES; i++) {
    const report = monitor.observe({
      matchId: `queue-farm-${i + 1}`,
      p1Id: "farmer",
      p2Id: "feeder",
      result: "p1",
    });
    lastFlags = report.flags;
    mods.queueIntegrityFlags(report.flags);
  }
  const farm = lastFlags.find((flag) => flag.kind === "farm_pair");
  assert.ok(farm, "expected a farm_pair flag");
  const queued = mods.listOpenFlags().find((item) => item.kind === "farm_pair");
  assert.ok(queued, "expected the farm flag on the moderation review queue");
  assert.equal(queued.id, farm.id);
  assert.equal(queued.status, "open");
  assert.equal(queued.disposition, "review");
  assert.equal(queued.source, "integrity");
  const book = JSON.parse(readFileSync(join(saves, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reviews: { kind: string }[];
  };
  assert.deepEqual(book.muted, []);
  assert.deepEqual(book.banned, []);
  assert.equal(book.reviews.some((item) => item.kind === "farm_pair"), true);
  assert.equal(INTEGRITY_AUTO_BAN, false);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "integrity")?.result, "fail");
  assert.equal(rankedLive("1"), false);
});

test("closing a review flag keeps it closed after reload and does not ban", (t) => {
  const { directory, monitor } = fixture(t);
  for (let i = 0; i < FARM_PAIR_MATCHES; i++) {
    monitor.observe({
      matchId: `close-farm-${i + 1}`,
      p1Id: "farmer",
      p2Id: "feeder",
      result: "p1",
    });
  }
  const farm = monitor.listOpenFlags().find((flag) => flag.kind === "farm_pair");
  assert.ok(farm, "expected a farm_pair flag");
  assert.equal(monitor.closeFlag(farm.id), true);
  assert.equal(monitor.listOpenFlags().some((flag) => flag.id === farm.id), false);
  const closed = monitor.listFlags().find((flag) => flag.id === farm.id);
  assert.equal(closed?.status, "closed");
  assert.equal(closed?.disposition, "review");
  const reloaded = createIntegrityMonitor({ directory });
  assert.equal(reloaded.listOpenFlags().some((flag) => flag.id === farm.id), false);
  assert.equal(reloaded.listFlags().find((flag) => flag.id === farm.id)?.status, "closed");
  const mods = createModerationStore(directory, configuredModeration({}, { secret: "review-secret", allowlist: [] }));
  mods.queueIntegrityFlags(monitor.listFlags());
  assert.equal(mods.listOpenFlags().some((item) => item.id === farm.id), false);
  mods.queueIntegrityFlags([farm]);
  assert.equal(mods.dismissReview(farm.id), true);
  assert.equal(mods.listOpenFlags().some((item) => item.id === farm.id), false);
  const book = JSON.parse(readFileSync(join(directory, "moderation.json"), "utf8")) as {
    muted: string[]; banned: string[]; reviews: { id: string }[];
  };
  assert.deepEqual(book.muted, []);
  assert.deepEqual(book.banned, []);
  assert.equal(INTEGRITY_AUTO_BAN, false);
  assert.equal(rankedLive("1"), false);
});

function readOnlyRatings(store: RatingStore) {
  return {
    getRating: store.getRating.bind(store),
    getSettlement: store.getSettlement.bind(store),
  };
}

async function seedEstablishedPair(store: RatingStore, digestA: string, digestB: string, prefix: string) {
  await establishPreviewPlayer(store, ratingPlayerId(digestA), `${prefix}-dummy-a`, `${prefix}-a`);
  await establishPreviewPlayer(store, ratingPlayerId(digestB), `${prefix}-dummy-b`, `${prefix}-b`);
}

test("host observer reads stored ratings and does not settle the store", async (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-integrity-store-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-integrity-ratings-"));
  t.after(() => {
    rmSync(saves, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  const store = createFileRatingStore(ratings);
  const reader = readOnlyRatings(store);
  const replays = join(saves, "replays");
  const digestA = "11".repeat(32);
  const digestB = "22".repeat(32);

  const emptyReplay = playRecorded("host-empty-store-1", 13);
  writeReplay(replays, emptyReplay);
  const empty = await observeHostDuel({
    matchId: "host-empty-store-1",
    replayDir: replays,
    p1Digest: digestA,
    p2Digest: digestB,
    result: emptyReplay.terminal.result as "p1" | "p2" | "draw",
    ratingStore: reader,
  });
  assert.equal(empty.banned, false);
  assert.equal(empty.flags.some((flag) => flag.kind === "rating_anomaly"), false);
  assert.equal(existsSync(join(ratings, "ratings.json")), false);

  await seedEstablishedPair(store, digestA, digestB, "stored");
  const before = readFileSync(join(ratings, "ratings.json"), "utf8");
  const storedReplay = playRecorded("host-stored-1", 17);
  writeReplay(replays, storedReplay);
  const stored = await observeHostDuel({
    matchId: "host-stored-1",
    replayDir: replays,
    p1Digest: digestA,
    p2Digest: digestB,
    result: storedReplay.terminal.result as "p1" | "p2" | "draw",
    ratingStore: reader,
  });
  assert.equal(stored.banned, false);
  assert.equal(stored.flags.some((flag) => flag.kind === "rating_anomaly"), false);
  assert.equal(readFileSync(join(ratings, "ratings.json"), "utf8"), before);
  assert.equal(await store.getSettlement("host-stored-1"), undefined);
  const alice = await store.getRating(ratingPlayerId(digestA), RATING_GAME, RATING_FORMAT);
  const bob = await store.getRating(ratingPlayerId(digestB), RATING_GAME, RATING_FORMAT);
  assert.equal(isEstablished(alice), true);
  assert.equal(isEstablished(bob), true);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "integrity")?.result, "fail");
  assert.equal(rankedLive("1"), false);
});

test("stored rating jump past the bound is a review flag and does not ban", async (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-integrity-jump-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-integrity-jump-ratings-"));
  t.after(() => {
    rmSync(saves, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  const store = createFileRatingStore(ratings);
  const replays = join(saves, "replays");
  const digestA = "33".repeat(32);
  const digestB = "44".repeat(32);
  await seedEstablishedPair(store, digestA, digestB, "jump");

  const firstReplay = playRecorded("host-jump-1", 29);
  writeReplay(replays, firstReplay);
  const first = await observeHostDuel({
    matchId: "host-jump-1",
    replayDir: replays,
    p1Digest: digestA,
    p2Digest: digestB,
    result: firstReplay.terminal.result as "p1" | "p2" | "draw",
    ratingStore: readOnlyRatings(store),
  });
  assert.equal(first.banned, false);
  assert.equal(first.flags.some((flag) => flag.kind === "rating_anomaly"), false);

  const snapshot = JSON.parse(readFileSync(join(ratings, "ratings.json"), "utf8")) as {
    ratings: Array<{ playerId: string; player: { phase: string; rating?: number } }>;
  };
  const aliceId = ratingPlayerId(digestA);
  const row = snapshot.ratings.find((item) => item.playerId === aliceId);
  assert.ok(row, "expected a stored rating for the first seat");
  assert.equal(row.player.phase, "established");
  row.player.rating = 1500 + RATING_JUMP_BOUND + 5;
  writeFileSync(join(ratings, "ratings.json"), JSON.stringify(snapshot));
  const jumped = createFileRatingStore(ratings);

  const secondReplay = playRecorded("host-jump-2", 31);
  writeReplay(replays, secondReplay);
  const report = await observeHostDuel({
    matchId: "host-jump-2",
    replayDir: replays,
    p1Digest: digestA,
    p2Digest: digestB,
    result: secondReplay.terminal.result as "p1" | "p2" | "draw",
    ratingStore: readOnlyRatings(jumped),
  });
  const jump = report.flags.find((flag) => flag.kind === "rating_anomaly");
  assert.ok(jump, "expected a rating_anomaly flag from stored ratings");
  assert.equal(jump.status, "open");
  assert.equal(jump.disposition, "review");
  assert.equal(report.banned, false);
  assert.equal(INTEGRITY_AUTO_BAN, false);
  assert.equal(await jumped.getSettlement("host-jump-2"), undefined);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "integrity")?.result, "fail");
  assert.equal(rankedLive("1"), false);
});

class IntegrityClient extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { this.events.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

test("nearby duel stays unrated while the host observer can read stored ratings", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-integrity-live-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-integrity-live-ratings-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const store = createFileRatingStore(ratings);
  const digestA = guestDigest("a".repeat(64));
  const digestB = guestDigest("b".repeat(64));
  await seedEstablishedPair(store, digestA, digestB, "live");
  const before = readFileSync(join(ratings, "ratings.json"), "utf8");
  const world = createExpedition({
    directory,
    seed: "willow-reach",
    battleSeed: () => 42,
    ratingStore: store,
  });
  t.after(() => {
    world.stop();
    rmSync(directory, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  function connect(key: string) {
    const client = new IntegrityClient();
    world.connect(client);
    client.request({ t: "enter", key: key.repeat(64) });
    return client;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  const a = connect("a");
  const b = connect("b");
  for (const client of [a, b]) client.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  let left = a.last("duel").duel;
  for (let n = 0; n < 80 && !left.result; n++) {
    const right = b.last("duel").duel;
    if (left.replacing) {
      const target = left.mine.findIndex((unit, index) => !unit.active && unit.hp > 0);
      a.request({ t: "act", id: left.id, turn: left.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else if (!left.waiting) {
      a.request({ t: "act", id: left.id, turn: left.turn, move: n % 2 ? "setup" : "strike" });
    }
    if (right.replacing) {
      const target = right.mine.findIndex((unit, index) => !unit.active && unit.hp > 0);
      b.request({ t: "act", id: right.id, turn: right.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else if (!right.waiting) {
      b.request({ t: "act", id: right.id, turn: right.turn, move: n % 2 ? "guard" : "strike" });
    }
    left = a.last("duel").duel;
  }
  assert.ok(left.result);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(readFileSync(join(ratings, "ratings.json"), "utf8"), before);
  assert.equal(await store.getSettlement(left.id), undefined);
  assert.equal(listHostIntegrityFlags(join(directory, "replays")).some((flag) => flag.kind === "rating_anomaly"), false);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "integrity")?.result, "fail");
  assert.equal(rankedLive("1"), false);
});
