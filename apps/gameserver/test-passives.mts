// WP0-B passive equipment tests.
// Run from apps/gameserver: node --import tsx --test test-passives.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import { getPassive } from "@wildloom/data";
import { inspect } from "./src/ecology.js";
import { emptySave, serialize, validate } from "./src/save.js";
import {
  ExpeditionPassiveError, passiveSlotCap, rolledWildPassives, validatePassiveSelection,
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