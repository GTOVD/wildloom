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

### Host validation (apps/gameserver/src/composer.ts — 80 lines)

Clamp-only today: `acceptComposedMove(identity, slot, raw)` clamps draft
fields to frame bands (kinetic/power/accuracy/pierce/eta), checks outcome
shares sum to 1.0, throws otherwise. WP3 replaces the clamp-only path for V3
drafts with calculator + registry validation (reject over-budget /
illegal-status with clear errors); legacy E10 clamping stays for the
beginner preset + E11 flow (regression-tested).

### Status payload mapping (round-trip core)

- `StatusPayload` (types/moves.ts:19): `{status_id, proc_chance, potency,
  duration}` — MoveInstance carries potency semantics.
- `PointBuyStatus` (pointBuy.ts:82): `{status_id, tier}` — tier only.
- **Tier semantics fix (spec):** tier = potency band — Lv.1 ≤0.33, Lv.2
  ≤0.66, Lv.3 >0.66. Canonical tier→potency representatives (band midpoints):
  t1→0.25, t2→0.50, t3→0.80. Round-trip is identity: tier→mid→tier (each mid
  lands in its band). `duration` from `status_conditions.json`
  `duration_turns`; `proc_chance` defaults 1.0 unless the draft carries it.
- `PointBuySpecial` `{rider_id, level 1..2}` — MoveInstance has NO specials
  field; candidates: `catalyst_id`/`combo_detonate`/`passive_hooks`. Recon
  in Step 3; if no clean 1:1 carrier, D-log the mapping chosen.

### MoveInstance outcome/kernel fields (types/moves.ts:64–90)

Outcome shares α/β/γ/φ/ψ (sum 1), `status_payloads`, `accumulator_impulses`,
`passive_hooks`, `infusion_coeffs`, `channel_duration?`, `ramp_eta?`,
reactive/catalyst/combo fields, `priority_tier`, `contact`, `tags`,
`patch_hash`. Kernel-adjacent: `channel_duration` ≈ DotKernel duration,
`ramp_eta` ≈ t0/ramp. Full DotKernel params have no MoveInstance carrier
today → conversion carries them via a typed extension or D-logs the lossy
fields (spec demands lossless for the point-buy subset).

### Already done by WP1/WP2 (don't rebuild)

- Registry-backed pricing, status cost = derived base × tier_mult, specials
  per rider with `_default` (D13), drawback refunds, cap — pointBuy.ts.
- `validateBalanceSections` exported for mutated-copy tests.
- Balance v3 harness (pricer/sim/lint) consumes PointBuyInput as-is.

## Steps

- [x] **Step 1 — Recon close-out** (2027-01-02): shapes + validation path +
      status mapping captured above. Open for Step 3: specials carrier in
      MoveInstance; DotKernel param carrier (channel_duration/ramp_eta
      partial).
- [x] **Step 2 — Extend PointBuyInput** DONE 2027-01-02 `a045ef2`:
      PointBuyKernel + validation (amplitude/gamma/omega/alphaMod/t0/delta/
      duration ranges, clear errors), carried not re-priced (D19-consistent);
      5 tests; combat 120 pass + 1 todo, typecheck clean. Original spec:
      with optional `kernel` params
      (DotKernel: amplitude, gamma, omega, alphaMod, phase, t0, delta,
      duration — nested to avoid the modality-ω collision). Pricing stays
      registry-driven and stable: `stress_per_turn` remains the priced area,
      curve_mult prices delivery by shape; kernel params are validated
      (shape matches `curve`, duration > 0, ranges) and carried — per-param
      kernel cost axes D-log as WP8/later (consistent with D19 priced-only).
      Tests: kernel validation errors, pricing unchanged for kernel-less
      inputs (byte-identical breakdowns).
- [x] **Step 3 — `buildToMoveInstance()` / `moveInstanceToBuild()`** DONE
      2027-01-02 `7c6a8b4`: composer carrier on MoveInstance (additive,
      old-save safe), lossless verbatim snapshot + derived status_payloads
      (band midpoints, registry durations), legacy fallback D-logged in this
      doc; `potencyToTier`/`tierToPotency` exported; 6 tests; combat 126 pass
      + 1 todo, types + gameserver typecheck clean. Original design spec:
      in packages/combat/src/composer/roundTrip.ts. DESIGN (recon 2027-01-02):
      protocol `parseExpeditionMove` is strict (`rejectUnknown`) but parses
      `ExpeditionMoveDraft` — a different type; MoveInstance lives in saves as
      plain JSON, so an optional additive field is safe (old saves → absent).
      - types/moves.ts: `MoveComposerCarrier { point_buy: { ...PointBuyInput
        mirror incl. kernel } }` + `MoveInstance.composer?: MoveComposerCarrier`
        (structural mirror — types can't import combat).
      - roundTrip.ts: `buildToMoveInstance(input, ctx)` — ctx supplies frame/
        category/power/accuracy/cooldown/affinities/outcome shares; composer
        snapshot = input verbatim (lossless); `status_payloads` derived from
        tiers (t1→0.25, t2→0.50, t3→0.80; duration from
        status_conditions.json `duration_turns`, proc_chance 1.0).
        `moveInstanceToBuild(move)` — composer snapshot deep-copied when
        present (build→move→build deepEqual identity); legacy moves without
        composer fall back to a best-effort input (curve "decay", stress from
        base_power band, potency→tier bands) — D-log the fallback defaults.
      - Exported helpers: `potencyToTier` / `tierToPotency` (Step 4 reuse).
      - Tests: round-trip deepEqual (full input incl. kernel/specials/
        drawbacks), payload derivation (seared t2 → potency 0.5, duration 4),
        band edges (0.33/0.34, 0.66/0.67), legacy fallback, determinism.
- [x] **Step 4 — Potency→tier band fix** DONE 2027-01-02 `35d38f3`:
      assembleName `statusSuffix` uses `potencyToTier` (was `round(p×3)`,
      wrong at 0.34/0.67); band-edge test (0.25/0.33/0.34/0.5/0.66/0.67/0.8);
      combat 127 pass + 1 todo.
- [x] **Step 5 — Host validation** DONE 2027-01-02 `c4a7646`:
      `acceptComposedMove` prices `draft.point_buy` (or flat spec) with
      `priceAbilityBuild`, rejects with `Composed move rejected: <errors>`;
      valid spec attaches the verbatim composer carrier + derived payloads
      (shared `statusPayloadsFromSpec`); legacy clamp path untouched.
      test-composer-v3.mts 6/6; gameserver 464/466 = exactly the 2 D4
      prisma fails (beginner preset + E11 flows regression-green).
- [x] **Step 6 — Gates + close** DONE 2027-01-02: full gate green —
      `pnpm -r typecheck` 0 errors, `pnpm -r lint` 0 problems; combat 127+1
      todo (12 files), gameserver 464/466 (D4), data 10, species 7, worldgen
      46, web 16/0; matchmaking/rating green in the WP2 gate run and
      unaffected (types-only additive change). WP3 milestone CLOSED.
      Master-plan acceptance: round-trip tests ✓ (deep-equal), host rejects
      over-budget + illegal-status with clear errors ✓, existing loadout
      tests pass ✓ (beginner preset untouched).