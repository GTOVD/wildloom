# Wildloom — Unified Design v3 (authoritative direction)

December 31, 2026 · This document is the single source of truth for combat
and ability-customization direction. It **supersedes** the flat-damage /
rock-paper-scissors sections of `GAME-DESIGN-PLAN.md` and the four-action
defaults described as "the default" in `EXPEDITION-QUEUE.md`'s decision log.
The V2 calculus pipeline (`WILDLOOM-MASTER-V2.md`, `packages/combat`) remains
the implementation reference; this doc states what the *player-facing* game
must look like and records where the live game has drifted from it.

Where this doc and older docs disagree, this doc wins for direction; older
docs still win for historical implementation detail unless marked superseded.

## 1. Core pillars

1. **Continuous calculus combat — no flat hits.** Damage is a function of
   time, dS/dt. A hit injects stress through a delivery kernel and/or moves
   accumulator bars; damage accrues over the turn's N=10 subticks. Curve
   shapes: `decay` (front-loaded), `ramp` (delayed escalation), `oscillate`
   (spasm/resonance flares), `threshold` (bar-crossing status tiers).
2. **Total player customization.** Every ability is built in the point-buy
   composer inside a **3-pillar × 4-slot loadout** (Strike / Guard / Status —
   12 buildable moves). Players tune the physical/special split, the
   concussive/piercing/slashing geometry, element(s), curve shape, base
   budget, up to 2 multi-tier statuses, up to 2 special riders, and drawbacks.
3. **Science-driven star balance.** The 12 affinities form a Giant Star with
   clear strengths/weaknesses grounded in real physics/chemistry (thermal
   shock on brittle crystals, conductivity, vacuum damping sound). The chart
   must be visible and interactive in the composer UI.
4. **Visualized math.** Players see the curve: a live graph shows how a move
   delivers stress over time and how accumulators approach status thresholds.
   The preview is drawn from the *same* pure functions combat resolves with.

## 2. Implementation status (audit 2026-12-31)

### Already in the engine (pure, tested)

| Piece | Where | Status |
|---|---|---|
| Damage pipeline (stages 0–9, ψ kernels, layers 1–3) | `packages/combat/src/{stages,resolver,kernels/*,layer*_*.ts}` | Done, tested |
| Accumulator ODE integration (N=10 subticks, decay, ambient rebalance, status gates) | `layer3_accumulators.ts` | Done, tested |
| Smooth Layer 2 reaction rules (thermal shock etc. as data) | `layer2_rules.ts` + `reaction_rules.json` (10 rules) | Done; only 10 of the V2 §13 couplings authored |
| 16 catalog passive abilities (§18) | `passives.ts` | Done, tested; live wiring behind `EXPEDITION_PASSIVES_LIVE=1` (default off) |
| **DoT delivery kernels** (decay/ramp/oscillate/threshold, quadrature parity, normalization) | `kernels/dot.ts` | **New (this session)**, tested |
| **Point-buy cost & balance calculator** (super-linear extremes, 2-status/2-special caps, drawback refunds, cap) | `composer/pointBuy.ts` | Done, tested; **WP1**: every cost reads the balance registry (no hardcoded numbers), status cost = derived `base × tier_mult`, `status_id` validated against the registry, specials price per rider with `_default` |
| **Balance Engine v3 harness** (pricer + seeded sim + linter + before/after) | `apps/gameserver/balance-v3-{pricer,sim,lint}.ts`, entry `balance-v3.mts` (`pnpm balance:v3`) | **WP2 (2027-01-02)**: seeded pricer over registry axes, registry-anchored 1v1 sim (omega + curve delivery priced-only, D19), linter (55% win bar, B08 45–55% neutral band, >10% registry drift with override-warn), `--before/--after` paired mode; baseline snapshot `docs/balance-v3-baseline-2027-01-02.json` (49,920 games: 18 win-rate + 22 band fails, 0 drift fails — real numbers for tuning) |
| **Balance Value Registry** (single source of truth for point-economy values; derived status/passive values + re-runnable tools) | `packages/data/json/balance_values.json`, `packages/data/src/balanceValues.ts`, `tools/derive-balance-values.mts`, `tools/derive-passive-values.mts` | **WP1 (2027-01)**, tested; `pnpm balance:derive:v3` regenerates derived sections |
| **Name assembler** (Heavy/Arcane descriptors, status-tier suffix, nickname) | `composer/assembleName.ts` | Extended (this session), tested |
| **`CharacterBuildConfig` schema** (modality bias vector, resonance allocation, status guard, 3×4 loadout refs) | `packages/types/src/build.ts` | **New (this session)** |
| Canonical curve-shape vocabulary | `packages/types/src/dotCurve.ts` | **New (this session)** |
| Move drafting schema + pricing (E09/E10) | `packages/protocol/src/expeditionMoves.ts`, `expeditionMovePricing.ts` | Done; **WP1 §6**: caps convert from the V3 registry via `EXPEDITION_V3_TO_E10_RATE = 0.8` (display conversion layer, deleted when WP5 ships the new composer) |
| Loadout equip (E11) + live custom-move resolution behind `EXPEDITION_CUSTOM_MOVES_LIVE` | `expeditionLoadout.ts`, `v2Battle.ts` | Done; live |

### Drift found (what the player does NOT see yet)

1. **Live battle is flat again.** `arcadeBattle.ts` resolves Strike/Guard as
   instant HP subtraction (`STRIKE_VALUE = 26` etc.). `v2Battle.ts` layers
   `resolveHit` on top for contact, but the arcade result still decides HP.
   The DoT kernels in `kernels/dot.ts` are not yet wired into any battle.
2. **The composer exposes a slice, not the vision.** `AbilityComposer.tsx`
   lets the player pick category/frame/affinity/split/potency and (now) the
   outcome budget, but has **no curve-shape picker, no status payloads, no
   special riders, no drawbacks, no point-buy readout, no star chart, no DoT
   preview graph**. The host (`composer.ts`) clamps but does not price with
   the new calculator.
3. **No 3-pillar × 4-slot menu.** Battle actions are still the four arcade
   buttons; the journal loadout editor equips up to 8 moves but is not
   organized as Strike/Guard/Status × 4, and there is no per-pillar submenu.
4. **Star chart deviates from the ideal.** `affinity_chart_chart0.json` is an
   offline NLLS tanh fit: 44/132 ordered pairs break mirror symmetry, five
   elements (CY, AQ, FL, AE, LU) have no 2.0 strength, MI/FL self-match at
   0.75, and SO→VO is a deliberate 0 (vacuum suppresses sound). The V3 §6
   ideal (1 strength + 1 weakness per element, symmetric) needs a
   recalibration + full balance sim before it ships. Tracked as a todo test
   in `dot-v3.test.ts`.
5. **Character stat customization** has no screen; the schema now exists
   (`CharacterBuildConfig`) but nothing reads it yet.

## 3. Milestones

### Milestone 1 — Combat core ✅ (this session)

- [x] DoT kernel evaluator with curve parity tests (`kernels/dot.ts`)
- [x] Point-buy validator/calculator (`composer/pointBuy.ts`)
- [x] Deterministic name assembler extended to V3 naming
- [x] `CharacterBuildConfig` schema in `@wildloom/types`
- [x] Tests: budget enforcement, curve integral parity, star-chart checks,
      determinism (`test/dot-v3.test.ts`, 27 tests)

### Milestone 2 — 3×4 composer UI (next)

- [ ] Battle/loadout menu: clicking Strike/Guard/Status opens that pillar's
      4-slot submenu (12 total buildable moves).
- [ ] Composer gains: curve-shape picker, status payload builder (tier 1–3,
      max 2), special riders (max 2), drawbacks (cooldown/recoil/accuracy/
      telegraph), live point-buy readout against the 100-point cap.
- [ ] Giant Star SVG above the sliders; highlights the selected element's
      strength/weakness edges live; uses the deterministic argmax/argmin
      projection (ties break by axis order).
- [ ] Live DoT curve preview graph (SVG) drawn from `dotSamples()` — the
      same samples combat will apply.
- [ ] Host `composer.ts` switches to `priceAbilityBuild` for validation.

### Milestone 3 — Science couplings & DoT in live combat

- [ ] Wire `kernels/dot.ts` into `v2Battle.ts` behind a rules flag: hits
      deposit kernel-sampled stress over the turn instead of instant HP.
- [ ] Author the remaining V2 §13 Layer 2 couplings (Superconduct, Resonant
      Fracture, Steam Expansion, …) in `reaction_rules.json`.
- [ ] Recalibrate the star chart to the V3 ideal + B08-style balance run.
- [ ] Flip `EXPEDITION_PASSIVES_LIVE` only after its own balance run.

### Milestone 4 — Character stat tuning

- [ ] `CharacterBuildConfig` screen: modality bias sliders, resonance
      allocation, status-guard vector, respec refunds (E07/E08 ledger).

## 4. Non-negotiables (carry-forward)

- `packages/combat` stays pure TypeScript and deterministic: seeded RNG,
  fixed subtick Euler, no clocks, no DOM. Browser previews and the server
  run the same code.
- Reconnect, replay verification, moderation and `ranked: false` gates are
  not touched by combat refactor work.
- No flat-damage shortcuts: if a formula is unclear, default to smooth,
  continuous, graphable, player-customizable.
- Balance-affecting changes (star recalibration, passives live, DoT live)
  ship behind flags with a before/after sim, per the repo's E05/E12/E13
  convention.

## 5. Open questions for Thomas

1. ~~Point-buy cap: V3 says 100 per ability; E10/E11 use an 80/move cap and
   160 build budget on a different scale.~~ **Resolved by WP1 §6 (2027-01,
   D9.4): V3 points are the single economy.** E10 stays functional as a
   display/conversion layer — `EXPEDITION_V3_TO_E10_RATE = 0.8` (the 100-point
   V3 cap ≈ the old 80/move cap), caps derived from the registry — and is
   deleted in the WP5 composer ticket, not before.
2. Star recalibration: accept the current calibrated chart for launch and
   defer the ideal-star rebuild, or recalibrate now with a full sim?
3. DoT in live combat changes every fight's pacing; it should probably land
   behind `EXPEDITION_DOT_LIVE` with the balance harness before default-on.