# Ranked release gate (F10)

This is a **release gate**, not a ranked launch. Ranked play stays off.
Do not advertise ranking, a ladder, or provable fairness from this tree.

`GET /health` reports `ranked: false` unless `EXPEDITION_RANKED` is on
**and** every checklist item below is `pass`. Setting the flag alone
cannot open ranked.

Scoring date: 2026-12-28. Evidence is from the current working tree.
F05, F08 and F09 have started landing as libraries. Live ranked play is
still closed.

## Verdict

**Ranked is not ready.** Several required items fail. The host keeps
ranked off.

## Gate table

| Requirement | Result | File evidence |
|---|---|---|
| F05 fairness protocol | **fail** | `docs/FAIRNESS.md` documents the trusted-host model and `wildloom-commit-v1`. `apps/gameserver/src/fairness.ts` implements SHA-256 commitments, fresh 32-byte nonces, canonical JSON, mismatch rejection, and transcript checks. `test-fairness.mts` covers honest transcripts and rejects. Live combat is still trusted-host: `FAIRNESS_COMMIT_REVEAL_LIVE` is `false`, and `expedition.ts` still stores `pending` in the clear. `FAIRNESS.md` says independent review is outstanding and F10 still requires that review. Queue F05 records the library, and live locks stay trusted-host. Ranked still requires live commit-reveal plus that review. |
| Reconnect | **pass** | `RESUME_GRACE_MS` is 20s in `packages/protocol/src/expedition.ts`. Host parks a guest in `apps/gameserver/src/expedition.ts` (`park` / `attach`). Client retries within grace in `apps/web/src/game/expedition/connection.ts`. Tests: `reconnect within grace keeps id, position, roster and a single player`, combat resume tests in `apps/gameserver/test-expedition.mts`, and `test-wire.mts` resume. This covers current guest and friendly/wild duels. There is no live ranked queue to resume. |
| Replay | **pass** | F01 is done. `apps/gameserver/src/replay.ts` stores opening rosters, seed, ruleset, actions, timeout defaults, HP frames, terminal reason and result, and rejects guest keys. `resimulate` + `compareHp` must match every HP value. `apps/gameserver/test-replay.mts` covers complete matches, directed switches, unknown rulesets and key redaction. F02 viewer UI is still open; `replayHttp.ts` can serve a redacted replay by id. Ranked still needs those logs, and F01 already produces them. Commitments are not yet in replay files (`FAIRNESS.md`). |
| Moderation | **fail** | No report, mute, kick, ban, or moderator role on `/expedition`. Host intents in `packages/protocol/src/expedition.ts` cover play, not moderation. |
| Privacy review | **fail** | `docs/CONTENT-PROVENANCE.md` § Remaining privacy review items: no published notice, retention schedule, deletion path, cookie/storage disclosure, or children's-privacy review. Guest keys live in `localStorage`; saves hold trainer names. |
| Placements | **fail** | F07 math is in `packages/rating/src/rating.ts` (`PLACEMENT_GAMES = 10`, formula published, one-way protection). F08 helpers exist in `packages/rating/src/storage.ts` and host stores in `apps/gameserver/src/ratingStore.ts`, with `test-rating.mts` covering isolated ladders and duplicate settlement. `index.ts` does not mount a rating store. Friendly duels stay unrated (`ratingStore.ts` header). Queue F06/F08 are still open. Players cannot complete live placement games. |
| Integrity monitoring | **fail** | No win-trade, smurf, collusion, or rating-anomaly monitor. Design plan §4.7 lists anti-abuse as a ranked requirement; the live host does not implement it. |
| Capacity test | **fail** | A10 recorded a local measurement in `docs/EXPEDITION-QUEUE.md`: 1/10/50 guests, tick p95 6.9 / 20.6 / 76.8 ms. 50-guest tick p95 exceeds 50 ms. Default `EXPEDITION_CAPACITY` is 32 (`docs/HOSTING.md`, `apps/gameserver/src/index.ts`). `measure-interest.mts` is an in-process interest-area probe, not a ranked-queue load test. Clustered camps still send every nearby peer. |
| Rollback plan | **fail** | `docs/HOSTING.md` documents guest-save backup and restore, plus the ranked-off restart. File and Prisma rating stores can snapshot, but ranked restore has not been rehearsed, and `index.ts` does not load a rating store. Operator rollback for this gate is below; it is not a completed ranked rollback. |
| Start with one ladder | **fail** | Rating storage can isolate `(game, format)` keys. `@wildloom/matchmaking` can queue by public rating, but `RANKED_MATCHMAKING_LIVE` is `false` and `rankedMatchmakingEnabled({ EXPEDITION_RANKED_LIVE: "1" })` stays false. No live ladder is running. First launch must open exactly one format. |
| No inactivity rating decay | **pass** | `packages/rating/src/rating.ts` updates rating only in `settleMatch` / `eloUpdate` / placement. Rating and storage modules have no decay, idle, or inactivity path. Design plan §4.7: inactivity does not lower rating. |

Reconnect, replay, and no-decay pass. Ranked still stays off because F05,
moderation, privacy review, placements, integrity monitoring, capacity,
rollback, and the missing first ladder all fail.

F04 is not a separate F10 row. Host duels now use `DUEL_WINDOW_MS` and
per-seat banks in `expedition.ts`. The web battle header still shows one
`seconds` clock, and queue F04 is still open.

## Host flag

| Setting | Default | Role |
|---|---|---|
| `EXPEDITION_RANKED` | unset / off | Request ranked. Ignored unless every gate item is `pass`. |
| `EXPEDITION_RANKED_LIVE` | unused while matchmaking live flag is false | F09 package flag. `RANKED_MATCHMAKING_LIVE` stays `false`. |

`apps/gameserver/src/rankedGate.ts` is the live checklist. `rankedLive()`
is true only when the flag is on **and** `rankedGateOpen()` is true.
On this tree `rankedGateOpen()` is false, so `EXPEDITION_RANKED=1` still
leaves ranked off.

`GET /health` includes:

- `ranked` — live ranked, currently always `false`
- `rankedRequested` — whether the flag asked for ranked
- `rankedGate` — `pass` or `fail`

Friendly nearby duels stay unrated. This ticket does not add a queue,
rating writes, or a public ladder.

## One ladder

The first ranked launch, if the rest of this gate later passes, opens
**one** ladder only: expedition duels on this host. No second format, no
Open Arena rating, and no second game until that ladder works (F11/F12).

## No inactivity rating decay

Idle time must not lower a rating. `@wildloom/rating` already follows
that rule. A future rating store must not add decay, seasonal soft
reset-by-absence, or inactivity floors.

## Rollback plan

Use this if a host ever requests ranked, or if a later change tries to
open it before the gate passes.

1. Leave `EXPEDITION_RANKED` unset, or set it to `0` / `off`. Leave
   `RANKED_MATCHMAKING_LIVE` false.
2. Restart the gameserver with the same `EXPEDITION_SAVES` and `WORLD_SEED`.
3. Confirm `GET /health` shows `ranked: false`. If `rankedRequested` is
   true while `rankedGate` is `fail`, ranked is still closed.
4. Unrated expedition continues: guest keys, nearby duels, saves, replays.
5. If guest collections were damaged, restore `EXPEDITION_SAVES` using
   the backup/restore steps in `docs/HOSTING.md`. Do not publish keys or
   the save folder.
6. If a rating snapshot or Prisma ladder rows were written, restore that
   store from backup, settle each match id once, and keep inactivity from
   changing ratings. That restore has not been rehearsed on this tree.
7. Do not treat classic `/matchmake` or Colyseus rooms as the ranked
   ladder. Guest hosts should keep `HOST_CLASSIC=0`.

This procedure keeps ranked closed. Ranked rating restore is documented
here and still unrehearsed.

## Remaining gaps before ranked can open

- F04 both clocks on the web client, and closing the F04 ticket
- F05 live commit-reveal and independent review
- F06 account opt-in mounted on the host
- F08 rating store mounted, with a rehearsed restore
- F09 live matchmaking behind the gate
- Moderation tools
- Completed privacy review
- Live placements on stored ratings
- Integrity monitoring
- A capacity test that holds tick budget at the intended ranked load
- Exactly one live ladder, with inactivity still leaving ratings unchanged
- F02 replay viewer (not a F10 row, but useful once ranked logs matter)

Until every gate row is `pass`, ranked stays off.
