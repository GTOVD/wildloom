// WP5 — pure DoT preview graph math. Turns a point-buy spec into SVG-ready
// points via the combat package's own `dotSamples` (the same samples combat
// resolves with), so the squiggly line the player sees IS the engine curve.
import {
  dotSamples, dotTurnDamage, normalizeKernel,
  type DotCurveSample, type DotKernel, type PointBuyInput,
} from "@wildloom/combat";

export type CurvePoint = { x: number; y: number };
export type CurvePreview = {
  /** SVG coordinates, y-down, x increasing left→right. */
  points: CurvePoint[];
  /** Peak instantaneous rate (axis label + threshold scaling). */
  peak: number;
  /** Sampled turn damage of the normalized kernel (≈ stress_per_turn). */
  delivered: number;
  /** Y of an overlaid threshold bar, when `threshold` was given. */
  thresholdY: number | null;
};

export type CurvePreviewOptions = {
  width: number;
  height: number;
  subticks?: number;
  /** Overlay bar value in rate units (e.g. a status threshold). */
  threshold?: number;
};

/** Build the preview kernel: the spec's shape + kernel params rescaled so the
 *  sampled turn damage equals `stress_per_turn` (normalizeKernel — the same
 *  rescale the composer budget dial uses). */
export function previewKernel(
  spec: Pick<PointBuyInput, "curve" | "stress_per_turn" | "kernel">,
  subticks = 40,
): DotKernel {
  const params = spec.kernel ?? { amplitude: 1 };
  return normalizeKernel({ shape: spec.curve, ...params }, spec.stress_per_turn, subticks);
}

export function curvePreviewFor(spec: Parameters<typeof previewKernel>[0], opts: CurvePreviewOptions): CurvePreview {
  const subticks = opts.subticks ?? 40;
  const kernel = previewKernel(spec, subticks);
  const samples: DotCurveSample[] = dotSamples(kernel, subticks);
  const peak = samples.reduce((max, s) => Math.max(max, s.rate), 1e-9);
  const inner = opts.height - 4;
  const toY = (rate: number) => opts.height - 2 - (rate / peak) * inner;
  const points = samples.map((s, i) => ({
    x: ((i + 0.5) / samples.length) * opts.width,
    y: toY(s.rate),
  }));
  return {
    points,
    peak,
    delivered: dotTurnDamage(kernel, subticks),
    thresholdY: opts.threshold !== undefined && opts.threshold <= peak ? toY(opts.threshold) : null,
  };
}

/** Polyline path for the preview squiggle. */
export function curveSvgPath(points: readonly CurvePoint[]): string {
  if (!points.length) return "";
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ");
}