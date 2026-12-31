// WP0-A/WP0-D passive tests: successor coverage for the retired 18-sixteen,
// validator rules, stacking rules, amplifier scaling, chain caps, slots.

import { describe, expect, it } from "vitest";

import {
  endTurnPassives,
  hitPassiveModifiers,
  newPassiveRuntime,
  noteDamageTaken,
  passiveSlotCount,
  passiveStatMods,
  postHitPassives,
} from "../src/passives";
import { effectiveStats } from "../src/effective_stats";
import {
  getPassiveRegistry,
  listCatalogPassives,
  listLegacyPassives,
  validatePassiveRegistry,
} from "@wildloom/data";
import { makeCombatant, makeCreature, makeField, makeMove } from "./fixtures";

function withPassives(ids: string[], emphasis: Record<string, number> = { SO: 1 }) {
  const creature = makeCreature({ emphasis: emphasis as never });
  creature.passive_ability_ids = ids;
  return makeCombatant(creature);
}

// ---------------------------------------------------------------------------
// Successor coverage — the retired 18-sixteen's mechanics live on in the
// new catalog (WP0-D dropped the legacy entries 2026-12-31).
// ---------------------------------------------------------------------------

describe("negate once per battle", () => {
  it("ct_counter negates the first incoming move only", () => {
    const attacker = makeCombatant(makeCreature({ emphasis: { TH: 1 } }));
    const defender = withPassives(["ct_counter"], { MI: 1 });
    const rt = newPassiveRuntime();
    const move = makeMove({ primary_affinity: "SO" });
    const first = hitPassiveModifiers(move, attacker, defender, newPassiveRuntime(), rt);
    const second = hitPassiveModifiers(move, attacker, defender, newPassiveRuntime(), rt);
    expect(first.negate).toBe(true);
    expect(second.negate).toBe(false);
  });
});

describe("threshold discharge", () => {
  it("ac_discharge fires above 0.75 charge and resets to 0.3", () => {
    const c = withPassives(["ac_discharge"], { GA: 1 });
    c.accumulators.charge_buildup = 0.8;
    const out = endTurnPassives(c, newPassiveRuntime(), makeField());
    expect(out.arc_discharge).toBe(true);
    expect(c.accumulators.charge_buildup).toBeCloseTo(0.3);
    const again = endTurnPassives(c, newPassiveRuntime(), makeField());
    expect(again.arc_discharge).toBe(false);
  });
});

describe("grit buff", () => {
  it("noteDamageTaken triggers above 18% and the buff reduces damage", () => {
    const c = withPassives(["ct_grit"], { MI: 1 });
    const rt = newPassiveRuntime();
    noteDamageTaken(c, rt, 0.1);
    expect(rt.buffs.ct_grit ?? 0).toBe(0);
    noteDamageTaken(c, rt, 0.25);
    expect(rt.buffs.ct_grit).toBe(2);
    const attacker = makeCombatant(makeCreature({ emphasis: { TH: 1 } }));
    const mods = hitPassiveModifiers(makeMove(), attacker, c, newPassiveRuntime(), rt);
    expect(mods.damage_mult).toBeCloseTo(0.8);
  });

  it("timed buffs count down", () => {
    const rt = newPassiveRuntime();
    rt.buffs.ct_grit = 2;
    const c = withPassives([], { TH: 1 });
    endTurnPassives(c, rt, makeField());
    expect(rt.buffs.ct_grit).toBe(1);
    endTurnPassives(c, rt, makeField());
    expect(rt.buffs.ct_grit).toBe(0);
  });
});

describe("decay and regen", () => {
  it("rc_rapid decays heat load", () => {
    const c = withPassives(["rc_rapid"], { TH: 1 });
    c.accumulators.heat_load = 0.5;
    endTurnPassives(c, newPassiveRuntime(), makeField());
    expect(c.accumulators.heat_load).toBeCloseTo(0.45);
  });

  it("st_endless regenerates below half HP and never overheals", () => {
    const c = withPassives(["st_endless"], { TH: 1 });
    c.current_s = c.instance.s_max * 0.3;
    expect(endTurnPassives(c, newPassiveRuntime(), makeField()).heal).toBeGreaterThan(0);
    c.current_s = c.instance.s_max * 0.6;
    expect(endTurnPassives(c, newPassiveRuntime(), makeField()).heal).toBe(0);
    c.current_s = c.instance.s_max;
    expect(endTurnPassives(c, newPassiveRuntime(), makeField()).heal).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Catalog shape.
// ---------------------------------------------------------------------------

describe("catalog shape", () => {
  it("ships 174 catalog passives after the WP0-D legacy drop", () => {
    expect(listCatalogPassives().length).toBe(174);
    expect(listLegacyPassives().length).toBe(0);
    expect(Object.keys(getPassiveRegistry()).length).toBe(174);
  });
});

// ---------------------------------------------------------------------------
// Validator.
// ---------------------------------------------------------------------------

describe("registry validator", () => {
  const raw = getPassiveRegistry() as Record<string, unknown>;
  const clone = (): Record<string, unknown> => JSON.parse(JSON.stringify(raw));

  it("rejects an unknown hook", () => {
    const bad = clone();
    (bad.th_edge as Record<string, unknown>).hook = "whenever";
    expect(() => validatePassiveRegistry(bad)).toThrow(/hook/);
  });

  it("rejects an unknown effect kind", () => {
    const bad = clone();
    (bad.th_edge as Record<string, unknown>).effect = { kind: "do_everything" };
    expect(() => validatePassiveRegistry(bad)).toThrow(/effect kind/);
  });

  it("rejects amplifier recursion", () => {
    const bad = clone();
    bad.bad_amp = {
      display_name: "Bad", family: "amplifier", hook: "amp",
      effect: { kind: "amp_family", family: "amplifier", pct: 10 },
      physics_note: "x", cost_hint: 1,
    };
    expect(() => validatePassiveRegistry(bad)).toThrow(/recursion/);
  });

  it("rejects an unknown condition key", () => {
    const bad = clone();
    (bad.th_edge as Record<string, unknown>).effect = {
      kind: "damage_mult", axis: "elemental", pct: 10, when: { moon_phase: "full" },
    };
    expect(() => validatePassiveRegistry(bad)).toThrow(/condition key/);
  });

  it("accepts the shipped registry untouched", () => {
    expect(() => validatePassiveRegistry(raw)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Stacking rules: same family adds, families multiply.
// ---------------------------------------------------------------------------

describe("stacking rules", () => {
  it("same-family damage bonuses add", () => {
    // ct_exec (+15 vs low target) + ct_last (+15 below 25% own HP), both
    // situational family, both conditions met -> 15 + 15 = 30%.
    const attacker = withPassives(["ct_exec", "ct_last"], { TH: 1 });
    attacker.current_s = attacker.instance.s_max * 0.2;
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    defender.current_s = defender.instance.s_max * 0.2;
    const mods = hitPassiveModifiers(makeMove({ primary_affinity: "TH" }), attacker, defender, newPassiveRuntime(), newPassiveRuntime());
    expect(mods.damage_mult).toBeCloseTo(1.3);
  });

  it("different families multiply", () => {
    // th_edge (elemental +10 on TH) + amp_elem (amplifier +5 elemental).
    const attacker = withPassives(["th_edge", "amp_elem"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const mods = hitPassiveModifiers(makeMove({ primary_affinity: "TH" }), attacker, defender, newPassiveRuntime(), newPassiveRuntime());
    expect(mods.damage_mult).toBeCloseTo(1.1 * 1.05, 3);
  });

  it("attacker boosts and defender reduction multiply across sides", () => {
    const attacker = withPassives(["th_edge"], { TH: 1 });
    const defender = withPassives(["th_ward"], { TH: 1 });
    const mods = hitPassiveModifiers(
      makeMove({ primary_affinity: "TH" }),
      attacker, defender, newPassiveRuntime(), newPassiveRuntime(),
    );
    expect(mods.damage_mult).toBeCloseTo(1.1 * 0.9, 3);
  });
});

// ---------------------------------------------------------------------------
// Amplifiers.
// ---------------------------------------------------------------------------

describe("amplifiers", () => {
  it("amp_family scales the target family's effects", () => {
    // amp_cond (+25% situational) lifts ct_exec from +15 to +18.75.
    const withAmp = withPassives(["amp_cond", "ct_exec"], { TH: 1 });
    const without = withPassives(["ct_exec"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    defender.current_s = defender.instance.s_max * 0.2;
    const move = makeMove({ primary_affinity: "TH" });
    const ampMods = hitPassiveModifiers(move, withAmp, defender, newPassiveRuntime(), newPassiveRuntime());
    const plainMods = hitPassiveModifiers(move, without, defender, newPassiveRuntime(), newPassiveRuntime());
    expect(plainMods.damage_mult).toBeCloseTo(1.15);
    expect(ampMods.damage_mult).toBeCloseTo(1.1875, 4);
  });

  it("amp_passive_damage scales every passive damage bonus", () => {
    const withAmp = withPassives(["amp_amp", "th_edge"], { TH: 1 });
    const without = withPassives(["th_edge"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const move = makeMove({ primary_affinity: "TH" });
    expect(hitPassiveModifiers(move, without, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult)
      .toBeCloseTo(1.1);
    expect(hitPassiveModifiers(move, withAmp, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult)
      .toBeCloseTo(1.11, 4);
  });

  it("amplifiers never scale other amplifiers", () => {
    // amp_amp's amp_passive_damage must not lift amp_phys's own bonus.
    const attacker = withPassives(["amp_amp", "amp_phys"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const kinetic = makeMove({ kinetic_share: 0.8 });
    const mods = hitPassiveModifiers(kinetic, attacker, defender, newPassiveRuntime(), newPassiveRuntime());
    expect(mods.damage_mult).toBeCloseTo(1.1, 4);
  });

  it("damage axes route by channel: physical amps skip special moves", () => {
    const attacker = withPassives(["amp_phys"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const special = makeMove({ kinetic_share: 0.2 });
    const kinetic = makeMove({ kinetic_share: 0.8 });
    expect(hitPassiveModifiers(special, attacker, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult).toBe(1);
    expect(hitPassiveModifiers(kinetic, attacker, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult).toBeCloseTo(1.1);
  });

  it("legend amps respect their requires gate", () => {
    const gated = withPassives(["lg_amp_sage", "th_edge"], { TH: 1 });
    const unlocked = withPassives(["lg_amp_sage", "amp_amp", "th_edge"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const move = makeMove({ primary_affinity: "TH" });
    expect(hitPassiveModifiers(move, gated, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult)
      .toBeCloseTo(1.1); // lg_amp_sage alone does nothing without amp_amp
    // With amp_amp owned, both amps contribute (+10 each) -> +20% on th_edge.
    expect(hitPassiveModifiers(move, unlocked, defender, newPassiveRuntime(), newPassiveRuntime()).damage_mult)
      .toBeCloseTo(1.12, 4);
  });
});

// ---------------------------------------------------------------------------
// Chains: once per turn.
// ---------------------------------------------------------------------------

describe("chains", () => {
  it("a chain fires at most once per turn", () => {
    const attacker = withPassives(["ch_charge_overload"], { GA: 1 });
    attacker.accumulators.charge_buildup = 0.7;
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const rt = newPassiveRuntime();
    rt.turn = 1;
    const move = makeMove({ primary_affinity: "GA" });
    const first = hitPassiveModifiers(move, attacker, defender, rt, newPassiveRuntime());
    const second = hitPassiveModifiers(move, attacker, defender, rt, newPassiveRuntime());
    expect(first.damage_mult).toBeCloseTo(1.15);
    expect(second.damage_mult).toBe(1);
    // Next turn it fires again.
    rt.turn = 2;
    const third = hitPassiveModifiers(move, attacker, defender, rt, newPassiveRuntime());
    expect(third.damage_mult).toBeCloseTo(1.15);
  });

  it("chains only fire when their condition holds", () => {
    const attacker = withPassives(["ch_fracture_window"], { MI: 1 });
    const cleanDefender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const fracturedDefender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    fracturedDefender.active_statuses = [{ status_id: "fractured", remaining_turns: 2 }];
    const rt = newPassiveRuntime();
    rt.turn = 1;
    const move = makeMove({ primary_affinity: "MI" });
    expect(hitPassiveModifiers(move, attacker, cleanDefender, rt, newPassiveRuntime()).damage_mult).toBe(1);
    expect(hitPassiveModifiers(move, attacker, fracturedDefender, rt, newPassiveRuntime()).damage_mult).toBeCloseTo(1.2);
  });
});

// ---------------------------------------------------------------------------
// Stacks (mechanism; accumulation wiring lands with the battle loop).
// ---------------------------------------------------------------------------

describe("stack_damage", () => {
  it("scales with recorded stacks up to the cap", () => {
    const attacker = withPassives(["ct_momentum"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const rt = newPassiveRuntime();
    rt.stacks = { ct_momentum: 3 };
    const mods = hitPassiveModifiers(makeMove(), attacker, defender, rt, newPassiveRuntime());
    expect(mods.damage_mult).toBeCloseTo(1.12); // 3 stacks × 4%
    rt.stacks.ct_momentum = 99;
    const capped = hitPassiveModifiers(makeMove(), attacker, defender, rt, newPassiveRuntime());
    expect(capped.damage_mult).toBeCloseTo(1.2); // cap 5 × 4%
  });
});

// ---------------------------------------------------------------------------
// Slots and stat passives.
// ---------------------------------------------------------------------------

describe("slots", () => {
  it("every creature stacks 5 by default", () => {
    expect(passiveSlotCount(withPassives([], { TH: 1 }))).toBe(5);
  });

  it("Boundless raises the cap to 6", () => {
    expect(passiveSlotCount(withPassives(["lg_boundless"], { TH: 1 }))).toBe(6);
  });
});

describe("stat passives", () => {
  it("Vitality raises effective stamina", () => {
    const c = withPassives(["st_vitality"], { TH: 1 });
    expect(effectiveStats(c).stamina).toBeCloseTo(108);
  });

  it("Might adds flat physical damage per hit (physical channel only)", () => {
    const attacker = withPassives(["po_might"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const kinetic = makeMove({ kinetic_share: 0.8 });
    const special = makeMove({ kinetic_share: 0.2 });
    expect(hitPassiveModifiers(kinetic, attacker, defender, newPassiveRuntime(), newPassiveRuntime()).damage_flat)
      .toBeCloseTo(4);
    expect(hitPassiveModifiers(special, attacker, defender, newPassiveRuntime(), newPassiveRuntime()).damage_flat)
      .toBe(0);
  });

  it("Juggernaut trades initiative for mitigation", () => {
    const c = withPassives(["ct_jugg"], { MI: 1 });
    const stats = effectiveStats(c);
    expect(stats.initiative).toBeCloseTo(90);
    expect(stats.physical_mitigation).toBeCloseTo(110);
  });
});

// ---------------------------------------------------------------------------
// World passives stay out of combat math.
// ---------------------------------------------------------------------------

describe("world passives", () => {
  it("do not alter hit modifiers", () => {
    const attacker = withPassives(["ut_trail", "ut_forage"], { TH: 1 });
    const defender = makeCombatant(makeCreature({ emphasis: { CY: 1 } }));
    const mods = hitPassiveModifiers(makeMove(), attacker, defender, newPassiveRuntime(), newPassiveRuntime());
    expect(mods.damage_mult).toBe(1);
    expect(mods.pierce_boost).toBe(0);
    expect(mods.accuracy_mult).toBe(1);
  });
});