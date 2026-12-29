# Matchmaking (F09)

This is the ranked queue module. Live Expedition play does **not** use it.
Nearby friendly duels stay unrated. Ranked stays off:
`RANKED_MATCHMAKING_LIVE` is `false`, and the F10 gate in
[RANKED-GATE.md](RANKED-GATE.md) still keeps `/health` `ranked: false`.

Package: `@wildloom/matchmaking`. Tickets can be built from an F08
`(game, format)` rating snapshot with `ticketFromStore`.

## Queue rule

Match **only** on public rating proximity, inside one `(game, format)`
ladder.

1. Established players present their published rating.
2. Placers present the provisional public rating `1500`. Hidden MMR, win
   rate, collection and loadout are ignored.
3. The opening window is **50** points. Every **10 seconds** of wait the
   window grows by **50**, up to **400**.
4. Two tickets match only when **both** current windows cover the rating
   gap: `|Ra - Rb| <= min(windowA, windowB)`.
5. Among legal pairs, the queue takes the **smallest public-rating gap**,
   then the longest combined wait.
6. **Placer isolation** is on by default: placers match other placers, not
   established players.
7. **Helper opt-out**: established players default to `helperOptOut: true`.
   A placer may match an established helper only when isolation is off
   **and** that helper has opted in. Helper games do not change the
   established rating (F07 one-way protection).
8. **Calibration bots** fill a cold start. After **20 seconds**, a ticket
   with **no compatible human** in the same pool may take the closest
   published bot (`1200 / 1350 / 1500 / 1650 / 1800`) inside its window.
   A waiting human is preferred over a bot. Established players do not
   receive bots unless `allowEstablishedBots` is set. Bot games do not
   change established ratings. Placer vs bot counts as a placement game.

## Preview payload (before play)

No ranked UI is shipped. A host or client that later opens ranked must
show this payload **before** the first turn.

While queued (`QueuePreview`):

| Field | Meaning |
|---|---|
| `waitMs` | Time already spent in queue |
| `window` | Current public-rating window |
| `publicRating` | Rating used for proximity |
| `nextWidenMs` | Milliseconds until the window grows, or `null` at the cap |
| `opponent` | `null` until a pairing exists |
| `stakes` | `null` until a pairing exists |

After a pairing, before play (`MatchPreview`):

| Field | Meaning |
|---|---|
| `waitMs` | Wait that produced this pairing |
| `window` | Window at pairing time |
| `opponent.kind` | `human` or `calibration-bot` |
| `opponent.publicRating` | Opponent public rating |
| `stakes.win` / `loss` / `draw` | Elo deltas for established vs established (`K=20`) |
| `stakes.rated` | `true` only for established vs established humans |
| `stakes.placementGame` | `1..10` while placing; otherwise `null` |
| `stakes.note` | Player-facing explanation |

Equal 1500s show `+10 / -10 / 0`. Placers see placement progress, not Elo
deltas. Established vs placer or vs bot shows `0 / 0 / 0`.

## Simulations

`pnpm --filter @wildloom/matchmaking sim` (or the package tests) runs four
deterministic scenarios:

| Scenario | Result |
|---|---|
| Sparse close pair, gap 40 | Matched at 0 ms, window 50 |
| Sparse distant pair, gap 180 | Matched at 30 s, window 200 |
| Sparse extreme pair, gap 480 | Unmatched; window capped at 400 |
| Lonely placer | Calibration bot `cal-1500` at 20 s; preview shows wait 20000 and placement game 1 |
| Two placers after 20 s | Human match preferred over a bot |
| Placer isolation | Placer does not match a nearby established helper; two placers match; lonely placer still gets a bot |
| Helper opt-out | Isolation blocks an opted-in helper; with isolation off, opted-in helper matches at stake 0; opted-out helper never matches |

## Checks

```sh
pnpm --filter @wildloom/matchmaking test
pnpm --filter @wildloom/matchmaking typecheck
pnpm --filter @wildloom/matchmaking sim
```

Without a pnpm shim:

```sh
node node_modules/vitest/vitest.mjs run packages/matchmaking/test
node node_modules/typescript/bin/tsc --noEmit -p packages/matchmaking
node --import tsx packages/matchmaking/sim.mts
```
