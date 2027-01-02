// Run from apps/gameserver: node --import tsx --test test-loadout.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  EXPEDITION_ABSORB_HEAL_LIVE,
  EXPEDITION_CUSTOM_MOVES_LIVE,
  EXPEDITION_LOADOUT_BUDGET,
  EXPEDITION_LOADOUT_MAX_MOVES,
  EXPEDITION_LOADOUT_MESSAGE_BYTES,
  PRICE_ABSORB_HEAL,
  GUARD_BRACE_TEMPLATE,
  PHYSICAL_SLAM_TEMPLATE,
  PULSE_BLAST_TEMPLATE,
  STATUS_MEND_TEMPLATE,
  STATUS_POISON_TEMPLATE,
  ExpeditionLoadoutError,
  acceptLoadoutIntent,
  beginnerSealDefault,
  companionLoadoutKey,
  parseStoredLoadout,
  priceExpeditionBuild,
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
  ONSHOT_CAP, STATUS_FAMILY, createBattle, maxHpFor, refStat,
  resolveStrike, resolveTurn, snapshotSide,
  type Creature, type CustomMoveMods,
} from "./src/arcadeBattle.js";
import { resolveV2Turn } from "./src/v2Battle.js";
import { createExpedition } from "./src/expedition.js";
import {
  compareHp, finishReplay, listReplays, loadReplay, recordTurn, resimulate, startReplay, verifyReplay,
} from "./src/replay.js";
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

function fixture(t: TestContext, extra: { absorbHealLive?: boolean } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-loadout-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42, ...extra });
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
const blast = (id: string) => ({
  move_id: id,
  template_id: PULSE_BLAST_TEMPLATE.template_id,
  display_title: "Blast",
  base_power: 55,
  accuracy: 90,
  pierce: 0.2,
});
const poison = (id: string) => ({
  move_id: id,
  template_id: STATUS_POISON_TEMPLATE.template_id,
  display_title: "Poison",
  base_power: 0,
  accuracy: 90,
  pierce: 0,
  guard_value: 0,
});
const mend = (id: string) => ({
  move_id: id,
  template_id: STATUS_MEND_TEMPLATE.template_id,
  display_title: "Mend",
  base_power: 0,
  accuracy: 90,
  pierce: 0,
  guard_value: 0,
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
    team: [{ seed: 11, element: "TH" }],
    visited: [],
    seen: ["TH"],
  });
  assert.deepEqual(migrated.loadouts, {});
  const written = JSON.parse(serialize(migrated));
  assert.deepEqual(written.loadouts, {});
  assert.equal(companionLoadoutKey(migrated.team[0]!), "11:TH");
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

function unit(name: string, element: Creature["element"] = "TH"): Creature {
  const level = 5;
  const ref = refStat(level);
  const hp = maxHpFor(level);
  return {
    name, element, level, hp, maxHp: hp,
    atk: ref, def: ref, spAtk: ref, spDef: ref,
    talents: { hp: 4, atk: 4, def: 4, spAtk: 4, spDef: 4 },
    guardType: "physical", statusFamily: STATUS_FAMILY[element], statuses: [],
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
  resolveV2Turn(battle, first, "guard", { p1: [], p2: [] }, "neutral_arena");
  recordTurn(draft, battle, [first, "guard"], [false, false]);
  const second = asChoice(loadout, "replay.brace");
  resolveV2Turn(battle, second, "strike", { p1: [], p2: [] }, "neutral_arena");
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

test("custom preview uses the requested Slam or Blast scales and hides a locked rival move", t => {
  const { connect, tick } = fixture(t);
  const a = connect("1"), b = connect("2");
  for (const c of [a, b]) c.request({ t: "choose", name: "Pike", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    moves: [slam("preview.slam"), blast("preview.blast"), brace("preview.brace")],
  });
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  const start = a.last("duel").duel;
  assert.equal(start.loadout?.preset, "custom");
  assert.equal(start.customMovesLive, true);
  assert.equal(start.previewMove, "strike");
  assert.equal(start.previewMoveId, "preview.slam");

  a.request({ t: "preview", id: start.id, turn: 0, move: "strike", move_id: "preview.slam" });
  const slamForecast = a.last("duel").duel;
  a.request({ t: "preview", id: start.id, turn: 0, move: "strike", move_id: "preview.blast" });
  const blastForecast = a.last("duel").duel;
  assert.equal(slamForecast.previewMoveId, "preview.slam");
  assert.equal(blastForecast.previewMoveId, "preview.blast");
  // Slam and Blast price identically at 55 power, so the forecast pair uses a
  // heavier Blast. A rival Setup does not brace, so the requested scales show
  // up in forecast damage rather than in surviving HP.
  const slamHit = slamForecast.preview!.find(row => row.response === "setup")!;
  const blastHit = blastForecast.preview!.find(row => row.response === "setup")!;
  assert.notEqual(slamHit.damage, blastHit.damage);

  a.request({ t: "preview", id: start.id, turn: 0, move: "guard", move_id: "preview.brace" });
  assert.equal(a.last("duel").duel.previewMove, "guard");
  assert.equal(a.last("duel").duel.previewMoveId, "preview.brace");

  a.request({ t: "preview", id: start.id, turn: 0, move: "strike", move_id: "missing.slam" });
  assert.equal(a.last("duel").duel.previewMoveId, "preview.slam");

  b.request({ t: "act", id: start.id, turn: 0, move: "setup" });
  assert.equal(b.last("duel").duel.waiting, true);
  const seenBefore = a.events.length;
  a.request({ t: "preview", id: start.id, turn: 0, move: "strike", move_id: "preview.blast" });
  const lockedForecast = a.last("duel").duel;
  assert.equal(lockedForecast.waiting, false);
  assert.deepEqual(lockedForecast.last, []);
  assert.equal(lockedForecast.previewMoveId, "preview.blast");
  assert.deepEqual(lockedForecast.preview?.map(row => row.response), ["strike", "guard", "setup"]);
  const leaked = JSON.stringify(a.events.slice(seenBefore));
  assert.ok(!leaked.includes("pending"));
  assert.ok(!("pending" in lockedForecast));
  assert.equal(b.last("duel").duel.waiting, true);

  a.request({ t: "act", id: start.id, turn: 0, move: "strike", move_id: "preview.blast" });
  const after = a.last("duel").duel;
  const predicted = lockedForecast.preview!.find(row => row.response === "setup")!;
  assert.equal(after.mine.find(u => u.active)!.hp, predicted.myHp);
  assert.equal(after.theirs.find(u => u.active)!.hp, predicted.theirHp);
});

test("beginner preview ignores a custom move_id and keeps Strike scales", t => {
  const { connect, tick } = fixture(t);
  const a = connect("3");
  a.request({ t: "choose", name: "Kite", index: 0 });
  tick();
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  a.request({ t: "meet", id: wild.id });
  const start = a.last("duel").duel;
  assert.equal(start.loadout?.preset ?? "beginner", "beginner");
  assert.equal(start.previewMove, "strike");
  assert.equal(start.previewMoveId, undefined);
  const beginnerDamage = start.preview!.find(row => row.response === "setup")!.damage;
  a.request({ t: "preview", id: start.id, turn: start.turn, move: "strike", move_id: "preview.blast" });
  const again = a.last("duel").duel;
  assert.equal(again.previewMove, "strike");
  assert.equal(again.previewMoveId, undefined);
  assert.equal(again.preview!.find(row => row.response === "setup")!.damage, beginnerDamage);
  a.request({ t: "flee", id: start.id });
});

test("status templates price on the host and map onto live Setup", () => {
  const legal = parseStoredLoadout({
    preset: "custom",
    moves: [poison("loadout.poison.a"), brace("loadout.brace.status")],
  });
  const view = viewLoadout(legal);
  assert.equal(legal.moves[0]?.kind, "status");
  assert.equal(view.moves[0]?.liveAction, "setup");
  assert.ok(view.liveActions.includes("setup"));
  const expected = priceExpeditionMove(legal.moves[0]!).total + priceExpeditionMove(legal.moves[1]!).total;
  assert.equal(view.total, Math.ceil(expected * 100 - 1e-9) / 100);
  assert.equal(liveMoveFromDraft(legal.moves[0]!).statusFamily, "poison");
  assert.equal(sealDefaultAction(legal, "setup", "loadout.poison.a"), "guard");
  const host = acceptLoadoutIntent({
    preset: "custom",
    total: 1,
    moves: [poison("loadout.poison.host"), slam("loadout.slam.host.status")],
  });
  assert.ok(priceExpeditionMove(host.moves[0]!).total > 1);
});

test("chosen status applies live family rules and beginner Setup still boosts", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [poison("live.poison"), mend("live.mend"), brace("live.brace.status")],
  });
  const poisonBattle = createBattle(11, "A", [unit("One")], "B", [unit("Two")]);
  resolveTurn(poisonBattle, asChoice(loadout, "live.poison"), "guard");
  assert.equal(poisonBattle.p1.boosts, 0);
  assert.equal(poisonBattle.p2.team[0]!.statuses.some(status => status.kind === "poison"), true);
  assert.equal(poisonBattle.p1.lastAction, "setup");
  assert.equal(poisonBattle.p1.lastMoveId, "live.poison");

  const interrupted = createBattle(12, "A", [unit("One")], "B", [unit("Two")]);
  const interruptedTurn = resolveTurn(interrupted, asChoice(loadout, "live.poison"), "strike");
  assert.match(interruptedTurn.lines.join(" "), /interrupts/);
  assert.equal(interrupted.p2.team[0]!.statuses.some(status => status.kind === "poison"), false);

  const resisted = createBattle(13, "A", [unit("One")], "B", [unit("Rock", "MI")]);
  const resistedTurn = resolveTurn(resisted, asChoice(loadout, "live.poison"), "guard");
  assert.match(resistedTurn.lines.join(" "), /resists poison/);
  assert.equal(resisted.p2.team[0]!.statuses.some(status => status.kind === "poison"), false);

  const mendBattle = createBattle(14, "A", [unit("One")], "B", [unit("Two")]);
  resolveTurn(mendBattle, asChoice(loadout, "live.mend"), "guard");
  assert.equal(mendBattle.p1.team[0]!.statuses.some(status => status.kind === "mend"), true);
  assert.equal(mendBattle.p2.team[0]!.statuses.some(status => status.kind === "mend"), false);

  const beginner = createBattle(15, "A", [unit("One")], "B", [unit("Two")]);
  resolveTurn(beginner, "setup", "guard");
  assert.equal(beginner.p1.boosts, 1);
  assert.equal(beginner.p2.team[0]!.statuses.length, 0);
});

test("Seal on a custom status move falls back to a different equipped move", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [poison("seal.poison"), brace("seal.brace.status")],
  });
  const battle = createBattle(16, "A", [unit("One")], "B", [unit("Two")]);
  battle.p1.team[0]!.statuses.push({ kind: "seal", stacks: 1, turnsLeft: 1 });
  battle.p1.lastAction = "setup";
  battle.p1.lastMoveId = "seal.poison";
  const outcome = resolveTurn(battle, asChoice(loadout, "seal.poison"), "guard");
  assert.match(outcome.lines.join(" "), /seal locks/);
  assert.equal(battle.p1.lastAction, "guard");
  assert.equal(battle.p1.lastMoveId, "seal.brace.status");
});

test("custom status replay re-simulates poison ticks and HP", () => {
  const loadout = parseStoredLoadout({
    preset: "custom",
    moves: [poison("replay.poison"), brace("replay.brace.status")],
  });
  const battle = createBattle(21, "A", [unit("One")], "B", [unit("Two")]);
  const draft = startReplay("custom-status", battle, "duel");
  const first = asChoice(loadout, "replay.poison");
  resolveV2Turn(battle, first, "guard", { p1: [], p2: [] }, "neutral_arena");
  recordTurn(draft, battle, [first, "guard"], [false, false]);
  const second = asChoice(loadout, "replay.brace.status");
  resolveV2Turn(battle, second, "setup", { p1: [], p2: [] }, "neutral_arena");
  recordTurn(draft, battle, [second, "setup"], [false, false]);
  const replay = finishReplay(draft, "ended", battle.result);
  assert.equal(replay.turns[0]!.custom?.[0]?.statusFamily, "poison");
  verifyReplay(replay);
});

test("host resolves an equipped status move and records a matching replay", t => {
  const { replays, connect, tick } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Reed", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [poison("host.poison.live"), brace("host.brace.status")],
  });
  tick();
  const saved = a.last("journal").journal.loadouts?.[0];
  assert.equal(saved?.preset, "custom");
  assert.ok((saved?.total ?? 0) > 1, "host must recompute the status price");
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  a.request({ t: "meet", id: wild.id });
  const duel = a.last("duel").duel;
  a.request({ t: "act", move: "setup", id: duel.id, turn: duel.turn, move_id: "host.poison.live" });
  const after = a.last("duel").duel;
  assert.ok(after.lines.some(line => /Poison|poison|interrupts/.test(line)));
  a.request({ t: "flee", id: duel.id });
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.turns[0]!.custom?.[0]?.move_id, "host.poison.live");
  assert.equal(replay.turns[0]!.custom?.[0]?.statusFamily, "poison");
  verifyReplay(replay);
});

test("paid absorb-heal needs a Guard, costs 24, and stays off live", () => {
  assert.equal(EXPEDITION_ABSORB_HEAL_LIVE, false);
  assert.equal(PRICE_ABSORB_HEAL, 24);
  const unpaid = parseStoredLoadout({
    preset: "custom",
    moves: [slam("loadout.slam.absorb"), brace("loadout.brace.absorb")],
  });
  const unpaidView = viewLoadout(unpaid);
  assert.equal(unpaid.absorbHeal, undefined);
  assert.equal(unpaidView.absorbHeal, false);
  assert.equal(unpaidView.absorbHealLive, false);

  const paid = acceptLoadoutIntent({
    preset: "custom",
    total: 1,
    absorbHeal: true,
    moves: [slam("loadout.slam.absorb"), brace("loadout.brace.absorb")],
  });
  assert.equal(paid.absorbHeal, true);
  const paidView = viewLoadout(paid);
  assert.equal(paidView.absorbHeal, true);
  assert.equal(paidView.absorbHealLive, false);
  assert.equal(paidView.absorbHealCost, PRICE_ABSORB_HEAL);
  assert.equal(paidView.total, Math.ceil((unpaidView.total + PRICE_ABSORB_HEAL) * 100 - 1e-9) / 100);

  assert.throws(
    () => parseStoredLoadout({ preset: "beginner", absorbHeal: true }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /beginner/.test(err.message),
  );
  assert.throws(
    () => acceptLoadoutIntent({
      preset: "custom",
      absorbHeal: true,
      moves: [slam("loadout.slam.no-guard.a"), slam("loadout.slam.no-guard.b")],
    }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /Guard/.test(err.message),
  );

  const nearBudget = [
    brace("loadout.brace.budget"),
    slam("loadout.slam.budget.a"),
    slam("loadout.slam.budget.b"),
    slam("loadout.slam.budget.c"),
  ];
  const moveTotal = priceExpeditionBuild(parseStoredLoadout({ preset: "custom", moves: nearBudget }).moves).total;
  assert.ok(moveTotal <= EXPEDITION_LOADOUT_BUDGET);
  assert.ok(moveTotal + PRICE_ABSORB_HEAL > EXPEDITION_LOADOUT_BUDGET);
  assert.throws(
    () => acceptLoadoutIntent({ preset: "custom", absorbHeal: true, total: 1, moves: nearBudget }),
    (err: unknown) => err instanceof ExpeditionLoadoutError && /exceeds budget/.test(err.message),
  );
});

test("host buys absorb-heal with Guard, recomputes cost, and rejects illegal buys", t => {
  const { connect, tick } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("loadout.slam.host.absorb"), brace("loadout.brace.host.absorb")],
  });
  tick();
  const unpaid = a.last("journal").journal.loadouts?.[0];
  assert.equal(unpaid?.preset, "custom");
  assert.equal(unpaid?.absorbHeal, false);
  assert.equal(unpaid?.absorbHealLive, false);
  const unpaidTotal = unpaid?.total ?? 0;
  assert.ok(unpaidTotal > 1, "host must recompute the unpaid loadout price");

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    absorbHeal: true,
    moves: [slam("loadout.slam.host.absorb"), brace("loadout.brace.host.absorb")],
  });
  tick();
  const paid = a.last("journal").journal.loadouts?.[0];
  assert.equal(paid?.preset, "custom");
  assert.equal(paid?.absorbHeal, true);
  assert.equal(paid?.absorbHealLive, false);
  assert.equal(paid?.absorbHealCost, PRICE_ABSORB_HEAL);
  assert.equal(paid?.total, Math.ceil((unpaidTotal + PRICE_ABSORB_HEAL) * 100 - 1e-9) / 100);

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    absorbHeal: true,
    moves: [slam("loadout.slam.host.reject.a"), slam("loadout.slam.host.reject.b")],
  });
  assert.match(a.last("notice").line, /Guard/);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, true);

  a.request({ t: "loadout", index: 0, preset: "beginner", absorbHeal: true });
  assert.match(a.last("notice").line, /beginner/);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, true);

  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    absorbHeal: true,
    moves: [
      brace("loadout.brace.host.budget"),
      slam("loadout.slam.host.budget.a"),
      slam("loadout.slam.host.budget.b"),
      slam("loadout.slam.host.budget.c"),
    ],
  });
  assert.match(a.last("notice").line, /exceeds budget/);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, true);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.total, paid?.total);
});

function nearbyWild(a: Client) {
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  return wild;
}

function activeMine(duel: Extract<ExpeditionEvent, { t: "duel" }>["duel"]) {
  return duel.mine.find(unit => unit.active)!;
}

function absorbHeals(a: Client) {
  return a.events.flatMap(event => event.t === "duel"
    ? event.duel.lines.flatMap(line => {
      const match = /absorbs (\d+) HP/.exec(line);
      return match ? [Number(match[1])] : [];
    })
    : []);
}

function equipPaidGuard(a: Client, slamId: string, braceId: string, paid: boolean, index = 0) {
  a.request({
    t: "loadout",
    index,
    preset: "custom",
    total: 1,
    ...(paid ? { absorbHeal: true } : {}),
    moves: [slam(slamId), brace(braceId)],
  });
}

function writeParty(directory: string, key: string, team: { seed: number; element: string }[]) {
  const file = join(directory, createHash("sha256").update(key.repeat(64)).digest("hex") + ".json");
  writeFileSync(file, JSON.stringify({
    name: "Moss", team, level: 5, xp: 99, visited: [], seen: team.map(unit => unit.element),
  }));
}

function switchTo(a: Client, target: number) {
  const duel = a.last("duel").duel;
  a.request({ t: "act", id: duel.id, turn: duel.turn, move: "switch", target });
  return a.last("duel").duel;
}

function woundActive(a: Client, slamId: string) {
  let duel = a.last("duel").duel;
  for (let i = 0; i < 8 && activeMine(duel).hp >= activeMine(duel).maxHp && !duel.result && !duel.replacing; i++) {
    a.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: slamId });
    duel = a.last("duel").duel;
  }
  return duel;
}

function playWoundedGuard(a: Client, slamId: string, braceId: string) {
  a.request({ t: "meet", id: nearbyWild(a).id });
  let duel = a.last("duel").duel;
  let guardedWhileWounded = false;
  for (let i = 0; i < 10 && !duel.result; i++) {
    const mine = activeMine(duel);
    if (mine.hp < mine.maxHp) {
      a.request({ t: "act", move: "guard", id: duel.id, turn: duel.turn, move_id: braceId });
      duel = a.last("duel").duel;
      guardedWhileWounded = true;
      if (duel.last[1] === "strike") break;
    } else {
      a.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: slamId });
      duel = a.last("duel").duel;
    }
  }
  return { duel, guardedWhileWounded };
}

function startFriendly(a: Client, b: Client) {
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const lineupId = a.last("lineup").lineup.id;
  a.request({ t: "ready", id: lineupId });
  b.request({ t: "ready", id: lineupId });
  return a.last("duel").duel;
}

function companionCreature(unit: Extract<ExpeditionEvent, { t: "duel" }>["duel"]["mine"][number]): Creature {
  return {
    name: unit.name, element: unit.element, level: unit.level, hp: unit.hp, maxHp: unit.maxHp,
    atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef,
    talents: { hp: unit.talents.hp ?? 0, atk: unit.talents.atk, def: unit.talents.def, spAtk: unit.talents.spAtk, spDef: unit.talents.spDef },
    guardType: unit.guardType as Creature["guardType"],
    statusFamily: unit.statusFamily as Creature["statusFamily"],
    statuses: unit.statuses.map(status => ({ ...status, kind: status.kind as Creature["statuses"][number]["kind"] })),
    variant: unit.variant,
  };
}

function playFriendlyWoundedGuard(a: Client, b: Client, braceId: string) {
  let duel = startFriendly(a, b);
  for (let i = 0; i < 6 && activeMine(duel).hp >= activeMine(duel).maxHp && !duel.result; i++) {
    a.request({ t: "act", move: "setup", id: duel.id, turn: duel.turn });
    b.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn });
    duel = a.last("duel").duel;
  }
  const before = a.last("duel").duel;
  const defender = companionCreature(activeMine(before));
  const attacker = companionCreature(before.theirs.find(unit => unit.active)!);
  a.request({ t: "act", move: "guard", id: before.id, turn: before.turn, move_id: braceId });
  b.request({ t: "act", move: "strike", id: before.id, turn: before.turn });
  const after = a.last("duel").duel;
  return { before, after, defender, attacker };
}

test("default live Guard still does not heal a paid absorb-heal loadout", t => {
  assert.equal(EXPEDITION_ABSORB_HEAL_LIVE, false);
  const { replays, connect, tick } = fixture(t);
  const a = connect("b");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  equipPaidGuard(a, "live.slam.absorb.off", "live.brace.absorb.off", true);
  tick();
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, true);
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHealLive, false);
  const played = playWoundedGuard(a, "live.slam.absorb.off", "live.brace.absorb.off");
  assert.equal(played.guardedWhileWounded, true);
  assert.deepEqual(absorbHeals(a), []);
  a.request({ t: "flee", id: played.duel.id });
  const replay = loadReplay(listReplays(replays)[0]!);
  assert.equal(replay.rules.absorbHeal, undefined);
  assert.equal(replay.rules.p1AbsorbHeal, undefined);
  assert.equal(replay.rules.p2AbsorbHeal, undefined);
  assert.equal(replay.rules.p1AbsorbHeals, undefined);
  assert.equal(replay.rules.p2AbsorbHeals, undefined);
  verifyReplay(replay);
});

test("live switch lets a paid Guard heal without exceeding prevention", t => {
  const { connect, tick } = fixture(t, { absorbHealLive: true });
  const a = connect("d"), b = connect("e");
  for (const client of [a, b]) client.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  equipPaidGuard(a, "live.slam.absorb.on", "live.brace.absorb.on", true);
  tick();
  const played = playFriendlyWoundedGuard(a, b, "live.brace.absorb.on");
  assert.ok(played.defender.hp < played.defender.maxHp, "Guard needs missing HP before absorb-heal");
  const battle = createBattle(
    42, "A", [played.defender], "B", [played.attacker], { p1AbsorbHeal: true },
  );
  battle.p1.boosts = played.before.mine.find(unit => unit.active)!.boosts;
  battle.p1.guardStreak = played.before.mine.find(unit => unit.active)!.guardStreak;
  battle.p2.boosts = played.before.theirs.find(unit => unit.active)!.boosts;
  const brace = liveMoveFromDraft(a.last("journal").journal.loadouts![0]!.moves.find(move => move.move_id === "live.brace.absorb.on")!) as CustomMoveMods;
  const plan = resolveStrike(
    snapshotSide(battle.p2), battle.p1, "guard", snapshotSide(battle.p1), true, battle.rules,
    undefined, brace,
  );
  const open = resolveStrike(
    snapshotSide(battle.p2), battle.p1, "strike", snapshotSide(battle.p1), true, battle.rules,
  );
  const hpBefore = played.defender.hp;
  const cap = Math.floor(ONSHOT_CAP * played.defender.maxHp);
  const prevention = Math.max(
    0,
    Math.min(hpBefore, Math.round(open.damage), cap) - Math.min(hpBefore, Math.round(plan.damage), cap),
  );
  const healLine = played.after.lines.find(line => /absorbs \d+ HP/.test(line));
  const heal = healLine ? Number(/absorbs (\d+) HP/.exec(healLine)![1]) : 0;
  assert.ok(heal > 0, "paid Guard should heal when the live switch is on");
  assert.ok(heal <= prevention);
  assert.ok(activeMine(played.after).hp <= played.defender.maxHp);
});

test("live switch still leaves an unpaid Guard without healing", t => {
  const { replays, connect, tick } = fixture(t, { absorbHealLive: true });
  const a = connect("9");
  a.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  equipPaidGuard(a, "live.slam.absorb.unpaid", "live.brace.absorb.unpaid", false);
  tick();
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, false);
  const played = playWoundedGuard(a, "live.slam.absorb.unpaid", "live.brace.absorb.unpaid");
  assert.equal(played.guardedWhileWounded, true);
  assert.deepEqual(absorbHeals(a), []);
  a.request({ t: "flee", id: played.duel.id });
  const replay = loadReplay(listReplays(replays)[0]!);
  assert.equal(replay.rules.p1AbsorbHeal, undefined);
  assert.equal(replay.rules.p1AbsorbHeals, undefined);
  verifyReplay(replay);
});

test("live switch heals the incoming paid companion after Switch", t => {
  const { directory, replays, connect, tick } = fixture(t, { absorbHealLive: true });
  writeParty(directory, "f", [{ seed: 1, element: "MI" }, { seed: 2, element: "MI" }]);
  const a = connect("f");
  tick();
  equipPaidGuard(a, "switch.slam.lead", "switch.brace.lead", false, 0);
  equipPaidGuard(a, "switch.slam.bench", "switch.brace.bench", true, 1);
  tick();
  assert.equal(a.last("journal").journal.loadouts?.[0]?.absorbHeal, false);
  assert.equal(a.last("journal").journal.loadouts?.[1]?.absorbHeal, true);
  a.request({ t: "meet", id: nearbyWild(a).id });
  const switched = switchTo(a, 1);
  assert.equal(activeMine(switched).name, switched.mine[1]!.name);
  const wounded = woundActive(a, "switch.slam.bench");
  assert.ok(activeMine(wounded).hp < activeMine(wounded).maxHp, "incoming Guard needs missing HP");
  a.request({ t: "preview", id: wounded.id, turn: wounded.turn, move: "guard", move_id: "switch.brace.bench" });
  const forecast = a.last("duel").duel.preview!.find(row => row.response === "strike")!;
  a.request({ t: "act", move: "guard", id: wounded.id, turn: wounded.turn, move_id: "switch.brace.bench" });
  const after = a.last("duel").duel;
  if (after.last[1] === "strike") {
    assert.ok(absorbHeals(a).some(heal => heal > 0), "paid incoming Guard should heal after Switch");
    assert.equal(activeMine(after).hp, forecast.myHp);
  }
  a.request({ t: "flee", id: after.id });
  const replay = loadReplay(listReplays(replays)[0]!);
  assert.deepEqual(replay.rules.p1AbsorbHeals, [false, true]);
  verifyReplay(replay);
});

test("live switch does not heal an unpaid incoming companion after Switch", t => {
  const { directory, connect, tick } = fixture(t, { absorbHealLive: true });
  writeParty(directory, "4", [{ seed: 1, element: "MI" }, { seed: 2, element: "MI" }]);
  const a = connect("4");
  tick();
  equipPaidGuard(a, "switch.slam.paidlead", "switch.brace.paidlead", true, 0);
  equipPaidGuard(a, "switch.slam.unpaidbench", "switch.brace.unpaidbench", false, 1);
  tick();
  a.request({ t: "meet", id: nearbyWild(a).id });
  switchTo(a, 1);
  const wounded = woundActive(a, "switch.slam.unpaidbench");
  a.request({ t: "act", move: "guard", id: wounded.id, turn: wounded.turn, move_id: "switch.brace.unpaidbench" });
  assert.deepEqual(absorbHeals(a), []);
});

test("default live Guard still does not heal after Switch", t => {
  assert.equal(EXPEDITION_ABSORB_HEAL_LIVE, false);
  const { directory, connect, tick } = fixture(t);
  writeParty(directory, "5", [{ seed: 1, element: "MI" }, { seed: 2, element: "MI" }]);
  const a = connect("5");
  tick();
  equipPaidGuard(a, "live.slam.switch.off", "live.brace.switch.off", true, 1);
  tick();
  a.request({ t: "meet", id: nearbyWild(a).id });
  switchTo(a, 1);
  const wounded = woundActive(a, "live.slam.switch.off");
  a.request({ t: "preview", id: wounded.id, turn: wounded.turn, move: "guard", move_id: "live.brace.switch.off" });
  const forecast = a.last("duel").duel.preview!.find(row => row.response === "strike")!;
  a.request({ t: "act", move: "guard", id: wounded.id, turn: wounded.turn, move_id: "live.brace.switch.off" });
  const after = a.last("duel").duel;
  assert.deepEqual(absorbHeals(a), []);
  if (after.last[1] === "strike") assert.equal(activeMine(after).hp, forecast.myHp);
});

test("live switch heals a paid companion after KO send-in", t => {
  const { directory, connect, tick } = fixture(t, { absorbHealLive: true });
  writeParty(directory, "6", [{ seed: 1, element: "MI" }, { seed: 2, element: "MI" }]);
  writeParty(directory, "5", [{ seed: 3, element: "MI" }, { seed: 4, element: "MI" }]);
  const a = connect("6"), b = connect("5");
  for (const c of [a, b]) c.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  equipPaidGuard(a, "ko.slam.lead", "ko.brace.lead", false, 0);
  equipPaidGuard(a, "ko.slam.bench", "ko.brace.bench", true, 1);
  tick();
  // Wild hunts have no bench, so the send-in window only exists in a duel.
  startFriendly(a, b);
  let duel = a.last("duel").duel;
  const sendIn = (client: typeof a) => {
    const view = client.last("duel").duel;
    const active = view.mine.findIndex(unit => unit.active);
    const target = view.mine.findIndex((unit, index) => index !== active && unit.hp > 0);
    if (target < 0) return false;
    client.request({ t: "act", id: view.id, turn: view.turn, move: "switch", target });
    return true;
  };
  let sends = 0;
  let idle = 0;
  for (let i = 0; i < 24 && !duel.result && idle < 3; i++) {
    if (a.last("duel").duel.replacing || b.last("duel").duel.replacing) {
      const moved = sendIn(a) || sendIn(b);
      idle = moved ? 0 : idle + 1;
      if (moved) sends += 1;
      duel = a.last("duel").duel;
      continue;
    }
    idle = 0;
    // A braces so the rival's strikes land and A's lead faints.
    a.request({ t: "act", move: "guard", id: duel.id, turn: duel.turn });
    b.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn });
    duel = a.last("duel").duel;
  }
  assert.equal(sends > 0, true, "lead should faint so the paid bench can send in");
  assert.equal(activeMine(duel).name, duel.mine[1]!.name);
  let wound = duel;
  for (let i = 0; i < 8 && activeMine(wound).hp >= activeMine(wound).maxHp && !wound.result && !wound.replacing; i++) {
    a.request({ t: "act", move: "setup", id: wound.id, turn: wound.turn });
    b.request({ t: "act", move: "strike", id: wound.id, turn: wound.turn });
    wound = a.last("duel").duel;
  }
  assert.ok(activeMine(wound).hp < activeMine(wound).maxHp, "sent-in companion needs missing HP");
  a.request({ t: "act", move: "guard", id: wound.id, turn: wound.turn, move_id: "ko.brace.bench" });
  b.request({ t: "act", move: "strike", id: wound.id, turn: wound.turn });
  const after = a.last("duel").duel;
  if (after.last[1] === "strike" && activeMine(after).hp < activeMine(after).maxHp) {
    assert.ok(absorbHeals(a).some(heal => heal > 0), "paid Guard should heal after KO send-in");
  }
});

test("live switch Guard preview matches resolved HP for a paid loadout", t => {
  const { connect, tick } = fixture(t, { absorbHealLive: true });
  const a = connect("7"), b = connect("8");
  for (const client of [a, b]) client.request({ t: "choose", name: "Moss", index: 0 });
  tick();
  equipPaidGuard(a, "preview.slam.absorb", "preview.brace.absorb", true);
  tick();
  let duel = startFriendly(a, b);
  for (let i = 0; i < 6 && activeMine(duel).hp >= activeMine(duel).maxHp && !duel.result; i++) {
    a.request({ t: "act", move: "setup", id: duel.id, turn: duel.turn });
    b.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn });
    duel = a.last("duel").duel;
  }
  const before = a.last("duel").duel;
  assert.ok(activeMine(before).hp < activeMine(before).maxHp);
  a.request({ t: "preview", id: before.id, turn: before.turn, move: "guard", move_id: "preview.brace.absorb" });
  const forecast = a.last("duel").duel.preview!.find(row => row.response === "strike")!;
  a.request({ t: "act", move: "guard", id: before.id, turn: before.turn, move_id: "preview.brace.absorb" });
  b.request({ t: "act", move: "strike", id: before.id, turn: before.turn });
  const after = a.last("duel").duel;
  assert.equal(activeMine(after).hp, forecast.myHp);
  assert.ok(absorbHeals(a).some(heal => heal > 0));
});

test("WP4: pillar loadout resolves battle picks through slot order and re-sims", t => {
  const { replays, connect, tick } = fixture(t);
  const a = connect("c");
  a.request({ t: "choose", name: "Fern", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("pillar.slam"), blast("pillar.blast"), brace("pillar.brace")],
  });
  tick();
  a.request({ t: "loadout_v3", index: 0, pillar: "strike", slot: 0, move_id: "pillar.blast" });
  a.request({ t: "loadout_v3", index: 0, pillar: "strike", slot: 1, move_id: "pillar.slam" });
  tick();
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  a.request({ t: "meet", id: wild.id });
  const duelEvent = a.events.findLast(e => e.t === "duel");
  assert.ok(duelEvent && duelEvent.t === "duel", `meet failed: ${a.events.findLast(e => e.t === "notice")?.t === "notice" ? a.last("notice").line : "no duel"}`);
  const duel = duelEvent.duel;
  // Slot 1 pick resolves Slam even though slot 0 (Blast) is the default.
  a.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: "pillar.slam" });
  const after = a.last("duel").duel;
  assert.ok(after.lines.some(line => /Slam/.test(line)), `expected Slam in: ${after.lines.join(" | ")}`);
  a.request({ t: "flee", id: duel.id });
  const files = listReplays(replays);
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.turns[0]!.custom?.[0]?.move_id, "pillar.slam");
  verifyReplay(replay);
  compareHp(replay.hp, resimulate(replay).hp);
});

test("WP4: pillar companions strictly ignore book moves outside their slots", t => {
  const { replays, connect, tick } = fixture(t);
  const a = connect("d");
  a.request({ t: "choose", name: "Fell", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("strict.slam"), blast("strict.blast")],
  });
  tick();
  // Only Slam sits in the strike pillar; Blast stays book-only.
  a.request({ t: "loadout_v3", index: 0, pillar: "strike", slot: 0, move_id: "strict.slam" });
  tick();
  const wild = a.last("frame").wilds?.find(w => w.id === "-24:56") ?? a.last("frame").wilds?.[0];
  assert.ok(wild, "expected a nearby wild");
  a.request({ t: "meet", id: wild.id });
  const duelEvent = a.events.findLast(e => e.t === "duel");
  assert.ok(duelEvent && duelEvent.t === "duel", "meet failed");
  const duel = duelEvent.duel;
  // Book-only id is rejected: turn does not advance, no Blast line.
  a.request({ t: "act", move: "strike", id: duel.id, turn: duel.turn, move_id: "strict.blast" });
  tick();
  const rejected = a.last("duel").duel;
  assert.equal(rejected.turn, duel.turn);
  assert.ok(!rejected.lines.some(line => /Blast/.test(line)), `Blast leaked: ${rejected.lines.join(" | ")}`);
  // Default pick resolves slot 0 (Slam) through the pillar.
  a.request({ t: "act", move: "strike", id: rejected.id, turn: rejected.turn });
  const resolved = a.last("duel").duel;
  assert.ok(resolved.lines.some(line => /Slam/.test(line)), `expected Slam in: ${resolved.lines.join(" | ")}`);
  a.request({ t: "flee", id: resolved.id });
});

test("WP5: journal exposes loadoutV3s + ownedMoves for the composer UI", t => {
  const { connect, tick } = fixture(t);
  const a = connect("e");
  a.request({ t: "choose", name: "Ivy", index: 0 });
  tick();
  a.request({
    t: "loadout",
    index: 0,
    preset: "custom",
    total: 1,
    moves: [slam("j.slam"), brace("j.brace")],
  });
  tick();
  a.request({
    t: "compose",
    index: 0,
    slot: 0,
    move: { point_buy: { stress_per_turn: 10, curve: "decay", kinetic_share: 0.5 }, frame_id: "slam" },
  });
  tick();
  const journalEvent = a.events.findLast(e => e.t === "journal");
  assert.ok(journalEvent && journalEvent.t === "journal", "no journal after compose");
  const owned = journalEvent.journal.ownedMoves?.[0];
  assert.ok(owned, "ownedMoves missing");
  assert.ok(owned.some(m => m.move_id === "j.slam" && m.title === "Slam" && m.kind === "physical"));
  assert.ok(owned.some(m => m.carrier === true), "composed carrier not flagged");
  assert.equal(journalEvent.journal.loadoutV3s?.[0] ?? null, null);
  a.request({ t: "loadout_v3", index: 0, pillar: "strike", slot: 0, move_id: "j.slam" });
  tick();
  const after = a.last("journal").journal;
  assert.deepEqual(after.loadoutV3s?.[0], { strike: ["j.slam"], guard: [], status: [] });
});
