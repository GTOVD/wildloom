import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  HEARTBEAT_MS, INVITE_CODE_MS, REMATCH_MS, SPECTATE_DELAY_MS,
  type ExpeditionEvent, type Intent,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { delayedFrame, normalizeInviteCode, publicWatchDuel } from "./src/invites.js";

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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-f03-"));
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
  return { connect, tick, wait };
}

function seated(connect: (key: string) => Client, tick: (n?: number) => void, keys: string[]) {
  const clients = keys.map(connect);
  for (const c of clients) c.request({ t: "choose", name: "Wren", index: 1 });
  tick();
  return clients;
}

function lockLineup(a: Client, b: Client) {
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
}

function finishFriendly(a: Client, b: Client, wait: (ms: number, ...clients: Client[]) => void) {
  const id = a.last("duel").duel.id;
  for (let i = 0; i < 80 && !a.events.some(e => e.t === "duel" && e.duel.id === id && e.duel.result); i++) {
    const send = (client: Client) => {
      const duel = client.last("duel").duel;
      if (duel.replacing) {
        const active = duel.mine.findIndex(unit => unit.active);
        let target = -1;
        for (let i = 1; i < duel.mine.length; i++) {
          const idx = (active + i) % duel.mine.length;
          if (duel.mine[idx]!.hp > 0) { target = idx; break; }
        }
        client.request({ t: "act", id, turn: duel.turn, move: "switch", ...(target >= 0 ? { target } : {}) });
        return;
      }
      client.request({ t: "act", id, turn: duel.turn, move: "strike" });
    };
    send(a);
    send(b);
    wait(50, a, b);
  }
  assert.ok(a.last("duel").duel.result, `duel ${id} should end`);
  return a.last("duel").duel;
}

test("invite codes expire, stay single-use and start a distant friendly preview", t => {
  const { connect, tick, wait } = fixture(t);
  const [a, b] = seated(connect, tick, ["a", "b"]);
  for (let i = 0; i < 10; i++) {
    a.request({ t: "walk", x: -1, y: 0 });
    tick(6);
  }
  tick();
  const origin = a.last("frame").players.find(p => p.id === a.last("ready").id)!;
  const peer = a.last("frame").players.find(p => p.id === b.last("ready").id)!;
  assert.ok(Math.hypot(origin.x - peer.x, origin.y - peer.y) > 96);
  a.request({ t: "challenge", id: b.last("ready").id });
  assert.match(a.last("notice").line, /busy or too far/);
  a.request({ t: "mint" });
  const { code, until } = a.last("link");
  assert.equal(normalizeInviteCode(code), code);
  assert.ok(until > 100_000);
  b.request({ t: "redeem", code: "!!!!!!!!" });
  assert.match(b.last("notice").line, /expired/i);
  b.request({ t: "redeem", code });
  assert.ok(a.events.some(e => e.t === "lineup"));
  assert.ok(b.events.some(e => e.t === "lineup"));
  b.request({ t: "redeem", code });
  assert.match(b.last("notice").line, /expired/i);
  lockLineup(a, b);
  assert.equal(a.last("duel").duel.wild, false);

  const [c, d] = seated(connect, tick, ["c", "d"]);
  c.request({ t: "mint" });
  const stale = c.last("link").code;
  wait(INVITE_CODE_MS + 1, c, d);
  d.request({ t: "redeem", code: stale });
  assert.match(d.last("notice").line, /expired/i);
  assert.ok(!d.events.some(e => e.t === "lineup" || e.t === "duel"));
});

test("rematch starts only after both seats choose it", t => {
  const { connect, tick, wait } = fixture(t);
  const [a, b] = seated(connect, tick, ["1", "2"]);
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockLineup(a, b);
  const first = finishFriendly(a, b, wait);
  const lineupIds = () => new Set(a.events.filter(e => e.t === "lineup").map(e => e.t === "lineup" ? e.lineup.id : ""));
  const before = lineupIds().size;
  a.request({ t: "rematch", id: first.id });
  assert.match(a.last("notice").line, /Waiting/);
  assert.equal(lineupIds().size, before);
  b.request({ t: "rematch", id: first.id });
  assert.equal(lineupIds().size, before + 1);
  lockLineup(a, b);
  assert.notEqual(a.last("duel").duel.id, first.id);

  const [c, d] = seated(connect, tick, ["3", "4"]);
  c.request({ t: "challenge", id: d.last("ready").id });
  d.request({ t: "accept", id: d.last("invite").from });
  lockLineup(c, d);
  const ended = finishFriendly(c, d, wait);
  c.request({ t: "rematch", id: ended.id });
  wait(REMATCH_MS + 1, c, d);
  d.request({ t: "rematch", id: ended.id });
  assert.match(d.last("notice").line, /expired/i);
});

test("spectators see delayed public snapshots and never unrevealed moves", t => {
  const { connect, tick, wait } = fixture(t);
  const [a, b, c] = seated(connect, tick, ["5", "6", "7"]);
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockLineup(a, b);
  const id = a.last("duel").duel.id;
  c.request({ t: "spectate", id: a.last("ready").id });
  assert.match(c.last("notice").line, /Watching with delay/);
  tick();
  assert.ok(!c.events.some(e => e.t === "watch"));
  b.request({ t: "act", id, turn: 0, move: "setup" });
  const locked = JSON.stringify(c.events.filter(e => e.t === "watch" || e.t === "frame" || e.t === "notice" || e.t === "duel"));
  assert.ok(!locked.includes("setup"));
  assert.ok(!locked.includes("pending"));
  const frames = JSON.stringify(c.events.filter(e => e.t === "frame"));
  assert.ok(!frames.includes("pending"));
  assert.ok(!("pending" in (a.last("duel").duel as object)));
  c.request({ t: "act", id, turn: 0, move: "guard" });
  assert.ok(!c.events.some(e => e.t === "duel" && e.duel.waiting));
  a.request({ t: "act", id, turn: 0, move: "strike" });
  assert.deepEqual(a.last("duel").duel.last, ["strike", "setup"]);
  tick();
  assert.ok(!JSON.stringify(c.events.filter(e => e.t === "watch" && e.duel.last.includes("setup"))).includes("setup"));
  wait(SPECTATE_DELAY_MS, a, b, c);
  const delayed = c.last("watch").duel;
  assert.equal(delayed.spectating, true);
  assert.equal(delayed.waiting, false);
  assert.equal(delayed.preview, undefined);
  assert.deepEqual(delayed.last, ["strike", "setup"]);
  const publicDump = JSON.stringify(c.events.filter(e => e.t === "watch" || e.t === "frame" || e.t === "notice"));
  assert.ok(!publicDump.includes("pending"));
});

test("public watch helpers strip secrets and honour delay", () => {
  const snap = publicWatchDuel({
    id: "m", turn: 1, left: "A", right: "B",
    mine: [], theirs: [], lines: ["ok"], last: ["strike", "guard"],
  });
  assert.equal(snap.waiting, false);
  assert.equal(snap.preview, undefined);
  assert.equal(snap.spectating, true);
  const log = [{ at: 1_000, duel: snap }];
  assert.equal(delayedFrame(log, 1_000 + SPECTATE_DELAY_MS - 1), undefined);
  assert.equal(delayedFrame(log, 1_000 + SPECTATE_DELAY_MS)?.id, "m");
});
