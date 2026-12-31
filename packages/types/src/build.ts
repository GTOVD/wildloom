// Unified Design V3 §7 — reserved character stat customization schema.
//
// Move loadouts (V3 §4 3×4 composer) shape what a creature does; this schema
// shapes who the creature is. It is deliberately additive: every field is
// optional so existing saves and spawns keep working, and the resonance
// allocation already lives on CreatureInstance.

import type { CoreStatKey, CoreStats, StatusGuard } from "./stats";
import type { DotCurveShape } from "./dotCurve";

/// V3 §7 passive bias vector: tunable Strike/Pierce/Slash proficiency.
/// Each bias is an accuracy + effectiveness modifier in [0,1], defaulting
/// to a neutral 0.5 when unset. They feed stage0 hit resolution and the
/// ψ kernel selection without replacing core stats.
export interface ModalityBiasVector {
  strike_bias?: number; // concussive proficiency
  pierce_bias?: number; // piercing proficiency
  slash_bias?: number;  // slashing proficiency
}

/// V3 §7 core stat (Resonance pool) allocation. Mirrors the existing
/// CreatureInstance.resonance_allocation but typed for the build screen.
export type ResonanceAllocation = Partial<Record<CoreStatKey, number>>;

/// One fully-specified character build, ready to plug into the engine.
export interface CharacterBuildConfig {
  /// Optional player name for the build (journal display only).
  label?: string;
  /// Passive accuracy/effectiveness bias across the three modalities.
  modality_bias?: ModalityBiasVector;
  /// Points spent from the resonance pool onto core stats.
  resonance_allocation?: ResonanceAllocation;
  /// Per-status-family resistance vector (status guard), independent of
  /// special_mitigation. Defaults come from CreatureInstance.status_guard.
  status_guard?: StatusGuard;
  /// Preferred delivery curve for auto-generated filler moves; the player
  /// still picks per-move curves in the composer.
  preferred_curve?: DotCurveShape;
  /// The 3×4 loadout: up to 4 composed moves per pillar. Keys match the
  /// V3 §4 pillar names; values are move ids resolved against the
  /// creature's move_instances.
  loadout?: {
    strike?: string[];
    guard?: string[];
    status?: string[];
  };
}

/// Neutral defaults so the engine can treat "unset" as "balanced".
export function defaultModalityBias(): Required<ModalityBiasVector> {
  return { strike_bias: 0.5, pierce_bias: 0.5, slash_bias: 0.5 };
}

/// Clamp a bias vector into [0,1] and fill missing axes with the neutral 0.5.
export function normalizeModalityBias(
  bias: ModalityBiasVector | undefined,
): Required<ModalityBiasVector> {
  const d = defaultModalityBias();
  const clamp01 = (v: number | undefined): number =>
    v === undefined || !Number.isFinite(v) ? d.strike_bias! : Math.min(1, Math.max(0, v));
  return {
    strike_bias: clamp01(bias?.strike_bias),
    pierce_bias: clamp01(bias?.pierce_bias),
    slash_bias: clamp01(bias?.slash_bias),
  };
}