// C13 — three renewable noncombat resources. Host checks distance and cooldown.
// Run from apps/gameserver: node --import tsx --test test-gathering.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  HEARTBEAT_MS, REACH, RESUME_GRACE_MS,
  type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import {
  GATHER_COOLDOWN_MS, GATHER_KINDS, PACK_CAPACITY, attemptGather, createGathering,
  emptyGathering, packCount, readGathering,
} from "./src/gathering.js";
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

function savePath(directory: string, key: string) {
  return join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
}

function fixture(t: TestContext, seed = "willow-reach") {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-gather-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 2_000_000 });
  const world = createExpedition({ directory, seed, battleSeed: () => 42 });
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
  return { directory, connect, tick, wait, world };
}

function nearestNode(client: Client) {
  const me = client.last("frame").players.find(p => p.id === client.last("ready").id)!;
  const nodes = [...(client.last("frame").nodes ?? [])];
  nodes.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
  return nodes[0];
}

function walkToward(
  client: Client, tick: (n?: number) => void, target: { x: number; y: number }, steps = 220,
) {
  for (let i = 0; i < steps; i++) {
    const frame = client.last("frame");
    const me = frame.players.find(p => p.id === client.last("ready").id)!;
    const dx = target.x - me.x, dy = target.y - me.y;
    if (Math.hypot(dx, dy) <= REACH) return me;
    if (frame.shore) client.request({ t: "swim" });
    client.request({ t: "walk", x: dx, y: dy });
    tick(2);
    if (i % 15 === 14) client.request({ t: "heartbeat" });
  }
  return client.last("frame").players.find(p => p.id === client.last("ready").id)!;
}

test("same seed yields the same three resource kinds; a different seed does not copy them", () => {
  const willow = createGathering("willow-reach");
  const again = createGathering("willow-reach");
  const jade = createGathering("jade");
  const origin = { x: -40, y: 56 };
  const willowNodes = GATHER_KINDS.map(kind => willow.findKind(kind, origin));
  const jadeNodes = GATHER_KINDS.map(kind => jade.findKind(kind, origin));
  for (const node of willowNodes) assert.ok(node, "willow-reach should seed all three kinds");
  assert.deepEqual(
    willowNodes.map(node => node && { id: node.id, kind: node.kind, x: node.x, y: node.y }),
    GATHER_KINDS.map(kind => {
      const node = again.findKind(kind, origin)!;
      return { id: node.id, kind: node.kind, x: node.x, y: node.y };
    }),
  );
  assert.notDeepEqual(
    willowNodes.map(node => node!.id),
    jadeNodes.map(node => node?.id),
  );
  const negative = willow.survey({ x: -240, y: -180 });
  assert.ok(Array.isArray(negative));
  const cold = createGathering("willow-reach");
  assert.deepEqual(cold.survey({ x: 8, y: 8 }).map(n => n.id), willow.survey({ x: 8, y: 8 }).map(n => n.id));
});

test("missing gathering saves load as an empty satchel and stay within pack capacity", () => {
  const migrated = migrate({
    name: "Fern", level: 5, xp: 0,
    team: [{ seed: 11, element: "TH" }],
    visited: [], seen: ["TH"],
  });
  assert.deepEqual(migrated.gathering, emptyGathering());
  const written = JSON.parse(serialize(migrated));
  assert.equal(written.gathering.pack.clover, 0);
  const oversized = readGathering({
    pack: { clover: 20, reed: 20, crystal: 20 },
    notes: ["clover", "reed", "crystal", "nope"],
  });
  assert.equal(packCount(oversized), PACK_CAPACITY);
  assert.deepEqual(oversized.notes, ["clover", "reed", "crystal"]);
});

test("host rejects a distant gather, accepts a close pick, then enforces personal cooldown", t => {
  const { connect, tick, wait } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Ivy", index: 0 });
  tick();
  const nodes = a.last("frame").nodes ?? [];
  assert.ok(nodes.length >= 1, "host should publish nearby forage");
  const me = a.last("frame").players[0]!;
  const far = [...nodes].sort((p, q) =>
    Math.hypot(q.x - me.x, q.y - me.y) - Math.hypot(p.x - me.x, p.y - me.y))[0]!;
  if (Math.hypot(far.x - me.x, far.y - me.y) > REACH) {
    a.request({ t: "gather", id: far.id });
    assert.match(a.last("notice").line, /closer/i);
  }
  const target = nearestNode(a)!;
  walkToward(a, tick, target);
  const close = a.last("frame").players[0]!;
  assert.ok(
    Math.hypot(close.x - target.x, close.y - target.y) <= REACH + 8,
    `still ${Math.hypot(close.x - target.x, close.y - target.y).toFixed(1)}px from ${target.id}`,
  );
  a.request({ t: "gather", id: target.id });
  const after = a.last("journal").journal.satchel;
  assert.ok(after);
  assert.equal(after.used, 1);
  assert.equal(after.notes.length, 1);
  a.request({ t: "gather", id: target.id });
  assert.match(a.last("notice").line, /recovering/i);
  wait(GATHER_COOLDOWN_MS, a);
  tick();
  a.request({ t: "gather", id: target.id });
  assert.equal(a.last("journal").journal.satchel?.used, 2);
});

test("a full pack refuses another pick and gathering is never required to duel", t => {
  const { directory, connect, tick } = fixture(t);
  const team = [{ seed: 4, element: "FL" as const }];
  writeFileSync(savePath(directory, "b"), JSON.stringify({
    version: 1, name: "Full", level: 5, xp: 0, team, visited: [], seen: ["FL"],
    gathering: { pack: { clover: 12, reed: 0, crystal: 0 }, notes: ["clover"] },
  }));
  const a = connect("b");
  tick();
  const node = nearestNode(a);
  assert.ok(node);
  walkToward(a, tick, node);
  a.request({ t: "gather", id: node.id });
  assert.match(a.last("notice").line, /full/i);
  assert.equal(a.last("ready").journal.satchel?.used, PACK_CAPACITY);

  const c = connect("c"), d = connect("d");
  for (const guest of [c, d]) guest.request({ t: "choose", name: "Reed", index: 1 });
  tick();
  assert.equal(c.last("ready").journal.satchel?.used ?? 0, 0);
  c.request({ t: "challenge", id: d.last("ready").id });
  d.request({ t: "accept", id: d.last("invite").from });
  const lineupId = c.last("lineup").lineup.id;
  c.request({ t: "ready", id: lineupId });
  d.request({ t: "ready", id: lineupId });
  assert.ok(c.last("duel").duel.id);
  assert.equal(c.last("duel").duel.wild, false);
});

test("gathering persists across reload and does not change duel eligibility", t => {
  const { directory, connect, tick, wait } = fixture(t);
  const a = connect("e");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  const node = nearestNode(a);
  assert.ok(node);
  walkToward(a, tick, node);
  a.request({ t: "gather", id: node.id });
  const used = a.last("journal").journal.satchel?.used;
  assert.equal(used, 1);
  a.close();
  wait(RESUME_GRACE_MS);
  tick();
  const saved = JSON.parse(readFileSync(savePath(directory, "e"), "utf8"));
  assert.equal(saved.gathering.pack[node.kind], 1);
  const again = connect("e");
  assert.equal(again.last("ready").journal.satchel?.used, 1);
  assert.ok((again.last("ready").journal.satchel?.notes.length ?? 0) >= 1);
});

test("attemptGather is renewable and personal", () => {
  const node = { id: "g:1:1", kind: "clover" as const, name: "Clover tuft", x: 24, y: 24 };
  const first = attemptGather({
    book: emptyGathering(), node, at: { x: 24, y: 24 }, coolingUntil: undefined, now: 10,
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const cooling = attemptGather({
    book: first.book, node, at: { x: 24, y: 24 }, coolingUntil: 100, now: 20,
  });
  assert.equal(cooling.ok, false);
  const later = attemptGather({
    book: first.book, node, at: { x: 24, y: 24 }, coolingUntil: 100, now: 100,
  });
  assert.equal(later.ok, true);
});
