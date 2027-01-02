# WP2 — Balance Engine v2: linter + Monte Carlo harness — detailed plan

January 1, 2027 · Detail for [WP2 in the master plan](V3-IMPLEMENTATION-PLAN.md).
Status: **approved 2027-01-01** — Thomas: "Approve — run it". §9 open
questions resolve to the plan's proposed defaults (logged as D18 at start;
D17 is the last taken). Execution steps: §10. Nothing built yet.

## Goal

The "giant star of balance": price every legal build, simulate builds against
each other with the current engine, and flag imbalances with numbers to tweak.
After WP2, tuning a value is a one-command loop:

> edit one number in `balance_values.json` → `pnpm --filter @wildloom/gameserver balance:v3` → read the report.

Concretely WP2 delivers:

- **Pricer pass** — seeded sampling of legal builds across the V3 point-buy
  axes (stress × curve × split × ω × pierce × statuses × specials × drawbacks),
  each priced through `priceAbilityBuild` (fully registry-driven since WP1).
  Over-cap and degenerate builds are flagged, not silently dropped.
- **Sim pass** — Monte Carlo, N seeded matchups between sampled builds using
  the existing battle pipeline (`createBattle` / `resolveTurn` / `resolveV2Turn`
  with `resolveHit` + `integrateTurn`), reporting per-build win rate, median
  turns, and pick dominance. Seeds logged; same seeds → same report.
- **Linter** — fails on: any build >55% win rate vs the field; any
  element/pair outside the 45–55% band (B08 bar); any registry status/passive
  value that drifted >10% from its derived equivalent.
- **Paired before/after mode** — same seeds, two registry versions, diffed
  report. This is the tool that makes WP1's registry claim real.

**Engine honesty (the load-bearing constraint).** The live battle engine models
the **v1 status families** (poison/daze/sap/seal/mend, `arcadeBattle.ts` §4.6),
not the 12 V3 statuses in `status_conditions.json`; the V3 DoT resolver lands in
WP8, and special-rider *effects* land in WP3. So the sim pass simulates what
the engine can express — stress delivery, curve shapes, split, pierce — via a
thin adapter, while statuses/specials/drawbacks are **priced-only** in the
pricer pass. This mirrors WP1 §9 ("WP1 only guarantees the numbers exist") and
the master plan's own parenthetical ("and, once WP8 lands, the DoT resolver").
The drift check is accordingly analytical now (registry value vs re-derivation
from current source data — the same formulas `tools/derive-balance-values.mts`
runs) and becomes sim-measured in WP8. Nothing here fakes a DoT sim the engine
cannot run.

## 1. Files

| File | Action |
|---|---|
| `apps/gameserver/balance-v3.mts` | **new** — entry point: orchestrates pricer → sim → linter; CLI flags (`--quick`, `--seeds`, `--registry <path>`, `--before <path> --after <path>`); writes the JSON report + console tables |
| `apps/gameserver/balance-v3-pricer.ts` | **new** — seeded build sampler + budget pricing via `priceAbilityBuild`; over-cap/degenerate flags |
| `apps/gameserver/balance-v3-sim.ts` | **new** — build→battle adapter + Monte Carlo matchups; per-build win rate / median turns / pick dominance |
| `apps/gameserver/balance-v3-lint.ts` | **new** — linter rules (win-rate bar, element band, registry drift) + pass/fail verdict |
| `apps/gameserver/test-balance-v3.mts` | **new** — `node --test` suite: sampler determinism, over-cap flagging, linter catches a deliberately overpriced status |
| `apps/gameserver/balance-v3.json` | **new** — committed baseline report (same pattern as `balance-matchups.json` / `balance-uncertainty.json`) |
| `apps/gameserver/package.json` | add `"balance:v3": "tsx balance-v3.mts"` script |
| `docs/UNIFIED-DESIGN-V3.md`, `docs/EXPEDITION-QUEUE.md` | status + handoff updates (step 4) |

No live-game behavior changes in WP2 (§8). The harness is diagnostics-only; it
reads the registry and the engine but ships nothing to production paths.

Known caveats carried forward (not WP2 bugs to fix):
- **D8** — v2 `applyHit` ignores custom `guardScale` on guarded contact. If the
  sim uses guard policies, guarded outcomes are v2-underestimated; logged, not
  re-fixed here (WP3 micro-fix per D8).
- **D15** — pre-existing intermittent loadout-preview flake; unrelated
  (harness tests must not depend on unseeded battle randomness — the adapter
  seeds everything).

## 2. Pricer pass

**Build universe.** Full enumeration of frame × split × curve × status ×
special × drawback is combinatorially huge (status tier/choice alone multiplies
across 12 registry statuses; specials across the rider registry). Simplest
defensible option: **seeded random sampling** of the legal space, not
exhaustive enumeration — sample N builds (default 40, `--quick` 16) from the
point-buy axes with a logged RNG seed, so runs are reproducible and the sample
grows with `--builds` when Thomas wants denser coverage.

Sampler axes (all values read from the registry or type domains — no hardcoded
balance numbers):

- `stress_per_turn`: grid over the registry `stress.points_per_unit` scale
  (e.g. 10–60 in steps);
- `curve`: each shape in registry `curve_mult`;
- `kinetic_share`: 0.1–0.9;
- `omega`: simplex corners + interior samples {concussive, piercing, slashing};
- `pierce`: 0–1 sampled;
- `statuses`: 0–2 entries (`status_max`), tier 1–3 (`status_tier_mult`), ids
  from the registry `statuses` section;
- `specials`: 0–2 riders (`special_max`), levels 1–2, ids from `specials`;
- `drawbacks`: each drawback independently on/off with its registry refund.

**Pricing.** Every sampled build goes through `priceAbilityBuild` (live
registry reads per D13). Output per build: `{id, seed, input, breakdown}` with
`ok` / over-cap / degenerate flags:

- over-cap: `!breakdown.ok` (errors from the pricer itself);
- degenerate: all points in one axis — stress ≥ 80% of gross cost, or split at
  a 100/0 extreme, or a single status/passive consuming ≥ 60% of gross
  (thresholds live in the harness module, `--lint-bar` editable, not the
  registry — they are report knobs, not game numbers).

## 3. Sim pass

**Adapter (build → battle parameters).** `PointBuyInput` → an
`arcadeBattle`-expressible unit:

- `stress_per_turn` → strike damage scaled so the unit's expected
  stress/turn matches the build's delivered value against a reference
  defender (the registry `reference` block's 40 stress/turn anchor);
- `kinetic_share` / `omega` → the physical/special mix of that damage (the
  engine's type/armor split);
- `curve` (decay/ramp/oscillate/threshold) → damage delivery over the
  accumulator pipeline (`integrateTurn` already models per-turn delivery);
- `pierce` → armor-bypass scalar on `resolveHit`;
- statuses/specials/drawbacks → **no sim effect this WP** (priced-only, §Goal);
  the report marks them "priced, not simulated" per build.

The adapter is one pure function with its own unit test (same stress in →
same expected damage distribution out under a fixed seed), so WP3 (rider
effects) and WP8 (DoT resolver) extend it instead of rewriting the harness.

**Matchups.** Round-robin among sampled builds (each build fights every other
build once per seat), `S` seeded games per pair (default 32, `--quick` 8),
using the existing `createBattle` + `resolveTurn`/`resolveV2Turn` loop with
the `play`-style policy policy from `balance.mts` (strike / ai / mixed).
Determinism: every battle seeded from `(run_seed, build_i, build_j, game_k)`;
`node --test` parallelism irrelevant — the harness is one process, seeded
end-to-end (avoids the D15 class of flake by construction).

**Report.** Per build: win rate (win + 0.5·draw, both seats), median turns,
pick dominance (how often its element/type profile appears in winning builds);
per-pair matrix; element-pair spread (the B08 45–55% check input). Written to
`balance-v3.json` (seeds, N, registry `_version`, timestamps, the tables) and
printed as console tables next to the existing balance scripts.

## 4. Linter

Rules (each independently toggleable in the module; verdict = AND of enabled
rules; the run exits non-zero on any failure):

1. **Win-rate bar** — any build > 55% win rate vs the field fails.
2. **Element band (B08)** — any element/pair win share outside 45–55% fails
   (input from the sim pass's pair matrix; neutral pairs only, same convention
   as `balance.mts`).
3. **Registry drift > 10%** — analytical, per §Goal: recompute each status
   base and passive value with the `tools/derive-balance-values.mts` formulas
   over the *current* `status_conditions.json` / passive manifest, and compare
   to the registry's stored `base`/`value`. > 10% relative drift → fail,
   listing id, stored, derived, and the provenance `note` (WP1 kept
   derived-vs-hand-tuned distinguishable exactly for this check). Overrides
   marked `"override": true` are **warned, not failed** — hand-tuning is
   allowed, silent drift is not.

The linter takes the report + registry as pure inputs (no engine, no RNG), so
rule 3 is unit-testable without simulating: **the acceptance test deliberately
overprices one status** (fixture registry copy, e.g. `seared.base` ×3) and
asserts the linter flags exactly that id.

## 5. Before/after mode

`--before <registry.json> --after <registry.json>`: run pricer+sim+lint twice
with the **same seeds**, one registry each, then emit a paired diff table
(per-build win-rate delta, drift status change, new/cleared linter failures).
Registry selection is a file path (simplest: no registry-version plumbing);
the default single run reads the live registry. Report JSON records which
registry path produced which side.

## 6. Script wiring

`apps/gameserver/package.json` → `"balance:v3": "tsx balance-v3.mts"` beside
the existing `"balance"`. Runs from `apps/gameserver` (root-relative data
paths resolved the way `balance.mts` already does — follow its import style,
not the root `balance:derive:v3` pattern; note the resolution in the commit if
it differs). `--quick` keeps the default-run wall time in the minutes range;
the report logs actual runtime.

## 7. Acceptance criteria

- [x] Pricer pass enumerates (samples) legal builds and prices every one via
      the registry-backed `priceAbilityBuild`; over-cap and degenerate builds
      are flagged, never dropped silently. Evidence: `d22e072` —
      `test-balance-v3.mts` 7/7 (determinism, registry conformance over 64
      samples, over-cap + status-dominant classification, summary partition).
- [x] Sim pass runs end-to-end on the current engine with logged seeds;
      re-running with the same seeds produces an identical report. Evidence:
      `70a09f1` — `--quick` e2e 1920 games 0 stalls; same-seed-twice
      DIFF-CLEAN (`generated_at` excluded); `test-balance-v3-sim.mts` 8/8.
- [x] Linter catches a deliberately overpriced status in a test (§4 rule 3),
      and the win-rate/element-band rules fire on a synthetic report fixture.
      Evidence: `aed5fbe` — `test-balance-v3-lint.mts` 8/8: `seared.base` ×3
      fixture flags exactly `seared` (stored 90 / derived 30); synthetic
      report fires win-rate + band rules; override drift warns not fails;
      10%/11% tolerance boundary.
- [x] `pnpm --filter @wildloom/gameserver balance:v3` produces a baseline
      report (`balance-v3.json` committed) on the current engine + registry.
      Evidence: `55979f3`/`b2d5bd1` — committed snapshot
      `docs/balance-v3-baseline-2027-01-02.json` (49,920 games, seed 1,
      0 stalls); `balance-v3.json` itself stays gitignored (regenerated).
- [x] Before/after mode diffs two registry versions on identical seeds.
      Evidence: `55979f3` — e2e: live vs `seared.base` ×3 fixture at `--quick`
      seed 1 → `new drift: registry_drift:seared`, `new failures:
      registry_drift:seared`, cleared sets empty; `balance-v3-diff.json`
      records both registry paths.
- [x] Full gate green: `pnpm -r test` except exactly the 2 D4-allowlisted
      prisma DB-blocked tests; `pnpm -r typecheck`; `pnpm -r lint` (D16 fixed
      the lint leg — it is back in the gate). No live behavior change.
      Evidence: 2027-01-02 foreground per-package runs — gameserver 458/460
      (fails = exactly `prisma store snapshot restore` + `prisma store
      settles`, D4), combat 115+1 todo, data 10, species 7, worldgen 46, web
      16/0, matchmaking 33, rating 26, protocol has no test script;
      `pnpm -r typecheck` 0 errors, `pnpm -r lint` 0 problems. Intermittent
      test-loadout flake observed + D-logged + issue #14 (unrelated to WP2,
      D20). Live behavior unchanged (harness-only; registry override is
      opt-in env, default path untouched).
- [x] Docs: UNIFIED-DESIGN-V3 status + queue handoff line; Discord summary
      (factory posts per standing rule); human items (shared context, WP0
      item-5 live flip) listed, not done. Evidence: UNIFIED-DESIGN-V3 §2
      harness row + EXPEDITION-QUEUE WP2 handoff row (`b2d5bd1`); Discord
      milestone pings posted per step; human items re-listed in the WP2 close
      digest (shared-context doc sync, WP0 item-5 LIVE_PASSIVES flip remain
      Thomas's calls — not done by the run).

## 8. Out of scope (later WPs)

- Special-rider *effects* in combat (WP3 prices them; combat applies later —
  WP2 sim treats them priced-only).
- V3 status/DoT simulation (WP8's DoT resolver; WP2 drift check is analytical
  until then).
- Exhaustive build enumeration (sampling only; density is a flag).
- Star chart recalibration (WP7), passives live (WP9), D8's guardScale fix
  (WP3 per D8).
- Any live-game behavior change; the harness is diagnostics-only.

## 9. Open questions for Thomas (defaults proposed; logged as D18 at start)

1. **Sim adapter scope** — sim stress/curve/split/pierce only; statuses,
   specials, drawbacks priced-only until WP3/WP8 (§Goal). Proposed default:
   yes — the engine cannot express V3 statuses today and faking them would
   produce dishonest numbers.
2. **Drift check analytical** — registry vs re-derivation (§4 rule 3),
   sim-measured drift deferred to WP8. Proposed default: yes.
3. **Sampled builds, not exhaustive** — default 40 builds × 32 games/pair,
   `--builds`/`--seeds` flags. Proposed default: yes (runtime-bounded).
4. **Linter bars** — 55% win rate + 45–55% element band exactly as the master
   plan states, as harness-module constants (not registry). Proposed default:
   keep master-plan numbers.
5. **Before/after = two file paths** (§5), no registry versioning plumbing.
   Proposed default: yes.

## 10. Execution steps (ordered — one at a time, acceptance-gated)

One commit per step immediately after its gate passes; red gate halts the run
(log D# with output, no commit, no tick). Gates use bare `pnpm` and assert on
content (the runner's summary line must be present), per FACTORY-SETUP §3.
Gameserver test gate: `pnpm --filter @wildloom/gameserver test` with the
`ℹ pass`/`ℹ fail` counts asserted, allowing only the 2 D4-prisma failures in
full-suite runs (scoped `tsx --test test-balance-v3.mts` runs allow none).
Note: the gameserver `test` script is an **explicit file list**, not a glob —
step 1 must add `test-balance-v3.mts` to it in `apps/gameserver/package.json`.

- [x] **Step 1 — Pricer pass.** DONE 2027-01-02, wildloom `d22e072`: typecheck
  clean, 7/7 tests green (`tsx --test test-balance-v3.mts`), grep-clean for
  hardcoded balance numbers (knobs-only literals per §2). ~~§2 below~~: seeded build
  sampler over the registry axes, `priceAbilityBuild` pricing, over-cap +
  degenerate flags. First tests in `test-balance-v3.mts`: sampler determinism
  (same seed → same builds), over-cap flagging, no hardcoded balance numbers
  in the module (grep-clean). Accept: `pnpm --filter @wildloom/gameserver
  typecheck` clean; `tsx --test test-balance-v3.mts` green with the summary
  line present.
- [x] **Step 2 — Sim pass.** DONE 2027-01-02, wildloom `70a09f1`: adapter +
  seeded Monte Carlo + report writer; `--quick` e2e produced
  `balance-v3.json` (1920 games, 0 stalls), same-seed-twice DIFF-CLEAN
  (`generated_at` excluded); 8/8 tests green; typecheck clean; D19 logged
  (omega + curve delivery priced-only this WP).
- [x] **Step 3 — Linter.** DONE 2027-01-02, wildloom `aed5fbe`: all three
  rules, pure inputs, non-zero exit on failure; 8/8 tests green incl. the
  `seared.base` ×3 acceptance fixture (flags exactly `seared`) and override
  warn-not-fail. Baseline run (49,920 games, seed 1): linter exits 1 with
  18 win-rate + 22 element-band fails and **0 registry-drift fails** — the
  baseline is not balanced by construction; per this step's acceptance clause
  the report carries the real numbers for Thomas.
- [x] **Step 4 — Before/after + scripts + docs.** DONE 2027-01-02, wildloom
  `55979f3` + docs commit: `balance-v3.mts` entry (§6 `balance:v3` script;
  default mode sim→lint, non-zero exit on failure), `--before/--after` paired
  mode (§5, registry by file path via `WILDLOOM_BALANCE_REGISTRY` child-process
  override, same seeds, paired diff + `balance-v3-diff.json`); e2e-verified
  (seared ×3 fixture → exactly `registry_drift:seared` new); baseline snapshot
  committed `docs/balance-v3-baseline-2027-01-02.json`; UNIFIED-DESIGN-V3 §2
  row + EXPEDITION-QUEUE handoff line added.
  Accept: `pnpm --filter @wildloom/gameserver balance:v3` runs; before/after
  on two registry copies (one mutated) diffs on identical seeds. (The full
  gate runs once at step 5 / milestone close, after any code-review fixes —
  running it twice would gate the same tree twice.)
- [x] **Step 5 — Acceptance sweep + milestone close.** DONE 2027-01-02. Full
  gate green (foreground per-package; gameserver 458/460 = exactly the 2 D4
  prisma fails; typecheck + lint clean); inline self-review per §7 → D20
  (paired-mode index caveat + loadout flake, issue #14); §7 ticked with
  evidence; WP2 milestone CLOSED. Next milestone: WP3 (point-buy engine v2
  full knobs + rider effects) — Thomas approved the queue continuation
  2027-01-02 ("WP2 close → WP3–5 → opinion-map → issues").
  Original spec: Full gate green
  (§7 item 6: `pnpm -r test` except the 2 D4-allowlisted prisma tests,
  `pnpm -r typecheck`, `pnpm -r lint`); `/code-review` pass on the WP2 diff
  (fix or D-log findings, re-gate after fixes); tick §7 with evidence; append
  WP2 summary + test counts; Discord summary; hand back — WP3 (point-buy
  engine v2 full knobs + rider effects) is the next milestone, Thomas's call.

Execution mode: steps run sequentially (sim depends on the pricer's build
shapes; linter depends on the report; docs depend on the script). Each step is
one agent with its acceptance gate verified before the next starts. No
live-game behavior changes anywhere in WP2 (§8).