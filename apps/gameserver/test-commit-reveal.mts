// F05 — optional live commit-reveal for friendly Expedition duels.
// Run from apps/gameserver: node --import tsx --test test-commit-reveal.mts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  DUEL_BANK_MS, DUEL_WINDOW_MS, GUARD_BRACE_TEMPLATE, HEARTBEAT_MS, PHYSICAL_SLAM_TEMPLATE, PULSE_BLAST_TEMPLATE,
  RESUME_GRACE_MS, RULESET_ID,
  type ExpeditionEvent, type Intent, type Move,
} from "@wildloom/protocol";
import { createExpedition } from "./src/expedition.js";
import { commitChoice, verifyTranscript, viewContainsSecret } from "./src/fairness.js";
import { listReplays, loadReplay, resimulate, compareHp } from "./src/replay.js";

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

function fixture(t: TestContext, commitReveal: boolean) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-commit-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, commitReveal });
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
  return { directory, replays: join(directory, "replays"), connect, tick, wait };
}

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

function nonce(byte: number) {
  return byte.toString(16).padStart(2, "0").repeat(32);
}

function openSeat(client: Client, move: Move, open: string, target?: number, moveId?: string) {
  const duel = client.last("duel").duel;
  assert.equal(duel.commitReveal, true);
  assert.ok(duel.seat === "p1" || duel.seat === "p2");
  const choice = moveId
    ? { move, ...(target === undefined ? {} : { target }), move_id: moveId }
    : target === undefined ? move : { move, target };
  const committed = commitChoice(
    { matchId: duel.id, ruleset: RULESET_ID, turn: duel.turn, seat: duel.seat },
    choice,
    open,
  );
  return committed;
}

const slam = (id: string) => ({
  move_id: id,
  template_id: PHYSICAL_SLAM_TEMPLATE.template_id,
  display_title: "Slam",
  base_power: 55,
  accuracy: 90,
  pierce: 0.1,
  guard_value: 0,
});
const blast = (id: string) => ({
  move_id: id,
  template_id: PULSE_BLAST_TEMPLATE.template_id,
  display_title: "Blast",
  base_power: 55,
  accuracy: 90,
  pierce: 0.2,
});
const brace = (id: string) => ({
  move_id: id,
  template_id: GUARD_BRACE_TEMPLATE.template_id,
  display_title: "Brace",
  base_power: 0,
  accuracy: 100,
  pierce: 0,
  guard_value: 38,
});

function playRevealTurn(a: Client, b: Client, aMove: Move, bMove: Move, turnNonce: number) {
  const left = openSeat(a, aMove, nonce(turnNonce));
  const right = openSeat(b, bMove, nonce(turnNonce + 1));
  a.request({ t: "commit", id: a.last("duel").duel.id, turn: a.last("duel").duel.turn, commitment: left.commitment });
  b.request({ t: "commit", id: b.last("duel").duel.id, turn: b.last("duel").duel.turn, commitment: right.commitment });
  assert.equal(a.last("duel").duel.fairnessPhase, "reveal");
  assert.equal(b.last("duel").duel.fairnessPhase, "reveal");
  a.request({ t: "reveal", id: a.last("duel").duel.id, turn: a.last("duel").duel.turn, move: aMove, nonce: left.opening.nonce, target: left.opening.target ?? undefined });
  b.request({ t: "reveal", id: b.last("duel").duel.id, turn: b.last("duel").duel.turn, move: bMove, nonce: right.opening.nonce, target: right.opening.target ?? undefined });
  return { left, right };
}

test("default host still accepts trusted-host act locks", t => {
  const { connect, tick } = fixture(t, false);
  const { a, b, id } = startFriendly(connect, tick, "a", "b");
  assert.equal(a.last("ready").commitReveal, undefined);
  assert.equal(a.last("duel").duel.commitReveal, undefined);
  b.request({ t: "act", id, turn: 0, move: "setup" });
  assert.equal(b.last("duel").duel.waiting, true);
  a.request({ t: "act", id, turn: 0, move: "strike" });
  assert.deepEqual(a.last("duel").duel.last, ["strike", "setup"]);
});

test("honest live commit-reveal transcript resolves and lands in the replay", t => {
  const { connect, tick, wait, replays } = fixture(t, true);
  const { a, b } = startFriendly(connect, tick, "c", "d");
  assert.equal(a.last("ready").commitReveal, true);
  assert.equal(a.last("duel").duel.commitReveal, true);
  assert.equal(a.last("duel").duel.fairnessPhase, "commit");
  const first = playRevealTurn(a, b, "strike", "setup", 1);
  assert.deepEqual(a.last("duel").duel.last, ["strike", "setup"]);
  const duringCommit = JSON.stringify(a.events.filter(e => e.t === "duel" && e.duel.turn === 0 && e.duel.fairnessPhase === "commit"));
  assert.equal(duringCommit.includes(first.left.opening.nonce), false);
  assert.equal(duringCommit.includes(first.right.opening.nonce), false);
  assert.equal(viewContainsSecret(a.last("duel").duel, first.left.opening.nonce), false);
  let turn = a.last("duel").duel.turn;
  let n = 3;
  // Bound the loop on real turn progress: a stalled host turn would otherwise
  // spin past the 1-byte nonce space and surface as a bogus nonce error.
  let stalled = 0;
  while (!a.last("duel").duel.result && turn < 24 && stalled < 24) {
    const duel = a.last("duel").duel;
    stalled = turn === a.last("duel").duel.turn && !duel.replacing && !b.last("duel").duel.replacing
      ? stalled + 1
      : 0;
    if (duel.replacing || b.last("duel").duel.replacing) {
      playSendIns(a, b, n);
      n += 2;
    } else if (!duel.result) {
      playRevealTurn(a, b, n % 2 ? "guard" : "strike", n % 3 ? "setup" : "strike", n);
      n += 2;
    }
    turn = a.last("duel").duel.turn;
  }
  if (!a.last("duel").duel.result) {
    a.close();
    wait(RESUME_GRACE_MS, b);
  }
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.ok(replay.fairness);
  const verified = verifyTranscript(replay.fairness);
  assert.equal(verified.ok, true);
  assert.equal(replay.fairness?.turns[0]?.p1.kind, "commit-reveal");
  compareHp(replay.hp, resimulate(replay).hp);
});

test("mismatch rejects the live turn without publishing secrets", t => {
  const { connect, tick } = fixture(t, true);
  const { a, b } = startFriendly(connect, tick, "e", "f");
  const left = openSeat(a, "guard", nonce(11));
  const right = openSeat(b, "setup", nonce(12));
  a.request({ t: "commit", id: a.last("duel").duel.id, turn: 0, commitment: left.commitment });
  b.request({ t: "commit", id: b.last("duel").duel.id, turn: 0, commitment: right.commitment });
  const seenA = a.events.length;
  const seenB = b.events.length;
  a.request({ t: "reveal", id: a.last("duel").duel.id, turn: 0, move: "guard", nonce: left.opening.nonce });
  b.request({ t: "reveal", id: b.last("duel").duel.id, turn: 0, move: "strike", nonce: right.opening.nonce });
  assert.match(a.last("duel").duel.result ?? "", /Commitment mismatch/);
  assert.match(b.last("duel").duel.result ?? "", /Commitment mismatch/);
  const leaked = JSON.stringify([...a.events.slice(seenA), ...b.events.slice(seenB)]);
  assert.equal(leaked.includes(left.opening.nonce), false);
  assert.equal(leaked.includes(right.opening.nonce), false);
  assert.equal(leaked.includes("\"move\":\"guard\""), false);
  assert.equal(a.last("duel").duel.last.length, 0);
});

test("beginner live commit-reveal still verifies without move_id", t => {
  const { connect, tick } = fixture(t, true);
  const { a, b } = startFriendly(connect, tick, "1", "2");
  playRevealTurn(a, b, "strike", "guard", 21);
  assert.deepEqual(a.last("duel").duel.last, ["strike", "guard"]);
  assert.equal(a.last("duel").duel.result, undefined);
});

test("honest custom Slam commit-reveal resolves and records move_id", t => {
  const { connect, tick } = fixture(t, true);
  const a = connect("3"), b = connect("4");
  for (const c of [a, b]) c.request({ t: "choose", name: "Pike", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    moves: [slam("live.slam"), blast("live.blast"), brace("live.brace")],
  });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  assert.equal(a.last("duel").duel.loadout?.preset, "custom");
  const left = openSeat(a, "strike", nonce(31), undefined, "live.slam");
  const right = openSeat(b, "guard", nonce(32));
  a.request({ t: "commit", id: a.last("duel").duel.id, turn: 0, commitment: left.commitment });
  b.request({ t: "commit", id: b.last("duel").duel.id, turn: 0, commitment: right.commitment });
  a.request({
    t: "reveal", id: a.last("duel").duel.id, turn: 0, move: "strike", nonce: left.opening.nonce, move_id: "live.slam",
  });
  b.request({ t: "reveal", id: b.last("duel").duel.id, turn: 0, move: "guard", nonce: right.opening.nonce });
  const after = a.last("duel").duel;
  assert.equal(after.result, undefined);
  assert.deepEqual(after.last, ["strike", "guard"]);
  assert.ok(after.lines.some(line => /Slam/.test(line)));
});

test("Slam vs Blast reveal mismatch rejects without publishing secrets", t => {
  const { connect, tick } = fixture(t, true);
  const a = connect("5"), b = connect("6");
  for (const c of [a, b]) c.request({ t: "choose", name: "Pike", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    moves: [slam("swap.slam"), blast("swap.blast"), brace("swap.brace")],
  });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  lockShortLineup(a, b);
  const left = openSeat(a, "strike", nonce(41), undefined, "swap.slam");
  const right = openSeat(b, "setup", nonce(42));
  a.request({ t: "commit", id: a.last("duel").duel.id, turn: 0, commitment: left.commitment });
  b.request({ t: "commit", id: b.last("duel").duel.id, turn: 0, commitment: right.commitment });
  const seenA = a.events.length;
  const seenB = b.events.length;
  a.request({
    t: "reveal", id: a.last("duel").duel.id, turn: 0, move: "strike", nonce: left.opening.nonce, move_id: "swap.blast",
  });
  b.request({ t: "reveal", id: b.last("duel").duel.id, turn: 0, move: "setup", nonce: right.opening.nonce });
  assert.match(a.last("duel").duel.result ?? "", /Commitment mismatch/);
  assert.match(b.last("duel").duel.result ?? "", /Commitment mismatch/);
  const leaked = JSON.stringify([...a.events.slice(seenA), ...b.events.slice(seenB)]);
  assert.equal(leaked.includes(left.opening.nonce), false);
  assert.equal(leaked.includes(right.opening.nonce), false);
  assert.equal(a.last("duel").duel.last.length, 0);
});

function partySave(directory: string, key: string) {
  const team = [1, 2, 3].map(seed => ({ seed, element: "MI" as const }));
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({ name: "Bee", team, level: 5, xp: 0, visited: [], seen: ["MI"] }));
}

function startPartyFriendly(
  directory: string,
  connect: (key: string) => Client,
  tick: (n?: number) => void,
  left: string,
  right: string,
) {
  partySave(directory, left);
  partySave(directory, right);
  const a = connect(left), b = connect(right);
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const preview = a.last("lineup").lineup;
  a.request({ t: "lock", id: preview.id, slots: [0, 1, 2] });
  b.request({ t: "lock", id: preview.id, slots: [0, 1, 2] });
  return { a, b, id: a.last("duel").duel.id };
}

function livingBench(duel: { mine: { active: boolean; hp: number }[] }) {
  return duel.mine.findIndex(unit => !unit.active && unit.hp > 0);
}

function nextLivingIndex(mine: { active: boolean; hp: number }[]) {
  const active = mine.findIndex(unit => unit.active);
  for (let i = 1; i < mine.length; i++) {
    const idx = (active + i) % mine.length;
    if (mine[idx]!.hp > 0) return idx;
  }
  return -1;
}

function fightUntilReplace(a: Client, b: Client, commitReveal: boolean) {
  let n = 1;
  for (let i = 0; i < 40; i++) {
    const left = a.last("duel").duel;
    const right = b.last("duel").duel;
    if (left.result || left.replacing || right.replacing) return n;
    if (commitReveal) playRevealTurn(a, b, "strike", "strike", n);
    else {
      a.request({ t: "act", id: left.id, turn: left.turn, move: "strike" });
      b.request({ t: "act", id: right.id, turn: right.turn, move: "strike" });
    }
    n += 2;
  }
  throw new Error("expected a KO send-in window");
}

function playSendIns(a: Client, b: Client, turnNonce: number) {
  const opened: { client: Client; opening: ReturnType<typeof openSeat> }[] = [];
  for (const client of [a, b]) {
    const duel = client.last("duel").duel;
    if (!duel.replacing || duel.waiting) continue;
    const target = livingBench(duel);
    assert.ok(target >= 0);
    const committed = openSeat(client, "switch", nonce(turnNonce + opened.length), target);
    client.request({ t: "commit", id: duel.id, turn: duel.turn, commitment: committed.commitment });
    opened.push({ client, opening: committed });
  }
  for (const row of opened) {
    const duel = row.client.last("duel").duel;
    row.client.request({
      t: "reveal", id: duel.id, turn: duel.turn, move: "switch",
      nonce: row.opening.opening.nonce, target: row.opening.opening.target ?? undefined,
    });
  }
}

test("default host still accepts trusted-host KO send-in acts", t => {
  const { directory, connect, tick } = fixture(t, false);
  const { a, b } = startPartyFriendly(directory, connect, tick, "7", "8");
  fightUntilReplace(a, b, false);
  const left = a.last("duel").duel;
  const right = b.last("duel").duel;
  assert.equal(left.commitReveal, undefined);
  if (left.replacing) {
    a.request({ t: "act", id: left.id, turn: left.turn, move: "switch", target: livingBench(left) });
  }
  if (right.replacing) {
    b.request({ t: "act", id: right.id, turn: right.turn, move: "switch", target: livingBench(right) });
  }
  assert.equal(a.last("duel").duel.replacing, undefined);
  assert.equal(b.last("duel").duel.replacing, undefined);
  assert.ok(a.last("duel").duel.mine.find(unit => unit.active)!.hp > 0);
});

test("honest KO send-in commit-reveal opens the chosen ally", t => {
  const { directory, connect, tick, wait, replays } = fixture(t, true);
  const { a, b } = startPartyFriendly(directory, connect, tick, "9", "0");
  const n = fightUntilReplace(a, b, true);
  const picker = a.last("duel").duel.replacing ? a : b;
  const pick = livingBench(picker.last("duel").duel);
  assert.equal(picker.last("duel").duel.commitReveal, true);
  assert.equal(picker.last("duel").duel.fairnessPhase, "commit");
  picker.request({ t: "act", id: picker.last("duel").duel.id, turn: picker.last("duel").duel.turn, move: "switch", target: pick });
  assert.equal(picker.last("duel").duel.replacing, true);
  playSendIns(a, b, Math.min(n + 80, 200));
  const after = picker.last("duel").duel;
  assert.equal(after.replacing, undefined);
  assert.equal(after.mine.findIndex(unit => unit.active), pick);
  let turnNonce = Math.min(n + 82, 202);
  while (!a.last("duel").duel.result && turnNonce < 240) {
    const duel = a.last("duel").duel;
    if (duel.replacing || b.last("duel").duel.replacing) playSendIns(a, b, turnNonce);
    else playRevealTurn(a, b, "strike", "strike", turnNonce);
    turnNonce += 2;
  }
  if (!a.last("duel").duel.result) {
    a.close();
    wait(RESUME_GRACE_MS, b);
  }
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.ok(replay.fairness?.sendIns?.length);
  assert.equal(verifyTranscript(replay.fairness).ok, true);
  compareHp(replay.hp, resimulate(replay).hp);
});

test("KO send-in mismatch rejects without publishing secrets", t => {
  const { directory, connect, tick } = fixture(t, true);
  const { a, b } = startPartyFriendly(directory, connect, tick, "7", "8");
  const n = fightUntilReplace(a, b, true);
  const picker = a.last("duel").duel.replacing ? a : b;
  const rival = picker === a ? b : a;
  const duel = picker.last("duel").duel;
  const pick = livingBench(duel);
  const opened = openSeat(picker, "switch", nonce(Math.min(n + 90, 210)), pick);
  picker.request({ t: "commit", id: duel.id, turn: duel.turn, commitment: opened.commitment });
  if (rival.last("duel").duel.replacing) {
    const other = openSeat(rival, "switch", nonce(Math.min(n + 91, 211)), livingBench(rival.last("duel").duel));
    rival.request({ t: "commit", id: rival.last("duel").duel.id, turn: rival.last("duel").duel.turn, commitment: other.commitment });
  }
  const seenA = a.events.length;
  const seenB = b.events.length;
  picker.request({
    t: "reveal", id: duel.id, turn: duel.turn, move: "strike",
    nonce: opened.opening.nonce,
  });
  assert.match(a.last("duel").duel.result ?? "", /Commitment mismatch/);
  assert.match(b.last("duel").duel.result ?? "", /Commitment mismatch/);
  const leaked = JSON.stringify([...a.events.slice(seenA), ...b.events.slice(seenB)]);
  assert.equal(leaked.includes(opened.opening.nonce), false);
  assert.equal(leaked.includes("\"move\":\"switch\""), false);
});

test("KO send-in timeout still sends the next living ally", t => {
  const { directory, connect, tick, wait } = fixture(t, true);
  const { a, b } = startPartyFriendly(directory, connect, tick, "7", "8");
  fightUntilReplace(a, b, true);
  const left = a.last("duel").duel;
  const right = b.last("duel").duel;
  const wantLeft = left.replacing ? nextLivingIndex(left.mine) : left.mine.findIndex(unit => unit.active);
  const wantRight = right.replacing ? nextLivingIndex(right.mine) : right.mine.findIndex(unit => unit.active);
  let waited = 0;
  const livingActive = (client: Client) => (client.last("duel").duel.mine.find(unit => unit.active)?.hp ?? 0) > 0;
  while ((!livingActive(a) || !livingActive(b)) && !a.last("duel").duel.result && waited < DUEL_WINDOW_MS + DUEL_BANK_MS + HEARTBEAT_MS) {
    wait(HEARTBEAT_MS, a, b);
    waited += HEARTBEAT_MS;
  }
  const afterLeft = a.last("duel").duel;
  const afterRight = b.last("duel").duel;
  assert.equal(afterLeft.replacing, undefined);
  assert.equal(afterRight.replacing, undefined);
  assert.equal(afterLeft.mine.findIndex(unit => unit.active), wantLeft);
  assert.equal(afterRight.mine.findIndex(unit => unit.active), wantRight);
  assert.ok(afterLeft.mine.find(unit => unit.active)!.hp > 0);
  assert.ok(afterRight.mine.find(unit => unit.active)!.hp > 0);
});
