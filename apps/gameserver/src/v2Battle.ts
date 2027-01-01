// Live Expedition combat adapter for the V2 calculus pipeline.
// Simultaneous turns still use resolveTurn for switches, guards and faints.
// Strike contact then uses resolveHit, and accumulators tick afterward.
import {
  assembleDisplayName, endTurnPassives, hitPassiveModifiers, integrateTurn,
  newPassiveRuntime, noteDamageTaken, postHitPassives, resolveHit,
  type PassiveHitModifiers, type PassiveRuntime,
} from "@wildloom/combat";
import { emptyAccumulators } from "@wildloom/types";
import { getBiome, getPassive } from "@wildloom/data";
import { spawnCreature } from "@wildloom/species";
import type { CombatantState, CreatureInstance, FieldState, MoveInstance } from "@wildloom/types";
import {
  actionMove, activeOf, resolveTurn,
  type ActionChoice, type BattleState, type Creature, type ResolveTurnOptions, type TurnOutcome,
} from "./arcadeBattle.js";
import { generatedMoves, type Identity } from "./ecology.js";

export const LIVE_V2_COMBAT = true;

// §18 passive abilities are implemented and unit-tested in @wildloom/combat,
// but they change live outcomes (e.g. Destructive Interference negates a
// strike). Keep them behind a switch until a balance run validates the
// before/after, matching the E05/E12/E13 convention.
export const LIVE_PASSIVES = process.env.EXPEDITION_PASSIVES_LIVE === "1";

type V2Side = {
  instances: CreatureInstance[];
  combatants: CombatantState[];
};

const fields = new Map<string, FieldState>();

function fieldFor(biomeId: string): FieldState {
  const hit = fields.get(biomeId);
  if (hit) return hit;
  const biome = getBiome(biomeId);
  const field: FieldState = {
    biome_id: biomeId,
    ambient_temp: biome.ambient_temp,
    humidity: biome.humidity,
    luminance: biome.luminance,
    acoustic_reflection: biome.acoustic_reflection,
    field_flags: [],
    affinity_power_modifiers: biome.affinity_modifiers,
    passive_per_turn: biome.passive_per_turn,
  };
  fields.set(biomeId, field);
  return field;
}

function instanceFor(creature: Creature, identity: Identity | undefined, biomeId: string): CreatureInstance {
  const seed = `${creature.name}:${creature.element}:${creature.level}:${creature.maxHp}`;
  const spawned = spawnCreature({
    speciesId: "003",
    biomeId,
    level: creature.level,
    stage: identity?.stage ?? 1,
    seed,
  });
  spawned.instance_id = `${creature.name}:${seed}`;
  spawned.core_stats = {
    stamina: creature.maxHp,
    physical_offense: creature.atk * 4,
    physical_mitigation: creature.def * 4,
    special_offense: creature.spAtk * 4,
    special_mitigation: creature.spDef * 4,
    initiative: 80,
    precision: 80,
    recovery: 75,
    coupling: 75,
  };
  spawned.affinity_emphasis = {
    TH: 0, CY: 0, AQ: 0, GA: 0, MI: 0, FL: 0, AE: 0, LU: 0, VO: 0, SO: 0, CR: 0, PL: 0,
    [creature.element]: 1,
  };
  if (identity?.composed?.length) spawned.move_instances = identity.composed;
  else {
    const generated = generatedMoves({
      seed: Math.abs([...seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261)),
      element: creature.element,
      speciesId: "003",
      stage: 1,
    }, biomeId);
    spawned.move_instances = generated.map(move => move.instance);
  }
  spawned.s_max = Math.max(1, creature.maxHp);
  // WP0-B: player-chosen passives override the spawn roll. An explicit []
  // means "none equipped" (a respec), so test Array.isArray, not length.
  if (identity && Array.isArray(identity.passives)) {
    spawned.passive_ability_ids = identity.passives;
  }
  return spawned;
}

function combatant(instance: CreatureInstance, hp: number): CombatantState {
  return {
    instance,
    current_s: Math.max(0, hp),
    accumulators: emptyAccumulators(),
    active_statuses: [],
    stance: "grounded",
    cooldowns: {},
    combo_charges: [],
  };
}

function pickMove(instance: CreatureInstance, action: string): MoveInstance {
  const moves = instance.move_instances;
  if (action === "setup") return moves.find(move => move.category === "surge") ?? moves[0]!;
  return moves.find(move => move.category === "strike") ?? moves[0]!;
}

function scaleLoss(loss: number, creature: Creature, instance: CreatureInstance): number {
  const ratio = creature.maxHp / Math.max(1, instance.s_max);
  return Math.max(0, Math.round(loss * ratio * 0.65));
}

function accumulatorTick(combatant: CombatantState, creature: Creature): number {
  const heat = combatant.accumulators.heat_load + combatant.accumulators.cryo_load
    + combatant.accumulators.corrosion + combatant.accumulators.ionization
    + combatant.accumulators.bio_resonance + combatant.accumulators.sonic_stress;
  return Math.max(0, Math.round(heat * creature.maxHp * 0.03));
}

const nullPassiveMods = (): PassiveHitModifiers => ({
  pierce_boost: 0, damage_mult: 1, accuracy_mult: 1, negate: false,
  fracture_impulse_mult: 1, logs: [], damage_flat: 0, impulse_mults: {},
  target_impulses: {}, self_impulses: {}, target_stat_mods: [],
  crit_add: 0, priority_boost: 0,
});

function effectListOf(def: { effect?: unknown; effects?: unknown[] }): Array<Record<string, unknown>> {
  if (Array.isArray(def.effects)) return def.effects as Array<Record<string, unknown>>;
  if (def.effect) return [def.effect as Record<string, unknown>];
  return [];
}

/** WP0-B: refresh attacker-side chain flags and stack counters before a hit
 * resolves. Stack semantics follow the catalog's `per` keys; battle-long
 * state (hits, KO count, last element, consecutive stacks) persists on the
 * runtime, while per-turn flags are re-derived here. */
function syncAttackPassives(
  battle: BattleState,
  sides: [V2Side, V2Side],
  atkSide: 0 | 1,
  action: string,
  guarded: boolean,
): void {
  if (!LIVE_PASSIVES) return;
  const atkKey = atkSide === 0 ? "p1" : "p2";
  const defKey = atkSide === 0 ? "p2" : "p1";
  const atkIdx = battle[atkKey].activeIndex;
  const rt = battle.passives![atkKey][atkIdx]!;
  rt.flags ??= {};
  rt.stacks ??= {};
  rt.flags.first_hit = Number(rt.flags.hits ?? 0) === 0;
  rt.flags.target_guarding = guarded;

  const attacker = sides[atkSide].combatants[atkIdx]!;
  const attackerCreature = battle[atkKey].team[atkIdx]!;
  const defenderCreature = activeOf(battle, defKey);
  const ids = attacker.instance.passive_ability_ids;
  for (const pid of ids) {
    const def = getPassive(pid);
    if (!def) continue;
    for (const eff of effectListOf(def)) {
      if (eff.kind !== "stack_damage") continue;
      switch (eff.per) {
        case "hp_missing_10":
          rt.stacks[pid] = Math.max(0,
            Math.floor((1 - attackerCreature.hp / Math.max(1, attackerCreature.maxHp)) * 10));
          break;
        case "ko":
          rt.stacks[pid] = Number(rt.flags.ko_count ?? 0);
          break;
        case "target_status":
          rt.stacks[pid] = Math.min(3, defenderCreature.statuses.length);
          break;
        case "other_family": {
          const seen = new Set<string>();
          for (const other of ids) {
            const od = getPassive(other);
            if (od && od.family !== def.family) seen.add(od.family);
          }
          rt.stacks[pid] = Math.min(5, seen.size);
          break;
        }
        case "consecutive_hit":
          // Maintained by landed hits; guarding breaks the chain.
          if (action === "guard") rt.stacks[pid] = 0;
          break;
        case "extra_hit":
          rt.stacks[pid] = 0; // dormant until multi-hit moves exist
          break;
        default:
          break;
      }
    }
  }
}

export function resolveV2Turn(
  battle: BattleState,
  a1: ActionChoice,
  a2: ActionChoice,
  identities: { p1: Identity[]; p2: Identity[] },
  biomeId: string,
  options?: ResolveTurnOptions,
): TurnOutcome {
  const before1 = activeOf(battle, "p1").hp;
  const before2 = activeOf(battle, "p2").hp;
  // WP0-B: capture pre-turn context before resolveTurn mutates it, so
  // switched-in / setup / guard chains can see last turn's state.
  const prevTurn = LIVE_PASSIVES ? {
    p1Action: battle.p1.lastAction, p2Action: battle.p2.lastAction,
    p1Idx: battle.p1.activeIndex, p2Idx: battle.p2.activeIndex,
  } : null;
  const outcome = resolveTurn(battle, a1, a2, options);
  if (!LIVE_V2_COMBAT) return outcome;

  const field = fieldFor(biomeId);
  const vsWild = options?.vsWild === true;
  // §18 passive runtime lives on the battle so one-shot uses and timed
  // buffs survive across turns and replays re-simulate identically.
  battle.passives ??= { p1: [], p2: [] };
  for (const key of ["p1", "p2"] as const) {
    const list = battle.passives[key];
    while (list.length < battle[key].team.length) list.push(newPassiveRuntime());
    if (LIVE_PASSIVES) {
      for (let i = 0; i < list.length; i++) {
        const rt = list[i]!;
        rt.turn = battle.turn;
        rt.flags ??= {};
        // Per-turn flags reset; battle-long state (hits, stacks, last
        // element, KO count) persists.
        delete rt.flags.switched_in;
        delete rt.flags.used_setup;
        delete rt.flags.blocked;
        rt.flags.solo = battle[key].team.length === 1;
        if (key === "p1") {
          rt.flags.vs_wild = vsWild;
          rt.flags.vs_trainer = !vsWild;
        } else if (vsWild) {
          rt.flags.vs_trainer = true;
        }
      }
    }
  }
  const sides: [V2Side, V2Side] = [
    {
      instances: battle.p1.team.map((creature, i) => instanceFor(creature, identities.p1[i], biomeId)),
      combatants: [],
    },
    {
      instances: battle.p2.team.map((creature, i) => instanceFor(creature, identities.p2[i], biomeId)),
      combatants: [],
    },
  ];
  sides[0].combatants = sides[0].instances.map((instance, i) => combatant(instance, battle.p1.team[i]!.hp));
  sides[1].combatants = sides[1].instances.map((instance, i) => combatant(instance, battle.p2.team[i]!.hp));

  if (prevTurn) {
    for (const key of ["p1", "p2"] as const) {
      const side = battle[key];
      const rt = battle.passives![key][side.activeIndex]!;
      rt.flags ??= {};
      if (side.activeIndex !== (key === "p1" ? prevTurn.p1Idx : prevTurn.p2Idx)) {
        rt.flags.switched_in = true;
      }
      const prevAction = key === "p1" ? prevTurn.p1Action : prevTurn.p2Action;
      if (prevAction === "setup") rt.flags.used_setup = true;
      if (prevAction === "guard") rt.flags.blocked = true;
    }
  }

  const act1 = actionMove(a1);
  const act2 = actionMove(a2);
  const lines = [...outcome.lines];

  const computeHitMods = (
    atkSide: 0 | 1, defSide: 0 | 1, action: string, guarded: boolean,
  ): PassiveHitModifiers => {
    if (!LIVE_PASSIVES) return nullPassiveMods();
    syncAttackPassives(battle, sides, atkSide, action, guarded);
    if (action !== "strike" && action !== "setup") return nullPassiveMods();
    const atkKey = atkSide === 0 ? "p1" : "p2";
    const defKey = defSide === 0 ? "p1" : "p2";
    const attacker = sides[atkSide].combatants[battle[atkKey].activeIndex]!;
    const defender = sides[defSide].combatants[battle[defKey].activeIndex]!;
    const atkRt = battle.passives![atkKey][battle[atkKey].activeIndex]!;
    const defRt = battle.passives![defKey][battle[defKey].activeIndex]!;
    return hitPassiveModifiers(
      pickMove(attacker.instance, action), attacker, defender, atkRt, defRt, field,
    );
  };

  const applyHit = (
    atkSide: 0 | 1, defSide: 0 | 1, action: string, guarded: boolean, mods: PassiveHitModifiers,
  ) => {
    if (action !== "strike" && action !== "setup") return;
    const atkKey = atkSide === 0 ? "p1" : "p2";
    const defKey = defSide === 0 ? "p1" : "p2";
    const attacker = sides[atkSide].combatants[battle[atkKey].activeIndex]!;
    const defenderCreature = activeOf(battle, defKey);
    const defender = sides[defSide].combatants[battle[defKey].activeIndex]!;
    const base = pickMove(attacker.instance, action);
    const atkRt = battle.passives![atkKey][battle[atkKey].activeIndex]!;
    const defRt = battle.passives![defKey][battle[defKey].activeIndex]!;

    // §18 hit-time passives: negation, pierce, damage and impulse scaling.
    if (mods.negate) {
      lines.push(...mods.logs);
      return;
    }
    // WP0-B: passive impulse scaling generalizes the old fracture-only
    // path; accuracy scales with the defender's evasion modifier.
    const impulseMults = mods.impulse_mults;
    const move: MoveInstance = {
      ...base,
      pierce: Math.min(1, base.pierce + mods.pierce_boost),
      accuracy: Math.max(1, Math.min(100, base.accuracy * mods.accuracy_mult)),
      accumulator_impulses: Object.fromEntries(Object.entries(base.accumulator_impulses).map(
        ([k, v]) => [k, (v ?? 0) * (impulseMults[k as keyof typeof impulseMults] ?? 1)],
      )) as MoveInstance["accumulator_impulses"],
    };
    const hit = resolveHit({
      attacker, defender, field, turn: battle.turn, rng_seed: `${battle.seed}:${battle.turn}:${atkSide}`,
    }, move);
    const flat = hit.hit && mods.damage_flat > 0 ? Math.max(0, Math.round(mods.damage_flat * 0.65)) : 0;
    const raw = (hit.hit ? scaleLoss(hit.stamina_loss, defenderCreature, defender.instance) : 0) + flat;
    const loss = Math.round((guarded ? raw * 0.45 : raw) * mods.damage_mult);
    defenderCreature.hp = Math.max(0, (defSide === 0 ? before1 : before2) - loss);
    defender.current_s = defenderCreature.hp;
    if (hit.hit && LIVE_PASSIVES) {
      // WP0-B: passive target/self impulses land before this turn's
      // integration; Layer 3 contact impulses do the same.
      for (const [k, v] of Object.entries(mods.target_impulses)) {
        const key = k as keyof typeof defender.accumulators;
        defender.accumulators[key] = Math.max(0, Math.min(1, (defender.accumulators[key] ?? 0) + (v ?? 0)));
      }
      for (const [k, v] of Object.entries(mods.self_impulses)) {
        const key = k as keyof typeof attacker.accumulators;
        attacker.accumulators[key] = Math.max(0, Math.min(1, (attacker.accumulators[key] ?? 0) + (v ?? 0)));
      }
      for (const [k, v] of Object.entries(hit.breakdown.accumulator_impulses_applied)) {
        const key = k as keyof typeof defender.accumulators;
        defender.accumulators[key] = Math.max(0, Math.min(1, (defender.accumulators[key] ?? 0) + (v ?? 0)));
      }
      // §18 post-hit contact reactions and the Work Hardening trigger.
      const post = postHitPassives(move, loss / Math.max(1, defender.instance.s_max), attacker, defender);
      for (const [k, v] of Object.entries(post.attacker_impulses)) {
        attacker.accumulators[k as keyof typeof attacker.accumulators] =
          Math.min(1, (attacker.accumulators[k as keyof typeof attacker.accumulators] ?? 0) + (v ?? 0));
      }
      noteDamageTaken(defender, defRt, loss / Math.max(1, defender.instance.s_max));
      // Battle-long chain state: first-hit counter, last element, KO count
      // and consecutive-hit stacks.
      atkRt.flags ??= {};
      atkRt.stacks ??= {};
      atkRt.flags.hits = Number(atkRt.flags.hits ?? 0) + 1;
      if (move.primary_affinity) atkRt.flags.last_element = move.primary_affinity;
      for (const pid of attacker.instance.passive_ability_ids) {
        const def = getPassive(pid);
        if (!def) continue;
        for (const eff of effectListOf(def)) {
          if (eff.kind === "stack_damage" && eff.per === "consecutive_hit") {
            atkRt.stacks[pid] = (atkRt.stacks[pid] ?? 0) + 1;
          }
        }
      }
      if (defenderCreature.hp <= 0) {
        atkRt.flags.ko_count = Number(atkRt.flags.ko_count ?? 0) + 1;
      }
      lines.push(...mods.logs, ...post.logs);
    }
    lines.push(
      `${attacker.instance.instance_id.split(":")[0]} uses ${assembleDisplayName(move)}: ${loss} contact` +
      `${hit.hit ? "" : " (miss)"}. Accumulators will tick after contact.`,
    );
  };

  // WP0-B: compute both sides' modifiers up front so priority can order the
  // two strikes; once-flag and chain side effects still fire exactly once.
  const mods0 = computeHitMods(0, 1, act1, act2 === "guard");
  const mods1 = computeHitMods(1, 0, act2, act1 === "guard");
  if (LIVE_PASSIVES && mods1.priority_boost > mods0.priority_boost) {
    applyHit(1, 0, act2, act1 === "guard", mods1);
    applyHit(0, 1, act1, act2 === "guard", mods0);
  } else {
    applyHit(0, 1, act1, act2 === "guard", mods0);
    applyHit(1, 0, act2, act1 === "guard", mods1);
  }

  for (const key of ["p1", "p2"] as const) {
    const side = battle[key];
    const idx = side.activeIndex;
    const creature = side.team[idx]!;
    const state = (key === "p1" ? sides[0] : sides[1]).combatants[idx]!;
    integrateTurn(state, field);
    // §18 end-of-turn passive ticks: regen, decay, discharge, buff countdown.
    if (LIVE_PASSIVES) {
      const rt = battle.passives![key][idx]!;
      const ticks = endTurnPassives(state, rt, field);
      if (ticks.heal > 0 && creature.hp > 0) {
        creature.hp = Math.min(creature.maxHp, creature.hp + ticks.heal);
      } else if (ticks.heal < 0 && creature.hp > 0) {
        creature.hp = Math.max(0, creature.hp + ticks.heal); // negative = self damage
      }
      if (ticks.arc_discharge && creature.hp > 0) {
        const foe = activeOf(battle, key === "p1" ? "p2" : "p1");
        const surge = Math.max(1, Math.round(foe.maxHp * 0.06));
        foe.hp = Math.max(0, foe.hp - surge);
        lines.push(`${creature.name}'s Arc Discharge zaps ${foe.name} for ${surge}.`);
      }
      lines.push(...ticks.logs);
    }
    const tick = accumulatorTick(state, creature);
    if (tick > 0 && creature.hp > 0) {
      creature.hp = Math.max(0, creature.hp - tick);
      lines.push(`${creature.name} takes ${tick} from lingering heat, corrosion or resonance.`);
    }
  }

  if (battle.p1.team.every(unit => unit.hp <= 0) || battle.p2.team.every(unit => unit.hp <= 0)) {
    battle.over = true;
    // resolveTurn may not have set result (applyHit rewrites HP after it);
    // derive the winner from final team HP so over+result stay consistent.
    const p1Down = battle.p1.team.every(unit => unit.hp <= 0);
    const p2Down = battle.p2.team.every(unit => unit.hp <= 0);
    battle.result = p1Down && p2Down ? "draw" : p1Down ? "p2" : "p1";
  }
  return { ...outcome, lines };
}
