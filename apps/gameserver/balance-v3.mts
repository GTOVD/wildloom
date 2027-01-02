// WP2 Step 4 — balance v3 entry point (docs/WP2-PLAN.md §5 + §6).
//
// Default mode: run the sim pass (balance-v3-sim.ts options pass through),
// write the report, lint it (balance-v3-lint.ts), exit non-zero on any lint
// failure.
//
// Paired mode: `--before <registry.json> --after <registry.json>` runs the
// sim twice with the SAME seeds — one registry each, selected by file path via
// WILDLOOM_BALANCE_REGISTRY (packages/data/src/balanceValues.ts) in child
// processes — then emits a paired diff table: per-build win-rate delta,
// registry-drift status change, new/cleared linter failures. The combined
// report records which registry path produced which side.

import { spawnSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { lint, lintRegistryDrift, type LintFinding, type LintReportView, type RegistryView } from "./balance-v3-lint.ts";

const here = dirname(fileURLToPath(import.meta.url));
const jsonDir = join(here, "..", "..", "packages", "data", "json");

interface SimOptions {
  seed?: number;
  quick?: boolean;
  builds?: number;
  games?: number;
  out?: string;
}

function simArgs(opts: SimOptions, out: string): string[] {
  // node --import tsx: avoids the pnpm .cmd shim (spawnSync ENOENT on Windows)
  const a = ["--import", "tsx", "balance-v3-sim.ts", "--out", out];
  if (opts.quick) a.push("--quick");
  if (opts.seed !== undefined) a.push("--seed", String(opts.seed));
  if (opts.builds !== undefined) a.push("--builds", String(opts.builds));
  if (opts.games !== undefined) a.push("--games", String(opts.games));
  return a;
}

function runSide(registryPath: string | undefined, opts: SimOptions, out: string): void {
  const r = spawnSync(process.execPath, simArgs(opts, out), {
    cwd: here,
    env: { ...process.env, ...(registryPath ? { WILDLOOM_BALANCE_REGISTRY: registryPath } : {}) },
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error(`sim side failed (registry=${registryPath ?? "live"})`);
    process.exitCode = 1;
    throw new Error("sim side failed");
  }
}

const loadJson = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const failKey = (f: LintFinding) => `${f.rule}:${f.id}`;

function main(argv: string[]): void {
  const arg = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const has = (name: string) => argv.includes(`--${name}`);
  const opts: SimOptions = {
    ...(arg("seed") ? { seed: Number(arg("seed")) } : {}),
    ...(has("quick") ? { quick: true } : {}),
    ...(arg("builds") ? { builds: Number(arg("builds")) } : {}),
    ...(arg("games") ? { games: Number(arg("games")) } : {}),
  };

  const beforePath = arg("before");
  const afterPath = arg("after");

  if (beforePath && afterPath) {
    // --- paired mode (§5) ---------------------------------------------------
    const beforeOut = join(here, "balance-v3-before.json");
    const afterOut = join(here, "balance-v3-after.json");
    runSide(beforePath, opts, beforeOut);
    runSide(afterPath, opts, afterOut);

    const beforeReport = loadJson(beforeOut) as LintReportView;
    const afterReport = loadJson(afterOut) as LintReportView;
    const beforeRegistry = loadJson(beforePath) as RegistryView;
    const afterRegistry = loadJson(afterPath) as RegistryView;
    const statusConditions = loadJson(join(jsonDir, "status_conditions.json"));

    const beforeLint = lint({ report: beforeReport, registry: beforeRegistry, statusConditions });
    const afterLint = lint({ report: afterReport, registry: afterRegistry, statusConditions });

    // per-build win-rate deltas, paired by index (sampler order is seed-deterministic)
    const beforeById = new Map(beforeReport.builds.map((b) => [b.id, b]));
    const rows: string[] = [];
    for (const b of afterReport.builds) {
      const prev = beforeById.get(b.id);
      const delta = prev ? b.win_rate - prev.win_rate : Number.NaN;
      rows.push(
        `${b.id.padEnd(10)} ${((prev?.win_rate ?? Number.NaN) * 100).toFixed(1).padStart(5)}% -> ${(b.win_rate * 100).toFixed(1).padStart(5)}%  delta ${(delta * 100).toFixed(1).padStart(6)}pp`,
      );
    }

    const beforeDrift = new Set(lintRegistryDrift(beforeRegistry, statusConditions).failures.map(failKey));
    const afterDrift = new Set(lintRegistryDrift(afterRegistry, statusConditions).failures.map(failKey));
    const beforeFails = new Set(beforeLint.failures.map(failKey));
    const afterFails = new Set(afterLint.failures.map(failKey));

    console.log("\n=== balance v3 before/after (paired, same seeds) ===");
    console.log(`before registry: ${beforePath}`);
    console.log(`after  registry: ${afterPath}`);
    console.log("\n-- per-build win rate --");
    for (const row of rows) console.log(row);
    console.log("\n-- registry drift --");
    console.log(`new drift:    ${[...afterDrift].filter((k) => !beforeDrift.has(k)).join(", ") || "(none)"}`);
    console.log(`cleared drift:${[...beforeDrift].filter((k) => !afterDrift.has(k)).join(", ") || "(none)"}`);
    console.log("\n-- linter failures --");
    console.log(`new failures:    ${[...afterFails].filter((k) => !beforeFails.has(k)).join(", ") || "(none)"}`);
    console.log(`cleared failures:${[...beforeFails].filter((k) => !afterFails.has(k)).join(", ") || "(none)"}`);

    const diffPath = join(here, "balance-v3-diff.json");
    writeFileSync(
      diffPath,
      JSON.stringify(
        {
          seed: opts.seed ?? 1,
          before: { registry_path: beforePath, report: beforeReport, lint: beforeLint },
          after: { registry_path: afterPath, report: afterReport, lint: afterLint },
          drift: { new: [...afterDrift].filter((k) => !beforeDrift.has(k)), cleared: [...beforeDrift].filter((k) => !afterDrift.has(k)) },
          failures: { new: [...afterFails].filter((k) => !beforeFails.has(k)), cleared: [...beforeFails].filter((k) => !afterFails.has(k)) },
          generated_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    console.log(`\ndiff report → ${diffPath}`);
    process.exitCode = afterLint.pass ? 0 : 1;
    return;
  }

  // --- default mode: sim + lint --------------------------------------------
  const out = arg("out") ?? join(here, "balance-v3.json");
  runSide(undefined, opts, out);
  const report = loadJson(out) as LintReportView;
  const registry = loadJson(join(jsonDir, "balance_values.json")) as RegistryView;
  const statusConditions = loadJson(join(jsonDir, "status_conditions.json"));
  const verdict = lint({ report, registry, statusConditions });
  for (const w of verdict.warnings) console.log(`WARN [${w.rule}] ${w.id}: ${w.detail}`);
  for (const f of verdict.failures) console.log(`FAIL [${f.rule}] ${f.id}: ${f.detail}`);
  console.log(`lint verdict: ${verdict.pass ? "PASS" : "FAIL"} — ${verdict.failures.length} failure(s)`);
  process.exitCode = verdict.pass ? 0 : 1;
}

if (process.argv[1]?.endsWith("balance-v3.mts")) main(process.argv.slice(2));