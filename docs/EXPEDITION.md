# Wildloom Expedition — current game and handoff

December 28, 2026 · This is the shipping-path reference for the public browser
prototype. [Battle math and measurements](ARCADE-MATH.md) define its rules.
[Seasonal publication](SEASON.md) describes the F11 report format. Ranked
stays off. [Continuation queue](EXPEDITION-QUEUE.md) is the task list. The V2 document
is the longer research and content proposal, **not** a description of the
live game. The older arcade draft is the source of the simultaneous-turn goals.

## Start here

From the repo root with Node 22.13+ (tested on 24) and pnpm 9:

```sh
pnpm install
pnpm db:generate
pnpm dev:server
```

In a second terminal run `pnpm dev:web` and open `http://localhost:3000/`.
Ordinary guest play needs neither an OAuth login nor a database. Optional
account linking uses the existing Auth.js session and a signed handoff.
The monorepo still imports Prisma for classic routes, hence client generation.
Restart an already running host if it predates `/expedition`. Do not run
two Next dev servers against the same `.next` directory.

To host on a LAN, run the same two processes, allow the web and game ports
on the trusted LAN and give friends your web URL, e.g. `http://192.168.1.20:3000/`.
By default HTTP pages connect to the page hostname on port 2567. The world
button also accepts a different `host:port` or `wss://games.example.org`.
Use a **trusted** host. On HTTPS serve `wss://<web-host>/expedition` or
configure a separate secure game origin. Forward the HTTP Upgrade and
Connection headers, keep the path intact and configure long enough idle
timeouts. Do not expose the dev server or classic services to the Internet.

Host environment (the server loads `apps/gameserver/.env`):

- `WORLD_SEED=willow-reach` controls the geographic map and resident identities.
- `WORLD_NAME=Willow Reach` is the human-readable label, not a network address.
- `COLYSEUS_PORT=2567` serves `/health`, `/expedition`, classic `/io` and rooms.
  `IO_PORT=2568` is **classic only**. Change both when running a second host.
- `EXPEDITION_SAVES=data/expedition` is relative to the host's working directory.
  Give each process its own writable, backed-up, non-public directory. Changing
  seed alone changes terrain but does not erase collections.
- `EXPEDITION_REPLAYS` defaults to `replays` under `EXPEDITION_SAVES`. Finished
  matches write one JSON replay there. Replay files never store guest keys.
  `GET /replays/:id` returns that redacted JSON. The web viewer steps the
  stored turns and never sends battle or movement intents while watching.
- Optional account linking verifies Auth.js handoffs with `AUTH_SECRET` (or
  `EXPEDITION_HANDOFF_SECRET`). Guest play continues if that secret is absent
  in production. The host stores account collections under
  `EXPEDITION_SAVES/accounts` and digest bindings in `bindings.json`.
- `EXPEDITION_RANKED` requests ranked. Ranked stays off unless every item in
  [RANKED-GATE.md](RANKED-GATE.md) is pass. Nearby duels stay unrated.
  Matchmaking lives in `@wildloom/matchmaking` and is documented in
  [MATCHMAKING.md](MATCHMAKING.md). The live host does not open that queue.
- Web: optional `NEXT_PUBLIC_EXPEDITION_URL` (set before Next builds). This is
  separate from `NEXT_PUBLIC_COLYSEUS_URL` so an obsolete classic tunnel does
  not redirect new guests. A previously joined world wins over the default.

## What a player can do now

1. Roll three distinct elements for free. Compare five visible stats. Pick
   one, inspect talents, set a name and confirm. A roll is not progress;
   picking a starter is. Everyone begins at level 5, 110 total stat points,
   including 20 talent points. The distribution is a discrete bell with
   fixed sum, not five independent Gaussians. No speed rolls or hidden IVs.
   Each creature also has a cosmetic look from its identity seed: original,
   markings, crest, or both. The look never changes stats.
2. Move with WASD, arrows or hold a direction relative to the center of the
   screen. Press Space or Swim to prepare to enter water. You stop at the
   shoreline without it, swim at half speed and automatically walk on exit.
   A bridge deck is dry: walk it from either bank without swimming. Tide
   residents still live in the water under the deck, so a walker on a
   bridge cannot meet them.
   Nearby clover tufts, river reeds and salt crystals can be gathered with G
   or the Gather button. The host checks distance and a personal 45-second
   cooldown. The pack holds 12 items. The first pick of each kind adds a
   collection note. Gathering is optional and never required to duel.
   Wild Tide residents only fight in water; a Tide **starter** is allowed.
   Residents take a tiny deterministic patrol around home. Meet uses the
   live host position. Sound stays off until you enable it. Footfalls, water
   and the four battle actions are original synthesized cues. Mute and volume
   stay in this browser. Audio stops while the tab is hidden; the same events
   still show a short status label when muted.
3. Approach a creature; press E or Meet. The beginner preset still uses
   Strike, Guard, Setup or Switch. A custom loadout opens Strike, Guard and
   Status menus of that creature's equipped moves. Slam, Blast and Brace then
   resolve on the live simultaneous turn with the saved power, accuracy, pierce
   and guard values. Status still uses Setup. Switch opens the living bench so you can pick who comes in; that
   ally takes the hit and Setup boosts reset. An omitted switch target still
   sends the next living ally, so older clients keep working. After a faint,
   pick which living bench ally comes in; timeout sends the next living ally. Read the intensity and matchup explanations, HP, statuses and
   guard streak. The battle calculator forecasts HP for three hypothetical
   rival responses from public snapshots, including guard streak and
   rounding. It never shows a locked rival move. After the host resolves a
   turn, the battle card plays a short strike impulse, guard ring, setup
   flare and HP delta from that snapshot. `prefers-reduced-motion` skips
   the motion. Submission and the turn clock never wait on the animation.
   Each element and status family shows an original symbol and its name;
   colour is only a hint. Battle turns are announced in a polite live region.
   Keys 1–4 choose Strike, Guard, Setup and Switch; Tab and Enter also work.
   Wild turns allow two minutes; flee freely. A win recruits the actual opponent if new and
   there is space. Loss/draw/flee gives no XP. HP resets between encounters.
   Your first three companions fight against one wild creature. This makes
   collection easier as your party grows. Meet and E always start that solo
   hunt. An optional Pack encounter shows every wild's name, level, element
   and stats first; the fight starts only after you confirm. Easy 3v1 hunts
   are never replaced automatically.
4. Open Journal. Check local species and physical processes; review visited
   places. Promote anyone to lead; old lead moves to second. Up to 30
   companions; release non-leads with confirmation. A full collection never
   silently deletes a member. Each companion has a Loadout panel: keep the
   beginner Strike / Guard / Setup / Switch preset, or equip up to eight
   priced Slam, Blast and Brace drafts. The host recomputes E10 costs and
   rejects over-budget, illegal or single-move custom builds so Seal still
   has a default. Client totals are ignored. A custom loadout may buy
   absorb-heal for 24 extra points if it includes a Guard; live Guard still
   does not heal. Win grants `5 + 2 × enemyLevel` trainer XP;
   next threshold `20 × level`, overflow carries, maximum level 100. All
   companions scale with the trainer. No separate creature XP. The host keeps a
   training ledger of reallocatable growth points; live combat still uses the
   current growth totals unless `{ training: true }` is passed. Each companion
   has a Training panel that previews before/after stats, remaining points and
   per-axis caps. Reset restores the default growth allocation and can be
   reversed with Restore previous. The host recomputes unspent points and
   rejects a negative balance, an over-cap axis, or a stale ledger revision.
   Wild wins also grant 2 earned marks. The host keeps a transaction ledger
   for cosmetic rewards, sidegrade unlocks and training respec. The first
   respec is free; later respecs cost 5 marks. Marks cannot be purchased and
   never change combat stats, XP or loadout budget. If E10 price rules
   change, over-budget builds fall back to the beginner preset and the
   ledger refunds 8 marks once per companion.
   The field lab in the journal asks the host for the same matchup and
   damping used in battle. Pick attacker, defender, contact and defense.
   The graph is intensity over one contact. It reports both total exposure
   (the area) and the intensity left at the end. At standard defense and
   `k = 1`, those are 63.21% and 36.79%. This isolates damping before guards
   and HP limits. Matchup text is a situational analogy: river water conducts
   because of dissolved ions; very pure water does not.
   The journal also opens an optional ecology notebook. It lists an
   observation prompt for every protocol habitat. Answers, assumptions,
   metaphor breaks and science links appear after the host records that
   region visit. The notebook is not a quiz and never blocks play. See
   [ecology notebook ledger](ECOLOGY-NOTEBOOK.md).
   The heat lab is a separate journal example. It deposits the same energy
   into two masses and shows that the smaller heat capacity warms more.
   Fantasy HP is not joules. Live battles do not use this lab.
   The journal also shows a private station garden: one Station reed, soil
   moisture, watering and elapsed-time growth. Water or harvest only while
   standing at the field station. Healthy soil is moisture 30–80. Below 30
   the reed is underwatered and stops growing; above 80 it is overwatered
   and waits to drain. Moisture falls 5 per minute. Healthy growth is 8 per
   minute, capped at 100. Offline return applies at most 20 minutes of host
   time. A ripe harvest grants one cosmetic reed dye and resets the seedling.
   There is no paid speedup. Watering does not spend a gathered resource.
5. Try a friendly duel with another browser profile. Come within six tiles,
   challenge, and have the other player accept within 15 seconds. After
   accept, both trainers see a team preview of up to six roster candidates
   with stats, resistance, loadout and any recorded trait. Decline or a
   20-second preview timeout cancels before turn 1. Each side privately
   locks `min(3, both preview pools)` distinct candidate slots in order.
   Short rosters bring fewer than three. Duplicate or unowned slots are
   rejected. Both locked teams are revealed only after both seats lock.
   The world button shows the global guest count; the map draws explorers
   within 320 world pixels of you. Chosen teams are scaled to level 5.
   Both choose secretly each turn. The server locks the first valid intent
   per seat. Each friendly turn opens a 20-second decision window; unused
   window time is not saved. After that window, a 30-second per-player bank
   is debited until the seat locks or the bank hits zero. Missing actions
   still default to Strike. The battle card shows both clocks. No
   rating, XP or loot from friendly duels. A disconnect keeps the seat for
   20 seconds so the same key can resume. The first drop in a match freezes
   the turn clock. Resume restores the same turn, pending lock and remaining
   window and bank. After grace the duel cancels, no winner.
   After a friendly result, Rematch starts a new preview only when both
   trainers choose it within 20 seconds. One choice waits; Decline or timeout
   drops the offer. Nearby busy trainers can be watched. Spectators see a
   delayed read-only board and never see a locked move before both seats
   resolve.
6. Open Arena from the header. The host builds a temporary team at level 50
   from all ten spirits. Traits, priced loadouts and training are available
   there even when live combat still uses the four arcade actions. Practice
   fights grant no XP or recruits. Leaving, forfeiting or disconnecting drops
   the temporary team. The earned collection, training ledger, loadouts,
   level and XP stay as they were on entry.
7. Close and reopen on the same browser origin and host. Resume at camp with
   your collection, level, XP and journal. Position, battle and cooldowns
   are session-only. A second tab cannot concurrently own that guest.
   Each cohort camp has a seeded field station a short walk away: canopy,
   map board and lantern. It is decorative and never sits on water.
   The journal lists one station request: meet a meadow spirit in Clover
   Downs, swim, then return to the field station. The host records those
   steps in order. Completing them pins a one-time cosmetic Clover Downs
   field patch. The patch does not change stats, and later visits do not
   grant it again. Reconnect and reload restore unfinished progress.
   Worldgen also stores dry trails from each camp to its station and along
   a spanning tree of stations. Adjoining 16-tile regions share one edge
   crossing, chosen without regard to generation order. A trail never
   enters deep water unless a bridge occupies that tile. Some station
   and camp trails now cross short water gaps on those decks; a gap
   wider than eight tiles still stops at the shore. Painted ground
   draws a wooden deck distinct from the sandy shoreline, and the
   journal map marks bridge tiles separately from water.
   Join failures name the cause: unreachable host, unreadable reply,
   incomplete ready payload, older binary host, or a guest already playing
   in another tab. Connect remains available after each of those.
   The client heartbeats every 5 seconds. A silent guest times out after
   15 seconds and the same key can reconnect. A heartbeat is not movement.
   After a drop, the host keeps that guest for 20 seconds: same id, position
   and roster. The client retries during that window. After expiry the next
   join starts at camp. If a save write fails, the old progress stays and
   the journal shows Retry. The same reward is not granted twice.
   The journal map is north-up and shows a local window
   of explored cells, the player, water, bridges, station trails and the
   nearest field station.
   The host records walked tiles in compact 16×16 pages, keyed by guest
   save and world seed, capped at 8 pages per seed. Reopening the same
   seed restores that fog; a different seed starts empty. Oversized
   client discovery reports are rejected.
   Decorative trees share trunk-base geometry with worldgen. The host
   slides around those trunk bases with walker radius 4. Camp tiles keep a
   two-tile trunk clearance so a landing can leave and reach shore. Across
   100 seeds, all 2000 camps passed that walk, and nearby residents stayed
   meetable. Cliffs, stones and mountain tiles stay walkable. Set
   `EXPEDITION_TRUNK_COLLISION=0` to force sliding off. The client paints
   from the same worldgen placement; host frames stay movement truth.
8. Open the world menu to copy an invite link. The link contains only the
   public game origin. Opening `/?world=host:port` shows that address and
   waits for Join before connecting. Cancel returns to the previous world.
   `localhost` links only work on the machine that served the page.
   Create private invite mints an eight-character code that expires in five
   minutes and works once. The private link adds `invite=` beside `world=`
   and never includes a guest key. Redeeming opens the same team preview as
   a nearby accept, without a distance check.

## What code actually runs

- `apps/web/src/app/page.tsx` → `apps/web/src/game/expedition/Expedition.tsx`.
  `connection.ts` owns lifecycle, endpoint selection and per-host browser
  guest keys. `AccountLink.tsx` is the optional signed-handoff attach UI. `families.tsx` draws original family marks and battle
  announcements. `readability.css` covers zoom, 320px layout and long names.
  `CombatMotion.tsx` plays resolved battle cues. `audio.ts`
  synthesizes optional footfalls, water and turn cues. `EcologyNotebook.tsx`
  holds the optional habitat prompts. `Homestead.tsx` shows the private
  station garden. `StationJob.tsx` shows the Clover Downs station request.
  `ReplayViewer.tsx` steps stored match
  turns. `Arena.tsx` is the Open Arena team builder. `invites.ts` builds
  private duel links. `scenery.tsx` owns input, portrait canvases and interpolation.
  `landscape.ts`, `terrain.ts`, `woodland.ts`, `explorer.ts`, `fauna.ts` render
  original high-resolution 2D art. No Godot export is needed to change this UI.
- `apps/gameserver/src/index.ts` upgrades `/expedition` using the existing
  WebSocket transport without joining a Colyseus room. `expedition.ts` owns
  guest admission, saves, the 50 ms tick, movement, party and match state.
  `replay.ts` stores the opening rosters, seed, ruleset, action pairs, timeout
  defaults, HP frames, terminal reason and result, then re-simulates the log.
  `ReplayViewer.tsx` steps those stored turns and shows a text transcript.
  `fairness.ts` holds SHA-256 commit-reveal helpers for hidden choices; live
  locks stay on the trusted host. See [FAIRNESS.md](FAIRNESS.md).
  `ratingStore.ts` settles isolated `(game, format)` ratings by unique match
  result ID. Prisma uses one database transaction; the guest-file snapshot
  uses a queue plus atomic rename. Live duels stay unrated and ranked
  matchmaking stays off.
  `packages/matchmaking` queues by public rating proximity and widens with
  wait. It is not mounted on `/expedition`. See [MATCHMAKING.md](MATCHMAKING.md).
  `invites.ts` mints expiring private codes, rematch offers and delayed
  public watch snapshots. `ecology.ts` owns placement, deterministic encounters and materializing
  clean battle creatures from stable `{seed,element}` identities.
  `training.ts` grants reallocatable points from that same growth, with a
  per-axis cap and integer conservation through level 100. The journal
  Training panel previews ledger stats; live battles stay on current growth.
  `arena.ts` keeps Open Arena teams in memory at level 50. Persist restores
  the earned collection and training snapshot taken on entry.
  `unlocks.ts` records earned marks, cosmetic rewards, sidegrade unlocks,
  respec spends and one-time price-revision refunds.
  `homestead.ts` owns the private station garden: moisture, watering,
  bounded elapsed-time growth and the reed-dye harvest.
  `jobs.ts` tracks the ordered station request and the cosmetic field patch.
- `packages/protocol/src/expedition.ts` is the shared wire contract, species
  list and habitat notebook. `packages/worldgen/src/index.ts` is the shared
  climate and biome source. `packages/worldgen/src/paths.ts` stores the
  shared station trails. Tile coordinates are `floor(position / 16)`
  even west and north of zero. Never send CSS pixel coordinates to the host.
- `arcadeBattle.ts` and `arcadePhysics.ts` implement this version of combat
  using material functions from `packages/combat`. The chart has ten elements
  and authored asymmetric mechanisms; each row has 3 strengths, 3 weaknesses
  and 4 neutrals including self. Damage integrates a decaying pulse; guard
  leaks and reflection are bounded. See [the exact equations](ARCADE-MATH.md).
  Dual affinities are an isolated E05 trial in `dualElements.ts`: geometric
  mean of the live chart, at most one 1.15 affinity bonus, clamp `[2/3, 1.5]`.
  `DUAL_ELEMENTS_LIVE` stays false, so live 1v1 still uses one element.
  Cooldown policies are an isolated E13 trial in `cooldown.ts`. Live turns
  stay on no extra cooldown; Guard still weakens when repeated. See
  [the cooldown comparison](ARCADE-MATH.md).
  Channel guards are an isolated E12 trial. Live Guard still uses soft
  cover: matching 1, mismatch 0.7, Ward 0.6. Strict channels, paid
  absorb-heal and status-through-zero stay behind battle-rule switches.
  Statuses still need positive rounded Strike damage. See
  [the channel-guard comparison](ARCADE-MATH.md).
  This is **not** the full nine-stat, twelve-affinity, multi-accumulator
  simulation from V2. A real principle motivates a rule; its coefficients
  and the fictional materials are game choices, not laboratory measurements.
- `/?classic=1`, `/app`, `/app/play`, `/app/starter`, `/app/composer`,
  `/app/test-battle`, Godot `/io` and Colyseus remain separate experiments.
  The Prisma starter and classic `progress.json` are not migrated, merged
  or overwritten. The legacy `/io` uses the revised fight math, but its
  roster/clock/transport and old UI labels differ. Do not add yet another
  resolver, generator, save file or client to fix a bug in Expedition.

## World and message invariants

Geography stays shared, so two players of different levels see **one river**.
At join, cohorts of five levels land near separate camp coordinates, preferring
grass/forest near water. Level-up does not teleport you. Climate comes from
seeded elevation, temperature, moisture and river noise. Residents occupy
fixed 5×5 tile territories; some are empty, mixed territories may include
a swimmer. Resident species weights follow host weather and a 12-index light
cycle. Common habitat species stay available in daytime, and no resident is
exclusive to a real-time window. Time and weather never change combat stats.
The host publishes `timeIndex` from its own clock on `ready` and `frame`.
When that index changes, the host announces a rotation and refreshes the
survey, except a creature already in battle keeps its identity until the
fight ends. The same identity is displayed at `clamp(trainer level ± 1,1,100)`
using a deterministic offset in {-1,0,+1}. A victorious player sees that
resident rest for a minute; others can still fight it. The world is not a
shared finite inventory. Trunk bases are collision candidates; canopy,
stones and mountain tiles are not. Live walking slides around trunks.

Client `enter` → host `ready`; `roll` → fresh `ready`; `choose` → `journal`
then `frame`. The client sends directions, not absolute coordinates or levels.
Directions expire in 350 ms if input stops; movement is 4 world px per tick on
land, 2 in water. `frame` includes nearby explorers within `INTEREST_RADIUS`
(320 world px) plus `guests`, the global seated connected count. Positions
in that snapshot are host truth. The client replaces its explorer list from
each frame and drops anyone the host omitted, including a peer who crossed
a survey-region edge out of range. Absent `wilds`
means **retain** the previous survey. The host refreshes it on cell change,
win and expiry. `meet` checks distance ≤39 world px and medium and always
starts one wild creature. `packPreview` shows a three-wild pack without
starting combat. `packStart` begins that pack only after the matching
preview. `packCancel` dismisses it. `challenge`
and `accept` require consent and current proximity. Accept opens a `lineup`
preview; `ready` or `lock` starts the duel only after both seats confirm.
`lock` carries distinct owned candidate slots in fight order. Rival slots
stay hidden until both seats lock. `decline` or preview timeout cancels
with no turn resolved. `mint` issues an expiring private invite code.
`redeem` consumes a live code and opens the same lineup as accept, without
proximity. `rematch` records one seat's choice; the host starts a new
preview only after both former rivals choose it before the rematch window
ends. `spectate` attaches a read-only watcher. `watch` snapshots lag live
play by eight seconds and never include pending locks, waiting flags or
forecasts. `leaveWatch` detaches. Public `frame` and `notice` events never
carry unrevealed simultaneous moves. `act` must match both
duel ID and completed turn count. A Switch may include a bench `target`
index; the host rejects a fainted, active or out-of-range target and keeps
the next-living default when `target` is omitted. A custom Strike or Guard
may include `move_id`; the host looks up that equipped draft and ignores any
client combat numbers. `loadout` equips a
beginner or custom build; the host ignores any client `total` and stores
the recomputed price. `train` spends, resets or restores one companion's
ledger; the host ignores a mismatched client unspent except to reject a
negative balance, and rejects a stale revision or level. `garden` waters or harvests the private station
reed when the guest is within 48 world pixels of the field station.
`gather` asks to pick a seeded forage node; the host checks the node id,
distance ≤39 world pixels, personal cooldown and pack capacity.
`arena-enter` opens an isolated temporary team at level 50 with every
spirit, trait, loadout and training option. Arena edits never write the
earned save. `arena-leave`, forfeit and disconnect drop that session.
`preview` asks for a read-only strike
forecast. `duel` includes both previews, resolved lines, the previous
actions, seconds left, both clocks, window and bank, and the three
hypothetical HP forecasts, never the rival's pending move. A nonempty
`result` ends the duel. The client dismisses it locally.

Guest keys are high-entropy bearer values in browser storage, scoped to
endpoint. The host stores one JSON file per digest via temp file and rename.
Saves are version 1. An unversioned Expedition file migrates in memory and is
rewritten on the next persist. A future version is rejected and left unchanged.
Discovery is stored as `discovery: [{ seed, pages: [{ x, y, bits }] }]`, where
`bits` is a 64-character hex mask for one 16×16 tile page. Missing discovery
loads as empty. Missing training migrates to the default growth allocation.
Missing gathering loads as an empty pack.
A present ledger also stores a revision and an optional undo snapshot from
the last reset.
Missing `homestead` migrates to a Station reed seedling. The garden is
private to that save and is not sent to other guests.
Missing unlocks migrate to an empty marks ledger.
Names and public connection IDs are **not** save keys. Optional account
opt-in issues a short-lived HMAC handoff from `GET /api/auth/handoff` after
Auth.js has a session. The host verifies that token, then requires the
browser's 64-hex guest key and an explicit ownership confirmation before
attaching. If the guest and account collections differ, the client shows
both previews and the player must keep one side. Collections are never
merged, and matching trainer names is not a merge key. A second attach of
the same guest to the same account is a no-op and does not rewind later
account progress. A failed write restores the previous account file and
bindings. Guest keys stay out of URLs. There is still no password recovery,
multi-process locking or public-service guarantee. Clearing site data or
changing host aliases can make an unlinked guest inaccessible. Never publish
keys or the save folder.
When a match ends, the host writes a replay with the exact opening rosters,
battle seed, ruleset id, action pairs, timeout defaults, every HP frame,
terminal reason and result. Guest bearer keys and save digests stay out of
that file. Re-simulation feeds the recorded log back through `resolveTurn`
and must match every stored HP value. After a finished match, Watch replay
opens the stored log. Journal lists recent match ids from this browser, and
`/?replay=<id>` opens the same viewer after join. Step back, step forward and
the transcript use the stored HP frames and actions. An unknown ruleset or
replay version shows an explicit unsupported message. Watching does not send
`act` or `walk` intents.
Rating rows live outside guest saves. Each `(player, game, format)` is its
own record. A match result ID settles once: F07 `settleMatch` updates both
seats, and a duplicate submission returns the original receipt with no
second delta. The Prisma store commits that write in one `$transaction`.
Guest JSON saves have no SQL transaction layer, so the file store documents
its boundary as an in-process queue plus temp-file rename. Player IDs are
opaque; guest keys and save digests are rejected. Friendly nearby duels
still grant no rating. Ranked matchmaking stays off.
This is a trusted-host prototype. Private choices on one host are not
cryptographic commit/reveal; do not advertise provable fairness or ranking.
[FAIRNESS.md](FAIRNESS.md) records that model, the `wildloom-commit-v1`
scheme, and why publishing a battle seed cannot prove hidden simultaneous
choices. Live duels still keep `pending` on the host.
The F10 gate in [RANKED-GATE.md](RANKED-GATE.md) records the current
pass/fail checklist. Ranked stays off while any required item fails.
A future ranked client must show the [MATCHMAKING.md](MATCHMAKING.md)
preview: wait, opponent public rating, and win/loss stakes, before play.
Seasonal balance snapshots can be generated with
`pnpm --filter @wildloom/gameserver season` after `balance`. Those rates
are simulation and survey counts, not live ranked picks. See [SEASON.md](SEASON.md).

## Verification and first failure triage

```sh
pnpm --filter @wildloom/gameserver test
node --import tsx apps/gameserver/wild-difficulty.mts
pnpm --filter @wildloom/gameserver balance
pnpm --filter @wildloom/web typecheck
pnpm --filter @wildloom/gameserver typecheck
pnpm test
pnpm test:e2e
```

Without a pnpm shim but with dependencies installed, from the root:

```sh
node --import tsx --test apps/gameserver/test-battle.mts apps/gameserver/test-expedition.mts apps/gameserver/test-wire.mts apps/gameserver/test-moves.mts
node --import tsx apps/gameserver/balance.mts
node node_modules/vitest/vitest.mjs run packages/combat/test packages/worldgen/test packages/species/test packages/rating/test packages/matchmaking/test
node node_modules/typescript/bin/tsc --noEmit -p apps/web
node node_modules/typescript/bin/tsc --noEmit -p apps/gameserver
node ./node_modules/@playwright/test/cli.js test -c playwright.config.mts
```

`test-expedition.mts` uses isolated temporary saves, simulated peers and a
controlled clock. Interest-area coverage walks a peer across an 80 px survey
cell and then beyond 320 px, checking that the standing client drops the
omitted explorer and still sees `guests`. `measure-interest.mts` reports
bytes/sec and tick p95 for 1, 10 and 50 in-process guests without binding
`:2567`. `test-wire.mts` boots a real host on an ephemeral port,
admits two WebSocket guests, accepts a duel, resolves a turn where the
second seat submits first, and checks disconnect cleanup. Neither test
covers a reverse proxy. `test-wild-pack.mts` checks that Meet still starts one wild creature after the
party grows, that `packPreview` does not begin combat, and that `packStart`
requires that preview. `wild-difficulty.mts` prints the solo and optional
pack win rates. `test-replay.mts` persists a complete wild match,
re-simulates it and compares every HP value, including timeout defaults
and guest-key redaction. The same file checks `GET /replays/:id` serves a
stored match without guest keys and rejects path traversal. `test-rating.mts` races duplicate match IDs on
the file store and the Prisma transaction store and checks exactly one
rating delta. `test-fairness.mts` checks canonical SHA-256
commitments, honest transcripts, mismatch rejection without publishing
nonces, and that a seed-only log cannot prove hidden choices.
`pnpm test:e2e` starts a guest-only host on an ephemeral port with
`WORLD_SEED=g05-browser` and a temp save directory, plus Next on another
ephemeral port and `.next-e2e`. It never uses `:2567` or live Expedition
saves. Two isolated browser contexts cover roll, confirm, reload, one wild
fight, swimming and a friendly duel. The run fails on page exceptions,
unexpected HTTP errors, or a leftover open dialog. G06 repeats that path on
Chromium, Firefox and WebKit, and adds high DPI, 390×844 / 844×390 phone
layouts, pointer-capture loss, and offline resume. See
[browser matrix](BROWSER-MATRIX.md). Failure screenshots stay in gitignored
`test-results/`.
Browser smoke on `willow-reach`: camp near (-40,56); field station near
(-120,56); first Arclynx near (-24,56); walk east to shore, arm Swim and
approach (24,40) for Rillfin.
Verify mobile controls at 390×844, tab blur stops motion, flee returns control,
reload restores starter. Test PvP with separate browser profiles.

If connection fails, verify `/health`, port, proxy path, scheme and host
restart first. A healthy classic endpoint alone does not imply Expedition
is mounted: an older process can still answer `/io` and close `/expedition`.
Restart that gameserver after pulling this change. If typescript reports
thousands of invalid characters, confirm new files are UTF-8 rather than
BOM-less UTF-16 on Windows. Do not reset someone's save or kill an existing
dev process to fix a test.
.
Restart that gameserver after pulling this change. If typescript reports
thousands of invalid characters, confirm new files are UTF-8 rather than
BOM-less UTF-16 on Windows. Do not reset someone's save or kill an existing
dev process to fix a test.
existing
dev process to fix a test.
