// WP5 — pure star-chart geometry. No React, no DOM: the GiantStar SVG, the
// journal card and (later) battle UI all render from these helpers, so the
// projection math is unit-testable in `pillarChart.test.mts`.
import { AFFINITY_IDS, type Kind } from "@wildloom/protocol";
import { affinityChart } from "@wildloom/data";

export type StarNode = { id: Kind; angle: number; x: number; y: number };
export type StarEdgeKind = "strong" | "weak" | "neutral";
export type StarEdge = { from: Kind; to: Kind; multiplier: number; edge: StarEdgeKind };

/** Chart multiplier bands (V2 §7.3 targets: 2/1.5 strong, 1 neutral, 0.75/0.5 weak). */
const STRONG_AT = 1.5;
const WEAK_AT = 0.75;

export function classifyMultiplier(multiplier: number): StarEdgeKind {
  if (multiplier >= STRONG_AT) return "strong";
  if (multiplier <= WEAK_AT) return "weak";
  return "neutral";
}

/** The 12-node ring. Node 0 sits at 12 o'clock; nodes run clockwise in
 *  AFFINITY_IDS axis order. Coordinates are unit-scaled (cx/cy/radius in). */
export function starNodes(cx = 0, cy = 0, radius = 1): StarNode[] {
  return AFFINITY_IDS.map((id, i) => {
    const angle = (i / AFFINITY_IDS.length) * Math.PI * 2 - Math.PI / 2;
    return { id, angle, x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
  });
}

export function chartMultiplier(from: Kind, to: Kind): number {
  const matrix = affinityChart.matrix as unknown as Record<string, Record<string, number>>;
  const value = matrix[from]?.[to];
  return typeof value === "number" && Number.isFinite(value) ? value : 1;
}

/** Every ordered attacker→defender edge, self-edges excluded. */
export function starEdges(): StarEdge[] {
  const out: StarEdge[] = [];
  for (const from of AFFINITY_IDS) {
    for (const to of AFFINITY_IDS) {
      if (from === to) continue;
      const multiplier = chartMultiplier(from, to);
      out.push({ from, to, multiplier, edge: classifyMultiplier(multiplier) });
    }
  }
  return out;
}

/** Edges incident to one element (outgoing + incoming) for live highlight. */
export function edgesFor(element: Kind): StarEdge[] {
  return starEdges().filter(edge => edge.from === element || edge.to === element);
}

/** Deterministic best/worst target for an element. Ties break by axis order:
 *  the earliest AFFINITY_IDS entry achieving the extreme wins (strict scans). */
export function projectionFor(element: Kind): { best: Kind; worst: Kind } {
  let best = element;
  let bestValue = -Infinity;
  let worst = element;
  let worstValue = Infinity;
  for (const to of AFFINITY_IDS) {
    if (to === element) continue;
    const value = chartMultiplier(element, to);
    if (value > bestValue) {
      bestValue = value;
      best = to;
    }
    if (value < worstValue) {
      worstValue = value;
      worst = to;
    }
  }
  return { best, worst };
}

/** Faint-chord anchor: the element's strong targets in axis order, closed
 *  into a hull path by the renderer. Empty when nothing is ≥ 1.5×. */
export function strongTargets(element: Kind): Kind[] {
  return AFFINITY_IDS.filter(to => to !== element && classifyMultiplier(chartMultiplier(element, to)) === "strong");
}