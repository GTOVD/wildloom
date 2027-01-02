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

**Restored design (2026-12-29):** live `/` now uses 12 scientific affinities, catalog species names, generated spawn abilities, the ability creator, and V2 `resolveHit` contact plus accumulator ticks. Ranked stays off.

**Start next:** remaining ranked-gate gaps (F05 review, privacy review,
live placements, integrity, rollback, first ladder). F12 waits until
the first ladder works.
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
  Use `pnpm build:full`, which writes `apps/web/.next-full`, forces
  `AUTH_DEV_BYPASS=0`, and leaves the live `.next` directory alone. On
  Windows without Developer Mode the web build copies standalone package
  files and reconnects them with junctions when symlink creation returns
  EPERM.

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
  HP swing. E11 now equips those prices; live combat still uses four actions.
- [x] A04 Resume transport. Disconnect parks the guest for 20s. Same key
  restores id, position and roster. Stale close events are ignored.
- [x] B03 Uncertainty. Paired 95% bootstrap intervals by seed. Constant
  score is zero-width. Seeds 128–255 stay reserved.
- [x] C02 Navigation. Journal map is north-up and local: explored cells,
  player, water, nearest station. Tiles use floor(world px / 16).
- [x] D04 Wetness research. Isolated `wetness.ts` relaxes toward humidity
  with τ = 8 turns. Live battles unchanged.
- [x] A05 Resume combat. First disconnect pauses the turn clock once.
  Resume restores turn, pending and remaining time. Grace expiry cancels.
- [x] B04 Counter registry. `counters.ts` names a reachable answer for
  every action and status, with a witnessed sequence.
- [x] B05 Local payoff matrix. `payoffs.mts` scores legal pairs from cloned
  snapshots. Seat reversal negates net utility.
- [x] **C04 geometry only.** Shared trunk bases live in worldgen. Camp
  trunk clearance opened walker-4 exits; live sliding is on. Cliffs stay
  walkable.
- [x] A07 Durable acknowledgement. Failed writes keep old state and show
  Retry. The same reward is granted once.
- [x] B06 Strategy check. Regret matching recovers 1/3 on a cycle. Live
  B05 exploitability stayed near zero. Guard use is state-dependent.
- [x] B07 Sweeper policies. Setup-heavy and tactical-switch sit near 50%
  vs mixed. Counter-reading is stronger. Setup still has no cap.
- [x] C07 Living residents. Deterministic in-medium patrol. Meet uses the
  live host point.
- [x] C08 Variety. Cosmetic look 0–3 from identity seed. Same look on
  card, journal, battle and map.
- [x] C09 Habitat audit. `survey.mts` walks every camp. High Aerie is
  generated but outside the 48-tile sample.
- [x] E06 Traits. Twenty sidegrades behind `{ traits: true }`. Live
  defaults stay untraited unless a family-matching sidegrade is unlocked.
- [x] F07 Rating math. `@wildloom/rating` placement and Elo K=20.
- [x] G07 Content provenance. `docs/CONTENT-PROVENANCE.md` inventories
  original work and open review items. Not a completed legal review.

## A · Make a friend's hosted game dependable

- [x] **A09 Host operations.** `S/index.ts`, `infra/`, deployment notes.
  Separate guest service from classic dev-only endpoints, enforce allowed
  origins, finite message sizes, admission/connection limits and configured
  capacity. Document TLS, backups and restore. Verify two clients through
  a local reverse proxy and a clean restart. Full + A01.
- [x] **A10 Interest area.** `S/expedition.ts`, P, `W/connection.ts`. Send
  only nearby explorers plus global count. Test crossing region edges without
  ghosts. Measure bytes/sec and tick p95 at 1, 10, 50 controlled local guests.
  Keep position truth on the host. Host + Web.

## B · Balance before adding more power

- [x] **B08 First tuning patch.** After B01–B07, change **one** coefficient or
  resistance pairing with rationale. Keep neutral opening mean 25–35%,
  3v3 median 20–35 turns under mixed policy, hard termination, 60% cap.
  Seek 45–55% per element on multiple policies and untouched seeds. Revert
  the experiment if regression outweighs benefit. Update math doc. Host + Sim.
  Kept `DAZE_MULT` 0.7 → 0.78. Always-strike is in 45–55% on report and
  holdout seeds; AI still misses Stone/Ferro.
- [x] **B09 Wild difficulty.** Measure current 1v1, 2v1 and 3v1 win rates
  by relative level and starter. Try optional pack encounters with explicit
  preview; never automatically replace easy solo hunts. Host + Sim + Web.
  Mixed solo wins: 1v1 67.37%, 2v1 95.03%, 3v1 99.41%. Meet stays solo.
  Pack encounter opens a preview; `packStart` is required to fight.

## C · Make travel worth doing

- [x] **C03 Discovery persistence.** After A06/C02, store compact region
  exploration in bounded pages. Reopening the same seed restores fog;
  a different seed must not inherit old geography. Host + Web.
- [x] **C04 Tree and cliff collision.** Extract the existing decorative
  placement math into G. Define trunk bases only, not canopy rectangles.
  Server slides along obstacles. Check camp exits, narrow channels and
  resident reachability across 100 seeds before enabling. Map + Web.
  Camp trunk clearance keeps walker radius 4. Live sliding is on. Cliffs
  and stones stay walkable.
- [x] **C05 Path coherence.** After C01/C04, use a shared region-edge point
  to connect trails between stations. No path through deep water without
  a bridge. Verify adjoining regions generated in either order. Map.
- [x] **C06 Bridges.** Add crossing surfaces to G and `S/expedition.ts`.
  A player on a bridge is dry and cannot meet swimmers. Distinguish deck
  from shoreline visually. Test entering from both banks. Map + Web.
- [x] **C10 Weather.** After C09, `G/weather.ts`. Seed regional rain, wind
  and sun on a host time index. Start cosmetic; client clock changes must
  not change conditions. Check transition seams and low-motion settings.
- [x] **C11 Time ecology.** After C10, vary resident weights by weather and
  light. Preserve common daytime access, no real-time-only power. Announce
  rotations; never replace a creature already in battle. Host + Map.
- [x] **C12 Exploration jobs.** After C01/A06, add one station request:
  observe a meadow spirit, swim, return. One-time cosmetic field patch,
  not stats. Test out-of-order steps, repeat visits and reconnect. Host + Web.
- [x] **C13 Gathering.** After C12, seed three renewable noncombat resources.
  Host verifies distance and personal cooldown. Add collection notes and
  pack capacity; no grinding required for duel eligibility. Host + Web.
- [x] **C14 Homestead.** After C13, prototype a private station garden.
  One plant, soil moisture, watering, bounded elapsed-time growth, and a
  dye reward. Test under/overwatering and offline return. No paid speedups.

## D · Learn a physical principle through play

- [x] **D05 Wetness experiment.** After D04/B08, add an opt-in lab format:
  ion-rich water changes electrical transfer; drying costs an action.
  Include a falsifiable prediction, mechanism, exception and counter.
  Mirror both seats and quantify who benefits before live use. Host + Sim.
- [x] **D06 Heat transfer.** After D05, implement a separate controlled
  example for heat capacity vs energy deposited. Compare equal energy into
  two masses. Validate unit consistency; no claim that fantasy HP is joules.
- [x] **D07 Ecology notebook.** Add observation prompts for all ten regions
  and answers visible after encounter, not a mandatory quiz. Cite reviewed
  science sources in a new content ledger. Show assumptions and where the
  metaphor breaks. Web + subject review.
  Source review on 2026-12-29 rechecked all ten answers against the cited
  pages, corrected claims that went past those pages, and kept assumptions
  and metaphor breaks. Not a named specialist signature.
- [x] **D08 Evidence standard.** For every new effect require source,
  observable prediction, dimensionless scaling, counterexample, gameplay
  cost, tests and a player-facing sentence. Lint incomplete entries. Host.

## E · Progression, composition and competitive formats

- [x] **E01 Ruleset ID.** Add immutable version IDs to previews, saves and
  simulations. Record generation version per identity so a patch cannot
  silently reroll old companions. Include an old fixture. After A06. Host.
- [x] **E02 Team preview.** P, `S/expedition.ts`, W. Add a ready stage showing
  all six possible candidates with stats, traits, resistance and loadout.
  Declining or timing out cancels before a turn. Host + Web.
- [x] **E03 Bring three.** After E02, each side privately chooses three
  distinct slots of six and order. Preserve short-roster friendly fallback.
  Reveal both once locked; reject duplicates or unowned choices. Host + Web.
- [x] **E04 Directed switches.** Add a target index to the existing action
  contract and replay log. Validate live bench, reset boosts, incoming
  target takes hit. Handle simultaneous KO replacements. Host + Sim + Web.
- [x] **E05 Dual elements.** After B08/E01, trial two affinities via geometric
  mean and a single affinity bonus. Keep multipliers within [2/3,1.5].
  Evaluate every pair; no unrestricted double resistance. Host + Sim.
- [x] **E07 Training ledger.** After A07/E01, level grants reallocatable
  points from existing growth, not bonus stats. Add per-axis cap and integer
  conservation tests through level 100 and format downscaling. Host.
- [x] **E08 Training UI.** After E07, preview before/after, remaining points,
  caps and a reversible reset. Host rejects negative balances and stale
  edits. Initial respec free until currency exists. Host + Web.
- [x] **E11 Loadout.** After E10, equip up to eight priced moves per creature.
  Require a legal default when Seal acts. Preserve current simple controls
  as a beginner preset. Server recomputes costs; never trust client totals.
  Equipped Slam/Blast/Brace now resolve live when `EXPEDITION_CUSTOM_MOVES_LIVE`
  is on; beginner Strike/Guard/Setup/Switch stays the default preset.
- [x] **E12 Channel guards.** After E11, test strict physical/special/ward
  separation vs current soft cover. Add absorb-heal only as paid option,
  never exceeding actual prevention. Explicitly decide whether statuses
  penetrate zero damage. Publish before/after simulation. Host + Sim.
  Live Guard stays on soft cover. Strict channels, paid absorb-heal and
  status-through-zero stay behind switches. Statuses do not penetrate
  zero rounded damage.
- [x] **E13 Cooldown experiment.** After E11, compare no cooldown vs one-turn
  cooldown vs repetition decay. Track dead turns, dominant moves and match
  length. Always leave a valid action; reject forced skipped turns.
- [x] **E14 Open Arena.** After E03/E11, create isolated temporary teams at
  a fixed level with all options available. Verify leaving the format never
  overwrites earned collection or training. Host + Web.
- [x] **E15 Earned unlocks.** After A07/E10, add a transaction ledger for
  cosmetic rewards, sidegrade unlocks and respec. Price revision invalidates
  builds with a one-time refund. No real-money power. Host.

## F · Trust, replays and the larger arcade

- [x] **F01 Replay contract.** After E01, persist initial exact rosters,
  seed, ruleset, action pairs, timeout defaults, terminal reason and result.
  Redact guest keys. Re-simulate a complete match and compare every HP value.
- [x] **F02 Replay viewer.** After F01, render stored turns with step back,
  forward and text transcript. Handle unknown rules versions explicitly.
  Do not send gameplay intents while watching. Web.
- [x] **F03 Private links.** Add expiring invite codes, rematch by mutual
  choice and delayed read-only spectating. No unrevealed moves in public
  events. Host + Web.
- [x] **F04 Timers.** After A05, separate 15–20 second decision window from
  a bounded, debited bank. Test unequal deadlines, exact-boundary submissions,
  pauses and defaults. Show both clocks. Host + Web.
- [x] **F05 Fairness protocol.** After F01/F04, document the trusted-host
  model and implement independently reviewed commitments using established
  libraries, canonical encodings and fresh nonces. Verify honest transcripts
  and reject mismatches without publishing secrets. Seed publication alone
  cannot prove hidden simultaneous choices. No ranked claim before review.
  `docs/FAIRNESS.md` and `fairness.ts`; live locks stay trusted-host.
- [x] **F06 Account opt-in.** After A07, add a signed server-issued handoff
  from the existing Auth.js route. Confirm ownership before attaching a guest
  collection. Resolve conflicts with preview + explicit choice; never merge
  by display name. Test idempotent import and rollback. Full.
  Guest play stays available. Live Google attach is untested while OAuth is unset.
- [x] **F08 Rating storage.** After F06/F07, add isolated `(game,format)`
  ratings and unique match result ID. Settle once in one database transaction.
  Race duplicate submissions and confirm exactly one delta. Full.
  The host mounts a file rating store. Nearby duels stay unrated while ranked is off.
- [x] **F09 Matchmaking.** After F08, queue by public rating proximity only,
  widen with waiting time. Simulate sparse queues, calibration bots, placer
  isolation and helper opt-out. Show wait and win/loss stakes before play.
  Queue and preview live in `@wildloom/matchmaking`. Ranked live play stays off.
- [x] **F10 Ranked release gate.** Require F05, reconnect, replay, moderation,
  privacy review, placements, integrity monitoring, capacity test and a
  rollback plan. Start with one ladder. No inactivity rating decay.
  Gate recorded in `docs/RANKED-GATE.md`. Ranked stays off.
- [x] **F11 Seasonal governance.** After F10, publish conditional pick and
  win rates with sample counts, uncertainty and patch rationale. Vote on
  at most two additional level caps. Keep Open Arena available.
  Live friendly/wild rates publish sample counts and a 95% Wilson score
  interval when the sample is at least 30. The closed vote lists at most
  two extra caps. The journal shows that closed record. Open Arena stays
  available. Ranked stays off; ballots stay closed.
- [ ] **F12 Second game.** Only after the first ladder works: extract generic
  account, result, replay and timer interfaces. Build an original alternating
  trajectory duel behind those interfaces. No creature-specific assumptions
  in the generic service. Third-game planning waits for adoption data.

## G · Art, accessibility and quality (independent unless noted)

- [x] **G01 Combat motion.** Animate a short directional impulse, shield ring,
  boost flare and HP delta from resolved events. Skip motion when requested,
  never delay submission/clock. Web.
- [x] **G02 Readability.** Give each family an original symbol and text
  fallback. Test red/green color deficiency, 200% zoom, 320px layout,
  long names, screen reader turn announcements and keyboard-only play.
- [x] **G03 Audio.** Add user-enabled original synthesized footfalls, water
  and four turn cues. Start only on gesture, persist mute/volume, stop when
  hidden and provide equivalent visual cues. Web.
- [x] **G04 Frame budget.** Profile cold camp, 60 seconds walking diagonally,
  crossing water and returning. Record frame p50/p95, memory, cache size and
  device. Reuse repeated static artwork before lowering visual detail.
- [x] **G05 Browser tests.** Automate first roll, confirm, reload, one wild
  fight, swimming and duel on two isolated contexts. Pin test seed and saves
  outside real profiles. Fail on console exceptions or unresolved modal state.
- [x] **G06 Browser matrix.** After G05, repeat Chromium/Firefox/WebKit,
  high DPI, phone portrait/landscape, touch capture loss and offline resume.
  Keep screenshots and reproduction notes for regressions, not generated builds.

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
2026-12-28 | A05, B04, B05, C04 geometry | combat pause, counters, payoffs,
shared trunks | 47 host tests + 49 shared tests; typecheck | C04 sliding
still off; 7/2000 camps blocked with walker radius 4 | A07 or B06
2026-12-28 | A07, B06, B07, C07–C09, E06, F07, G07 | save retry, strategy,
sweepers, patrol, looks, survey, traits, rating, provenance | 66 host tests
+ 68 shared tests; typecheck | counter-reading 57–59% vs mixed; High Aerie
outside 48-tile sample; traits not live | A09 or B08
2026-12-28 | G05 | Playwright e2e harness, isolated seed/saves, package
scripts | `test:e2e` passed on Edge: roll, confirm, reload, wild fight,
swim, two-context duel; live :2567/:3000 untouched | Valley SSR hydration
warnings ignored; G06 still needs Firefox/WebKit | G06 or A09
2026-12-28 | G01 | CombatMotion.tsx, Expedition battle hook, expedition.css,
EXPEDITION.md | web typecheck; isolated wild fight showed strike impulse,
guard rings, setup flares and HP deltas from resolved turns; reduced-motion
skipped overlays while HP/clock/buttons continued | no in-game motion toggle
beyond prefers-reduced-motion; heal deltas untested in live UI | G02 or G03
2026-12-28 | F01 | replay.ts, expedition match-end hook, test-replay.mts,
EXPEDITION.md, HOSTING.md | 7 replay tests; complete wild re-sim matched
every HP; host typecheck | F02 viewer not built; replay write errors are
swallowed; other tickets still failing in the wider host suite | F02
2026-12-28 | G03 | audio.ts, AudioControl.tsx, Expedition header hook,
expedition.css, EXPEDITION.md | web typecheck; isolated :3100/:3167 walk
showed Step/Splash labels while muted, Bluewater swim, Strike/Guard/Setup
cues, mute/volume persisted as wildloom.audio.mute and wildloom.audio.volume
| Switch cue not live-tested on a one-creature starter; live :3000 was
already returning 500 during this session | G02 or G04
2026-12-28 | C03 | discovery.ts, save.ts, expedition.ts, protocol, Expedition.tsx,
EXPEDITION.md | 34 expedition tests including same-seed restore, different-seed
isolation, size cap and reload; host 108 tests; host/web/protocol typecheck;
isolated :3200/:3567 walk then reload restored 3 explored journal tiles after
grace expiry | live :2567/:3000 left untouched and need restart; page cap drops
new tiles after 8 pages | C04
2026-12-28 | C11 | timeEcology.ts, ecology survey weights, host timeIndex,
battle pin, rotation notice, test-time-ecology | worldgen 5 time-ecology tests
+ 36 worldgen tests; host 6 C11 tests; host/web/worldgen/protocol typecheck |
C10 checkbox still open; rotation toast not browser-checked; restart host
after pull | C12
2026-12-28 | E07 | training.ts, save.ts training field, expedition persist
sync, test-training.mts, EXPEDITION.md | host 108 tests; gameserver typecheck;
default growth matches live stats through L100; downscale never adds points |
live combat stays on materialize until `{ training: true }`; E08 UI not built;
custom downscale may leave rounding remainder unspent | E08
2026-12-28 | C05 | paths.ts, worldgen index/tests, EXPEDITION.md | worldgen
36 tests including 6 path tests for shared edge order, dry tiles, shore
stops, negative coords and cold cache; host 108 tests; worldgen typecheck |
painted terrain still uses the decorative sine trails; C06 bridges are
absent so water gaps stop at shore; C04 sliding still off | C06
2026-12-28 | E11 | expeditionLoadout.ts, save loadouts, host loadout intent,
Journal Loadout editor, battle Strike/Guard/Status menus, test-loadout.mts |
host 108 tests including 7 loadout tests; protocol/host/web typecheck;
isolated :3460/:3467 journal saved Slam+Brace, battle listed Slam and resolved
it as Strike | custom move stats stay behind EXPEDITION_CUSTOM_MOVES_LIVE;
Status still maps to live Setup; restart host after pull | E12
2026-12-28 | A10 | protocol INTEREST_RADIUS 320, expedition nearby frames +
guests count, connection snapshot replace, Expedition HUD, test-expedition,
measure-interest.mts, EXPEDITION.md | host 108 tests; interest ghost test
passed; web/host/protocol typecheck; spread 1/10/50 bytes/s 83900/887684/5454821,
tick p95 6.9/20.6/76.8 ms, mean nearby 1/2.4/10.88 | live :2567 not restarted;
default capacity 32 so 50-guest live admit needs EXPEDITION_CAPACITY; 50-guest
tick p95 exceeds 50 ms; clustered camp still sends every peer | A09 or B08
2026-12-28 | E04 | protocol act target, arcadeBattle directed switch,
expedition validation, replay targets, Expedition bench picker, battle/host
tests, EXPEDITION.md | host 108 tests; picker sent Sprigbun and the incoming
ally took the hit; balance L5 mean 29.64%, mixed 3v3 median 25; web/host/protocol
typecheck; desktop and 390x844 picker smoke | KO replacements stay automatic
next-living; classic /io still auto-switch; RULESET_ID unchanged; live :2567
not restarted | E05 or B08
2026-12-28 | G02 | families.tsx, readability.css, Expedition.tsx marks/live
region/hotkeys, g02-readability.spec.mts, playwright project, EXPEDITION.md,
CONTENT-PROVENANCE.md | web typecheck; G02 Playwright passed on Chromium:
family marks, deuteranopia labels, 320px, 200% zoom, 18-char name, live turn
text, keyboard 1/E/Journal; isolated :3100/:3167 starter, journal legend,
battle announce and 320px actions | map wilds still illustration-only; custom
loadout menus are not fully covered by keys 1–3; no NVDA/VoiceOver pass | G04 or G06
2026-12-28 | C04 | worldgen slide/audit, host gated movement, web shared
scenery import, collision tests, EXPEDITION.md | worldgen 38 tests;
collision host tests; 100-seed walker-4 camps 7/2000 trapped; residents
0/5791 misses; worldgen/host/web typecheck; expedition shore tests | live
sliding remains off (`TRUNK_COLLISION_LIVE`); trapped camps: c04-2 b11,
c04-21 b12, c04-24 b10, c04-41 b19, c04-51 b1, c04-56 b19, c04-91 b2;
cliffs/stones still walkable | C04 camp clearance or C05
2026-12-28 | B08 | arcadeBattle DAZE_MULT 0.7→0.78, ARCADE-MATH.md,
EVIDENCE.md daze 0.78 | battle 19/19; always-strike Volt 58.79%→54.30%
report / 58.73%→53.79% holdout; opening mean and mixed 3v3 median 25
unchanged | AI Stone/Ferro still outside 45–55%; holdout AI Zephyr 44.61% | D05 or E05
2026-12-28 | E05 | dualElements.ts, test-dual-elements.mts, ARCADE-MATH.md,
EVIDENCE.md dual-elements, EXPEDITION.md | dual tests 5/5; 45 pairs and
3025 matchups in [0.8, 1.25]; single fallback mismatches 0; Tide vs
Bloom/Frost stays 0.8 not 0.64; live switch false | resolveStrike, field
lab, status resist, damping and generated teams still single-element;
RULESET_ID unchanged; clamp binds 0 times on this chart | E02 or E08
2026-12-28 | F10 | RANKED-GATE.md, rankedGate.ts, test-ranked-gate.mts,
index.ts health flag, HOSTING.md, EXPEDITION.md | ranked gate tests;
`EXPEDITION_RANKED=1` still leaves `/health` ranked false | F05 library
is not live and unreviewed; placements, moderation, privacy, integrity,
capacity, rollback and a live ladder still fail | F11 blocked until ranked can open
2026-12-28 | G06 | playwright projects, g06-matrix.spec.mts, e2e helpers,
BROWSER-MATRIX.md, EXPEDITION.md | Chromium/Firefox/WebKit G05 passed;
hidpi, 390×844, 844×390, capture loss and offline resume passed; live
:2567/:3000 untouched | WebKit G05 ~6 min; G02 readability still failing
in the same `test:e2e` run | G04 or A09
2026-12-28 | D07 | EcologyNotebook.tsx, Expedition journal hook,
expedition.css, ECOLOGY-NOTEBOOK.md, EXPEDITION.md, CONTENT-PROVENANCE.md |
web typecheck passed; isolated :3700/:3767 journal opened all ten prompts;
Clover Downs answer visible after visit; nine other regions stayed locked;
desktop and 390x844 notebook readable; closing it returned to play | independent
subject review still open; High Aerie may need travel beyond the camp
sample | D05 or C12
2026-12-28 | D05 | wetnessLab.ts, test-wetness-lab.mts, wetness-lab.mts,
EVIDENCE.md wetness.lab, evidence lint ids | lab tests 9/9; evidence lint
ok; always-strike Volt vs Stone 64 seeds both seats dry 3.13% / wet 17.97%;
opening Stone 11.203→13.578, Tide 18.469→22.094; live default unchanged |
Dry-once vs wet Stone raises Volt score to 65.63% because the skipped
Strike costs a turn; lab not wired into Expedition UI; live hunts stay on
resolveTurn | D06
2026-12-28 | F05 | FAIRNESS.md, fairness.ts, test-fairness.mts, EXPEDITION.md,
HOSTING.md, RANKED-GATE.md, rankedGate.ts, package.json | fairness tests 12/12;
canonical SHA-256 commitments, fresh 32-byte nonces, honest transcripts
verify, mismatches reject without publishing nonces; seed-only logs fail
hidden-choice proof | live expedition still host-held pending; F04 timers
may still be landing; independent review outstanding; ranked gate F05
stays fail; FAIRNESS_COMMIT_REVEAL_LIVE false | F06 or F04
2026-12-28 | F11 prep | season-report.mts, test-season.mts, SEASON.md,
EXPEDITION.md, gameserver package script | season tests; report from B02/B03
JSON + C09 survey; ranked off; Open Arena planned until host/client expose
E14 | no live pick telemetry; B09 console-only; cell intervals missing; no
level-cap vote; F11 stays open | F10 remaining gate items or E14
2026-12-28 | E13 | cooldown.ts, cooldown.mts, test-cooldown.mts, package.json,
ARCADE-MATH.md, EVIDENCE.md, EXPEDITION.md | cooldown tests 9/9; seeds 0-63
L5: none spam 1v1 median 4 / Strike 100% / dead 0%; one-turn pair 1v1 spam
dead 86.06% / Slam 56.86%; repetition-decay 3v3 beginner spam median 46 /
Strike 100%; eight 3v3 decay spam median 48 / draws 73.44%; forced skips 0;
min legal >= 1; live policy none | host act path still sends bare live
actions; cooldown.experiment is not a required evidence id | E12 or E14
2026-12-28 | F09 | packages/matchmaking, MATCHMAKING.md, EXPEDITION.md,
pnpm-lock.yaml | 33 matchmaking tests; typecheck; sparse close 0 ms / distant
30 s / extreme unmatched at cap 400; lonely placer bot at 20 s; isolation
and helper opt-out sims | live ranked queue and UI not wired; RANKED-GATE
still scored before this module; calibration bots are queue fillers, not
battle AI; F10 still keeps ranked off | F10 remaining gate items
2026-12-28 | D06 | heat.ts, heat.test.ts, HeatLab.tsx, Expedition journal hook,
HEAT-LAB.md, EVIDENCE.md heat, evidence.ts, test-evidence.mts, EXPEDITION.md |
combat 44 tests including 14 heat tests; evidence lint ok; journal showed
1 kg water ΔT 1.000 K and 1 kg iron ΔT 9.318 K for 4184 J; doubling water
mass halved ΔT to 0.500 K; fantasy HP disclaimer visible | live combat and
D05 wetness lab stay unwired; phase change and heat_load remain out of
scope; web typecheck still blocked by unrelated tickets | D07
2026-12-28 | E12 | arcadeBattle.ts guardCover/switches, absorb-heal pricing
and loadout flag, channel-guards.mts, test-channel-guards.mts, replay rules,
ARCADE-MATH.md, EVIDENCE.md, EXPEDITION.md | channel-guard tests 7/7; battle
19/19; evidence lint ok; live openings 29.64%/3.24%; strict guarded 13.92%;
status-on-zero live 0.00% vs through-zero 41.75%; absorb heal mean 10.953,
over-prevention 0; mixed 3v3 live 25 / strict 23 / absorb 29 | live Guard
stays soft; absorb-heal UI unwired; host createBattle omits experiment
switches; gameserver typecheck still blocked by unrelated tickets | E14
2026-12-28 | C14 | homestead.ts, save homestead field, expedition garden
intent, Homestead.tsx, test-homestead.mts, EXPEDITION.md | 9 homestead
tests: healthy growth, underwatering stall, overwatering drain, 20 min
offline cap, station water/harvest, speedup rejected, old-save migrate;
web typecheck | C13 gathering still landing; watering does not spend
forage; journal garden numbers refresh on host journal, not every frame;
live :2567/:3000 not restarted; gameserver typecheck still blocked by
unrelated tickets | C13 or D05
2026-12-28 | B09 | pack.ts, expedition.ts meet/packPreview/packStart,
protocol pack intents, Expedition pack preview, connection.ts,
wild-difficulty.mts, test-wild-pack.mts, EXPEDITION.md, ARCADE-MATH.md |
solo mixed 1v1/2v1/3v1 67.37/95.03/99.41%; pack mixed 1v3/2v3/3v3
13.66/44.51/77.98%; pack tests 5/5; Meet stays solo | live :2567/:3000
not restarted; pack win recruits only the lead; wild AI still does not
switch; browser pack preview not smoked; typecheck blocked by unrelated
arena/gather/training/scenery errors | C04 or D05
2026-12-28 | F08 | rating storage helpers, Prisma ladder tables, host
ratingStore.ts, test-rating.mts, EXPEDITION.md, HOSTING.md | rating 22/22;
host rating tests 4/4 including duplicate races and one Prisma delta;
isolated (game, format) rows; unique match IDs settle once | Full host
suite hung/failed on unrelated tickets; gameserver typecheck still blocked;
web production build failed on Expedition.tsx syntax; prisma generate
EPERM while live host held the query engine; F06 player IDs still opaque;
ranked matchmaking stays off; live duels unrated | F06 or F09
2026-12-28 | E08 | Training.tsx, expeditionTraining.ts, training.ts revision/undo,
expedition train intent, Expedition journal hook, test-training.mts, EXPEDITION.md |
training tests 10/10; protocol typecheck; isolated :3560/:3567 journal previewed
Health 47→46 and Attack 16→17, saved revision 2, free reset, restore revision 4;
live battle column stayed 47/16 | live trained stats stay behind `{ training: true }`;
later respecs cost 5 marks; gameserver/web typecheck still blocked by unrelated
tickets; live :2567/:3000 not restarted; 390x844 not checked | E12 or E14
2026-12-28 | E03 | protocol lineup lock/reveal, expedition preview hold,
Expedition bring-three UI, test-expedition, EXPEDITION.md | E03 host tests:
private lock, reject duplicates/unowned, short 2-bring order, reveal after
both lock; E02 preview/decline/timeout tests; wire duel; protocol/host/web
typecheck | preview disconnect cancels rather than resume; G05 browser
lock click not run here; unused apps/gameserver/src/lineup.ts leftover;
live :2567/:3000 not restarted | E05 or E14
2026-12-28 | E14 | arena.ts, expeditionArena.ts, Arena.tsx, expedition persist
freeze, Expedition Open Arena entry, test-arena.mts, EXPEDITION.md | arena
tests 6/6: catalog of 10 spirits/20 traits/3 moves at level 50; leave,
forfeit, walk persist and grace expiry keep earned collection and training;
protocol/host/web typecheck; isolated :3960/:3967 picked Ember/Volt/Ferro,
practiced at level 50, forfeited and left; journal stayed Rillfin Lv. 5
0 XP | live combat still uses four arcade actions; traits and custom move
stats stay listed options; E03 bring-three is not required for arena teams;
live :2567/:3000 not restarted | E15 or F02
2026-12-28 | E15 | unlocks.ts, save.ts unlocks field, expedition host grants
and unlock/respec intents, protocol journal marks, test-unlocks.mts,
EXPEDITION.md | unlock tests 9/9; gameserver and protocol typecheck |
journal UI still omits marks; live traits stay locked behind E06; restart
host after pull | E08 or E12
2026-12-28 | F02 | replayHttp.ts, replay.ts public read, ReplayViewer.tsx,
ReplayJournal.tsx, Expedition journal/post-match hooks, test-replay.mts,
EXPEDITION.md, HOSTING.md | replay tests 8/9 including GET /replays/:id
without guest keys; isolated :3760/:3767 watched a 4-turn wild replay,
stepped 0→1→0, journal opened expedition-0 with an explicit unsupported
message; watching sent heartbeat only | F01 friendly timeout test still
expects turn 1 after 25s while F04 banks advance further; active/status
reconstruction is inferred from stored HP and actions; host lists no public
replay index; restart host after pull | F03
2026-12-28 | C12 | jobs.ts, save.ts jobs field, expedition host hooks,
protocol Journal.job, StationJob.tsx, Expedition journal, test-jobs.mts,
EXPEDITION.md | test-jobs 5/5: out-of-order swim/return ignored, ordered
meet-swim-return grants one cosmetic patch, repeat visit does not regrant,
reconnect/reload restores progress; web typecheck; isolated :3660/:3667
journal showed the request, meeting Sprigbun marked observe done, reload
kept that step, 390x844 journal readable | observe is a meadow-biome meet,
not a drive-by sighting; gameserver typecheck still blocked by unrelated
tickets; live :2567/:3000 not restarted | C13
2026-12-28 | C13 | gathering.ts, save gathering field, protocol satchel/nodes/gather,
expedition host hook, Expedition journal/controls, landscape nodes,
test-gathering.mts, EXPEDITION.md | test-gathering 6/6: seed-stable three kinds,
distance reject, personal 45s cooldown, pack cap 12, empty-pack duel invite,
reload restores notes; host/web typecheck | live browser walk to a node was
slow with tap keys; cooldown is session-only; live :2567/:3000 not restarted | C14
2026-12-28 | F04 | protocol duel clocks, expedition window+bank, Expedition battle
clocks, test-expedition F04 cases, EXPEDITION.md | host F04 tests: both clocks,
unequal banks, exact-boundary submit, pause, strike default; expedition/replay/wire
passed except unrelated C06 bridge walk; host/web/protocol typecheck; isolated
:3470/:3477 duel showed You/rival 50s, bank 30s, window 20s | unused window time
is not banked; live :2567/:3000 not restarted; C06 bridge test still failing | F06
2026-12-28 | F03 | invites.ts host+web, protocol invite/rematch/watch,
expedition host hooks, Expedition invite/rematch/spectate UI, test-invites.mts,
EXPEDITION.md | test-invites 4/4: distant redeem, expiry, single-use, mutual
rematch, delayed spectate without unrevealed setup; expedition/wire passed
except unrelated C06 bridge walk; host/web/protocol typecheck; isolated
:4060/:4067 minted private link with invite= and no guest key at 390x844 and
1440x900 | two-browser rematch/spectate not live-played; live :2567/:3000 not
restarted; C06 bridge test still failing | F05 or B09
2026-12-28 | C04 | scenery camp trunk clearance, live slide flag, collision
tests, expedition shore exit walk, EXPEDITION.md | 100-seed walker-4 camps
0/2000 trapped; residents 0/5791 misses; previously trapped
c04-2/21/24/41/51/56/91 camps leave and reach shore; expedition 49/49 |
live sliding on (`TRUNK_COLLISION_LIVE`); cliffs/stones still walkable;
host must restart to pick up the flag | C06 or D05
2026-12-28 | E02 | protocol preview types, expedition.ts lineup, Expedition.tsx TeamLineup, connection lineup, expedition.css, test-expedition E02 cases, EXPEDITION.md | 4 preview tests: six Stone candidates with poison resist and custom loadout; short 1v1 preview; decline and 20s timeout cancel before turn 1; host/web/protocol typecheck; isolated :3100/:3867 preview showed stats, resist, beginner loadout, decline | six-candidate browser roster not smoked; traits appear only when a matching sidegrade is unlocked; live :2567/:3000 not restarted; wider suite still has unrelated F04/C06 failures | E03 or E08
2026-12-28 | F06 | handoff.ts, account.ts, accountHttp.ts, Auth.js /api/auth/handoff, AccountLink.tsx, expedition enter bind, test-account.mts, EXPEDITION.md, HOSTING.md | F06 tests 8/8: signed handoff, ownership confirm, same-name conflict choice, idempotent import, rollback; host/web typecheck; isolated :3106/:3567 guest starter without login and optional account panel | Full host suite 238/243 with unrelated C06/collision/traits/rating failures; production compile succeeded but Windows standalone symlink EPERM; live signed-in attach not browser-tested because Google OAuth is unset; live :2567/:3000 not restarted | F08
2026-12-28 | C06 | bridges.ts, paths.ts, worldgen index/tests, expedition.ts wet/meet/swim, terrain/landscape/JournalMap/Expedition, expedition.css, readability.css, test-expedition bridge walk, EXPEDITION.md | worldgen 46/46 including 4 bridge tests; host bridge both-banks + shore tests passed; worldgen/host/web typecheck | deck paint not browser-smoked; gaps wider than 8 tiles still stop trails; live :2567/:3000 not restarted | C12 or D05
2026-12-29 | D07 | EcologyNotebook.tsx, protocol habitat note, ECOLOGY-NOTEBOOK.md, EXPEDITION.md, EXPEDITION-QUEUE.md | source review rechecked 10 answers against cited pages; web/protocol typecheck passed; corrected Bluewater air density, Ember Basin magma contents, Glass Hollow prompt, Rime Shelf albedo figures, High Aerie molecule wording | classroom reading-level pass still open; not a named specialist signature; High Aerie may need travel beyond the camp sample | F06/F08 Full verification
2026-12-29 | F06/F08 Full verification | test-rating.mts BOM-safe env load | F06 8/8; F08 4/4 including Prisma settle-once; rating 22/22; gameserver 292/292; pnpm test passed; host/web/protocol/rating typecheck passed; ranked stays off | Full production build compiled and generated pages, then Windows standalone symlink EPERM; F06/F08 stay unchecked; live signed-in attach not browser-tested; live duels unrated and rating store unmounted | Full production build on a symlink-capable host, then mark F06/F08
2026-12-29 | F11 vote | seasonVote.ts, season-report.mts, test-season-vote.mts, SEASON.md, EXPEDITION.md | closed vote record; third extra cap rejected; live friendly cap stays L5; Open Arena stays available; ranked stays off | no vote UI or account ballot; listed caps are not live formats; F11 stays open | F11 live publication or F10 remaining gate items
2026-12-29 | F11 live telemetry | seasonTelemetry.ts, expedition.ts finish hook, season-report.mts, test-season-telemetry.mts, SEASON.md, EXPEDITION.md, HOSTING.md, PRIVACY.md | season+vote+telemetry tests 24/24; finished friendly/wild matches record pick and win counts with sample sizes; season report ingests live counts when present and falls back to simulation; ranked stays off; Open Arena stays available and is excluded from live tallies | live rates have no bootstrap intervals; B09 still console-only; matchup cells still lack B03 intervals; vote UI still absent; gameserver typecheck currently fails on unrelated expedition.ts ranked/integrity edits | F12 waits until the first ladder works
2026-12-29 | Windows Full production build | next.config distDir, tools/windows-standalone-copy.cjs, tools/next-web-build.mjs, tools/full-production-build.mjs, web/root package scripts, HOSTING.md, EXPEDITION-QUEUE.md | `pnpm build:full` passed on Windows without Developer Mode; output in `.next-full`; live `.next` untouched; standalone `/` and `/privacy` returned 200 on :3456 | F06/F08 Full still needs Host + Web + `pnpm test` recheck; live signed-in attach untested; ranked stays off | F06/F08 Full verification
2026-12-29 | F06/F08 Full verification | Host 374/374; `pnpm test`; `pnpm -r typecheck`; `pnpm build:full` already passed on Windows | F06/F08 marked done. Guest play stays available. Rating store is mounted; nearby duels stay unrated while ranked is off | live signed-in Google attach untested because OAuth is unset; live `:2567`/`:3000` not restarted | F11 uncertainty or remaining ranked-gate gaps
2026-12-29 | F11 live uncertainty | seasonTelemetry.ts, season-report.mts, test-season.mts, test-season-telemetry.mts, SEASON.md, EXPEDITION.md, EXPEDITION-QUEUE.md | season+vote+telemetry tests 29/29; gameserver typecheck passed; live pick/win rates publish sample counts and a 95% Wilson score interval when n>=30, otherwise uncertainty null; B03 bootstrap stays on simulation; Open Arena stays excluded from live tallies; ranked stays off; closed vote UI is present | B09 still console-only; matchup cells still lack B03 intervals; ballots stay closed while ranked is off; no account ballot; listed extra caps are not live formats | remaining ranked-gate gaps; F12 waits until the first ladder works
2026-12-29 | D07 | EcologyNotebook.tsx, ECOLOGY-NOTEBOOK.md, EXPEDITION-QUEUE.md | independent source review fetched cited pages; web typecheck passed; 127.0.0.1:3000 journal opened 10 prompts; Clover Downs answer visible after visit; nine other regions stayed locked; locked Elderwood showed the prompt and hid the answer; 390x844 notebook readable; closing returned to play | classroom reading-level pass still open; not a named specialist signature; High Aerie may need travel beyond the camp sample | D08 or remaining classroom review
2026-12-30 | E16 passives (new) | packages/combat/src/passives.ts, packages/combat/test/passives.test.ts, packages/combat/src/index.ts, apps/gameserver/src/v2Battle.ts, apps/gameserver/src/arcadeBattle.ts (BattleState.passives), apps/web/src/game/expedition/AbilityComposer.tsx | implemented the 16 catalog §18 passives as hit/post-hit/end-turn hooks with per-battle runtime; 18 new combat tests, 62/62 combat suite; gameserver + web typecheck pass; battle suite 134/144 identical to pre-change baseline (10 pre-existing failures); live wiring behind `EXPEDITION_PASSIVES_LIVE=1` (default off) because passives change outcomes; AbilityComposer outcome budget now editable with auto-rebalance sliders matching the host's sum-to-1 rule | passives not live until a balance run compares before/after; Layer 3 impulse application to the defender also gated behind the same flag; reactive/advanced §18 abilities (Counter-Current, Phase Collapse, Frequency Lock, Quench, Backdraft, Charge Accumulation, Runaway Heating) not in the catalog pools yet | balance run for passives, then flip LIVE_PASSIVES or keep off
2026-12-31 | V3 milestone 1 (new) | packages/combat/src/kernels/dot.ts, packages/combat/src/composer/pointBuy.ts, packages/combat/src/composer/assembleName.ts, packages/types/src/build.ts, packages/types/src/dotCurve.ts, packages/combat/test/dot-v3.test.ts, docs/UNIFIED-DESIGN-V3.md, docs/GAME-DESIGN-PLAN.md (superseded header) | DoT curve kernels (decay/ramp/oscillate/threshold) with quadrature parity; point-buy calculator (super-linear extremes, 2-status/2-special caps, drawback refunds, 100-pt cap); name assembler extended (Heavy/Arcane descriptors, status-tier suffix, nickname override); CharacterBuildConfig schema; 27 new tests — combat suite 87 pass + 1 todo; types + combat typecheck pass | Live battle still resolves flat arcade HP; composer UI lacks curve/status/special/drawback/star-chart/DoT-preview; star chart deviates from the V3 ideal star (44/132 asymmetric pairs, recorded as todo test + UNIFIED-DESIGN-V3 audit); E10 vs V3 point scales need one decision | Milestone 2: 3×4 composer UI + Giant Star chart + live DoT preview
2026-12-31 | WP0-A passive catalog (approved by Thomas) | packages/data/json/passives.json (new, 187 entries), packages/data/src/passives.ts (new loader+validator), packages/data/src/index.ts, packages/combat/src/passives.ts (rewritten as data-driven interpreter), packages/combat/src/effective_stats.ts (passiveStatMods wiring), packages/combat/test/passives.test.ts (rewritten, 42 tests), docs/PASSIVE-REWORK-PLAN.md | 171 catalog passives in 12 families (elemental Edge/Ward/Flow, stat, modality, accumulator, status, curve, situational, utility, world, amplifier, chain, domination, legend) + 16 legacy §18 entries kept as data; validator rejects unknown hooks/kinds/conditions and amplifier recursion; interpreter keeps the v2Battle API, adds channel-axis routing, once-per-turn chains, same-family-adds/families-multiply stacking, amp scaling with requires gates; 5-slot model via passiveSlotCount (+Boundless=6); combat suite 112 pass + 1 todo; data/combat/gameserver/protocol/species/web typecheck pass; gameserver battle failures identical to baseline (10 pre-existing) | WP0-B (slot equipment + save fields + host validation), WP0-C (journal UI), WP0-D (species pool rewrite → Thomas review), WP0-E (pricing + harness) still open; new-catalog passives not equipable by players yet; LIVE_PASSIVES still default off | WP0-B slot equipment model
2026-12-31 | WP0-B passive equipment (Thomas: "move to B") | apps/gameserver/src/passiveLoadout.ts (new), apps/gameserver/src/{ecology,save,expedition,v2Battle,arcadeBattle}.ts, packages/protocol/src/expedition.ts (Companion.passives + passives intent), apps/gameserver/test-passives.mts (new, 6 tests), apps/gameserver/package.json (test script), docs/PASSIVE-REWORK-PLAN.md | Identity.passives survives save migration (explicit [] = respec to none; absent = spawn-roll default); journal inspect exposes picks; { t: "passives" } intent validates catalog membership / retired-legacy rejection / duplicates / flat 5-slot cap (+Boundless slot_add); player picks from the full non-legacy catalog (pools govern wild rolls only); wild captures materialize deterministic random picks (rolledWildPassives, 2/3/4 by stage, world/legend excluded) and are fully respec-able; v2Battle wires identity picks over the spawn roll, per-side flags (solo/vs_wild/vs_trainer/switched_in/used_setup/blocked/first_hit/target_guarding/ko_count/last_element), stack sync per `per` key, target+self impulses, damage_flat, general impulse scaling, accuracy evasion scaling, damage_mult applied, priority-ordered strikes — all behind LIVE_PASSIVES (default off; flag-off math byte-identical); full gameserver suite 400 pass / 24 fail identical to stashed baseline (394/418), zero regressions; protocol/gameserver/web typechecks pass | FLAGGED pre-existing E16 quirk: applyHit assigns HP from a pre-arcade snapshot, so a landing V2 contact overwrites arcade strike damage and a V2 miss erases it (negation leaves arcade intact) — balance/replay-affecting, deferred to WP8 DoT-live + replay-contract review; replay re-sim must pass vsWild when LIVE_PASSIVES turns on (tracked); WP0-C (journal UI), WP0-D (pool rewrite → Thomas review), WP0-E (pricing + harness) remain | WP0-C journal selection UI
2026-12-31 | WP0-C passive journal UI (Thomas: go ahead) | apps/web/src/game/expedition/PassiveSpecEditor.tsx (new), apps/web/src/game/expedition/Expedition.tsx (FieldGuide Passives button + modal), docs/PASSIVE-REWORK-PLAN.md, docs/EXPEDITION.md | Passive specs panel per companion: equipped chips + N/cap counter (5 + Boundless mirror), family filter, full non-legacy catalog with Equip/Remove toggles, one-line effect text for all 47 effect kinds + conditions, greyed non-binding cost hints, physics notes in details, slots-full notice, explicit Save/Respec/Close; keyboard-operable (aria-pressed/labels, role=status); web tsc pass; next build compiled + typechecked + linted + 12/12 static pages generated (only standalone-packaging symlink EPERM fails — Windows environmental) | Browser smoke (equip->save->count, wild picks changeable) not yet run — needs live stack; LIVE_PASSIVES still default off; WP0-D (pool rewrite -> Thomas review), WP0-E (pricing + harness), WP0-F (trainer passives), WP0-G (room settings + pre-join adjustment) remain | WP0-D species pool rewrite for Thomas review
2026-12-31 | WP0-D legacy drop + pool table (Thomas: drop the 16 now) | packages/data/json/passives.json (16 legacy entries dropped; +3 successors ct_counter/ac_discharge/ct_grit = 174 entries), packages/combat/src/passives.ts (PASSIVE_ABILITY_IDS export removed), packages/species/src/spawn.ts (rollPassives filters pool to known catalog ids), packages/combat/test/passives.test.ts (rewritten: successor coverage), apps/gameserver/test-passives.mts (re-pointed to ct_counter), docs/WP0-D-POOL-TABLE.md (new, 100-species draft), docs/PASSIVE-REWORK-PLAN.md | Legacy 18-sixteen dropped from the registry per Thomas; successors keep negate/discharge/on-damage-buff effect coverage tested; rollPassives now skips unknown ids so spawns stay passive-less until pools rewrite (no default passives); stats already bell-curve (normalSample); combat 98+1 todo, species 5, gameserver test-passives 6/6, typechecks clean | Species pools still reference retired ids until the table is approved; WP0-D pool rewrite (species_catalog.json + pool-validation test) awaits Thomas's row review of WP0-D-POOL-TABLE.md; open flag: domination/legend/world excluded from wild pools — confirm or name apex species | WP0-D pool table review -> species_catalog.json rewrite
2026-12-31 | WP0-D pool rewrite (Thomas approved table: go ahead) | packages/data/json/species_catalog.json (all 100 ability_pools rewritten to catalog ids), packages/species/test/spawn.test.ts (+2 pool-validation tests), docs/WP0-D-POOL-TABLE.md (reference), docs/PASSIVE-REWORK-PLAN.md | All 100 species pools now reference real catalog passives (3 combat-only ids each, theme-fitted, no world/legend/domination in wild pools); pool-validation test fails the suite on unknown ids or capstone leakage; wild/classic spawns roll real passives per stage (1/2/3); species 7 pass, combat 98+1 todo, gameserver test-passives 6/6, typechecks clean | Domination/legend/world still excluded from wild pools (open flag if Thomas wants apex domination); WP0-E pricing + balance harness remains; LIVE_PASSIVES still default off | WP0-E pricing + balance harness (or next approved item)
2026-12-31 | WP0-E passive magnitude pricing + AI-vs-AI diagnostic (Thomas: magnitude not win-rate) | packages/data/json/balance_values.json (new), packages/data/src/balanceValues.ts (new), packages/data/src/index.ts, tools/derive-passive-values.mts (new), package.json (balance:derive), apps/gameserver/balance-passives.mts (new), packages/combat/test/balance.test.ts (new), docs/PASSIVE-REWORK-PLAN.md | Balance registry: reference anchors + magnitude_model + status_model (hand-tuned) with DERIVED status_bases (12) + 174 passive magnitudes from effect size; stress-mapped kinds reference-scaled, conditionals discounted; balance:derive regenerates + prints review table; typed loader with load-time validation; AI-vs-AI diagnostic runs seeded random-spawn 1v1 battles with LIVE_PASSIVES and reports pacing + passive win-correlation (diagnostic only, no gate, no win-rate bar per Thomas); registry drift-guard test in combat suite; combat 102+1 todo, data/combat/gameserver typechecks pass | EXPEDITION_PASSIVES_LIVE still default off (flip is Thomas's manual call); wild-spawn/grind loop + Elo untouched; no apex tier; next: WP0-F trainer passives or Thomas's playtest feedback | WP0-E follow-up: tune magnitude_model coefficients from the diagnostic, then review the flip
2027-01-01 | WP1 Balance Value Registry steps 1–6 (factory run; D9–D13) | packages/data/json/balance_values.json (WP1 §2 sections merged additively per D10; statuses derived by the §3 formula table — normative per D12), packages/data/src/balanceValues.ts (loader + validateBalanceSections + typed accessors), packages/data/{package.json,vitest.config.ts,test/balanceValues.test.ts} (vitest infra), tools/derive-balance-values.mts (new; root script `balance:derive:v3` — §1/§7 script-location discrepancy resolved: the tool runs from the repo root like WP0-E's `balance:derive`), packages/combat/src/composer/pointBuy.ts (all constants registry-backed + live accessor reads; status_id validated against the registry; per-rider specials with _default — D13), packages/combat/test/{dot-v3,pointBuyRegistry}.test.ts (placeholder ids → registry ids; 13 new §5a-c tests), packages/protocol/src/expeditionMovePricing.ts (caps = registry ability_cap × EXPEDITION_V3_TO_E10_RATE 0.8, D9.4; display/conversion layer until WP5 deletes it), packages/protocol/package.json (+@wildloom/data), package.json (balance:derive:v3), docs/UNIFIED-DESIGN-V3.md (§2 rows + §5 issue 1 resolved), docs/WP1-PLAN.md (steps 1–5 ticked), DECISIONS.md (D9–D13) | 12 statuses {base,value,tier_mult,formula_id,note}: waterlogged 315, fractured 240, corroded 225, ionized 150, irradiated 112.5, deafened 105, frozen 76, concussed 72, paralyzed 40, seared 30, bleeding 25, hypothermic 20 (D12 sanity frozen>seared>hypothermic PASS); 174 passives extended with {value,formula_id,note} (value = WP0-E magnitude, D10); pointBuy grep-clean of balance numbers; E10 cap 80 / budget 160 values unchanged; full gate: combat 115 pass + 1 todo (10 files), data 10 (1 file), web 16/0, gameserver 435 pass / 2 fail = exactly the D4-allowlisted prisma DB-blocked tests (Docker not started), species 7, worldgen 8 files, matchmaking 2, rating 2 all green; pnpm -r typecheck 11/11 Done | D11→D12: §3 formulas normative — incoming-amp statuses are the documented top tier, "frozen most expensive" dropped; offense mods price in WP3; shared-context/Discord doc items need a human; WP0 item 5 live flip still Thomas's call | WP1 step 7 acceptance sweep + milestone close (full gate incl. lint, /code-review pass)
2027-01-01 | TICKET: Discord rebuild (Thomas, 2027-01-01: "fix up the discord bot channel") | docs/NEXT_STEPS.md (stale webhook instructions), memory: discord-zownbot-relay.md | Two features wanted: (a) end-of-run short summary posted to #zownbot when work finishes in a Claude Code session (standing approval given — no per-post OK needed once wired); (b) phone→PC relay: Thomas sends a task from Discord on his phone, a listener picks it up and continues/starts the build here, then posts FULL status back to his phone. Old wiring is dead: webhook POSTs were instructed by AGENTS.md which no longer exists, and the webhook URL itself 403s (stale/invalid — predates WP1) | BLOCKED on Thomas: (1) fresh #zownbot webhook URL (channel settings → integrations → webhooks → new) for summaries; (2) Discord bot app token from the Developer Portal (bot + message content intent enabled, invited to #zownbot) for the two-way relay; do NOT commit either secret — keep in a local untracked file or env | Build `tools/discord-notify.mjs` (webhook poster, reads URL from local untracked config) + a relay listener (bot token, writes inbound tasks to a queue file a session/`claude -p` picks up; replies full status to the channel); wire the summary into the factory close-out step; test end-to-end once secrets arrive | Wire Discord summary+relay after Thomas provides webhook URL and bot token
2027-01-02 | WP2 Balance Engine v3 steps 1–4 (factory run; D18–D19) | apps/gameserver/balance-v3-pricer.ts (new), balance-v3-sim.ts (new), balance-v3-lint.ts (new), balance-v3.mts (new entry), test-balance-v3.mts / test-balance-v3-sim.mts / test-balance-v3-lint.mts (new, 7+8+8 tests), package.json (test list + balance:v3 script), packages/data/src/balanceValues.ts (getRegistryVersion + WILDLOOM_BALANCE_REGISTRY load-time override), packages/data/src/index.ts, .gitignore, docs/WP2-PLAN.md (steps 1–4 ticked), docs/balance-v3-baseline-2027-01-02.json (new snapshot), docs/UNIFIED-DESIGN-V3.md (§2 row), DECISIONS.md (D19) | Seeded pricer samples registry-axis builds and prices via priceAbilityBuild with over-cap/degenerate classification; sim adapts builds to 1v1 arcade units anchored on registry incoming_stress_per_turn (stress-40 = engine baseline 1.0), pierce through CustomMoveMods, FNV-1a deterministic battle seeds, ordered-pair Monte Carlo, per-build win rate/median turns/pick dominance, JSON report; linter = win-rate 55% bar + B08 45–55% neutral-band + >10% registry drift via independent §3 re-derivation (override warn-not-fail), pure inputs, non-zero exit; before/after paired mode selects registries by file path (env override in child processes), same seeds, paired diff table + balance-v3-diff.json; gates: 23/23 new tests green, typechecks clean, full baseline 49,920 games 0 stalls | Baseline is NOT balanced by construction — 18 win-rate + 22 element-band fails are real tuning numbers (registry drift clean); omega + curve delivery priced-only until WP3 riders / WP8 DoT resolver (D19); WILDLOOM_BALANCE_REGISTRY is opt-in tooling only, live path unchanged; EXPEDITION_PASSIVES_LIVE untouched | WP2 step 5 acceptance sweep + milestone close, then WP3
