// WP0-B passive equipment tests.
// Run from apps/gameserver: node --import tsx --test test-passives.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import { getPassive } from "@wildloom/data";
import { inspect } from "./src/ecology.js";
import { emptySave, serialize, validate } from "./src/save.js";
import {
  ExpeditionPassiveError, TRAINER_PASSIVE_CAP, applyTrainerBonuses, passiveSlotCap,
  rolledWildPassives, validatePassiveSelection, validateTrainerPassiveSelection,
} from "./src/passiveLoadout.js";
import { buildTeam, createBattle, maxHpFor, refStat, STATUS_FAMILY } from "./src/arcadeBattle.js";

test("validation: unknown, duplicate, non-list and over-cap picks reject", () => {
  assert.deepEqual(validatePassiveSelection(["th_edge"]), ["th_edge"]);
  assert.throws(() => validatePassiveSelection("th_edge"), ExpeditionPassiveError);
  assert.throws(() => validatePassiveSelection(["not_a_passive"]), ExpeditionPassiveError);
  // WP0-D: the retired 18-sixteen are gone from the registry, so old ids
  // now surface as unknown rather than a dedicated "retired" message.
  assert.throws(() => validatePassiveSelection(["thermal_inertia"]), /Unknown/i);
  assert.throws(() => validatePassiveSelection(["th_edge", "th_edge"]), /duplicate/i);
  const five = ["th_edge", "cy_edge", "aq_edge", "ga_edge", "mi_edge"];
  assert.equal(validatePassiveSelection(five).length, 5);
  assert.throws(() => validatePassiveSelection([...five, "fl_edge"]), /slots/i);
  assert.deepEqual(validatePassiveSelection([]), []);
});

test("Boundless opens a sixth slot; five without it stay capped", () => {
  const six = ["th_edge", "cy_edge", "aq_edge", "ga_edge", "mi_edge", "lg_boundless"];
  assert.equal(passiveSlotCap(six), 6);
  assert.doesNotThrow(() => validatePassiveSelection(six));
  assert.throws(() => validatePassiveSelection([...six, "fl_edge"]), /slots/i);
});

test("wild capture rolls are deterministic, catalog-only and stage-scaled", () => {
  const a = rolledWildPassives(1234, 1);
  assert.deepEqual(a, rolledWildPassives(1234, 1), "same seed must roll the same picks");
  assert.equal(a.length, 2);
  assert.equal(rolledWildPassives(1234, 2).length, 3);
  assert.equal(rolledWildPassives(1234, 3).length, 4);
  for (const id of [...a, ...rolledWildPassives(99, 3)]) {
    const def = getPassive(id);
    assert.ok(def, `${id} must exist in the catalog`);
    assert.notEqual(def.family, "world", "world perks stay trainer-side");
    assert.notEqual(def.family, "legend", "legends stay earned, not wild-rolled");
    assert.ok(!def.legacy, "retired passives never re-enter wild rolls");
  }
  assert.notDeepEqual(rolledWildPassives(999, 1), a, "different seeds should differ");
});

test("saves preserve passive picks; old saves load without them", () => {
  const save = emptySave();
  save.name = "T";
  save.team.push({ seed: 7, element: "SO", generation: 2, speciesId: "003", stage: 1, passives: ["th_edge"] });
  const round = validate(JSON.parse(serialize(save)));
  assert.deepEqual(round.team[0]!.passives, ["th_edge"]);

  // An explicit [] is a respec to "none equipped" and must survive.
  const save2 = emptySave();
  save2.name = "T2";
  save2.team.push({ seed: 8, element: "TH", generation: 2, speciesId: "003", stage: 1, passives: [] });
  const round2 = validate(JSON.parse(serialize(save2)));
  assert.deepEqual(round2.team[0]!.passives, []);

  // Old saves without the field keep loading (spawn-roll default).
  const save3 = emptySave();
  save3.name = "T3";
  save3.team.push({ seed: 9, element: "TH", generation: 2, speciesId: "003", stage: 1 });
  const round3 = validate(JSON.parse(serialize(save3)));
  assert.equal(round3.team[0]!.passives, undefined);
});

test("journal inspect exposes passive picks", () => {
  const withPicks = inspect(
    { seed: 7, element: "SO", speciesId: "003", stage: 1, generation: 2, passives: ["th_edge"] }, 5,
  );
  assert.deepEqual(withPicks.passives, ["th_edge"]);
  const without = inspect({ seed: 7, element: "SO", speciesId: "003", stage: 1, generation: 2 }, 5);
  assert.equal(without.passives, undefined);
});

test("player passive picks reach live combat: negation cancels the V2 contact layer", async () => {
  // LIVE_PASSIVES is read at module load, so import v2Battle only after
  // setting the flag. node --test isolates this file in its own process.
  process.env.EXPEDITION_PASSIVES_LIVE = "1";
  const { resolveV2Turn } = await import("./src/v2Battle.js");

  const creature = (name: string, element: string, level = 5) => {
    const ref = refStat(level);
    return {
      ...buildTeam(17, "identity", level, [name], 1)[0]!,
      element,
      statusFamily: STATUS_FAMILY[element as keyof typeof STATUS_FAMILY]!,
      hp: maxHpFor(level), maxHp: maxHpFor(level),
      atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical",
    };
  };
  // A composed Sonic slam so the negation trigger is deterministic.
  // (ct_counter is the new-catalog successor to the retired
  // destructive_interference; this tests the end-to-end wiring.)
  const soStrike = {
    move_id: "test.so.slam", frame_id: "slam", system_display_title: "Sonic Slam",
    category: "strike", kinetic_share: 0.9,
    strike_modalities: { concussive: 1, piercing: 0, slashing: 0 },
    delivery_modalities: { concussive: 1, piercing: 0, slashing: 0 },
    primary_affinity: "SO", blend_eta: 0, base_power: 50, accuracy: 95,
    cooldown_turns: 0, pierce: 0,
    endurance_share: 1, status_guard_shred_share: 0, status_delivery_share: 0,
    utility_field_share: 0, utility_pressure_share: 0,
    status_payloads: [], accumulator_impulses: {}, passive_hooks: [], infusion_coeffs: {},
    priority_tier: 0, contact: true, tags: [], patch_hash: "test",
  };
  // NOTE: the V2 layer assigns defender HP from a pre-arcade snapshot
  // (pre-dates WP0-B), so total-HP comparisons are not stable across a
  // negation — assert the deterministic per-turn output lines instead.
  const run = (p2Passives: string[], turns: number): string[][] => {
    const battle = createBattle(11, "A", [creature("Hunter", "SO")], "B", [creature("Prey", "TH")]);
    const identities = {
      p1: [{ seed: 1, element: "SO", speciesId: "003", stage: 1, generation: 2, passives: [], composed: [soStrike] }],
      p2: [{ seed: 2, element: "TH", speciesId: "003", stage: 1, generation: 2, passives: p2Passives }],
    };
    const perTurn: string[][] = [];
    for (let i = 0; i < turns; i++) {
      const r = resolveV2Turn(battle, "strike", "strike", identities, "neutral_arena", { autoReplace: false });
      perTurn.push(r.lines);
    }
    return perTurn;
  };

  const negated = run(["ct_counter"], 2);
  const control = run([], 2);
  assert.ok(
    negated[0]!.some(line => /Counter Window/i.test(line)),
    `the passive must fire: ${negated[0]!.join(" | ")}`,
  );
  assert.ok(
    !negated[0]!.some(line => /Hunter uses Sonic/.test(line)),
    "the negated strike must produce no V2 contact line",
  );
  assert.ok(
    control[0]!.some(line => /Hunter uses Sonic/.test(line)),
    "the identical control strike must produce a V2 contact line",
  );
  assert.ok(
    negated[1]!.some(line => /Hunter uses Sonic/.test(line)),
    "negation is once-per-battle; the turn-2 strike must contact",
  );
});

// ---- WP0-F: trainer passives ----

test("trainer loadout: trainer-owned ids only, no dupes, flat cap 5", () => {
  const five = ["ut_scholar", "ut_scav", "ut_mentor", "ut_trail", "ut_forage"];
  assert.deepEqual(validateTrainerPassiveSelection(five), five);
  assert.deepEqual(validateTrainerPassiveSelection([]), []);
  assert.throws(() => validateTrainerPassiveSelection("ut_scholar"), ExpeditionPassiveError);
  assert.throws(() => validateTrainerPassiveSelection(["not_a_passive"]), /Unknown/i);
  // Creature-only passives are rejected on the trainer loadout.
  assert.throws(() => validateTrainerPassiveSelection(["th_edge"]), /not a trainer passive/i);
  assert.throws(() => validateTrainerPassiveSelection(["lg_boundless"]), /not a trainer passive/i);
  assert.throws(() => validateTrainerPassiveSelection([...five, "ut_luck"]), /at most 5/i);
  assert.throws(() => validateTrainerPassiveSelection(["ut_scholar", "ut_scholar"]), /duplicate/i);
  assert.equal(TRAINER_PASSIVE_CAP, 5);
});

test("creature picks reject trainer-owned ids (and the reverse)", () => {
  assert.throws(() => validatePassiveSelection(["ut_scholar"]), /trainer/i);
  assert.throws(() => validatePassiveSelection(["lg_enlightened"]), /trainer/i);
  assert.throws(() => validatePassiveSelection(["ut_nav"]), /trainer/i);
  // A creature pick mixed with a valid one still rejects.
  assert.throws(() => validatePassiveSelection(["th_edge", "ut_scav"]), /trainer/i);
});

test("wild rolls never include trainer-owned passives", () => {
  const trainerIds = new Set(["ut_scholar", "ut_scav", "ut_mentor", "ut_trail", "ut_forage", "ut_garden", "ut_luck", "ut_nav", "lg_enlightened"]);
  for (const stage of [1, 2, 3]) {
    for (const seed of [1, 42, 999]) {
      for (const id of rolledWildPassives(seed, stage)) {
        assert.ok(!trainerIds.has(id), `roll ${seed}/${stage} leaked ${id}`);
      }
    }
  }
});

test("saves round-trip trainerPassives; old saves load without them", () => {
  const save = emptySave();
  save.name = "TP";
  save.team.push({ seed: 11, element: "SO", generation: 2, speciesId: "003", stage: 1 });
  save.trainerPassives = ["ut_scholar", "ut_luck"];
  const round = validate(JSON.parse(serialize(save)));
  assert.deepEqual(round.trainerPassives, ["ut_scholar", "ut_luck"]);

  // Old saves without the field keep loading (none equipped).
  const save2 = emptySave();
  save2.name = "TP2";
  save2.team.push({ seed: 12, element: "TH", generation: 2, speciesId: "003", stage: 1 });
  const round2 = validate(JSON.parse(serialize(save2)));
  assert.equal(round2.trainerPassives, undefined);

  // Corrupt lists reject: dupes and over-cap.
  const bad = { ...JSON.parse(serialize(save)), trainerPassives: ["ut_scholar", "ut_scholar"] };
  assert.throws(() => validate(bad));
  const over = { ...JSON.parse(serialize(save)), trainerPassives: ["ut_scholar", "ut_scav", "ut_mentor", "ut_trail", "ut_forage", "ut_luck"] };
  assert.throws(() => validate(over));
});

test("settlement math: each trainer passive applies per D5", () => {
  // Base wild win: level 5 creature → gain 15, standard marks 2.
  const base = applyTrainerBonuses(15, 2, undefined, false);
  assert.equal(base.xp, 15);
  assert.equal(base.marks, 2);
  // Scholar: +10% XP.
  assert.equal(applyTrainerBonuses(15, 2, ["ut_scholar"], false).xp, 17); // 16.5 → 17
  // Enlightened: +25% XP and +25% marks (rounded).
  const enl = applyTrainerBonuses(15, 2, ["lg_enlightened"], false);
  assert.equal(enl.xp, 19); // 18.75 → 19
  assert.equal(enl.marks, 3); // 2.5 → 3 (round-half-up via Math.round... 2.5→3)
  // Scholar + enlightened stack: +35% XP.
  assert.equal(applyTrainerBonuses(15, 2, ["ut_scholar", "lg_enlightened"], false).xp, 20); // 20.25 → 20
  // Scavenger: +2 flat marks.
  assert.equal(applyTrainerBonuses(15, 2, ["ut_scav"], false).marks, 4);
  // Scavenger + enlightened: (2+2)×1.25 = 5.
  assert.equal(applyTrainerBonuses(15, 2, ["ut_scav", "lg_enlightened"], false).marks, 5);
  // Mentor: +10% on recruits only (0.2 → 0, so no line at base marks).
  const mentRecruit = applyTrainerBonuses(15, 2, ["ut_mentor"], true);
  assert.equal(mentRecruit.marks, 2);
  assert.doesNotMatch(mentRecruit.line, /Mentor/);
  // Mentor at 10 base marks: +1 recruit marks.
  const ment10 = applyTrainerBonuses(15, 10, ["ut_mentor"], true);
  assert.equal(ment10.marks, 11);
  assert.match(ment10.line, /Mentor/);
  // Mentor without a recruit: no bonus.
  assert.equal(applyTrainerBonuses(15, 10, ["ut_mentor"], false).marks, 10);
  // Max level: base gain 0 stays 0 with any trainer bonus.
  assert.equal(applyTrainerBonuses(0, 2, ["ut_scholar", "lg_enlightened"], false).xp, 0);
  // Payout line carries XP and marks.
  assert.match(applyTrainerBonuses(15, 2, ["ut_scav"], false).line, /\+15 XP · \+4 marks/);
});