// B09: solo hunts stay the default. Optional packs need an explicit preview.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { HEARTBEAT_MS, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { assemblePack, PACK_SIZE } from "./src/pack.js";
import { ecology } from "./src/ecology.js";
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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-b09-"));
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
  return { directory, connect, tick };
}

function savePath(directory: string, key: string) {
  return join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
}

test("assemblePack always returns the lead plus two more wilds", () => {
  const map = ecology("willow-reach");
  const camp = map.camp(5);
  const surveyed = map.survey(camp, 5, 0).map(wild => map.locate(wild, 100_000));
  const lead = surveyed.find(wild => wild.element !== "AQ") ?? surveyed[0]!;
  const pack = assemblePack(lead, surveyed, 5, "willow-reach", point => map.biomeAt(point));
  assert.equal(pack.length, PACK_SIZE);
  assert.equal(pack[0]!.id, lead.id);
  assert.equal(new Set(pack.map(wild => wild.id)).size, PACK_SIZE);
});

test("Meet starts a solo hunt even after the party grows", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  writeFileSync(savePath(directory, "a"), JSON.stringify({
    version: 1, name: "Packless", team, level: 5, xp: 0, visited: [], seen: ["MI"],
  }));
  const a = connect("a");
  tick();
  a.request({ t: "meet", id: "-24:56" });
  const { duel } = a.last("duel");
  assert.equal(duel.wild, true);
  assert.equal(duel.mine.length, 3);
  assert.equal(duel.theirs.length, 1);
  assert.ok(!a.events.some(e => e.t === "pack"));
});

test("starter Meet still fields one wild creature", t => {
  const { connect, tick } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Solo", index: 0 });
  tick();
  const wild = a.last("frame").wilds!.find(w => w.id === "-24:56")!;
  a.request({ t: "meet", id: wild.id });
  const { duel } = a.last("duel");
  assert.equal(duel.theirs.length, 1);
  assert.equal(duel.mine.length, 1);
});

test("pack preview does not start a fight, and packStart needs that preview", t => {
  const { connect, tick } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Preview", index: 1 });
  tick();
  a.request({ t: "packStart", id: "missing" });
  assert.match(a.last("notice").line, /Review the pack/);
  assert.ok(!a.events.some(e => e.t === "duel"));
  a.request({ t: "packPreview", id: "-24:56" });
  const preview = a.last("pack").preview;
  assert.equal(preview.leadId, "-24:56");
  assert.equal(preview.packSize, PACK_SIZE);
  assert.equal(preview.members.length, PACK_SIZE);
  assert.ok(preview.members.every(member => member.name && member.level >= 1));
  assert.ok(!a.events.some(e => e.t === "duel"));
  a.request({ t: "packCancel", id: preview.id });
  a.last("packClear");
  assert.ok(!a.events.some(e => e.t === "duel"));
});

test("confirmed pack preview starts a multi-wild fight; Meet still solos", t => {
  const { connect, tick } = fixture(t);
  const a = connect("d");
  a.request({ t: "choose", name: "Pack", index: 2 });
  tick();
  a.request({ t: "packPreview", id: "-24:56" });
  const preview = a.last("pack").preview;
  a.request({ t: "packStart", id: preview.id });
  const packFight = a.last("duel").duel;
  assert.equal(packFight.wild, true);
  assert.equal(packFight.theirs.length, PACK_SIZE);
  assert.deepEqual(packFight.theirs.map(unit => unit.name), preview.members.map(unit => unit.name));
  a.request({ t: "flee", id: packFight.id });
  tick();
  a.request({ t: "packPreview", id: "-24:56" });
  a.request({ t: "meet", id: "-24:56" });
  const solo = a.last("duel").duel;
  assert.equal(solo.theirs.length, 1);
});
