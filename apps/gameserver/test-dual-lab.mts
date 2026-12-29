// E05 — opt-in dual-element lab and Open Arena lookup.
// Default live hunts stay single-affinity. Run from apps/gameserver:
// node --import tsx --test test-dual-lab.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  AFFINITY, STATUS_FAMILY, activeOf, buildTeam, createBattle, maxHpFor, refStat,
  resolveTurn, typeMultiplier, type Creature, type Element,
} from "./src/arcadeBattle.js";
import {
  ARENA_DUAL_AFFINITIES_DEFAULT, arenaDualLookup, arenaTypeMultiplier,
  createArenaDualLab, enterArena, setArenaTeam,
} from "./src/arena.js";
import {
  DUAL_ELEMENTS_LIVE, SINGLE_RESIST, SINGLE_WEAK, UNRESTRICTED_DOUBLE_RESIST,
  evaluateEveryPair,
} from "./src/dualElements.js";
import {
  LIVE_DUAL_LAB_DEFAULT, createDualLab, dualLabCorrection, dualLabJournalInspect,
  dualLabLookup, dualLabStrikeFactor, dualLabTypeMultiplier, resolveDualLabTurn,
} from "./src/dualLab.js";
import { emptySave } from "./src/save.js";

const EPS = 1e-12;
const dual = (primary: Element, secondary: Element) => ({ primary, secondary });
const single = (primary: Element) => ({ primary });

function creature(name: string, element: Element = "TH", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical", statuses: [],
  };
}

const openLoss = (
  lab: ReturnType<typeof createDualLab>,
  attackerSeat: "p1" | "p2" = "p1",
): number => {
  const defenderSide = attackerSeat === "p1" ? "p2" : "p1";
  const before = activeOf(lab.battle, defenderSide).hp;
  if (attackerSeat === "p1") resolveDualLabTurn(lab, "strike", "setup");
  else resolveDualLabTurn(lab, "setup", "strike");
  return before - activeOf(lab.battle, defenderSide).hp;
};

test("live switch stays off and default lookup ignores secondary affinities", () => {
  assert.equal(DUAL_ELEMENTS_LIVE, false);
  assert.equal(LIVE_DUAL_LAB_DEFAULT, false);
  assert.equal(ARENA_DUAL_AFFINITIES_DEFAULT, false);

  const evaluation = evaluateEveryPair();
  assert.equal(evaluation.live, false);
  assert.equal(evaluation.singleFallbackMismatches, 0);
  assert.equal(evaluation.pairCount, 66);
  assert.equal(evaluation.rowCount, 6084);

  for (const att of ["AQ", "TH", "FL"] as Element[]) {
    for (const def of ["TH", "FL", "CY"] as Element[]) {
      const live = typeMultiplier(att, def);
      assert.equal(dualLabTypeMultiplier(single(att), single(def)), live);
      assert.equal(dualLabTypeMultiplier(dual(att, "GA"), dual(def, "LU")), live);
      assert.equal(arenaTypeMultiplier(att, def), live);
      assert.equal(arenaTypeMultiplier(att, def, { attackerSecondary: "GA", defenderSecondary: "LU" }), live);
    }
  }

  const fallback = dualLabLookup(single("AQ"), dual("TH", "FL"));
  assert.equal(fallback.enabled, false);
  assert.equal(fallback.multiplier, typeMultiplier("AQ", "TH"));
  assert.equal(fallback.match, null);

  const arenaFallback = arenaDualLookup("TH", "CY", { defenderSecondary: "FL" });
  assert.equal(arenaFallback.enabled, false);
  assert.equal(arenaFallback.multiplier, SINGLE_WEAK);
});

test("opt-in dual multiplier uses the geometric mean and keeps restricted double resistance", () => {
  const mixed = dualLabLookup(single("AQ"), dual("TH", "FL"), { dual: true });
  assert.equal(mixed.enabled, true);
  assert.ok(Math.abs(mixed.multiplier - Math.sqrt(typeMultiplier("AQ", "TH") * typeMultiplier("AQ", "FL"))) < EPS);
  assert.notEqual(mixed.multiplier, UNRESTRICTED_DOUBLE_RESIST);

  const arenaMixed = arenaTypeMultiplier("AQ", "TH", { dual: true, defenderSecondary: "FL" });
  assert.ok(Math.abs(arenaMixed - mixed.multiplier) < EPS);

  const tideVsBloomFrost = dualLabTypeMultiplier(single("AQ"), dual("FL", "CY"), { dual: true });
  assert.ok(Math.abs(tideVsBloomFrost - SINGLE_RESIST) < EPS);
  assert.notEqual(tideVsBloomFrost, UNRESTRICTED_DOUBLE_RESIST);

  const journal = dualLabJournalInspect(single("AQ"), dual("FL", "CY"));
  assert.equal(journal.liveSwitch, false);
  assert.equal(journal.livePrimary, SINGLE_RESIST);
  assert.ok(Math.abs(journal.dualMultiplier - SINGLE_RESIST) < EPS);
  assert.ok(Math.abs(journal.unrestrictedProduct - UNRESTRICTED_DOUBLE_RESIST) < EPS);
  assert.equal(journal.doubleResistance, true);
  const mixedJournal = dualLabJournalInspect(single("AQ"), dual("TH", "FL"));
  assert.equal(mixedJournal.livePrimary, typeMultiplier("AQ", "TH"));
  assert.ok(Math.abs(mixedJournal.dualMultiplier - mixed.multiplier) < EPS);
  assert.equal(dualLabLookup(single("AQ"), dual("TH", "FL")).multiplier, typeMultiplier("AQ", "TH"));
  assert.ok(Math.abs(
    arenaTypeMultiplier("AQ", "FL", { dual: true, defenderSecondary: "CY" }) - SINGLE_RESIST,
  ) < EPS);

  const physical = dualLabStrikeFactor(single("AQ"), dual("TH", "FL"), true, { dual: true });
  const elemental = dualLabStrikeFactor(single("AQ"), dual("TH", "FL"), false, { dual: true });
  assert.ok(Math.abs(physical - mixed.multiplier) < EPS);
  assert.ok(Math.abs(elemental - mixed.multiplier * AFFINITY) < EPS);

  const correction = dualLabCorrection(single("AQ"), dual("TH", "FL"), true);
  assert.ok(Math.abs(correction - mixed.multiplier / typeMultiplier("AQ", "TH")) < EPS);
  assert.equal(dualLabCorrection(single("AQ"), dual("TH", "FL"), false), 1);
});

test("lab flag defaults off and omitted options match live resolveTurn", () => {
  const live = createBattle(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "TH")], { statuses: false },
  );
  const omitted = createDualLab(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "TH")],
    { p2Secondary: ["FL"] },
    { statuses: false },
  );
  const explicitOff = createDualLab(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "TH")],
    { dual: false, p2Secondary: ["FL"] },
    { statuses: false },
  );
  resolveTurn(live, "strike", "setup");
  resolveDualLabTurn(omitted, "strike", "setup");
  resolveDualLabTurn(explicitOff, "strike", "setup");
  assert.deepEqual(omitted.battle, live);
  assert.deepEqual(explicitOff.battle, live);
  assert.equal(omitted.enabled, false);

  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  const arcade = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  const physics = readFileSync(new URL("./src/arcadePhysics.ts", import.meta.url), "utf8");
  for (const source of [expedition, arcade, physics]) {
    assert.equal(source.includes("dualLab"), false);
    assert.equal(source.includes("resolveDualLabTurn"), false);
    assert.equal(source.includes("createDualLab"), false);
    assert.equal(source.includes("createArenaDualLab"), false);
  }
  assert.match(expedition, /resolveV2Turn\(state, a, b/);
  assert.match(arcade, /matchup\(c\.element, d\.element\)/);
  assert.match(expedition, /createBattle\(seed, g\.save\.name, mine, "Open Arena", theirs/);
  assert.equal(expedition.includes("dualLab"), false);
});

test("opt-in lab strike uses the dual multiplier and restores live stats", () => {
  const live = createDualLab(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "TH")],
    { dual: false },
    { statuses: false },
  );
  const opted = createDualLab(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "TH")],
    { dual: true, p2Secondary: ["FL"] },
    { statuses: false },
  );
  const liveAtk = opted.battle.p1.team[0]!.atk;
  const liveSpAtk = opted.battle.p1.team[0]!.spAtk;
  const liveLoss = openLoss(live);
  const dualLoss = openLoss(opted);
  assert.ok(liveLoss > 0);
  assert.ok(dualLoss > 0);
  const mixed = dualLabLookup(single("AQ"), dual("TH", "FL"), { dual: true });
  assert.ok(Math.abs(dualLoss / liveLoss - mixed.multiplier / typeMultiplier("AQ", "TH")) < 0.08);
  assert.equal(opted.battle.p1.team[0]!.atk, liveAtk);
  assert.equal(opted.battle.p1.team[0]!.spAtk, liveSpAtk);

  const resisted = createDualLab(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "FL")],
    { dual: true, p2Secondary: ["CY"] },
    { statuses: false },
  );
  const liveResist = createBattle(
    11, "A", [creature("One", "AQ")], "B", [creature("Two", "FL")], { statuses: false },
  );
  const before = activeOf(liveResist, "p2").hp;
  resolveTurn(liveResist, "strike", "setup");
  const liveResistLoss = before - activeOf(liveResist, "p2").hp;
  const dualResistLoss = openLoss(resisted);
  assert.equal(dualResistLoss, liveResistLoss);
});

test("Open Arena lab can opt into dual affinities without changing default practice teams", () => {
  const save = emptySave();
  const session = setArenaTeam(enterArena(save), ["AQ", "GA", "LU"]);
  const closed = createArenaDualLab(session, 42, "Scout");
  const rivalPrimary = closed.battle.p2.team[0]!.element;
  const rivalSecondary: Element = rivalPrimary === "CY" ? "TH" : "CY";
  const opened = createArenaDualLab(session, 42, "Scout", {
    dual: true,
    p1Secondary: ["TH"],
    p2Secondary: [rivalSecondary],
  });
  assert.equal(closed.enabled, false);
  assert.equal(opened.enabled, true);
  assert.equal(closed.battle.p1.team[0]!.element, "AQ");
  assert.equal(opened.p1Secondary[0], "TH");
  assert.equal(opened.p2Secondary[0], rivalSecondary);

  const practice = createBattle(
    42, "Scout", closed.battle.p1.team.map(unit => ({ ...unit, statuses: [...unit.statuses] })),
    "Open Arena",
    closed.battle.p2.team.map(unit => ({ ...unit, statuses: [...unit.statuses] })),
  );
  const before = practice.p2.team[0]!.hp;
  resolveTurn(practice, "strike", "setup");
  const closedLoss = openLoss(closed);
  assert.equal(closedLoss, before - practice.p2.team[0]!.hp);

  const openedLookup = arenaTypeMultiplier(
    opened.battle.p1.team[0]!.element,
    opened.battle.p2.team[0]!.element,
    { dual: true, attackerSecondary: "TH", defenderSecondary: rivalSecondary },
  );
  const closedLookup = arenaTypeMultiplier(
    closed.battle.p1.team[0]!.element,
    closed.battle.p2.team[0]!.element,
    { attackerSecondary: "TH", defenderSecondary: rivalSecondary },
  );
  assert.equal(closedLookup, typeMultiplier(closed.battle.p1.team[0]!.element, closed.battle.p2.team[0]!.element));
  assert.equal(
    openedLookup,
    dualLabTypeMultiplier(
      dual(opened.battle.p1.team[0]!.element, "TH"),
      dual(opened.battle.p2.team[0]!.element, rivalSecondary),
      { dual: true },
    ),
  );
});
