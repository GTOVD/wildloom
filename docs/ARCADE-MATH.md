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

Daze factors are 0.7 when active, 1 otherwise. Cover is zero without Guard;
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
half and counting both seats, AI self-play scores ranged from 44.94% (Bloom)
to 56.07% (Stone). Always requesting Strike changed that range to 45.45%
(Frost) to 58.79% (Volt). A symmetric chart does not remove status, material,
rounding or policy effects.

B01 repeats those level-5 1v1 seeds with statuses disabled through
`createBattle(..., { statuses: false })`. Production callers omit that option
and still apply statuses. With statuses off, always-strike Volt falls from
58.79% to 51.00% and AI Stone from 56.07% to 51.78%. Bloom stays below 50%
(AI 44.94% to 48.38%), so sap is only part of that gap. Residual spread
remains, for example always-strike Ferro 54.36% and Zephyr 45.20%. No
coefficients were retuned.

For 2,000 level-5 random 3v3 teams per policy, median turns / draw rate /
overtime rate were `13 / 13.90% / 0%` for Strike requests,
`29 / 6.30% / 3.35%` for AI, and `25 / 6.40% / 0.65%` for a mixed policy
requesting Strike/Guard/Setup/Switch with probabilities 50/25/15/10%.
The AI does not voluntarily switch. These are fixed, reused seeds and simple
policies, not independent human matches or tests of unequal levels.
