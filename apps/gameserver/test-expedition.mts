import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  COLLECTION_SIZE, DUEL_BANK_MS, DUEL_WINDOW_MS, GENERATION_VERSION, HEARTBEAT_MS, INTEREST_RADIUS, LEGACY_GENERATION_VERSION,
  PRESENCE_TIMEOUT_MS, PREVIEW_MS, REACH, RESUME_GRACE_MS, RULESET_ID, TEAM_PREVIEW_SIZE, WILD_TURN_MS, habitats, WATER,
  type ExpeditionEvent, type Explorer, type Intent,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { ecology, inspect } from "./src/ecology.js";
import { migrate, serialize } from "./src/save.js";
import {
  MAX_DISCOVERY_PAGES, MAX_DISCOVERY_TILES, markWorld, pageCount, worldTile,
} from "./src/discovery.js";
import { ELEMENTS, typeMultiplier } from "./src/arcadeBattle.js";
import { listReplays, loadReplay, resimulate, compareHp } from "./src/replay.js";
import { pulseArea, pulseResponse } from "./src/arcadePhysics.js";
import {
  bridgeAt, bridgeAxis, bridgeTiles, drySurfaceAt, fieldStations, tileCenter,
} from "@wildloom/worldgen";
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

function fixture(t: TestContext, extra: { write?: (file: string, data: string) => void } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, write: extra.write });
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
  return { directory, connect, tick, wait };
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
  if (duel.replacing) {
    const target = nextLivingIndex(duel.mine);
    client.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
    return client.last("duel").duel;
  }
  client.request({ t: "act", id: duel.id, turn: duel.turn, move });
  return client.last("duel").duel;
}

test("field lab uses the live chart and integrated exposure for both channels", t => {
  const { connect, tick } = fixture(t);
  const a = connect("f");
  a.request({ t: "choose", name: "Fern", index: 1 });
  for (const attacker of ELEMENTS) {
    for (const defender of ELEMENTS) {
      tick();
      a.request({ t: "study", attacker, defender });
      const { example } = a.last("study");
      assert.equal(example.multiplier, typeMultiplier(attacker, defender));
      assert.ok(example.reason);
      for (const physical of [true, false]) {
        const k = physical ? example.physical : example.elemental;
        assert.equal(pulseArea(k * 1.2), pulseResponse(defender, physical, 1.2).area);
      }
    }
  }
  assert.equal((100 * pulseArea(1)).toFixed(2), "63.21");
  assert.equal((100 * Math.exp(-1)).toFixed(2), "36.79");
});

test("survey is shared, climate-bound, level-relative and dry at landing", () => {
  for (const seed of ["willow-reach", "jade", "orion"]) {
    const map = ecology(seed);
    for (const level of [1, 5, 40, 100]) {
      const camp = map.camp(level);
      assert.notEqual(map.biomeAt(camp), WATER);
      const sightings = map.survey(camp, level, 0);
      assert.deepEqual(ecology(seed).survey(camp, level, 0), sightings);
      assert.deepEqual(map.survey(camp, level, 6), ecology(seed).survey(camp, level, 6));
      for (const w of sightings) {
        assert.ok(habitats[map.biomeAt(w)]!.kinds.includes(w.element));
        assert.ok(w.level >= 1 && w.level <= 100 && Math.abs(w.level - level) <= 1);
        assert.equal(w.element === "AQ", map.biomeAt(w) === WATER);
      }
    }
  }
});

test("reroll, keep one, fight with that identity, flee and resume without rerolling", t => {
  const { connect, tick } = fixture(t);
  const a = connect("a");
  a.request({ t: "roll" });
  const options = a.last("ready").options;
  assert.equal(new Set(options.map(c => c.element)).size, 3);
  a.request({ t: "choose", name: "Maple", index: 99 });
  assert.ok(!a.events.some(e => e.t === "journal"));
  a.request({ t: "choose", name: "Maple", index: 2 });
  a.request({ t: "choose", name: "No", index: 0 });
  tick();
  assert.deepEqual(a.last("journal").journal.roster, [options[2]]);
  const wild = a.last("frame").wilds!.find(w => w.id === "-24:56")!;
  a.request({ t: "meet", id: wild.id });
  const { duel } = a.last("duel");
  const { ruleset: _ruleset, generation: _generation, speciesId: _speciesId, stage: _stage, secondary: _secondary, moves: _moves, ...starter } = options[2]!;
  assert.equal(options[2]!.ruleset, RULESET_ID);
  assert.equal(options[2]!.generation, GENERATION_VERSION);
  assert.deepEqual(duel.mine, [{ ...starter, active: true }]);
  a.request({ t: "flee", id: duel.id });
  assert.match(a.last("duel").duel.result!, /slipped away/);
  assert.equal(connect("a").readyState, 3);
  a.close();
  const again = connect("a").last("ready");
  assert.deepEqual(again.options, []);
  assert.deepEqual(again.journal.roster, [options[2]]);
});

test("shore blocks walking and land encounters with swimmers; swim slows and disarms on exit", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Ash", index: 0 });
  tick();
  const fish = a.last("frame").wilds!.find(w => w.id === "24:40")!;
  const walk = () => a.request({ t: "walk", x: 1e6, y: 0 });
  walk(); tick(7); walk(); tick(7);
  assert.equal(a.last("frame").shore, true);
  assert.equal(a.last("frame").players[0]!.x, 12);
  a.request({ t: "meet", id: fish.id });
  assert.ok(!a.events.some(e => e.t === "duel"));
  a.request({ t: "swim" });
  walk(); tick(4);
  assert.equal(a.last("frame").biome, WATER);
  assert.equal(a.last("frame").players[0]!.x, 22);
  a.request({ t: "meet", id: fish.id });
  const { duel } = a.last("duel");
  assert.equal(duel.theirs[0]!.element, "AQ");
  walk(); tick(5);
  assert.equal(a.last("frame").players[0]!.x, 22);
  wait(120_000, a);
  assert.match(a.last("duel").duel.result!, /wandered/);
  for (let i = 0; i < 8; i++) {
    walk(); tick(7);
    if (!a.last("frame").swimming && a.last("frame").biome !== WATER) break;
  }
  assert.equal(a.last("frame").swimming, false);
  assert.notEqual(a.last("frame").biome, WATER);
});

test("duels require consent, bind turn IDs, resolve second-player-first input and clean up on disconnect", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("c"), b = connect("d");
  for (const c of [a,b]) c.request({ t: "choose", name: "Reed", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  assert.ok(!a.events.some(e => e.t === "duel"));
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const { id } = b.last("duel").duel;
  b.request({ t: "act", id, turn: 0, move: "setup" });
  b.request({ t: "act", id, turn: 0, move: "guard" });
  assert.equal(b.last("duel").duel.waiting, true);
  assert.equal(a.last("duel").duel.turn, 0);
  a.request({ t: "act", id, turn: 0, move: "strike" });
  assert.deepEqual(a.last("duel").duel.last, ["strike", "setup"]);
  assert.deepEqual(a.last("duel").duel.mine, b.last("duel").duel.theirs);
  a.request({ t: "act", id, turn: 0, move: "switch" });
  assert.equal(a.last("duel").duel.waiting, false);
  wait(DUEL_WINDOW_MS + DUEL_BANK_MS, a, b);
  assert.equal(a.last("duel").duel.turn, 2);
  b.close();
  tick();
  assert.equal(a.last("duel").duel.result, undefined);
  assert.equal(a.last("frame").players.length, 1);
  wait(RESUME_GRACE_MS, a);
  assert.match(a.last("duel").duel.result!, /disconnected/);
  tick();
  assert.equal(a.last("frame").players.length, 1);
});

test("wild win recruits the exact resident, preserves talents on level-up, and saves lead order", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1,2,3].map(seed => ({ seed, element: "MI" as const }));
  const file = join(directory, createHash("sha256").update("e".repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }));
  const a = connect("e");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  const foe = duel.theirs[0]!;
  for (let n = 0; !duel.result && n < 40; n++) {
    duel = playAct(a, n % 2 ? "setup" : "strike");
  }
  const { journal } = a.last("journal");
  assert.match(duel.result!, /joined/);
  assert.equal(journal.level, 6);
  assert.equal(journal.xp, 14);
  assert.deepEqual(journal.roster[0], inspect(team[0]!, 6));
  assert.deepEqual(journal.roster[3]!.talents, foe.talents);
  a.request({ t: "lead", index: 3 });
  a.close();
  assert.deepEqual(connect("e").last("ready").journal.roster[0], journal.roster[3]);
});

function savePath(directory: string, key: string) {
  return join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
}

test("unversioned starter migrates to version 1 and round-trips", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [{ seed: 11, element: "TH" as const }];
  const file = savePath(directory, "1");
  writeFileSync(file, JSON.stringify({ name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"] }));
  const a = connect("1");
  const ready = a.last("ready");
  assert.equal(ready.journal.name, "Fern");
  assert.deepEqual(ready.journal.roster, [inspect(team[0]!, 5)]);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, undefined);
  tick();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.equal(saved.name, "Fern");
  assert.equal(saved.level, 5);
  assert.equal(saved.xp, 0);
  assert.equal(saved.ruleset, RULESET_ID);
  assert.deepEqual(saved.team.map((unit: { seed: number; element: string; generation: number }) => ({
    seed: unit.seed, element: unit.element, generation: unit.generation,
  })), team.map(unit => ({ ...unit, generation: LEGACY_GENERATION_VERSION })));
  assert.deepEqual(saved.seen, ["TH"]);
  a.close();
  const again = connect("1").last("ready");
  assert.equal(again.journal.name, "Fern");
  assert.deepEqual(again.journal.roster, [inspect(team[0]!, 5)]);
});

test("a 30-member roster round-trips through version 1", t => {
  const { directory, connect, tick } = fixture(t);
  const team = Array.from({ length: COLLECTION_SIZE }, (_, i) => ({
    seed: i + 1, element: (i % 2 ? "AQ" : "MI") as "AQ" | "MI",
  }));
  const file = savePath(directory, "2");
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Rowan", level: 12, xp: 4, team, visited: [], seen: ["MI", "AQ"],
  }));
  const a = connect("2");
  const ready = a.last("ready");
  assert.equal(ready.journal.roster.length, COLLECTION_SIZE);
  assert.deepEqual(ready.journal.roster, team.map(i => inspect(i, 12)));
  tick();
  a.close();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.equal(saved.ruleset, RULESET_ID);
  assert.deepEqual(saved.team.map((unit: { seed: number; element: string; generation: number }) => ({
    seed: unit.seed, element: unit.element, generation: unit.generation,
  })), team.map(unit => ({ ...unit, generation: LEGACY_GENERATION_VERSION })));
  const again = connect("2").last("ready");
  assert.equal(again.journal.level, 12);
  assert.equal(again.journal.xp, 4);
  assert.deepEqual(again.journal.roster, team.map(i => inspect(i, 12)));
});

const OLD_SAVE_FIXTURE = {
  name: "Fern",
  level: 5,
  xp: 0,
  team: [{ seed: 11, element: "TH" as const }],
  visited: [] as string[],
  seen: ["TH" as const],
};

const OLD_CINDERKIT = inspect({ seed: 11, element: "TH" }, 5);

test("old saves without ruleset or generation keep the same companion identity", t => {
  const migrated = migrate(OLD_SAVE_FIXTURE);
  assert.equal(migrated.version, 1);
  assert.equal(migrated.ruleset, RULESET_ID);
  assert.equal(migrated.team[0]!.seed, 11);
  assert.equal(migrated.team[0]!.element, "TH");
  assert.equal(migrated.team[0]!.generation, LEGACY_GENERATION_VERSION);
  assert.deepEqual(inspect(OLD_SAVE_FIXTURE.team[0]!, 5), OLD_CINDERKIT);
  assert.deepEqual(inspect(migrated.team[0]!, 5), OLD_CINDERKIT);
  const written = JSON.parse(serialize(migrated));
  assert.equal(written.ruleset, RULESET_ID);
  assert.equal(written.team[0].seed, 11);
  assert.equal(written.team[0].element, "TH");
  assert.equal(written.team[0].generation, LEGACY_GENERATION_VERSION);

  const { directory, connect, tick } = fixture(t);
  const file = savePath(directory, "1");
  writeFileSync(file, JSON.stringify(OLD_SAVE_FIXTURE), "utf8");
  const before = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(before.ruleset, undefined);
  assert.equal(before.team[0].generation, undefined);
  const a = connect("1");
  const ready = a.last("ready");
  assert.equal(ready.journal.name, "Fern");
  assert.deepEqual(ready.journal.roster, [OLD_CINDERKIT]);
  tick();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.equal(saved.ruleset, RULESET_ID);
  assert.equal(saved.team[0].seed, 11);
  assert.equal(saved.team[0].element, "TH");
  assert.equal(saved.team[0].generation, LEGACY_GENERATION_VERSION);
  a.close();
  const again = connect("1").last("ready");
  assert.deepEqual(again.journal.roster, [OLD_CINDERKIT]);
});

test("future save versions are rejected and the original bytes stay unchanged", t => {
  const { directory, connect } = fixture(t);
  const file = savePath(directory, "3");
  const original = JSON.stringify({
    version: 2, name: "Ivy", level: 5, xp: 0,
    team: [{ seed: 3, element: "FL" }], visited: [], seen: ["FL"],
  });
  writeFileSync(file, original);
  const before = readFileSync(file);
  const a = connect("3");
  assert.equal(a.readyState, 3);
  assert.ok(!a.events.some(e => e.t === "ready"));
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readFileSync(file, "utf8"), original);
});

test("silent tabs time out, idle heartbeats keep a peer, and stale guest ownership is released", t => {
  const { connect, tick, wait } = fixture(t);
  const silent = connect("4");
  const idle = connect("5");
  silent.request({ t: "choose", name: "Silent", index: 0 });
  idle.request({ t: "choose", name: "Idle", index: 1 });
  tick();
  assert.equal(silent.last("frame").players.length, 2);
  assert.equal(connect("4").readyState, 3);

  wait(PRESENCE_TIMEOUT_MS, idle);
  assert.equal(silent.readyState, 3);
  assert.equal(idle.readyState, 1);
  tick();
  assert.equal(idle.last("frame").players.length, 1);
  assert.equal(idle.last("frame").players[0]!.id, idle.last("ready").id);

  const again = connect("4");
  assert.equal(again.readyState, 1);
  assert.equal(again.last("ready").journal.name, "Silent");
  again.close();
});

test("a heartbeat is not movement and does not refresh walkUntil", t => {
  const { connect, tick } = fixture(t);
  const a = connect("6");
  a.request({ t: "choose", name: "Hush", index: 0 });
  tick();
  const origin = { ...a.last("frame").players[0]! };
  a.request({ t: "heartbeat" });
  tick(7);
  assert.equal(a.last("frame").players[0]!.x, origin.x);
  assert.equal(a.last("frame").players[0]!.y, origin.y);

  a.request({ t: "walk", x: 1, y: 0 });
  tick(2);
  const moving = a.last("frame").players[0]!.x;
  assert.ok(moving > origin.x);
  a.request({ t: "heartbeat" });
  tick(8);
  const stopped = a.last("frame").players[0]!.x;
  assert.ok(stopped > moving);
  a.request({ t: "heartbeat" });
  tick(4);
  assert.equal(a.last("frame").players[0]!.x, stopped);
  assert.equal(a.readyState, 1);
});

test("damage preview uses public snapshots and never reveals a rival pending move", t => {
  const { connect, tick } = fixture(t);
  const a = connect("8"), b = connect("9");
  for (const c of [a, b]) c.request({ t: "choose", name: "Pike", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const start = a.last("duel").duel;
  assert.equal(start.preview?.length, 3);
  assert.deepEqual(start.preview?.map(row => row.response), ["strike", "guard", "setup"]);
  assert.equal(start.previewMove, "strike");
  b.request({ t: "act", id: start.id, turn: 0, move: "setup" });
  assert.equal(b.last("duel").duel.waiting, true);
  const seenBefore = a.events.length;
  a.request({ t: "preview", id: start.id, turn: 0, move: "guard" });
  const forecast = a.last("duel").duel;
  assert.equal(forecast.waiting, false);
  assert.deepEqual(forecast.last, []);
  assert.equal(forecast.turn, 0);
  assert.equal(forecast.previewMove, "guard");
  assert.equal(forecast.preview?.length, 3);
  assert.deepEqual(forecast.preview?.map(row => row.response), ["strike", "guard", "setup"]);
  const leaked = JSON.stringify(a.events.slice(seenBefore));
  assert.ok(!leaked.includes("pending"));
  assert.ok(!("pending" in forecast));
  assert.equal(b.last("duel").duel.waiting, true);
  a.request({ t: "act", id: start.id, turn: 0, move: "guard" });
  const after = a.last("duel").duel;
  const predicted = forecast.preview!.find(row => row.response === "setup")!;
  assert.equal(after.mine.find(u => u.active)!.hp, predicted.myHp);
  assert.equal(after.theirs.find(u => u.active)!.hp, predicted.theirHp);
});

function walkEast(client: Client, tick: (n?: number) => void, steps = 4) {
  client.request({ t: "walk", x: 1, y: 0 });
  tick(steps);
}

test("reconnect within grace keeps id, position, roster and a single player", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Rill", index: 0 });
  tick();
  walkEast(a, tick, 6);
  const id = a.last("ready").id;
  const roster = a.last("journal").journal.roster;
  const pos = { ...a.last("frame").players.find(p => p.id === id)! };
  a.close();
  tick();
  wait(RESUME_GRACE_MS - 1_000);
  const again = connect("a");
  assert.equal(again.readyState, 1);
  assert.equal(again.last("ready").id, id);
  assert.deepEqual(again.last("ready").journal.roster, roster);
  tick();
  const players = again.last("frame").players;
  assert.equal(players.length, 1);
  assert.equal(players[0]!.id, id);
  assert.equal(players[0]!.x, pos.x);
  assert.equal(players[0]!.y, pos.y);
});

test("presence timeout keeps the guest for grace and resume restores position", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Silt", index: 1 });
  tick();
  walkEast(a, tick, 5);
  const id = a.last("ready").id;
  const pos = { ...a.last("frame").players[0]! };
  wait(PRESENCE_TIMEOUT_MS);
  assert.equal(a.readyState, 3);
  wait(5_000);
  const again = connect("b");
  assert.equal(again.last("ready").id, id);
  tick();
  assert.equal(again.last("frame").players.length, 1);
  assert.equal(again.last("frame").players[0]!.x, pos.x);
  assert.equal(again.last("frame").players[0]!.y, pos.y);
});

test("expired grace starts the next join at camp with a new id", t => {
  const { connect, tick, wait } = fixture(t);
  const camp = ecology("willow-reach").camp(5);
  const a = connect("c");
  a.request({ t: "choose", name: "Tarn", index: 0 });
  tick();
  walkEast(a, tick, 8);
  const id = a.last("ready").id;
  const walked = a.last("frame").players[0]!.x;
  assert.ok(walked > camp.x + 16);
  a.close();
  wait(RESUME_GRACE_MS);
  tick();
  const again = connect("c");
  const ready = again.last("ready");
  assert.notEqual(ready.id, id);
  assert.equal(ready.journal.name, "Tarn");
  tick();
  const landed = again.last("frame").players[0]!;
  assert.equal(landed.id, ready.id);
  assert.ok(Math.abs(landed.x - camp.x) <= 40);
  assert.equal(landed.y, camp.y);
  assert.notEqual(landed.x, walked);
});

test("stale close events do not delete a resumed guest", t => {
  const { connect, tick } = fixture(t);
  const a = connect("d");
  a.request({ t: "choose", name: "Ula", index: 2 });
  tick();
  walkEast(a, tick, 3);
  const id = a.last("ready").id;
  const pos = { ...a.last("frame").players[0]! };
  a.close();
  const again = connect("d");
  assert.equal(again.last("ready").id, id);
  a.emit("close");
  a.emit("error");
  tick();
  assert.equal(again.readyState, 1);
  assert.equal(again.last("frame").players.length, 1);
  assert.equal(again.last("frame").players[0]!.id, id);
  assert.equal(again.last("frame").players[0]!.x, pos.x);
  walkEast(again, tick, 2);
  assert.ok(again.last("frame").players[0]!.x > pos.x);
  assert.equal(connect("d").readyState, 3);
});

test("reconnect does not award wild XP twice", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const file = savePath(directory, "e");
  writeFileSync(file, JSON.stringify({ name: "Vee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }));
  const a = connect("e");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  for (let n = 0; !duel.result && n < 40; n++) {
    duel = playAct(a, n % 2 ? "setup" : "strike");
  }
  assert.match(duel.result!, /XP|Level/);
  const won = a.last("journal").journal;
  a.close();
  a.emit("close");
  const again = connect("e");
  const resumed = again.last("ready").journal;
  assert.equal(again.last("ready").id, a.last("ready").id);
  assert.equal(resumed.xp, won.xp);
  assert.equal(resumed.level, won.level);
  assert.equal(resumed.roster.length, won.roster.length);
  tick();
  again.close();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.xp, won.xp);
  assert.equal(saved.level, won.level);
});

test("resume keeps a live match pointer and expiry cancels it once", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("f"), b = connect("0");
  for (const c of [a, b]) c.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const duelId = b.last("duel").duel.id;
  const bId = b.last("ready").id;
  b.close();
  const resumed = connect("0");
  assert.equal(resumed.last("ready").id, bId);
  assert.equal(resumed.last("duel").duel.id, duelId);
  assert.equal(resumed.last("duel").duel.result, undefined);
  resumed.request({ t: "act", id: duelId, turn: 0, move: "guard" });
  a.request({ t: "act", id: duelId, turn: 0, move: "strike" });
  assert.equal(a.last("duel").duel.turn, 1);
  resumed.close();
  wait(RESUME_GRACE_MS, a);
  assert.match(a.last("duel").duel.result!, /disconnected/);
  const results = a.events.filter(e => e.t === "duel" && e.duel.result);
  assert.equal(results.length, 1);
});

function lockShortLineup(a: Client, b: Client) {
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
}

function startFriendly(connect: (key: string) => Client, tick: (n?: number) => void, left: string, right: string) {
  const a = connect(left), b = connect(right);
  for (const c of [a, b]) c.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  return { a, b, id: a.last("duel").duel.id };
}

test("grace pauses a friendly deadline once and resume restores turn, pending and clock", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "a", "b");
  b.request({ t: "act", id, turn: 0, move: "setup" });
  assert.equal(b.last("duel").duel.waiting, true);
  wait(DUEL_WINDOW_MS + DUEL_BANK_MS - 15_000, a, b);
  b.close();
  assert.equal(a.last("duel").duel.paused, true);
  assert.equal(a.last("duel").duel.turn, 0);
  assert.equal(a.last("duel").duel.waiting, false);
  const pausedSeconds = a.last("duel").duel.seconds;
  const pausedBank = a.last("duel").duel.bankSeconds;
  assert.ok(pausedSeconds <= 15 && pausedSeconds >= 14);
  wait(16_000, a);
  assert.equal(a.last("duel").duel.result, undefined);
  assert.equal(a.last("duel").duel.turn, 0);
  assert.equal(a.last("duel").duel.paused, true);
  assert.equal(a.last("duel").duel.seconds, pausedSeconds);
  assert.equal(a.last("duel").duel.bankSeconds, pausedBank);
  const resumed = connect("b");
  const mine = resumed.last("duel").duel;
  const theirs = a.last("duel").duel;
  assert.equal(mine.id, id);
  assert.equal(mine.turn, 0);
  assert.equal(mine.waiting, true);
  assert.equal(theirs.waiting, false);
  assert.equal(mine.paused, undefined);
  assert.equal(theirs.paused, undefined);
  assert.ok(mine.seconds >= 49);
  assert.equal(theirs.seconds, pausedSeconds);
  a.request({ t: "act", id, turn: 0, move: "strike" });
  assert.deepEqual(a.last("duel").duel.last, ["strike", "setup"]);
  assert.equal(a.last("duel").duel.turn, 1);
});

test("a second disconnect does not pause the match clock again", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b } = startFriendly(connect, tick, "c", "d");
  b.close();
  wait(4_000, a);
  const first = connect("d");
  const restored = first.last("duel").duel.seconds;
  assert.equal(first.last("duel").duel.paused, undefined);
  first.close();
  wait(10_000, a);
  assert.equal(a.last("duel").duel.result, undefined);
  const again = connect("d");
  assert.equal(again.last("duel").duel.paused, undefined);
  assert.ok(again.last("duel").duel.seconds <= restored - 9);
  assert.equal(again.last("duel").duel.turn, 0);
});

test("wild grace keeps the remaining clock on resume", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("e");
  a.request({ t: "choose", name: "Kite", index: 0 });
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const start = a.last("duel").duel;
  assert.equal(start.wild, true);
  wait(110_000, a);
  a.request({ t: "preview", id: start.id, turn: 0, move: "strike" });
  const before = a.last("duel").duel.seconds;
  assert.ok(before <= 10 && before >= 9);
  a.close();
  wait(15_000);
  const resumed = connect("e");
  const duel = resumed.last("duel").duel;
  assert.equal(duel.id, start.id);
  assert.equal(duel.turn, 0);
  assert.equal(duel.result, undefined);
  assert.equal(duel.waiting, false);
  assert.equal(duel.paused, undefined);
  assert.equal(duel.seconds, before);
});

test("wild grace expiry cancels the encounter if the trainer never returns", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("7");
  a.request({ t: "choose", name: "Kite", index: 0 });
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const id = a.last("ready").id;
  wait(110_000, a);
  a.close();
  wait(RESUME_GRACE_MS);
  const after = connect("7");
  assert.notEqual(after.last("ready").id, id);
  assert.ok(!after.events.some(e => e.t === "duel"));
});

test("friendly grace expiry cancels with an explicit result and no winner", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "8", "9");
  a.request({ t: "act", id, turn: 0, move: "guard" });
  b.close();
  wait(RESUME_GRACE_MS, a);
  const ended = a.last("duel").duel;
  assert.equal(ended.id, id);
  assert.match(ended.result!, /disconnected/);
  assert.match(ended.result!, /No points/);
  assert.equal(a.last("journal").journal.xp, 0);
});

function winWild(client: Client) {
  client.request({ t: "meet", id: "-24:56" });
  let { duel } = client.last("duel");
  for (let n = 0; !duel.result && n < 40; n++) {
    duel = playAct(client, n % 2 ? "setup" : "strike");
  }
  return duel;
}

test("a failed reward write keeps old state, asks for Retry, and grants once", t => {
  let fail = false;
  const writes: string[] = [];
  const { directory, connect, tick } = fixture(t, {
    write: (file, data) => {
      writes.push(file);
      if (fail) throw new Error("simulated write failure");
      writeFileSync(file, data, "utf8");
    },
  });
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const file = savePath(directory, "a");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }), "utf8");
  const a = connect("a");
  tick();
  fail = true;
  const failed = winWild(a);
  assert.match(failed.result!, /Save failed/);
  assert.match(failed.result!, /Retry/);
  assert.ok(a.events.some(e => e.t === "retry"));
  assert.equal(a.last("journal").journal.level, 5);
  assert.equal(a.last("journal").journal.xp, 99);
  assert.equal(a.last("journal").journal.roster.length, 3);
  const held = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(held.xp, 99);
  assert.equal(held.level, 5);
  assert.equal(held.team.length, 3);
  fail = false;
  a.request({ t: "retry" });
  const won = a.last("journal").journal;
  assert.equal(won.level, 6);
  assert.equal(won.xp, 14);
  assert.equal(won.roster.length, 4);
  a.request({ t: "retry" });
  a.request({ t: "retry" });
  assert.equal(a.last("journal").journal.xp, 14);
  assert.equal(a.last("journal").journal.level, 6);
  assert.equal(a.last("journal").journal.roster.length, 4);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.xp, 14);
  assert.equal(saved.level, 6);
  assert.equal(saved.team.length, 4);
  assert.ok(writes.every(path => path.startsWith(directory)));
});

test("replaying a saved wild reward does not grant XP twice", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const file = savePath(directory, "b");
  writeFileSync(file, JSON.stringify({ name: "Vee", team, level: 5, xp: 99, visited: [], seen: ["MI"] }), "utf8");
  const a = connect("b");
  tick();
  const duel = winWild(a);
  assert.match(duel.result!, /XP|Level/);
  const won = a.last("journal").journal;
  a.request({ t: "retry" });
  a.request({ t: "retry" });
  assert.equal(a.last("journal").journal.xp, won.xp);
  assert.equal(a.last("journal").journal.level, won.level);
  assert.equal(a.last("journal").journal.roster.length, won.roster.length);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.xp, won.xp);
  assert.equal(saved.team.length, won.roster.length);
});

test("a failed starter write keeps an empty roster until Retry", t => {
  let fail = true;
  const { directory, connect } = fixture(t, {
    write: (file, data) => {
      if (fail) throw new Error("simulated write failure");
      writeFileSync(file, data, "utf8");
    },
  });
  const a = connect("c");
  a.request({ t: "choose", name: "Maple", index: 1 });
  assert.ok(a.events.some(e => e.t === "retry"));
  assert.ok(!a.events.some(e => e.t === "journal" && e.journal.roster.length));
  fail = false;
  a.request({ t: "retry" });
  assert.equal(a.last("journal").journal.name, "Maple");
  assert.equal(a.last("journal").journal.roster.length, 1);
  const saved = JSON.parse(readFileSync(savePath(directory, "c"), "utf8"));
  assert.equal(saved.name, "Maple");
  assert.equal(saved.team.length, 1);
});

test("interest frames send nearby explorers, keep the global count, and drop peers after a region-edge exit", t => {
  const { connect, tick } = fixture(t);
  const a = connect("7"), b = connect("8");
  a.request({ t: "choose", name: "Near", index: 0 });
  b.request({ t: "choose", name: "Far", index: 1 });
  tick();
  const idA = a.last("ready").id, idB = b.last("ready").id;
  const self = (c: Client) => c.last("frame").players.find(p => p.id === c.last("ready").id)!;
  const region = (p: { x: number; y: number }) => `${Math.floor(p.x / 80)}:${Math.floor(p.y / 80)}`;
  const dist = () => Math.hypot(self(a).x - self(b).x, self(a).y - self(b).y);
  const snapshot = (held: Explorer[], frame: Explorer[]) => {
    const keep = new Set(frame.map(p => p.id));
    return frame.filter(p => keep.has(p.id));
  };
  let held = snapshot([], a.last("frame").players);
  const see = () => {
    const frame = a.last("frame");
    held = snapshot(held, frame.players);
    assert.deepEqual(held.map(p => p.id).sort(), frame.players.map(p => p.id).sort());
    assert.equal(new Set(frame.players.map(p => p.id)).size, frame.players.length);
    assert.equal(frame.guests, 2);
    assert.ok(frame.players.some(p => p.id === idA));
    const mine = frame.players.find(p => p.id === idA)!;
    assert.equal(mine.x, self(a).x);
    assert.equal(mine.y, self(a).y);
    return frame;
  };
  assert.ok(see().players.some(p => p.id === idB));
  assert.ok(dist() <= INTEREST_RADIUS);

  const startRegion = region(self(b));
  const dirs: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]];
  let heading: [number, number] | undefined;
  for (const dir of dirs) {
    const before = { ...self(b) };
    b.request({ t: "swim" });
    for (let i = 0; i < 24; i++) {
      if (i % 6 === 0) {
        a.request({ t: "heartbeat" });
        b.request({ t: "heartbeat" });
        b.request({ t: "walk", x: dir[0], y: dir[1] });
      }
      tick();
      see();
    }
    if (Math.hypot(self(b).x - before.x, self(b).y - before.y) > 16) {
      heading = dir;
      break;
    }
  }
  assert.ok(heading, "expected a walkable heading away from camp");
  b.request({ t: "walk", x: 0, y: 0 });
  tick();

  let crossed = region(self(b)) !== startRegion;
  for (let i = 0; i < 40 && !crossed; i++) {
    if (i % 6 === 0) {
      a.request({ t: "heartbeat" });
      b.request({ t: "heartbeat" });
      b.request({ t: "walk", x: heading![0], y: heading![1] });
    }
    tick();
    const frame = see();
    if (region(self(b)) !== startRegion) {
      crossed = true;
      if (dist() <= INTEREST_RADIUS) {
        assert.ok(frame.players.some(p => p.id === idB), "crossing a survey cell must not drop a still-nearby peer");
        const seen = frame.players.find(p => p.id === idB)!;
        assert.equal(seen.x, self(b).x);
        assert.equal(seen.y, self(b).y);
      }
    }
  }
  assert.equal(crossed, true);

  for (let i = 0; i < 200 && dist() <= INTEREST_RADIUS; i++) {
    if (i % 6 === 0) {
      a.request({ t: "heartbeat" });
      b.request({ t: "heartbeat" });
      b.request({ t: "walk", x: heading![0], y: heading![1] });
    }
    tick();
    see();
  }
  b.request({ t: "walk", x: 0, y: 0 });
  tick();
  const gone = see();
  assert.ok(dist() > INTEREST_RADIUS, `peer stayed inside ${INTEREST_RADIUS}px`);
  assert.equal(gone.players.some(p => p.id === idB), false);
  assert.equal(held.some(p => p.id === idB), false);
  assert.equal(gone.players.length, 1);
  assert.equal(b.last("frame").players.some(p => p.id === idB), true);
  assert.equal(b.last("frame").guests, 2);

  for (let i = 0; i < 200 && dist() > INTEREST_RADIUS; i++) {
    if (i % 6 === 0) {
      a.request({ t: "heartbeat" });
      b.request({ t: "heartbeat" });
      b.request({ t: "walk", x: -heading![0], y: -heading![1] });
    }
    tick();
    see();
  }
  b.request({ t: "walk", x: 0, y: 0 });
  tick();
  const back = see();
  assert.ok(dist() <= INTEREST_RADIUS);
  assert.ok(back.players.some(p => p.id === idB));
  const seen = back.players.find(p => p.id === idB)!;
  assert.equal(seen.x, self(b).x);
  assert.equal(seen.y, self(b).y);
});

function partySave(directory: string, key: string) {
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 0, visited: [], seen: ["MI"] }));
}

test("directed switch accepts a living bench target", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "5");
  const a = connect("5");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let duel = a.last("duel").duel;
  assert.equal(duel.mine.length, 3);
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", target: 2 });
  duel = a.last("duel").duel;
  assert.equal(duel.mine.findIndex(unit => unit.active), 2);
  assert.equal(duel.mine[0]!.hp, duel.mine[0]!.maxHp);
  assert.equal(duel.mine[1]!.hp, duel.mine[1]!.maxHp);
});

test("omitted switch target keeps the next-ally default", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "6");
  const a = connect("6");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let duel = a.last("duel").duel;
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch" });
  duel = a.last("duel").duel;
  assert.equal(duel.mine.findIndex(unit => unit.active), 1);
});

test("host rejects active or out-of-range switch targets", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "7");
  const a = connect("7");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const duel = a.last("duel").duel;
  const turn = duel.turn;
  a.request({ t: "act", id: duel.id, turn, move: "switch", target: 0 });
  assert.equal(a.last("duel").duel.turn, turn);
  assert.equal(a.last("duel").duel.mine.findIndex(unit => unit.active), 0);
  a.request({ t: "act", id: duel.id, turn, move: "switch", target: 9 });
  assert.equal(a.last("duel").duel.turn, turn);
  a.request({ t: "act", id: duel.id, turn, move: "switch", target: 1.5 as unknown as number });
  assert.equal(a.last("duel").duel.turn, turn);
  a.request({ t: "act", id: duel.id, turn, move: "switch", target: 2 });
  assert.equal(a.last("duel").duel.mine.findIndex(unit => unit.active), 2);
});

function fightUntilReplaceOrEnd(client: Client) {
  let duel = client.last("duel").duel;
  for (let n = 0; !duel.result && !duel.replacing && n < 80; n++) {
    client.request({ t: "act", id: duel.id, turn: duel.turn, move: "guard" });
    duel = client.last("duel").duel;
  }
  return duel;
}

test("KO send-in waits for a living bench pick", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "8");
  const a = connect("8");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const duel = fightUntilReplaceOrEnd(a);
  assert.equal(duel.replacing, true);
  assert.ok(duel.mine.find(unit => unit.active)!.hp <= 0);
  const living = duel.mine.map((unit, index) => ({ unit, index })).filter(({ unit }) => !unit.active && unit.hp > 0);
  assert.ok(living.length >= 1);
  const pick = living.at(-1)!.index;
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "strike" });
  assert.equal(a.last("duel").duel.replacing, true);
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", target: pick });
  const after = a.last("duel").duel;
  assert.equal(after.replacing, undefined);
  assert.equal(after.mine.findIndex(unit => unit.active), pick);
  assert.ok(after.lines.some(line => /sends out/.test(line)));
});

test("KO send-in timeout uses the next living ally", t => {
  const { directory, connect, tick, wait } = fixture(t);
  partySave(directory, "9");
  const a = connect("9");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const duel = fightUntilReplaceOrEnd(a);
  assert.equal(duel.replacing, true);
  const want = nextLivingIndex(duel.mine);
  wait(WILD_TURN_MS, a);
  const after = a.last("duel").duel;
  assert.equal(after.replacing, undefined);
  assert.equal(after.mine.findIndex(unit => unit.active), want);
});

test("replay records the chosen KO replacement", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "a");
  const a = connect("a");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let duel = fightUntilReplaceOrEnd(a);
  assert.equal(duel.replacing, true);
  const living = duel.mine.map((unit, index) => ({ unit, index })).filter(({ unit }) => !unit.active && unit.hp > 0);
  const pick = living.at(-1)!.index;
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", target: pick });
  duel = a.last("duel").duel;
  for (let n = 0; !duel.result && n < 120; n++) {
    tick();
    if (duel.replacing || (duel.mine.find(unit => unit.active)?.hp ?? 1) <= 0) duel = playAct(a, "switch");
    else duel = playAct(a, "strike");
  }
  assert.ok(duel.result);
  const files = listReplays(join(directory, "replays"));
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  const recorded = replay.turns.find(turn => turn.replacements?.[0] !== undefined && turn.replacements?.[0] !== null);
  assert.ok(recorded);
  assert.equal(recorded!.replacements![0], pick);
  compareHp(replay.hp, resimulate(replay).hp);
});

test("simultaneous friendly KO picks wait for both seats", t => {
  const { directory, connect, tick } = fixture(t);
  partySave(directory, "b");
  partySave(directory, "c");
  const a = connect("b"), b = connect("c");
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const preview = a.last("lineup").lineup;
  a.request({ t: "lock", id: preview.id, slots: [0, 1, 2] });
  b.request({ t: "lock", id: preview.id, slots: [0, 1, 2] });
  let left = a.last("duel").duel;
  let right = b.last("duel").duel;
  for (let n = 0; n < 50 && !left.result && !left.replacing && !right.replacing; n++) {
    a.request({ t: "act", id: left.id, turn: left.turn, move: "strike" });
    b.request({ t: "act", id: right.id, turn: right.turn, move: "strike" });
    left = a.last("duel").duel;
    right = b.last("duel").duel;
  }
  assert.ok(left.replacing || right.replacing);
  if (left.replacing) {
    a.request({ t: "act", id: left.id, turn: left.turn, move: "switch", target: nextLivingIndex(left.mine) });
    left = a.last("duel").duel;
    right = b.last("duel").duel;
    if (right.replacing) {
      assert.equal(left.waiting, true);
      assert.equal(right.replacing, true);
      b.request({ t: "act", id: right.id, turn: right.turn, move: "switch", target: nextLivingIndex(right.mine) });
    }
  } else {
    b.request({ t: "act", id: right.id, turn: right.turn, move: "switch", target: nextLivingIndex(right.mine) });
  }
  left = a.last("duel").duel;
  right = b.last("duel").duel;
  assert.equal(left.replacing, undefined);
  assert.equal(right.replacing, undefined);
  assert.ok(left.mine.find(unit => unit.active)!.hp > 0);
  assert.ok(right.mine.find(unit => unit.active)!.hp > 0);
});

function tileOf(x: number, y: number) {
  const tile = worldTile(x, y);
  return `${tile.x},${tile.y}`;
}

function emptyPage(x: number, y: number) {
  return { x, y, bits: "0".repeat(64) };
}

test("same seed restore keeps explored fog and a different seed starts empty", t => {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const first = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => { first.stop(); rmSync(directory, { recursive: true, force: true }); });
  const connect = (world: ReturnType<typeof createExpedition>, key: string) => {
    const c = new Client();
    world.connect(c);
    c.request({ t: "enter", key: key.repeat(64) });
    return c;
  };
  const tick = (n = 1) => { for (let i = 0; i < n; i++) t.mock.timers.tick(50); };
  const wait = (ms: number) => {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(HEARTBEAT_MS, left);
      t.mock.timers.tick(slice);
      left -= slice;
    }
  };

  const a = connect(first, "d");
  a.request({ t: "choose", name: "Fog", index: 0 });
  tick();
  walkEast(a, tick, 10);
  const walked = a.last("frame").players[0]!;
  const walkedTile = tileOf(walked.x, walked.y);
  a.close();
  wait(RESUME_GRACE_MS);
  tick();
  first.stop();

  const saved = JSON.parse(readFileSync(savePath(directory, "d"), "utf8"));
  assert.equal(saved.discovery[0].seed, "willow-reach");
  assert.ok(saved.discovery[0].pages.length >= 1);
  assert.ok(saved.discovery[0].pages.length <= MAX_DISCOVERY_PAGES);
  assert.ok(!JSON.stringify(saved).includes("d".repeat(64)));

  const same = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => same.stop());
  const restored = connect(same, "d").last("ready").journal.explored ?? [];
  assert.ok(restored.includes(walkedTile), `expected restored fog to include ${walkedTile}`);
  assert.ok(restored.length >= 2);
  same.stop();

  const other = createExpedition({ directory, seed: "jade", battleSeed: () => 42 });
  t.after(() => other.stop());
  const jade = connect(other, "d");
  const jadeReady = jade.last("ready");
  tick();
  const jadeHere = tileOf(jade.last("frame").players[0]!.x, jade.last("frame").players[0]!.y);
  const jadeExplored = jadeReady.journal.explored ?? [];
  const foreign = restored.filter(tile => tile !== jadeHere);
  assert.ok(foreign.length >= 1);
  assert.ok(foreign.every(tile => !jadeExplored.includes(tile)));
  const jadeSaved = JSON.parse(readFileSync(savePath(directory, "d"), "utf8"));
  assert.ok(jadeSaved.discovery.some((region: { seed: string }) => region.seed === "willow-reach"));
  other.stop();
});

test("discovery pages stay within the size cap and oversized client claims are rejected", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [{ seed: 4, element: "FL" as const }];
  const file = savePath(directory, "e");
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Cap", level: 5, xp: 0, team, visited: [], seen: ["FL"],
    discovery: [{
      seed: "willow-reach",
      pages: Array.from({ length: MAX_DISCOVERY_PAGES + 4 }, (_, i) => emptyPage(i, 0)),
    }],
  }));
  const a = connect("e");
  tick();
  const explored = a.last("ready").journal.explored ?? [];
  assert.ok(explored.length <= MAX_DISCOVERY_TILES);
  a.request({
    t: "discover",
    seed: "willow-reach",
    pages: Array.from({ length: MAX_DISCOVERY_PAGES + 1 }, (_, i) => emptyPage(i, 1)),
  });
  assert.match(a.last("notice").line, /rejected/);
  a.close();
  tick();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  const region = saved.discovery.find((entry: { seed: string }) => entry.seed === "willow-reach");
  assert.ok(region.pages.length <= MAX_DISCOVERY_PAGES);

  let book = [] as ReturnType<typeof markWorld>["book"];
  for (let i = 0; i < (MAX_DISCOVERY_PAGES + 3) * 16; i++) {
    book = markWorld(book, "willow-reach", i * 16, 0).book;
  }
  assert.equal(pageCount(book, "willow-reach"), MAX_DISCOVERY_PAGES);
});

test("reloading the same guest restores discovery from the save file", t => {
  const { directory, connect, tick, wait } = fixture(t);
  const a = connect("f");
  a.request({ t: "choose", name: "Reload", index: 1 });
  tick();
  walkEast(a, tick, 8);
  const tile = tileOf(a.last("frame").players[0]!.x, a.last("frame").players[0]!.y);
  a.close();
  wait(RESUME_GRACE_MS);
  tick();
  const saved = JSON.parse(readFileSync(savePath(directory, "f"), "utf8"));
  assert.ok(Array.isArray(saved.discovery));
  const again = connect("f");
  const explored = again.last("ready").journal.explored ?? [];
  assert.ok(explored.includes(tile));
  tick();
  assert.ok((again.last("ready").journal.explored ?? []).includes(tile));
});

const DUEL_TIMEOUT_MS = DUEL_WINDOW_MS + DUEL_BANK_MS;

test("friendly duel publishes both clocks, a 20s window and a 30s bank", t => {
  const { connect, tick } = fixture(t);
  const { a, b } = startFriendly(connect, tick, "1", "2");
  const mine = a.last("duel").duel;
  const theirs = b.last("duel").duel;
  assert.equal(mine.windowSeconds, 20);
  assert.equal(mine.bankSeconds, 30);
  assert.equal(mine.seconds, 50);
  assert.equal(mine.rivalSeconds, 50);
  assert.equal(mine.rivalBankSeconds, 30);
  assert.equal(theirs.seconds, 50);
  assert.equal(theirs.rivalSeconds, 50);
  assert.equal(DUEL_WINDOW_MS, 20_000);
  assert.ok(DUEL_WINDOW_MS >= 15_000 && DUEL_WINDOW_MS <= 20_000);
});

test("locking inside the decision window does not debit the bank", t => {
  const { connect, tick } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "3", "4");
  a.request({ t: "act", id, turn: 0, move: "strike" });
  b.request({ t: "act", id, turn: 0, move: "guard" });
  assert.equal(a.last("duel").duel.turn, 1);
  assert.equal(a.last("duel").duel.bankSeconds, 30);
  assert.equal(b.last("duel").duel.bankSeconds, 30);
});

test("unequal remaining banks produce unequal deadlines on the next turn", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "5", "6");
  a.request({ t: "act", id, turn: 0, move: "strike" });
  wait(DUEL_WINDOW_MS + 5_000, a, b);
  b.request({ t: "preview", id, turn: 0, move: "strike" });
  assert.equal(a.last("duel").duel.turn, 0);
  assert.equal(b.last("duel").duel.windowSeconds, 0);
  assert.ok((b.last("duel").duel.bankSeconds ?? 0) <= 25);
  b.request({ t: "act", id, turn: 0, move: "guard" });
  const left = a.last("duel").duel;
  const right = b.last("duel").duel;
  assert.equal(left.turn, 1);
  assert.equal(left.bankSeconds, 30);
  assert.equal(right.bankSeconds, 25);
  assert.ok(left.seconds > right.seconds);
  assert.equal(left.rivalSeconds, right.seconds);
  assert.equal(right.rivalSeconds, left.seconds);
  assert.equal(left.rivalBankSeconds, 25);
  assert.equal(right.rivalBankSeconds, 30);
});

test("exact-boundary submit is accepted one millisecond before the deadline", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "7", "8");
  a.request({ t: "act", id, turn: 0, move: "strike" });
  wait(DUEL_TIMEOUT_MS - 1, a, b);
  b.request({ t: "act", id, turn: 0, move: "guard" });
  assert.equal(b.last("duel").duel.turn, 1);
  assert.deepEqual(a.last("duel").duel.last, ["strike", "guard"]);
});

test("exact-boundary submit at the deadline is rejected and defaults to strike", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "9", "a");
  a.request({ t: "act", id, turn: 0, move: "guard" });
  wait(DUEL_TIMEOUT_MS, a, b);
  b.request({ t: "act", id, turn: 0, move: "setup" });
  assert.equal(a.last("duel").duel.turn, 1);
  assert.deepEqual(a.last("duel").duel.last, ["guard", "strike"]);
});

test("timeout still defaults missing friendly actions to strike", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b } = startFriendly(connect, tick, "b", "c");
  wait(DUEL_TIMEOUT_MS, a, b);
  assert.equal(a.last("duel").duel.turn, 1);
  assert.deepEqual(a.last("duel").duel.last, ["strike", "strike"]);
});

test("first disconnect pauses window and bank drain once", t => {
  const { connect, tick, wait } = fixture(t);
  const { a, b, id } = startFriendly(connect, tick, "d", "e");
  wait(DUEL_WINDOW_MS + 2_000, a, b);
  a.request({ t: "preview", id, turn: 0, move: "strike" });
  const before = a.last("duel").duel;
  assert.equal(before.windowSeconds, 0);
  assert.ok((before.bankSeconds ?? 0) <= 28 && (before.bankSeconds ?? 0) >= 27);
  b.close();
  assert.equal(a.last("duel").duel.paused, true);
  const pausedSeconds = a.last("duel").duel.seconds;
  const pausedBank = a.last("duel").duel.bankSeconds;
  wait(16_000, a);
  assert.equal(a.last("duel").duel.turn, 0);
  assert.equal(a.last("duel").duel.paused, true);
  assert.equal(a.last("duel").duel.seconds, pausedSeconds);
  assert.equal(a.last("duel").duel.bankSeconds, pausedBank);
  const resumed = connect("e");
  assert.equal(resumed.last("duel").duel.id, id);
  assert.equal(resumed.last("duel").duel.paused, undefined);
  assert.equal(resumed.last("duel").duel.seconds, pausedSeconds);
  assert.equal(resumed.last("duel").duel.bankSeconds, pausedBank);
});

function walkToward(client: Client, tick: (n?: number) => void, x: number, y: number, limit = 500) {
  for (let i = 0; i < limit; i++) {
    const me = client.last("frame").players[0]!;
    const dx = x - me.x, dy = y - me.y;
    if (Math.hypot(dx, dy) < 2.4) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      return;
    }
    client.request({ t: "walk", x: dx, y: dy });
    tick();
    if (i % 16 === 15) client.request({ t: "heartbeat" });
  }
  const me = client.last("frame").players[0]!;
  assert.fail(`did not reach ${x},${y} from ${me.x},${me.y}`);
}

function dryPath(seed: string, from: { x: number; y: number }, to: { x: number; y: number }) {
  const key = (t: { x: number; y: number }) => `${t.x},${t.y}`;
  const queue = [from];
  const came = new Map<string, string>();
  const seen = new Set([key(from)]);
  let head = 0;
  while (head < queue.length) {
    const node = queue[head++]!;
    if (node.x === to.x && node.y === to.y) {
      const tiles = [to];
      let cur = key(to);
      while (cur !== key(from)) {
        const prev = came.get(cur)!;
        const comma = prev.indexOf(",");
        tiles.push({ x: Number(prev.slice(0, comma)), y: Number(prev.slice(comma + 1)) });
        cur = prev;
      }
      return tiles.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const next = { x: node.x + dx, y: node.y + dy };
      const id = key(next);
      if (seen.has(id) || !drySurfaceAt(seed, next.x, next.y)) continue;
      if (Math.abs(next.x - from.x) > 48 || Math.abs(next.y - from.y) > 48) continue;
      seen.add(id);
      came.set(id, key(node));
      queue.push(next);
    }
  }
  return undefined;
}

function crossingNearCamp(seed: string) {
  const camp = fieldStations(seed)[0]!.camp;
  for (const tile of bridgeTiles(seed)) {
    const axis = bridgeAxis(seed, tile.x, tile.y) ?? "ew";
    const dirs = axis === "ns" ? [[0, -1], [0, 1]] as const : [[-1, 0], [1, 0]] as const;
    const banks = [];
    for (const [dx, dy] of dirs) {
      let x = tile.x, y = tile.y;
      for (let i = 0; i < 10; i++) {
        x += dx; y += dy;
        if (!bridgeAt(seed, x, y)) {
          if (drySurfaceAt(seed, x, y)) banks.push({ x, y });
          break;
        }
      }
    }
    if (banks.length !== 2) continue;
    const pathA = dryPath(seed, camp, banks[0]!);
    const pathB = dryPath(seed, camp, banks[1]!);
    if (pathA && pathB) return { tile, banks, pathA, pathB };
  }
  return undefined;
}

test("bridges stay dry from both banks and refuse swimming meets", t => {
  const seed = "willow-reach";
  const crossing = crossingNearCamp(seed);
  assert.ok(crossing, "expected a camp-reachable bridge with two banks");
  const { connect, tick } = fixture(t);
  const a = connect("9");
  a.request({ t: "choose", name: "Deck", index: 0 });
  tick();
  let refused = false;

  const enter = (bank: { x: number; y: number }) => {
    const start = a.last("frame").players[0]!;
    const here = { x: Math.floor(start.x / 16), y: Math.floor(start.y / 16) };
    const path = dryPath(seed, here, bank);
    assert.ok(path, `no dry path from ${here.x},${here.y} to bank ${bank.x},${bank.y}`);
    for (const tile of path) {
      const at = tileCenter(tile.x, tile.y);
      walkToward(a, tick, at.x, at.y);
    }
    const deck = tileCenter(crossing.tile.x, crossing.tile.y);
    walkToward(a, tick, deck.x, deck.y);
    const frame = a.last("frame");
    const me = frame.players[0]!;
    assert.equal(bridgeAt(seed, Math.floor(me.x / 16), Math.floor(me.y / 16)), true);
    assert.equal(frame.swimming, false);
    assert.equal(frame.shore, false);
    const tide = frame.wilds?.find(w => w.element === "AQ" && Math.hypot(w.x - me.x, w.y - me.y) <= REACH);
    if (tide) {
      a.request({ t: "meet", id: tide.id });
      assert.equal(a.last("notice").line, "Meet it in its own habitat.");
      assert.ok(!a.events.some(e => e.t === "duel"));
      refused = true;
    }
  };

  enter(crossing.banks[0]!);
  enter(crossing.banks[1]!);
  assert.equal(refused, true, "expected a nearby Tide to refuse a dry bridge meet");
});

function writeRoster(directory: string, key: string, size: number) {
  const team = Array.from({ length: size }, (_, i) => ({ seed: i + 1, element: "MI" as const }));
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({
    name: key === "1" ? "Pike" : "Reed", team, level: 5, xp: 0, visited: [], seen: ["MI"],
  }));
}

test("team preview shows six candidates with stats, resistance and loadout before turn 1", t => {
  const { directory, connect, tick } = fixture(t);
  writeRoster(directory, "1", 6);
  writeRoster(directory, "2", 6);
  const a = connect("1"), b = connect("2");
  tick();
  a.request({
    t: "loadout", index: 0, preset: "custom",
    moves: [
      { move_id: "slam.preview", template_id: "expedition.physical.slam", display_title: "Slam" },
      { move_id: "brace.preview", template_id: "expedition.guard.brace", display_title: "Brace" },
    ],
  });
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  assert.ok(!a.events.some(e => e.t === "duel"));
  const preview = a.last("lineup").lineup;
  assert.equal(preview.mine.length, TEAM_PREVIEW_SIZE);
  assert.equal(preview.theirs.length, TEAM_PREVIEW_SIZE);
  assert.equal(b.last("lineup").lineup.mine.length, TEAM_PREVIEW_SIZE);
  for (const unit of [...preview.mine, ...preview.theirs]) {
    assert.equal(typeof unit.maxHp, "number");
    assert.equal(typeof unit.atk, "number");
    assert.ok(Array.isArray(unit.resistance));
    assert.ok(unit.resistance.includes("poison"));
    assert.ok(unit.loadout);
    assert.equal(unit.level, 5);
  }
  assert.equal(preview.mine[0]!.loadout.preset, "custom");
  assert.equal(preview.ruleset, RULESET_ID);
  a.request({ t: "act", id: preview.id, turn: 0, move: "strike" });
  assert.ok(!a.events.some(e => e.t === "duel"));
  a.request({ t: "lock", id: preview.id, slots: [0, 1, 2] });
  b.request({ t: "lock", id: preview.id, slots: [2, 1, 0] });
  const duel = a.last("duel").duel;
  assert.equal(duel.turn, 0);
  assert.equal(duel.mine.length, 3);
  assert.deepEqual(duel.last, []);
});

test("short rosters still open a team preview", t => {
  const { connect, tick } = fixture(t);
  const a = connect("3"), b = connect("4");
  for (const c of [a, b]) c.request({ t: "choose", name: "Ash", index: 0 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  assert.equal(a.last("lineup").lineup.mine.length, 1);
  assert.equal(a.last("lineup").lineup.theirs.length, 1);
  assert.ok(!a.events.some(e => e.t === "duel"));
  lockShortLineup(a, b);
  assert.equal(a.last("duel").duel.turn, 0);
  assert.equal(a.last("duel").duel.mine.length, 1);
});

test("declining a team preview cancels before any turn", t => {
  const { connect, tick } = fixture(t);
  const a = connect("5"), b = connect("6");
  for (const c of [a, b]) c.request({ t: "choose", name: "Ash", index: 0 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const id = a.last("lineup").lineup.id;
  b.request({ t: "decline", id });
  assert.match(a.last("lineup").lineup.result!, /declined|No turn/);
  assert.ok(!a.events.some(e => e.t === "duel"));
  assert.ok(!b.events.some(e => e.t === "duel"));
  tick();
  assert.equal(a.last("frame").players.find(p => p.id === a.last("ready").id)!.busy, false);
});

test("team preview timeout cancels before any turn", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("7"), b = connect("8");
  for (const c of [a, b]) c.request({ t: "choose", name: "Ash", index: 0 });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  assert.ok(a.last("lineup").lineup.id);
  wait(PREVIEW_MS, a, b);
  tick();
  assert.match(a.last("lineup").lineup.result!, /timed out/);
  assert.ok(!a.events.some(e => e.t === "duel"));
  assert.ok(!b.events.some(e => e.t === "duel"));
});


function writeMixedRoster(directory: string, key: string, size: number) {
  const kinds = ["MI", "AQ", "FL", "GA", "CY", "TH", "LU", "MI"] as const;
  const team = Array.from({ length: size }, (_, i) => ({ seed: i + 11, element: kinds[i % kinds.length]! }));
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({
    name: key.toUpperCase(), team, level: 5, xp: 0, visited: [], seen: ["MI"],
  }));
  return team;
}

test("bring three locks stay private until both seats confirm", t => {
  const { directory, connect, tick } = fixture(t);
  writeMixedRoster(directory, "1", 6);
  writeMixedRoster(directory, "2", 6);
  const a = connect("1"), b = connect("2");
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const id = a.last("lineup").lineup.id;
  assert.equal(a.last("lineup").lineup.bring, 3);
  a.request({ t: "lock", id, slots: [4, 1, 0] });
  const locked = a.last("lineup").lineup;
  const rival = b.last("lineup").lineup;
  assert.deepEqual(locked.mineSlots, [4, 1, 0]);
  assert.equal(locked.locked, true);
  assert.equal(rival.rivalLocked, true);
  assert.equal(rival.mineSlots, undefined);
  assert.equal(rival.revealed, undefined);
  assert.equal(locked.revealed, undefined);
  assert.ok(!JSON.stringify(rival).includes("[4,1,0]"));
  assert.ok(!a.events.some(e => e.t === "duel"));
  b.request({ t: "lock", id, slots: [5, 3, 2] });
  assert.deepEqual(a.last("lineup").lineup.revealed, { mine: [4, 1, 0], theirs: [5, 3, 2] });
  assert.deepEqual(b.last("lineup").lineup.revealed, { mine: [5, 3, 2], theirs: [4, 1, 0] });
  const duel = a.last("duel").duel;
  assert.equal(duel.mine.length, 3);
  assert.deepEqual(duel.mine.map(unit => unit.element), ["CY", "AQ", "MI"]);
  assert.deepEqual(a.last("duel").duel.theirs.map(unit => unit.element), ["TH", "GA", "FL"]);
});

test("host rejects duplicate and unowned bring-three choices", t => {
  const { directory, connect, tick } = fixture(t);
  writeMixedRoster(directory, "3", 8);
  writeMixedRoster(directory, "4", 8);
  const a = connect("3"), b = connect("4");
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const preview = a.last("lineup").lineup;
  assert.equal(preview.mine.length, TEAM_PREVIEW_SIZE);
  a.request({ t: "lock", id: preview.id, slots: [0, 0, 1] });
  assert.match(a.last("notice").line, /distinct owned/);
  a.request({ t: "lock", id: preview.id, slots: [0, 1, 6] });
  assert.match(a.last("notice").line, /distinct owned/);
  a.request({ t: "lock", id: preview.id, slots: [0, 1] });
  assert.match(a.last("notice").line, /distinct owned/);
  assert.equal(a.last("lineup").lineup.locked, undefined);
  assert.ok(!a.events.some(e => e.t === "duel"));
  a.request({ t: "lock", id: preview.id, slots: [2, 0, 5] });
  assert.deepEqual(a.last("lineup").lineup.mineSlots, [2, 0, 5]);
});

test("short friendly rosters bring fewer than three and keep order choice", t => {
  const { directory, connect, tick } = fixture(t);
  writeMixedRoster(directory, "5", 2);
  writeMixedRoster(directory, "6", 2);
  const a = connect("5"), b = connect("6");
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const preview = a.last("lineup").lineup;
  assert.equal(preview.bring, 2);
  assert.equal(preview.mine.length, 2);
  a.request({ t: "ready", id: preview.id });
  b.request({ t: "lock", id: preview.id, slots: [1, 0] });
  const duel = a.last("duel").duel;
  assert.equal(duel.mine.length, 2);
  assert.equal(duel.theirs.length, 2);
  assert.deepEqual(duel.mine.map(unit => unit.element), ["MI", "AQ"]);
  assert.deepEqual(duel.theirs.map(unit => unit.element), ["AQ", "MI"]);
});
