# Seasonal governance publication

This note is the F11 publication format. It is **not** a ranked launch.
[F10](RANKED-GATE.md) recorded the ranked release gate. Ranked stays off
until every gate row is `pass`. Until then Wildloom stays a trusted-host
prototype: friendly duels, wild hunts, no ladder. Finished unrated matches
record aggregate pick and win counts for the season report.

Generate a report from existing balance snapshots:

```sh
pnpm --filter @wildloom/gameserver balance
pnpm --filter @wildloom/gameserver season
```

`balance` writes `apps/gameserver/balance-matchups.json` (B02) and
`balance-uncertainty.json` (B03). `season` reads those files, walks the
C09 habitat survey, and writes `apps/gameserver/season-report.json`.
It also reads or writes the closed vote record
`apps/gameserver/season-vote.json`. When
`EXPEDITION_SAVES/season-telemetry.json` (default
`data/expedition/season-telemetry.json`) holds finished friendly or wild
matches, `season` ingests those live counts. If that file is missing or
empty, published rates fall back to the simulation block. Generated JSON
stays untracked. The generator lives in `apps/gameserver/season-report.mts`.
The vote record lives in `apps/gameserver/src/seasonVote.ts`. Live counts
are recorded in `apps/gameserver/src/seasonTelemetry.ts`. The live host
serves the closed record at `GET /season-vote` without opening ballots.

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
seed. Live pick and win rates use a 95% Wilson score interval once the
sample count is at least 30; a smaller live sample keeps the count and
publishes `uncertainty: null`. Cell-level matchup scores publish their
sample count; they do not yet have bootstrap intervals.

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

Finished friendly duels and wild hunts append aggregate pick and win
counts to `season-telemetry.json` under the save directory. The store
keeps match ids for de-duplication and never stores guest keys, names, or
save digests. Friendly counts use both opening rosters. Wild counts use
the trainer roster only. Cancelled matches, disconnects, and Open Arena
bouts are excluded. Ranked stays off.

When that file has at least one finished match, `live.available` is
`true` and every live rate carries `source: "live"` plus a `sampleCount`.
When the file is absent or empty, `live.available` stays `false`,
`live.fallback` is `simulation`, and the report still publishes the B02/B03
simulation sample counts. Do not fill the live block from simulation.

Live uncertainty is a **Wilson score interval** at 95%, computed from
the published counts. B03 paired bootstrap needs per-seed clusters;
live telemetry stores aggregates only, so that bootstrap is not reused
here. Pick-rate trials are opening-roster appearances. Win-rate trials
are that element's picks, and a draw counts as half a success so the
interval matches `score = win + 0.5 draw`. If `sampleCount` is below
30, the rate and count still publish and `uncertainty` is `null`. The
helpers live in `apps/gameserver/src/seasonTelemetry.ts`.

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

## Closed level-cap vote record

While ranked is off, F11 publishes a **closed** vote record. The record
can list at most two additional level caps. Listing a cap does not open
a ballot, enable a live format, or change friendly duels.

| Field | Closed-record value |
| --- | --- |
| `status` | `closed` |
| `voteOpen` | `false` |
| `rankedLive` | `false` |
| `liveFriendly` | `5` |
| `maxAdditional` | `2` |
| `additional` | 0–2 distinct caps in `1–100`, excluding level 5 |
| `liveAdditional` | `[]` |
| `openArenaKept` | `true` |
| `ballots` | `[]` |

A third extra cap is rejected. Opening the vote or casting a ballot is
rejected while ranked is off. The live host still scales friendly duels
to level 5. Open Arena stays available beside any listed caps.

`GET /season-vote` returns the closed record, the live friendly L5 cap,
Open Arena availability, and `ballotsClosed: true`. The journal panel
shows that same snapshot. The route does not accept a ballot, does not
open the vote, and does not publish listed extra caps as live formats.
If `season-vote.json` is absent, the host serves the default closed
record and does not write the file.

Default record, used when `season-vote.json` is absent:

```json
{
  "ticket": "F11",
  "kind": "level-cap-vote",
  "status": "closed",
  "voteOpen": false,
  "rankedLive": false,
  "liveFriendly": 5,
  "maxAdditional": 2,
  "additional": [],
  "liveAdditional": [],
  "openArenaKept": true,
  "ballots": []
}
```

## Sample report fields

A generated `season-report.json` includes:

- `ticket`, `publication`, `ruleset`, `generation`, `generatedAt`
- `livePickTelemetry` (`true` when live counts exist)
- `sources.matchups`, `sources.uncertainty`, `sources.survey`, `sources.wildDifficulty`
- `patch.id`, `patch.coefficient`, `patch.value`, `patch.rationale`
- `governance.rankedLive`, `governance.rankedGate`, `governance.openArena`, `governance.vote`, `governance.levelCaps`
- `simulation.policies.strike|ai.elements[]` with `pickRate`, `winRate`, `wins`, `losses`, `draws`
- `simulation.policies.strike|ai.conditional[]` with attacker, defender, sample count
- `survey.residentFamilies[]` when the survey is included
- `live.available`, `live.reason`, and when live counts exist:
  `live.matches`, `live.sampleCount`, `live.friendly`, `live.wild`

## Remaining gaps

- Ranked is still off: the F10 gate fails, so this is a prototype
  publication, not a ranked season.
- B09 wild-difficulty output is console-only and is not ingested.
- Matchup cells have counts but no B03-style intervals.
- Open Arena stays available on the current host and client. Extra listed
  caps must not close it.
- The vote record is closed. The journal shows a read-only panel for that
  record. There is still no account ballot or extra live level-cap
  format. Listed caps stay unpublished as live play. Ballots stay closed
  while ranked is off.
- This remains a prototype publication while ranked is off.
