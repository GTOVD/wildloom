# Heat-capacity lab

December 28, 2026 · Ticket D06. This is an isolated controlled example.
It is not live Expedition combat, and it is not the D05 wetness lab.

Related: [evidence](EVIDENCE.md) · [queue](EXPEDITION-QUEUE.md) ·
[current game](EXPEDITION.md)

## Principle

The same deposited energy does not produce the same temperature change.
Temperature rise depends on heat capacity.

## Equations

```text
C  = m c
ΔT = Q / C
T1 = T0 + ΔT
Q  = C ΔT = m c ΔT
```

Lab SI units, used only in this example:

| Quantity | Symbol | Unit |
|---|---|---|
| mass | m | kg |
| specific heat | c | J/(kg·K) |
| heat capacity | C | J/K |
| deposited energy | Q | J |
| temperature | T | K |

The identity `Q = C ΔT` is the unit check. If two samples receive the same
`Q`, then `ΔT_a / ΔT_b = C_b / C_a`.

## Stated fixture

- Sample A: 1 kg water, `c = 4184`, start `293.15 K`
- Sample B: 1 kg iron, `c = 449`, start `293.15 K`
- Equal deposit: `Q = 4184 J`

Outcomes:

- Water: `C = 4184`, `ΔT = 1 K`
- Iron: `C = 449`, `ΔT = 4184/449 ≈ 9.318 K`

Doubling the water mass at the same `Q` halves `ΔT`. Equal heat capacities
give equal rises.

## Where the metaphor stops

Fantasy HP is not joules. Strike damage and HP are game scores. This lab
does not convert HP, Strike damage, or wetness into energy. Live battles
do not read `packages/combat/src/heat.ts`.

The example also stops at a single-phase temperature change. Melting,
boiling, heat loss to the surroundings, and the V2 `heat_load` accumulator
are outside this fixture.

## Code and tests

- Rule: `packages/combat/src/heat.ts`
- Tests: `packages/combat/test/heat.test.ts`
- Journal panel: `apps/web/src/game/expedition/HeatLab.tsx`

```sh
pnpm --filter @wildloom/combat test
```
