# WP3 — Point-buy engine v2: full knob set (implementation plan)

Master spec: `docs/V3-IMPLEMENTATION-PLAN.md` §WP3 (line 111). Approved in
queue (ACTIVE.md item 3, est 3–4h). Thomas approved continuation
2027-01-02: "WP2 close → WP3–5 → opinion-map → issues".

**Goal:** `priceAbilityBuild` accepts the *complete* V3 ability spec, and
composed `MoveInstance`s convert to/from it losslessly.

**Acceptance (master plan):** round-trip tests (build→move→build identical);
host rejects over-budget and illegal-status builds with clear errors; existing
loadout tests still pass (beginner preset untouched).

**Risk:** medium — touches the host compose path; keep beginner preset and E11
equip flow working throughout. No live behavior change without a gate.

---

## Recon (2027-01-02, factory run)

### Current `PointBuyInput` (packages/combat/src/composer/pointBuy.ts:104)

```ts
stress_per_turn, curve: DotCurveShape, kinetic_share,
omega?: { concussive, piercing, slashing },  // MODALITY simplex — NOT the kernel ω
pierce?, statuses?: PointBuyStatus[], specials?: PointBuySpecial[],
drawbacks?: PointBuyDrawbacks
```

**Missing vs spec:** full `DotKernel` params (amplitude, gamma, omega,
alphaMod, phase, t0, delta, duration). Name collision: `PointBuyInput.omega`
is the modality simplex; `DotKernel.omega` (packages/combat/src/kernels/dot.ts)
is the oscillation axis → nest kernel params as `kernel?: {...}` (no flat
collision, additive change, existing callers untouched).

### `MoveInstance` (packages/types/src/moves.ts:39)

move_id, frame_id, system_display_title, move_nickname?, category,
kinetic_share, strike_modalities, delivery_modalities, primary/secondary
affinity, blend_eta, affinity_weights?, base_power, accuracy,
cooldown_turns, pierce, … (remaining fields past line 64 TODO — statuses/
specials/kernel carrier TBD).

### Host validation (apps/gameserver/src/composer.ts)

TODO recon: current clamp-only path; replace with calculator + registry
validation per spec.

### Already done by WP1/WP2 (don't rebuild)

- Registry-backed pricing, status cost = derived base × tier_mult, specials
  per rider with `_default` (D13), drawback refunds, cap — pointBuy.ts.
- `validateBalanceSections` exported for mutated-copy tests.
- Balance v3 harness (pricer/sim/lint) consumes PointBuyInput as-is.

## Steps (draft — refine after remaining recon)

- [ ] **Step 1 — Recon close-out**: MoveInstance tail fields, host
      composer.ts validation path, CharacterBuildConfig current state,
      DotKernel param list, current tier semantics (potency→tier fix target:
      Lv.1 ≤0.33, Lv.2 ≤0.66, Lv.3 >0.66). Update this doc.
- [ ] **Step 2 — Extend PointBuyInput** with `kernel` params (additive,
      optional); price curve delivery multipliers already registry-driven —
      verify kernel params flow into stress cost or D-log the pricing rule.
- [ ] **Step 3 — `buildToMoveInstance()` / `moveInstanceToBuild()`** in
      packages/combat/src/composer/ — lossless, deterministic both directions.
- [ ] **Step 4 — Potency→tier band fix** so names, prices, effects agree.
- [ ] **Step 5 — Host validation**: composer.ts uses calculator + registry;
      clear errors for over-budget / illegal status; beginner preset + E11
      flow regression-tested.
- [ ] **Step 6 — Gates**: round-trip tests, host rejection tests, full
      gameserver + combat suites, typecheck, lint; commit per step; milestone
      close per factory rules.