// C12 — one station request: observe a meadow spirit, swim, return.
// Run from apps/gameserver: node --import tsx --test test-jobs.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  HEARTBEAT_MS, REACH, RESUME_GRACE_MS, WATER,
  type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { ecology } from "./src/ecology.js";
import {
  FIELD_PATCH_NAME, emptyJobs, isMeadowSpirit, noteObserve, noteReturn, noteSwim,
  readJobs, viewJobs,
} from "./src/jobs.js";
import { migrate, serialize } from "./src/save.js";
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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-jobs-"));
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

function journalOf(client: Client) {
  const journalEvent = client.events.findLast(e => e.t === "journal");
  if (journalEvent && journalEvent.t === "journal") return journalEvent.journal;
  return client.last("ready").journal;
}

function jobOf(client: Client) {
  const job = journalOf(client).job;
  assert.ok(job, "journal includes the station request");
  return job;
}

function walkToward(
  client: Client,
  tick: (n?: number) => void,
  wait: (ms: number, ...c: Client[]) => void,
  target: { x: number; y: number },
  reach: number,
) {
  for (let i = 0; i < 160; i++) {
    tick();
    const me = client.last("frame").players[0]!;
    const dx = target.x - me.x, dy = target.y - me.y;
    if (Math.hypot(dx, dy) <= reach) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      return;
    }
    const frame = client.last("frame");
    if (frame.shore || (frame.biome === WATER && !frame.swimming)) client.request({ t: "swim" });
    client.request({ t: "walk", x: dx, y: dy });
    wait(350, client);
  }
  const me = client.last("frame").players[0]!;
  assert.ok(Math.hypot(target.x - me.x, target.y - me.y) <= reach + 8, "reached walk target");
}

function meetMeadow(
  client: Client,
  tick: (n?: number) => void,
  wait: (ms: number, ...c: Client[]) => void,
) {
  const map = ecology("willow-reach");
  for (let i = 0; i < 80; i++) {
    tick();
    const wilds = client.last("frame").wilds ?? [];
    const me = client.last("frame").players[0]!;
    const spirit = wilds
      .filter(w => isMeadowSpirit(w, map.biomeAt))
      .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
    assert.ok(spirit, "meadow spirit remains visible");
    if (Math.hypot(spirit.x - me.x, spirit.y - me.y) <= REACH) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      client.request({ t: "meet", id: spirit.id });
      const duel = client.last("duel").duel;
      client.request({ t: "flee", id: duel.id });
      tick();
      return spirit;
    }
    client.request({ t: "walk", x: spirit.x - me.x, y: spirit.y - me.y });
    wait(350, client);
  }
  assert.fail("could not meet a meadow spirit");
}

function enterWater(
  client: Client,
  tick: (n?: number) => void,
  wait: (ms: number, ...c: Client[]) => void,
) {
  for (let i = 0; i < 80; i++) {
    tick();
    const frame = client.last("frame");
    if (frame.biome === WATER && frame.swimming) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      return;
    }
    if (frame.shore || frame.biome !== WATER) client.request({ t: "swim" });
    client.request({ t: "walk", x: 1, y: 0 });
    wait(350, client);
  }
  tick();
  assert.equal(client.last("frame").biome, WATER);
  assert.equal(client.last("frame").swimming, true);
}

function leaveWater(
  client: Client,
  tick: (n?: number) => void,
  wait: (ms: number, ...c: Client[]) => void,
) {
  for (let i = 0; i < 80; i++) {
    tick();
    const frame = client.last("frame");
    if (frame.biome !== WATER) {
      client.request({ t: "walk", x: 0, y: 0 });
      tick();
      return;
    }
    client.request({ t: "walk", x: -1, y: 0 });
    wait(350, client);
  }
  tick();
  assert.notEqual(client.last("frame").biome, WATER);
}

test("job flags ignore out-of-order swim and return", () => {
  const start = emptyJobs();
  assert.deepEqual(noteSwim(start, true), start);
  assert.deepEqual(noteReturn(start, true), start);
  const observed = noteObserve(start, true);
  assert.equal(observed.observed, true);
  assert.deepEqual(noteReturn(observed, true), observed);
  const swam = noteSwim(observed, true);
  assert.equal(swam.swam, true);
  const done = noteReturn(swam, true);
  assert.equal(done.complete, true);
  assert.equal(done.patch, true);
  assert.deepEqual(noteReturn(done, true), done);
  assert.deepEqual(noteObserve(done, true), done);
  const broken = readJobs({ observed: false, swam: true, complete: true, patch: true });
  assert.deepEqual(broken, emptyJobs());
  assert.equal(viewJobs(done).patch, FIELD_PATCH_NAME);
});

test("missing jobs migrate empty and a completed patch round-trips", () => {
  const team = [{ seed: 11, element: "TH" as const }];
  const migrated = migrate({ name: "Fern", level: 5, xp: 0, team, visited: [], seen: ["TH"] });
  assert.deepEqual(migrated.jobs, emptyJobs());
  const written = JSON.parse(serialize({
    ...migrated,
    jobs: { observed: true, swam: true, complete: true, patch: true },
  }));
  assert.equal(written.jobs.patch, true);
  assert.equal(migrate(written).jobs.complete, true);
});

test("swim and return before observing do not complete the station request", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Fern", index: 0 });
  tick();
  const before = journalOf(a);
  assert.equal(jobOf(a).observed, false);
  enterWater(a, tick, wait);
  tick();
  assert.equal(jobOf(a).observed, false);
  assert.equal(jobOf(a).swam, false);
  assert.equal(jobOf(a).complete, false);
  leaveWater(a, tick, wait);
  walkToward(a, tick, wait, ecology("willow-reach").station(5), 40);
  tick();
  assert.equal(jobOf(a).complete, false);
  assert.equal(jobOf(a).patch, undefined);
  const after = journalOf(a);
  assert.equal(after.level, before.level);
  assert.equal(after.xp, before.xp);
  assert.deepEqual(after.roster.map(u => [u.maxHp, u.atk, u.def, u.spAtk, u.spDef]),
    before.roster.map(u => [u.maxHp, u.atk, u.def, u.spAtk, u.spDef]));
});

test("observe, swim, return grants one cosmetic patch and later visits do not regrant", t => {
  const { directory, connect, tick, wait } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Maple", index: 1 });
  tick();
  const stats = journalOf(a).roster[0]!;
  meetMeadow(a, tick, wait);
  tick();
  assert.equal(jobOf(a).observed, true);
  assert.equal(jobOf(a).swam, false);
  walkToward(a, tick, wait, ecology("willow-reach").station(5), 40);
  tick();
  assert.equal(jobOf(a).complete, false, "return before swimming does not finish");
  enterWater(a, tick, wait);
  tick();
  assert.equal(jobOf(a).swam, true);
  leaveWater(a, tick, wait);
  walkToward(a, tick, wait, ecology("willow-reach").station(5), 40);
  tick();
  const done = jobOf(a);
  assert.equal(done.complete, true);
  assert.equal(done.patch, FIELD_PATCH_NAME);
  const saved = JSON.parse(readFileSync(savePath(directory, "b"), "utf8"));
  assert.equal(saved.jobs.complete, true);
  assert.equal(saved.jobs.patch, true);
  assert.equal(saved.level, 5);
  assert.equal(saved.xp, 0);
  const after = journalOf(a).roster[0]!;
  assert.equal(after.maxHp, stats.maxHp);
  assert.equal(after.atk, stats.atk);
  walkToward(a, tick, wait, ecology("willow-reach").camp(5), 16);
  enterWater(a, tick, wait);
  leaveWater(a, tick, wait);
  walkToward(a, tick, wait, ecology("willow-reach").station(5), 40);
  tick();
  const again = JSON.parse(readFileSync(savePath(directory, "b"), "utf8"));
  assert.deepEqual(again.jobs, saved.jobs);
  assert.equal(jobOf(a).patch, FIELD_PATCH_NAME);
});

test("reconnect and reload restore station-request progress", t => {
  const { connect, tick, wait, restart } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Reed", index: 0 });
  tick();
  meetMeadow(a, tick, wait);
  tick();
  assert.equal(jobOf(a).observed, true);
  a.close();
  wait(RESUME_GRACE_MS + 50, a);
  const resumed = connect("c");
  tick();
  assert.equal(jobOf(resumed).observed, true);
  assert.equal(jobOf(resumed).complete, false);
  enterWater(resumed, tick, wait);
  tick();
  assert.equal(jobOf(resumed).swam, true);
  resumed.close();
  wait(RESUME_GRACE_MS + 50, resumed);
  restart();
  const reloaded = connect("c");
  tick();
  const job = jobOf(reloaded);
  assert.equal(job.observed, true);
  assert.equal(job.swam, true);
  assert.equal(job.complete, false);
  leaveWater(reloaded, tick, wait);
  walkToward(reloaded, tick, wait, ecology("willow-reach").station(5), 40);
  tick();
  assert.equal(jobOf(reloaded).complete, true);
  assert.equal(jobOf(reloaded).patch, FIELD_PATCH_NAME);
});
