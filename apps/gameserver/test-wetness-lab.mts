// D05 — opt-in wetness lab. Live resolveTurn stays the default path.
// Run from apps/gameserver: node --import tsx --test test-wetness-lab.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { boundWetness, relaxWetness } from "@wildloom/combat";
import {
  DAZE_MULT, STATUS_FAMILY, activeOf, buildTeam, createBattle, maxHpFor, refStat,
  resolveTurn, type Creature, type Element,
} from "./src/arcadeBattle.js";
import {
  DRY_TARGET, ELECTRICAL_ELEMENT, ION_TRANSFER, LIVE_WETNESS_LAB_DEFAULT,
  activeWetness, createWetnessLab, electricalTransfer, resolveWetnessLabTurn,
  simulateWetnessLab, type WetnessLabOptions,
} from "./src/wetnessLab.js";

function creature(name: string, element: Element = "Ember", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical", statuses: [],
  };
}

const cloneBattle = <T>(value: T): T => structuredClone(value);

const labDuel = (
  a: Element,
  b: Element,
  options: WetnessLabOptions = { wetnessLab: true, humidity: 0, p1Wetness: 0, p2Wetness: 0 },
) => createWetnessLab(11, "A", [creature("One", a)], "B", [creature("Two", b)], options);

const openDamage = (
  attacker: Element,
  defender: Element,
  options: WetnessLabOptions,
  attackerSeat: "p1" | "p2" = "p1",
): number => {
  const lab = attackerSeat === "p1"
    ? labDuel(attacker, defender, options)
    : labDuel(defender, attacker, options);
  const defenderSide = attackerSeat === "p1" ? "p2" : "p1";
  const before = activeOf(lab.battle, defenderSide).hp;
  if (attackerSeat === "p1") resolveWetnessLabTurn(lab, "strike", "setup");
  else resolveWetnessLabTurn(lab, "setup", "strike");
  return before - activeOf(lab.battle, defenderSide).hp;
};

test("lab flag defaults off and omitted options match live resolveTurn", () => {
  assert.equal(LIVE_WETNESS_LAB_DEFAULT, false);
  assert.equal(DAZE_MULT, 0.78);
  const live = createBattle(11, "A", [creature("One", "Volt")], "B", [creature("Two", "Tide")]);
  const omitted = createWetnessLab(11, "A", [creature("One", "Volt")], "B", [creature("Two", "Tide")]);
  const explicitOff = createWetnessLab(
    11, "A", [creature("One", "Volt")], "B", [creature("Two", "Tide")],
    { wetnessLab: false, humidity: 1, p1Wetness: 1, p2Wetness: 1 },
  );
  resolveTurn(live, "strike", "setup");
  resolveWetnessLabTurn(omitted, "strike", "setup");
  resolveWetnessLabTurn(explicitOff, "strike", "setup");
  assert.deepEqual(omitted.battle, live);
  assert.deepEqual(explicitOff.battle, live);
  assert.equal(omitted.enabled, false);

  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  const arcade = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  const physics = readFileSync(new URL("./src/arcadePhysics.ts", import.meta.url), "utf8");
  for (const source of [expedition, arcade, physics]) {
    assert.equal(/wetness/.test(source), false);
    assert.equal(source.includes("wetnessLab"), false);
    assert.equal(source.includes("resolveWetnessLabTurn"), false);
  }
  assert.match(expedition, /resolveTurn\(state, a, b/);
});

test("dry is rejected unless the lab flag is on", () => {
  const lab = createWetnessLab(11, "A", [creature("One", "Tide")], "B", [creature("Two", "Volt")]);
  assert.throws(() => resolveWetnessLabTurn(lab, "dry", "strike"), /dry is a lab action/);
});

test("ion-rich wetness raises Volt transfer and dry water does not", () => {
  assert.equal(ION_TRANSFER, 0.20);
  assert.equal(electricalTransfer("Volt", 0, true), 1);
  assert.equal(electricalTransfer("Volt", 1, true), 1.20);
  assert.equal(electricalTransfer("Volt", 1, false), 1);
  assert.equal(electricalTransfer("Tide", 1, true), 1);
  assert.equal(ELECTRICAL_ELEMENT, "Volt");

  const dry = openDamage("Volt", "Tide", {
    wetnessLab: true, humidity: 0, ionRich: true, p1Wetness: 0, p2Wetness: 0,
  });
  const wet = openDamage("Volt", "Tide", {
    wetnessLab: true, humidity: 1, ionRich: true, p1Wetness: 1, p2Wetness: 1,
  });
  assert.ok(wet > dry, `wet Volt damage ${wet} should exceed dry ${dry}`);

  const live = createBattle(11, "A", [creature("One", "Volt")], "B", [creature("Two", "Tide")]);
  const before = activeOf(live, "p2").hp;
  resolveTurn(live, "strike", "setup");
  assert.equal(dry, before - activeOf(live, "p2").hp);
});

test("pure water and non-Volt Strikes are exceptions", () => {
  const pureDry = openDamage("Volt", "Tide", {
    wetnessLab: true, humidity: 0, ionRich: false, p1Wetness: 0, p2Wetness: 0,
  });
  const pureWet = openDamage("Volt", "Tide", {
    wetnessLab: true, humidity: 1, ionRich: false, p1Wetness: 1, p2Wetness: 1,
  });
  assert.equal(pureWet, pureDry);

  const tideDry = openDamage("Tide", "Ember", {
    wetnessLab: true, humidity: 0, ionRich: true, p1Wetness: 0, p2Wetness: 0,
  });
  const tideWet = openDamage("Tide", "Ember", {
    wetnessLab: true, humidity: 1, ionRich: true, p1Wetness: 1, p2Wetness: 1,
  });
  assert.equal(tideWet, tideDry);
});

test("drying costs an action and lowers the next Volt Strike", () => {
  assert.equal(DRY_TARGET, 0);
  const stayed = labDuel("Volt", "Tide", {
    wetnessLab: true, humidity: 0, ionRich: true, p1Wetness: 0, p2Wetness: 1,
  });
  const dried = cloneBattle(stayed);
  resolveWetnessLabTurn(stayed, "setup", "setup");
  resolveWetnessLabTurn(dried, "setup", "dry");
  assert.equal(dried.battle.p2.boosts, 0);
  assert.equal(activeOf(dried.battle, "p2").hp, activeOf(dried.battle, "p2").maxHp);
  const relaxed = relaxWetness(DRY_TARGET, 0, 1);
  assert.equal(activeWetness(dried, "p2"), relaxed);
  assert.ok(activeWetness(dried, "p2") < activeWetness(stayed, "p2"));

  const stayedBefore = activeOf(stayed.battle, "p2").hp;
  const driedBefore = activeOf(dried.battle, "p2").hp;
  resolveWetnessLabTurn(stayed, "strike", "setup");
  resolveWetnessLabTurn(dried, "strike", "setup");
  const stayedHit = stayedBefore - activeOf(stayed.battle, "p2").hp;
  const driedHit = driedBefore - activeOf(dried.battle, "p2").hp;
  assert.ok(driedHit < stayedHit, `dried hit ${driedHit} should be below wet hit ${stayedHit}`);
});

test("same-turn Dry does not erase the incoming Strike and Guard still braces", () => {
  const wet = labDuel("Volt", "Tide", {
    wetnessLab: true, humidity: 1, ionRich: true, p1Wetness: 1, p2Wetness: 1,
  });
  const drying = cloneBattle(wet);
  const guarding = cloneBattle(wet);
  resolveWetnessLabTurn(wet, "strike", "setup");
  resolveWetnessLabTurn(drying, "strike", "dry");
  resolveWetnessLabTurn(guarding, "strike", "guard");
  const wetTaken = wet.battle.p2.team[0]!.maxHp - activeOf(wet.battle, "p2").hp;
  const dryTaken = drying.battle.p2.team[0]!.maxHp - activeOf(drying.battle, "p2").hp;
  const guardTaken = guarding.battle.p2.team[0]!.maxHp - activeOf(guarding.battle, "p2").hp;
  assert.equal(dryTaken, wetTaken);
  assert.ok(guardTaken < wetTaken);
});

test("seat mirror keeps the wet Volt damage gap on both sides", () => {
  const optionsWet: WetnessLabOptions = {
    wetnessLab: true, humidity: 1, ionRich: true, p1Wetness: 1, p2Wetness: 1,
  };
  const optionsDry: WetnessLabOptions = {
    wetnessLab: true, humidity: 0, ionRich: true, p1Wetness: 0, p2Wetness: 0,
  };
  const p1Wet = openDamage("Volt", "Tide", optionsWet, "p1");
  const p1Dry = openDamage("Volt", "Tide", optionsDry, "p1");
  const p2Wet = openDamage("Volt", "Tide", optionsWet, "p2");
  const p2Dry = openDamage("Volt", "Tide", optionsDry, "p2");
  assert.equal(p1Wet, p2Wet);
  assert.equal(p1Dry, p2Dry);
  assert.equal(p1Wet - p1Dry, p2Wet - p2Dry);
  assert.ok(p1Wet > p1Dry);
});

test("mirrored always-strike sim quantifies that Volt benefits from ion-rich wetness", () => {
  const report = simulateWetnessLab(32);
  const again = simulateWetnessLab(32);
  assert.deepEqual(again, report);
  assert.equal(report.seeds, 32);
  assert.equal(report.dry.p1Volt.meanOpeningDamage, report.dry.p2Volt.meanOpeningDamage);
  assert.equal(report.wet.p1Volt.meanOpeningDamage, report.wet.p2Volt.meanOpeningDamage);
  assert.equal(report.pairing, "Volt vs Stone");
  assert.equal(report.dry.p1Volt.voltScore, report.dry.p2Volt.voltScore);
  assert.equal(report.wet.p1Volt.voltScore, report.wet.p2Volt.voltScore);
  assert.ok(report.openingDamageWet > report.openingDamageDry);
  assert.ok(report.tideOpeningWet > report.tideOpeningDry);
  assert.ok(report.wetVoltScore > report.dryVoltScore);
  assert.ok(report.voltBenefit > 0);
  assert.ok(report.stoneGuardOnceVoltScore < report.stoneDryOnceVoltScore);
  for (const seat of [report.dry.p1Volt, report.dry.p2Volt, report.wet.p1Volt, report.wet.p2Volt]) {
    assert.equal(seat.voltWins + seat.foeWins + seat.draws, 32);
  }
});

test("lab resolution is deterministic and live AI never chooses Dry", () => {
  const first = labDuel("Volt", "Tide", {
    wetnessLab: true, humidity: 1, ionRich: true, p1Wetness: 1, p2Wetness: 1,
  });
  const second = cloneBattle(first);
  const a = resolveWetnessLabTurn(first, "strike", "dry");
  const b = resolveWetnessLabTurn(second, "strike", "dry");
  assert.deepEqual(first, second);
  assert.deepEqual(a.lines, b.lines);
  const source = readFileSync(new URL("./src/wetnessLab.ts", import.meta.url), "utf8");
  assert.equal(/\bMath\.random\b/.test(source), false);
  const arcade = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  assert.equal(arcade.includes('"dry"'), false);
});
