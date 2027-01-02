# WP5 — Composer UI (implementation plan)

Master spec: `docs/V3-IMPLEMENTATION-PLAN.md` §WP5 (line ~163). Queue item 5
(est 5–6h). **Goal:** the customization menu — click a pillar, build anything,
see the math live.

**Acceptance (master plan):** web typecheck; manual pass at 390×844 and
1440×900; keyboard and pointer; composing a move, saving, and seeing it in
battle (with WP4); console clean; reduced-motion respected on the preview
graph.

**Risk:** medium-large UI surface; no engine risk (all pure fns already
tested).

---

## Recon (2027-01-02, factory run)

- `apps/web/src/game/expedition/`: `Expedition.tsx` (645 lines — modal host;
  `data.roster: Companion[]`, `data.loadouts?: ExpeditionLoadoutView[]`
  parallel arrays; `AbilityComposer` opened per-unit at line 151),
  `AbilityComposer.tsx` (183 — OLD v2 MoveInstance draft UI, sends
  `{ t: "compose", index, slot, move: MoveInstance }`; no point-buy yet),
  `Loadout.tsx` (294 — E11 custom loadout editor, sends `t: "loadout"`).
- Web test setup: `node --import tsx --test src/game/expedition/
  *.test.mts` (3 files today: trainingRespec, wetnessJournal, dualJournal).
  No DOM testing — pure logic must live in `.ts` modules, tests only touch
  those.
- Host compose contract (`apps/gameserver/src/composer.ts`, WP3 `c4a7646`):
  draft with `point_buy: PointBuyInput` (or flat `stress_per_turn`) →
  `priceAbilityBuild` validation → MoveInstance + `composer` carrier. UI must
  send `{ point_buy: spec, frame_id, primary_affinity, secondary_affinity,
  blend_eta, kinetic_share, base_power?, accuracy?, pierce?, ...shares }`.
- `PointBuyInput` (`packages/combat/src/composer/pointBuy.ts:124`):
  stress_per_turn, curve (DotCurveShape = decay|ramp|oscillate|threshold),
  kinetic_share, omega?, pierce?, statuses? (≤2: {status_id, tier 1-3}),
  specials? (≤2: {rider_id, level 1-2}), drawbacks? (extra_cooldown,
  self_recoil, accuracy_give_up, telegraph), kernel?.
  `PointBuyBreakdown`: gross/refunds/refund_capped/total/budget/ok/errors —
  the live readout feed.
- `dotSamples(kernel, subticks)` (`packages/combat/src/kernels/dot.ts:119`) —
  the live DoT preview graph source.
- Data registries for pickers: `packages/data/json/frames.json` (via `frames`
  export + `getFrame`), `affinity_chart_chart0.json` (star edges),
  `status_conditions.json` (12 statuses; effect preview), `balance_values.json`
  (specials section: id → { base, level2_mult }), `getBudget()` (ability_cap).
- **Gap:** the journal payload exposes neither `loadoutV3` nor composed moves
  — `Journal` (protocol expedition.ts:110) has `loadouts?:
  ExpeditionLoadoutView[]` (E11 book view) only. The pillar UI needs owned
  moves + current slots → Step 1 extends the contract.

## Design (LOCKED after Step 1)

Two new parallel arrays on `Journal` (additive, old clients ignore):
- `loadoutV3s?: (PillarLoadout | null)[]` — per roster index.
- `ownedMoves?: { move_id: string; title: string; kind: string;
  carrier?: boolean }[]` — per roster index; composed ∪ book-entry moves;
  `carrier: true` when a WP3 point_buy snapshot exists (UI shows live cost).

Host `journal()` fills both from `identity.loadoutV3` +
`identity.composed` + `loadouts[companionLoadoutKey(unit)]`.

UI structure (all under `apps/web/src/game/expedition/`):
- `starChart.ts` — PURE: 12-node ring geometry, strength/weakness edge lookup
  from the affinity chart, deterministic argmax/argmin projection (ties by
  axis order), inner-coupling chords. No React.
- `curvePreview.ts` — PURE: `PointBuyInput` + kernel params → `dotSamples` →
  SVG polyline path + threshold bars. No React.
- `PillarLoadout.tsx` — pillar submenu component: Strike/Guard/Status buttons,
  4 slot cards each (assembled name + cost when carrier known), equip picker
  from `ownedMoves`, unequip; sends `{ t: "loadout_v3", index, pillar, slot,
  move_id }`. Host notices surface via existing notice stream.
- `PointBuyComposer.tsx` — replaces AbilityComposer's panels (file kept as the
  modal wrapper so Expedition.tsx import churn stays minimal): frame seed
  picker, physical/special slider, ω 3-way, pierce, element primary/secondary
  + blend η, curve shape + params + live DoT SVG, status builder (≤2, tier
  1-3, effect text from status_conditions), specials (≤2 from balance_values
  specials), drawback toggles + refund readout, live point-buy readout
  (gross/refunds/total/remaining, red when over), live auto-name; Save sends
  the compose draft above.
- `GiantStar.tsx` — SVG component over `starChart.ts`; 12-node ring, selected
  element's edges highlighted, argmax/argmin projection, faint chords;
  `prefers-reduced-motion` respected (no transition/animation at all).

## Steps

- [x] **Step 1 — recon** (above).
- [x] **Step 2 — journal contract + host** — DONE 2027-01-02 `8184375`
      (gameserver 485/483 D4-exact; test: carrier flag + book moves +
      pillar round-trip). Protocol `Journal.loadoutV3s` +
      `ownedMoves`; host `journal()` fills them; gameserver test asserts both
      arrays appear for a composed + pillar-equipped companion; gate:
      gameserver suite D4-exact + protocol build.
- [x] **Step 3 — pure chart/curve modules + tests** — DONE 2027-01-02
      `77179f2` (web 23/23, typecheck 0; chart range 0..2 with nullify 0).
      `starChart.ts`,
      `curvePreview.ts`; new `pillarChart.test.mts` (ring geometry 12 nodes;
      edge lookup both directions; argmax/argmin tie-break; dotSamples path
      monotone/finite; threshold bars); add to package.json test list.
- [ ] **Step 4 — PillarLoadout.tsx**: pillar submenu wired to `loadout_v3`
      intents + journal arrays; equip picker lists ownedMoves with pillar
      membership; slot cards show title + cost.
- [ ] **Step 5 — PointBuyComposer.tsx**: full editor per design; live
      breakdown via `priceAbilityBuild` (imported from @wildloom/combat — web
      already imports combat); compose draft assembly; reduced-motion on the
      DoT graph; keyboard-operable (native inputs/buttons only).
- [ ] **Step 6 — GiantStar.tsx**: star SVG above the editor; edges + projection
      + chords; shared with journal card (small variant) for reuse in WP6/7.
- [ ] **Step 7 — gates + close**: web tests + `pnpm --filter ./apps/web
      build`-clean typecheck; gameserver suite if Step 2 touched host; manual
      checklist noted in commit (390×844/1440×900 layout via responsive CSS,
      keyboard path audit); TIMING rows; Discord ping; tick this doc.