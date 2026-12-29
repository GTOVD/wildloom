# Seasonal governance publication

This note is the F11 publication format. It is **not** a ranked launch.
[F10](RANKED-GATE.md) recorded the ranked release gate. Ranked stays off
until every gate row is `pass`. Until then Wildloom stays a trusted-host
prototype: friendly duels, wild hunts, no ladder, no public pick telemetry.

Generate a report from existing balance snapshots:

```sh
pnpm --filter @wildloom/gameserver balance
pnpm --filter @wildloom/gameserver season
```

`balance` writes `apps/gameserver/balance-matchups.json` (B02) and
`balance-uncertainty.json` (B03). `season` reads those files, walks the
C09 habitat survey, and writes `apps/gameserver/season-report.json`.
Generated JSON stays untracked. The generator lives in
`apps/gameserver/season-report.mts`.

## What a season may publish

Every published rate carries:

| Field | Meaning |
| --- | --- |
| `source` | `simulation`, `survey`, or `live` |
| `condition` | The slice the rate is conditional on: policy, opponent, camp census |
| `rate` | Pick rate or win/score rate in `[0, 1]` |
| `sampleCount` | Matches, appearances, or camps behind the rate |
| `uncertainty` | Interval when one exists; otherwise `null` |

Win rates follow the existing balance convention: a draw scores `0.5`,
both seats count, and B03 intervals are paired percentile bootstraps by
seed. Cell-level matchup scores publish their sample count; they do not
yet have bootstrap intervals.

### Simulation block

B02 enumerates every ordered element pair at level 5, 1v1, statuses on,
seeds 0–127, both seats. Because every pair is forced, **simulation pick
rates are uniform**. They measure the diagnostic design, not player
preference. Publish them anyway so a later live report can be compared
against that baseline.

Each policy (`strike`, `ai`) lists:

- overall matches, draws and draw rate
- per element: pick rate, win rate, 95% interval, sample count, W/L/D
- conditional win rate of attacker vs defender, with the cell sample count

### Survey block

The C09 survey is a census of cohort camps on one world seed. Resident
and habitat family rates are the share of camps where that family
appears. Sample count is the camp count. These are encounter rates, not
PvP picks. The survey has no bootstrap interval.

### Live block

`live.available` stays `false` until ranked telemetry exists. Friendly
duels currently scale both parties to level 5 and do not record public
pick or win rates. Do not fill this block from simulation.

### Patch rationale

Each report names the current ruleset, generation version, and the last
kept balance patch. The prototype patch is B08: `DAZE_MULT` `0.7` →
`0.78`, rationale in [ARCADE-MATH.md](ARCADE-MATH.md). A later season
must publish the coefficient or rule that changed, why, and the
before/after sample. Holdout seeds 128–255 stay reserved for that check.

## Governance rules

- **Ranked stays off** while the F10 gate fails. This report must not
  enable matchmaking, rating settlement, or a public ladder.
- **Keep Open Arena available** when that format is live on the host and
  client. Extra level caps must not close it, and leaving it must not
  overwrite earned collection or training. If the format is not wired
  yet, the report records `openArena.status: "planned"` and leaves any
  isolated E14 modules untouched.
- **At most two additional level caps** may be added by vote in a season.
  The live friendly cap is already level 5. Training downscale can fit a
  roster to a format cap, but no vote is open while ranked is off.
- Wild hunts still use trainer level versus `clamp(trainer ± 1)`. That is
  not a PvP cap.

## Sample report fields

A generated `season-report.json` includes:

- `ticket`, `publication`, `ruleset`, `generation`, `generatedAt`
- `livePickTelemetry: false`
- `sources.matchups`, `sources.uncertainty`, `sources.survey`, `sources.wildDifficulty`
- `patch.id`, `patch.coefficient`, `patch.value`, `patch.rationale`
- `governance.rankedLive`, `governance.rankedGate`, `governance.openArena`, `governance.levelCaps`
- `simulation.policies.strike|ai.elements[]` with `pickRate`, `winRate`, `wins`, `losses`, `draws`
- `simulation.policies.strike|ai.conditional[]` with attacker, defender, sample count
- `survey.residentFamilies[]` when the survey is included
- `live.available: false` and `live.reason`

## Remaining gaps

- Ranked is still off: the F10 gate fails, so this is a prototype
  publication, not a live season.
- Live pick and win rates are unpublished.
- B09 wild-difficulty output is console-only and is not ingested.
- Matchup cells have counts but no B03-style intervals.
- Open Arena stays planned until the host and client expose E14.
- No vote UI, account ballot, or extra live level-cap formats exist.
- F11 stays open until a live season can publish after ranked exists.
