# Passive Rework v3 — Catalog First, Amplifiers & Chains (replaces v1 and v2)

December 31, 2026 · WP0 in [V3-IMPLEMENTATION-PLAN.md](V3-IMPLEMENTATION-PLAN.md).
Status: **approved by Thomas 2026-12-31; WP0-A/B/C/D/E built and tested.**
v3 adds, per Thomas:
amplifier passives that multiply other passives, chain/synergy passives that
link builds together, hybrid delivery curves, a stage-3 Legend tier, and a
**5-slot** equipment model (0–6 range: 5 default, Boundless 6, respec 0).

**WP0-D legacy drop done (2026-12-31):** the retired 18-sixteen are gone from
`passives.json` (Thomas: "drop the 16 now"). Registry is now **174 entries**
(171 catalog + 3 successors added to keep effect coverage: `ct_counter`
negate-once, `ac_discharge` threshold discharge, `ct_grit` on-damage buff —
successors to destructive_interference / arc_discharge / work_hardening).
`rollPassives` now filters pool ids to known catalog entries, so spawns stay
passive-less until the pool rewrite lands (no default passives — Thomas:
"no default settings the abilities spawn with, even the passives"). Stats
already roll on a normal/bell curve (`normalSample` in `rollCoreStats`).
Combat suite 98 pass + 1 todo; species 5 pass; gameserver test-passives 6/6;
data/combat/species/gameserver typechecks pass.

**WP0-D pool rewrite done (2026-12-31):** Thomas approved the drafted table
("sounds good, go ahead"), so `species_catalog.json` now carries the
theme-fitted pools — 3 combat-only ids per species for all 100 species (no
world/legend/domination in wild pools; `docs/WP0-D-POOL-TABLE.md` is the
reference). A pool-validation test in `packages/species/test/spawn.test.ts`
fails the suite if any pool id leaves the catalog or a capstone family leaks
in. Species suite 7 pass; combat 98+1 todo; gameserver test-passives 6/6;
data/species/gameserver typechecks pass. Wild/classic spawns now roll real
catalog passives per stage (1/2/3 from the pool).

**WP0-E done (2026-12-31):** passive magnitude pricing + AI-vs-AI diagnostic.
Thomas's calls: balance is judged by **magnitude** (effect sizes), fine-tuned
by hand, with **Elo** handling the player side — so **no win-rate bar/linter
gate**. Scope = passives; wild-spawn/grind loop untouched; no apex tier.
- `packages/data/json/balance_values.json` (new): `reference` anchors +
  `magnitude_model` + `status_model` (hand-tuned) and DERIVED `status_bases`
  (12) + `passives` (174 magnitudes). Stress-mapped kinds scale off the
  reference block; the rest use per-unit coefficients; conditional effects are
  discounted by focus/trigger shares.
- `tools/derive-passive-values.mts` (new) + root `balance:derive` script:
  recomputes the derived sections from passives/status source data and prints
  a review table. Magnitudes span ~0.5 (minor chains) to ~39 (lg_apex).
- `packages/data/src/balanceValues.ts` (new) + index export: typed read-only
  accessors with load-time validation.
- `apps/gameserver/balance-passives.mts` (new): AI-vs-AI diagnostic — seeded
  random-spawn 1v1 battles (bell-curve teams + random catalog passives, the
  "random player spawn" shape) with LIVE_PASSIVES on; reports pacing + which
  passives correlate with wins. **Diagnostic only — gates nothing.** First run
  (600 seeds): median 9 turns, 33% draw, over-performers sx_fallout/ga_edge/
  cy_edge, under sm_dispel/cv_flash — tuning candidates, not verdicts.
- `packages/combat/test/balance.test.ts` (new): registry drift guard — every
  catalog passive has a finite magnitude, all 12 statuses priced, world perks
  at 0. Combat suite 102 pass + 1 todo; data/combat/gameserver typechecks pass.
- `EXPEDITION_PASSIVES_LIVE` still default off; the flip is Thomas's manual
  call after reviewing the diagnostic.

**WP0-C done (2026-12-31):** journal passive selection UI.
- New `apps/web/src/game/expedition/PassiveSpecEditor.tsx`: equipped bar with
  removable chips + N/cap slot counter (client mirror of the host rule:
  5 + Boundless `slot_add`), family filter select, full non-legacy catalog
  list with Equip/Remove toggles, one-line effect text (`describeEffect`
  covers all 47 effect kinds + condition rendering), greyed non-binding cost
  hints, physics notes in `<details>`, "slots full" notice, explicit
  Save picks / Respec / Close footer. Keyboard-operable (native buttons,
  aria-pressed/labels, role=status slot counter).
- `Expedition.tsx` FieldGuide: "Passives · N/5" button per roster entry +
  "Passive specs" modal, same pattern as Loadout/Training/Composer.
- Verification: web `tsc --noEmit` pass; `next build` compiled + typechecked
  + linted + collected page data + generated all 12 static pages (the only
  failure is the final standalone-packaging symlink step — Windows EPERM,
  environmental, pre-existing). Browser smoke (equip → save → count updates;
  wild picks changeable) not yet run — needs the live stack.

**WP0-A done (2026-12-31):** `packages/data/json/passives.json` (187 entries,
validated at import), `packages/data/src/passives.ts` (loader + validator:
hooks/families/effect kinds/condition keys, amplifier-recursion rejection),
`packages/combat/src/passives.ts` rewritten as the single data-driven
interpreter (same battle API v2Battle uses; channel axis routing,
once-per-turn chains, same-family-adds/families-multiply stacking, amplifier
scaling with `requires` gates), `passiveStatMods` wired into
`effective_stats.ts`, and `packages/combat/test/passives.test.ts` (42 tests:
legacy parity, validator, stacking, amps, chains, stacks, slots, stat/world).
Combat suite 112 pass + 1 todo; all six packages typecheck; gameserver
battle failures unchanged from baseline (10 pre-existing).

**WP0-B done (2026-12-31):** equipment model + save fields + host validation +
battle wiring.
- `Identity.passives?: string[]` (explicit `[]` = respec to none; absent =
  spawn-roll default); survives save validation/serialize/clone; journal
  `inspect` exposes picks (`Companion.passives?`).
- Protocol intent `{ t: "passives"; index; ids }`; host handler validates via
  new `apps/gameserver/src/passiveLoadout.ts` (catalog membership, retired
  legacy ids rejected, no duplicates, flat 5-slot cap + Boundless slot_add;
  free respec = new list). Player picks come from the **full non-legacy
  catalog** — species pools govern wild rolls only (Thomas: "make almost
  anything").
- Wild captures materialize deterministic random picks at recruitment
  (`rolledWildPassives(seed, stage)` — 2/3/4 by stage, world/legend excluded)
  → wild-caught creatures spawn random but are fully changeable.
- `v2Battle`: identity picks override the spawn roll; per-side passive flags
  (solo/vs_wild/vs_trainer/switched_in/used_setup/blocked/first_hit/
  target_guarding/ko_count/last_element), stack sync per `per` key, target +
  self impulses applied, `damage_flat` added, general impulse scaling
  (replaces the fracture-only path), accuracy scaled by evasion mods,
  `damage_mult` now actually applied to loss, priority-ordered strikes.
  All behind `LIVE_PASSIVES` (default off) — with the flag off the resolved
  move/HP math is byte-identical to before.
- `apps/gameserver/test-passives.mts` (6 tests: validation, Boundless cap,
  wild-roll determinism, save migration both ways, inspect, end-to-end
  negation wiring). Added to the package test script. Full gameserver suite:
  400 pass / 24 fail — **identical failure set to the stashed baseline**
  (394/418), zero regressions; protocol/gameserver/web typechecks pass.

**Flagged finding (pre-dates WP0-B, E16-era):** `v2Battle.applyHit` assigns
defender HP from a pre-arcade snapshot (`before2 - loss`), so a landing V2
contact **overwrites** the arcade layer's strike damage — and a V2 miss
erases it too (loss 0). Negation (early return) leaves the arcade damage
intact, which is why negated strikes can deal *more* total damage. Not
silently changed here: it's balance- and replay-affecting. Belongs with the
WP8 DoT-live work + a replay-contract review.

## Vision

The player should be able to build **any character from any video game** by
tuning stats and specs: the mage, the tank, the sniper, the berserker, the
healer, the crit assassin. Passives are the spec layer — simple, readable,
basic effects ("+10% Thermal damage", "+flat physical damage", "+resistance
to Cryo") that the player mixes and matches within a budget. Every passive
gets an initial registry value, is measured by the balance harness, and is
balanced before it goes live. A dedicated character-customization screen
(creature **and** trainer) comes later; the selection UI ships earlier in
the journal.

Design rules:
- **Basic and readable.** One line of effect text per passive. Flat or
  single-percentage effects; amplifiers and chains follow the same rule
  (one trigger, one effect, no compound exceptions).
- **Data, not code.** Every passive is a JSON entry interpreted by one small
  generic engine. Tuning = editing numbers.
- **Balanced by construction.** Each passive has a registry point cost and a
  harness-measured impact; nothing ships unpriced. Stack caps and the
  no-amplifier-recursion rule keep 5-passive chains bounded.

## The catalog — 171 passives in 12 families

All numbers are initial values, registry-tunable. IDs are stable slugs.

### Family 1 — Elemental (12 affinities × 3 = 36)

Per affinity: **Edge** (offense), **Ward** (defense), **Flow** (support —
your moves of that element push its signature accumulator or utility).

| ID | Name | Effect |
|---|---|---|
| th_edge | Ember Edge | +10% Thermal damage |
| th_ward | Heat Ward | +10% resistance to Thermal damage |
| th_flow | Combustion Flow | Thermal hits add +0.05 heat_load to the target |
| cy_edge | Frost Edge | +10% Cryo damage |
| cy_ward | Rime Ward | +10% resistance to Cryo damage |
| cy_flow | Chill Flow | Cryo hits add +0.05 cryo_load to the target |
| aq_edge | Tide Edge | +10% Aqueous damage |
| aq_ward | Brine Ward | +10% resistance to Aqueous damage |
| aq_flow | Soak Flow | Aqueous hits add +0.05 wetness to the target |
| ga_edge | Storm Edge | +10% Galvanic damage |
| ga_ward | Ground Ward | +10% resistance to Galvanic damage |
| ga_flow | Static Flow | Galvanic hits add +0.05 charge_buildup |
| mi_edge | Granite Edge | +10% Mineral damage |
| mi_ward | Quartz Ward | +10% resistance to Mineral damage |
| mi_flow | Fracture Flow | Mineral hits add +0.05 fracture |
| fl_edge | Thorn Edge | +10% Flora damage |
| fl_ward | Bark Ward | +10% resistance to Flora damage |
| fl_flow | Bloom Flow | Flora hits add +0.05 bio_resonance |
| ae_edge | Zephyr Edge | +10% Aero damage |
| ae_ward | Feather Ward | +10% resistance to Aero damage |
| ae_flow | Dust Veil | Aero hits grant +4% evasion (stacks 3, 1 turn each) |
| lu_edge | Radiant Edge | +10% Luminous damage |
| lu_ward | Prism Ward | +10% resistance to Luminous damage |
| lu_flow | Glare Flow | Luminous hits reduce target precision by 5 (1 turn) |
| vo_edge | Void Edge | +10% Void damage |
| vo_ward | Shade Ward | +10% resistance to Void damage |
| vo_flow | Dread Flow | Void hits reduce target initiative by 6 (1 turn) |
| so_edge | Sonic Edge | +10% Sonic damage |
| so_ward | Resonant Ward | +10% resistance to Sonic damage |
| so_flow | Shatter Flow | Sonic hits add +0.05 sonic_stress |
| cr_edge | Acid Edge | +10% Corrosive damage |
| cr_ward | Etch Ward | +10% resistance to Corrosive damage |
| cr_flow | Caustic Flow | Corrosive hits add +0.05 corrosion |
| pl_edge | Plasma Edge | +10% Plasmic damage |
| pl_ward | Containment Ward | +10% resistance to Plasmic damage |
| pl_flow | Ion Flow | Plasmic hits add +0.05 ionization |

### Family 2 — Core stats (9 stats × 2 = 18)

| ID | Name | Effect |
|---|---|---|
| st_vitality | Vitality | +8% max stamina (S_max) |
| st_endless | Endless | Regenerate +1% S_max per turn while below 50% HP |
| po_might | Might | +4 flat physical damage per hit |
| po_brute | Brute Force | +8% physical damage |
| pm_iron | Iron Skin | +8% physical mitigation |
| pm_guard | Guard Up | +10% guard coverage on blocked hits |
| so_focus | Focus | +4 flat special damage per hit |
| so_arcane | Arcane Mastery | +8% special damage |
| sm_veil | Spellveil | +8% special mitigation |
| sm_dispel | Dispel | Incoming statuses on you last 1 fewer turn (min 1) |
| in_swift | Swiftness | +6 initiative |
| in_quick | Quick Draw | +10% damage on your first hit each battle |
| pr_keen | Keen Eye | +6 precision |
| pr_tracker | Tracker | +8% damage against targets with an active status |
| rc_rapid | Rapid Mend | +10% recovery (accumulators decay faster) |
| rc_limp | Limp Along | Regenerate +1% S_max per turn while below 30% HP |
| cp_conduit | Conduit | +10% accumulator impulse you deal |
| cp_overclock | Overclock | +12% accumulator impulse you deal, +5% self recoil |

### Family 3 — Modality (3 × 2 = 6)

| ID | Name | Effect |
|---|---|---|
| md_skull | Skullcracker | +10% concussive damage |
| md_conc | Concussionist | Concussive hits add +0.05 concussion |
| md_lance | Impaler | +10% piercing damage |
| md_point | Lance Point | +0.08 pierce on all your moves |
| md_flay | Flayer | +10% slashing damage |
| md_gash | Gasher | Slashing hits add +0.05 laceration |

### Family 4 — Accumulators not covered by elements (3)

| ID | Name | Effect |
|---|---|---|
| ac_knock | Knockabout | +15% concussion impulse you deal |
| ac_magnet | Magnetizer | +15% magnetic_flux impulse you deal |
| ac_press | Compressor | +15% compression impulse you deal |

(Note: laceration is covered by Gasher; heat/cryo/wetness/charge/fracture/
bio/radiation/compression/sonic/corrosion/ionization by the Flow passives.)

### Family 5 — Status specialists (12 statuses × 1 = 12)

One per status: when **you** apply it, it bites harder.

| ID | Name | Effect |
|---|---|---|
| sx_burn | Deep Burns | Your seared DoT +50% |
| sx_cold | Cold Snap | Your hypothermic stat mods +10% stronger |
| sx_zero | Absolute Zero | Your frozen lasts +1 turn |
| sx_flood | Flood | Your waterlogged incoming mods +0.1 stronger |
| sx_nerve | Nerve Lock | Paralyzed fail chance +10% |
| sx_bone | Bone Breaker | Fractured mitigation shred +5% stronger |
| sx_brain | Brain Shake | Concussed precision mod −5 more |
| sx_blood | Bloodletter | Your bleeding DoT +50% |
| sx_rust | Rust | Corroded mitigation shred +5% stronger |
| sx_fallout | Fallout | Your irradiated DoT +50% |
| sx_deaf | Deaf Blow | Deafened outgoing nullification lasts +1 turn |
| sx_charge | Charged Hit | Ionized charge trickle +0.005/subtick |

### Family 6 — Delivery curves (4 shapes × 2 = 8)

| ID | Name | Effect |
|---|---|---|
| cv_flash | Flash Powder | Your decay-curve moves deliver +10% stress |
| cv_linger | Lingering Fade | Your decay curves run +0.25 turns longer |
| cv_slow | Slow Burn | Your ramp-curve moves deliver +10% stress |
| cv_peak | Late Peak | Your ramp curves peak 0.2 turns later, +10% at peak |
| cv_shock | Shock Rhythm | Your oscillate-curve moves deliver +12% stress |
| cv_spasm | Spasm Master | Your oscillate amplitude +15% |
| cv_press | Pressure Point | Threshold bars trigger at 90% of their mark |
| cv_bar | Bar Breaker | Your threshold moves deliver +10% stress |

### Family 7 — Situational (12)

| ID | Name | Effect |
|---|---|---|
| ct_first | First Strike | +1 priority tier on your first move each battle |
| ct_last | Last Stand | +15% damage and +10% mitigation below 25% HP |
| ct_hunt | Hunter | +12% damage against targets at full HP |
| ct_exec | Executioner | +15% damage against targets below 30% HP |
| ct_giant | Giant Slayer | +10% damage against higher-level targets |
| ct_momentum | Momentum | +4% damage per consecutive hit (max 5 stacks; resets on Guard) |
| ct_adren | Adrenaline | +10% initiative and +5% damage below 50% HP |
| ct_jugg | Juggernaut | −10% initiative, +10% both mitigations |
| ct_glass | Glass Cannon | +15% damage, −10% both mitigations |
| ct_fortune | Fortune | +6% crit chance |
| ct_versatile | Versatile | +4% damage of every kind |
| ct_solo | Lone Wolf | +10% damage and mitigation when no ally is KO'd... (solo duels: always on in 1v1) |

### Family 8 — Utility (6)

| ID | Name | Effect |
|---|---|---|
| ut_scholar | Scholar | +10% XP from battles |
| ut_tactic | Tactician | −20% cooldowns on your moves (min 1 turn) |
| ut_scav | Scavenger | +2 bonus marks when you KO a wild creature |
| ut_adapt | Adaptive | +6% resistance to the last element that damaged you |
| ut_focus2 | Focus Fire | +8% accuracy against statused targets |
| ut_resil | Resilient | +0.1 to all your status resistances |

### Family 8b — World & journey (6) — non-combat customization

| ID | Name | Effect |
|---|---|---|
| ut_trail | Trailblazer | +10% movement speed in the overworld |
| ut_forage | Forager | +10% gathering yield |
| ut_garden | Green Thumb | Homestead plants grow +10% faster |
| ut_luck | Lucky Find | +5% rare-encounter chance |
| ut_nav | Navigator | Journal map reveals 1 extra tile per region |
| ut_mentor | Mentor | +10% XP for newly recruited creatures |

### Family 9 — Amplifiers (16) — multiply other passives

Thomas's ask: passives that boost base ability categories **and multiply
other passive effects**. Rule: **amplifiers never amplify other
amplifiers** (no recursion — keeps stacking bounded).

| ID | Name | Effect |
|---|---|---|
| amp_phys | Warrior's Focus | +10% all physical damage |
| amp_spec | Mage's Focus | +10% all special damage |
| amp_elem | Elemental Aptitude | +5% all elemental damage |
| amp_status | Afflictor | Statuses you apply are +15% stronger |
| amp_curve | Delivery Focus | Your curve delivery +10% |
| amp_accum | Conduit Master | Accumulator impulses you deal +10% |
| amp_cond | Opportunist | Situational passives +25% stronger |
| amp_util | Resourceful | Utility passives +25% stronger |
| amp_stat | Body Mastery | Stat passives +20% stronger |
| amp_chain | Link Master | Chain passives +30% stronger |
| amp_amp | **Passive Amplifier** | All passive damage bonuses +10% |
| amp_regen | Second Wind | Regen/recovery effects +25% stronger |
| amp_guard | Bulwark Doctrine | Guard/mitigation passives +20% stronger |
| amp_dot | Lingering Doom | Your DoT effects +20% stronger |
| amp_wild | Hunter's Instinct | +10% damage vs wild creatures |
| amp_duel | Duelist's Creed | +10% damage vs trainer creatures |

### Family 10 — Chains (24) — synergy triggers that link builds

Rule: a chain triggers **at most once per turn** (Kill Chain counts KOs).

| ID | Name | Effect |
|---|---|---|
| ch_status_start | Combo Starter | +10% damage if the target has a status you applied |
| ch_status_stack | Overload | +5% damage per status on the target (max 3) |
| ch_elem_chain | Elemental Chain | +15% on your next hit if it's a different element than your last |
| ch_heat_ignite | Ignite | +10% damage for 2 turns when target heat_load crosses 0.5 |
| ch_wet_conduct | Conductive | +20% Galvanic damage vs wet targets |
| ch_fracture_window | Shatter Window | +20% damage vs fractured targets |
| ch_bleed_stalk | Bloodhound | +10% damage vs bleeding targets |
| ch_corrode_etch | Etch Deep | +15% damage vs corroded targets |
| ch_charge_overload | Overcharge | +15% damage while charge_buildup > 0.6 |
| ch_sonic_resonance | Resonant Cascade | Each consecutive Sonic hit +8% (max 3) |
| ch_void_sink | Void Sink | +15% damage vs targets with compression > 0.4 |
| ch_bio_bloom | Overgrowth | Flora hits vs bio_resonance targets apply +0.03 bio |
| ch_ion_storm | Ion Storm | +10% damage vs ionized targets |
| ch_guard_break | Guard Break | +20% damage vs guarding targets |
| ch_setup_payoff | Prepared Strike | +15% damage after you used Setup |
| ch_switch_pressure | Pressure Shift | +10% damage for 1 turn after switching in |
| ch_kill_chain | Kill Chain | +10% damage per KO this battle (max 3) |
| ch_first_blood | First Blood | +12% damage on your first landed hit |
| ch_counter_chain | Riposte Chain | +10% damage for 1 turn after you block a hit |
| ch_low_hp_chain | Bloodlust | +4% damage per 10% HP missing (max 40%) |
| ch_multi_hit | Flurry Master | +6% damage per hit beyond the first in a multi-hit move |
| ch_dot_synergy | Lingering Pain | Your DoT ticks +10% stronger |
| ch_amp_synergy | Linked Specs | +2% damage per other equipped passive from a different family (max 10%) |
| ch_family_focus | Specialist | +8% damage if 3+ equipped passives share a family |

### Family 11 — Elemental Domination (12) — advanced per-affinity

One per affinity: deepens that element's signature system.

| ID | Name | Effect |
|---|---|---|
| dom_th | Thermal Domination | Heat application +50%; your seared lasts +1 turn |
| dom_cy | Cryo Domination | Cryo application +50%; your frozen lasts +1 turn |
| dom_aq | Aqueous Domination | Wetness application +50%; your waterlogged +0.1 stronger |
| dom_ga | Galvanic Domination | Charge application +50%; paralyzed fail +10% |
| dom_mi | Mineral Domination | Fracture application +50%; your fractured shred +5% |
| dom_fl | Flora Domination | Bio application +50%; +1%/turn regen |
| dom_ae | Aero Domination | Your evasion stacks +2% each |
| dom_lu | Luminous Domination | Radiation application +50%; your glare −2 precision more |
| dom_vo | Void Domination | Compression application +50%; your dread −2 initiative more |
| dom_so | Sonic Domination | Sonic application +50%; your shatter +20% stronger |
| dom_cr | Corrosive Domination | Corrosion application +50%; your rust +5% stronger |
| dom_pl | Plasmic Domination | Ionization application +50%; your ion trickle +0.002 |

### Family 12 — Legends (12) — stage-3 capstones

| ID | Name | Effect |
|---|---|---|
| lg_phoenix | Second Life | Once per battle: survive a fatal hit at 15% HP |
| lg_overdrive | Overdrive | Below 20% HP: +25% all damage |
| lg_bulwark | Absolute Bulwark | Below 20% HP: +25% all mitigation |
| lg_harmony | Elemental Harmony | +6% all elemental damage and +6% all resistances |
| lg_sovereign | Status Sovereign | Your statuses can't be cured except by duration |
| lg_chain_sage | Chain Sage | Chain passives +30% stronger for you |
| lg_amp_sage | Amplified | Your Passive Amplifier effects are doubled |
| lg_swift | Swift Judgment | Always act first on turn 1 (priority +2) |
| lg_untouchable | Untouchable | First hit each battle deals 0 damage to you |
| lg_apex | Apex Predator | +20% damage vs wild, +10% vs trainers |
| lg_enlightened | Enlightened | +25% XP and +25% marks |
| lg_boundless | Boundless | **+1 passive slot (6 total)** |

**Total: 36 + 18 + 6 + 3 + 12 + 8 + 12 + 6 + 6 + 16 + 24 + 12 + 12 = 171.**
Growth path past 200: second-tier Edges/Wards per affinity (+24) and
trainer-side passives (WP10) land here when the harness shows headroom.

## Equipment model (the "specs themself" part)

- **Every creature stacks 5 passives by default** (Thomas, 2026-12-31:
  flat 5, no stage ramp). The Legend `lg_boundless` raises the cap to 6.
  No duplicates. Room settings (WP0-G) can cap slots lower per server.
- Every passive still has a **point cost** in the WP1 registry (basics ~4–8,
  amplifiers/chains/legends ~10–16; derived from measured impact,
  hand-checked) — costs gate *which* passives fit the early slots and feed
  the balance engine, even after slots open.
- Stacking rules (the part that makes chains work):
  - **Amplifiers multiply other passives but never other amplifiers**
    (no recursion — bounded stacking).
  - **Chains trigger at most once per turn** (Kill Chain counts KOs).
  - Same-family damage bonuses add; different families multiply. This is
    what rewards mixed builds and makes `ch_family_focus`/`ch_amp_synergy`
    real choices instead of traps.
- Archetype examples now chain across families:
  - **Burn mage:** `th_edge + sx_burn + amp_dot + ch_heat_ignite +
    amp_status` — seared ticks harder, Ignite rewards the follow-up.
  - **Shatter tank:** `mi_flow + ch_fracture_window + pm_iron +
    amp_guard + ct_last` — fracture the target, then win the long fight.
  - **Flurry slasher:** `md_flay + ch_multi_hit + ct_momentum + amp_phys +
    pr_keen` — every extra cut stacks, precision keeps them landing.
  - **Utility traveler:** `ut_trail + ut_forage + ut_garden + ut_luck +
    ut_nav` — the explorer build, zero combat slots spent.
- Wild creatures keep seed-rolled passives within their slot count
  (unchanged behavior class); **player creatures choose** at any time,
  free respec (the E07/E08 ledger already refunds point spends).

## Engine (kept from v1 phase A — still required)

- `packages/data/json/passives.json`: one entry per passive —
  `{ display_name, family, hook, effect, physics_note, cost_hint }`.
- Closed hook vocabulary: `on_hit`, `on_contact`, `end_turn`,
  `threshold_cross`, `one_shot`, `aura`, `conditional`, **`chain`**
  (fires when another equipped passive's condition is met — the chain
  family), **`amp`** (scales other passives' effects — the amplifier
  family, never scales other `amp` entries).
- Closed effect vocabulary (all basic): `damage_mult`, `damage_flat`,
  `resist_mult`, `stat_flat`, `stat_pct`, `impulse_mult`, `decay_mult`,
  `status_amp`, `status_duration`, `curve_amp`, `curve_extend`,
  `accuracy_mod`, `evasion_add`, `regen_pct`, `crit_add`, `priority_add`,
  `cooldown_mult`, `xp_mult`, `marks_add`, `status_resist_add`,
  **`amp_family`** (multiply all passives of family F by X%),
  **`chain_trigger`** (condition → effect, once per turn),
  **`slot_add`** (legend slot expansion), **`stack_cap`** (per-chain
  stack limits like Momentum/Overload).
- Interpreter ordering is deterministic and registry-declared:
  stats → family passives → chains → amplifiers → legends. Amplifier
  recursion is rejected at load time (validator error if an `amp` entry
  targets the amplifier family).
- `packages/combat/src/passives.ts` becomes a generic interpreter over the
  registry; the current 16 hardcoded effects are migrated as data (their
  tests must pass) or retired into the new catalog where they overlap
  (e.g. old `thermal_inertia` ≈ `rc_rapid` + heat decay flavor).
- Old 16 IDs: **retired**, not renamed — species pools are rewritten anyway
  (v1 phase D), and keeping dead aliases invites drift. Pool rewrite maps
  every species to 3–5 new-catalog IDs fitting its morphology.

## Balance

- WP1 registry prices every passive (cost + expected-impact value).
- WP2 harness measures win-rate impact per passive in sims; linter flags
  drift >10% between priced and measured value, and any passive/pair above
  the 55% win-rate bar.
- `EXPEDITION_PASSIVES_LIVE` stays off until the harness report is clean.

## Build order (revised 2026-12-31 with Thomas's decisions)

1. **WP0-A** catalog data + interpreter — **done 2026-12-31** (187 entries,
   validator, interpreter, 42 tests; combat suite green; no regressions).
2. **WP0-B** equipment model: **flat 5 slots** (+1 via Boundless), save
   fields for **every owned creature including wild-caught ones** (wild
   picks spawn random but are fully changeable), host validation, free
   respec for any owned creature; battle-loop wiring for the flags/stacks/
   impulses the interpreter exposes.
3. **WP0-C** journal selection UI (pool list per species, effect text,
   cost, slot bar, family filters, respec) — keyboard + pointer,
   390×844 checked.
4. **WP0-D** species pool rewrite (100 rows, morphology-fit, 3–5 IDs from
   the new catalog) → Thomas review → **retire the old 16** (delete the
   legacy entries once no pool references them).
5. **WP0-E** pricing + harness pass (folds into WP1/WP2), including a
   stacking stress test: best-case 5-passive chains vs the 55% bar.
6. **WP0-F** trainer passives (Thomas: "sounds cool, like boost exp"):
   `owner` field in the schema (creature | trainer), trainer-level effects
   first (XP/marks/world boosts reuse the utility/world entries); the
   interpreter already handles them — only ownership + application points
   are new.
7. **WP0-G** room settings + pre-join adjustment (Thomas): level cap and
   slot cap chosen **at room creation** (host setting, persisted with the
   world); joining players get a **pre-join character adjustment step**
   (pick/adjust their creature's passives within the room's caps before
   entering). Protocol + host + UI; the largest remaining chunk — runs
   after WP0-B/C so the adjustment step reuses the selection UI.

## Acceptance

- [x] 171 passives exist as data; interpreter is the only behavior code.
- [x] Amplifier recursion and per-turn chain caps enforced + tested.
- [x] Old 16 retired or migrated with tests green; no dead aliases.
- [x] Player can equip/unequip within slot count; host validates; respec free.
- [ ] Every passive has registry cost + harness measurement before live.
- [x] Pool table reviewed by Thomas.
- [x] Typecheck + suites green at each step. (2027-01-01: all typechecks
  green; gameserver 427 pass + room-settings 8 pass, web 16 pass; sole
  exceptions are the 2 prisma tests blocked on Docker per D4 — environment,
  not code.)

## Decisions (locked 2026-12-31, Thomas)

1. **Slots:** flat **5 by default** (no stage ramp); Boundless → 6; room
   settings (WP0-G) can cap slots lower per server.
2. **Old 16:** **retired** at WP0-D — removed from species pools and
   deleted from the registry once nothing references them.
3. **Lone Wolf:** explained to Thomas 2026-12-31 (bonus for fighting
   alone; 1v1 duels are always solo so it is always on there). Keeping
   always-on-in-1v1 as the design intent unless he objects after the
   explanation; rework is a one-line JSON change if needed.
4. **Trainer passives:** **yes** — WP0-F; `owner` field (creature |
   trainer); XP/marks/world boosts first ("like boost exp").
5. **Catalog size:** 171 is the starting point; grow on demand — "enough
   to make a fully dynamic game where a player can create almost
   anything." No fixed ceiling.
6. **Wild-caught creatures:** fully respec-able like any owned creature —
   they spawn with random picks but every pick is changeable (WP0-B).
7. **Room creation:** host picks **level cap + slot cap** when creating
   the room; joining players get a **pre-join character adjustment step**
   within those caps (WP0-G).