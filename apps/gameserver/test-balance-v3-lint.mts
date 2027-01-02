// WP2 Step 3 — linter tests (docs/WP2-PLAN.md §4). Pure fixtures, no engine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  LINT_KNOBS,
  deriveStatusBase,
  lintRegistryDrift,
  lint,
  type LintReportView,
  type RegistryView,
} from "./balance-v3-lint.ts";

const jsonDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "packages", "data", "json");
const loadJson = (name: string) => JSON.parse(readFileSync(join(jsonDir, name), "utf8"));

const liveRegistry = () => loadJson("balance_values.json") as RegistryView;
const statusConditions = () => loadJson("status_conditions.json") as Record<string, any>;

const cleanReport = (): LintReportView => ({
  builds: [{ id: "s1-b0", win_rate: 0.5 }],
  element_pair_spread: { "TH>CY": 0.5 },
});

test("deriveStatusBase reproduces registry bases from source (live registry, zero drift)", () => {
  const registry = liveRegistry();
  const sources = statusConditions();
  let checked = 0;
  for (const [id, st] of Object.entries(sources)) {
    if (id.startsWith("_")) continue;
    const entry = registry.statuses?.[id];
    if (!entry || typeof entry.base !== "number") continue;
    const { base } = deriveStatusBase(st, registry.reference);
    assert.equal(base, entry.base, `status ${id}: derived ${base} != stored ${entry.base}`);
    checked++;
  }
  assert.ok(checked >= 5, `expected several statuses checked, got ${checked}`);
  // spot-check the documented example: seared = dot 0.03×4×250 = 30
  assert.equal(deriveStatusBase(sources.seared!, registry.reference).base, 30);
});

test("live registry passes the drift rule clean", () => {
  const { failures } = lintRegistryDrift(liveRegistry(), statusConditions());
  assert.deepEqual(failures, []);
});

test("acceptance: overpriced seared.base ×3 flags exactly that id", () => {
  const registry = liveRegistry();
  registry.statuses!.seared = {
    ...registry.statuses!.seared,
    base: registry.statuses!.seared!.base * 3,
    value: registry.statuses!.seared!.value * 3,
  };
  const { failures, warnings } = lintRegistryDrift(registry, statusConditions());
  assert.equal(failures.length, 1, `expected exactly 1 failure, got ${JSON.stringify(failures)}`);
  assert.equal(failures[0]!.id, "seared");
  assert.equal(failures[0]!.rule, "registry_drift");
  assert.equal(failures[0]!.stored, 90);
  assert.equal(failures[0]!.derived, 30);
  assert.equal(warnings.length, 0);
});

test("override:true drift warns instead of failing", () => {
  const registry = liveRegistry();
  registry.statuses!.seared = {
    ...registry.statuses!.seared,
    base: 90,
    value: 90,
    override: true,
    note: "hand-tuned for the fixture",
  };
  const { failures, warnings } = lintRegistryDrift(registry, statusConditions());
  assert.deepEqual(failures, []);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]!.id, "seared");
  assert.match(warnings[0]!.detail, /override/);
});

test("win-rate bar flags any build above 55%", () => {
  const report = cleanReport();
  report.builds.push({ id: "s1-b1", win_rate: 0.56 });
  const verdict = lint({ report }, { element_band: false, registry_drift: false });
  assert.equal(verdict.pass, false);
  assert.equal(verdict.failures.length, 1);
  assert.equal(verdict.failures[0]!.id, "s1-b1");
  assert.equal(verdict.failures[0]!.rule, "win_rate_bar");
});

test("element band flags neutral-pair shares outside 45–55%", () => {
  const report = cleanReport();
  report.element_pair_spread = { "TH>CY": 0.5, "AQ>GA": 0.61, "PL>SO": 0.39 };
  const verdict = lint({ report }, { win_rate_bar: false, registry_drift: false });
  assert.equal(verdict.pass, false);
  const ids = verdict.failures.map((f) => f.id).sort();
  assert.deepEqual(ids, ["AQ>GA", "PL>SO"]);
});

test("rules toggle independently; all-green inputs pass", () => {
  const verdict = lint(
    { report: cleanReport(), registry: liveRegistry(), statusConditions: statusConditions() },
    {},
  );
  assert.equal(verdict.pass, true);
  assert.deepEqual(verdict.failures, []);
  assert.deepEqual(verdict.rules_enabled, {
    win_rate_bar: true,
    element_band: true,
    registry_drift: true,
  });

  const disabled = lint(
    { report: cleanReport(), registry: liveRegistry(), statusConditions: statusConditions() },
    { registry_drift: false },
  );
  assert.equal(disabled.rules_enabled.registry_drift, false);
  assert.equal(disabled.pass, true);
});

test("drift tolerance boundary: exactly 10% does not fail, 11% does", () => {
  const registry = liveRegistry();
  const derived = 30; // seared base
  registry.statuses!.seared = { ...registry.statuses!.seared, base: derived * (1 + LINT_KNOBS.drift_tol) };
  assert.deepEqual(lintRegistryDrift(registry, statusConditions()).failures, []);
  registry.statuses!.seared = { ...registry.statuses!.seared, base: derived * (1 + LINT_KNOBS.drift_tol + 0.01) };
  const { failures } = lintRegistryDrift(registry, statusConditions());
  assert.equal(failures.length, 1);
  assert.equal(failures[0]!.id, "seared");
});