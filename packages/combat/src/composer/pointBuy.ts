// Unified Design V3 §5 — dynamic point-buy cost & balance calculator.
//
// Every custom ability is balanced against a fixed point cap B (default 100):
//
//   Cost = BaseBudget(stress) × CurveMultiplier
//        + SplitCost(W_k, W_e) + GeometryCost(ω) + PierceCost
//        + Σ StatusCost(tier_i) + Σ SpecialCost(level_j)
//        − DrawbackRefunds (capped)
//
// Rules from V3 §5.1:
//   - Super-linear extremes: pushing one axis (split, status tier, special
//     level) to its maximum costs disproportionately more, preventing
//     single-axis cheese.
//   - Drawbacks refund points (cooldown, self recoil, accuracy, telegraph),
//     but refunds can never exceed a capped fraction of the gross cost.
//   - Totals round UP to 0.01 so rounding never underprices a build.
//
// Pure and deterministic; the same functions price builds on the host and
// preview costs live in the composer UI.

import {
  getBudget,
  getCurveMultipliers,
  getDrawbacks,
  getKnobs,
  getSpecialPricing,
  getStatusPricing,
  getStatusTierMult,
  getStress,
} from "@wildloom/data";
import type { DotCurveShape } from "../kernels/dot";

// WP1 §5 — every balance number lives in the registry
// (packages/data/json/balance_values.json); this module holds no hardcoded
// costs. The exported constants below are registry-backed snapshots kept for
// compatibility (same names, zero call-site churn); `priceAbilityBuild` reads
// the accessors live per call so runtime registry edits are reflected (step 4
// mutation tests).

/// Default point cap per ability (V3 §5.1) — registry `budget.ability_cap`.
export const ABILITY_POINT_BUDGET = getBudget().ability_cap;

// --- cost constants (registry snapshots; see WP1-PLAN §5) ------------------
/// Stress points per turn of delivered kernel area, before curve multiplier
/// (`stress.points_per_unit`).
export const COST_PER_STRESS = getStress().points_per_unit;
/// Convex split cost at a full extreme (`knobs.split_convex`).
export const COST_SPLIT_CONVEX = getKnobs().split_convex;
/// Convex geometry cost over the ω simplex, uniform = free (`knobs.geometry_convex`).
export const COST_GEOMETRY_CONVEX = getKnobs().geometry_convex;
/// Pierce trim cost, super-linear (`knobs.pierce_k`, `knobs.pierce_exponent`).
export const COST_PIERCE_K = getKnobs().pierce_k;
export const COST_PIERCE_EXPONENT = getKnobs().pierce_exponent;
/// Shared super-linear status tier curve (`status_tier_mult`, e.g.
/// [0, 1.0, 1.8, 3.2]); per-status cost = base × tier_mult[tier] with the
/// base derived per status (§3, D12). Replaces the old flat [0, 10, 22, 38]
/// table (placeholder numbers, removed — no external importers).
export const COST_STATUS_TIER_MULT = getStatusTierMult();
/// Curve delivery multipliers applied to the stress cost (`curve_mult`).
/// Front-loaded delivery is the most reliable, so it carries a small premium;
/// delayed and oscillating delivery is discounted because part can be warded.
/// Picked key-by-key so the registry section's `_doc` string never leaks into
/// the number map (milestone review nit).
const curveMults = getCurveMultipliers();
export const COST_CURVE_MULT: Record<DotCurveShape, number> = {
  decay: curveMults.decay,
  ramp: curveMults.ramp,
  oscillate: curveMults.oscillate,
  threshold: curveMults.threshold,
};
/// Drawback refunds (`drawbacks` section). Specials no longer have a flat
/// level table: they price per rider from the `specials` registry
/// (base × level2_mult at level 2) with `_default` fallback (§5) — the old
/// COST_SPECIAL_LEVEL [0, 14, 26] is removed (no external importers).
export const REFUND_PER_EXTRA_COOLDOWN = getDrawbacks().refund_per_extra_cooldown;
export const REFUND_PER_RECOIL = getDrawbacks().refund_per_recoil; // per 1.0 self accumulator impulse
export const REFUND_PER_ACCURACY_POINT = getDrawbacks().refund_per_accuracy_point; // per point below 90
export const REFUND_TELEGRAPH = getDrawbacks().refund_telegraph;
/// Refunds can never exceed this fraction of the gross cost (`drawbacks.refund_cap_fraction`).
export const REFUND_CAP_FRACTION = getDrawbacks().refund_cap_fraction;

export interface PointBuyStatus {
  status_id: string;
  /// Tier 1..3 (V3 multi-tier statuses: Burn Lv.2, Stun Lv.3, ...).
  tier: number;
}

export interface PointBuySpecial {
  rider_id: string;
  level: number; // 1..2
}

export interface PointBuyDrawbacks {
  /// Cooldown turns beyond the frame default of 1.
  extra_cooldown?: number;
  /// Self accumulator recoil, total impulse (e.g. heat_load +0.2).
  self_recoil?: number;
  /// Accuracy given up, 0..90 below the 90 baseline.
  accuracy_give_up?: number;
  /// Move is announced/telegraphed before it lands.
  telegraph?: boolean;
}

/// WP3 §Step 2 — full delivery-kernel params (DotKernel minus `shape`; the
/// shape comes from `PointBuyInput.curve`). Mirrors
/// packages/combat/src/kernels/dot.ts DotKernel field-for-field.
export interface PointBuyKernel {
  /// Total stress delivered over the support (the kernel graph's area).
  amplitude: number;
  /// Decay rate γ ≥ 0 (decay/ramp/oscillate).
  gamma?: number;
  /// Oscillate only: angular frequency ω ≥ 0, modulation depth α ∈ [0, 0.95),
  /// phase φ in radians.
  omega?: number;
  alphaMod?: number;
  phase?: number;
  /// Threshold only: midpoint t0 ∈ [0,1] and smoothness Δ > 0 of the tanh step.
  t0?: number;
  delta?: number;
  /// Support length in turn-units (default 1 = one turn).
  duration?: number;
}

export interface PointBuyInput {
  /// Stress the ability delivers per turn (kernel area, V3 §2).
  stress_per_turn: number;
  curve: DotCurveShape;
  /// Physical share W_k ∈ [0,1]; W_e = 1 − W_k.
  kinetic_share: number;
  /// ω simplex over {concussive, piercing, slashing}.
  omega?: { concussive: number; piercing: number; slashing: number };
  /// Armor-bypass scalar ∈ [0,1].
  pierce?: number;
  /// Up to 2 multi-tier statuses (V3 §4).
  statuses?: PointBuyStatus[];
  /// Up to 2 special riders (V3 §4).
  specials?: PointBuySpecial[];
  drawbacks?: PointBuyDrawbacks;
  /// Full delivery-kernel params (WP3): validated + carried; shape is `curve`.
  kernel?: PointBuyKernel;
}

export interface PointBuyBreakdown {
  stress_cost: number;
  curve_multiplier: number;
  split_cost: number;
  geometry_cost: number;
  pierce_cost: number;
  status_cost: number;
  special_cost: number;
  gross: number;
  refunds: number;
  refund_capped: boolean;
  total: number;
  budget: number;
  ok: boolean;
  errors: string[];
}

const roundUp2 = (v: number): number => Math.ceil(v * 100) / 100;

export function priceAbilityBuild(
  input: PointBuyInput,
  budget: number = getBudget().ability_cap,
): PointBuyBreakdown {
  const errors: string[] = [];
  // Live registry reads (WP1 §5): edits to the loaded registry are reflected
  // at the next price call — no import-time snapshotting inside the pricing
  // path. The exported COST_*/REFUND_* constants are compatibility snapshots.
  const knobs = getKnobs();
  const drawbacksReg = getDrawbacks();

  const stress = Math.max(0, input.stress_per_turn);
  if (stress <= 0) errors.push("Ability must deliver some stress per turn.");

  const wk = Math.min(1, Math.max(0, input.kinetic_share));
  const curveMult = getCurveMultipliers()[input.curve] ?? 1;
  const stressCost = roundUp2(stress * getStress().points_per_unit * curveMult);

  // Super-linear split cost: 0 at 50/50, max at either extreme.
  const extreme = Math.abs(wk - 0.5) * 2; // 0..1
  const splitCost = roundUp2(knobs.split_convex * extreme * extreme);

  // Geometry cost: distance of ω from uniform, squared (super-linear).
  let geometryCost = 0;
  if (input.omega) {
    const w = input.omega;
    const d =
      (w.concussive - 1 / 3) ** 2 + (w.piercing - 1 / 3) ** 2 + (w.slashing - 1 / 3) ** 2;
    geometryCost = roundUp2(knobs.geometry_convex * d * 3);
  }

  // Pierce: super-linear in pierce (exponent from the registry).
  const pierce = Math.min(1, Math.max(0, input.pierce ?? 0));
  const pierceCost = roundUp2(knobs.pierce_k * Math.pow(pierce, knobs.pierce_exponent));

  // Statuses: max 2, tiers 1..3, cost = registry base × tier_mult[tier]
  // (§3 derived bases, D12). Unknown status ids are a hard error so typos
  // can't silently price as zero (§5).
  const statuses = input.statuses ?? [];
  if (statuses.length > 2) errors.push("At most 2 statuses per ability.");
  let statusCost = 0;
  for (const s of statuses) {
    const tier = Math.round(s.tier);
    if (tier < 1 || tier > 3) {
      errors.push(`Status tier must be 1..3 (got ${s.tier}).`);
      continue;
    }
    const pricing = getStatusPricing(s.status_id);
    if (!pricing) {
      errors.push(
        `Unknown status id "${s.status_id}" — not in the balance registry statuses section.`,
      );
      continue;
    }
    const tm = pricing.tier_mult[tier];
    if (tm === undefined) {
      errors.push(`Status "${s.status_id}" has no tier_mult entry for tier ${tier}.`);
      continue;
    }
    statusCost += pricing.base * tm;
  }

  // Specials: max 2, levels 1..2, priced per rider from the specials registry
  // with `_default` fallback (§5). Level 2 = base × level2_mult.
  const specials = input.specials ?? [];
  if (specials.length > 2) errors.push("At most 2 special riders per ability.");
  let specialCost = 0;
  for (const sp of specials) {
    const level = Math.round(sp.level);
    if (level < 1 || level > 2) {
      errors.push(`Special level must be 1..2 (got ${sp.level}).`);
      continue;
    }
    const pricing = getSpecialPricing(sp.rider_id);
    specialCost += level === 2 ? pricing.base * pricing.level2_mult : pricing.base;
  }

  const gross = roundUp2(stressCost + splitCost + geometryCost + pierceCost + statusCost + specialCost);

  // Drawback refunds, capped.
  const db = input.drawbacks ?? {};
  let refunds = 0;
  refunds += Math.max(0, db.extra_cooldown ?? 0) * drawbacksReg.refund_per_extra_cooldown;
  refunds += Math.max(0, db.self_recoil ?? 0) * drawbacksReg.refund_per_recoil;
  refunds += Math.max(0, db.accuracy_give_up ?? 0) * drawbacksReg.refund_per_accuracy_point;
  if (db.telegraph) refunds += drawbacksReg.refund_telegraph;
  refunds = roundUp2(refunds);
  const cap = roundUp2(gross * drawbacksReg.refund_cap_fraction);
  // Kernel params (WP3 §Step 2): validated + carried, NOT re-priced here —
  // stress_per_turn remains the priced area and curve_mult prices delivery by
  // shape (D19-consistent; per-param kernel cost axes are WP8/later).
  const kernel = input.kernel;
  if (kernel) {
    if (typeof kernel.amplitude !== "number" || !(kernel.amplitude > 0)) {
      errors.push("Kernel amplitude must be a number > 0.");
    }
    if (kernel.gamma !== undefined && !(kernel.gamma >= 0)) {
      errors.push("Kernel gamma must be >= 0.");
    }
    if (kernel.omega !== undefined && !(kernel.omega >= 0)) {
      errors.push("Kernel omega must be >= 0.");
    }
    if (kernel.alphaMod !== undefined && !(kernel.alphaMod >= 0 && kernel.alphaMod < 0.95)) {
      errors.push("Kernel alphaMod must be in [0, 0.95).");
    }
    if (kernel.t0 !== undefined && !(kernel.t0 >= 0 && kernel.t0 <= 1)) {
      errors.push("Kernel t0 must be in [0, 1].");
    }
    if (kernel.delta !== undefined && !(kernel.delta > 0)) {
      errors.push("Kernel delta must be > 0.");
    }
    if (kernel.duration !== undefined && !(kernel.duration > 0)) {
      errors.push("Kernel duration must be > 0.");
    }
  }

  const refund_capped = refunds > cap;
  refunds = Math.min(refunds, cap);

  const total = roundUp2(gross - refunds);
  const ok = errors.length === 0 && total <= budget;
  if (ok === false && errors.length === 0 && total > budget) {
    errors.push(`Build costs ${total} points, over the ${budget} cap.`);
  }

  return {
    stress_cost: stressCost,
    curve_multiplier: curveMult,
    split_cost: splitCost,
    geometry_cost: geometryCost,
    pierce_cost: pierceCost,
    status_cost: statusCost,
    special_cost: specialCost,
    gross,
    refunds,
    refund_capped,
    total,
    budget,
    ok,
    errors,
  };
}