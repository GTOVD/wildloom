import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { habitats, WATER, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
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
  return { directory, connect, tick };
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
  const { connect, tick } = fixture(t);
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
  t.mock.timers.tick(120_000);
  assert.match(a.last("duel").duel.result!, /wandered/);
  walk(); tick(7); walk(); tick(7);
  assert.equal(a.last("frame").swimming, false);
  assert.notEqual(a.last("frame").biome, WATER);
});

test("duels require consent, bind turn IDs, resolve second-player-first input and clean up on disconnect", t => {
  const { connect, tick } = fixture(t);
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
  t.mock.timers.tick(25_000);
  assert.equal(a.last("duel").duel.turn, 2);
  b.close();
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
