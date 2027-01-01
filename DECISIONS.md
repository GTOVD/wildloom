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
