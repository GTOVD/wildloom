// F01 — persist a finished match and re-simulate every HP value.
// Run from apps/gameserver: node --import tsx --test test-replay.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import express from "express";
import {
  DUEL_BANK_MS, DUEL_WINDOW_MS, HEARTBEAT_MS, RESUME_GRACE_MS, RULESET_ID, type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import {
  ACTIONS, aiChooseAction, applyReplacement, buildTeam, createBattle, needsReplacement, resolveTurn, type Action,
} from "./src/arcadeBattle.js";
import { resolveV2Turn } from "./src/v2Battle.js";
import { createExpedition } from "./src/expedition.js";
import {
  TIMEOUT_DEFAULT, compareHp, containsGuestSecret, finishReplay, isSafeReplayId, listReplays, recordReplacement,
  loadReplay, readPublicReplay, recordTurn, resimulate, serializeReplay, startReplay, verifyReplay, writeReplay,
} from "./src/replay.js";
import { mountReplayRoutes, replayHttpResponse } from "./src/replayHttp.js";
import { rememberPresence } from "./test-presence.mts";

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { rememberPresence(this.events, text); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
}

function fixture(t: TestContext, extra: { absorbHealLive?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, ...extra });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  function connect(key: string) {
    const c = new Client();
    world.connect(c);
    c.request({ t: "enter", key: key.repeat(64) });
    return c;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  function wait(ms: number, ...clients: Client[]) {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(HEARTBEAT_MS, left);
      t.mock.timers.tick(slice);
      left -= slice;
      for (const c of clients) if (c.readyState === 1) c.request({ t: "heartbeat" });
    }
  }
  return { directory, replays: join(directory, "replays"), connect, tick, wait };
}

/** Production resolves with autoReplace off and records each send-in, so the
 * recorded battle has to hold KOs open the same way. */
function sendIn(draft: ReturnType<typeof startReplay>, battle: ReturnType<typeof createBattle>) {
  for (const [seat, side] of [[0, battle.p1], [1, battle.p2]] as const) {
    if (!needsReplacement(side)) continue;
    applyReplacement(side);
    recordReplacement(draft, seat, side.activeIndex);
  }
}

function playRecorded(seed: number, turns: number) {
  const battle = createBattle(seed, "A", buildTeam(seed, "A", 5, ["A1", "A2", "A3"], 3),
    "B", buildTeam(seed + 1, "B", 5, ["B1", "B2", "B3"], 3));
  const draft = startReplay("local-complete", battle, "duel");
  for (let n = 0; n < turns && !battle.over; n++) {
    const a = ACTIONS[n % ACTIONS.length]!;
    const b = ACTIONS[(n + 1) % ACTIONS.length]!;
    resolveV2Turn(battle, a, b, { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
    recordTurn(draft, battle, [a, b], [false, false]);
    sendIn(draft, battle);
  }
  while (!battle.over && battle.turn < 65) {
    const a = aiChooseAction(battle, "p1");
    const b = aiChooseAction(battle, "p2");
    resolveV2Turn(battle, a, b, { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
    recordTurn(draft, battle, [a, b], [false, false]);
    sendIn(draft, battle);
  }
  assert.equal(battle.over, true);
  return finishReplay(draft, "ko", battle.result);
}

test("re-simulating a recorded complete match matches every HP value", () => {
  const replay = playRecorded(19, 4);
  assert.equal(replay.ruleset, RULESET_ID);
  assert.equal(replay.seed, 19);
  assert.ok(replay.p1.team.length >= 1 && replay.p2.team.length >= 1);
  assert.equal(replay.hp.length, replay.turns.length + 1);
  const simulated = resimulate(replay);
  compareHp(replay.hp, simulated.hp);
  assert.equal(simulated.battle.result, replay.terminal.result);
  verifyReplay(replay);
  for (const frame of replay.hp) {
    assert.equal(frame.p1.length, replay.p1.team.length);
    assert.equal(frame.p2.length, replay.p2.team.length);
  }
});

test("directed switch targets re-simulate to the same HP values", () => {
  const battle = createBattle(23, "A", buildTeam(23, "A", 5, ["A1", "A2", "A3"], 3),
    "B", buildTeam(24, "B", 5, ["B1", "B2", "B3"], 3));
  const draft = startReplay("directed-switch", battle, "duel");
  resolveV2Turn(battle, { move: "switch", target: 2 }, "strike", { p1: [], p2: [] }, "neutral_arena",
    { autoReplace: false });
  recordTurn(draft, battle, [{ move: "switch", target: 2 }, "strike"], [false, false]);
  while (!battle.over && battle.turn < 65) {
    const a = aiChooseAction(battle, "p1");
    const b = aiChooseAction(battle, "p2");
    resolveV2Turn(battle, a, b, { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
    recordTurn(draft, battle, [a, b], [false, false]);
    sendIn(draft, battle);
  }
  assert.equal(battle.over, true);
  const replay = finishReplay(draft, "ko", battle.result);
  assert.equal(replay.turns[0]!.actions[0], "switch");
  assert.deepEqual(replay.turns[0]!.targets, [2, null]);
  compareHp(replay.hp, resimulate(replay).hp);
  verifyReplay(replay);
});

test("unknown ruleset is rejected before re-simulation", () => {
  const replay = playRecorded(7, 2);
  assert.throws(() => resimulate({ ...replay, ruleset: "expedition-0" }), /Unsupported replay ruleset/);
});

test("serialized replays never contain guest bearer keys", t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-store-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const replay = playRecorded(11, 1);
  const file = writeReplay(directory, replay);
  const json = readFileSync(file, "utf8");
  const key = "ab".repeat(32);
  assert.equal(containsGuestSecret(json), false);
  assert.equal(json.includes(key), false);
  assert.equal(json.includes(createHash("sha256").update(key).digest("hex")), false);
  assert.deepEqual(loadReplay(file).hp, replay.hp);
});

test("host persists a complete wild match and re-simulation matches every HP", t => {
  const { directory, replays, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const key = "e";
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }));
  const a = connect(key);
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  const opening = {
    mine: duel.mine.map(unit => ({ name: unit.name, hp: unit.hp, maxHp: unit.maxHp, element: unit.element })),
    theirs: duel.theirs.map(unit => ({ name: unit.name, hp: unit.hp, maxHp: unit.maxHp, element: unit.element })),
  };
  for (let n = 0; !duel.result && n < 40; n++) {
    if (duel.replacing) {
      const active = duel.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < duel.mine.length; i++) {
        const idx = (active + i) % duel.mine.length;
        if (duel.mine[idx]!.hp > 0) { target = idx; break; }
      }
      a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    } else {
      a.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    }
    duel = a.last("duel").duel;
  }
  assert.ok(duel.result);
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.ruleset, RULESET_ID);
  assert.equal(replay.seed, 42);
  assert.equal(replay.kind, "wild");
  assert.equal(replay.timeoutDefault, TIMEOUT_DEFAULT);
  assert.equal(replay.p1.name, "Bee");
  assert.equal(replay.p1.team.length, opening.mine.length);
  assert.equal(replay.p2.team.length, opening.theirs.length);
  assert.deepEqual(replay.p1.team.map(unit => unit.hp), opening.mine.map(unit => unit.maxHp));
  assert.deepEqual(replay.hp[0]!.p1, replay.p1.team.map(unit => unit.maxHp));
  assert.ok(replay.turns.length >= 1);
  assert.equal(replay.hp.length, replay.turns.length + 1);
  assert.equal(replay.terminal.result, "p1");
  assert.equal(replay.terminal.reason, "ko");
  const json = readFileSync(files[0]!, "utf8");
  assert.equal(json.includes(key.repeat(64)), false);
  assert.equal(json.includes(createHash("sha256").update(key.repeat(64)).digest("hex")), false);
  assert.equal(containsGuestSecret(json), false);
  const simulated = resimulate(replay);
  compareHp(replay.hp, simulated.hp);
  verifyReplay(replay);
  const last = replay.hp.at(-1)!;
  assert.equal(last.p2.every(hp => hp <= 0) || last.p1.some(hp => hp > 0), true);
});

test("friendly timeout defaults are recorded and re-simulate", t => {
  const { replays, connect, tick, wait } = fixture(t);
  const a = connect("c"), b = connect("d");
  for (const c of [a, b]) c.request({ t: "choose", name: "Reed", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  const { id } = b.last("duel").duel;
  a.request({ t: "act", id, turn: 0, move: "guard" });
  wait(DUEL_WINDOW_MS + DUEL_BANK_MS, a, b);
  assert.equal(a.last("duel").duel.turn, 1);
  assert.deepEqual(a.last("duel").duel.last, ["guard", "strike"]);
  b.close();
  tick();
  wait(RESUME_GRACE_MS, a);
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.kind, "duel");
  assert.equal(replay.ruleset, RULESET_ID);
  assert.equal(replay.seed, 42);
  assert.equal(replay.turns.length, 1);
  assert.deepEqual(replay.turns[0]!.actions, ["guard", "strike"] satisfies [Action, Action]);
  assert.deepEqual(replay.turns[0]!.defaults, [false, true]);
  assert.equal(replay.timeoutDefault, "strike");
  assert.match(replay.terminal.reason, /disconnected/);
  assert.equal(replay.terminal.result, null);
  const json = readFileSync(files[0]!, "utf8");
  assert.equal(json.includes("c".repeat(64)), false);
  assert.equal(json.includes("d".repeat(64)), false);
  compareHp(replay.hp, resimulate(replay).hp);
});

test("flee stores the terminal reason without guest keys", t => {
  const { replays, connect, tick } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Maple", index: 2 });
  tick();
  const wild = a.last("frame").wilds!.find(w => w.id === "-24:56")!;
  a.request({ t: "meet", id: wild.id });
  const { duel } = a.last("duel");
  a.request({ t: "flee", id: duel.id });
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.turns.length, 0);
  assert.equal(replay.hp.length, 1);
  assert.match(replay.terminal.reason, /slipped away/);
  assert.equal(replay.terminal.result, null);
  assert.equal(readFileSync(files[0]!, "utf8").includes("a".repeat(64)), false);
  compareHp(replay.hp, resimulate(replay).hp);
});

test("public replay read rejects path traversal and guest keys", t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-public-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const replay = playRecorded(13, 1);
  writeReplay(directory, replay);
  assert.equal(isSafeReplayId(replay.id), true);
  assert.equal(isSafeReplayId("../secret"), false);
  assert.equal(isSafeReplayId("a/b"), false);
  assert.deepEqual(readPublicReplay(directory, replay.id).hp, replay.hp);
  assert.throws(() => readPublicReplay(directory, "../secret"), /Invalid expedition replay id/);
  const poisoned = join(directory, "poisoned.json");
  writeFileSync(poisoned, JSON.stringify({ ...replay, id: "poisoned", guestKey: "ab".repeat(32) }));
  assert.throws(() => readPublicReplay(directory, "poisoned"), /guest key/);
  const unknown = replayHttpResponse(replay.id, directory);
  assert.equal(unknown.status, 200);
  assert.equal((unknown.body as { supported: boolean }).supported, true);
  writeReplay(directory, { ...replay, id: "old-rules", ruleset: "expedition-0" });
  const unsupported = replayHttpResponse("old-rules", directory);
  assert.equal(unsupported.status, 200);
  assert.equal((unsupported.body as { supported: boolean; ruleset: string }).supported, false);
  assert.equal((unsupported.body as { ruleset: string }).ruleset, "expedition-0");
  assert.equal(replayHttpResponse("missing-id", directory).status, 404);
  assert.equal(JSON.stringify(unsupported.body).includes("ab".repeat(32)), false);
});

test("read-only replay HTTP serves a stored match without guest keys", async t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-replay-http-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const replay = playRecorded(17, 2);
  writeReplay(directory, replay);
  const app = express();
  mountReplayRoutes(app, directory);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://localhost:3000";
  const ok = await fetch(`http://127.0.0.1:${address.port}/replays/${replay.id}`, { headers: { Origin: origin } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("access-control-allow-origin"), origin);
  assert.equal(ok.headers.get("cross-origin-resource-policy"), "cross-origin");
  const body = await ok.json() as { id: string; turns: unknown[]; hp: unknown[]; supported: boolean };
  assert.equal(body.id, replay.id);
  assert.equal(body.turns.length, replay.turns.length);
  assert.equal(body.hp.length, replay.hp.length);
  assert.equal(body.supported, true);
  assert.equal(JSON.stringify(body).includes("ab".repeat(32)), false);
  const blocked = await fetch(`http://127.0.0.1:${address.port}/replays/..%2Fsecret`);
  assert.equal(blocked.status, 400);
  const missing = await fetch(`http://127.0.0.1:${address.port}/replays/does-not-exist`);
  assert.equal(missing.status, 404);
});

test("per-companion absorb-heal flags re-simulate after Switch", () => {
  const battle = createBattle(
    23, "A", buildTeam(23, "A", 5, ["A1", "A2", "A3"], 3),
    "B", buildTeam(24, "B", 5, ["B1", "B2", "B3"], 3),
    { p1AbsorbHeals: [false, true, false] },
  );
  const draft = startReplay("slot-absorb-switch", battle, "duel");
  assert.deepEqual(draft.rules.p1AbsorbHeals, [false, true, false]);
  resolveV2Turn(battle, { move: "switch", target: 1 }, "strike", { p1: [], p2: [] }, "neutral_arena");
  recordTurn(draft, battle, [{ move: "switch", target: 1 }, "strike"], [false, false]);
  resolveV2Turn(battle, "guard", "strike", { p1: [], p2: [] }, "neutral_arena");
  recordTurn(draft, battle, ["guard", "strike"], [false, false]);
  const replay = finishReplay(draft, "ended", battle.result);
  compareHp(replay.hp, resimulate(replay).hp);
  verifyReplay(replay);
  assert.throws(
    () => serializeReplay({ ...replay, rules: { ...replay.rules, p1AbsorbHeals: [true] } }),
    /Invalid expedition replay/,
  );
});
