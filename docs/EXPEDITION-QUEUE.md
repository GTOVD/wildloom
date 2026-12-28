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

**Start next:** A02 for the most important engineering gap, B01 for balance,
C01 for the most visible world improvement, D03 for the educational loop.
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

## A · Make a friend's hosted game dependable

- [ ] **A02 Failure states.** `W/connection.ts`, `W/Expedition.tsx`. Test
  unavailable host, malformed ready, old binary endpoint and duplicate guest.
  Each must yield a specific recoverable message; no indefinite loading.
  Add a lightweight runtime decoder for the initial payload. Web.
- [ ] **A03 Presence keepalive.** `S/expedition.ts`, `W/connection.ts`, P.
  Add idle heartbeat + stale-peer cleanup; use a controlled clock to show
  that silent tabs time out, a healthy idle peer stays, and the host releases
  stale guest ownership. Never treat a heartbeat as movement. Host + Web.
- [ ] **A04 Resume transport.** After A03, keep disconnected guest state
  for 20 seconds under its private key, replace only the old transport.
  No duplicate players, no double XP, same position. Fall back to camp after
  expiry. Test stale close events. Host.
- [ ] **A05 Resume combat.** After A04, suspend the deadline once per match
  during grace. Restore the exact turn, pending flag and remaining clock to
  each seat; on expiry use explicit cancellation for friendlies. Host + Web.
- [ ] **A06 Save schema.** Extract `S/save.ts` from `S/expedition.ts`; add
  `version:1` and a pure migration from unversioned Expedition saves.
  Round-trip a starter and a 30-member roster. Reject future versions without
  overwriting them. Do not import classic saves by display name. Host.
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

- [ ] **B01 Separate chart and effects.** `apps/gameserver/balance.mts`.
  Keep the existing baseline. Add a seeded comparison where statuses alone
  are disabled via an explicit rules option, then compare per-element scores
  with identical teams and actions. Verify no production default changes.
  Host + Sim. Investigate Stone/Bloom and Volt first.
- [ ] **B02 Matchup report.** Reuse B01 seeds. Emit a machine-readable 10×10
  results file with counts, scores and draws for each policy. Assert diagonal
  symmetry after seat swaps and both sides sum to one. Do not commit raw
  battle logs. Sim.
- [ ] **B03 Uncertainty.** Add paired bootstrap intervals by seed, keeping
  both seats and their mirrored match together. A constant-score fixture must
  have a zero-width interval. Reserve a second, untouched seed range. Sim.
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

- [ ] **C01 Landmarks.** `G/landmarks.ts`, `W/landscape.ts`. Seed a distinctive
  field station near each camp. Share coordinates with `S/ecology.ts`; never
  place on water. Draw an original canopy, map board and lantern, obscuring
  neither the player nor controls. Map + Web.
- [ ] **C02 Navigation.** After C01, add a small north-up journal map showing
  explored cells, player, water and nearest station. Share tile coordinates;
  avoid world-wide data dumps. Verify across zero and on narrow screens. Web.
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

- [ ] **D03 Damage calculator.** Build a read-only `resolveStrike` preview
  from sanitized public snapshots for three hypothetical responses. Include
  guards, streak and rounding. Never reveal the opponent's pending choice.
  Compare preview with actual HP for 100 deterministic examples. Host + Web.
- [ ] **D04 Wetness research.** Review V2 §§14, 21, 24 and
  `packages/combat/src/layer3_accumulators.ts`. Prototype one bounded
  state: wetness relaxes toward ambient with a stated time constant.
  Verify half-life and nonnegative range independently. No live changes.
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
- [ ] **E09 Move schema.** Compare V2 §§8–10 with existing composer and
  `packages/types/src/moves.ts`. Draft one versioned template for a physical
  attack, one pulse and one guard. Do not wire all V2 frames at once.
  Round-trip stable IDs and reject unknown fields. Host.
- [ ] **E10 Pricing.** After E09, compute budget from expected HP swing,
  convex extreme costs, bounded drawback refunds and synergy penalties.
  Test that splitting components never creates free power or net refunds.
  Document units, example legal build and one rejection. Host + Sim.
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
