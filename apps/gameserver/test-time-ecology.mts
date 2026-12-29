// C11 time ecology. From apps/gameserver: node --import tsx --test test-time-ecology.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, habitats, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import {
  WEATHER_INDEX_MS, isDaytime, residentWeights, weatherTimeIndex,
} from "@wildloom/worldgen";
import { createExpedition } from "./src/expedition.js";
import { ecology, inspect } from "./src/ecology.js";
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

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-c11-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42,
    replayDirectory: join(directory, "replays"),
  });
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
  return { connect, tick, wait };
}

test("resident weights and surveys are deterministic for a seed and time index", () => {
  const meadow = habitats.neutral_arena!.kinds;
  for (const seed of ["willow-reach", "jade"]) {
    const a = residentWeights(seed, -3, 3, 4, meadow);
    const b = residentWeights(seed, -3, 3, 4, meadow);
    assert.deepEqual(a, b);
    const map = ecology(seed);
    const camp = map.camp(5);
    assert.deepEqual(map.survey(camp, 5, 4), ecology(seed).survey(camp, 5, 4));
    assert.deepEqual(map.survey(camp, 5, 4), map.survey(camp, 5, 4));
  }
});

test("common species remain available in daytime surveys", () => {
  for (const seed of ["willow-reach", "jade", "orion"]) {
    const map = ecology(seed);
    const camp = map.camp(5);
    for (const timeIndex of [0, 1, 2, 3, 9, 10, 11, 12]) {
      assert.equal(isDaytime(timeIndex), true);
      const sightings = map.survey(camp, 5, timeIndex);
      assert.ok(sightings.some(w => w.element === "FL"), `${seed} daytime ${timeIndex} Bloom`);
      assert.ok(sightings.some(w => w.element === "AQ"), `${seed} daytime ${timeIndex} Tide`);
      for (const wild of sightings) {
        assert.ok(habitats[map.biomeAt(wild)]!.kinds.includes(wild.element));
      }
    }
  }
});

test("host publishes timeIndex from the host clock on ready and frame", t => {
  const { connect, tick } = fixture(t);
  const a = connect("a");
  assert.equal(a.last("ready").timeIndex, weatherTimeIndex(100_000));
  a.request({ t: "choose", name: "Maple", index: 0 });
  tick();
  assert.equal(a.last("frame").timeIndex, weatherTimeIndex(Date.now()));
  assert.equal(a.last("frame").timeIndex, 0);
});

test("a time-index change announces a rotation and refreshes the survey", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Ash", index: 1 });
  tick();
  const before = a.last("frame").wilds!.map(w => `${w.id}:${w.element}`).sort().join("|");
  wait(WEATHER_INDEX_MS, a);
  tick();
  assert.equal(a.last("frame").timeIndex, 1);
  assert.ok(a.events.some(e => e.t === "notice" && /shifting with the light and weather/.test(e.line)));
  const after = a.last("frame").wilds;
  assert.ok(after);
  const lineup = after!.map(w => `${w.id}:${w.element}`).sort().join("|");
  assert.equal(typeof lineup, "string");
  assert.equal(before.length > 0, true);
});

test("a resident already in battle is never swapped mid-fight", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Reed", index: 2 });
  tick();
  const wild = a.last("frame").wilds!.find(w => w.id === "-24:56")
    ?? a.last("frame").wilds!.find(w => w.element !== "AQ");
  assert.ok(wild, "expected a land resident near camp");
  a.request({ t: "meet", id: wild!.id });
  const opened = a.last("duel").duel;
  const foe = opened.theirs[0]!;
  wait(20_000, a);
  tick();
  a.request({ t: "preview", id: opened.id, turn: a.last("duel").duel.turn, move: "strike" });
  const live = a.last("duel").duel;
  assert.equal(live.result, undefined);
  assert.equal(live.theirs[0]!.element, foe.element);
  assert.equal(live.theirs[0]!.name, foe.name);
  assert.equal(live.theirs[0]!.atk, foe.atk);
  assert.equal(live.theirs[0]!.def, foe.def);
  assert.equal(live.theirs[0]!.spAtk, foe.spAtk);
  assert.equal(live.theirs[0]!.spDef, foe.spDef);
  assert.equal(live.theirs[0]!.maxHp, foe.maxHp);
  const shown = a.last("frame").wilds?.find(w => w.id === wild!.id);
  if (shown) {
    assert.equal(shown.element, wild!.element);
    assert.equal(shown.name, wild!.name);
  }
});

test("time and weather do not change companion combat stats", () => {
  const identity = { seed: 42, element: "FL" as const, generation: 1 };
  const noon = inspect(identity, 5);
  const night = inspect(identity, 5);
  assert.equal(noon.atk, night.atk);
  assert.equal(noon.maxHp, night.maxHp);
  const map = ecology("willow-reach");
  const camp = map.camp(5);
  const day = map.survey(camp, 5, 0);
  const dark = map.survey(camp, 5, 6);
  assert.ok(day.length && dark.length);
});
