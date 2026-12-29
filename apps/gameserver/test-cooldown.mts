// E13 — isolated cooldown experiment. Live resolveTurn stays unchanged.
// Run from apps/gameserver: node --import tsx --test test-cooldown.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EXPEDITION_CUSTOM_MOVES_LIVE, parseStoredLoadout } from "@wildloom/protocol";
import {
  STATUS_FAMILY, buildTeam, createBattle, maxHpFor, refStat, resolveTurn,
  type Creature, type Element,
} from "./src/arcadeBattle.js";
import {
  COOLDOWN_POLICIES, LIVE_COOLDOWN_POLICY, LOADOUTS, REPETITION_DECAY,
  CooldownError, chooseCooldownMove, createCooldownBattle, defaultLegalMove,
  formatCooldownLines, legalMoves, parseCooldownMove, playCooldownMatch,
  rejectForcedSkip, resolveCooldownTurn, runCooldownReport,
} from "./src/cooldown.js";

function creature(name: string, element: Element = "Ember", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical", statuses: [],
  };
}

const duelTeams = () => ({
  p1: [creature("One", "Ember")],
  p2: [creature("Two", "Tide")],
});

test("live cooldown stays off and live combat does not import the experiment", () => {
  assert.equal(LIVE_COOLDOWN_POLICY, "none");
  assert.equal(typeof EXPEDITION_CUSTOM_MOVES_LIVE, "boolean");
  assert.deepEqual([...COOLDOWN_POLICIES], ["none", "one-turn", "repetition-decay"]);
  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  const arcade = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  assert.equal(expedition.includes("cooldown"), false);
  assert.equal(arcade.includes("from \"./cooldown"), false);
});

test("policy none matches live resolveTurn on the beginner preset", () => {
  const live = createBattle(11, "A", [creature("One")], "B", [creature("Two", "Tide")]);
  const experiment = createCooldownBattle(11, [creature("One")], [creature("Two", "Tide")], {
    policy: "none",
  });
  const turns: [string, string][] = [["strike", "guard"], ["setup", "strike"], ["strike", "strike"]];
  for (const [a, b] of turns) {
    const liveOut = resolveTurn(live, a as "strike" | "guard" | "setup", b as "strike" | "guard" | "setup");
    const expOut = resolveCooldownTurn(experiment, a, b).outcome;
    assert.equal(expOut.p1Hp, liveOut.p1Hp);
    assert.equal(expOut.p2Hp, liveOut.p2Hp);
    assert.equal(experiment.battle.turn, live.turn);
  }
});

test("one-turn cooldown locks the last move when another action remains", () => {
  const { p1, p2 } = duelTeams();
  const experiment = createCooldownBattle(3, p1, p2, {
    policy: "one-turn",
    p1Loadout: LOADOUTS.pair,
    p2Loadout: LOADOUTS.pair,
  });
  assert.deepEqual(legalMoves(experiment, "p1").map(move => move.id).sort(), ["e13.brace.pair", "e13.slam.pair"]);
  resolveCooldownTurn(experiment, "e13.slam.pair", "e13.brace.pair");
  const legal = legalMoves(experiment, "p1").map(move => move.id);
  assert.deepEqual(legal, ["e13.brace.pair"]);
  assert.throws(
    () => parseCooldownMove(experiment, "p1", "e13.slam.pair"),
    (err: unknown) => err instanceof CooldownError && /not a legal action/.test(err.message),
  );
});

test("one-turn cooldown never empties the legal set or skips a turn", () => {
  const { p1, p2 } = duelTeams();
  const experiment = createCooldownBattle(5, p1, p2, { policy: "one-turn" });
  experiment.p1.loadout = {
    schema: "expedition.loadout.v1",
    preset: "custom",
    moves: LOADOUTS.pair.moves.slice(0, 1),
  };
  resolveCooldownTurn(experiment, "e13.slam.pair", "strike");
  const legal = legalMoves(experiment, "p1");
  assert.equal(legal.length, 1);
  assert.equal(legal[0]?.id, "e13.slam.pair");
  const trace = resolveCooldownTurn(experiment, "e13.slam.pair", "guard");
  assert.equal(trace.p1Move, "e13.slam.pair");
  assert.ok(experiment.minLegal >= 1);
});

test("forced skipped turns are rejected", () => {
  for (const token of ["skip", "pass", "wait", "", null]) {
    assert.throws(
      () => rejectForcedSkip(token),
      (err: unknown) => err instanceof CooldownError && /skipped/.test(err.message),
    );
  }
  const { p1, p2 } = duelTeams();
  const experiment = createCooldownBattle(7, p1, p2, { policy: "one-turn" });
  assert.throws(
    () => resolveCooldownTurn(experiment, "skip", "strike"),
    (err: unknown) => err instanceof CooldownError && /skipped/.test(err.message),
  );
  assert.equal(experiment.forcedSkips, 1);
  assert.equal(experiment.battle.turn, 0);
});

test("repetition decay keeps every move legal and weakens a repeated Strike", () => {
  const first = createCooldownBattle(11, [creature("One")], [creature("Two", "Tide")], {
    policy: "none",
  });
  resolveCooldownTurn(first, "strike", "setup");
  const firstLoss = first.battle.p2.team[0]!.maxHp - first.battle.p2.team[0]!.hp;

  const decay = createCooldownBattle(11, [creature("One")], [creature("Two", "Tide")], {
    policy: "repetition-decay",
  });
  resolveCooldownTurn(decay, "strike", "setup");
  const afterFirst = decay.battle.p2.team[0]!.hp;
  assert.deepEqual(legalMoves(decay, "p1").map(move => move.id).sort(), ["guard", "setup", "strike"]);
  resolveCooldownTurn(decay, "strike", "setup");
  const secondLoss = afterFirst - decay.battle.p2.team[0]!.hp;
  assert.ok(secondLoss < firstLoss, `second Strike ${secondLoss} should be below first ${firstLoss}`);
  assert.ok(REPETITION_DECAY > 0);
});

test("E11 still rejects a one-move custom loadout; default legal move prefers Strike", () => {
  assert.throws(
    () => parseStoredLoadout({
      preset: "custom",
      moves: [{
        move_id: "e13.slam.only",
        template_id: "expedition.physical.slam",
      }],
    }),
    /Seal/,
  );
  const { p1, p2 } = duelTeams();
  const experiment = createCooldownBattle(9, p1, p2, {
    policy: "none",
    p1Loadout: LOADOUTS.trio,
    p2Loadout: LOADOUTS.trio,
  });
  const picked = defaultLegalMove(legalMoves(experiment, "p1"));
  assert.equal(picked.liveAction, "strike");
  const spam = chooseCooldownMove(experiment, "p1", "spam", () => 0);
  assert.equal(spam, "e13.blast.trio");
});

test("sample loadouts stay legal and every policy leaves a valid action", () => {
  for (const id of ["pair", "trio", "eight"] as const) {
    assert.equal(LOADOUTS[id].preset, "custom");
    assert.ok(LOADOUTS[id].moves.length >= 2);
  }
  for (const policy of COOLDOWN_POLICIES) {
    const played = playCooldownMatch(0, {
      policy, loadout: "pair", format: "1v1", request: "spam",
    });
    assert.equal(played.forcedSkips, 0);
    assert.ok(played.minLegal >= 1);
    assert.ok(played.turns > 0);
  }
});

test("small report compares the three policies without forced skips", () => {
  const report = runCooldownReport({ seeds: 4, seedStart: 0 });
  assert.equal(report.livePolicy, "none");
  assert.equal(typeof report.customMovesLive, "boolean");
  assert.equal(report.samples.length, 3 * 4 * 2 * 2);
  for (const sample of report.samples) {
    assert.equal(sample.forcedSkips, 0);
    assert.ok(sample.minLegal >= 1);
    assert.ok(sample.medianTurns >= 1);
  }
  const none = report.samples.find(sample =>
    sample.policy === "none" && sample.loadout === "pair" && sample.format === "1v1" && sample.request === "spam");
  const oneTurn = report.samples.find(sample =>
    sample.policy === "one-turn" && sample.loadout === "pair" && sample.format === "1v1" && sample.request === "spam");
  assert.ok(none && oneTurn);
  assert.ok(none.topShare >= oneTurn.topShare);
  assert.ok(oneTurn.deadTurnRate > none.deadTurnRate);
  const lines = formatCooldownLines(report);
  assert.match(lines[0]!, /live policy none/);
});
