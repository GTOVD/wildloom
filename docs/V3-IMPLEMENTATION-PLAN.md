# Wildloom V3 — Full Implementation Plan

December 31, 2026 · Companion to [UNIFIED-DESIGN-V3.md](UNIFIED-DESIGN-V3.md)
(the direction doc). This is the work breakdown: every package below is one
approval-sized chunk, ordered by dependency. **Decision locked 2026-12-31:
the V3 point scale (100 points per ability) is the single economy.** E10's
80/move + 160/build prices are migrated, not kept as a second scale.

Rules for all packages:
- `packages/combat` stays pure, deterministic, seedable. No clocks/DOM.
- Balance-affecting changes ship behind flags with a before/after sim
  (repo E05/E12/E13 convention).
- Every package ends with: tests, typecheck, docs handoff line in
  `EXPEDITION-QUEUE.md`, shared-context note, Discord summary.
- No flat-damage shortcuts. Unclear formula → smooth, continuous, graphable,
  customizable.

---

## WP0 — Passive ability rework (catalog-first v3, inserted before WP1)

> Detailed breakdown awaiting approval: [PASSIVE-REWORK-PLAN.md](PASSIVE-REWORK-PLAN.md)
> (v3: catalog-first with amplifiers/chains; v1/v2 superseded).

**Goal:** a **171-passive catalog in 12 families** — 36 elemental
Edge/Ward/Flow per affinity, 18 core-stat, 6 modality, 3 accumulator, 12
status specialist, 8 delivery-curve, 12 situational, 6+6 utility/world, 16
**amplifiers** (multiply other passives, no recursion), 24 **chains**
(synergy triggers, once-per-turn caps), 12 elemental domination, 12 stage-3
legends. Creatures stack **5 passives** (3/4/5 by stage, +1 via the
Boundless legend). Data-driven interpreter replaces the 16 hardcoded
effects; old IDs retire into the new catalog; species pools rewritten;
every passive registry-priced and harness-measured before live. Growth
path past 200 documented.

**Risk:** medium. Live wiring stays behind `EXPEDITION_PASSIVES_LIVE`
(default off) throughout.

---

## WP1 — Balance Value Registry ("everything has an initial value")

> Detailed breakdown awaiting approval: [WP1-PLAN.md](WP1-PLAN.md).
> **Hold:** WP1 starts after WP0-A/B land, so the registry's `passives`
> section prices the reworked roster.

**Goal:** one editable source of truth that assigns a point value to every
game element, so tuning = editing numbers, never code.

**Build:**
- `packages/data/json/balance_values.json` + typed accessors in
  `@wildloom/data` (`getBalanceValue(key)`, with schema validation at load).
- Value categories (initial values proposed, all editable):
  - `stress_point` — points per 1 unit of delivered kernel stress/turn.
  - `curve_mult` — decay 1.00 / ramp 0.90 / oscillate 0.95 / threshold 1.05.
  - `split_convex`, `geometry_convex`, `pierce_k` — knob cost shapes.
  - `status_tier` — [—, 10, 22, 38] for Lv.1/2/3, **derived, not guessed**:
    each tier's value = integral of that status family's DoT
    (`status_conditions.json` dot_per_turn × duration × potency × S_max
    fraction) converted at `stress_point`. Re-derive whenever DoT values move.
  - `special_rider` — per rider_id base cost + level-2 multiplier.
  - `passive` — per ability_id value from the §18 effect magnitude
    (e.g. Photon Skin 0.5× first hit → its expected-swing equivalent).
  - `drawback_refund` — per extra cooldown / recoil / accuracy point /
    telegraph, plus the 0.35 refund cap.
  - `budget` — 100 per ability; 3×4 loadout = 12 moves; per-pillar subcaps
    (proposal: no pillar may exceed 60% of total build points).
- Refactor `composer/pointBuy.ts` to read every constant from the registry
  (no hardcoded numbers left).
- Migrate E10: `expeditionMovePricing.ts` becomes a display/conversion layer
  over V3 points (fixed rate documented), or is deleted if the loadout UI
  moves to V3 points first (decide in WP4).

**Acceptance:** registry loads with validation; pointBuy tests rewritten to
assert values come from the registry; changing one JSON number changes prices
in a test; typecheck + combat suite green.

**Risk:** low. Pure data + refactor.

---

## WP2 — Balance Engine v2: linter + Monte Carlo harness

**Goal:** the "giant star of balance" — price every legal build, simulate
builds against each other, and flag imbalances with numbers to tweak.

**Build:**
- `apps/gameserver/balance-v3.mts` (next to existing `balance.mts`):
  1. **Pricer pass** — enumerate legal builds (frame × split × curve ×
     status × special × drawback within budget); reject/flag over-cap and
     degenerate builds (e.g. all points in one axis).
  2. **Sim pass** — Monte Carlo: N seeded matchups between sampled builds
     using the existing `resolveHit`/`integrateTurn` pipeline (and, once
     WP8 lands, the DoT resolver). Report per-build win rate, median turns,
     pick dominance.
  3. **Linter** — fail on: any build >55% win rate vs the field, any
     element/pair outside 45–55% (B08 bar), any status/passive whose
     registry value drifts >10% from its measured DoT equivalent.
- Output: JSON report + console table, seeds logged, paired before/after
  mode (same seeds, two registry versions) — this is the tool that makes
  "tweak one value, see the effect" a one-command loop.
- Wire into `pnpm --filter @wildloom/gameserver balance:v3`.

**Acceptance:** harness runs end-to-end on current engine; produces a
baseline report; linter catches a deliberately overpriced status in a test.

**Risk:** medium (sim runtime), no live-game risk.

---

## WP3 — Point-buy engine v2: full knob set

**Goal:** `priceAbilityBuild` accepts the *complete* V3 ability spec, and
composed `MoveInstance`s convert to/from it losslessly.

**Build:**
- Extend `PointBuyInput`: full `DotKernel` params (shape + gamma/omega/
  alphaMod/phase/t0/delta/duration), status payloads with potency→tier
  mapping rules, `specials` resolved against a rider registry, drawbacks.
- `buildToMoveInstance()` / `moveInstanceToBuild()` in
  `packages/combat/src/composer/` — the composer UI edits a Build object;
  the host stores a MoveInstance; both directions deterministic.
- Host `composer.ts` (gameserver) validates composed moves with the new
  calculator + registry instead of its current clamp-only path.
- Status tier semantics fixed: tier = potency band (Lv.1 ≤0.33, Lv.2
  ≤0.66, Lv.3 >0.66) so names, prices and effects agree.

**Acceptance:** round-trip tests (build→move→build identical); host rejects
over-budget and illegal-status builds with clear errors; existing loadout
tests still pass (beginner preset untouched).

**Risk:** medium — touches the host compose path; keep beginner preset and
E11 equip flow working throughout.

---

## WP4 — 3-pillar × 4-slot loadout model (data + host)

**Goal:** the 12-move Strike/Guard/Status loadout exists in saves, protocol
and host validation before any UI depends on it.

**Build:**
- `packages/types`: `PillarLoadout = { strike: string[]; guard: string[];
  status: string[] }` (≤4 each, move ids).
- Save schema: add `loadoutV3` field per companion; migration from E11
  `loadouts` (map old equipped moves into pillars by category; leftovers
  dropped with a journal note). Version bump + old-save test.
- Protocol: `loadoutV3` intents (equip/unequip per pillar-slot), host
  validation (owned moves, pillar caps, budget caps from WP1).
- Battle action mapping: `strike` action resolves through the active
  strike-slot move (existing custom-move path extended to 4 options);
  same for guard/status. Replay contract records slot ids (E01 ruleset id
  bump).

**Acceptance:** host tests: equip 4/4/4, reject duplicates/over-cap,
migration from an E11 save, replay re-sim with slot ids; typecheck all.

**Risk:** medium — save migration + replay contract need care; behind the
existing `EXPEDITION_CUSTOM_MOVES_LIVE` umbrella until WP6.

---

## WP5 — Composer UI (Milestone 2, the visible payoff)

**Goal:** the customization menu Thomas described: click a pillar, build
anything, see the math live.

**Build (in `apps/web/src/game/expedition/`):**
- **Pillar submenu:** Strike/Guard/Status buttons → 4 slots each; slot shows
  assembled name + point cost + tiny curve thumbnail.
- **Ability editor** (replaces current AbilityComposer panels):
  - Frame seed picker (zero-element frames: Slam/Thrust/Blast/Lance/Pulse/
    Ward/Brace/Deflect/Ground/Hex/Etch/Brand/Resonate/Flux/Catalyst…).
  - Physical/Special split slider (W_k), ω geometry (3-way), pierce.
  - Element pickers: primary + optional secondary with blend η.
  - Curve shape picker + shape params, with **live DoT preview graph**
    (SVG squiggly line from `dotSamples()`, threshold bars overlaid).
  - Status builder: up to 2, tier 1–3, effect preview from
    `status_conditions.json`.
  - Special riders: up to 2 from the registry.
  - Drawbacks: cooldown/recoil/accuracy/telegraph toggles with refund readout.
  - **Live point-buy readout** against the 100 cap (gross, refunds, total,
    remaining) — red when over.
  - **Live auto-name** (Heavy/Arcane/status suffix/nickname field).
- **Giant Star SVG** above the sliders: 12-node ring, selected element's
  strength/weakness edges highlighted live, deterministic argmax/argmin
  projection (ties by axis order), inner couplings as faint chords. Uses the
  current chart until WP7 recalibrates.
- Shared pure components so the same star/curve render in journal + battle.

**Acceptance:** web typecheck; manual pass at 390×844 and 1440×900; keyboard
and pointer; composing a move, saving, and seeing it in battle (with WP4);
console clean; reduced-motion respected on the preview graph.

**Risk:** medium-large UI surface; no engine risk (all pure fns already
tested).

---

## WP6 — Battle submenu wiring

**Goal:** in-battle Strike/Guard/Status open the 4-slot submenus; the
chosen move resolves through the live custom path.

**Build:** battle action buttons → pillar submenu (4 named moves + costs);
selection sends slot id; host validates against WP4 loadout; battle log
shows assembled names; timeout defaults to slot 1. Beginner preset remains
the fallback when no V3 loadout is set.

**Acceptance:** e2e (extend G05 harness): open submenu, pick slot 3, resolve,
replay re-sim matches; two-context duel still passes.

**Risk:** medium — live combat UX; keep four-button fallback reachable.

---

## WP7 — Star chart recalibration (balance-affecting)

**Goal:** the chart becomes the V3 §6 ideal: every element exactly one
primary strength (2.0) + one primary weakness (0.5), mirror-symmetric,
science rationale documented per edge; inner web keeps optional secondary
couplings.

**Build:**
- Design the 12-edge star + rationale table (TH↔CY thermal shock, AQ↔GA
  conductivity, VO→SO vacuum damping kept as the 0 exception, MI brittle to
  SO, etc.) — needs Thomas sign-off on the pairing list.
- Rebuild `affinity_chart_chart0.json` (or chart1 with E01 ruleset id);
  flip the todo test in `dot-v3.test.ts` to a real assertion.
- Run WP2 harness before/after; element spread must land 45–55%.

**Acceptance:** symmetry tests pass; harness report shows all elements in
band; docs updated.

**Risk:** high (touches every fight) — flag + sim gated, rollback = old chart.

---

## WP8 — DoT live combat (Milestone 3 core)

**Goal:** hits deposit kernel-sampled stress over the turn instead of flat
HP subtraction; statuses escalate through threshold bars.

**Build:**
- `v2Battle.ts`: behind `EXPEDITION_DOT_LIVE`, replace instant `loss`
  application with `dotSamples()`-driven per-subtick stamina draw +
  accumulator impulses; guard covers a fraction of the *curve*, not just the
  number; faint check stays end-of-turn.
- Status tiers: threshold kernels push accumulator bars; crossing tiers
  (Lv.1→3) escalates status effects per `status_conditions.json`.
- WP2 harness runs the DoT resolver; pacing report (median turns, draw
  rate) compared against flat baseline; tuning via WP1 registry only.

**Acceptance:** harness before/after report; deterministic replays; flag
default off until Thomas flips it after reviewing the report.

**Risk:** high — the biggest gameplay change in the project; strictly
flag-gated.

---

## WP9 — Passives priced + live

**Goal:** the 16 §18 passives get registry values (WP1), the harness
validates them, and `EXPEDITION_PASSIVES_LIVE` flips on only if the report
is clean.

**Build:** passive value derivation from effect magnitudes; harness pass
including passives; before/after report; flip decision documented.

**Acceptance:** harness report; flag decision recorded in
UNIFIED-DESIGN-V3.md § status.

**Risk:** medium.

---

## WP10 — Character stat customization (Milestone 4)

**Goal:** the `CharacterBuildConfig` screen: who your creature *is*, not
just what it knows.

**Build:**
- Journal screen: modality bias sliders (strike/pierce/slash), resonance
  allocation (existing E07/E08 ledger + respec refunds), status-guard
  vector editor.
- Engine: bias vector feeds stage0 hit resolution + ψ kernel selection
  (bounded, registry-valued); save migration; harness validates bias
  extremes don't dominate.

**Acceptance:** e2e respec flow; harness clean; typecheck all.

**Risk:** medium.

---

## WP11 — Character customization (future, sketch only)

Appearance genes → sprite/form selection, name plate, portrait framing.
Explicitly out of scope until WP5–WP8 ship; noted so the schema
(`appearance_gene`) isn't painted into a corner.

---

## Order & dependencies

```
WP0 (passive catalog v2)
  ├─ A (101-passive data + interpreter) ─► B (budget/equip model)
  ├─ C (journal selection UI)            ├─ D (pool rewrite → Thomas review)
  └─ E (pricing + harness) ──────────────┴─► WP1 registry prices final roster
                                                 │
WP1 (registry) ──► WP2 (harness) ──► WP3 (engine v2) ──► WP4 (loadout model)
                                                              │
                                        WP5 (composer UI) ◄───┤
                                              │               │
                                        WP6 (battle menu) ◄───┘
WP7 (star recal)  — needs WP2; pairs with WP8 timing
WP8 (DoT live)    — needs WP2; flag-gated; report to Thomas
WP9 (passives live) — needs WP0 + WP1 + WP2
WP10 (stats + character customization screen) — needs WP4; trainer passives reuse WP0 interpreter
WP11 (future)     — after WP5–WP8
```

Suggested approval order: **WP0-A/B → WP1 → WP2 → WP3 → WP4 → WP5 → WP6**,
with WP0-C/D/E interleaving as desired, then decide WP7/WP8/WP9 sequencing
from the harness reports. WP5 is the first visibly-player-facing piece; if
you want to see something in the browser sooner, WP5 can be pulled forward
with WP3's build↔move conversion stubbed to the current composer fields.

## Standing decisions needed from Thomas

1. WP1 status-tier values: derive from DoT integrals (proposed) or hand-set
   round numbers first, derive later?
2. WP7 pairing list: approve the science rationale table before recal.
3. WP8: confirm DoT-live lands flag-off with a report, not default-on.
4. WP5 scope check: is the journal the right home for the composer, or
   should it move into the battle screen directly?