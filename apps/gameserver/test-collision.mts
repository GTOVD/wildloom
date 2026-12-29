// C04 trunk collision. From apps/gameserver: node --import tsx --test test-collision.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { REACH, WATER, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import {
  CAMP_BANDS, TRUNK_COLLISION_LIVE, WALKER_RADIUS, auditCampWalk, canMeetFromCamp,
  createScenery, createWorld, findCampTile, worldBiomeAt,
} from "@wildloom/worldgen";
import { createExpedition } from "./src/expedition.js";
import { ecology } from "./src/ecology.js";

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

function fixture(t: TestContext, trunkCollision?: boolean) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-c04-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({
    directory, seed: "willow-reach", battleSeed: () => 42, trunkCollision,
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
  return { connect, tick };
}

function nearestTrunk(seed: string, origin: { x: number; y: number }) {
  const scenery = createScenery(seed);
  const tx = Math.floor(origin.x / 16), ty = Math.floor(origin.y / 16);
  let best: { x: number; y: number; radius: number } | undefined;
  for (let y = ty - 12; y <= ty + 12; y++) {
    for (let x = tx - 12; x <= tx + 12; x++) {
      const trunk = scenery.trunkAt(x, y);
      if (!trunk) continue;
      if (!best || Math.hypot(trunk.x - origin.x, trunk.y - origin.y) < Math.hypot(best.x - origin.x, best.y - origin.y)) {
        best = trunk;
      }
    }
  }
  return best;
}

test("live trunk collision is enabled after the 100-seed audit", () => {
  assert.equal(TRUNK_COLLISION_LIVE, true);
});

test("forced host collision slides along trunks and never occupies a trunk base", t => {
  const { connect, tick } = fixture(t, true);
  const scenery = createScenery("willow-reach");
  const a = connect("c");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  const start = a.last("frame").players[0]!;
  assert.equal(scenery.blocked(start.x, start.y, WALKER_RADIUS), false);
  const trunk = nearestTrunk("willow-reach", start);
  assert.ok(trunk, "expected a trunk near the willow-reach landing");
  for (let i = 0; i < 40; i++) {
    const me = a.last("frame").players[0]!;
    a.request({ t: "walk", x: trunk!.x - me.x, y: trunk!.y - me.y });
    tick();
    a.request({ t: "heartbeat" });
    const next = a.last("frame").players[0]!;
    assert.equal(
      scenery.blocked(next.x, next.y, WALKER_RADIUS),
      false,
      `occupied trunk at ${next.x},${next.y}`,
    );
  }
  const end = a.last("frame").players[0]!;
  assert.ok(Math.hypot(end.x - start.x, end.y - start.y) > 4, "walker should still move while sliding");
  assert.ok(Math.hypot(end.x - trunk!.x, end.y - trunk!.y) >= trunk!.radius + WALKER_RADIUS - 0.05);
});

test("default host sliding keeps the walker off trunk bases", t => {
  const { connect, tick } = fixture(t);
  const scenery = createScenery("willow-reach");
  const a = connect("e");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  const start = a.last("frame").players[0]!;
  const trunk = nearestTrunk("willow-reach", start);
  assert.ok(trunk, "expected a trunk near the willow-reach landing");
  for (let i = 0; i < 24; i++) {
    const me = a.last("frame").players[0]!;
    a.request({ t: "walk", x: trunk!.x - me.x, y: trunk!.y - me.y });
    tick();
    a.request({ t: "heartbeat" });
    const next = a.last("frame").players[0]!;
    assert.equal(scenery.blocked(next.x, next.y, WALKER_RADIUS), false);
  }
});

test("collision-on willow-reach landing can still walk east to the shore", t => {
  const { connect, tick } = fixture(t, true);
  const a = connect("d");
  a.request({ t: "choose", name: "Ash", index: 0 });
  tick();
  const walk = () => a.request({ t: "walk", x: 1e6, y: 0 });
  walk(); tick(7); walk(); tick(7);
  assert.equal(a.last("frame").shore, true);
  assert.equal(a.last("frame").players[0]!.x, 12);
});

test("resident homes near camps stay meetable across 100 seeds", { timeout: 1_200_000 }, () => {
  const failures: string[] = [];
  let checked = 0;
  for (let i = 0; i < 100; i++) {
    const seed = i === 0 ? "willow-reach" : `c04-${i}`;
    const world = createWorld(seed);
    const biomeAt = worldBiomeAt(world);
    const map = ecology(seed);
    const bands = seed === "willow-reach" ? [...Array(CAMP_BANDS).keys()] : [0];
    for (const band of bands) {
      const camp = findCampTile(band, biomeAt);
      const report = auditCampWalk(seed, camp, biomeAt, WALKER_RADIUS, 24);
      const origin = report.origin;
      const level = band * 5 + 1;
      for (const wild of map.survey(origin, level)) {
        if (Math.max(Math.abs(wild.x - origin.x), Math.abs(wild.y - origin.y)) > 20 * 16) continue;
        checked++;
        const swimming = wild.element === "Tide" || map.biomeAt(wild) === WATER;
        if (!canMeetFromCamp(report, wild, swimming, REACH + 4)) {
          failures.push(`${seed} band ${band} ${wild.id} ${wild.element}`);
        }
      }
    }
  }
  assert.ok(checked > 100, `expected resident samples, got ${checked}`);
  assert.deepEqual(failures, []);
});
