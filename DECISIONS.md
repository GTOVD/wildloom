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