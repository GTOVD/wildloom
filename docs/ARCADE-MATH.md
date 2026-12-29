# Live arcade battle math

`apps/gameserver/src/arcadeBattle.ts` owns team rolls, previews, strike plans,
turn resolution and the AI. `src/arcadePhysics.ts` owns the chart and material
proxies, and calls `pulseArea` from `@wildloom/combat`. The journal field lab
asks the host for those same values. The battle calculator asks the host for
a read-only `resolveStrike` forecast from sanitized public snapshots. These
are the calculations called by `resolveTurn`, not a separate simulator. The arcade rules use two kernels from
`@wildloom/combat`, not its full move resolver or its separate affinity chart.

## Reproduce

With workspace dependencies installed, from `apps/gameserver` (tested with Node 24):

```sh
node --import tsx --test test-battle.mts
node --import tsx --test test-dual-elements.mts
node --import tsx --test test-dual-lab.mts
node --import tsx balance.mts
node node_modules/typescript/bin/tsc --noEmit --target es2022 --module esnext --moduleResolution bundler --strict --noUncheckedIndexedAccess --skipLibCheck --resolveJsonModule test-battle.mts balance.mts
```

The tests check the finite budget, distributions, all chart entries, the
integral against numerical quadrature, status timing, guards, replacements,
replays, mirrored turns and stall policies. The simulation uses actual
`resolveTurn` calls. It asserts guard non-amplification and termination, not a
target win rate.

## Identity and points

Use `buildTeam(seed, "identity", level, [name], 1)` with a **distinct stable
seed per creature**. The tag and seed drive Mulberry32; the name is a label.
Team generation consumes one stream in slot order. Neither level nor name
changes the draws. To assign an element, set both `c.element` and
`c.statusFamily = STATUS_FAMILY[c.element]`. Material and matchup are looked
up at strike time, not cached at creation.

For positive integer level L, centers are `H = 30 + 4L` HP and `R = 10 + L`
for each of Atk, Def, Sp.Atk and Sp.Def. Each unordered pair of the five stats
competes twice for a point. A fair binary draw awards each point to one member
of the pair. Consequently:

- Each talent has eight chances. Under fair draws its marginal distribution
  is Binomial(8, 1/2), with weights `1:8:28:56:70:56:28:8:1` on 0 through 8.
  This is a bounded discrete bell, not an unbounded Gaussian.
- Every stat, including max HP, equals its center plus its talent minus 4.
  Initial HP equals max HP. `talents.hp` is included in the **20** visible
  points. Legacy inputs can omit that field.
- Each point has exactly one owner. The five stats sum to `H + 4R` exactly;
  the draws are negatively correlated. Equal sums do not imply equal utility.
  Absolute offsets persist, so their relative importance shrinks with level.

`previewOf` copies talents and statuses and reports `statusFamily`, `channel`,
`boosts` and `guardStreak` per creature. The last two are zero on the bench.

## From a pulse to a hit

Higher base Atk selects physical (also on ties); otherwise elemental. Use
matching offense and defense. Both channels carry the creature's element.
`edges` lists 30 winning directions with explanations, e.g. Tide cools Ember
and freezing water widens cracks in Stone. Each element gets three advantages
at 1.25, three reciprocal disadvantages at 0.8, three neutral peers and neutral
self. These are game analogies under selected conditions, not universal laws.

Let `o` be selected offense divided by attacker R, times
`(1 + 0.12 * boosts) * (1 - 0.14 * sapStacks)`. Let `d` be selected defense
divided by defender R. H below is the level center, **not** the rolled HP:

```text
A = 0.26 * attackerH * o * type * (physical ? 1 : 1.15) * attackerDaze
G = 0.38 * defenderH * d * cover * 0.75^fatigue * defenderDaze
```

Daze factors are 0.78 when active, 1 otherwise. Cover is zero without Guard;
1 for a matching guard (`special` covers elemental), 0.7 for mismatch or 0.6
for Ward. Fatigue counts prior consecutive guards plus one if sealed.

Over one normalized contact interval the remaining pulse follows
`q'(t) = -k q(t)`, `q(0) = 1`. For example, a mass slowed by linear drag has
an exponentially decaying force; integrating force gives impulse. In a simple
RC discharge, integrating decaying current gives transferred charge. The game
uses the same dimensionless shape for both, not a conversion from SI units.

```text
physical  k = d * (0.5 + 0.5 * psiConcussive(material))
elemental k = d * (0.75 + 0.5 * (1 - porosity))
I(k) = integral from 0 to 1 of exp(-k*t) dt = -expm1(-k)/k, I(0) = 1
damage  = max(A - G, 0) * I(k)/I(1)
counter = min(G/3, max(G - A, 0))
```

`packages/combat/src/kernels/concussive.ts` uses rigidity, porosity and thermal
mass. `packages/combat/src/material.ts` supplies `cohesion_no_fracture` for
the elemental barrier. Arcade profiles are tuned proxies. Greater damping
reduces the area, not just the endpoint. The log compares average intensity
with `I(1) = 63.21%`; an average of 50% means about 79% of reference damage.
Guard never bypasses passive damping. Power is rounded for display only.

## Turn order and limits

1. An impossible Switch defaults to Guard. Seal forbids repeating the last
   resolved action; substitute Guard, or Setup if Guard is locked. Switch
   rotates to the next living creature **before** strikes, resetting boosts
   and guard streak. The incoming creature takes the hit. Setup adds a stage
   unless interrupted by Strike; it has no stage ceiling.
2. `resolveStrike` plans both strikes without mutation. A lethal hit does not
   cancel the opponent's action. Round each damage event to nearest HP and
   limit it to remaining HP and the unused portion of `floor(0.60 * maxHp)`
   across all damage sources this turn.
3. Tick old effects on active creatures only: poison, arena damage, then Mend
   if alive and outside overtime. Decrement old durations before adding new
   effects. Benched effects pause. Poison lasts three future active turns;
   Mend heals the **attacker** for two. Each ticks for 3% max HP, or 4.5%
   at two stacks. Sap lasts two turns. Reapplication to a still-active effect
   refreshes duration and caps stacks at two. Daze and Seal last one future
   active turn and do not stack.
4. Only positive rounded strike damage carries status. Hostile effects require
   `7/(7 + resistance + ward) >= 0.5`; each applicable defense contributes 8,
   so either alone blocks. See `FAMILY_RESIST` for pairs. Mend is self-directed
   and ignores enemy resistance. Nothing heals or adds effects to a fainted
   creature. Replace both fainted actives; simultaneous exhaustion draws.
5. Starting on turn 41 each active takes `10% * (turn - 40)` of its max HP
   as arena damage under the same cap. Healing stops. From turn 46 every
   generated creature survives at most two such active turns, even if rotated
   out between them. Thus 3v3 ends by turn 51. Replays need initial rosters,
   overrides, ruleset and action log; the seed fingerprint is not a proof.

## Measured sample, not a fairness guarantee

`balance.mts` cycles all 40 ordered neutral pairs, including self, over 4,000
seeded openings per level. Mean damage as a percentage of **actual target max
HP** at levels 1, 5, 25, 50 and 100 was 30.31%, 29.64%, 28.60%, 28.29% and
28.10%. At level 5 the 10th to 90th percentiles were 25.49% to 34.62%.
First Guard reduced the mean to 3.24%; 42.75% of attackers took a counter.

In level-5 duels with 128 seeds per ordered element pair, scoring a draw as
half and counting both seats, the pre-B08 AI self-play scores ranged from
44.94% (Bloom) to 56.07% (Stone). Always requesting Strike changed that
range to 45.45% (Frost) to 58.79% (Volt). A symmetric chart does not remove
status, material, rounding or policy effects.

B01 repeats those level-5 1v1 seeds with statuses disabled through
`createBattle(..., { statuses: false })`. Production callers omit that option
and still apply statuses. With statuses off, always-strike Volt falls from
58.79% to 51.00% and AI Stone from 56.07% to 51.78%. Bloom stays below 50%
(AI 44.94% to 48.38%), so sap is only part of that gap. Residual spread
remains, for example always-strike Ferro 54.36% and Zephyr 45.20%. No
coefficients were retuned in B01.

B08 is the first tuning patch. B01 isolated always-strike Volt's lead to
daze, and resistance-pair swaps barely moved that lead, so the patch changes
only `DAZE_MULT` from 0.7 to 0.78. Daze still lasts one active turn and still
fails to land on Lux or Volt. Opening damage is unchanged because daze cannot
apply before the first hit. Neutral opening means stay 30.31%, 29.64%,
28.60%, 28.29% and 28.10% at levels 1, 5, 25, 50 and 100. The 60% turn cap
and overtime termination are unchanged.

After the patch, report seeds 0–127 put every always-strike element in
45–55%: Ember 48.87%, Tide 50.00%, Bloom 48.69%, Volt 54.30%, Frost 48.36%,
Stone 50.64%, Zephyr 47.64%, Umbra 46.68%, Lux 50.59%, Ferro 54.24%. AI
scores on the same seeds are Ember 54.36%, Tide 46.07%, Bloom 45.64%,
Volt 46.60%, Frost 55.39%, Stone 56.19%, Zephyr 45.06%, Umbra 46.39%,
Lux 48.05%, Ferro 56.25%. Bloom enters the band; Frost leaves it by 0.39
percentage points; Stone and Ferro remain high, matching the B01 finding
that those AI leads are mend, poison, material or policy effects rather
than daze.

Holdout seeds 128–255 were reserved before B08 and were not used to choose
the coefficient. Always-strike holdout scores are also all inside 45–55%:
Ember 48.65%, Tide 51.54%, Bloom 48.85%, Volt 53.79%, Frost 47.97%,
Stone 50.61%, Zephyr 47.77%, Umbra 46.66%, Lux 50.29%, Ferro 53.87%.
Holdout AI scores are Ember 53.81%, Tide 45.37%, Bloom 45.04%, Volt 47.15%,
Frost 55.78%, Stone 55.86%, Zephyr 44.61%, Umbra 46.70%, Lux 48.40%,
Ferro 57.29%. Tide and Bloom enter the band; Zephyr and Frost leave it.
The patch is kept because the largest strike gap closes on both seed
ranges and the ticket constraints still hold. One coefficient does not
put every element in 45–55% under AI.

For 2,000 level-5 random 3v3 teams per policy, median turns / draw rate /
overtime rate after B08 were `13 / 14.70% / 0%` for Strike requests,
`29 / 6.45% / 3.40%` for AI, and `25 / 6.50% / 0.60%` for a mixed policy
requesting Strike/Guard/Setup/Switch with probabilities 50/25/15/10%.
The mixed median remains inside 20–35 turns. Counter-reading still scores
about 57% vs mixed at level 5; that B07 finding is a policy gap, not a
daze-strength gap. The AI does not voluntarily switch. These are fixed,
reused seeds and simple policies, not independent human matches or tests
of unequal levels.

## E05 dual-element trial

Live 1v1 still uses one affinity per creature and `matchup` in
`arcadePhysics.ts`. `apps/gameserver/src/dualElements.ts` trials two
affinities behind `DUAL_ELEMENTS_LIVE`, which stays `false`. Host lookup
`hostTypeMultiplier` ignores any secondary affinity unless a caller passes
`{ dual: true }`. `resolveStrike` is unchanged.

Open Arena and the opt-in lab can use that same geometric-mean formula.
`apps/gameserver/src/dualLab.ts` stays off unless a caller passes
`{ dual: true }`. `arenaTypeMultiplier` and `createArenaDualLab` default
to `ARENA_DUAL_AFFINITIES_DEFAULT = false`, so omitted secondaries and
default Open Arena practice stay on the live primary chart. Live hunts
still call `resolveTurn`. The Expedition journal dual lab reports the
same live primary multiplier beside the opted-in dual trial as
`dualLabJournalInspect`. That panel does not turn `DUAL_ELEMENTS_LIVE`
on. When the lab flag is on, Strike offense is scaled by
`dualMultiplier / livePrimaryMultiplier` so the existing resolver
applies the trial value. Status resistance, pulse damping and combat
log reasons still read the primary affinity.

A fighter has a primary affinity and an optional distinct secondary. The
trial multiplier is the geometric mean of every live single-affinity
`typeMultiplier` pairing, then clamped to `[2/3, 1.5]`:

```text
m = clamp( (Π typeMultiplier(a, d))^(1/n) , 2/3, 1.5 )
```

`n` is 1 for single vs single, 2 when one side has two affinities, and 4
when both sides do. Elemental hits still take the existing affinity bonus
`1.15` at most once, and only when the strike affinity is one of the
attacker's affinities. Physical hits take no affinity bonus. The live
chart values are `1.25`, `1`, and `1/1.25 = 0.8`.

The pair evaluation covers 45 unordered dual types and 3,025 matchups:
100 single vs single, 900 mixed, and 2,025 dual vs dual. Single vs single
matches the live chart in every case. Geometric-mean results stay inside
`[0.8, 1.25]`, so the clamp binds 0 times on this chart. The clamp still
rejects the unrestricted products `0.8 × 0.8 = 0.64` and `1.25 × 1.25 =
1.5625`. Those products fall outside `[2/3, 1.5]` on 696 of the 3,025
rows.

Double resistance is restricted. Each element has three chart
disadvantages, so each attacker has `C(3,2) = 3` dual defenders that
resist both affinities, and 30 mixed double-resistance rows in total.
Tide vs Bloom/Frost is the worked example: both singles are `0.8`, the
unrestricted product is `0.64`, and the trial multiplier is `0.8`. The
journal dual lab uses that same pair as its documented exception. Dual
vs dual rows with at least two resisting pairings bring the
double-resistance count to 717. No evaluated multiplier equals `0.64`.

This evaluation does not change default live 1v1, `RULESET_ID`, status
resistance, material damping, or generated teams. The pair table still
holds, and the live switch remains false.

## E13 cooldown experiment

Live combat stays on `LIVE_COOLDOWN_POLICY = "none"`. Guard still uses
consecutive-use decay. `apps/gameserver/src/cooldown.ts` is isolated;
`cooldown.mts` compares three policies on E11 loadouts. Equipped Slam,
Blast and Brace resolve as Strike or Guard with `liveMoveFromDraft`
scales. A dead turn is a side turn with exactly one legal action. A
dominant move is a use share of at least 60%. Skip and pass are rejected.
If one-turn cooldown would empty the legal set, the last move stays legal.

Level-5 seeds 0–63, 64 matches per cell. Spam always picks the highest
expected-swing damaging legal move. Mixed picks uniformly among legal
moves. Forced skips stayed 0 and every cell kept `min legal >= 1`.

The eight-move sample uses weaker drafts so the build stays inside the
E10 budget of 160.

| Policy | Loadout | Format | Request | Median turns | Dead | Top move share |
| --- | --- | --- | --- | --- | --- | --- |
| none | beginner | 1v1 | spam | 4 | 0% | Strike 100% |
| none | pair | 1v1 | spam | 4 | 0% | Slam 100% |
| none | eight | 1v1 | spam | 11 | 0% | Blast 100% |
| none | beginner | 3v3 | mixed | 42 | 0% | Guard 25.84% |
| one-turn | beginner | 1v1 | spam | 5 | 0% | Strike 58.40% |
| one-turn | pair | 1v1 | spam | 7 | 86.06% | Slam 56.86% |
| one-turn | pair | 1v1 | mixed | 11 | 93.48% | Slam 50.87% |
| one-turn | trio | 1v1 | spam | 4 | 0% | Blast 54.25% |
| one-turn | eight | 1v1 | spam | 10 | 0% | Blast 52.56% |
| repetition-decay | beginner | 1v1 | spam | 6 | 0% | Strike 100% |
| repetition-decay | beginner | 3v3 | spam | 46 | 0% | Strike 100% |
| repetition-decay | pair | 1v1 | spam | 12 | 0% | Slam 100% |
| repetition-decay | eight | 1v1 | spam | 43 | 0% | Blast 100% |
| repetition-decay | eight | 3v3 | spam | 48 | 0% | Blast 100% |

No cooldown lets spam lock one damaging move. Beginner and pair 1v1
still finish in a median of 4 turns. One-turn cooldown cuts that spam
share below 60% when another move remains, but a two-move 1v1 loadout
then spends most turns with a single leftover action. Trio and eight
loadouts keep two or more legal moves, so one-turn spam no longer holds
a 100% share. Repetition decay never removes a choice and never creates
a dead turn, but spam still repeats the same id. Pair 1v1 spam lengthens
to a median of 12 turns, beginner 3v3 spam to 46, and the weaker eight
3v3 spam sample to 48 turns with 73.44% draws. These samples do not
justify changing the live default.

## E12 channel guards

Live Guard stays on **soft cover**: matching 1, mismatch 0.7, Ward 0.6.
The E12 switch is `createBattle(..., { channelGuards: "strict" })`.
Omitted rules keep `LIVE_CHANNEL_GUARDS = "soft"`.

Strict channel rule:

- A **physical** Guard covers a physical Strike at cover 1 and an
  elemental Strike at cover 0.
- A **special** Guard covers an elemental Strike at cover 1 and a
  physical Strike at cover 0.
- A **ward** Guard covers both channels at cover 0.6 and still blocks
  status with `WARD_W`.

Ward is the dual-channel brace. Specialized Guards keep full matching
cover and lose the live off-channel 0.7 leak. Guard never amplifies
damage under either mode.

**Absorb-heal** is a paid option only. Live Guard does not heal.
`PRICE_ABSORB_HEAL` is 24 budget points on a custom loadout that already
includes a Guard. `EXPEDITION_ABSORB_HEAL_LIVE` stays false, and
`createBattle` leaves `absorbHeal` off unless a caller opts in. When the
switch is on, the host copies each brought companion's paid flag and the
guarding creature recovers HP from the currently active companion's
loadout, including after Switch or a KO send-in. The heal equals the
actual HP Guard prevented this turn, after rounding, remaining HP and the
60% turn cap. The heal never exceeds that prevention and never exceeds
missing HP. Overtime still stops healing.

**Status-at-zero decision:** statuses do **not** penetrate zero rounded
Strike damage. A Guard that reduces the hit to 0 still denies poison,
daze, sap, seal and Mend. Ward remains the status block when damage
lands. The experiment flag `statusThroughZero` can measure the other
rule; live defaults leave it false.

Reproduce from `apps/gameserver`:

```sh
node --import tsx --test test-channel-guards.mts
node --import tsx channel-guards.mts
```

`channel-guards.mts` uses ruleset `expedition-1`, level-5 beginner
actions, 4,000 neutral openings, 128 seeds per ordered 1v1 pair, and
2,000 mixed 3v3 teams. Live openings still match the B08 sample: open
mean 29.64%, first Guard 3.24%, counter 42.75%.

Before/after openings, natural guard types:

| Mode | Guarded mean | Zero-damage Guard | Status on zero |
| --- | --- | --- | --- |
| live soft | 3.24% | 46.52% | 0.00% |
| strict | 13.92% | 41.65% | 0.00% |
| status-through-zero | 3.24% | 46.52% | 41.75% |

Forced types, live vs strict guarded mean: physical 2.45% → 13.23%,
special 1.18% → 16.47%, ward 6.71% → 6.71%. Strict mismatch is an
unguarded hit, so specialized Guards become channel reads. Ward is
unchanged.

Paid absorb-heal on the same openings, defenders wounded by 10 HP:
mean heal 10.953, max 15, live Guard healed 0/4000, heal above
prevention 0/4000.

Level-5 1v1, 128 seeds, both seats. Always-strike rarely Guards, so
strict mainly changes Seal fallbacks: live Umbra 46.68% → 52.93%, Lux
50.59% → 56.11%. AI scores move by at most 1.31 percentage points.
Mixed 1v1 medians are 8 live / 7 strict.

Mixed 3v3, 2,000 seeds: live median 25 / draws 6.50% / overtime 0.60%;
strict median 23 / draws 5.70% / overtime 0.15%; absorb-heal median 29 /
draws 6.75% / overtime 10.60%. Absorb-heal lengthens stalls, which is
why it stays paid and off the live default. These samples do not justify
switching live Guard off soft cover.

## B09 wild difficulty

`wild-difficulty.mts` measures live solo hunts and an optional pack trial.
Player parties of 1–3 fight at trainer level. Wilds use `clamp(trainer ± 1)`.
Seeds 0–47, mixed 50/25/15/10 and AI policies, wild AI is the live counter
policy. Meet still starts one creature.

Mixed solo wins: 1v1 67.37%, 2v1 95.03%, 3v1 99.41%. AI solo wins: 44.67%,
89.26%, 98.23%. L5 1v1 equal-level mixed wins by starter range from Zephyr
60.21% to Frost 75.21%. After a second companion, solo wilds are already
easy, so packs stay optional and previewed.

Optional 3-wild packs, seeds 0–15: mixed 1v3 13.66%, 2v3 44.51%, 3v3 77.98%.
AI pack wins: 1.30%, 14.21%, 46.87%. Packs never replace the solo default.
