// WP2 Step 3 — balance v3 linter (docs/WP2-PLAN.md §4).
//
// Pure inputs only: a sim report (JSON as written by balance-v3-sim.ts), the
// registry (balance_values.json), and the source manifests
// (status_conditions.json / passives.json). No engine, no RNG — every rule is
// unit-testable against fixtures.
//
// Rules (independently toggleable; verdict = AND of enabled rules):
//   1. win_rate_bar    — any build > 55% win rate vs the field fails.
//   2. element_band    — any neutral element-pair win share outside 45–55%
//                        fails (B08; input = sim report's element_pair_spread,
//                        which is neutral-pairs-only by construction).
//   3. registry_drift  — recompute each status base (§3 formulas, anchors from
//                        the registry `reference` block) and each passive value
//                        (= WP0-E magnitude) over current source data; >10%
//                        relative drift fails with id/stored/derived/note.
//                        Entries marked "override": true warn, not fail.
// CLI: pnpm exec tsx balance-v3-lint.ts [--report <path>] [--registry <path>]
//      exits non-zero on any failure.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// Knobs (§4.4: harness-module constants, not registry values)
// ---------------------------------------------------------------------------

export const LINT_KNOBS = {
  win_rate_max: 0.55,
  element_band_min: 0.45,
  element_band_max: 0.55,
  drift_tol: 0.1, // 10% relative
} as const;

export type LintRule = "win_rate_bar" | "element_band" | "registry_drift";

export interface LintFailures {
  win_rate_bar?: boolean;
  element_band?: boolean;
  registry_drift?: boolean;
}

export interface LintFinding {
  rule: LintRule;
  id: string;
  detail: string;
  stored?: number;
  derived?: number;
  note?: string;
}

export interface LintVerdict {
  pass: boolean;
  failures: LintFinding[];
  warnings: LintFinding[];
  rules_enabled: Record<LintRule, boolean>;
}

// Minimal structural views so the linter stays decoupled from sim internals.
export interface LintReportView {
  builds: Array<{ id: string; win_rate: number }>;
  element_pair_spread: Record<string, number>;
}

export interface RegistryView {
  reference: Record<string, number>;
  statuses: Record<string, Record<string, any>>;
  passives: Record<string, Record<string, any>>;
}

// ---------------------------------------------------------------------------
// §3 status derivation — mirrors tools/derive-balance-values.mts (D12: the
// formulas are normative; this is the linter's independent re-derivation).
// ---------------------------------------------------------------------------

const round1 = (x: number) => Math.round(x * 10) / 10;

export function deriveStatusBase(
  st: Record<string, any>,
  reference: Record<string, number>,
): { base: number; formula_id: string } {
  const dur = typeof st.duration_turns === "number" ? st.duration_turns : 0;
  const INCOMING = reference.reference_incoming_stress ?? 40;
  const DOT_PTS = reference.dot_points_per_smax_fraction ?? 0;
  const MITIGATION_PTS = reference.mitigation_points_per_unit ?? 0;
  const AMPLIFY_PTS = reference.amplify_points_per_unit ?? 0;
  const DENIAL_PTS = reference.action_denial_points ?? 0;

  const kinds: string[] = [];
  let total = 0;

  if (typeof st.dot_per_turn === "number" && st.dot_per_turn > 0) {
    total += st.dot_per_turn * dur * DOT_PTS;
    kinds.push("dot");
  }
  for (const [stat, multRaw] of Object.entries(st.stat_mods ?? {})) {
    const mult = multRaw as number;
    if (stat.endsWith("_mitigation") && mult < 1) {
      total += (1 - mult) * dur * MITIGATION_PTS * (INCOMING / 40);
      kinds.push("shred");
    } else if (stat === "precision") {
      total += Math.abs(1 - mult) * dur * (AMPLIFY_PTS / 2);
      kinds.push("precision");
    }
  }
  if (typeof st.accuracy_mod === "number") {
    const pts = Math.abs(1 - st.accuracy_mod) * dur * (AMPLIFY_PTS / 2);
    if (pts > 0) {
      total += pts;
      kinds.push("precision");
    }
  }
  for (const [, multRaw] of Object.entries(st.incoming_mods ?? {})) {
    const mult = multRaw as number;
    if (mult > 1) {
      total += (mult - 1) * dur * AMPLIFY_PTS;
      kinds.push("amp");
    }
  }
  const chance = (st.skip_turn_chance ?? 0) + (st.fail_move_chance ?? 0);
  if (chance > 0) {
    total += chance * dur * DENIAL_PTS;
    kinds.push("denial");
  }
  for (const [, multRaw] of Object.entries(st.outgoing_mods ?? {})) {
    if ((multRaw as number) === 0) {
      total += dur * (DENIAL_PTS / 2);
      kinds.push("nullify");
    }
  }

  const order = ["dot", "shred", "amp", "denial", "precision", "nullify"];
  const uniq = [...new Set(kinds)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { base: round1(total), formula_id: `s3.${uniq.join("+")}` };
}

const isOverride = (o: unknown) =>
  !!o && typeof o === "object" && (o as Record<string, any>).override === true;

function relativeDrift(stored: number, derived: number): number {
  if (derived === 0) return stored === 0 ? 0 : Number.POSITIVE_INFINITY;
  return Math.abs(stored - derived) / Math.abs(derived);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function lintWinRate(report: LintReportView, knobs: typeof LINT_KNOBS): LintFinding[] {
  const out: LintFinding[] = [];
  for (const b of report.builds) {
    if (b.win_rate > knobs.win_rate_max) {
      out.push({
        rule: "win_rate_bar",
        id: b.id,
        detail: `win rate ${(b.win_rate * 100).toFixed(1)}% > ${(knobs.win_rate_max * 100).toFixed(0)}% bar`,
        stored: b.win_rate,
      });
    }
  }
  return out;
}

function lintElementBand(report: LintReportView, knobs: typeof LINT_KNOBS): LintFinding[] {
  const out: LintFinding[] = [];
  for (const [pair, share] of Object.entries(report.element_pair_spread ?? {})) {
    if (share < knobs.element_band_min || share > knobs.element_band_max) {
      out.push({
        rule: "element_band",
        id: pair,
        detail: `neutral-pair win share ${(share * 100).toFixed(1)}% outside ${(knobs.element_band_min * 100).toFixed(0)}–${(knobs.element_band_max * 100).toFixed(0)}% band (B08)`,
        stored: share,
      });
    }
  }
  return out;
}

export function lintRegistryDrift(
  registry: RegistryView,
  statusConditions: Record<string, any>,
  knobs: typeof LINT_KNOBS = LINT_KNOBS,
): { failures: LintFinding[]; warnings: LintFinding[] } {
  const failures: LintFinding[] = [];
  const warnings: LintFinding[] = [];
  const ref = registry.reference ?? {};

  for (const [id, st] of Object.entries(statusConditions ?? {})) {
    if (id.startsWith("_")) continue;
    const entry = registry.statuses?.[id];
    if (!entry) {
      warnings.push({ rule: "registry_drift", id, detail: "in source manifest, absent from registry" });
      continue;
    }
    const { base } = deriveStatusBase(st, ref);
    const stored = typeof entry.base === "number" ? entry.base : 0;
    const drift = relativeDrift(stored, base);
    if (drift > knobs.drift_tol) {
      const finding: LintFinding = {
        rule: "registry_drift",
        id,
        detail: `status base drift ${(drift * 100).toFixed(1)}% > ${(knobs.drift_tol * 100).toFixed(0)}%`,
        stored,
        derived: base,
        note: typeof entry.note === "string" ? entry.note : "",
      };
      if (isOverride(entry)) warnings.push({ ...finding, detail: `${finding.detail} (override — warned, not failed)` });
      else failures.push(finding);
    }
  }

  for (const [id, entry] of Object.entries(registry.passives ?? {})) {
    if (id.startsWith("_")) continue;
    const magnitude = entry.magnitude;
    if (typeof magnitude !== "number") continue; // WP0-E keys absent — nothing to compare
    const stored = typeof entry.value === "number" ? entry.value : 0;
    const drift = relativeDrift(stored, magnitude);
    if (drift > knobs.drift_tol) {
      const finding: LintFinding = {
        rule: "registry_drift",
        id,
        detail: `passive value drift ${(drift * 100).toFixed(1)}% > ${(knobs.drift_tol * 100).toFixed(0)}% (value vs magnitude)`,
        stored,
        derived: magnitude,
        note: typeof entry.note === "string" ? entry.note : "",
      };
      if (isOverride(entry)) warnings.push({ ...finding, detail: `${finding.detail} (override — warned, not failed)` });
      else failures.push(finding);
    }
  }

  return { failures, warnings };
}

// ---------------------------------------------------------------------------
// Combined verdict
// ---------------------------------------------------------------------------

export function lint(
  inputs: { report?: LintReportView; registry?: RegistryView; statusConditions?: Record<string, any> },
  rules: LintFailures = {},
  knobs: typeof LINT_KNOBS = LINT_KNOBS,
): LintVerdict {
  const enabled: Record<LintRule, boolean> = {
    win_rate_bar: rules.win_rate_bar ?? true,
    element_band: rules.element_band ?? true,
    registry_drift: rules.registry_drift ?? true,
  };
  const failures: LintFinding[] = [];
  const warnings: LintFinding[] = [];

  if (enabled.win_rate_bar && inputs.report) failures.push(...lintWinRate(inputs.report, knobs));
  if (enabled.element_band && inputs.report) failures.push(...lintElementBand(inputs.report, knobs));
  if (enabled.registry_drift && inputs.registry && inputs.statusConditions) {
    const d = lintRegistryDrift(inputs.registry, inputs.statusConditions, knobs);
    failures.push(...d.failures);
    warnings.push(...d.warnings);
  }

  return { pass: failures.length === 0, failures, warnings, rules_enabled: enabled };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main(argv: string[]): void {
  const arg = (name: string, fallback: string): string => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
  };
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const jsonDir = join(root, "packages", "data", "json");
  const reportPath = arg("report", join(dirname(fileURLToPath(import.meta.url)), "balance-v3.json"));
  const registryPath = arg("registry", join(jsonDir, "balance_values.json"));
  const statusPath = join(jsonDir, "status_conditions.json");

  const report = JSON.parse(readFileSync(reportPath, "utf8")) as LintReportView;
  const registry = JSON.parse(readFileSync(registryPath, "utf8")) as RegistryView;
  const statusConditions = JSON.parse(readFileSync(statusPath, "utf8")) as Record<string, any>;

  const verdict = lint({ report, registry, statusConditions });
  console.log(`lint: report=${reportPath}`);
  console.log(`lint: registry=${registryPath}`);
  for (const w of verdict.warnings) console.log(`WARN [${w.rule}] ${w.id}: ${w.detail}${w.note ? ` (note: ${w.note})` : ""}`);
  for (const f of verdict.failures) {
    console.log(`FAIL [${f.rule}] ${f.id}: ${f.detail}${f.note ? ` (note: ${f.note})` : ""}`);
  }
  console.log(`verdict: ${verdict.pass ? "PASS" : "FAIL"} — ${verdict.failures.length} failure(s), ${verdict.warnings.length} warning(s)`);
  if (!verdict.pass) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("balance-v3-lint.ts")) main(process.argv.slice(2));