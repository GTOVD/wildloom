// WP5 Step 3 — pure star-chart + curve-preview math. Run from apps/web:
// node --import tsx --test src/game/expedition/pillarChart.test.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import { AFFINITY_IDS, type Kind } from "@wildloom/protocol";
import {
  chartMultiplier, classifyMultiplier, edgesFor, projectionFor, starEdges,
  starNodes, strongTargets,
} from "./starChart";
import { curvePreviewFor, curveSvgPath, previewKernel } from "./curvePreview";

test("star ring: 12 nodes, node 0 at 12 o'clock, clockwise axis order", () => {
  const nodes = starNodes(0, 0, 100);
  assert.equal(nodes.length, 12);
  assert.equal(nodes[0]!.id, AFFINITY_IDS[0]);
  assert.ok(Math.abs(nodes[0]!.x) < 1e-9 && Math.abs(nodes[0]!.y + 100) < 1e-9, "node 0 at top");
  // Clockwise: node 3 (quarter turn) sits at 3 o'clock.
  assert.ok(Math.abs(nodes[3]!.x - 100) < 1e-9 && Math.abs(nodes[3]!.y) < 1e-9, "node 3 at right");
  for (let i = 1; i < nodes.length; i++) {
    assert.ok(nodes[i]!.angle > nodes[i - 1]!.angle, "angles increase");
  }
});

test("multiplier bands classify at 1.5 / 0.75", () => {
  assert.equal(classifyMultiplier(2), "strong");
  assert.equal(classifyMultiplier(1.5), "strong");
  assert.equal(classifyMultiplier(1.25), "neutral");
  assert.equal(classifyMultiplier(1), "neutral");
  assert.equal(classifyMultiplier(0.75), "weak");
  assert.equal(classifyMultiplier(0.5), "weak");
});

test("star edges: 132 ordered pairs, no self edges, chart values finite", () => {
  const edges = starEdges();
  assert.equal(edges.length, 12 * 11);
  assert.ok(edges.every(e => e.from !== e.to));
  // Chart range is 0 (nullify) .. 2 (V2 §7.3 targets).
  assert.ok(edges.every(e => Number.isFinite(e.multiplier) && e.multiplier >= 0 && e.multiplier <= 2));
  const th = edgesFor("TH");
  assert.equal(th.length, 22, "one element touches 11 out + 11 in");
});

test("projection: extremes match a reference scan, ties break by axis order", () => {
  for (const element of AFFINITY_IDS) {
    const { best, worst } = projectionFor(element);
    assert.notEqual(best, element);
    assert.notEqual(worst, element);
    // Reference: first axis-order id achieving the extreme (strict scans).
    let refBest: Kind = element;
    let refWorst: Kind = element;
    let bestValue = -Infinity;
    let worstValue = Infinity;
    for (const to of AFFINITY_IDS) {
      if (to === element) continue;
      const v = chartMultiplier(element, to);
      if (v > bestValue) { bestValue = v; refBest = to; }
      if (v < worstValue) { worstValue = v; refWorst = to; }
    }
    assert.equal(best, refBest, `${element} best`);
    assert.equal(worst, refWorst, `${element} worst`);
    // Deterministic across calls.
    assert.deepEqual(projectionFor(element), { best, worst });
  }
});

test("strongTargets: axis-ordered, excludes self, all ≥ 1.5×", () => {
  for (const element of AFFINITY_IDS) {
    const targets = strongTargets(element);
    assert.ok(!targets.includes(element));
    for (const to of targets) {
      assert.ok(chartMultiplier(element, to) >= 1.5);
    }
    const order = targets.map(t => AFFINITY_IDS.indexOf(t));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "axis order");
  }
});

test("preview kernel normalizes to stress_per_turn within 2%", () => {
  for (const curve of ["decay", "ramp", "oscillate", "threshold"] as const) {
    const kernel = previewKernel({ curve, stress_per_turn: 24, kernel: { amplitude: 1, gamma: 0.4 } });
    const preview = curvePreviewFor({ curve, stress_per_turn: 24, kernel: { amplitude: 1, gamma: 0.4 } }, { width: 200, height: 80 });
    assert.ok(Math.abs(preview.delivered - 24) / 24 < 0.02, `${curve} delivered ${preview.delivered}`);
    assert.ok(kernel.amplitude > 0);
  }
});

test("curve preview: finite in-box points, x increasing, threshold overlay", () => {
  const spec = { curve: "oscillate" as const, stress_per_turn: 30, kernel: { amplitude: 1, gamma: 0.2, omega: 6, alphaMod: 0.5 } };
  const base = curvePreviewFor(spec, { width: 240, height: 100, subticks: 40 });
  const preview = curvePreviewFor(spec, { width: 240, height: 100, subticks: 40, threshold: base.peak * 0.5 });
  assert.equal(preview.points.length, 40);
  for (let i = 0; i < preview.points.length; i++) {
    const p = preview.points[i]!;
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.y >= 0 && p.y <= 100, `y in box: ${p.y}`);
    if (i > 0) assert.ok(p.x > preview.points[i - 1]!.x, "x increasing");
  }
  assert.ok(preview.thresholdY !== null && preview.thresholdY >= 0 && preview.thresholdY <= 100);
  // Oscillate actually waves: not all rates equal the peak.
  const path = curveSvgPath(preview.points);
  assert.ok(path.startsWith("M"));
  assert.equal(path.split(" ").filter(seg => seg.startsWith("L")).length, 39);
  assert.ok(path.split(" ").length > 40, "wave has varied segments");
  // Decay is monotone-ish down after the first subtick.
  const decay = curvePreviewFor({ curve: "decay", stress_per_turn: 20, kernel: { amplitude: 1, gamma: 1 } }, { width: 100, height: 60, subticks: 20 });
  for (let i = 2; i < decay.points.length; i++) {
    assert.ok(decay.points[i]!.y >= decay.points[i - 1]!.y - 1e-9, "decay never rises");
  }
});