import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { COLLECTION_SIZE, HEARTBEAT_MS, PRESENCE_TIMEOUT_MS, RESUME_GRACE_MS, habitats, WATER, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { ecology, inspect } from "./src/ecology.js";
import { ELEMENTS, typeMultiplier } from "./src/arcadeBattle.js";
import { pulseArea, pulseResponse } from "./src/arcadePhysics.js";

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

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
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
      const sightings = map.survey(camp, level);
      assert.deepEqual(ecology(seed).survey(camp, level), sightings);
      for (const w of sightings) {
        assert.ok(habitats[map.biomeAt(w)]!.kinds.includes(w.element));
        assert.ok(w.level >= 1 && w.level <= 100 && Math.abs(w.level - level) <= 1);
        assert.equal(w.element === "Tide", map.biomeAt(w) === WATER);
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
  assert.deepEqual(duel.mine, [{ ...options[2], active: true }]);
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
  assert.equal(duel.theirs[0]!.element, "Tide");
  walk(); tick(5);
  assert.equal(a.last("frame").players[0]!.x, 22);
  wait(120_000, a);
  assert.match(a.last("duel").duel.result!, /wandered/);
  walk(); tick(7); walk(); tick(7);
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
  wait(25_000, a, b);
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
  const team = [1,2,3].map(seed => ({ seed, element: "Stone" as const }));
  const file = join(directory, createHash("sha256").update("e".repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 99, visited: [], seen: ["Stone"] }));
  const a = connect("e");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  const foe = duel.theirs[0]!;
  for (let n = 0; !duel.result && n < 25; n++) {
    a.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    duel = a.last("duel").duel;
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
  const team = [{ seed: 11, element: "Ember" as const }];
  const file = savePath(directory, "1");
  writeFileSync(file, JSON.stringify({ name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["Ember"] }));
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
  assert.deepEqual(saved.team, team);
  assert.deepEqual(saved.seen, ["Ember"]);
  a.close();
  const again = connect("1").last("ready");
  assert.equal(again.journal.name, "Fern");
  assert.deepEqual(again.journal.roster, [inspect(team[0]!, 5)]);
});

test("a 30-member roster round-trips through version 1", t => {
  const { directory, connect, tick } = fixture(t);
  const team = Array.from({ length: COLLECTION_SIZE }, (_, i) => ({
    seed: i + 1, element: (i % 2 ? "Tide" : "Stone") as "Tide" | "Stone",
  }));
  const file = savePath(directory, "2");
  writeFileSync(file, JSON.stringify({
    version: 1, name: "Rowan", level: 12, xp: 4, team, visited: ["neutral_arena"], seen: ["Stone", "Tide"],
  }));
  const a = connect("2");
  const ready = a.last("ready");
  assert.equal(ready.journal.roster.length, COLLECTION_SIZE);
  assert.deepEqual(ready.journal.roster, team.map(i => inspect(i, 12)));
  tick();
  a.close();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.team, team);
  const again = connect("2").last("ready");
  assert.equal(again.journal.level, 12);
  assert.equal(again.journal.xp, 4);
  assert.deepEqual(again.journal.roster, team.map(i => inspect(i, 12)));
});

test("future save versions are rejected and the original bytes stay unchanged", t => {
  const { directory, connect } = fixture(t);
  const file = savePath(directory, "3");
  const original = JSON.stringify({
    version: 2, name: "Ivy", level: 5, xp: 0,
    team: [{ seed: 3, element: "Bloom" }], visited: [], seen: ["Bloom"],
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
  const team = [1, 2, 3].map(seed => ({ seed, element: "Stone" as const }));
  const file = savePath(directory, "e");
  writeFileSync(file, JSON.stringify({ name: "Vee", team, level: 5, xp: 99, visited: [], seen: ["Stone"] }));
  const a = connect("e");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  let { duel } = a.last("duel");
  for (let n = 0; !duel.result && n < 25; n++) {
    a.request({ t: "act", id: duel.id, turn: duel.turn, move: n % 2 ? "setup" : "strike" });
    duel = a.last("duel").duel;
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
