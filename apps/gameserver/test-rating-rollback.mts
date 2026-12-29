// F10 — rehearse snapshot and restore of the rating store.
// Ranked stays off. Run from apps/gameserver:
//   node --import tsx --test test-rating-rollback.mts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { PrismaClient } from "@wildloom/db";
import type { ExpeditionEvent, Intent } from "@wildloom/protocol";
import { emptyRatedPlayer, type MatchResult, type RatingStore } from "@wildloom/rating";
import { guestDigest } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { emptySave, load, writeAtomic } from "./src/save.js";
import { configuredRatingDirectory, ratingPlayerId } from "./src/ratingHttp.js";
import {
  createFileRatingStore,
  createPrismaRatingStore,
  restoreFileRatingStore,
  restorePrismaRatingStore,
  snapshotFileRatingStore,
  snapshotPrismaRatingStore,
} from "./src/ratingStore.js";
import { RANKED_GATE_ITEMS, rankedHealth, rankedLive } from "./src/rankedGate.js";

try {
  process.loadEnvFile(fileURLToPath(new URL("./.env", import.meta.url)));
} catch {
  /* optional gameserver env */
}
try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch {
  try {
    process.loadEnvFile();
  } catch {
    /* tests may inherit DATABASE_URL from the environment */
  }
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

function tempDir(t: TestContext, prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("ranked stays off during rating rollback rehearsal", () => {
  assert.equal(rankedLive("1"), false);
  const health = rankedHealth("1");
  assert.equal(health.ranked, false);
  assert.equal(health.rankedGate, "fail");
  assert.equal(RANKED_GATE_ITEMS.find((item) => item.id === "rollback")?.result, "fail");
});

test("file store snapshot restore returns ratings and settled ids", async (t) => {
  const saves = tempDir(t, "wildloom-saves-");
  const saveFile = join(saves, "guest.json");
  const save = emptySave();
  save.name = "Ada";
  save.team = [{ seed: 1, element: "TH", generation: 1 }];
  writeAtomic(saveFile, save);

  const live = tempDir(t, "wildloom-rating-live-");
  const backup = tempDir(t, "wildloom-rating-backup-");
  const store = createFileRatingStore(live);
  const first = await store.settle(result({ format: "standard" }));
  await store.settle(result({ id: "match-2", format: "open", opponentId: "cara", outcome: "draw" }));
  const aliceStandard = await store.getRating("alice", GAME, "standard");
  const aliceOpen = await store.getRating("alice", GAME, "open");

  snapshotFileRatingStore(live, backup);
  assert.equal(readdirSync(backup).includes("ratings.json"), true);
  assert.equal(readdirSync(saves).includes("ratings.json"), false);

  await store.settle(result({ id: "match-after", opponentId: "drew", format: "standard" }));
  writeFileSync(join(live, "ratings.json"), "{not-a-rating-store", "utf8");
  assert.throws(() => createFileRatingStore(live), /Invalid rating store|Unexpected token|JSON/);

  restoreFileRatingStore(live, backup);
  const restored = createFileRatingStore(live);
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), aliceStandard);
  assert.deepEqual(await restored.getRating("alice", GAME, "open"), aliceOpen);
  assert.deepEqual(await restored.getRating("alice", GAME, "other"), emptyRatedPlayer());
  assert.equal((await restored.getSettlement("match-1"))?.matchId, "match-1");
  assert.equal((await restored.getSettlement("match-2"))?.matchId, "match-2");
  assert.equal(await restored.getSettlement("match-after"), undefined);

  const duplicate = await restored.settle(result({ format: "standard" }));
  assert.equal(duplicate.applied, false);
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), first.playerAfter);

  const replayed = await restored.settle(result({ id: "match-after", opponentId: "drew", format: "standard" }));
  assert.equal(replayed.applied, true);
  const again = await restored.settle(result({ id: "match-after", opponentId: "drew", format: "standard" }));
  assert.equal(again.applied, false);

  const idle = await restored.getRating("alice", GAME, "standard");
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), idle);
  assert.equal(load(saveFile).name, "Ada");
});

async function startMountedHost(
  t: TestContext,
  saves: string,
  ratings: string,
): Promise<{ port: number; stop: () => Promise<void> }> {
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: import.meta.dirname,
    env: {
      ...process.env,
      EXPEDITION_SAVES: saves,
      EXPEDITION_RATINGS: ratings,
      WORLD_SEED: "willow-reach",
      COLYSEUS_PORT: "0",
      IO_PORT: "0",
      HOST_CLASSIC: "0",
      EXPEDITION_RANKED: "1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  };
  t.after(stop);
  const port = await new Promise<number>((resolvePort, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Test host quit: ${code}`)));
    let lines = "";
    child.stdout!.on("data", (chunk) => {
      lines += chunk.toString();
      const found = lines.match(/gameserver listening on :(\d+)/);
      if (found) resolvePort(Number(found[1]));
    });
  });
  assert.ok(port > 0);
  return { port, stop };
}

async function jsonGet(port: number, path: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: response.status, body: await response.json() };
}

class NearbyClient extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { this.events.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(tag: T) {
    const event = this.events.findLast((entry) => entry.t === tag);
    assert.ok(event, `expected ${tag}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

function playNearbyAct(client: NearbyClient, move: "strike" | "guard" | "setup") {
  const duel = client.last("duel").duel;
  if (duel.result) return duel;
  if (duel.replacing) {
    const target = duel.mine.findIndex((unit, index) => !unit.active && unit.hp > 0);
    client.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    return client.last("duel").duel;
  }
  if (duel.waiting) return duel;
  client.request({ t: "act", id: duel.id, turn: duel.turn, move });
  return client.last("duel").duel;
}

async function finishNearbyUnrated(
  t: TestContext,
  saves: string,
  store: RatingStore,
) {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({
    directory: saves,
    seed: "willow-reach",
    battleSeed: () => 42,
    ratingStore: store,
  });
  t.after(() => world.stop());
  const connect = (key: string) => {
    const client = new NearbyClient();
    world.connect(client);
    client.request({ t: "enter", key: key.repeat(64) });
    return client;
  };
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  };
  const a = connect("a");
  const b = connect("b");
  for (const client of [a, b]) client.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  let finished = a.last("duel").duel;
  for (let n = 0; n < 80 && !finished.result; n++) {
    playNearbyAct(a, n % 2 ? "setup" : "strike");
    playNearbyAct(b, n % 2 ? "guard" : "strike");
    finished = a.last("duel").duel.result ? a.last("duel").duel : b.last("duel").duel;
  }
  assert.ok(finished.result, "nearby duel did not finish");
  const alice = ratingPlayerId(guestDigest("a".repeat(64)));
  const bob = ratingPlayerId(guestDigest("b".repeat(64)));
  assert.deepEqual(await world.inspectRating(alice), emptyRatedPlayer());
  assert.deepEqual(await world.inspectRating(bob), emptyRatedPlayer());
  assert.equal(await world.inspectSettlement(finished.id), undefined);
  world.stop();
  t.mock.timers.reset();
  return finished;
}

test("mounted file-store snapshot restore returns ratings and settled ids", { timeout: 45000 }, async (t) => {
  assert.equal(configuredRatingDirectory(undefined), "data/ratings");
  assert.equal(configuredRatingDirectory(""), "data/ratings");
  assert.equal(rankedLive("1"), false);

  const saves = tempDir(t, "wildloom-mounted-saves-");
  const ratings = tempDir(t, "wildloom-mounted-ratings-");
  const backup = tempDir(t, "wildloom-mounted-backup-");
  const mounted = configuredRatingDirectory(ratings);
  assert.equal(mounted, ratings);
  assert.notEqual(resolve(mounted), resolve(import.meta.dirname, "data/ratings"));
  assert.equal(readdirSync(saves).includes("ratings.json"), false);

  const seeded = createFileRatingStore(mounted);
  const first = await seeded.settle(result({ format: "standard" }));
  await seeded.settle(result({ id: "match-2", format: "open", opponentId: "cara", outcome: "draw" }));
  const aliceStandard = await seeded.getRating("alice", GAME, "standard");
  const aliceOpen = await seeded.getRating("alice", GAME, "open");
  assert.equal(existsSync(join(mounted, "ratings.json")), true);

  const live = await startMountedHost(t, saves, mounted);
  const health = await jsonGet(live.port, "/health") as {
    status: number;
    body: { ranked?: boolean; rankedRequested?: boolean; rankedGate?: string; ratingStore?: string };
  };
  assert.equal(health.status, 200);
  assert.equal(health.body.ranked, false);
  assert.equal(health.body.rankedRequested, true);
  assert.equal(health.body.rankedGate, "fail");
  assert.equal(health.body.ratingStore, "file");

  const mountedAlice = await jsonGet(live.port, "/ratings/alice?game=expedition&format=standard") as {
    status: number;
    body: { player: unknown };
  };
  assert.equal(mountedAlice.status, 200);
  assert.deepEqual(mountedAlice.body.player, aliceStandard);
  const mountedMatch = await jsonGet(live.port, "/ratings/matches/match-1") as {
    status: number;
    body: { matchId?: string };
  };
  assert.equal(mountedMatch.status, 200);
  assert.equal(mountedMatch.body.matchId, "match-1");
  await live.stop();

  snapshotFileRatingStore(mounted, backup);
  assert.equal(readdirSync(backup).includes("ratings.json"), true);
  assert.equal(readdirSync(saves).includes("ratings.json"), false);

  const mutated = createFileRatingStore(mounted);
  await mutated.settle(result({ id: "match-after", opponentId: "drew", format: "standard" }));
  writeFileSync(join(mounted, "ratings.json"), "{not-a-rating-store", "utf8");
  assert.throws(() => createFileRatingStore(mounted), /Invalid rating store|Unexpected token|JSON/);

  restoreFileRatingStore(mounted, backup);
  const restoredHost = await startMountedHost(t, saves, mounted);
  const restoredHealth = await jsonGet(restoredHost.port, "/health") as {
    status: number;
    body: { ranked?: boolean; rankedGate?: string; ratingStore?: string };
  };
  assert.equal(restoredHealth.body.ranked, false);
  assert.equal(restoredHealth.body.rankedGate, "fail");
  assert.equal(restoredHealth.body.ratingStore, "file");

  const restoredAlice = await jsonGet(restoredHost.port, "/ratings/alice?game=expedition&format=standard") as {
    status: number;
    body: { player: unknown };
  };
  const restoredOpen = await jsonGet(restoredHost.port, "/ratings/alice?game=expedition&format=open") as {
    status: number;
    body: { player: unknown };
  };
  assert.deepEqual(restoredAlice.body.player, aliceStandard);
  assert.deepEqual(restoredOpen.body.player, aliceOpen);
  const restoredMatch1 = await jsonGet(restoredHost.port, "/ratings/matches/match-1") as {
    status: number;
    body: { matchId?: string };
  };
  const restoredMatch2 = await jsonGet(restoredHost.port, "/ratings/matches/match-2") as {
    status: number;
    body: { matchId?: string };
  };
  const missingAfter = await jsonGet(restoredHost.port, "/ratings/matches/match-after");
  assert.equal(restoredMatch1.status, 200);
  assert.equal(restoredMatch1.body.matchId, "match-1");
  assert.equal(restoredMatch2.status, 200);
  assert.equal(restoredMatch2.body.matchId, "match-2");
  assert.equal(missingAfter.status, 404);
  await restoredHost.stop();

  const restored = createFileRatingStore(mounted);
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), aliceStandard);
  assert.equal((await restored.getSettlement("match-1"))?.matchId, "match-1");
  assert.equal((await restored.getSettlement("match-2"))?.matchId, "match-2");
  assert.equal(await restored.getSettlement("match-after"), undefined);
  await finishNearbyUnrated(t, saves, restored);
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), aliceStandard);
  assert.equal((await restored.getSettlement("match-1"))?.matchId, "match-1");
  assert.equal(first.applied, true);

  const duplicate = await restored.settle(result({ format: "standard" }));
  assert.equal(duplicate.applied, false);
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), first.playerAfter);
  const idle = await restored.getRating("alice", GAME, "standard");
  assert.deepEqual(await restored.getRating("alice", GAME, "standard"), idle);
  assert.equal(rankedLive("1"), false);
});

test("file store restore rejects a missing or corrupt backup", async (t) => {
  const live = tempDir(t, "wildloom-rating-live-");
  const backup = tempDir(t, "wildloom-rating-backup-");
  const store = createFileRatingStore(live);
  await store.settle(result());
  snapshotFileRatingStore(live, backup);

  assert.throws(() => restoreFileRatingStore(live, join(backup, "missing")), /missing|ENOENT|Invalid/);
  writeFileSync(join(backup, "ratings.json"), "{\"version\":1}", "utf8");
  assert.throws(() => restoreFileRatingStore(live, backup), /Invalid rating store/);
  const stillLive = createFileRatingStore(live);
  assert.equal((await stillLive.getSettlement("match-1"))?.matchId, "match-1");
});

test("prisma store snapshot restore returns isolated ladder rows", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL is unset; file-store restore still covers the guest-file path");
    return;
  }

  const prisma = new PrismaClient();
  const prefix = token("f10rb");
  const backupDir = tempDir(t, "wildloom-rating-prisma-");
  const backupFile = join(backupDir, "ladder-snapshot.json");
  const sentinelPlayer = token("sentinel");
  t.after(async () => {
    await prisma.ratingMatchResult.deleteMany({
      where: { OR: [{ id: { startsWith: prefix } }, { id: { startsWith: sentinelPlayer } }] },
    });
    await prisma.ladderRating.deleteMany({
      where: { OR: [{ playerId: { startsWith: prefix } }, { playerId: sentinelPlayer }] },
    });
    await prisma.$disconnect();
  });

  const store = createPrismaRatingStore(prisma);
  const alice = `${prefix}-alice`;
  const bob = `${prefix}-bob`;
  const cara = `${prefix}-cara`;
  const first = await store.settle(result({
    id: `${prefix}-m1`,
    playerId: alice,
    opponentId: bob,
  }));
  await store.settle(result({
    id: `${prefix}-m2`,
    playerId: alice,
    opponentId: cara,
    format: "open",
    outcome: "draw",
  }));
  await prisma.ladderRating.create({
    data: {
      playerId: sentinelPlayer,
      game: GAME,
      format: FORMAT,
      phase: "placement",
      rating: null,
      games: [],
    },
  });

  const aliceLadder = await store.getRating(alice, GAME, FORMAT);
  const aliceOpen = await store.getRating(alice, GAME, "open");
  await snapshotPrismaRatingStore(prisma, backupFile, { idPrefix: prefix });
  const dumped = JSON.parse(readFileSync(backupFile, "utf8")) as { ratings: Array<{ playerId: string }> };
  assert.equal(dumped.ratings.some((row) => row.playerId === sentinelPlayer), false);
  assert.equal(JSON.stringify(dumped).includes("postgresql://"), false);

  await store.settle(result({
    id: `${prefix}-after`,
    playerId: alice,
    opponentId: `${prefix}-drew`,
  }));
  await restorePrismaRatingStore(prisma, backupFile, { idPrefix: prefix });

  const restored = createPrismaRatingStore(prisma);
  assert.deepEqual(await restored.getRating(alice, GAME, FORMAT), aliceLadder);
  assert.deepEqual(await restored.getRating(alice, GAME, "open"), aliceOpen);
  assert.equal((await restored.getSettlement(`${prefix}-m1`))?.matchId, `${prefix}-m1`);
  assert.equal((await restored.getSettlement(`${prefix}-m2`))?.matchId, `${prefix}-m2`);
  assert.equal(await restored.getSettlement(`${prefix}-after`), undefined);

  const duplicate = await restored.settle(result({
    id: `${prefix}-m1`,
    playerId: alice,
    opponentId: bob,
  }));
  assert.equal(duplicate.applied, false);
  assert.deepEqual(await restored.getRating(alice, GAME, FORMAT), first.playerAfter);

  const replayed = await restored.settle(result({
    id: `${prefix}-after`,
    playerId: alice,
    opponentId: `${prefix}-drew`,
  }));
  assert.equal(replayed.applied, true);
  const again = await restored.settle(result({
    id: `${prefix}-after`,
    playerId: alice,
    opponentId: `${prefix}-drew`,
  }));
  assert.equal(again.applied, false);

  const idle = await restored.getRating(alice, GAME, FORMAT);
  assert.deepEqual(await restored.getRating(alice, GAME, FORMAT), idle);

  const sentinel = await prisma.ladderRating.findUnique({
    where: { playerId_game_format: { playerId: sentinelPlayer, game: GAME, format: FORMAT } },
  });
  assert.equal(sentinel?.playerId, sentinelPlayer);
});
