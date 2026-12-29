// C14 — private station garden. Under/overwatering, bounded offline growth.
// Run from apps/gameserver: node --import tsx --test test-homestead.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  HEARTBEAT_MS, RESUME_GRACE_MS,
  type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { ecology } from "./src/ecology.js";
import {
  DECAY_PER_MINUTE, GROWTH_MAX, GROWTH_PER_MINUTE, HOMESTEAD_PAID_SPEEDUPS,
  MINUTE_MS, MOISTURE_DRY, MOISTURE_WET, OFFLINE_CAP_MS, START_MOISTURE, WATER_AMOUNT,
  advanceHomestead, emptyHomestead, harvestHomestead, healthyMs, moistureBand,
  readHomestead, viewHomestead, waterHomestead,
} from "./src/homestead.js";
import { migrate, serialize } from "./src/save.js";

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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-homestead-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  let world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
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
  function restart() {
    world.stop();
    world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  }
  return { directory, connect, tick, wait, restart };
}

function savePath(directory: string, key: string) {
  return join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
}

function walkToStation(client: Client, tick: (n?: number) => void, wait: (ms: number, ...c: Client[]) => void) {
  const map = ecology("willow-reach");
  const station = map.station(5);
  for (let i = 0; i < 120; i++) {
    tick();
    const me = client.last("frame").players[0]!;
    const dx = station.x - me.x, dy = station.y - me.y;
    if (Math.hypot(dx, dy) <= 40) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      return;
    }
    if (client.last("frame").biome === "deep_ocean_trench" || client.last("frame").shore) {
      client.request({ t: "swim" });
    }
    client.request({ t: "walk", x: dx, y: dy });
    wait(350, client);
  }
  const me = client.last("frame").players[0]!;
  assert.ok(Math.hypot(station.x - me.x, station.y - me.y) <= 48, "reached the field station");
}

test("healthy soil grows with elapsed host time", () => {
  const start = emptyHomestead(1_000);
  const grown = advanceHomestead(start, 1_000 + 2 * MINUTE_MS);
  assert.equal(moistureBand(start.moisture), "healthy");
  assert.equal(grown.moisture, START_MOISTURE - 2 * DECAY_PER_MINUTE);
  assert.equal(grown.growth, 2 * GROWTH_PER_MINUTE);
  assert.equal(grown.updatedAt, 1_000 + 2 * MINUTE_MS);
});

test("underwatering stalls growth once soil is dry", () => {
  const dry = { ...emptyHomestead(1_000), moisture: MOISTURE_DRY - 5 };
  assert.equal(moistureBand(dry.moisture), "dry");
  const later = advanceHomestead(dry, 1_000 + 5 * MINUTE_MS);
  assert.equal(later.growth, 0);
  assert.ok(later.moisture < dry.moisture);

  const drying = emptyHomestead(1_000);
  const afterDry = advanceHomestead(drying, 1_000 + 10 * MINUTE_MS);
  const healthyMinutes = (START_MOISTURE - MOISTURE_DRY) / DECAY_PER_MINUTE;
  assert.equal(afterDry.growth, healthyMinutes * GROWTH_PER_MINUTE);
  assert.ok(afterDry.moisture < MOISTURE_DRY);
  const stalled = advanceHomestead(afterDry, afterDry.updatedAt + 5 * MINUTE_MS);
  assert.equal(stalled.growth, afterDry.growth);
});

test("overwatering stalls growth until soil drains into the healthy band", () => {
  const soaked = waterHomestead(waterHomestead(emptyHomestead(1_000), 1_000), 1_000);
  assert.ok(soaked.moisture > MOISTURE_WET);
  assert.equal(moistureBand(soaked.moisture), "wet");
  const stillWet = advanceHomestead(soaked, 1_000 + MINUTE_MS);
  assert.equal(stillWet.growth, 0);
  assert.ok(stillWet.moisture > MOISTURE_WET);

  const drainMs = ((soaked.moisture - MOISTURE_WET) / DECAY_PER_MINUTE) * MINUTE_MS;
  const drained = advanceHomestead(soaked, 1_000 + drainMs + 2 * MINUTE_MS);
  assert.equal(drained.growth, 2 * GROWTH_PER_MINUTE);
  assert.equal(healthyMs(soaked.moisture, drainMs), 0);
});

test("offline elapsed time is bounded and leftover absence is discarded", () => {
  const start = emptyHomestead(1_000);
  const capped = advanceHomestead(start, 1_000 + OFFLINE_CAP_MS);
  const overdue = advanceHomestead(start, 1_000 + 6 * 60 * MINUTE_MS);
  assert.equal(overdue.growth, capped.growth);
  assert.equal(overdue.moisture, capped.moisture);
  assert.equal(overdue.updatedAt, 1_000 + 6 * 60 * MINUTE_MS);
  const healthyCap = healthyMs(START_MOISTURE, OFFLINE_CAP_MS) * (GROWTH_PER_MINUTE / MINUTE_MS);
  assert.equal(capped.growth, healthyCap);
  assert.ok(capped.growth < GROWTH_MAX);
  assert.equal(HOMESTEAD_PAID_SPEEDUPS, false);
});

test("watering raises moisture and harvest grants cosmetic dye once ripe", () => {
  const watered = waterHomestead(emptyHomestead(5_000), 5_000);
  assert.equal(watered.moisture, START_MOISTURE + WATER_AMOUNT);
  const ripe = { ...emptyHomestead(5_000), growth: GROWTH_MAX, moisture: 55 };
  const picked = harvestHomestead(ripe, 5_000);
  assert.equal(picked.gained, true);
  assert.equal(picked.homestead.dye, 1);
  assert.equal(picked.homestead.growth, 0);
  assert.equal(picked.homestead.moisture, START_MOISTURE);
  const early = harvestHomestead(emptyHomestead(5_000), 5_000);
  assert.equal(early.gained, false);
  assert.equal(early.homestead.dye, 0);
});

test("missing homestead migrates onto a seedling and malformed gardens sanitize", () => {
  const team = [{ seed: 11, element: "Ember" as const }];
  const migrated = migrate({ name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["Ember"] });
  assert.deepEqual(migrated.homestead, emptyHomestead());
  const written = JSON.parse(serialize(migrated));
  assert.equal(written.homestead.moisture, START_MOISTURE);
  const cleaned = readHomestead({ moisture: 140, growth: -3, dye: 2.8, updatedAt: 9 });
  assert.equal(cleaned.moisture, 100);
  assert.equal(cleaned.growth, 0);
  assert.equal(cleaned.dye, 2);
  const view = viewHomestead(emptyHomestead(10), 10);
  assert.equal(view.plant, "Station reed");
  assert.equal(view.dry, false);
});

test("garden actions stay at the station and a speedup does not grow the plant", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Fern", index: 1 });
  tick();
  a.request({ t: "garden", action: "water" });
  assert.match(a.last("notice").line, /station/i);
  a.emit("message", Buffer.from(JSON.stringify({ t: "garden", action: "speedup" })));
  assert.match(a.last("notice").line, /time and care/i);
  walkToStation(a, tick, wait);
  a.request({ t: "garden", action: "water" });
  const watered = a.last("journal").journal.homestead;
  assert.ok(watered);
  assert.ok(watered.moisture > START_MOISTURE);
  a.emit("message", Buffer.from(JSON.stringify({ t: "garden", action: "speedup" })));
  assert.match(a.last("notice").line, /time and care/i);
  assert.ok(watered.growth < GROWTH_MAX);
  assert.equal(a.last("journal").journal.homestead?.growth, watered.growth);
});

test("offline return applies bounded growth from the save clock", t => {
  const { directory, connect, tick, wait, restart } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Fern", index: 1 });
  tick();
  walkToStation(a, tick, wait);
  a.request({ t: "garden", action: "water" });
  const watered = a.last("journal").journal.homestead!;
  a.close();
  wait(RESUME_GRACE_MS + 50);
  const saved = JSON.parse(readFileSync(savePath(directory, "b"), "utf8"));
  assert.ok(saved.homestead);
  restart();
  t.mock.timers.tick(4 * MINUTE_MS);
  const again = connect("b");
  const returned = again.last("ready").journal.homestead!;
  assert.ok(returned.growth > watered.growth);
  const cappedWorld = advanceHomestead(
    { ...saved.homestead, updatedAt: saved.homestead.updatedAt },
    saved.homestead.updatedAt + 6 * 60 * MINUTE_MS,
  );
  const twenty = advanceHomestead(saved.homestead, saved.homestead.updatedAt + OFFLINE_CAP_MS);
  assert.equal(cappedWorld.growth, twenty.growth);
});

test("old saves without a garden still load", t => {
  const { directory, connect, tick } = fixture(t);
  const file = savePath(directory, "c");
  writeFileSync(file, JSON.stringify({
    name: "Fern", level: 5, xp: 0,
    team: [{ seed: 11, element: "Ember" }],
    visited: [], seen: ["Ember"],
  }));
  const a = connect("c");
  assert.equal(a.last("ready").journal.homestead?.plant, "Station reed");
  tick();
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.homestead.planted, true);
});
