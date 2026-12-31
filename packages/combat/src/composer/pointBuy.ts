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

import type { DotCurveShape } from "../kernels/dot";

/// Default point cap per ability (V3 §5.1).
export const ABILITY_POINT_BUDGET = 100;

// --- cost constants (tuned against E10 expedition pricing scale) ----------
/// 1 stress point per turn of delivered kernel area, before curve multiplier.
export const COST_PER_STRESS = 1;
/// Convex split cost: 12 points at a full 100/0 extreme, 0 at 50/50.
export const COST_SPLIT_CONVEX = 12;
/// Convex geometry cost over the ω simplex (uniform = free).
export const COST_GEOMETRY_CONVEX = 8;
/// Pierce trim cost, super-linear (pierce^1.5 × 20).
export const COST_PIERCE_K = 20;
/// Status tier costs, super-linear: tier 1/2/3.
export const COST_STATUS_TIER = [0, 10, 22, 38] as const;
/// Special rider costs by level 1/2.
export const COST_SPECIAL_LEVEL = [0, 14, 26] as const;
/// Curve delivery multipliers applied to the stress cost. Front-loaded
/// delivery is the most reliable, so it carries a small premium; delayed and
/// oscillating delivery is discounted because part of it can be warded.
export const COST_CURVE_MULT: Record<DotCurveShape, number> = {
  decay: 1.0,
  ramp: 0.9,
  oscillate: 0.95,
  threshold: 1.05,
};
/// Drawback refunds.
export const REFUND_PER_EXTRA_COOLDOWN = 4;
export const REFUND_PER_RECOIL = 30; // per 1.0 of self accumulator impulse
export const REFUND_PER_ACCURACY_POINT = 0.5; // per point below 90
export const REFUND_TELEGRAPH = 6;
/// Refunds can never exceed this fraction of the gross cost (E10 parity).
export const REFUND_CAP_FRACTION = 0.35;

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
  budget: number = ABILITY_POINT_BUDGET,
): PointBuyBreakdown {
  const errors: string[] = [];

  const stress = Math.max(0, input.stress_per_turn);
  if (stress <= 0) errors.push("Ability must deliver some stress per turn.");

  const wk = Math.min(1, Math.max(0, input.kinetic_share));
  const curveMult = COST_CURVE_MULT[input.curve] ?? 1;
  const stressCost = roundUp2(stress * COST_PER_STRESS * curveMult);

  // Super-linear split cost: 0 at 50/50, max at either extreme.
  const extreme = Math.abs(wk - 0.5) * 2; // 0..1
  const splitCost = roundUp2(COST_SPLIT_CONVEX * extreme * extreme);

  // Geometry cost: distance of ω from uniform, squared (super-linear).
  let geometryCost = 0;
  if (input.omega) {
    const w = input.omega;
    const d =
      (w.concussive - 1 / 3) ** 2 + (w.piercing - 1 / 3) ** 2 + (w.slashing - 1 / 3) ** 2;
    geometryCost = roundUp2(COST_GEOMETRY_CONVEX * d * 3);
  }

  // Pierce: super-linear in pierce.
  const pierce = Math.min(1, Math.max(0, input.pierce ?? 0));
  const pierceCost = roundUp2(COST_PIERCE_K * Math.pow(pierce, 1.5));

  // Statuses: max 2, tiers 1..3, super-linear per-tier costs.
  const statuses = input.statuses ?? [];
  if (statuses.length > 2) errors.push("At most 2 statuses per ability.");
  let statusCost = 0;
  for (const s of statuses) {
    const tier = Math.round(s.tier);
    if (tier < 1 || tier > 3) {
      errors.push(`Status tier must be 1..3 (got ${s.tier}).`);
      continue;
    }
    statusCost += COST_STATUS_TIER[tier]!;
  }

  // Specials: max 2, levels 1..2.
  const specials = input.specials ?? [];
  if (specials.length > 2) errors.push("At most 2 special riders per ability.");
  let specialCost = 0;
  for (const sp of specials) {
    const level = Math.round(sp.level);
    if (level < 1 || level > 2) {
      errors.push(`Special level must be 1..2 (got ${sp.level}).`);
      continue;
    }
    specialCost += COST_SPECIAL_LEVEL[level]!;
  }

  const gross = roundUp2(stressCost + splitCost + geometryCost + pierceCost + statusCost + specialCost);

  // Drawback refunds, capped.
  const db = input.drawbacks ?? {};
  let refunds = 0;
  refunds += Math.max(0, db.extra_cooldown ?? 0) * REFUND_PER_EXTRA_COOLDOWN;
  refunds += Math.max(0, db.self_recoil ?? 0) * REFUND_PER_RECOIL;
  refunds += Math.max(0, db.accuracy_give_up ?? 0) * REFUND_PER_ACCURACY_POINT;
  if (db.telegraph) refunds += REFUND_TELEGRAPH;
  refunds = roundUp2(refunds);
  const cap = roundUp2(gross * REFUND_CAP_FRACTION);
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