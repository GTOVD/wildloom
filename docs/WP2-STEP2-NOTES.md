# WP2 Step 2 — Sim Pass: Interface Recon + Adapter Design

Recon done 2027-01-02 (factory run, session 35e812b2). Executable notes so the
step can be implemented cold after a context break. Plan: `WP2-PLAN.md` §3.

## Engine interfaces verified (apps/gameserver/src/arcadeBattle.ts)

- `buildTeam(seed, tag, level, names[], count)` → `Creature[]` (bell-curve
  stats, `subRng(seed, tag)` — deterministic).
- `createBattle(seed, p1Name, p1Team, p2Name, p2Team, rules?)` → `BattleState`.
- `resolveTurn(battle, a1In: ActionChoice, a2In: ActionChoice, options?)`.
  `ActionChoice = Action | { move, target?, custom?: CustomMoveMods, sealFallback? }`.
- `CustomMoveMods` = `{ move_id, title, liveAction, channel: "physical"|"elemental"|null,
  strikeScale, pierce, powerRatio, hit, guardScale, statusFamily? }`.
  `resolveStrike` consumes `attCustom.pierce` via
  `pierceA = maxHpFor(level) * (CUSTOM_PIERCE_SWING/100) * pierce * powerRatio`
  (line ~476) — this is the plan's "armor-bypass scalar on resolveHit".
- `aiChooseAction(b, side)`, `subRng(seed, tag)`, `typeMultiplier(att, def)`,
  `ELEMENTS`, `STATUS_FAMILY`, `OVERTIME_TURN = 40`, `refStat(l) = 10 + l`,
  `maxHpFor(l) = 30 + l*4`.
- `balance.mts` `play()` policy pattern: `subRng(b.seed, "balance-policy")`,
  mixed strike/guard/setup/switch; stall assert `b.turn < OVERTIME_TURN + 12`.
- `balance-passives.mts` pattern: `resolveV2Turn` needs Identity + biome +
  LIVE_PASSIVES env — NOT needed for WP2 (statuses/specials are priced-only).
  Use plain `createBattle` + `resolveTurn` with 1v1 teams.

## Registry

- `getBalanceReference()` → `{ battle_turns: 12, incoming_stress_per_turn: 40,
  s_max_reference: 100, ... }` — the 40 stress/turn anchor + 12-turn horizon.
- Registry `_version: 1` lives in `balance_values.json` but has NO exported
  accessor. **Add** `getRegistryVersion(): number` to
  `packages/data/src/balanceValues.ts` (+ re-export in `packages/data/src/index.ts`
  where the other balanceValues exports are re-exported). Additive only.

## Adapter design (one pure function + own unit test)

`adaptBuildToUnit(input: PointBuyInput, level: number): Creature`

1. **stress_per_turn → offense pool.** Engine damage ∝ offense/refStat(level).
   Scale so expected stress/turn vs a reference defender (registry anchor 40)
   matches the build: `pool = (input.stress_per_turn / ref.incoming_stress_per_turn)
   * refStat(level) * K` where K is a harness calibration constant
   (harness-module constant, NOT registry — same convention as PRICER_KNOBS).
   Calibrate K in the unit test: mean damage fraction vs reference defender at
   stress=40 should land near the engine's baseline strike fraction; pick K so
   a 40-stress build ≈ baseline L-level strike output. Test asserts monotonicity:
   stress 80 build deals ~2× the mean damage of stress 40 build (fixed seeds).
2. **kinetic_share → atk:spAtk split.** `atk = round(pool * wk)`,
   `spAtk = round(pool * (1 - wk))`, wk clamped 0..1. Defense stats stay at
   `refStat(level)` baseline (builds buy offense only this WP) — equal-defense
   1v1 keeps the win-rate signal about the offense axes.
3. **omega → D#-logged simplification.** Engine has no concussive/piercing/
   slashing axes; it has physical/special channels + guardType. Map:
   `piercingWeight = omega?.piercing ?? 0` shifts a slice of the pool from atk
   to spAtk: `atk = pool * (wk - piercingWeight * wk * (1 - wk))`... NO —
   keep it honest and simple: **omega is priced-only in the sim** (report marks
   it "priced, not simulated" alongside statuses/specials/drawbacks). Log D#
   in `wildloom/DECISIONS.md`: plan §3 lists omega under the physical/special
   mix, but the arcade engine has no ω axes; WP3 (rider effects) is the right
   home. kinetic_share alone drives the split.
4. **curve → D#-logged simplification.** `integrateTurn`/accumulator pipeline
   lives in v2Battle/expedition, not plain `resolveTurn` 1v1. For WP2 the
   curve's sim effect is its registry `curve_mult` already embedded in pricing
   (a decay build and a ramp build that cost the same deliver different
   stress). Report marks curve "priced (via curve_mult), delivery not
   simulated". Log D# together with omega. WP8 (DoT resolver) extends the
   adapter — exactly what the plan anticipated.
5. **pierce → custom-move pierce.** The harness policy issues strikes as
   `{ move: "strike", custom: { move_id: "wp2-sim", title: "WP2 Sim Strike",
   liveAction: "strike", channel: wk >= 0.5 ? "physical" : "elemental",
   strikeScale: 1, pierce: input.pierce ?? 0, powerRatio: 1, hit: 1,
   guardScale: 1 } }` so `resolveStrike` applies the real pierce swing.
   Guard/setup/switch stay plain Actions.
6. Creature fields: `element` — assigned round-robin over ELEMENTS by build
   index (deterministic; gives the element-pair spread the report needs);
   `statusFamily = STATUS_FAMILY[element]`; `hp = maxHp = maxHpFor(level)`;
   `talents` — zeroed (stats set directly); `guardType` — "ward" (equal
   def/spDef baseline); `statuses: []`.

## Matchups + report (per §3)

- Round-robin: each ordered pair (i,j), i≠j, plays `S` games (default 32,
  `--quick` 8), both seats (i as p1 and i as p2) — score = win + 0.5·draw,
  both seats combined per §3 "both seats".
- Battle seed: `subRng`-style deterministic hash of
  `(run_seed, i, j, k, seat)` → integer seed for `createBattle`. Never
  `Math.random`. One process, seeded end-to-end.
- Policy: mixed (strike/guard/setup/switch via `subRng(battleSeed, "policy")`)
  like balance.mts; strikes carry the custom mods from (5). Stall assert
  `turn < OVERTIME_TURN + 12` → count as draw if exceeded (harness must not
  crash the sweep; log count).
- Report `balance-v3.json`: `{ run_seed, games_per_pair, n_builds, level,
  registry_version: getRegistryVersion(), generated_at, per_build: [{ id,
  win_rate, median_turns, pick_dominance, priced_not_simulated: [...] }],
  pair_matrix: [[...]], element_pair_spread: {...} }`.
  `generated_at` EXCLUDED from determinism comparisons (tests strip it).
- Console tables printed next to (style of) existing balance scripts.
- CLI: `node --import tsx balance-v3-sim.mts [--quick] [--seed N] [--out path]`.
  Default out `balance-v3.json` (add to root `.gitignore` under "Generated
  balance reports" — line ~57 block).

## Tests (test-balance-v3-sim.mts, added to gameserver test list)

1. Adapter determinism: same input + level → identical Creature (deep equal).
2. Adapter monotonicity: stress 80 vs 40 → mean opening-strike damage fraction
   ≥ 1.7× (fixed seeds, N=64 resolveTurn strikes vs reference defender).
3. Pierce wiring: pierce 1.0 custom strike deals strictly more mean damage
   than pierce 0 at same pool (fixed seeds).
4. Mini-sweep determinism: `runSim({ seed: 7, builds: 4, games: 2, quick-ish })`
   twice → identical reports (strip generated_at).
5. Registry version accessor returns a number > 0.

## Gate

`pnpm --filter @wildloom/data typecheck` + `pnpm --filter @wildloom/gameserver
typecheck` clean; `tsx --test test-balance-v3-sim.mts` green w/ summary;
harness `--quick` run produces `balance-v3.json` end-to-end; same-seed twice
diff-clean (strip generated_at); commit+push; TIMING-LOG row; WP2-PLAN tick;
Discord ping.

## Status

- [ ] getRegistryVersion accessor (+ index re-export)
- [ ] balance-v3-sim.ts (adapter + sweep + report + CLI)
- [ ] test-balance-v3-sim.mts + package.json test-list entry
- [ ] .gitignore balance-v3.json
- [ ] D# entries (omega priced-only, curve priced-only) in DECISIONS.md
- [ ] gates green → commit + push + timing row + tick + ping