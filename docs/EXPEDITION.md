# Wildloom Expedition — current game and handoff

December 28, 2026 · This is the shipping-path reference for the public browser
prototype. [Battle math and measurements](ARCADE-MATH.md) define its rules.
[Continuation queue](EXPEDITION-QUEUE.md) is the task list. The V2 document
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
The expedition uses neither an OAuth login nor a database for player data.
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
- Web: optional `NEXT_PUBLIC_EXPEDITION_URL` (set before Next builds). This is
  separate from `NEXT_PUBLIC_COLYSEUS_URL` so an obsolete classic tunnel does
  not redirect new guests. A previously joined world wins over the default.

## What a player can do now

1. Roll three distinct elements for free. Compare five visible stats. Pick
   one, inspect talents, set a name and confirm. A roll is not progress;
   picking a starter is. Everyone begins at level 5, 110 total stat points,
   including 20 talent points. The distribution is a discrete bell with
   fixed sum, not five independent Gaussians. No speed rolls or hidden IVs.
2. Move with WASD, arrows or hold a direction relative to the center of the
   screen. Press Space or Swim to prepare to enter water. You stop at the
   shoreline without it, swim at half speed and automatically walk on exit.
   Wild Tide residents only fight in water; a Tide **starter** is allowed.
3. Approach a creature; press E or Meet. Choose Strike, Guard, Setup or
   Switch. Read the intensity and matchup explanations, HP, statuses and
   guard streak. The battle calculator forecasts HP for three hypothetical
   rival responses from public snapshots, including guard streak and
   rounding. It never shows a locked rival move. Wild turns allow two
   minutes; flee freely. A win recruits the actual opponent if new and
   there is space. Loss/draw/flee gives no XP. HP resets between encounters.
   Your first three companions fight against one wild creature. This makes
   collection easier as your party grows.
4. Open Journal. Check local species and physical processes; review visited
   places. Promote anyone to lead; old lead moves to second. Up to 30
   companions; release non-leads with confirmation. A full collection never
   silently deletes a member. Win grants `5 + 2 × enemyLevel` trainer XP;
   next threshold `20 × level`, overflow carries, maximum level 100. All
   companions scale with the trainer. No separate creature XP or training yet.
   The field lab in the journal asks the host for the same matchup and
   damping used in battle. Pick attacker, defender, contact and defense.
   The graph is intensity over one contact. It reports both total exposure
   (the area) and the intensity left at the end. At standard defense and
   `k = 1`, those are 63.21% and 36.79%. This isolates damping before guards
   and HP limits. Matchup text is a situational analogy: river water conducts
   because of dissolved ions; very pure water does not.
5. Try a friendly duel with another browser profile. Come within six tiles,
   challenge, and have the other player accept within 15 seconds. Both use
   their own first `min(3, rosterA, rosterB)` members scaled to level 5.
   Both choose secretly each turn. The server locks the first valid intent
   per seat; a 25-second timeout defaults missing actions to Strike. No
   rating, XP or loot from friendly duels. A disconnect keeps the seat for
   20 seconds so the same key can resume. After that the duel cancels, no winner.
6. Close and reopen on the same browser origin and host. Resume at camp with
   your collection, level, XP and journal. Position, battle and cooldowns
   are session-only. A second tab cannot concurrently own that guest.
   Each cohort camp has a seeded field station a short walk away: canopy,
   map board and lantern. It is decorative and never sits on water.
   Join failures name the cause: unreachable host, unreadable reply,
   incomplete ready payload, older binary host, or a guest already playing
   in another tab. Connect remains available after each of those.
   The client heartbeats every 5 seconds. A silent guest times out after
   15 seconds and the same key can reconnect. A heartbeat is not movement.
   After a drop, the host keeps that guest for 20 seconds: same id, position
   and roster. The client retries during that window. After expiry the next
   join starts at camp. The journal map is north-up and shows a local window
   of explored cells, the player, water and the nearest field station.
7. Open the world menu to copy an invite link. The link contains only the
   public game origin. Opening `/?world=host:port` shows that address and
   waits for Join before connecting. Cancel returns to the previous world.
   `localhost` links only work on the machine that served the page.

## What code actually runs

- `apps/web/src/app/page.tsx` → `apps/web/src/game/expedition/Expedition.tsx`.
  `connection.ts` owns lifecycle, endpoint selection and per-host browser
  guest keys. `scenery.tsx` owns input, portrait canvases and interpolation.
  `landscape.ts`, `terrain.ts`, `woodland.ts`, `explorer.ts`, `fauna.ts` render
  original high-resolution 2D art. No Godot export is needed to change this UI.
- `apps/gameserver/src/index.ts` upgrades `/expedition` using the existing
  WebSocket transport without joining a Colyseus room. `expedition.ts` owns
  guest admission, saves, the 50 ms tick, movement, party and match state.
  `ecology.ts` owns placement, deterministic encounters and materializing
  clean battle creatures from stable `{seed,element}` identities.
- `packages/protocol/src/expedition.ts` is the shared wire contract, species
  list and habitat notebook. `packages/worldgen/src/index.ts` is the shared
  climate and biome source. Tile coordinates are `floor(position / 16)`
  even west and north of zero. Never send CSS pixel coordinates to the host.
- `arcadeBattle.ts` and `arcadePhysics.ts` implement this version of combat
  using material functions from `packages/combat`. The chart has ten elements
  and authored asymmetric mechanisms; each row has 3 strengths, 3 weaknesses
  and 4 neutrals including self. Damage integrates a decaying pulse; guard
  leaks and reflection are bounded. See [the exact equations](ARCADE-MATH.md).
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
a swimmer. The same identity is displayed at `clamp(trainer level ± 1,1,100)`
using a deterministic offset in {-1,0,+1}. A victorious player sees that
resident rest for a minute; others can still fight it. The world is not a
shared finite inventory. Scenery is decorative, not collision geometry.

Client `enter` → host `ready`; `roll` → fresh `ready`; `choose` → `journal`
then `frame`. The client sends directions, not absolute coordinates or levels.
Directions expire in 350 ms if input stops; movement is 4 world px per tick on
land, 2 in water. `frame` includes players and current biome; absent `wilds`
means **retain** the previous survey. The host refreshes it on cell change,
win and expiry. `meet` checks distance ≤39 world px and medium. `challenge`
and `accept` require consent and current proximity. `act` must match both
duel ID and completed turn count. `preview` asks for a read-only strike
forecast. `duel` includes both previews, resolved lines, the previous
actions, seconds left and the three hypothetical HP forecasts, never the
rival's pending move. A nonempty `result` ends the duel. The client
dismisses it locally.

Guest keys are high-entropy bearer values in browser storage, scoped to
endpoint. The host stores one JSON file per digest via temp file and rename.
Saves are version 1. An unversioned Expedition file migrates in memory and is
rewritten on the next persist. A future version is rejected and left unchanged.
Names and public connection IDs are **not** save keys. No password recovery,
account linking, cross-device transfer, multi-process locking or public-service
guarantees. Clearing site data or changing host aliases can make a guest
inaccessible. Never publish keys or the save folder.
This is a trusted-host prototype. Private choices on one host are not
cryptographic commit/reveal; do not advertise provable fairness or ranking.

## Verification and first failure triage

```sh
pnpm --filter @wildloom/gameserver test
pnpm --filter @wildloom/gameserver balance
pnpm --filter @wildloom/web typecheck
pnpm --filter @wildloom/gameserver typecheck
pnpm test
```

Without a pnpm shim but with dependencies installed, from the root:

```sh
node --import tsx --test apps/gameserver/test-battle.mts apps/gameserver/test-expedition.mts apps/gameserver/test-wire.mts apps/gameserver/test-moves.mts
node --import tsx apps/gameserver/balance.mts
node node_modules/vitest/vitest.mjs run packages/combat/test packages/worldgen/test packages/species/test
node node_modules/typescript/bin/tsc --noEmit -p apps/web
node node_modules/typescript/bin/tsc --noEmit -p apps/gameserver
```

`test-expedition.mts` uses isolated temporary saves, simulated peers and a
controlled clock. `test-wire.mts` boots a real host on an ephemeral port,
admits two WebSocket guests, accepts a duel, resolves a turn where the
second seat submits first, and checks disconnect cleanup. Neither test
covers a reverse proxy.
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
