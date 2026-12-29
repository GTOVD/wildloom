// F08 — host mounts a file rating store behind the ranked gate.
// Friendly nearby duels stay unrated unless ranked is actually live.
// Run from apps/gameserver: node --import tsx --test test-rating-host.mts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import express from "express";
import { type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { emptyRatedPlayer } from "@wildloom/rating";
import { guestDigest } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { createFileRatingStore } from "./src/ratingStore.js";
import {
  RATING_FORMAT, RATING_GAME, mountRatingInspectRoutes, ratingPlayerId,
} from "./src/ratingHttp.js";
import { rankedLive } from "./src/rankedGate.js";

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

function nextLivingIndex(mine: { active: boolean; hp: number }[]) {
  const active = mine.findIndex(unit => unit.active);
  for (let i = 1; i < mine.length; i++) {
    const idx = (active + i) % mine.length;
    if (mine[idx]!.hp > 0) return idx;
  }
  return -1;
}

function playAct(client: Client, move: "strike" | "guard" | "setup" | "switch") {
  const duel = client.last("duel").duel;
  if (duel.result) return duel;
  if (duel.replacing) {
    const target = nextLivingIndex(duel.mine);
    client.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    return client.last("duel").duel;
  }
  if (duel.waiting) return duel;
  client.request({ t: "act", id: duel.id, turn: duel.turn, move });
  return client.last("duel").duel;
}

function lockShortLineup(a: Client, b: Client) {
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
}

function fixture(t: TestContext, extra: { rankedLive?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-rating-host-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-rating-store-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const store = createFileRatingStore(ratings);
  const world = createExpedition({
    directory,
    seed: "willow-reach",
    battleSeed: () => 42,
    ratingStore: store,
    ...(extra.rankedLive === undefined ? {} : { rankedLive: extra.rankedLive }),
  });
  t.after(() => {
    world.stop();
    rmSync(directory, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  function connect(key: string) {
    const c = new Client();
    world.connect(c);
    c.request({ t: "enter", key: key.repeat(64) });
    return c;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  return { directory, ratings, store, world, connect, tick };
}

async function finishFriendly(a: Client, b: Client) {
  for (let n = 0; n < 80; n++) {
    const left = a.last("duel").duel;
    const right = b.last("duel").duel;
    if (left.result || right.result) return left.result ? left : right;
    playAct(a, n % 2 ? "setup" : "strike");
    playAct(b, n % 2 ? "guard" : "strike");
  }
  assert.fail("friendly duel did not finish");
}

test("ranked stays off on this tree even when the host flag is on", () => {
  assert.equal(rankedLive("1"), false);
});

test("friendly nearby duel stays unrated while ranked is off", async (t) => {
  const previous = process.env.EXPEDITION_RANKED;
  process.env.EXPEDITION_RANKED = "1";
  t.after(() => {
    if (previous === undefined) delete process.env.EXPEDITION_RANKED;
    else process.env.EXPEDITION_RANKED = previous;
  });
  assert.equal(rankedLive(), false);

  const { ratings, world, connect, tick } = fixture(t);
  const a = connect("a");
  const b = connect("b");
  for (const c of [a, b]) c.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const finished = await finishFriendly(a, b);
  assert.ok(finished.result);

  const alice = ratingPlayerId(guestDigest("a".repeat(64)));
  const bob = ratingPlayerId(guestDigest("b".repeat(64)));
  assert.deepEqual(await world.inspectRating(alice), emptyRatedPlayer());
  assert.deepEqual(await world.inspectRating(bob), emptyRatedPlayer());
  assert.equal(await world.inspectSettlement(finished.id), undefined);
  assert.equal(existsSync(join(ratings, "ratings.json")), false);
  assert.equal(readdirSync(ratings).includes("ratings.json"), false);
});

test("ordinary duels settle only when ranked is actually live", async (t) => {
  const { world, connect, tick } = fixture(t, { rankedLive: true });
  const a = connect("c");
  const b = connect("d");
  for (const c of [a, b]) c.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const finished = await finishFriendly(a, b);
  assert.ok(finished.result === "Victory" || finished.result === "Defeat" || finished.result === "Draw"
    || /Victory|Defeat|Draw/.test(finished.result ?? ""));

  const cara = ratingPlayerId(guestDigest("c".repeat(64)));
  const drew = ratingPlayerId(guestDigest("d".repeat(64)));
  const caraRating = await world.inspectRating(cara);
  const drewRating = await world.inspectRating(drew);
  assert.equal(caraRating.phase, "placement");
  assert.equal(drewRating.phase, "placement");
  if (caraRating.phase === "placement") assert.equal(caraRating.games.length, 1);
  if (drewRating.phase === "placement") assert.equal(drewRating.games.length, 1);
  const receipt = await world.inspectSettlement(finished.id);
  assert.equal(receipt?.matchId, finished.id);
  assert.equal(receipt?.game, RATING_GAME);
  assert.equal(receipt?.format, RATING_FORMAT);
  assert.equal(JSON.stringify(receipt).includes("c".repeat(64)), false);
  assert.equal(JSON.stringify(receipt).includes(guestDigest("c".repeat(64))), false);
});

test("read-only rating inspect rejects guest keys and does not settle", async (t) => {
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-rating-http-"));
  t.after(() => rmSync(ratings, { recursive: true, force: true }));
  const store = createFileRatingStore(ratings);
  const app = express();
  mountRatingInspectRoutes(app, store);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const empty = await fetch(`http://127.0.0.1:${address.port}/ratings/alice`);
  assert.equal(empty.status, 200);
  const body = await empty.json() as { playerId: string; game: string; format: string; player: unknown };
  assert.equal(body.playerId, "alice");
  assert.equal(body.game, RATING_GAME);
  assert.equal(body.format, RATING_FORMAT);
  assert.deepEqual(body.player, emptyRatedPlayer());

  const guest = await fetch(`http://127.0.0.1:${address.port}/ratings/${"ab".repeat(32)}`);
  assert.equal(guest.status, 400);
  const missing = await fetch(`http://127.0.0.1:${address.port}/ratings/matches/missing-match`);
  assert.equal(missing.status, 404);
  assert.equal(existsSync(join(ratings, "ratings.json")), false);
});

test("spawned host loads a file rating store and keeps ranked off", { timeout: 20000 }, async (t) => {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-rating-host-saves-"));
  const ratings = mkdtempSync(join(tmpdir(), "wildloom-rating-host-live-"));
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
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(saves, { recursive: true, force: true });
    rmSync(ratings, { recursive: true, force: true });
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`Test host quit: ${code}`)));
    let lines = "";
    child.stdout.on("data", (chunk) => {
      lines += chunk.toString();
      const found = lines.match(/gameserver listening on :(\d+)/);
      if (found) resolve(Number(found[1]));
    });
  });
  assert.ok(port > 0);
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((res) => res.json()) as {
    ranked?: boolean;
    rankedRequested?: boolean;
    rankedGate?: string;
    ratingStore?: string;
  };
  assert.equal(health.ranked, false);
  assert.equal(health.rankedRequested, true);
  assert.equal(health.rankedGate, "fail");
  assert.equal(health.ratingStore, "file");
  assert.equal(existsSync(ratings), true);

  const inspect = await fetch(`http://127.0.0.1:${port}/ratings/alice`);
  assert.equal(inspect.status, 200);
  const body = await inspect.json() as { player: unknown };
  assert.deepEqual(body.player, emptyRatedPlayer());
  const blocked = await fetch(`http://127.0.0.1:${port}/ratings/${"cd".repeat(32)}`);
  assert.equal(blocked.status, 400);
});
