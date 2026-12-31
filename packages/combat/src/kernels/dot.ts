// Unified Design V3 §2.2 — continuous damage-over-time delivery kernels.
//
// Every attack deposits stress through a temporal curve k(t) instead of a
// flat HP subtraction. The same pure functions serve two consumers:
//
//   1. combat resolution — sample the kernel across the turn's N subticks
//      (fixed-step midpoint rule, matching layer3_accumulators.ts) so damage
//      accrues over time;
//   2. the composer UI — the identical samples draw the live "squiggly line"
//      preview graph, so what the player sees is exactly what resolves.
//
// Each shape is defined as a unit-area profile and rescaled numerically so
// the kernel's total delivered stress over its support equals `amplitude`
// exactly (quadrature parity is asserted in tests). All functions are pure
// and deterministic. Time runs in turn-units; duration defaults to 1 turn.

import { DOT_CURVE_SHAPES, type DotCurveShape } from "@wildloom/types";

export { DOT_CURVE_SHAPES };
export type { DotCurveShape };

export interface DotKernel {
  shape: DotCurveShape;
  /// Total stress delivered over the support (the graph's area).
  amplitude: number;
  /// Decay rate γ ≥ 0 for decay/ramp/oscillate.
  gamma?: number;
  /// Oscillate only: angular frequency ω, modulation depth α ∈ [0, 0.95),
  /// phase φ in radians.
  omega?: number;
  alphaMod?: number;
  phase?: number;
  /// Threshold only: midpoint t0 and smoothness Δ of the tanh step.
  t0?: number;
  delta?: number;
  /// Support length in turn-units (default 1 = one turn).
  duration?: number;
}

export interface DotCurveSample {
  /** Midpoint time of the subtick cell. */
  t: number;
  /** dS/dt at the midpoint (stress rate). */
  rate: number;
}

const clampNum = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

/** Unit-area shape profile (before amplitude scaling). */
function shapeProfile(k: DotKernel, t: number): number {
  const gamma = Math.max(0, k.gamma ?? 0);
  switch (k.shape) {
    case "decay":
      // Front-loaded burst that fades: e^(−γt).
      return Math.exp(-gamma * t);
    case "ramp": {
      // Delayed escalation then fade: (1−e^(−t))·e^(−γt).
      return (1 - Math.exp(-t)) * Math.exp(-gamma * t);
    }
    case "oscillate": {
      // Spasm / resonance flare: e^(−γt)·(1 + α·sin(ωt + φ)).
      const alpha = clampNum(k.alphaMod ?? 0.5, 0, 0.95);
      const omega = Math.max(0, k.omega ?? 6);
      const phase = k.phase ?? 0;
      return Math.exp(-gamma * t) * (1 + alpha * Math.sin(omega * t + phase));
    }
    case "threshold": {
      // Smooth step centered at t0: stress arrives as a bar is crossed.
      const t0 = k.t0 ?? 0.5;
      const delta = Math.max(1e-6, k.delta ?? 0.08);
      const w = 3 / delta;
      const sig = (x: number) => 1 / (1 + Math.exp(-x));
      return sig(w * (t - t0 + 2 * delta)) - sig(w * (t - t0 - 2 * delta));
    }
  }
}

/** Normalization constant: integral of the unit profile over the support.
 * Computed by midpoint quadrature (deterministic, cached per parameter set). */
const normCache = new Map<string, number>();

function profileIntegral(k: DotKernel, steps = 256): number {
  const duration = k.duration ?? 1;
  const key = JSON.stringify([k.shape, k.gamma ?? 0, k.omega ?? 0, k.alphaMod ?? 0,
    k.phase ?? 0, k.t0 ?? 0, k.delta ?? 0, duration]);
  const hit = normCache.get(key);
  if (hit !== undefined) return hit;
  const dt = duration / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += shapeProfile(k, (i + 0.5) * dt) * dt;
  }
  const n = Math.max(1e-9, sum);
  normCache.set(key, n);
  return n;
}

/** Instantaneous stress rate dS/dt at time t. */
export function dotRate(k: DotKernel, t: number): number {
  const duration = k.duration ?? 1;
  if (t < 0 || t > duration) return 0;
  return (k.amplitude / profileIntegral(k)) * shapeProfile(k, t);
}

/** Total stress delivered over the support (quadrature over fine steps). */
export function dotIntegral(k: DotKernel, steps = 512): number {
  const duration = k.duration ?? 1;
  const dt = duration / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += dotRate(k, (i + 0.5) * dt) * dt;
  }
  return sum;
}

/** Per-subtick samples for combat resolution and the UI preview graph.
 * Midpoint rule matches the fixed-step Euler integrator convention. */
export function dotSamples(k: DotKernel, subticks = 10): DotCurveSample[] {
  const duration = k.duration ?? 1;
  const dt = duration / subticks;
  const out: DotCurveSample[] = [];
  for (let i = 0; i < subticks; i++) {
    const t = (i + 0.5) * dt;
    out.push({ t, rate: dotRate(k, t) });
  }
  return out;
}

/** Total stress delivered over one turn by the shipped subtick samples.
 * Parity with `amplitude` is asserted in tests within 2% at N=10. */
export function dotTurnDamage(k: DotKernel, subticks = 10): number {
  const duration = k.duration ?? 1;
  const dt = duration / subticks;
  let sum = 0;
  for (const s of dotSamples(k, subticks)) sum += s.rate * dt;
  return sum;
}

/// Rescale a kernel's amplitude so its sampled turn damage equals `target`
/// exactly. The composer uses this when the player dials the base budget:
/// the curve shape stays, the amplitude rescales to hit the budget.
export function normalizeKernel(k: DotKernel, target: number, subticks = 10): DotKernel {
  const delivered = dotTurnDamage(k, subticks);
  if (delivered <= 0) return { ...k, amplitude: target };
  return { ...k, amplitude: k.amplitude * (target / delivered) };
}