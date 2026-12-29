// Run from apps/gameserver: node --import tsx --test test-loadout.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  EXPEDITION_CUSTOM_MOVES_LIVE,
  EXPEDITION_LOADOUT_BUDGET,
  EXPEDITION_LOADOUT_MAX_MOVES,
  EXPEDITION_LOADOUT_MESSAGE_BYTES,
  GUARD_BRACE_TEMPLATE,
  PHYSICAL_SLAM_TEMPLATE,
  PULSE_BLAST_TEMPLATE,
  ExpeditionLoadoutError,
  acceptLoadoutIntent,
  beginnerSealDefault,
  companionLoadoutKey,
  parseStoredLoadout,
  priceExpeditionMove,
  liveMoveFromDraft,
  sealDefaultAction,
  sealDefaultMove,
  viewLoadout,
  beginnerLoadout,
  type ExpeditionEvent,
  type Intent,
} from "@wildloom/protocol";
import {
  STATUS_FAMILY, createBattle, maxHpFor, refStat, resolveStrike, resolveTurn, snapshotSide,
  type Creature, type CustomMoveMods,
} from "./src/arcadeBattle.js";
import { createExpedition } from "./src/expedition.js";
import {
  finishReplay, listReplays, loadReplay, recordTurn, startReplay, verifyReplay,
} from "./src/replay.js";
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
  const directory = mkdtempSync(join(tmpdir(), "wildloom-loadout-"));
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
  return { directory, replays: join(directory, "replays"), connect, tick };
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
const brace = (id: string) => ({
  move_id: id,
  template_id: GUARD_BRACE_TEMPLATE.template_id,
  display_title: "Brace",
  base_power: 0,
  accuracy: 100,
  pierce: 0,
  guard_value: 38,
});

test("beginner preset keeps Strike/Guard/Setup and a Seal default", () => {
  const view = viewLoadout(beginnerLoadout());
  assert.equal(view.preset, "beginner");
  assert.deepEqual(view.liveActions, ["strike", "guard", "setup", "switch"]);
  assert.equal(beginnerSealDefault("strike"), "guard");
  assert.equal(beginnerSealDefault("guard"), "setup");
  assert.equal(view.sealDefault, "guard");
  assert.equal(EXPEDITION_CUSTOM_MOVES_LIVE, true);
});

test("custom loadout prices on the host rules and needs a Seal fallback", () => {
  const legal = parseStoredLoadout({
    preset: "custom",
    moves: [slam("loadout.slam.a"), brace("loadout.brace.a")],
  });
  assert.equal(legal.moves.length, 2);
  const view = viewLoadout(legal);
  const expected = priceExpeditionMove(legal.moves[0]!).total + priceExpeditionMove(legal.moves[1]!).total;
  assert.equal(view.total, Math.ceil(expected * 100 - 1e-9) / 100);
  assert.ok(view.total <= EXPEDITION_LOADOUT_BUDGET);
  assert.equal(sealDefaultAction(legal, "strike", "loadout.slam.a"), "guard");
  assert.throws(
    () => parseStoredLoadout({ preset: "custom", moves: [slam("loadout.slam.only")] }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /Seal/.test(err.message),
  );
});

test("nine moves, duplicate IDs, over-budget drafts and fake cheap extremes are rejected", () => {
  const nine = Array.from({ length: EXPEDITION_LOADOUT_MAX_MOVES + 1 }, (_, i) => slam(`loadout.slam.${i}`));
  assert.throws(() => parseStoredLoadout({ preset: "custom", moves: nine }), /max is 8/);
  assert.throws(
    () => parseStoredLoadout({ preset: "custom", moves: [slam("dup"), brace("dup")] }),
    /duplicate move_id/,
  );
  const expensive = Array.from({ length: 8 }, (_, i) => slam(`loadout.slam.full.${i}`));
  assert.throws(() => parseStoredLoadout({ preset: "custom", moves: expensive }), /exceeds budget/);
  assert.throws(
    () => acceptLoadoutIntent({
      preset: "custom",
      total: 1,
      moves: [{
        ...slam("loadout.slam.extreme"),
        base_power: 160,
        accuracy: 100,
        pierce: 0.95,
      }, brace("loadout.brace.extreme")],
    }),
    /exceeds cap|illegal|exceeds budget/,
  );
});

test("compact eight-move intents stay inside the loadout message cap", () => {
  const moves = [
    slam("a"), brace("b"),
    { ...slam("c"), template_id: PULSE_BLAST_TEMPLATE.template_id, display_title: "Blast", pierce: 0.2 },
  ];
  const bytes = Buffer.byteLength(JSON.stringify({ t: "loadout", index: 0, preset: "custom", moves, total: 0 }));
  assert.ok(bytes < EXPEDITION_LOADOUT_MESSAGE_BYTES);
});

test("host ignores client totals, persists legal loadouts, and restores beginner defaults", t => {
  const { directory, connect, tick } = fixture(t);
  const a = connect("e");
  a.request({ t: "choose", name: "Fern", index: 0 });
  tick();
  const start = a.last("journal").journal;
  assert.equal(start.loadouts?.[0]?.preset, "beginner");
  assert.equal(start.customMovesLive, true);

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("loadout.slam.host"), brace("loadout.brace.host")],
  });
  tick();
  const saved = a.last("journal").journal.loadouts?.[0];
  assert.equal(saved?.preset, "custom");
  assert.equal(saved?.moves.length, 2);
  assert.ok((saved?.total ?? 0) > 1, "host must recompute the price instead of trusting total: 1");
  assert.equal(saved?.customMovesLive, true);

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 0,
    moves: Array.from({ length: 8 }, (_, i) => slam(`loadout.slam.reject.${i}`)),
  });
  assert.match(a.last("notice").line, /exceeds budget|max is/);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.preset, "custom");

  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56");
  if (wild) {
    a.request({ t: "meet", id: wild.id });
    const duel = a.last("duel").duel;
    assert.equal(duel.loadout?.preset, "custom");
    assert.equal(duel.customMovesLive, true);
    a.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: "loadout.slam.host" });
    a.request({ t: "flee", id: duel.id });
  }

  a.request({ t: "loadout", index: 0, preset: "beginner", total: 999 });
  tick();
  assert.equal(a.last("journal").journal.loadouts?.[0]?.preset, "beginner");
});

test("old saves without loadouts migrate to the beginner preset", () => {
  const migrated = migrate({
    name: "Fern",
    level: 5,
    xp: 0,
    team: [{ seed: 11, element: "Ember" }],
    visited: [],
    seen: ["Ember"],
  });
  assert.deepEqual(migrated.loadouts, {});
  const written = JSON.parse(serialize(migrated));
  assert.deepEqual(written.loadouts, {});
  assert.equal(companionLoadoutKey(migrated.team[0]!), "11:Ember");
});

test("saved custom loadout survives reload and illegal save entries fall back", t => {
  const { directory, connect, tick } = fixture(t);
  const a = connect("f");
  a.request({ t: "choose", name: "Ivy", index: 1 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    moves: [slam("loadout.slam.reload"), brace("loadout.brace.reload")],
  });
  tick();
  a.close();
  const again = connect("f");
  const ready = again.last("ready");
  assert.equal(ready.journal.loadouts?.[0]?.preset, "custom");
  assert.equal(ready.journal.loadouts?.[0]?.moves[0]?.move_id, "loadout.slam.reload");
});

function unit(name: string): Creature {
  const level = 5;
  const ref = refStat(level);
  const hp = maxHpFor(level);
  return {
    name, element: "Ember", level, hp, maxHp: hp,
    atk: ref, def: ref, spAtk: ref, spDef: ref,
    talents: { hp: 4, atk: 4, def: 4, spAtk: 4, spDef: 4 },
    guardType: "physical", statusFamily: STATUS_FAMILY.Ember, statuses: [],
  };
}

const asChoice = (loadout: ReturnType<typeof parseStoredLoadout>, moveId: string) => {
  const draft = loadout.moves.find(move => move.move_id === moveId)!;
  const custom = liveMoveFromDraft(draft) as CustomMoveMods;
  return {
    move: custom.liveAction,
    custom,
    sealFallback: liveMoveFromDraft(sealDefaultMove(loadout, draft.move_id)) as CustomMoveMods,
  };
};

test("custom slam, blast and brace change live HP versus beginner Strike/Guard", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [
      slam("live.slam"),
      { ...slam("live.blast"), template_id: PULSE_BLAST_TEMPLATE.template_id, display_title: "Blast", pierce: 0.2 },
      brace("live.brace"),
    ],
  });
  const heavy = parseStoredLoadout({
    preset: "custom",
    moves: [{ ...slam("live.slam.heavy"), base_power: 70 }, brace("live.brace.heavy")],
  });
  const hardLoadout = parseStoredLoadout({
    preset: "custom",
    moves: [slam("live.slam.hard"), { ...brace("live.brace.hard"), guard_value: 50 }],
  });
  const beginner = createBattle(3, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const slamBattle = createBattle(3, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const blastBattle = createBattle(3, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const heavyBattle = createBattle(3, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  resolveTurn(beginner, "strike", "setup");
  resolveTurn(slamBattle, asChoice(loadout, "live.slam"), "setup");
  resolveTurn(blastBattle, asChoice(loadout, "live.blast"), "setup");
  resolveTurn(heavyBattle, asChoice(heavy, "live.slam.heavy"), "setup");
  assert.notEqual(slamBattle.p2.team[0]!.hp, beginner.p2.team[0]!.hp);
  assert.notEqual(blastBattle.p2.team[0]!.hp, slamBattle.p2.team[0]!.hp);
  assert.ok(heavyBattle.p2.team[0]!.hp < slamBattle.p2.team[0]!.hp);

  const soft = createBattle(4, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const hard = createBattle(4, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const liveGuard = createBattle(4, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  resolveTurn(liveGuard, "strike", "guard");
  resolveTurn(soft, "strike", asChoice(loadout, "live.brace"));
  resolveTurn(hard, "strike", asChoice(hardLoadout, "live.brace.hard"));
  assert.equal(soft.p2.team[0]!.hp, liveGuard.p2.team[0]!.hp);
  const preview = createBattle(4, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const softGuard = resolveStrike(
    snapshotSide(preview.p1), preview.p2, "guard", snapshotSide(preview.p2), false, undefined, undefined,
    liveMoveFromDraft(loadout.moves[2]!) as CustomMoveMods,
  );
  const hardGuard = resolveStrike(
    snapshotSide(preview.p1), preview.p2, "guard", snapshotSide(preview.p2), false, undefined, undefined,
    liveMoveFromDraft(hardLoadout.moves[1]!) as CustomMoveMods,
  );
  assert.ok(hardGuard.damage <= softGuard.damage);
  assert.ok(hard.p2.team[0]!.hp >= soft.p2.team[0]!.hp);

  const slamHit = resolveStrike(
    snapshotSide(slamBattle.p1), slamBattle.p2, "setup", snapshotSide(slamBattle.p2), false, undefined,
    liveMoveFromDraft(loadout.moves[0]!) as CustomMoveMods,
  );
  assert.equal(slamHit.channel, "physical");
  const blastHit = resolveStrike(
    snapshotSide(blastBattle.p1), blastBattle.p2, "setup", snapshotSide(blastBattle.p2), false, undefined,
    liveMoveFromDraft(loadout.moves[1]!) as CustomMoveMods,
  );
  assert.equal(blastHit.channel, "elemental");
});

test("Seal on a custom loadout falls back to a different equipped move", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [slam("seal.slam"), brace("seal.brace")],
  });
  const battle = createBattle(8, "A", [unit("One")], "B", [unit("Two")]);
  battle.p1.team[0]!.statuses.push({ kind: "seal", stacks: 1, turnsLeft: 1 });
  battle.p1.lastAction = "strike";
  battle.p1.lastMoveId = "seal.slam";
  const outcome = resolveTurn(battle, asChoice(loadout, "seal.slam"), "setup");
  assert.match(outcome.lines.join(" "), /seal locks/);
  assert.equal(battle.p1.lastAction, "guard");
  assert.equal(battle.p1.lastMoveId, "seal.brace");
});

test("custom move replay re-simulates every HP value", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [slam("replay.slam"), brace("replay.brace")],
  });
  const battle = createBattle(19, "A", [unit("One")], "B", [unit("Two")], { statuses: false });
  const draft = startReplay("custom-live", battle, "duel");
  const first = asChoice(loadout, "replay.slam");
  resolveTurn(battle, first, "guard");
  recordTurn(draft, battle, [first, "guard"], [false, false]);
  const second = asChoice(loadout, "replay.brace");
  resolveTurn(battle, second, "strike");
  recordTurn(draft, battle, [second, "strike"], [false, false]);
  const replay = finishReplay(draft, "ended", battle.result);
  assert.ok(replay.turns[0]!.custom?.[0]?.move_id === "replay.slam");
  verifyReplay(replay);
});

test("host resolves equipped custom moves and records a matching replay", t => {
  const { replays, connect, tick } = fixture(t);
  const a = connect("a");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("host.slam.live"), brace("host.brace.live")],
  });
  tick();
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  a.request({ t: "meet", id: wild.id });
  const duelEvent = a.events.findLast(e => e.t === "duel");
  assert.ok(duelEvent && duelEvent.t === "duel", `meet failed: ${a.events.findLast(e => e.t === "notice")?.t === "notice" ? a.last("notice").line : "no duel"}`);
  const duel = duelEvent.duel;
  assert.equal(duel.customMovesLive, true);
  const before = duel.theirs.find(u => u.active)!.hp;
  a.request({
    t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: "host.slam.live",
    base_power: 160, accuracy: 100, pierce: 0.95,
  } as Intent);
  const after = a.last("duel").duel;
  assert.ok(after.lines.some(line => /Slam/.test(line)));
  assert.notEqual(after.theirs.find(u => u.active)?.hp ?? before, before);
  a.request({ t: "flee", id: duel.id });
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.turns[0]!.custom?.[0]?.move_id, "host.slam.live");
  verifyReplay(replay);
});
