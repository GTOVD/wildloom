// Move-related types — §8 and §9 of WILDLOOM-MASTER-V2.md

import type { AccumulatorKey } from "./accumulators";
import type { AffinityID, ModalityWeights } from "./affinity";

export const MOVE_CATEGORIES = [
  "strike",
  "surge",
  "true",
  "field",
  "reactive",
  "channel",
  "resonance",
  "catalyst",
] as const;

export type MoveCategory = (typeof MOVE_CATEGORIES)[number];

export interface StatusPayload {
  status_id: string;
  proc_chance: number; // [0,1]
  potency: number;
  duration: number; // turns
}

export interface PassiveHook {
  hook_id: string;
  params?: Record<string, number | string | boolean>;
}

export type ReactiveTrigger =
  | "on_hit"
  | "on_hit_contact"
  | "on_hit_special"
  | "on_damage_gt"
  | "on_accumulator_cross";

/// §9 schema — one full move instance.
export interface MoveInstance {
  move_id: string;
  frame_id: string;
  system_display_title: string;
  move_nickname?: string;

  category: MoveCategory;

  /// W_k ∈ [0,1]; W_e = 1 - W_k.
  kinetic_share: number;
  /// ω simplex for the kinetic payload (concussive/piercing/slashing).
  strike_modalities: ModalityWeights;
  /// ω simplex for the energetic payload — analogue geometry routing for W_e.
  delivery_modalities: ModalityWeights;

  primary_affinity?: AffinityID;
  secondary_affinity?: AffinityID;
  blend_eta: number; // [0, frame_max_eta]
  /// Optional advanced multi-fusion: full simplex over all 12 affinities (sums to 1).
  affinity_weights?: Partial<Record<AffinityID, number>>;

  base_power: number;
  accuracy: number; // [0,100]
  cooldown_turns: number;
  pierce: number; // [0, frame_max_pierce]

  /// Outcome budget — must sum to 1.0.
  endurance_share: number; // α
  status_guard_shred_share: number; // β
  status_delivery_share: number; // γ
  utility_field_share: number; // φ
  utility_pressure_share: number; // ψ

  status_payloads: StatusPayload[];
  accumulator_impulses: Partial<Record<AccumulatorKey, number>>;
  passive_hooks: PassiveHook[];
  infusion_coeffs: Record<string, number>;

  channel_duration?: number;
  ramp_eta?: number;
  reactive_trigger?: ReactiveTrigger;
  reactive_condition?: string;
  catalyst_id?: string;
  catalyst_duration_turns?: number;
  combo_detonate?: string;
  combo_bonus_mult?: number;

  priority_tier: number; // [-3, +3]
  contact: boolean;
  tags: string[];
  patch_hash: string;
  /// WP3 §Step 3 — V3 point-buy composer snapshot (additive; absent on
  /// legacy/E10 moves and old saves). Carries the full ability spec so
  /// build→move→build is lossless.
  composer?: MoveComposerCarrier;
}

/// Structural mirror of combat's `PointBuyInput` (types cannot import
/// combat — dependency direction). Kept field-for-field compatible; the
/// round-trip converters in combat/composer/roundTrip.ts bridge the two.
export interface MoveComposerCarrier {
  point_buy: {
    stress_per_turn: number;
    curve: string;
    kinetic_share: number;
    omega?: { concussive: number; piercing: number; slashing: number };
    pierce?: number;
    statuses?: Array<{ status_id: string; tier: number }>;
    specials?: Array<{ rider_id: string; level: number }>;
    drawbacks?: {
      extra_cooldown?: number;
      self_recoil?: number;
      accuracy_give_up?: number;
      telegraph?: boolean;
    };
    kernel?: {
      amplitude: number;
      gamma?: number;
      omega?: number;
      alphaMod?: number;
      phase?: number;
      t0?: number;
      delta?: number;
      duration?: number;
    };
  };
}

/// WP4 — 3-pillar × 4-slot loadout: twelve move ids total (≤4 per pillar).
export interface PillarLoadout {
  strike: string[];
  guard: string[];
  status: string[];
}

export const PILLAR_SLOT_CAP = 4;
export const PILLAR_NAMES = ["strike", "guard", "status"] as const;

/// Pure validation: returns the list of violations (empty = legal). Checks
/// shape, per-pillar cap, string ids, and cross-pillar duplicates.
export function validatePillarLoadout(l: PillarLoadout): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const pillar of PILLAR_NAMES) {
    const ids = l?.[pillar];
    if (!Array.isArray(ids)) {
      errors.push(`pillar ${pillar} must be an array`);
      continue;
    }
    if (ids.length > PILLAR_SLOT_CAP) {
      errors.push(`pillar ${pillar} exceeds ${PILLAR_SLOT_CAP} slots`);
    }
    for (const id of ids) {
      if (typeof id !== "string" || id.length === 0) {
        errors.push(`pillar ${pillar} has a non-string move id`);
      } else if (seen.has(id)) {
        errors.push(`duplicate move id ${id}`);
      } else {
        seen.add(id);
      }
    }
  }
  return errors;
}
