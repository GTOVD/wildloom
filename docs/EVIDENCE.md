# Evidence standard

December 28, 2026 · Ticket D08. Every live combat effect and every isolated
prototype in this ledger must name a source, an observable prediction,
dimensionless scaling, a counterexample, a gameplay cost, tests and a
player-facing sentence. The host lint fails closed on an incomplete entry.

Related: [battle math](ARCADE-MATH.md) · [current game](EXPEDITION.md) ·
[queue](EXPEDITION-QUEUE.md)

Live Expedition combat still uses `resolveTurn` in
`apps/gameserver/src/arcadeBattle.ts` when neither trainer has a
family-matching unlock. An unlocked sidegrade may apply through
`resolveAssignedTurn` in `apps/gameserver/src/traits.ts`. Wetness stays
isolated. This ledger records evidence. It does not change live rules.

Unlocked live traits, 64-seed same-element AI mirror, one side traited:
every trait finished, 1v1 overtime stayed 0, and traited scores stayed
inside 25–75%. The 128-seed sample ranged from 38.3% (`volt.arc`) to
57.8% (`frost.rime`). 3v3 lead-trait deltas versus untraited stayed
within 15 points.

## Required fields

Each `###` entry is one effect. The lint requires these labels, with a
non-empty value on the same line:

- **Source** — repository path of the rule, plus the document that states it.
- **Observable prediction** — a battle or lab outcome a player or test can check.
- **Dimensionless scaling** — ratios, fractions of max HP, or multipliers.
  SI units such as joules or newtons fail the lint. Fantasy HP is not energy.
- **Counterexample** — a reachable case where the effect does not apply, or
  where the metaphor stops.
- **Gameplay cost** — the turn, HP, choice or isolation price of the effect.
- **Tests** — repository path of a test that covers the claim.
- **Player-facing sentence** — one plain sentence a player could read.

## Lint

From `apps/gameserver`, with the workspace Node:

```sh
node --import tsx lint-evidence.mts
node --import tsx --test test-evidence.mts
```

The lint reads this file as UTF-8, requires every live effect and every
isolated wetness or trait prototype, checks that cited paths exist, and
rejects SI units in the scaling field.

## Live effects

### strike
- Source: apps/gameserver/src/arcadeBattle.ts resolveStrike; docs/ARCADE-MATH.md from a pulse to a hit.
- Observable prediction: A connecting Strike deals rounded pulse damage, may apply the attacker status family, and interrupts rival Setup on the same turn.
- Dimensionless scaling: Attack A and guard G are fractions of level-center HP. Damage uses the ratio I(k)/I(1). Elemental hits use the 1.15 affinity multiplier.
- Counterexample: Guard can reduce Strike damage to zero and may counter. A Strike that rounds to zero damage does not apply status.
- Gameplay cost: Strike is the only action that deals Strike damage, and it spends the turn that could have Guarded or set up.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Strike hits now and interrupts Setup.

### guard
- Source: apps/gameserver/src/arcadeBattle.ts resolveStrike; docs/ARCADE-MATH.md from a pulse to a hit.
- Observable prediction: Guard subtracts a defense-scaled brace from incoming power. Live matching cover is 1, mismatch 0.7, Ward 0.6. Each consecutive Guard multiplies remaining brace by 0.75. Live Guard does not heal. A Guard that reduces rounded Strike damage to 0 prevents status.
- Dimensionless scaling: Brace G is a fraction of defender level-center HP. Cover and 0.75^fatigue are dimensionless. Counter damage is min(G/3, max(G-A, 0)).
- Counterexample: Guard does not interrupt Setup. Passive damping still applies, so Guard never raises incoming damage. Ward blocks status; a mismatched Guard does not. Strict channel cover and absorb-heal stay behind experiment switches.
- Gameplay cost: The guarding side deals no Strike damage that turn, and repeated Guards weaken.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Guard braces against a Strike and weakens if you repeat it.

### setup
- Source: apps/gameserver/src/arcadeBattle.ts resolveTurn; docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: An uninterrupted Setup adds one boost stage. Each stage multiplies the stronger attack by 1.12. There is no stage ceiling.
- Dimensionless scaling: Offense scales by 1 + 0.12 times the boost count. Boosts are a dimensionless stage count.
- Counterexample: A same-turn Strike interrupts Setup before the stage is added. Switch clears boosts to 0.
- Gameplay cost: Setup spends a turn without striking, and a rival Strike cancels the stage.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Setup adds 12% to the stronger attack if the rival does not Strike.

### switch
- Source: apps/gameserver/src/arcadeBattle.ts resolveTurn; docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: Switch rotates to the next living creature before Strikes. The incoming creature takes the hit. Boosts and guard streak reset to 0.
- Dimensionless scaling: Switch is a discrete roster rotation. Boosts and guard streak return to the dimensionless count 0.
- Counterexample: An impossible Switch defaults to Guard. Switch does not dodge a same-turn Strike; the incoming creature is the target.
- Gameplay cost: Switch spends the turn, exposes the incoming creature, and drops stored boosts.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Switch brings in the next ally, who takes this turn's hit.

### poison
- Source: apps/gameserver/src/arcadeBattle.ts status families and finish(); docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: After a connecting Ember or Ferro Strike, poison lasts three future active turns and ticks 3% of max HP, or 4.5% at two stacks. The landing turn does not tick.
- Dimensionless scaling: Tick size is 0.03 of max HP, or 0.045 at two stacks. Duration is three active turns. Stacks cap at 2.
- Counterexample: Stone and Frost resist poison. A Guard that reduces damage to zero prevents the status. Benched poison pauses and does not tick.
- Gameplay cost: Poison spends later active turns of HP. Switch spends a turn to pause it.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Poison takes a slice of max HP on later active turns, and switching pauses it.

### daze
- Source: apps/gameserver/src/arcadeBattle.ts DAZE_MULT and snapshotSide; docs/ARCADE-MATH.md from a pulse to a hit.
- Observable prediction: After a connecting Volt or Zephyr Strike, the defender is dazed on the next active turn. Attack and Guard values are then 78% of normal. Daze lasts one future active turn and does not stack.
- Dimensionless scaling: Daze multiplies action value by 0.78. Duration is one active turn.
- Counterexample: Lux and Volt resist daze. Switch before snapshots brings in a creature that is not dazed. A zero-damage Strike does not apply daze.
- Gameplay cost: Daze spends one future active turn of weaker Strikes and Guards.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Daze weakens the next active turn, and switching brings in a creature that is not dazed.

### sap
- Source: apps/gameserver/src/arcadeBattle.ts SAP_STEP and snapshotSide; docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: After a connecting Tide or Bloom Strike, sap lasts two future active turns and reduces offense by 14% per stack, up to two stacks.
- Dimensionless scaling: Offense multiplies by max(0, 1 - 0.14 times stacks). Duration is two active turns. Stacks cap at 2.
- Counterexample: Ember and Ferro resist sap. Switch pauses sap on the withdrawn creature. A zero-damage Strike does not apply sap.
- Gameplay cost: Sap spends two active turns of weaker Strikes.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Sap weakens Strikes for two active turns and stacks twice.

### seal
- Source: apps/gameserver/src/arcadeBattle.ts prepare(); docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: After a connecting Umbra or Lux Strike, seal lasts one future active turn and forbids repeating the last resolved action. The fallback is Guard, or Setup if Guard is locked.
- Dimensionless scaling: Seal is a one-turn binary lock. A sealed Guard counts as fatigued, so brace uses the 0.75 decay factor.
- Counterexample: Bloom and Zephyr resist seal. Choosing a different action still works. Seal lasts one active turn and does not stack.
- Gameplay cost: Seal spends one active turn of restricted choice.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Seal blocks repeating the last action for one active turn.

### mend
- Source: apps/gameserver/src/arcadeBattle.ts MEND_FRAC and finish(); docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: After a connecting Frost or Stone Strike, Mend heals the attacker for 3% of max HP on each of the next two active turns, or 4.5% at two stacks, if the attacker is alive and overtime has not started.
- Dimensionless scaling: Heal size is 0.03 of max HP, or 0.045 at two stacks. Duration is two active turns. Stacks cap at 2.
- Counterexample: A Guard that reduces the Strike to zero prevents Mend. Overtime stops healing. Mend cannot revive a fainted creature. Mend is self-directed and ignores enemy resistance.
- Gameplay cost: Mend needs a connecting Strike, and Guard can deny it.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Mend heals the attacker on later turns if the Strike connected and overtime has not started.

### status.move
- Source: apps/gameserver/src/arcadeBattle.ts finish(); packages/protocol/src/expeditionLoadout.ts liveMoveFromDraft; docs/EXPEDITION.md.
- Observable prediction: An equipped status move maps onto live Setup and applies that template's family after an uninterrupted turn. Poison, daze, sap and seal land on the rival; Mend lands on the user. The landing turn does not tick. Beginner Setup still adds a boost stage and applies no family.
- Dimensionless scaling: Land uses the existing threshold 7/(7+R+W) >= 0.5. Accuracy is a dimensionless hit factor above 0. Family duration and ticks stay on the live poison, daze, sap, seal and mend fractions.
- Counterexample: A same-turn Strike interrupts the status move. Ward Guard blocks a non-Mend family. A resisted element blocks poison, daze, sap or seal. Beginner Setup does not apply a status family. A custom loadout with no status draft still uses Setup.
- Gameplay cost: The status move spends the turn without striking or boosting, and a rival Strike cancels the application.
- Tests: apps/gameserver/test-loadout.mts
- Player-facing sentence: A chosen status move applies its family if the rival does not Strike.

### damping
- Source: apps/gameserver/src/arcadePhysics.ts pulseResponse; packages/combat/src/math.ts pulseArea; docs/ARCADE-MATH.md from a pulse to a hit.
- Observable prediction: Higher defense and the arcade material proxy reduce the integrated pulse. At k = 1 the average intensity is 63.21% of the opening value. Damage uses that area, not the leftover endpoint.
- Dimensionless scaling: k is a dimensionless damping rate. Damage multiplies by I(k)/I(1). Arcade materials are tuned proxies in [0, 1], not measured SI properties.
- Counterexample: Guard never bypasses passive damping. The intensity left at the end of contact is not the damage. The field lab isolates damping before Guard and HP limits.
- Gameplay cost: Higher defense lowers damage taken and does not add HP.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: Tougher defense shrinks the whole contact, not just the last instant.

### matchup
- Source: apps/gameserver/src/arcadePhysics.ts matchup; docs/ARCADE-MATH.md from a pulse to a hit.
- Observable prediction: A winning element deals 1.25 times neutral Strike power. The reverse direction deals 0.8. Neutral pairs and self use multiplier 1.
- Dimensionless scaling: 1.25 and 1/1.25 = 0.8 are dimensionless multipliers. Each element has three advantages, three reciprocal disadvantages, three neutral peers and neutral self.
- Counterexample: The chart reasons are situational analogies. River water conducts because of dissolved ions; very pure water does not. A symmetric chart does not remove status, material, rounding or policy effects.
- Gameplay cost: Bringing a disadvantaged element lowers Strike power on that pairing.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: A favored element hits harder, and the reverse matchup hits softer.

### overtime
- Source: apps/gameserver/src/arcadeBattle.ts OVERTIME_TURN and finish(); docs/ARCADE-MATH.md turn order and limits.
- Observable prediction: Starting on turn 41, each active creature takes 10% times (turn - 40) of its max HP as arena damage. Healing stops. From turn 46 every generated creature survives at most two such active turns.
- Dimensionless scaling: Arena damage is a fraction of max HP. The step is 0.10 per turn past 40. The per-turn loss cap remains 0.60 of max HP.
- Counterexample: Turns 1 through 40 have no arena damage. Bench creatures are not ticked until they are active. Guard does not prevent overtime.
- Gameplay cost: Stalling past turn 40 spends rising HP and ends healing.
- Tests: apps/gameserver/test-battle.mts
- Player-facing sentence: After turn 40 the arena deals rising damage and healing stops.

## Isolated prototypes

These entries are research or opt-in catalogs. Wetness stays isolated.
Traits stay off unless a trainer unlocked a family-matching sidegrade.

### wetness
- Source: packages/combat/src/wetness.ts; docs/WILDLOOM-MASTER-V2.md wetness equilibrates with humidity.
- Observable prediction: Wetness relaxes toward humidity in [0, 1]. Excess over ambient halves after 8 ln(2) turns, about 5.545 turns. After two half-lives, one quarter of the excess remains.
- Dimensionless scaling: Wetness W is a fraction in [0, 1]. Time enters only as the ratio t/tau with tau = 8 turns. The ODE is dW/dt = (W_amb - W)/tau.
- Counterexample: If wetness already equals humidity, it stays put. Non-finite or out-of-range samples clamp into [0, 1]. Live battles do not read wetness.
- Gameplay cost: The prototype is isolated, so live combat pays no wetness cost. A later lab may charge an action to dry.
- Tests: packages/combat/test/wetness.test.ts
- Player-facing sentence: Wetness drifts toward local humidity, and half the leftover gap closes in about five and a half turns.

### wetness.lab
- Source: apps/gameserver/src/wetnessLab.ts; packages/combat/src/wetness.ts; docs/EVIDENCE.md wetness.lab.
- Observable prediction: With the lab flag on and ion-rich water, a Volt Strike against wetness 1 deals more HP than the same Strike against wetness 0. Always-strike Volt vs Stone, 64 seeds, both seats: dry Volt score 3.13%, wet Volt score 17.97%. Opening damage vs Stone rises from 11.203 to 13.578; vs Tide from 18.469 to 22.094. Seat scores match.
- Dimensionless scaling: Volt Strike power multiplies by 1 + 0.20 * W when the defender is ion-rich. W is wetness in [0, 1]. Dry sets W to 0 before humidity relaxation. Score is win + 0.5 draw.
- Counterexample: Pure water at any wetness leaves Volt damage unchanged. A Tide Strike ignores defender wetness. Dry on the same turn as an incoming Strike does not reduce that hit. Live hunts with the lab flag off ignore wetness.
- Gameplay cost: Dry spends the turn and deals no Strike. Humidity can rewet after Dry. Guard still braces the current hit. In the wet Stone sample, Dry-once raises Volt score to 65.63% because the skipped Strike costs more than the later wetness drop.
- Tests: apps/gameserver/test-wetness-lab.mts
- Player-facing sentence: Ion-rich wetness makes Volt Strikes hit harder, and drying spends a turn to clear that wetness.

### heat
- Source: packages/combat/src/heat.ts; docs/HEAT-LAB.md equal energy into two masses.
- Observable prediction: The same deposited energy into 1 mass-unit of water and 1 mass-unit of iron raises iron more. Water rises by 1 temperature-unit on the stated fixture; iron rises by 4184/449. Doubling the water mass halves its rise.
- Dimensionless scaling: With equal deposited energy, the temperature-rise ratio equals the inverse heat-capacity ratio. Heat-capacity ratio is the product of the mass ratio and the specific-heat ratio. The stated water-to-iron specific-heat ratio is 4184/449.
- Counterexample: Equal heat capacities give equal temperature rises. Zero deposited energy leaves both temperatures unchanged. Fantasy HP is not energy. Live battles and the wetness lab do not read this module. Phase change is outside the fixture.
- Gameplay cost: The prototype is isolated, so live combat pays no heat-capacity cost. The journal panel is a controlled example, not a Strike conversion.
- Tests: packages/combat/test/heat.test.ts
- Player-facing sentence: The same deposited energy warms the smaller heat capacity more, and fantasy HP is not that energy.

### dual-elements
- Source: apps/gameserver/src/dualElements.ts dualMatchup; apps/gameserver/src/dualLab.ts; apps/gameserver/src/arena.ts arenaTypeMultiplier; docs/ARCADE-MATH.md E05 dual-element trial.
- Observable prediction: With the dual trial enabled, Tide vs Bloom/Frost uses multiplier 0.8, not the unrestricted product 0.64. Single vs single still matches the live chart. Live 1v1 ignores secondary affinities while DUAL_ELEMENTS_LIVE is false. Open Arena lookup and the dual lab stay on the primary chart unless a caller passes dual true.
- Dimensionless scaling: Dual type multiplier is the geometric mean of live 1.25, 1 and 0.8 chart entries, clamped to [2/3, 1.5]. Elemental hits take the 1.15 affinity bonus at most once.
- Counterexample: Default hostTypeMultiplier, arenaTypeMultiplier and dualLabTypeMultiplier use only primary affinities. A physical hit takes no affinity bonus. Live resolveStrike still calls single-element matchup. Default Open Arena practice still calls createBattle.
- Gameplay cost: Live hunts pay no dual-type cost. An opted-in mixed pair is milder than a single advantage or resistance. Status resistance and pulse damping still use the primary affinity.
- Tests: apps/gameserver/test-dual-elements.mts; apps/gameserver/test-dual-lab.mts
- Player-facing sentence: Two affinities average the live chart, and a second resistance does not stack to 0.64.

### ember.kindling
- Source: apps/gameserver/src/traits.ts ember.kindling; isolated E06 catalog.
- Observable prediction: With traits enabled, a Kindling Strike still applies poison when Guard reduces the hit to zero, and open Strike power is 90%.
- Dimensionless scaling: strikePower is the multiplier 0.9. statusThroughGuard is a boolean gate, not a chance.
- Counterexample: After poison lands, Switch pauses it on the bench. Live resolveTurn without a matching unlock does not apply Kindling.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Kindling lets poison land through a Guard, and open Strikes hit for 90% power.

### ember.flare
- Source: apps/gameserver/src/traits.ts ember.flare; isolated E06 catalog.
- Observable prediction: With traits enabled, a Strike on the turn after a successful Setup deals 110% power, and Guard power falls to 90%.
- Dimensionless scaling: strikeAfterSetup is the multiplier 1.1. guardPower is the multiplier 0.9.
- Counterexample: Strike the Setup turn so the later Flare bonus never arms. Live combat without a matching unlock keeps ordinary Setup timing.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Flare hits harder after a successful Setup, and Guard power falls to 90%.

### tide.undertow
- Source: apps/gameserver/src/traits.ts tide.undertow; isolated E06 catalog.
- Observable prediction: With traits enabled, sap applied by Undertow lasts one extra active turn, and open Strike power is 90%.
- Dimensionless scaling: extraStatusTurns is the dimensionless count 1. strikePower is the multiplier 0.9. Live sap duration is 2 active turns, so Undertow sap lasts 3.
- Counterexample: After sap lands, Switch pauses it on the withdrawn creature. Live sap without a matching unlock still lasts two active turns.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Undertow makes sap last one extra active turn, and open Strikes hit for 90% power.

### tide.breakwater
- Source: apps/gameserver/src/traits.ts tide.breakwater; isolated E06 catalog.
- Observable prediction: With traits enabled, Breakwater Guard power rises to 112%, and open Strike power falls to 90%.
- Dimensionless scaling: guardPower is the multiplier 1.12. strikePower is the multiplier 0.9.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Breakwater raises Guard power to 112%, and open Strikes hit for 90% power.

### bloom.rootbind
- Source: apps/gameserver/src/traits.ts bloom.rootbind; isolated E06 catalog.
- Observable prediction: With traits enabled, a Rootbind Strike still applies sap when Guard reduces the hit to zero, and Guard power falls to 90%.
- Dimensionless scaling: statusThroughGuard is a boolean gate. guardPower is the multiplier 0.9.
- Counterexample: After sap lands, Switch pauses it on the withdrawn creature. Live sap still needs positive rounded Strike damage.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Rootbind lets sap land through a Guard, and Guard power falls to 90%.

### bloom.canopy
- Source: apps/gameserver/src/traits.ts bloom.canopy; isolated E06 catalog.
- Observable prediction: With traits enabled, a successful Canopy Setup mends 3% of max HP, and open Strike power falls to 92%. Overtime still stops healing.
- Dimensionless scaling: healOnSetup is the fraction 0.03 of max HP. strikePower is the multiplier 0.92.
- Counterexample: Strike the Setup turn. An interrupted Setup grants neither a boost nor the mend. Live Setup without a matching unlock does not heal.
- Gameplay cost: Open Strike power falls to 92%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Canopy mends 3% of max HP after a successful Setup, and open Strikes hit for 92% power.

### volt.arc
- Source: apps/gameserver/src/traits.ts volt.arc; isolated E06 catalog.
- Observable prediction: With traits enabled, an Arc Strike still applies daze when Guard reduces the hit to zero, and open Strike power is 90%.
- Dimensionless scaling: statusThroughGuard is a boolean gate. strikePower is the multiplier 0.9.
- Counterexample: On the dazed turn, Switch before snapshots. The incoming creature is not dazed. Live daze still needs positive rounded Strike damage.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Arc lets daze land through a Guard, and open Strikes hit for 90% power.

### volt.capacitor
- Source: apps/gameserver/src/traits.ts volt.capacitor; isolated E06 catalog.
- Observable prediction: With traits enabled, a successful Capacitor Setup grants two boost stages instead of one, and Guard power falls to 88%.
- Dimensionless scaling: setupStages is the dimensionless count 2. Each live stage still multiplies offense by 1.12. guardPower is the multiplier 0.88.
- Counterexample: Strike the Setup turn so the extra stage is never added. Live Setup without a matching unlock still grants one stage.
- Gameplay cost: Guard power falls to 88%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Capacitor grants two boost stages on a successful Setup, and Guard power falls to 88%.

### frost.rime
- Source: apps/gameserver/src/traits.ts frost.rime; isolated E06 catalog.
- Observable prediction: With traits enabled, Mend applied by Rime lasts one extra active turn, and open Strike power is 90%.
- Dimensionless scaling: extraStatusTurns is the dimensionless count 1. strikePower is the multiplier 0.9. Live Mend duration is 2 active turns, so Rime Mend lasts 3.
- Counterexample: Guard the Strike. A fully blocked hit deals zero damage, so Mend does not land. Live Mend without a matching unlock still lasts two active turns.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Rime makes Mend last one extra active turn, and open Strikes hit for 90% power.

### frost.hoarfrost
- Source: apps/gameserver/src/traits.ts frost.hoarfrost; isolated E06 catalog.
- Observable prediction: With traits enabled, Hoarfrost Guard power rises to 112%, and a successful Setup grants zero boost stages.
- Dimensionless scaling: guardPower is the multiplier 1.12. setupStages is the dimensionless count 0.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Setup without a matching unlock still grants one stage.
- Gameplay cost: A successful Setup grants zero boost stages.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Hoarfrost raises Guard power to 112%, and Setup grants no boost.

### stone.bulwark
- Source: apps/gameserver/src/traits.ts stone.bulwark; isolated E06 catalog.
- Observable prediction: With traits enabled, Bulwark Guard power rises to 115%, and open Strike power falls to 88%.
- Dimensionless scaling: guardPower is the multiplier 1.15. strikePower is the multiplier 0.88.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 88%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Bulwark raises Guard power to 115%, and open Strikes hit for 88% power.

### stone.masonry
- Source: apps/gameserver/src/traits.ts stone.masonry; isolated E06 catalog.
- Observable prediction: With traits enabled, Masonry Guard mends 3% of max HP, and open Strike power falls to 92%. Overtime still stops healing.
- Dimensionless scaling: healOnGuard is the fraction 0.03 of max HP. strikePower is the multiplier 0.92.
- Counterexample: Setup instead of striking into the healing Guard. Live Guard without a matching unlock does not heal.
- Gameplay cost: Open Strike power falls to 92%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Masonry mends 3% of max HP on Guard, and open Strikes hit for 92% power.

### zephyr.gale
- Source: apps/gameserver/src/traits.ts zephyr.gale; isolated E06 catalog.
- Observable prediction: With traits enabled, a Gale Strike still applies daze when Guard reduces the hit to zero, and Guard power falls to 90%.
- Dimensionless scaling: statusThroughGuard is a boolean gate. guardPower is the multiplier 0.9.
- Counterexample: On the dazed turn, Switch before snapshots. The incoming creature is not dazed. Live daze still needs positive rounded Strike damage.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Gale lets daze land through a Guard, and Guard power falls to 90%.

### zephyr.slipstream
- Source: apps/gameserver/src/traits.ts zephyr.slipstream; isolated E06 catalog.
- Observable prediction: With traits enabled, a voluntary Slipstream Switch keeps the outgoing boost stages, and open Strike power is 90%.
- Dimensionless scaling: keepBoostsOnSwitch is a boolean gate. Boost stages remain a dimensionless count. strikePower is the multiplier 0.9.
- Counterexample: Strike the Switch. The incoming creature takes the hit. Live Switch without a matching unlock still clears boosts to 0.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Slipstream keeps boost stages after a voluntary Switch, and open Strikes hit for 90% power.

### umbra.veil
- Source: apps/gameserver/src/traits.ts umbra.veil; isolated E06 catalog.
- Observable prediction: With traits enabled, a Veil Strike still applies seal when Guard reduces the hit to zero, and open Strike power is 90%.
- Dimensionless scaling: statusThroughGuard is a boolean gate. strikePower is the multiplier 0.9. Seal remains a one-turn binary lock.
- Counterexample: On the sealed turn, choose an action other than lastAction. Seal lasts one active turn. Live seal still needs positive rounded Strike damage.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Veil lets seal land through a Guard, and open Strikes hit for 90% power.

### umbra.eclipse
- Source: apps/gameserver/src/traits.ts umbra.eclipse; isolated E06 catalog.
- Observable prediction: With traits enabled, Eclipse Guard power rises to 110%, and open Strike power falls to 92%.
- Dimensionless scaling: guardPower is the multiplier 1.1. strikePower is the multiplier 0.92.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 92%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Eclipse raises Guard power to 110%, and open Strikes hit for 92% power.

### lux.beacon
- Source: apps/gameserver/src/traits.ts lux.beacon; isolated E06 catalog.
- Observable prediction: With traits enabled, a Beacon Strike still applies seal when Guard reduces the hit to zero, and Guard power falls to 90%.
- Dimensionless scaling: statusThroughGuard is a boolean gate. guardPower is the multiplier 0.9. Seal remains a one-turn binary lock.
- Counterexample: On the sealed turn, choose an action other than lastAction. Seal lasts one active turn. Live seal still needs positive rounded Strike damage.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Beacon lets seal land through a Guard, and Guard power falls to 90%.

### lux.afterimage
- Source: apps/gameserver/src/traits.ts lux.afterimage; isolated E06 catalog.
- Observable prediction: With traits enabled, Afterimage Guard power rises to 112% on the turn after this creature was struck, and open Strike power falls to 92%.
- Dimensionless scaling: guardAfterStruck is the multiplier 1.12. strikePower is the multiplier 0.92.
- Counterexample: Setup instead of striking, so Afterimage never arms. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 92%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Afterimage raises Guard power after being struck, and open Strikes hit for 92% power.

### ferro.temper
- Source: apps/gameserver/src/traits.ts ferro.temper; isolated E06 catalog.
- Observable prediction: With traits enabled, poison applied by Temper lasts one extra active turn, and Guard power falls to 90%.
- Dimensionless scaling: extraStatusTurns is the dimensionless count 1. guardPower is the multiplier 0.9. Live poison duration is 3 active turns, so Temper poison lasts 4.
- Counterexample: After poison lands, Switch pauses it on the bench. Live poison without a matching unlock still lasts three active turns.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Temper makes poison last one extra active turn, and Guard power falls to 90%.

### ferro.plate
- Source: apps/gameserver/src/traits.ts ferro.plate; isolated E06 catalog.
- Observable prediction: With traits enabled, Plate Guard power rises to 112%, and open Strike power falls to 90%.
- Dimensionless scaling: guardPower is the multiplier 1.12. strikePower is the multiplier 0.9.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Plate raises Guard power to 112%, and open Strikes hit for 90% power.

### sonic.echo
- Source: apps/gameserver/src/traits.ts sonic.echo; isolated E06 catalog.
- Observable prediction: With traits enabled, Echo Strike still applies daze when Guard reduces the hit to zero, and open Strike power falls to 90%.
- Dimensionless scaling: statusThroughGuard is the boolean flag 1 (true); strikePower is the multiplier 0.9.
- Counterexample: On the dazed turn, Switch before snapshots; the incoming creature is not dazed. Live Strike without the matching unlock loses daze-on-zero.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Echo lets Strikes still daze through a zeroed Guard, and open Strikes hit for 90% power.

### sonic.dampen
- Source: apps/gameserver/src/traits.ts sonic.dampen; isolated E06 catalog.
- Observable prediction: With traits enabled, Dampen Guard power rises to 112%, and open Strike power falls to 90%.
- Dimensionless scaling: guardPower is the multiplier 1.12. strikePower is the multiplier 0.9.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Dampen raises Guard power to 112%, and open Strikes hit for 90% power.

### corrosive.etch
- Source: apps/gameserver/src/traits.ts corrosive.etch; isolated E06 catalog.
- Observable prediction: With traits enabled, poison applied by Etch lasts one extra active turn, and Guard power falls to 90%.
- Dimensionless scaling: extraStatusTurns is the dimensionless count 1. guardPower is the multiplier 0.9. Live poison duration is 3 active turns, so Etch poison lasts 4.
- Counterexample: After poison lands, Switch pauses it on the bench. Live poison without a matching unlock still lasts three active turns.
- Gameplay cost: Guard power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Etch makes poison last one extra active turn, and Guard power falls to 90%.

### corrosive.ward
- Source: apps/gameserver/src/traits.ts corrosive.ward; isolated E06 catalog.
- Observable prediction: With traits enabled, Ward Guard power rises to 112%, and open Strike power falls to 90%.
- Dimensionless scaling: guardPower is the multiplier 1.12. strikePower is the multiplier 0.9.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Ward raises Guard power to 112%, and open Strikes hit for 90% power.

### plasmic.arc
- Source: apps/gameserver/src/traits.ts plasmic.arc; isolated E06 catalog.
- Observable prediction: With traits enabled, Arc Strike still applies poison when Guard reduces the hit to zero, and open Strike power falls to 90%.
- Dimensionless scaling: statusThroughGuard is the boolean flag 1 (true); strikePower is the multiplier 0.9.
- Counterexample: After poison lands, Switch pauses it on the bench. Live Strike without the matching unlock loses poison-on-zero.
- Gameplay cost: Open Strike power falls to 90%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Arc lets Strikes still poison through a zeroed Guard, and open Strikes hit for 90% power.

### plasmic.screen
- Source: apps/gameserver/src/traits.ts plasmic.screen; isolated E06 catalog.
- Observable prediction: With traits enabled, Screen Guard power rises to 110%, and open Strike power falls to 92%.
- Dimensionless scaling: guardPower is the multiplier 1.1. strikePower is the multiplier 0.92.
- Counterexample: Setup on the Guard turn. Guard does not interrupt Setup. Live Guard without a matching unlock keeps ordinary brace.
- Gameplay cost: Open Strike power falls to 92%.
- Tests: apps/gameserver/test-traits.mts
- Player-facing sentence: Screen raises Guard power to 110%, and open Strikes hit for 92% power.

### cooldown.experiment
- Source: apps/gameserver/src/cooldown.ts; docs/ARCADE-MATH.md E13 cooldown experiment.
- Observable prediction: With policy none, spam Strike stays at 100% use and level-5 1v1 ends in a median of 4 turns. One-turn cooldown on a Slam+Brace pair leaves one legal move on 86.06% of spam 1v1 side turns. Repetition decay keeps every equipped move legal and lowers the second consecutive Strike.
- Dimensionless scaling: One-turn cooldown is a 1-turn binary lock per move id. Repetition decay multiplies Strike or Guard value by 0.75 raised to the prior consecutive-use count. Dead-turn rate is the fraction of side turns with exactly one legal action. Dominant share is at least 0.60.
- Counterexample: If one-turn cooldown would empty the legal set, the last move stays legal and the turn is not skipped. Skip and pass are rejected. Live resolveTurn ignores this module while LIVE_COOLDOWN_POLICY stays none.
- Gameplay cost: The trial is isolated, so live combat pays no extra cooldown. A later one-turn rule would spend choice on two-move loadouts. Repetition decay would spend damage on repeated Strikes and can stall 3v3 spam toward overtime.
- Tests: apps/gameserver/test-cooldown.mts
- Player-facing sentence: A cooldown trial can lock or weaken a repeated move, and a fighter always keeps at least one legal action.

### channel.strict
- Source: apps/gameserver/src/arcadeBattle.ts guardCover; docs/ARCADE-MATH.md E12 channel guards.
- Observable prediction: With `{ channelGuards: "strict" }`, a physical Guard covers a physical Strike at cover 1 and an elemental Strike at cover 0. A special Guard covers elemental at 1 and physical at 0. Ward covers both channels at 0.6. Level-5 neutral openings, 4,000 trials: live guarded mean 3.24%, strict guarded mean 13.92%.
- Dimensionless scaling: Strict match cover is 1, mismatch cover is 0, ward cover is 0.6. These are dimensionless brace multipliers.
- Counterexample: Live omitted rules keep soft cover 1 / 0.7 / 0.6. Ward under strict still uses 0.6 on both channels. Guard never raises incoming damage.
- Gameplay cost: The trial is isolated, so live Guard still leaks 0.7 on a channel mismatch. A later strict rule would make specialized Guards a channel read.
- Tests: apps/gameserver/test-channel-guards.mts
- Player-facing sentence: A strict Guard covers only its own channel, and Ward still braces both channels more weakly.

### absorb.heal
- Source: apps/gameserver/src/arcadeBattle.ts resolveTurn; packages/protocol/src/expeditionMovePricing.ts PRICE_ABSORB_HEAL; docs/ARCADE-MATH.md E12 channel guards.
- Observable prediction: Live Guard does not heal. With `{ absorbHeal: true }`, a wounded Guard recovers HP equal to the HP that Guard actually prevented, never more. On 4,000 wounded openings the mean heal is 10.953 HP, the max is 15, and heal above prevention is 0.
- Dimensionless scaling: Heal is a fraction of the prevented HP, capped by missing HP. The paid option costs 24 budget points. Prevention uses rounded damage after remaining HP and the 0.60 turn cap.
- Counterexample: A Guard at full HP heals 0 because missing HP is 0. Overtime stops the heal. An unpaid or live Guard restores no HP. Beginner loadouts cannot buy the option.
- Gameplay cost: The option spends 24 loadout points and stays off live combat. Mixed 3v3 absorb-heal overtime is 10.60% versus 0.60% live.
- Tests: apps/gameserver/test-channel-guards.mts
- Player-facing sentence: Absorb-heal is a paid Guard option that can restore only the HP that Guard actually prevented.

### status.zero
- Source: apps/gameserver/src/arcadeBattle.ts resolveStrike; docs/ARCADE-MATH.md E12 channel guards.
- Observable prediction: Live statuses need positive rounded Strike damage. A Guard that reduces the hit to 0 applies no poison, daze, sap, seal or Mend. On 4,000 live openings, status-on-zero is 0.00%. The experiment flag `statusThroughZero` would land status on 41.75% of those openings.
- Dimensionless scaling: Status lands only when rounded damage is greater than 0, then `7/(7+R+W) >= 0.5`. Zero is the dimensionless damage threshold.
- Counterexample: Ward still blocks status when damage lands. Isolated traits may let a status through Guard; live resolveTurn does not. The live default keeps `statusThroughZero` false.
- Gameplay cost: Guard spends the turn to deny both damage and status. Allowing status through zero would spend Guard's denial.
- Tests: apps/gameserver/test-channel-guards.mts
- Player-facing sentence: A Strike that deals no HP does not apply its status.
