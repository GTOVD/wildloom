// F10 — placement preview against stored ratings. Ranked stays off.
// Friendly nearby duels stay unrated.
// Run from apps/gameserver: node --import tsx --test test-placement-preview.mts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  PLACEMENT_GAMES,
  eloUpdate,
  emptyRatedPlayer,
  isEstablished,
  type GameOutcome,
  type PlacementGame,
  type RatingStore,
} from "@wildloom/rating";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import {
  establishPreviewPlayer,
  friendlyNearbyDuelsRated,
  placementPreviewRequested,
  runPlacementPreview,
  tenPreviewGames,
} from "./src/placementPreview.js";
import { ratingPlayerId } from "./src/ratingHttp.js";
import { createFileRatingStore } from "./src/ratingStore.js";
import { RANKED_GATE_ITEMS, rankedHealth, rankedLive } from "./src/rankedGate.js";

const GAME = "expedition";
const FORMAT = "ladder";
const SCALE = 400;

function publishedPlacement(games: readonly PlacementGame[]): number {
  const n = games.length;
  let opponentSum = 0;
  let score = 0;
  for (const game of games) {
    opponentSum += game.opponentRating;
    score += game.outcome === "win" ? 1 : game.outcome === "draw" ? 0.5 : 0;
  }
  return opponentSum / n + SCALE * ((2 * score - n) / n);
}

function fileFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-placement-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, store: createFileRatingStore(directory) };
}

class Client extends EventEmitter {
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

function expeditionFixture(t: TestContext, ratingStore?: RatingStore) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-unrated-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, ratingStore });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  function connect(key: string) {
    const client = new Client();
    world.connect(client);
    client.request({ t: "enter", key: key.repeat(64) });
    return client;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  return { directory, world, connect, tick };
}

test("placement preview flag parses on values only and does not open ranked", () => {
  assert.equal(placementPreviewRequested(undefined), false);
  assert.equal(placementPreviewRequested(""), false);
  assert.equal(placementPreviewRequested("0"), false);
  assert.equal(placementPreviewRequested("off"), false);
  assert.equal(placementPreviewRequested("1"), true);
  assert.equal(placementPreviewRequested("true"), true);
  assert.equal(placementPreviewRequested("ON"), true);
  assert.equal(rankedLive("1"), false);
  assert.equal(rankedHealth("1").ranked, false);
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "placements")?.result, "fail");
  assert.equal(friendlyNearbyDuelsRated("1"), false);
  assert.equal(friendlyNearbyDuelsRated(undefined), false);
});

test("preview refuses to settle when the flag is off", async (t) => {
  const { store } = fileFixture(t);
  await assert.rejects(
    () => runPlacementPreview(store, {
      playerId: "placer",
      preview: false,
      games: tenPreviewGames("off", "helper", Array<GameOutcome>(10).fill("draw")),
    }),
    /Placement preview is off/,
  );
  assert.deepEqual(await store.getRating("placer", GAME, FORMAT), emptyRatedPlayer());
});

test("ten draws through the store publish the stored opponent mean", async (t) => {
  const { directory, store } = fileFixture(t);
  const helper = await establishPreviewPlayer(store, "helper", "dummy", "draws");
  assert.equal(helper.rating, 1500);

  const report = await runPlacementPreview(store, {
    playerId: "placer",
    preview: true,
    games: tenPreviewGames("draws", "helper", Array<GameOutcome>(10).fill("draw")),
  });

  assert.equal(report.gamesSettled, 10);
  assert.equal(report.recorded.length, PLACEMENT_GAMES);
  assert.ok(report.recorded.every((game) => game.opponentRating === 1500));
  assert.equal(report.playerAfter.phase, "established");
  if (report.playerAfter.phase === "established") {
    assert.equal(report.playerAfter.rating, publishedPlacement(report.recorded));
    assert.equal(report.playerAfter.rating, 1500);
  }
  const helperAfter = await store.getRating("helper", GAME, FORMAT);
  assert.deepEqual(helperAfter, helper);

  const reloaded = createFileRatingStore(directory);
  assert.deepEqual(await reloaded.getRating("placer", GAME, FORMAT), report.playerAfter);
});

test("a 10-0 sweep through the store adds 400 to the stored opponent rating", async (t) => {
  const { store } = fileFixture(t);
  await establishPreviewPlayer(store, "helper", "dummy", "sweep");
  await establishPreviewPlayer(store, "mover", "dummy-b", "sweep-b");
  await store.settle({
    id: "sweep-elo",
    game: GAME,
    format: FORMAT,
    playerId: "helper",
    opponentId: "mover",
    outcome: "win",
  });
  const stored = await store.getRating("helper", GAME, FORMAT);
  assert.equal(stored.phase, "established");
  if (stored.phase !== "established") throw new Error("helper should be established");
  assert.equal(stored.rating, eloUpdate(1500, 1500, "win"));

  const report = await runPlacementPreview(store, {
    playerId: "placer",
    preview: true,
    games: tenPreviewGames("sweep", "helper", Array<GameOutcome>(10).fill("win")),
  });

  assert.ok(report.recorded.every((game) => game.opponentRating === stored.rating));
  assert.equal(report.playerAfter.phase, "established");
  if (report.playerAfter.phase === "established") {
    assert.equal(report.playerAfter.rating, publishedPlacement(report.recorded));
    assert.equal(report.playerAfter.rating, stored.rating + 400);
  }
  assert.deepEqual(await store.getRating("helper", GAME, FORMAT), stored);
});

test("mixed stored opponent ratings use the recorded mean", async (t) => {
  const { store } = fileFixture(t);
  await establishPreviewPlayer(store, "low", "dummy-low", "mix-low");
  await establishPreviewPlayer(store, "high", "dummy-high", "mix-high");
  await establishPreviewPlayer(store, "anchor", "dummy-anchor", "mix-anchor");
  await store.settle({
    id: "mix-low-elo",
    game: GAME,
    format: FORMAT,
    playerId: "low",
    opponentId: "anchor",
    outcome: "loss",
  });
  await store.settle({
    id: "mix-high-elo",
    game: GAME,
    format: FORMAT,
    playerId: "high",
    opponentId: "anchor",
    outcome: "win",
  });
  const low = await store.getRating("low", GAME, FORMAT);
  const high = await store.getRating("high", GAME, FORMAT);
  assert.equal(low.phase, "established");
  assert.equal(high.phase, "established");
  if (low.phase !== "established" || high.phase !== "established") {
    throw new Error("mixed opponents should be established");
  }

  const games = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `mix-low-${i}`, opponentId: "low", outcome: "win" as const })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `mix-high-${i}`, opponentId: "high", outcome: "loss" as const })),
  ];
  const report = await runPlacementPreview(store, {
    playerId: "placer",
    preview: true,
    games,
  });

  assert.deepEqual(
    report.recorded.map((game) => game.opponentRating),
    [...Array(5).fill(low.rating), ...Array(5).fill(high.rating)],
  );
  assert.equal(report.playerAfter.phase, "established");
  if (report.playerAfter.phase === "established") {
    assert.ok(Math.abs(report.playerAfter.rating - publishedPlacement(report.recorded)) < 1e-9);
    assert.ok(Math.abs(report.playerAfter.rating - (low.rating + high.rating) / 2) < 1e-9);
  }
  assert.deepEqual(await store.getRating("low", GAME, FORMAT), low);
  assert.deepEqual(await store.getRating("high", GAME, FORMAT), high);
});

test("five wins and five draws through the store follow wins minus losses", async (t) => {
  const { store } = fileFixture(t);
  await establishPreviewPlayer(store, "helper", "dummy", "wd");
  const outcomes: GameOutcome[] = [
    "win", "win", "win", "win", "win", "draw", "draw", "draw", "draw", "draw",
  ];
  const report = await runPlacementPreview(store, {
    playerId: "placer",
    preview: true,
    games: tenPreviewGames("wd", "helper", outcomes),
  });
  assert.equal(report.playerAfter.phase, "established");
  if (report.playerAfter.phase === "established") {
    assert.equal(report.playerAfter.rating, publishedPlacement(report.recorded));
    assert.equal(report.playerAfter.rating, 1700);
  }
});

test("nine stored games leave the player in placement", async (t) => {
  const { store } = fileFixture(t);
  await establishPreviewPlayer(store, "helper", "dummy", "nine");
  for (let i = 0; i < 9; i++) {
    await store.settle({
      id: `nine-${i}`,
      game: GAME,
      format: FORMAT,
      playerId: "placer",
      opponentId: "helper",
      outcome: "win",
    });
  }
  const placing = await store.getRating("placer", GAME, FORMAT);
  assert.equal(placing.phase, "placement");
  if (placing.phase === "placement") assert.equal(placing.games.length, 9);

  const report = await runPlacementPreview(store, {
    playerId: "placer",
    preview: true,
    games: [{ id: "nine-9", opponentId: "helper", outcome: "loss" }],
  });
  assert.equal(report.playerAfter.phase, "established");
  if (report.playerAfter.phase === "established") {
    assert.equal(report.playerAfter.rating, publishedPlacement(report.recorded));
  }
});

test("duplicate preview match ids settle once", async (t) => {
  const { store } = fileFixture(t);
  await establishPreviewPlayer(store, "helper", "dummy", "dup");
  const games = tenPreviewGames("dup", "helper", Array<GameOutcome>(10).fill("win"));
  const first = await runPlacementPreview(store, { playerId: "placer", preview: true, games });
  const again = await store.settle({
    id: games[0]!.id,
    game: GAME,
    format: FORMAT,
    playerId: "placer",
    opponentId: "helper",
    outcome: "win",
  });
  assert.equal(again.applied, false);
  assert.deepEqual(await store.getRating("placer", GAME, FORMAT), first.playerAfter);
});

test("friendly nearby duels stay unrated while ranked is off", async (t) => {
  const previousPreview = process.env.EXPEDITION_PLACEMENT_PREVIEW;
  const previousRanked = process.env.EXPEDITION_RANKED;
  process.env.EXPEDITION_PLACEMENT_PREVIEW = "1";
  process.env.EXPEDITION_RANKED = "1";
  t.after(() => {
    if (previousPreview === undefined) delete process.env.EXPEDITION_PLACEMENT_PREVIEW;
    else process.env.EXPEDITION_PLACEMENT_PREVIEW = previousPreview;
    if (previousRanked === undefined) delete process.env.EXPEDITION_RANKED;
    else process.env.EXPEDITION_RANKED = previousRanked;
  });

  assert.equal(placementPreviewRequested(), true);
  assert.equal(rankedLive(), false);
  assert.equal(friendlyNearbyDuelsRated(), false);

  const ratings = mkdtempSync(join(tmpdir(), "wildloom-unrated-ratings-"));
  t.after(() => rmSync(ratings, { recursive: true, force: true }));
  const store = createFileRatingStore(ratings);
  const { directory, world, connect, tick } = expeditionFixture(t, store);
  const a = connect("a"), b = connect("b");
  for (const client of [a, b]) client.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  let left = a.last("duel").duel;
  let right = b.last("duel").duel;
  for (let n = 0; n < 50 && !left.result; n++) {
    if (left.replacing) {
      const target = left.mine.findIndex((unit, index) => !unit.active && unit.hp > 0);
      a.request({ t: "act", id: left.id, turn: left.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      a.request({ t: "act", id: left.id, turn: left.turn, move: "strike" });
    }
    if (right.replacing) {
      const target = right.mine.findIndex((unit, index) => !unit.active && unit.hp > 0);
      b.request({ t: "act", id: right.id, turn: right.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      b.request({ t: "act", id: right.id, turn: right.turn, move: "strike" });
    }
    left = a.last("duel").duel;
    right = b.last("duel").duel;
  }
  assert.ok(left.result);
  assert.equal(existsSync(join(directory, "ratings.json")), false);
  assert.equal(readdirSync(directory).includes("ratings.json"), false);
  const digest = createHash("sha256").update("a".repeat(64)).digest("hex");
  assert.equal(existsSync(join(directory, `${digest}.json`)), true);
  const playerId = ratingPlayerId(digest);
  assert.deepEqual(await world.inspectRating(playerId), emptyRatedPlayer());
  assert.equal(await store.getSettlement(left.id), undefined);
  assert.deepEqual(await store.getRating(playerId, GAME, FORMAT), emptyRatedPlayer());
});

test("placement preview harness publishes a stored rating and leaves ranked off", { timeout: 20000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-preview-harness-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const child = spawn(process.execPath, [
    "--import", "tsx", "placement-preview.mts",
    "--dir", directory,
    "--player", "harness-placer",
    "--opponent", "harness-helper",
  ], {
    cwd: import.meta.dirname,
    env: {
      ...process.env,
      EXPEDITION_PLACEMENT_PREVIEW: "1",
      EXPEDITION_RANKED: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  assert.equal(code, 0, stderr || stdout);
  const report = JSON.parse(stdout) as {
    ranked: boolean;
    rankedGate: string;
    helperRating: number;
    playerRating: number;
    gamesSettled: number;
  };
  assert.equal(report.ranked, false);
  assert.equal(report.rankedGate, "fail");
  assert.equal(report.helperRating, 1500);
  assert.equal(report.playerRating, 1500);
  assert.equal(report.gamesSettled, 10);
  const store = createFileRatingStore(directory);
  const placer = await store.getRating("harness-placer", GAME, FORMAT);
  assert.equal(isEstablished(placer), true);
});
