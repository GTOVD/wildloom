// D04 isolated wetness prototype. Not wired into Layer 3, Expedition, or UI.
//
// V2 §24: wetness equilibrates with humidity. This module uses the same
// first-order relaxation as Newton's cooling (§14.2 heat_load, §24 Thermal):
//
//   dW/dt = (W_amb - W) / τ
//
// with ambient W_amb = clamp(humidity, 0, 1) from the §21 field scalar,
// and a stated e-folding time τ = WETNESS_TAU turns.
//
// Analytic solution:
//   W(t) = W_amb + (W(0) - W_amb) * exp(-t / τ)
//
// Excess half-life: t_1/2 = τ * ln(2).
// State is bounded to [WETNESS_MIN, WETNESS_MAX] = [0, 1].

import { clamp } from "./math";

/** Lower bound of the wetness accumulator (§14.1 registry). */
export const WETNESS_MIN = 0;

/** Upper bound of the wetness accumulator (§14.1 registry). */
export const WETNESS_MAX = 1;

/**
 * Stated e-folding time τ, in turns.
 * Matches heat_load `tau_ref` in the accumulator registry so the prototype
 * has an explicit, inspectable time constant.
 */
export const WETNESS_TAU = 8;

/** Map field humidity (§21) onto the wetness equilibrium in [0, 1]. */
export function ambientWetness(humidity: number): number {
  if (!Number.isFinite(humidity)) return WETNESS_MIN;
  return clamp(humidity, WETNESS_MIN, WETNESS_MAX);
}

/** Clamp a wetness sample into the nonnegative registry range [0, 1]. */
export function boundWetness(wetness: number): number {
  if (!Number.isFinite(wetness)) return WETNESS_MIN;
  return clamp(wetness, WETNESS_MIN, WETNESS_MAX);
}

/**
 * Relax wetness toward ambient humidity over `dt` turns.
 *
 * Uses the closed-form exponential so half-life is exact for the continuous
 * ODE, independent of Euler subtick error. Result is always in [0, 1].
 */
export function relaxWetness(
  wetness: number,
  humidity: number,
  dt: number,
  tau: number = WETNESS_TAU,
): number {
  const w0 = boundWetness(wetness);
  const ambient = ambientWetness(humidity);

  if (!Number.isFinite(dt) || dt <= 0) return w0;
  if (!Number.isFinite(tau) || tau <= 0) return w0;

  const next = ambient + (w0 - ambient) * Math.exp(-dt / tau);
  return boundWetness(next);
}
