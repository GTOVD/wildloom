// F08 — isolated ladders, unique match IDs, duplicate races, one delta.
// Run from apps/gameserver: node --import tsx --test test-rating.mts
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { PrismaClient } from "@wildloom/db";
import { eloUpdate, emptyRatedPlayer, type MatchResult } from "@wildloom/rating";
import { emptySave, load, writeAtomic } from "./src/save.js";
import {
  createFileRatingStore,
  createPrismaRatingStore,
  type RatingWriter,
} from "./src/ratingStore.js";

function applyEnvFile(file: string) {
  if (!existsSync(file)) return;
  let text = readFileSync(file, "utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = raw.indexOf("=");
    if (eq < 1) continue;
    const key = raw.slice(0, eq).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = raw.slice(eq + 1);
    if (
      (value.startsWith("\"") && value.endsWith("\"")) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

applyEnvFile(fileURLToPath(new URL("./.env", import.meta.url)));
if (!process.env.DATABASE_URL) {
  applyEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
}
if (process.env.DATABASE_URL && !/[?&]connect_timeout=/.test(process.env.DATABASE_URL)) {
  const url = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `${url}${url.includes("?") ? "&" : "?"}connect_timeout=30`;
}

const GAME = "expedition";
const FORMAT = "ladder";

function token(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString("hex")}`;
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

function fileFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-rating-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, store: createFileRatingStore(directory) };
}

async function raceDuplicates(store: { settle: (result: MatchResult) => Promise<{ applied: boolean; playerAfter: unknown; opponentAfter: unknown }> }, match: MatchResult) {
  const receipts = await Promise.all(Array.from({ length: 16 }, () => store.settle(match)));
  const applied = receipts.filter((receipt) => receipt.applied);
  assert.equal(applied.length, 1);
  return applied[0]!;
}

test("file store keeps (game, format) ratings isolated from guest saves", async (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-saves-"));
  t.after(() => rmSync(saves, { recursive: true, force: true }));
  const saveFile = join(saves, "guest.json");
  const save = emptySave();
  save.name = "Ada";
  save.team = [{ seed: 1, element: "TH", generation: 1 }];
  writeAtomic(saveFile, save);

  const { directory, store } = fileFixture(t);
  await store.settle(result({ format: "standard" }));

  assert.deepEqual(await store.getRating("alice", GAME, "standard"), {
    phase: "placement",
    games: [{ opponentRating: 1500, outcome: "win" }],
  });
  assert.deepEqual(await store.getRating("alice", GAME, "open"), emptyRatedPlayer());
  assert.deepEqual(await store.getRating("alice", "other-game", "standard"), emptyRatedPlayer());
  assert.deepEqual(load(saveFile).name, "Ada");
  assert.equal(readdirSync(saves).includes("ratings.json"), false);
  assert.equal(readdirSync(directory).includes("ratings.json"), true);
});

test("file store settles a duplicate id once, including concurrent races", async (t) => {
  const { directory, store } = fileFixture(t);
  const first = await store.settle(result());
  const second = await store.settle(result());
  assert.equal(first.applied, true);
  assert.equal(second.applied, false);
  assert.deepEqual(await store.getRating("alice", GAME, FORMAT), first.playerAfter);

  const raced = await raceDuplicates(store, result({ id: "race-file" }));
  const alice = await store.getRating("alice", GAME, FORMAT);
  assert.equal(alice.phase, "placement");
  if (alice.phase === "placement") assert.equal(alice.games.length, 2);

  const reloaded = createFileRatingStore(directory);
  const again = await reloaded.settle(result({ id: "race-file" }));
  assert.equal(again.applied, false);
  assert.deepEqual(await reloaded.getRating("alice", GAME, FORMAT), raced.playerAfter);
});

test("file store settles a calibration bot against its published rating without a bot row", async (t) => {
  const { directory, store } = fileFixture(t);
  const receipt = await store.settlePublishedOpponent(
    result({ id: "bot-place-1", opponentId: "cal-1200", outcome: "win" }),
    1200,
  );
  assert.equal(receipt.applied, true);
  assert.deepEqual(await store.getRating("alice", GAME, FORMAT), {
    phase: "placement",
    games: [{ opponentRating: 1200, outcome: "win" }],
  });
  assert.deepEqual(receipt.opponentBefore, { phase: "established", rating: 1200 });
  assert.deepEqual(receipt.opponentAfter, { phase: "established", rating: 1200 });
  assert.deepEqual(await store.getRating("cal-1200", GAME, FORMAT), emptyRatedPlayer());

  const snapshot = JSON.parse(readFileSync(join(directory, "ratings.json"), "utf8")) as {
    ratings: Array<{ playerId: string }>;
  };
  assert.equal(snapshot.ratings.some(row => row.playerId === "cal-1200"), false);
  assert.equal(snapshot.ratings.some(row => row.playerId === "alice"), true);

  const duplicate = await store.settlePublishedOpponent(
    result({ id: "bot-place-1", opponentId: "cal-1200", outcome: "win" }),
    1200,
  );
  assert.equal(duplicate.applied, false);
  await assert.rejects(
    () => store.settle(result({ id: "bot-as-player", opponentId: "cal-1350" })),
    /calibration bot/i,
  );
  assert.deepEqual(await store.getRating("cal-1350", GAME, FORMAT), emptyRatedPlayer());

  for (let i = 0; i < 10; i++) {
    await store.settle(result({
      id: `establish-alice-${i}`,
      playerId: "alice",
      opponentId: "pat",
      outcome: "draw",
    }));
  }
  const established = await store.getRating("alice", GAME, FORMAT);
  assert.equal(established.phase, "established");
  await store.settlePublishedOpponent(
    result({ id: "bot-established", playerId: "alice", opponentId: "cal-1650", outcome: "win" }),
    1650,
  );
  assert.deepEqual(await store.getRating("alice", GAME, FORMAT), established);
  assert.deepEqual(await store.getRating("cal-1650", GAME, FORMAT), emptyRatedPlayer());
});

test("file store drops leftover calibration-bot player rows on load and inspect", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-rating-leftover-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "ratings.json"), JSON.stringify({
    version: 1,
    ratings: [
      {
        playerId: "alice",
        game: GAME,
        format: FORMAT,
        player: { phase: "placement", games: [{ opponentRating: 1500, outcome: "win" }] },
      },
      {
        playerId: "cal-1500",
        game: GAME,
        format: FORMAT,
        player: { phase: "established", rating: 1111 },
      },
    ],
    settled: [],
  }));

  const store = createFileRatingStore(directory);
  assert.deepEqual(await store.getRating("cal-1500", GAME, FORMAT), emptyRatedPlayer());
  assert.deepEqual(await store.getRating("alice", GAME, FORMAT), {
    phase: "placement",
    games: [{ opponentRating: 1500, outcome: "win" }],
  });

  const loaded = JSON.parse(readFileSync(join(directory, "ratings.json"), "utf8")) as {
    ratings: Array<{ playerId: string }>;
  };
  assert.equal(loaded.ratings.some(row => row.playerId === "cal-1500"), false);
  assert.equal(loaded.ratings.some(row => row.playerId === "alice"), true);

  const receipt = await store.settlePublishedOpponent(
    result({ id: "bot-after-leftover", opponentId: "cal-1500", outcome: "loss" }),
    1500,
  );
  assert.equal(receipt.applied, true);
  assert.deepEqual(receipt.opponentBefore, { phase: "established", rating: 1500 });
  assert.deepEqual(await store.getRating("alice", GAME, FORMAT), {
    phase: "placement",
    games: [
      { opponentRating: 1500, outcome: "win" },
      { opponentRating: 1500, outcome: "loss" },
    ],
  });
  assert.deepEqual(await store.getRating("cal-1500", GAME, FORMAT), emptyRatedPlayer());
  const settled = JSON.parse(readFileSync(join(directory, "ratings.json"), "utf8")) as {
    ratings: Array<{ playerId: string }>;
  };
  assert.equal(settled.ratings.some(row => row.playerId === "cal-1500"), false);
});

test("file store persist failure keeps the previous snapshot", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-rating-fail-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const ok = createFileRatingStore(directory);
  await ok.settle(result({ id: "kept" }));

  let fail = true;
  const flakyWrite: RatingWriter = (file, data) => {
    if (fail) throw new Error("disk full");
    void file;
    void data;
  };
  const flaky = createFileRatingStore(directory, flakyWrite);
  await assert.rejects(() => flaky.settle(result({ id: "lost", opponentId: "cara" })), /disk full/);

  const restored = createFileRatingStore(directory);
  assert.equal((await restored.getSettlement("kept"))?.matchId, "kept");
  assert.equal(await restored.getSettlement("lost"), undefined);
  const retry = await restored.settle(result({ id: "lost", opponentId: "cara" }));
  assert.equal(retry.applied, true);
  const duplicate = await restored.settle(result({ id: "lost", opponentId: "cara" }));
  assert.equal(duplicate.applied, false);
});

test("prisma store settles once in one transaction and isolates ladders", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL is unset; file-store settlement still covers exactly-once deltas");
    return;
  }
  const prisma = new PrismaClient();
  const prefix = token("f08");
  t.after(async () => {
    await prisma.ratingMatchResult.deleteMany({ where: { id: { startsWith: prefix } } });
    await prisma.ladderRating.deleteMany({ where: { playerId: { startsWith: prefix } } });
    await prisma.ladderRating.deleteMany({
      where: { playerId: { in: ["cal-1200", "cal-1350", "cal-1500", "cal-1650", "cal-1800"] } },
    });
    await prisma.$disconnect();
  });

  const store = createPrismaRatingStore(prisma);
  const alice = `${prefix}-alice`;
  const bob = `${prefix}-bob`;
  const cara = `${prefix}-cara`;
  const match = result({
    id: `${prefix}-m1`,
    playerId: alice,
    opponentId: bob,
  });

  const first = await store.settle(match);
  const duplicate = await store.settle(match);
  assert.equal(first.applied, true);
  assert.equal(duplicate.applied, false);
  assert.deepEqual(await store.getRating(alice, GAME, FORMAT), first.playerAfter);
  assert.deepEqual(await store.getRating(alice, GAME, "open"), emptyRatedPlayer());

  const raced = await raceDuplicates(store, result({
    id: `${prefix}-race`,
    playerId: alice,
    opponentId: bob,
  }));
  const aliceAfterRace = await store.getRating(alice, GAME, FORMAT);
  assert.deepEqual(aliceAfterRace, raced.playerAfter);
  if (aliceAfterRace.phase === "placement") assert.equal(aliceAfterRace.games.length, 2);

  await assert.rejects(
    () => store.settle(result({ id: `${prefix}-m1`, playerId: alice, opponentId: bob, outcome: "loss" })),
    /different payload/,
  );

  // Distinct concurrent matches that share a player must both apply.
  for (const playerId of [alice, bob, cara]) {
    for (let i = 0; i < 10; i++) {
      await store.settle(result({
        id: `${prefix}-place-${playerId}-${i}`,
        playerId,
        opponentId: `${prefix}-pat`,
        outcome: "draw",
      }));
    }
  }
  const before = await store.getRating(alice, GAME, FORMAT);
  assert.equal(before.phase, "established");
  const both = await Promise.all([
    store.settle(result({ id: `${prefix}-elo-ab`, playerId: alice, opponentId: bob, outcome: "win" })),
    store.settle(result({ id: `${prefix}-elo-ac`, playerId: alice, opponentId: cara, outcome: "win" })),
  ]);
  assert.equal(both.every((receipt) => receipt.applied), true);
  const after = await store.getRating(alice, GAME, FORMAT);
  assert.equal(after.phase, "established");
  if (before.phase === "established" && after.phase === "established") {
    assert.ok(after.rating > before.rating + 10);
    assert.notEqual(after.rating, eloUpdate(before.rating, before.rating, "win"));
  }

  await prisma.ladderRating.deleteMany({
    where: { playerId: "cal-1500", game: GAME, format: FORMAT },
  });
  await prisma.ladderRating.create({
    data: {
      playerId: "cal-1500",
      game: GAME,
      format: FORMAT,
      phase: "established",
      rating: 1111,
      games: [],
    },
  });
  const establishedAlice = await store.getRating(alice, GAME, FORMAT);
  assert.deepEqual(await store.getRating("cal-1500", GAME, FORMAT), emptyRatedPlayer());
  const leftoverBot = await prisma.ladderRating.findUnique({
    where: { playerId_game_format: { playerId: "cal-1500", game: GAME, format: FORMAT } },
  });
  assert.equal(leftoverBot, null);

  const botId = "cal-1800";
  const botReceipt = await store.settlePublishedOpponent(result({
    id: `${prefix}-bot`,
    playerId: alice,
    opponentId: botId,
    outcome: "loss",
  }), 1800);
  assert.equal(botReceipt.applied, true);
  assert.deepEqual(botReceipt.opponentBefore, { phase: "established", rating: 1800 });
  assert.deepEqual(await store.getRating(alice, GAME, FORMAT), establishedAlice);
  assert.deepEqual(await store.getRating(botId, GAME, FORMAT), emptyRatedPlayer());
  const prismaBot = await prisma.ladderRating.findUnique({
    where: { playerId_game_format: { playerId: botId, game: GAME, format: FORMAT } },
  });
  assert.equal(prismaBot, null);
});
