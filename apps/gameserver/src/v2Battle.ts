// Live Expedition combat adapter for the V2 calculus pipeline.
// Simultaneous turns still use resolveTurn for switches, guards and faints.
// Strike contact then uses resolveHit, and accumulators tick afterward.
import { assembleDisplayName, integrateTurn, resolveHit } from "@wildloom/combat";
import { emptyAccumulators } from "@wildloom/types";
import { getBiome } from "@wildloom/data";
import { spawnCreature } from "@wildloom/species";
import type { CombatantState, CreatureInstance, FieldState, MoveInstance } from "@wildloom/types";
import {
  actionMove, activeOf, resolveTurn,
  type ActionChoice, type BattleState, type Creature, type ResolveTurnOptions, type TurnOutcome,
} from "./arcadeBattle.js";
import { generatedMoves, type Identity } from "./ecology.js";

export const LIVE_V2_COMBAT = true;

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
  const outcome = resolveTurn(battle, a1, a2, options);
  if (!LIVE_V2_COMBAT) return outcome;

  const field = fieldFor(biomeId);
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

  const act1 = actionMove(a1);
  const act2 = actionMove(a2);
  const lines = [...outcome.lines];

  const applyHit = (atkSide: 0 | 1, defSide: 0 | 1, action: string, guarded: boolean) => {
    if (action !== "strike" && action !== "setup") return;
    const attacker = sides[atkSide].combatants[battle[atkSide === 0 ? "p1" : "p2"].activeIndex]!;
    const defenderCreature = activeOf(battle, defSide === 0 ? "p1" : "p2");
    const defender = sides[defSide].combatants[battle[defSide === 0 ? "p1" : "p2"].activeIndex]!;
    const move = pickMove(attacker.instance, action);
    const hit = resolveHit({
      attacker, defender, field, turn: battle.turn, rng_seed: `${battle.seed}:${battle.turn}:${atkSide}`,
    }, move);
    const raw = hit.hit ? scaleLoss(hit.stamina_loss, defenderCreature, defender.instance) : 0;
    const loss = guarded ? Math.round(raw * 0.45) : raw;
    defenderCreature.hp = Math.max(0, (defSide === 0 ? before1 : before2) - loss);
    defender.current_s = defenderCreature.hp;
    lines.push(
      `${attacker.instance.instance_id.split(":")[0]} uses ${assembleDisplayName(move)}: ${loss} contact` +
      `${hit.hit ? "" : " (miss)"}. Accumulators will tick after contact.`,
    );
  };

  applyHit(0, 1, act1, act2 === "guard");
  applyHit(1, 0, act2, act1 === "guard");

  for (const side of [battle.p1, battle.p2]) {
    const idx = side.activeIndex;
    const creature = side.team[idx]!;
    const state = (side === battle.p1 ? sides[0] : sides[1]).combatants[idx]!;
    integrateTurn(state, field);
    const tick = accumulatorTick(state, creature);
    if (tick > 0 && creature.hp > 0) {
      creature.hp = Math.max(0, creature.hp - tick);
      lines.push(`${creature.name} takes ${tick} from lingering heat, corrosion or resonance.`);
    }
  }

  if (battle.p1.team.every(unit => unit.hp <= 0) || battle.p2.team.every(unit => unit.hp <= 0)) {
    battle.over = true;
  }
  return { ...outcome, lines };
}
