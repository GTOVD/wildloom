# DECISIONS — autonomous goal run (2026-12-31)

Goal: "Every item in PLAN.md is checked off and the test command passes, with
its output shown. Work through items in order without asking questions. If
something is ambiguous, pick the simplest option and log it here. If blocked,
note why and move on. Commit after each item. Stop after 100 turns."

## D1 — "PLAN.md" ambiguity → WP0 plan (resolved by user)

No file named `PLAN.md` exists in the repo or its git history. Candidates:
`docs/PASSIVE-REWORK-PLAN.md` (WP0), `docs/WP1-PLAN.md`,
`docs/V3-IMPLEMENTATION-PLAN.md` (master). Chose **PASSIVE-REWORK-PLAN.md**
initially (only plan marked "approved", with an ordered build list + unchecked
acceptance checklist); asked the user, who confirmed: **"Do you see the wp0
plans I have laid out"** → the WP0 plan is the target. `PLAN.md` := the WP0
work plan (build order WP0-A..G + acceptance checklist) in
`docs/PASSIVE-REWORK-PLAN.md`, with `docs/V3-IMPLEMENTATION-PLAN.md` as
context. WP1+ are out of scope for this run (WP1-PLAN still says "awaiting
Thomas's approval").

## D2 — pnpm not on bash PATH → run via `npx -y pnpm@9.15.9`

Git Bash on this machine has node (v26, `C:/Program Files/nodejs`) but no
global pnpm/corepack. The repo pins `packageManager: pnpm@9.0.0`. Simplest
option: every pnpm invocation goes through
`export PATH="/c/Program Files/nodejs:$PATH"; npx -y pnpm@9.15.9 …` (9.15.9
is pnpm 9 line, cached by npx). The root `test` command remains
`pnpm -r test`.

**Correction (2027-01-01, factory setup audit):** stale. Bare `pnpm` now
resolves on PATH at exactly 9.15.9 (corepack not intercepting despite
`packageManager: pnpm@9.0.0`). Convention going forward: bare `pnpm` forms
(`pnpm --filter @wildloom/<pkg> test`, `pnpm -r test`) — no `npx -y`
indirection (network-failure risk, matches no permission allow entry).
Original text kept above for history.

## D3 — Pre-existing uncommitted work → single baseline commit before new items

The working tree carried the whole V3 Milestone-1 + WP0-A..E effort uncommitted
(40+ files, interleaved exports). Splitting it retroactively into per-item
commits would create non-buildable intermediate states. Simplest option: one
baseline commit capturing the landed-but-uncommitted work (message enumerates
the items), then one commit per newly completed item from there on.

## D5 — WP0-F scope: XP + marks applied host-side; world effects deferred

PASSIVE-REWORK-PLAN says "the interpreter already handles" the utility/world
entries — it does not: `packages/combat/src/passives.ts` interprets combat
kinds only; `xp_mult`, `marks_add`, `marks_mult` and `world` are declared in
the validator but never interpreted (verified by grep). So trainer-passive
application points are new host code, not interpreter wiring.

Scope chosen (simplest option that delivers "like boost exp"):
- `owner: "creature" | "trainer"` field on passives.json + validator;
  trainer-owned: ut_scholar, ut_scav, ut_mentor, ut_trail, ut_forage,
  ut_garden, ut_luck, ut_nav, lg_enlightened.
- Creature passive picks now reject trainer-owned ids (and vice versa).
- Save gains `trainerPassives?: string[]`; new `trainerPassives` intent;
  host validation (trainer-owned only, no dupes, flat 5 cap — trainer slot
  cap is a flat 5, no slot_add for trainers, since lg_boundless is a
  creature legend).
- Applied at wild-win settlement: XP × (1 + scholar/enlightened %), mentor
  +10% on recruits, scavenger +2 flat marks, enlightened +25% marks
  (rounded). Journal exposes `trainerPassives` for display.
- **Deferred:** the five `world` passives' overworld application points
  (move speed, gather yield, garden growth, rare encounters, map reveal).
  Each is a separate system (client-authoritative walking, integer gather
  counts, spawn rarity, discovery tiles) with its own test surface; none is
  a blocker and the plan's "trainer-level effects first" allows staging.
  They ship as equippable data with no live effect yet — noted here and in
  the queue handoff so the gap is visible, not silent.
- No trainer-spec UI screen this pass (WP0-C built the creature editor);
  the intent + journal field are the contract. Trainer UI = follow-up.

## D4 — "Test command passes" baseline expectation — RESOLVED 2026-12-31

Verified with `pnpm -r test` (post-baseline commit 542410e): rating,
matchmaking, combat, worldgen, species, web all green. Gameserver:
**400 pass / 24 fail (424)** — count-identical to the recorded stashed
baseline, so the failures are pre-existing, not WP0 regressions. Full log:
`%TEMP%/wp0-test-baseline.log`.

Breakdown of the 24:
- **2 blocked (environment):** prisma store tests — `Can't reach database
  server at localhost:5432`. Docker Desktop not running; NOT started because
  free RAM is ~4.4 GB with the 13.6 GB Strata model server resident — a Docker
  VM would risk OOM. Blocked on: user starts Docker + `pnpm docker:up`, or
  tests get a DB-free path.
- **22 code-level, pre-existing:** HP-mismatch replay cluster (4), evidence
  ledger ("sonic.echo lacks an evidence entry" + live-ledger coverage), ecology
  ("orion daytime 0 Bloom"), catalog completeness, arena/collection
  deep-equals (5), fairness/ledger (4), season telemetry regex (~5).

Triage order (simplest first): evidence ledger (data fix) → ecology/catalog
→ arena/collection → HP-mismatch replay (deepest, battle-sim semantics).

## D6 — WP0-F was docs-only; replay-cluster root cause — 2026-12-31

Decision-agent audit (spawned per goal instruction) found two things:

1. **WP0-F never existed in code.** Grep confirms zero `owner` fields, zero
   `trainerPassives`, no `xp_mult`/`marks_add`/`marks_mult` interpretation, and
   plain XP/marks settlement at `apps/gameserver/src/expedition.ts:975-1000`.
   D5 and the baseline commit message describe F as landed; it is not. The five
   world-passive overworld effects and the trainer-spec UI stay deferred per D5
   (verdict: legitimate deferrals), but the F **core** (owner field + validator,
   `trainerPassives` save/intent/host validation, settlement application, tests)
   must be built. A builder agent is running against the D5 spec verbatim.

2. **Replay-cluster root cause (fork diagnosis, confirmed).** Failing tests
   record battles with v1 `resolveTurn` (test-integrity.mts:38/44,
   test-loadout.mts:371/374/577/580, test-commit-reveal.mts ~396) but
   resimulate with v2 `resolveV2Turn`; pre-V3 these accidentally matched
   (V2 was HP-neutral), V3's `applyHit` writes HP via `resolveHit` → 1-7 HP
   divergences. Production is internally consistent; this is NOT passive-related
   (hypothesis tested and reverted). Fix: switch record paths to
   `resolveV2Turn` with matching identities/biome/autoReplace params, gated on
   the fork's overwrite-vs-add check of `applyHit` (if it double-counts, that
   is a live bug — stop and report).

WP0-G open question (level-cap semantics — what a room's level cap governs) is
delegated to the WP0-G builder agent: pick the simplest defensible option,
enforce host-side, and log the outcome here as D7.
## D7 — WP0-G level-cap semantics: clamp battle/spawn levels, never progress — 2027-01-01

Decision (delegated to the WP0-G builder agent per the open question above):
the room's **level cap clamps the creature levels used in that room's
battles and spawns**; it never blocks XP gain or level progression.

Semantics implemented:
- `roomSettings.levelCap` (1–100, default 100) clamps, host-side:
  - the trainer level used for wild surveys/spawns (`refreshWilds` and the
    cell-change survey both survey at `min(save.level, cap)`),
  - the player side of a wild battle (`begin()` materializes the team at
    `min(save.level, cap)`),
  - wild/foe levels materialized into battle (`min(foe.level, cap)`).
- Journal/inspect displays keep the true level — the cap is a battle rule,
  not a save mutation. Level-ups still work; a capped room simply fights
  at the ceiling.

Rationale:
- Simplest defensible option: one clamp at the two points levels enter
  combat (survey + battle materialization), no save migration, no settlement
  changes (settlement area is WP0-F-owned and untouched).
- Blocking progression or clamping save level would fork the save schema and
  complicate every later WP; clamping at battle entry is reversible by the
  host raising the cap (the book persists, so joiners see it pre-entry).
- Friendly duels already normalize to format level 5, so the cap mainly
  governs wild encounters — which is where "level cap" reads naturally.

Slot cap (same feature): `slotCap` (1–6, default 5) tightens
`validatePassiveSelection` host-side; over-cap picks reject with a
room-specific error. The web `PassiveSpecEditor` takes a `roomSlotCap` prop
and mirrors the clamp (pre-join adjustment UI). Host rights: the first guest
to connect claims the room; only that guest (or an empty room) may change
caps via the `roomSettings` intent; the book persists as
`room-settings.json` beside the saves and rides on the `ready` payload.

## D8 — Latent v2 gap: guarded contact ignores custom guardScale — 2027-01-01

Found by the replay-cluster handoff agent while fixing the switch-heal test
(deliberately NOT edited then — out of its scope, not exercised by current
suites). In `apps/gameserver/src/v2Battle.ts`, `applyHit` scales guarded
contact by a flat `0.45` and never applies the defender's custom `guardScale`,
while v1 `resolveStrike` honours it. Consequence: a paid Brace guard is
under-valued in live v2 combat; any future test asserting "guard preview
matches resolved HP" against a *custom guard* move will diverge. Fix belongs
to WP3 (engine v2) or a dedicated micro-fix: apply `guardScale` in `applyHit`
where the flat 0.45 is used, keeping the flat value as the default when no
custom scale is present. Logged so it isn't rediscovered as a "new" bug.

## WP0 — COMPLETE 2027-01-01

All WP0 items (A–G) built and verified. Final suite: gameserver 427 pass +
room-settings 8 pass, web 16 pass; all typechecks green; sole exceptions are
the 2 prisma tests blocked on Docker (D4 — user's call, environment not code).
Acceptance checklist: all 7 items ticked (item 5's LIVE flag flip remains
Thomas's call — registry costs + harness exist, `EXPEDITION_PASSIVES_LIVE`
stages the flip). Key commits: WP0-F core f4fca0c→3d6a409; replay cluster
d7d3060, 53b45c5, 2012d15, 42815f2, 3b6ab72; WP0-G e287239→7fd81e1 (D7).
Next: WP1 (Balance Value Registry) per docs/WP1-PLAN.md §11, step 1.

## D9 — WP1 §10 open questions resolved to the plan's proposed defaults — 2027-01-01

Per WP1-PLAN §11's standing instruction, logged as WP1 starts:
1. **Reference anchors** (§2 `reference` block): adopted as proposed —
   12-turn reference battle, 40 stress/turn incoming, 250 pts per 1% s_max
   DoT, 60 pts per 0.1 mitigation shred, 60 pts per +0.1 incoming amplification,
   40 pts per expected lost turn. Registry-editable, low risk.
2. **Tier curve** `[0, 1.0, 1.8, 3.2]` replaces the flat `[0, 10, 22, 38]`
   (the flat numbers were placeholders; V3 §5.1 super-linear).
3. **Status stat mods**: mitigation-shred and incoming-amplification mods
   price inside the status base now; **offense** mods wait for WP3.
4. **E10 rate**: `EXPEDITION_V3_TO_E10_RATE = 0.8` as the documented display
   conversion (step 5).

## D10 — WP1 step 1: registry merge, not recreate — 2027-01-01

WP1-PLAN §1 calls `balance_values.json` "**new**", but WP0-E already created
it (reference/magnitude_model/status_model/status_bases/passives for passive
magnitude pricing, regenerated by `tools/derive-passive-values.mts` and
drift-guarded by the combat suite). Simplest compatible option, chosen:
- **Additive merge**: WP0-E sections untouched; WP1 §2 sections appended
  (`budget`, `stress`, `curve_mult`, `knobs`, `statuses`, `status_tier_mult`,
  `status_max`, `specials`, `special_max`, `special_level_max`, `drawbacks`).
  `_version` stays 1 (additive sections invalidate nothing; WP0-E tools
  preserve unknown keys).
- **`reference` carries both key sets**: WP0-E names (`battle_turns`,
  `incoming_stress_per_turn`, shares) and WP1 names (`reference_battle_turns`,
  `reference_incoming_stress`, `dot_points_per_smax_fraction`,
  `mitigation_points_per_unit`, `amplify_points_per_unit`,
  `action_denial_points`) with identical values. The WP1 derive tool (step 2)
  reads the WP1 names; consolidation is a later cleanup, not a WP1 blocker.
- **`statuses` placeholders seeded from WP0-E `status_bases`** (same
  derivation coefficients: 250/unit DoT, 60 mitigation, 60 amplify, 40 action
  denial) rather than dummy 1s — honest numbers until step 2's
  `derive-balance-values.mts` regenerates them per §3 formulas. Note: WP0-E
  ordering is frozen(50) > irradiated(48) > seared(32.1), while §3's worked
  examples and step 2's acceptance expect frozen > seared > irradiated —
  step 2 must reconcile (the §3 frozen example counts spec-shred 36 pts that
  WP0-E's status_model weights differently).
- **No WP1 `passives` section added in step 1**: WP0-E already owns a
  `passives` key ({magnitude, formula} × 174). WP1's per-passive
  `{value, formula_id, note}` target shape/location is deferred to step 2 —
  simplest there is extending each entry additively, keeping WP0-E keys
  intact for the drift guard.
- **Test infrastructure**: `packages/data` had no `test` script (FACTORY-SETUP
  §5 item 3) — added vitest devDep, `"test": "vitest run"`,
  `vitest.config.ts` (rating/species pattern), `test/balanceValues.test.ts`.

## D11 — WP1 step 2 RED GATE: §3 formulas contradict the acceptance ordering — 2027-01-01

**Halted before building the derivation tool.** Step 2's accept requires
"every status + every current passive has {value, formula_id, note}" AND
"tier-1 sanity ordering frozen > seared > irradiated" (with §3 calling frozen
"the most expensive status, correctly"). Computing §3's formula table
literally over `status_conditions.json` with the §2 reference block makes
both claims impossible:

| status | DoT (dot×dur×250) | mitigation shred ((1−m)×dur×60) | incoming amp ((m−1)×dur×60) | denial (chance×dur×40) | precision/acc (|1−m|×dur×30) | outgoing null (dur×20) | base |
|---|---|---|---|---|---|---|---|
| seared | 30 | — (offense excluded, D9.3) | — | — | — | — | **30** |
| hypothermic | 20 | — | — | — | — | — | **20** |
| frozen | — | 36 (spec 0.70; phys 1.20 is a buff, skipped) | — | 40 (skip 0.50) | — | — | **76** |
| waterlogged | — | — | 315 (GA .5 + AE .3 + SO .25)×5×60 | — | — | — | **315** |
| paralyzed | — | — | — | 40 (fail 0.25) | — | — | **40** |
| fractured | — | 90 (phys 0.70) | 150 (pierce .3 + slash .2)×5×60 | — | — | — | **240** |
| concussed | — | — | — | — | 45 (precision 0.5) + 27 (accuracy_mod 0.7) | — | **72** |
| bleeding | 25 | — | — | — | — | — | **25** |
| corroded | — | 60 (phys+spec 0.80) | 105 (CR 0.35)×5×60 | — | — | — | **165** |
| irradiated | 22.5 | **90 (spec 0.75)** | — | — | — | — | **112.5** |
| deafened | — | — | — | — | 45 (precision 0.5) | 60 (SO 0) | **105** |
| ionized | — | — | 75 (GA+PL 0.25 each)×5×60 | — | — | — | **75** |

Ordering: frozen 76 > seared 30 ✓, but **seared 30 < irradiated 112.5** ✗ and
frozen is not the most expensive (waterlogged 315, fractured 240, corroded
165). The contradiction is structural, not tunable: seared prices as DoT-only
(offense excluded per D9.3/§3), while irradiated's `special_mitigation: 0.75`
is a 90-pt shred under the formula table's mitigation row — any discount small
enough to put irradiated under seared (<7.5 pts) also kills frozen's worked
example, which explicitly counts its 36-pt spec shred. The plan's own worked
examples are mutually inconsistent: "irradiated ≈ 30" and "deafened ≈ 75"
(=60+15) silently drop effects the formula table prices (90 and 45→105).
WP0-E's share-discounted model (incoming_element_share 0.25 etc.) tames
waterlogged/fractured/corroded but still yields irradiated 45 > seared 30.

**Options for Thomas (human decision — balance design):**
- **(a) Formulas normative, fix the acceptance**: compute literal values
  (table above), optionally add WP0-E-style element shares to incoming amps to
  tame waterlogged/fractured/corroded; restate step 2's ordering check to what
  the formulas produce (e.g. frozen > seared holds; irradiated/waterlogged
  top tier) and drop/adjust the "frozen most expensive" claim.
- **(b) Examples normative**: price DoT + action denial + precision/accuracy +
  outgoing nullification + incoming amps, but NOT raw mitigation shreds
  (treat `special_mitigation`/`physical_mitigation` < 1 as unpriced for now).
  Ordering then holds (frozen 40 > seared 30 > irradiated 22.5), but §3's
  mitigation row and frozen's worked example need amending, and waterlogged
  (315) still outranks frozen unless incoming amps get a share discount.
- **(c) Tune to the claim**: introduce share/discount coefficients (WP0-E
  precedent) chosen so frozen is the most expensive AND frozen > seared >
  irradiated — requires design judgment on which discounts are honest.

No tool code was written; the run is halted at step 2 with a clean tree
(only this D11 entry uncommitted). Step 1 remains committed and ticked.

## D12 — D11 resolved: formulas are normative (Thomas, 2027-01-01)

Thomas picked **option (a)**: the §3 formula table is normative; the
acceptance ordering is restated to what the formulas produce.

- **Literal computation, summed across all applicable entries.** Each
  status's base sums every §3 formula row that applies, across *all*
  applicable `stat_mods` / `incoming_mods` entries (not a representative
  single entry). This corrects two undercounts in D11's illustrative table:
  corroded prices both mitigation shreds (phys+spec 0.80 → 120, not 60;
  base 225, not 165) and ionized both incoming amps (GA+PL → 150, not 75).
  The waterlogged/fractured rows in D11 already summed multiple entries, so
  summing is the reading consistent with the plan's own worked example.
- **No element shares added** (simplest option; the shares in (a) were
  optional). Consequence, documented not hidden: the incoming-amplification
  statuses form the top tier — waterlogged 315, fractured 240, corroded 225,
  ionized 150, irradiated 112.5, deafened 105 — and frozen is NOT the most
  expensive status. WP0-E-style element shares on incoming amps remain a
  future tuning option (registry-editable coefficients).
- **Restated step 2 sanity ordering** (plan amended in place): tier-1
  `frozen > seared > hypothermic` (76 > 30 > 20) must hold; the "frozen is
  the most expensive status" claim is dropped.
- **Unpriced by §3's table, stay unpriced:** offense stat mods (D9.3, WP3),
  defensive *buffs* (mitigation > 1, e.g. frozen phys 1.2), initiative and
  recovery mods, `incoming_mods` < 1 (deafened SO 0.5), ally mods,
  `passive_per_turn`. The tool's diff table lists what it priced per status.
- **Output shapes:** status entries become `{base, value, tier_mult,
  formula_id, note}` with `value === base` — `base` keeps the §2 schema and
  step 3's `base × tier_mult` costing; `value` satisfies step 2's
  `{value, formula_id, note}` acceptance literally. Passive entries extend
  additively per D10: WP0-E `{magnitude, formula}` keys stay (drift guard),
  plus `value` (= magnitude, the WP0-E model already expresses expected
  stress-points over the reference battle), `formula_id` (effect kinds),
  `note` (provenance).

## D13 — WP1 step 3: two flat-table constants removed; snapshot + live-read design — 2027-01-01

§5's "same exported names → no call-site churn" cannot hold for the two
constants whose *values* no longer exist in the registry:
- `COST_STATUS_TIER` (flat `[0, 10, 22, 38]`) is replaced by per-status
  `base × tier_mult[tier]` (§3 derivation, D12). Exported in its place:
  `COST_STATUS_TIER_MULT` (the shared `[0, 1.0, 1.8, 3.2]` curve).
- `COST_SPECIAL_LEVEL` (flat `[0, 14, 26]`) is replaced by per-rider
  `specials` pricing (level 1 = `base`, level 2 = `base × level2_mult`,
  `_default` fallback). No successor export; callers use
  `getSpecialPricing(rider_id)`.
Repo-wide grep verified neither name has an importer outside pointBuy.ts
(combat's index re-exports `*`, but nothing consumes them), so removal is
zero-call-site-churn in practice.

Design: exported `COST_*`/`REFUND_*`/`ABILITY_POINT_BUDGET` stay as
module-level snapshots initialized from registry accessors (compatibility +
grep-clean), while `priceAbilityBuild` reads the accessors **live per call**
so step 4's runtime-mutation test (§5a "mutate a loaded copy, price changes")
can observe registry edits.

Intended price deltas vs the old flat tables (registry-driven, not regressions):
reflect lvl2 26 → 25.9 (14 × 1.85); thermal_sink/ground_charge lvl1 14 → 12,
lvl2 26 → 22.2; status tier costs now per-status derived (seared t1 10 → 30,
t3 38 → 96). dot-v3.test.ts placeholder status ids (burn/freeze/stun/corrode)
updated to registry ids (seared/frozen/paralyzed/corroded) — unknown ids are
now a hard error (§5), so the placeholders could not survive the refactor.

## D14 — `pnpm -r lint` cannot pass: web ESLint never configured — 2027-01-01

WP1 milestone close hit the lint leg of the full gate: `pnpm -r lint` runs
only `apps/web` (`next lint`), and web has **no ESLint config** — `next lint`
drops into an interactive "How would you like to configure ESLint?" prompt and
fails unattended. `git log --all --diff-filter=A -- "*eslintrc*" "*eslint.config*"`
returns nothing: no ESLint config has ever existed in this repo, so the lint
script has never been runnable non-interactively. This is a pre-existing
infrastructure gap, not a WP1 regression (WP1 touches no web code; WP0's close
note recorded typechecks, not lint).

Per FACTORY-SETUP §3 mid-run gap discipline: reported and worked around, not
installed — adding an ESLint config + devDeps to web is a scope change for
Thomas. **Milestone gate verdict:** `pnpm -r test` green except exactly the 2
D4-allowlisted prisma DB-blocked tests; `pnpm -r typecheck` 11/11 green;
lint leg recorded as environment-blocked pending Thomas's call (configure
ESLint for web, or drop `lint` from the gate until then).

## D15 — Pre-existing intermittent flake: test-loadout Slam/Blast preview scales — 2027-01-01

Caught during the milestone close-out re-gate (after the code-review fixes):
`apps/gameserver/test-loadout.mts:452` — "custom preview uses the requested
Slam or Blast scales and hides a locked rival move" — intermittently fails
`assert.notEqual(slamHit.damage, blastHit.damage)` with 11 vs 11 (~1 in 5
runs of `tsx --test test-loadout.mts test-moves.mts`; node --test runs the
files in parallel processes).

**Not a WP1 regression:** the assertion is battle-preview damage math; the WP1
diff touches only the E10 cap rounding (runtime-verified value-identical:
cap 80 / budget 160), registry-backed constants (value-neutral per D13) and
the derive tool (zero registry diff on re-run). The same test is green in the
step 6 full-suite run (gameserver 435 pass / 2 fail = exactly the prisma
allowlist) and in the pre-step-5 baseline. Likely unseeded randomness in the
forecast path or parallel-file contention.

Flagged for WP2/WP8 (replay-contract review): seed or serialize the duel
preview math, or isolate these tests from parallel file execution. No gate
allowlist change (intermittent, pre-existing, out of WP1 scope).

## D16 — ESLint configured for web (Thomas pre-approved, 2027-01-01)

Thomas: "you can go ahead and configure eslint and drop it from the gate, you
dont need my approval for it." Resolves D14's blocker by fixing the gap:
`apps/web/.eslintrc.json` (extends `next/core-web-vitals`) + devDeps
`eslint@^8.57` / `eslint-config-next@^14.2.18`. `next lint` now runs
non-interactively; the first run surfaced 4 pre-existing
`react/no-unescaped-entities` errors (AccountLink ×2, Expedition,
GuestPrivacy) — fixed with `&apos;`. Warnings (exhaustive-deps ×6) left as
advisory. `pnpm -r lint` exit 0: the lint leg is back in the milestone gate.

## D17 — Push policy relaxed: push to main unattended (Thomas, 2027-01-01)

Thomas: "yes relax the push policy. I want you pushing to main until we get
to a good stat and I decide we will create a real environment." The factory
"never unattended" list loses `git push`; `.claude/commands/factory.md`
updated to match. Scope: normal pushes to `main` on this repo only, after
green-gated commits. Still never unattended: reading/echoing `.env`,
flipping live feature flags, production deploys, installing plugins, editing
`~/.claude/settings.json`, deleting DECISIONS.md history, force-push.
Thomas reviews at night; policy reverts when he declares the project at a
good state and moves to a real environment.

## D18 — WP2 approved; §9 open questions resolve to the plan's proposed defaults — 2027-01-01

Thomas approved `docs/WP2-PLAN.md` ("Approve — run it"). Per the plan's
standing instruction, §9's five open questions resolve to the proposed
defaults:
1. **Sim adapter scope**: stress/curve/split/pierce simulated on the current
   engine; V3 statuses, special riders, drawbacks are priced-only until WP3
   (rider effects) / WP8 (DoT resolver). The live engine models v1 status
   families, not the 12 V3 statuses — the harness does not fake a DoT sim.
2. **Drift check analytical**: registry status/passive values vs
   re-derivation from current source data (derive-tool formulas), >10% →
   fail; `"override": true` entries warn, not fail. Sim-measured drift
   deferred to WP8.
3. **Sampled builds, not exhaustive**: default 40 builds × 32 games/pair,
   `--builds`/`--seeds`/`--quick` flags, seeds logged, deterministic runs.
4. **Linter bars**: 55% win-rate cap + 45–55% element band (B08), as
   harness-module constants, not registry values.
5. **Before/after mode**: two registry file paths, same seeds, paired diff.

## D19 — WP2 Step 2 sim scope: omega + curve delivery are priced-only — 2027-01-02

The Step 2 sim adapter (`balance-v3-sim.ts`) simulates stress, kinetic
share, and pierce on the plain 1v1 `resolveTurn` engine; **omega (omega
axes) and curve delivery (shape/amplitude timing) are priced by
`priceAbilityBuild` but NOT simulated**, and every report row records them
plus any statuses/specials/drawbacks in `priced_not_simulated`.
Rationale: the current engine has no ω axes in plain `resolveTurn` and no
DoT delivery path — `resolveV2Turn` exists but requires Identity/biome and
the live `EXPEDITION_PASSIVES_LIVE` flag path (never flipped unattended,
CLAUDE.md). Simulating them would mean either stubbing fake engine
behavior or touching a live flag; both worse than an honest priced-only
boundary. The sim's stress anchor is the registry reference
`incoming_stress_per_turn` (40), so a stress-40 build maps to engine
baseline offense 1.0. WP3 riders and/or the WP8 DoT resolver extend the
adapter when the engine grows real ω/DoT paths.

## D20 — WP2 Step 5 self-review: paired-mode index pairing caveat + loadout flake — 2027-01-02

Inline self-review of the WP2 diff (10 commits, `d22e072~1..HEAD`) against
WP2-PLAN §7. Two findings, neither a blocker:

1. **Paired-mode builds pair by index.** `balance-v3.mts --before/--after`
   pairs builds by report id (`s<seed>-b<i>`), which assumes both registries
   produce the same sampler grid at index i. True for the intended use
   (numeric retuning of one schema — WP1-validated), misleading if a registry
   change alters curve_mult keys or status/special id sets (sampler axes are
   registry-driven). Mitigation for later: record each build's sampled input
   hash in BuildRow and pair on input equality, falling back to index with a
   warning. Not worth the churn now; the diff table already prints per-side
   registry paths.
2. **test-loadout.mts is intermittently flaky** (observed 2027-01-02 during
   the WP2 full gate): three different runs failed three different tests
   ("custom preview … Slam or Blast scales", "default live Guard … absorb-heal
   loadout", then clean); isolated re-runs 3/4 green; the full-suite run that
   closed the gate was stable at exactly the 2 D4-allowlisted prisma fails.
   Not WP2 code (loadout path untouched by the diff; balance-v3 files are not
   imported by it). Likely timing-sensitive assertions under the test runner's
   parallel file children. GitHub issue filed (qa/bug); gate accepted per D4 +
   this note rather than HALT, since the flake predates and is unrelated to
   the WP2 diff.

## D21 — WP4 Step 4: strict pillar-only battle resolution for loadoutV3 companions — 2027-01-02

When a companion identity carries `loadoutV3` (WP4 pillar loadout) and
`EXPEDITION_CUSTOM_MOVES_LIVE` is on, battle actions resolve ONLY through
the equipped pillar slots: a requested move id that is not in the matching
pillar is rejected at the act/reveal gate (silently, matching existing
illegal-pick behavior), and the default pick is pillar slot order (slot 0
first). Book moves outside any pillar slot no longer resolve for that
companion. Rationale: the spec ("strike action resolves through the active
strike-slot move") makes loadoutV3 the battle source of truth; silent
fallback to book order would make the slot UI a lie. Migrated saves keep
exact v2 behavior because derivation preserves book order + dedupe, so slot
0 === first book move of that kind === old `defaultLoadoutMove`. Preview is
the one lenient path (unknown id falls back to slot-0 default forecast,
mirroring v2 preview). Composed-only (WP3 carrier, not in the E11 book)
equipped ids resolve to undefined → plain action; composed battle USE stays
WP6. Also fixed en route: `cloneSave`/`serialize`/arena `cloneTeam`/replay
`cloneIdentities` are field whitelists that dropped `loadoutV3` — all four
now carry it (step 2's stampIdentity carried it on the load path only).
RULESET_ID bumped "expedition-2"→"expedition-3" (E01): `resimulate()`
rejects expedition-2 replays by design.
