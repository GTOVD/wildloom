# Wildloom — implementation queue for small sessions

Start with [current game](EXPEDITION.md). This file is a backlog, **not a
list of implemented features**. Each checkbox is one handoff. Do not read
all 2,000+ lines of V2 or regenerate the whole game to do a small change.

## Copy this into a new coding session

> Work on **A01 only** from `docs/EXPEDITION-QUEUE.md` (replace ID as needed).
> Read the current-game summary in `docs/EXPEDITION.md`, then just the
> files named in the ticket and any direct types/tests. Check `git status`
> first. Preserve unrelated edits. Reproduce or write a failing example,
> implement the smallest compatible slice, run the named checks, and update
> the current-game doc if behavior changed. Do not edit compiled Godot
> exports, `.next`, credentials or live save files. Mark the ticket done
> only if the acceptance condition passes. Append a handoff with the next
> ID, files, commands/results and unresolved risks. If blocked, leave the
> checkbox open and point to the failing assertion or missing decision.

**Start next:** A05 for the most important engineering gap, B04 for balance,
C03 for the most visible world improvement, D05 for the educational loop.
Pick **one**. Within a section work top to bottom unless marked independent.
Dependencies between sections are explicit. New filenames below are proposals.
Keep changes behind a format or feature switch when rules are unsettled.

### Compact paths and checks

- `S/` = `apps/gameserver/src/`; `W/` = `apps/web/src/game/expedition/`;
  `P` = `packages/protocol/src/expedition.ts`; `G` = `packages/worldgen/src/`.
- **Host**: `pnpm --filter @wildloom/gameserver test` and `... typecheck`.
  Extend `apps/gameserver/test-expedition.mts` for service behavior,
  `test-battle.mts` for rules. Test saves must use a temporary directory.
- **Web**: `pnpm --filter @wildloom/web typecheck`; manually test the change
  at 390×844 and 1440×900. Check keyboard and pointer, console and reconnect.
- **Sim**: `pnpm --filter @wildloom/gameserver balance`; compare with
  `docs/ARCADE-MATH.md`. Log rules version, seeds, count, policy, draw rate,
  median duration, tails and paired before/after results. No cherry-picking.
- **Map**: `pnpm --filter @wildloom/worldgen test` plus Host. Include negative
  coordinates, tile boundaries, cold cache and two independent worlds.
- **Full**: Host + Web + `pnpm test` + clean production build away from
  running dev outputs. Never infer public readiness from unit tests alone.

## Baseline delivered

- [x] X01 Guest entry, free three-card rolls, fixed-budget bell-shaped stats,
  one permanent starter per guest and restoration of the chosen identity.
- [x] X02 Shared seeded terrain, cohort camps, movement intents, explicit
  swimming, visible habitat-bound residents and near-level encounters.
- [x] X03 Original illustrated ten-creature cast, animated explorer and
  environment, mobile controls, journal, XP, recruitment, party order.
- [x] X04 Shared simultaneous turn resolver, damped pulse integration,
  reciprocal ten-element chart, statuses, overtime, explanations and simulator.
- [x] X05 Nearby consensual friendly duels, hidden locks, equal levels and
  party sizes, timeout and cancellation, host regression tests.
- [x] A01 Real socket test. `test-wire.mts` covers upgrade, two guests,
  consent, second-seat-first lock, identical results and disconnect.
- [x] A08 Host invitations. World menu shows a copyable origin link.
  `/?world=` waits for confirmation and never puts a guest key in the URL.
- [x] D01 Field lab. Journal experiment uses host damping and `pulseArea`.
  Defense changes exposure independently of the endpoint.
- [x] D02 Chart explorer. The same lab reads live `matchup` reasons for
  every element pair and labels the reverse direction.
- [x] A02 Failure states. Join errors name unreachable host, unreadable
  reply, incomplete ready, older binary host and duplicate tab. Connect
  stays available. `ready.ts` decodes the initial payload.
- [x] A06 Save schema. `save.ts` writes version 1, migrates unversioned
  Expedition files, and rejects a future version without rewriting it.
- [x] B01 Separate chart and effects. `balance.mts` compares statuses on
  vs `{ statuses: false }`. Live defaults stay on. Volt/Stone leads shrink
  without statuses; Bloom stays below 50%.
- [x] C01 Landmarks. Each camp seeds a dry field station. Host and client
  share worldgen coordinates. Landscape draws canopy, map board and lantern.
- [x] E09 Move schema. `expeditionMoves.ts` drafts physical slam, pulse
  blast and brace with stable IDs. Live battles still use the four actions.
- [x] A03 Presence keepalive. Clients heartbeat every 5s. Silent guests
  time out after 15s and release the key. Heartbeats are not movement.
- [x] B02 Matchup report. `balance-matchups.ts` writes a 10×10 JSON report
  from B01 seeds. Seat-swap scores sum to 1. Generated JSON stays untracked.
- [x] D03 Damage calculator. Battle modal forecasts three hypothetical
  rival responses from public snapshots. Preview HP matched 100 examples.
- [x] E10 Pricing. `expeditionMovePricing.ts` prices drafts from expected
  HP swing. Loadouts are still not live.
- [x] A04 Resume transport. Disconnect parks the guest for 20s. Same key
  restores id, position and roster. Stale close events are ignored.
- [x] B03 Uncertainty. Paired 95% bootstrap intervals by seed. Constant
  score is zero-width. Seeds 128–255 stay reserved.
- [x] C02 Navigation. Journal map is north-up and local: explored cells,
  player, water, nearest station. Tiles use floor(world px / 16).
- [x] D04 Wetness research. Isolated `wetness.ts` relaxes toward humidity
  with τ = 8 turns. Live battles unchanged.

## A · Make a friend's hosted game dependable

- [ ] **A05 Resume combat.** After A04, suspend the deadline once per match
  during grace. Restore the exact turn, pending flag and remaining clock to
  each seat; on expiry use explicit cancellation for friendlies. Host + Web.
- [ ] **A07 Durable acknowledgement.** After A06, stage changes as copies,
  write atomically, then publish rewards. On a failed write keep old state
  and show Retry; replaying the same reward must not grant twice. Simulate
  a write error without touching real directories. Host + Web.
- [ ] **A09 Host operations.** `S/index.ts`, `infra/`, deployment notes.
  Separate guest service from classic dev-only endpoints, enforce allowed
  origins, finite message sizes, admission/connection limits and configured
  capacity. Document TLS, backups and restore. Verify two clients through
  a local reverse proxy and a clean restart. Full + A01.
- [ ] **A10 Interest area.** `S/expedition.ts`, P, `W/connection.ts`. Send
  only nearby explorers plus global count. Test crossing region edges without
  ghosts. Measure bytes/sec and tick p95 at 1, 10, 50 controlled local guests.
  Keep position truth on the host. Host + Web.

## B · Balance before adding more power

- [ ] **B04 Counter registry.** `S/counters.ts`, `test-battle.mts`. Declare
  how to answer each action and status, including timing and price in turns.
  Fail if an effect lacks a reachable answer or cites a nonexistent action.
  Provide one witnessed sequence for each claim. Host.
- [ ] **B05 Local payoff matrix.** `apps/gameserver/payoffs.mts`. Resolve all
  legal action pairs from identical cloned snapshots. Score HP fraction plus
  two-turn continuation value. Do not count unavailable Switch. Verify seat
  reversal negates net utility. Host.
- [ ] **B06 Strategy check.** After B05, solve finite matrix games with
  bounded regret matching. Validate uniform one-third on a synthetic symmetric
  three-action cycle. Report exploitability and state-dependent low use;
  zero usage in one state is not proof of global domination. Sim.
- [ ] **B07 Sweeper policies.** Add setup-heavy, defensive, tactical switch
  and counter-reading policies. Run mirrored 3v3 vs mixed at levels 5, 25,
  100. Record win/draw, turns, boost peaks and interruptions. Goal: near
  50% vs balanced; no automatic cap. Sim.
- [ ] **B08 First tuning patch.** After B01–B07, change **one** coefficient or
  resistance pairing with rationale. Keep neutral opening mean 25–35%,
  3v3 median 20–35 turns under mixed policy, hard termination, 60% cap.
  Seek 45–55% per element on multiple policies and untouched seeds. Revert
  the experiment if regression outweighs benefit. Update math doc. Host + Sim.
- [ ] **B09 Wild difficulty.** Measure current 1v1, 2v1 and 3v1 win rates
  by relative level and starter. Try optional pack encounters with explicit
  preview; never automatically replace easy solo hunts. Host + Sim + Web.

## C · Make travel worth doing

- [ ] **C03 Discovery persistence.** After A06/C02, store compact region
  exploration in bounded pages. Reopening the same seed restores fog;
  a different seed must not inherit old geography. Host + Web.
- [ ] **C04 Tree and cliff collision.** Extract the existing decorative
  placement math into G. Define trunk bases only, not canopy rectangles.
  Server slides along obstacles. Check camp exits, narrow channels and
  resident reachability across 100 seeds before enabling. Map + Web.
- [ ] **C05 Path coherence.** After C01/C04, use a shared region-edge point
  to connect trails between stations. No path through deep water without
  a bridge. Verify adjoining regions generated in either order. Map.
- [ ] **C06 Bridges.** Add crossing surfaces to G and `S/expedition.ts`.
  A player on a bridge is dry and cannot meet swimmers. Distinguish deck
  from shoreline visually. Test entering from both banks. Map + Web.
- [ ] **C07 Living residents.** `S/ecology.ts`, `W/landscape.ts`. Give a
  resident a tiny deterministic patrol within its medium, not random per
  frame. Keep the identity tied to home, use actual host distance for Meet.
  Stationary low-motion mode must still show true position. Host + Web.
- [ ] **C08 Variety.** `W/fauna.ts`, P. Add bounded markings or crest shapes
  from a public appearance variant. Same variant on card, map, battle and
  journal; variants never imply rarity power. Test all ten at 40 and 180 px.
- [ ] **C09 Habitat audit.** `apps/gameserver/survey.mts`. Sample realistic
  routes from every camp; report steps to first water, unique families and
  inaccessible habitats. Add a fixture for each rare biome. Map.
- [ ] **C10 Weather.** After C09, `G/weather.ts`. Seed regional rain, wind
  and sun on a host time index. Start cosmetic; client clock changes must
  not change conditions. Check transition seams and low-motion settings.
- [ ] **C11 Time ecology.** After C10, vary resident weights by weather and
  light. Preserve common daytime access, no real-time-only power. Announce
  rotations; never replace a creature already in battle. Host + Map.
- [ ] **C12 Exploration jobs.** After C01/A06, add one station request:
  observe a meadow spirit, swim, return. One-time cosmetic field patch,
  not stats. Test out-of-order steps, repeat visits and reconnect. Host + Web.
- [ ] **C13 Gathering.** After C12, seed three renewable noncombat resources.
  Host verifies distance and personal cooldown. Add collection notes and
  pack capacity; no grinding required for duel eligibility. Host + Web.
- [ ] **C14 Homestead.** After C13, prototype a private station garden.
  One plant, soil moisture, watering, bounded elapsed-time growth, and a
  dye reward. Test under/overwatering and offline return. No paid speedups.

## D · Learn a physical principle through play

- [ ] **D05 Wetness experiment.** After D04/B08, add an opt-in lab format:
  ion-rich water changes electrical transfer; drying costs an action.
  Include a falsifiable prediction, mechanism, exception and counter.
  Mirror both seats and quantify who benefits before live use. Host + Sim.
- [ ] **D06 Heat transfer.** After D05, implement a separate controlled
  example for heat capacity vs energy deposited. Compare equal energy into
  two masses. Validate unit consistency; no claim that fantasy HP is joules.
- [ ] **D07 Ecology notebook.** Add observation prompts for all ten regions
  and answers visible after encounter, not a mandatory quiz. Cite reviewed
  science sources in a new content ledger. Show assumptions and where the
  metaphor breaks. Web + subject review.
- [ ] **D08 Evidence standard.** For every new effect require source,
  observable prediction, dimensionless scaling, counterexample, gameplay
  cost, tests and a player-facing sentence. Lint incomplete entries. Host.

## E · Progression, composition and competitive formats

- [ ] **E01 Ruleset ID.** Add immutable version IDs to previews, saves and
  simulations. Record generation version per identity so a patch cannot
  silently reroll old companions. Include an old fixture. After A06. Host.
- [ ] **E02 Team preview.** P, `S/expedition.ts`, W. Add a ready stage showing
  all six possible candidates with stats, traits, resistance and loadout.
  Declining or timing out cancels before a turn. Host + Web.
- [ ] **E03 Bring three.** After E02, each side privately chooses three
  distinct slots of six and order. Preserve short-roster friendly fallback.
  Reveal both once locked; reject duplicates or unowned choices. Host + Web.
- [ ] **E04 Directed switches.** Add a target index to the existing action
  contract and replay log. Validate live bench, reset boosts, incoming
  target takes hit. Handle simultaneous KO replacements. Host + Sim + Web.
- [ ] **E05 Dual elements.** After B08/E01, trial two affinities via geometric
  mean and a single affinity bonus. Keep multipliers within [2/3,1.5].
  Evaluate every pair; no unrestricted double resistance. Host + Sim.
- [ ] **E06 Traits.** After B04, design two visible sidegrades per family,
  each with a drawback, counter and budget. Make single-trait tests before
  allowing combinations. No silent proc chances. Host + Sim.
- [ ] **E07 Training ledger.** After A07/E01, level grants reallocatable
  points from existing growth, not bonus stats. Add per-axis cap and integer
  conservation tests through level 100 and format downscaling. Host.
- [ ] **E08 Training UI.** After E07, preview before/after, remaining points,
  caps and a reversible reset. Host rejects negative balances and stale
  edits. Initial respec free until currency exists. Host + Web.
- [ ] **E11 Loadout.** After E10, equip up to eight priced moves per creature.
  Require a legal default when Seal acts. Preserve current simple controls
  as a beginner preset. Server recomputes costs; never trust client totals.
- [ ] **E12 Channel guards.** After E11, test strict physical/special/ward
  separation vs current soft cover. Add absorb-heal only as paid option,
  never exceeding actual prevention. Explicitly decide whether statuses
  penetrate zero damage. Publish before/after simulation. Host + Sim.
- [ ] **E13 Cooldown experiment.** After E11, compare no cooldown vs one-turn
  cooldown vs repetition decay. Track dead turns, dominant moves and match
  length. Always leave a valid action; reject forced skipped turns.
- [ ] **E14 Open Arena.** After E03/E11, create isolated temporary teams at
  a fixed level with all options available. Verify leaving the format never
  overwrites earned collection or training. Host + Web.
- [ ] **E15 Earned unlocks.** After A07/E10, add a transaction ledger for
  cosmetic rewards, sidegrade unlocks and respec. Price revision invalidates
  builds with a one-time refund. No real-money power. Host.

## F · Trust, replays and the larger arcade

- [ ] **F01 Replay contract.** After E01, persist initial exact rosters,
  seed, ruleset, action pairs, timeout defaults, terminal reason and result.
  Redact guest keys. Re-simulate a complete match and compare every HP value.
- [ ] **F02 Replay viewer.** After F01, render stored turns with step back,
  forward and text transcript. Handle unknown rules versions explicitly.
  Do not send gameplay intents while watching. Web.
- [ ] **F03 Private links.** Add expiring invite codes, rematch by mutual
  choice and delayed read-only spectating. No unrevealed moves in public
  events. Host + Web.
- [ ] **F04 Timers.** After A05, separate 15–20 second decision window from
  a bounded, debited bank. Test unequal deadlines, exact-boundary submissions,
  pauses and defaults. Show both clocks. Host + Web.
- [ ] **F05 Fairness protocol.** After F01/F04, document the trusted-host
  model and implement independently reviewed commitments using established
  libraries, canonical encodings and fresh nonces. Verify honest transcripts
  and reject mismatches without publishing secrets. Seed publication alone
  cannot prove hidden simultaneous choices. No ranked claim before review.
- [ ] **F06 Account opt-in.** After A07, add a signed server-issued handoff
  from the existing Auth.js route. Confirm ownership before attaching a guest
  collection. Resolve conflicts with preview + explicit choice; never merge
  by display name. Test idempotent import and rollback. Full.
- [ ] **F07 Rating math.** `packages/rating` (new). Pure functions for
  placement after 10 games: opponent mean + 400 × (wins − losses)/games.
  Draw = 0.5. After placement use published Elo with K=20. Test equal
  ratings, upset, draw and established-vs-placer one-way protection.
- [ ] **F08 Rating storage.** After F06/F07, add isolated `(game,format)`
  ratings and unique match result ID. Settle once in one database transaction.
  Race duplicate submissions and confirm exactly one delta. Full.
- [ ] **F09 Matchmaking.** After F08, queue by public rating proximity only,
  widen with waiting time. Simulate sparse queues, calibration bots, placer
  isolation and helper opt-out. Show wait and win/loss stakes before play.
- [ ] **F10 Ranked release gate.** Require F05, reconnect, replay, moderation,
  privacy review, placements, integrity monitoring, capacity test and a
  rollback plan. Start with one ladder. No inactivity rating decay.
- [ ] **F11 Seasonal governance.** After F10, publish conditional pick and
  win rates with sample counts, uncertainty and patch rationale. Vote on
  at most two additional level caps. Keep Open Arena available.
- [ ] **F12 Second game.** Only after the first ladder works: extract generic
  account, result, replay and timer interfaces. Build an original alternating
  trajectory duel behind those interfaces. No creature-specific assumptions
  in the generic service. Third-game planning waits for adoption data.

## G · Art, accessibility and quality (independent unless noted)

- [ ] **G01 Combat motion.** Animate a short directional impulse, shield ring,
  boost flare and HP delta from resolved events. Skip motion when requested,
  never delay submission/clock. Web.
- [ ] **G02 Readability.** Give each family an original symbol and text
  fallback. Test red/green color deficiency, 200% zoom, 320px layout,
  long names, screen reader turn announcements and keyboard-only play.
- [ ] **G03 Audio.** Add user-enabled original synthesized footfalls, water
  and four turn cues. Start only on gesture, persist mute/volume, stop when
  hidden and provide equivalent visual cues. Web.
- [ ] **G04 Frame budget.** Profile cold camp, 60 seconds walking diagonally,
  crossing water and returning. Record frame p50/p95, memory, cache size and
  device. Reuse repeated static artwork before lowering visual detail.
- [ ] **G05 Browser tests.** Automate first roll, confirm, reload, one wild
  fight, swimming and duel on two isolated contexts. Pin test seed and saves
  outside real profiles. Fail on console exceptions or unresolved modal state.
- [ ] **G06 Browser matrix.** After G05, repeat Chromium/Firefox/WebKit,
  high DPI, phone portrait/landscape, touch capture loss and offline resume.
  Keep screenshots and reproduction notes for regressions, not generated builds.
- [ ] **G07 Content provenance.** Record original art/code authorship and
  licenses for imported content. No ripped assets, character imitations or
  franchise marketing. Arrange IP and privacy review before public launch.

## Decision log and handoff

Default now: five stats, one element, auto-selected damage channel, partial
off-channel guards, no heal on guard, no boost passing, guard decay rather
than global cooldowns, automatic replacement and 1–3 equal-size friendly
teams. These are **prototype decisions**, not permanent competitive rules.
Prefer a small tested counter over hidden RNG. Never imply equal budgets
guarantee equal strength. Keep PvP separate from progression rewards.

Append one line per session:

`date | ticket | changed files | checks + measured result | remaining risk | next ticket`

2026-12-28 | X01–X05, A01, A08, D01, D02 | Expedition web, host, protocol,
battle math, field lab | 18 host tests including real sockets + 30 shared
tests; desktop/phone guest smoke; level-5 mean neutral hit 29.64% | AI
element scores 44.94–56.07%; restart any gameserver started before
`/expedition`; no ranked deployment | A02 or B01
2026-12-28 | A02, A06, B01, C01, E09 | join decoder, save v1, status-off
sim, camp stations, move templates | 25 host tests + 35 shared tests;
web/host/protocol/worldgen typecheck | statuses-off Ferro/Zephyr still
spread; E10/E11 not live; restart host after pull | A03 or B02
2026-12-28 | D03 | protocol, arcadeBattle preview helper, expedition host,
DamageCalc battle UI, host tests | 33 host tests; 100 preview HP matches;
web/host/protocol typecheck; battle calculator smoke | restart host after
pull; preview rides on `duel` | D04
2026-12-28 | A03, B02, D03, E10 | heartbeat, matchup JSON, damage calc,
move prices | 33 host tests + 35 shared tests; typecheck | background tabs
may miss 5s heartbeats; E11 loadouts not live; restart host after pull | A04 or B03
2026-12-28 | A04, B03, C02, D04 | 20s resume, bootstrap intervals, journal
map, wetness prototype | host/shared tests + typecheck | combat resume still
A05; explored trail is session-only; restart host after pull | A05 or B04
