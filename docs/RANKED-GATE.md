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
| F05 fairness protocol | **fail** | `docs/FAIRNESS.md` documents the trusted-host model and `wildloom-commit-v1`. `apps/gameserver/src/fairness.ts` implements SHA-256 commitments, fresh 32-byte nonces, canonical JSON, mismatch rejection, and transcript checks. `test-fairness.mts` covers honest transcripts and rejects. Optional live wiring exists behind `EXPEDITION_COMMIT_REVEAL=1`; `test-commit-reveal.mts` covers an honest live transcript and a mismatch reject that does not publish secrets. Default remains trusted-host: `FAIRNESS_COMMIT_REVEAL_LIVE` is `false`, and an unset flag still stores `pending` in the clear so current `act` clients keep working. Independent-review packet: `docs/FAIRNESS-REVIEW.md`. The signature block in that packet is empty. F05 stays **fail** until a named review is recorded there. Ranked still requires that review, and enabling the host flag does not open ranked. |
| Reconnect | **pass** | `RESUME_GRACE_MS` is 20s in `packages/protocol/src/expedition.ts`. Host parks a guest in `apps/gameserver/src/expedition.ts` (`park` / `attach`). Client retries within grace in `apps/web/src/game/expedition/connection.ts`. Tests: `reconnect within grace keeps id, position, roster and a single player`, combat resume tests in `apps/gameserver/test-expedition.mts`, and `test-wire.mts` resume. `test-ranked-queue.mts` stubs `rankedLive` and checks that a queue ticket resumes within grace and expires after grace. Ranked stays off, so this tree still has no live ranked queue. |
| Replay | **pass** | F01 is done. `apps/gameserver/src/replay.ts` stores opening rosters, seed, ruleset, actions, timeout defaults, HP frames, terminal reason and result, and rejects guest keys. `resimulate` + `compareHp` must match every HP value. `apps/gameserver/test-replay.mts` covers complete matches, directed switches, unknown rulesets and key redaction. F02 viewer UI is in the journal and post-match Watch replay path; `replayHttp.ts` can serve a redacted replay by id. Ranked still needs those logs, and F01 already produces them. Commit-reveal matches store a fairness transcript on the replay when the optional live path is on. Default trusted-host replays still omit commitments. |
| Moderation | **pass** | Host report, mute, kick, ban, unmute and unban live in `apps/gameserver/src/moderation.ts` and `/expedition`. Mute, kick, ban, unmute and unban require `EXPEDITION_MOD_SECRET` or a digest on `EXPEDITION_MOD_ALLOWLIST`; ordinary guests cannot kick others. Reports are open to joined guests and store digests, never guest keys. The Server menu lets guests report a nearby trainer; moderator controls stay hidden unless the guest is allowlisted or unlocks the host secret. Moderators can list reports and integrity review flags, and dismiss either without muting, kicking, or banning. A muted guest can still meet wilds and cannot challenge. Unmute restores challenges. Banned digests cannot enter, including after restart, until a moderator unbans them. `packages/protocol/src/expedition.ts` adds `report` / `mute` / `kick` / `ban` / `unmute` / `unban` / `flags` / `reports` / `dismiss`. Tests: `apps/gameserver/test-moderation.mts` rejects unauthenticated mod actions and covers mute, kick, ban, unmute, unban, and report dismiss. Ranked stays off. |
| Privacy review | **fail** | Player-facing notice is in `docs/PRIVACY.md` and `/privacy`. Storage disclosure covers `localStorage` guest keys, trainer names, saves, replays, Auth.js cookies on classic routes, and retention with no automatic expiry. Deletion: Server menu → `POST /expedition/delete` with the guest key in the body; host drops the live session without rewrite (`forgetGuest`), deletes the digest save, unbinds, and erases indexed replays that guest played in. `POST /replays/:id/delete` lets a recorded participant delete one replay. Classic Auth.js / Prisma deletion is on `/app`; linked Expedition account collections can be deleted with `POST /expedition/account/delete`. `docs/HOSTING.md` now has operator-name, location, and contact placeholders a public host must fill; this repository still names no operator. Backup copies can survive live deletion and a restore can revive them; this tree does not rotate or wipe backups. Children's privacy is stated as a current limitation: no age gate, parental consent, or completed children's review. This is **not** a completed legal privacy review. Open items remain: lawful basis, a filled operator contact, proxy logging, backup copies, classic leftovers (Google grant, opponent match rows), and age gating. Ranked stays off. |
| Placements | **fail** | F07 math is in `packages/rating/src/rating.ts` (`PLACEMENT_GAMES = 10`, formula published, one-way protection). F08 helpers exist in `packages/rating/src/storage.ts` and host stores in `apps/gameserver/src/ratingStore.ts`. `index.ts` loads a file rating store by default (`EXPEDITION_RATINGS`, default `data/ratings`) and `GET /ratings/:playerId` is a read-only inspect path. `packages/rating/test/storage.test.ts` and `apps/gameserver/test-placement-preview.mts` settle 10 placement games through the store and check the published formula against stored opponent ratings. `EXPEDITION_PLACEMENT_PREVIEW=1` plus `apps/gameserver/placement-preview.mts` can run that 10-game preview against stored ratings without opening ranked. Friendly nearby duels stay unrated while ranked is off (`settleFinishedDuel` returns unless `rankedLive()`). `test-rating-host.mts` covers the mounted store, unrated nearby duels, and inspect rejects for guest keys. Players still cannot complete live ladder placements. This row stays **fail** until live placement games can complete on a live ladder. |
| Integrity monitoring | **fail** | `apps/gameserver/src/integrity.ts` records review flags for repeated same-opponent farming, simple win-trade (both seats winning inside the pair window), claimed results that disagree with `verifyReplay`, a new identity whose win rate is at least `SMURF_WIN_RATE` (0.8) after `SMURF_MIN_GAMES` (5) and within the F07 placement window (`SMURF_WINDOW_GAMES` = 10; expected placement pace is 0.5), and a one-match rating jump larger than `RATING_JUMP_BOUND` (F07 `ELO_K` = 20) when numeric before/after ratings are supplied or when both seats have stored ratings. `expedition.ts` observes finished friendly duels, can read the mounted rating store, and never auto-bans (`INTEGRITY_AUTO_BAN` is false); flags stay `disposition: "review"` for a moderator. The observer does not settle nearby duels. `test-integrity.mts` covers a repeated farm pair, a clean match, traded wins, a replay mismatch, a smurf-like streak, an honest Elo update, a rating jump past the bound, a farm flag appearing on the moderation review queue, and a host observer that reads stored ratings without writing the store. `test-moderation.mts` lets a moderator list that open farm flag. Guest digests are hashed before they are stored. Ranked stays off so ordinary duels do not settle ratings, and live ladder results still do not exist. Reading stored ratings is not enough to pass this row. Open flags are queued on the moderation book as review items; moderators can list them with `modauth` or `flags` and dismiss a review without muting, kicking, or banning. Queuing never mutes or bans. Design plan §4.7 still lists anti-abuse as a ranked requirement. Ranked stays off. |
| Capacity test | **pass** | 2026-12-29 remeasure with `apps/gameserver/measure-interest.mts` (in-process, seed `willow-reach`, no live `:2567`): 1/10/50 guests, tick p95 0.8 / 11.0 / 36.2 ms, then 1.8 / 29.6 / 30.2 ms. Both 50-guest p95 values sit under the 50 ms tick budget. A10 had recorded 6.9 / 20.6 / 76.8 ms. Session baseline before this tick work was 3.6 / 13.1 / 36.6 ms, then 5.7 / 19.1 / 69.3 ms. Host now locates wilds in place, refreshes wild snapshots on a staggered 200 ms cadence, omits unchanged wild/node payloads, skips identical presence frames, and keeps `INTEREST_RADIUS` 320 nearby explorer filtering. Default `EXPEDITION_CAPACITY` remains 32 (`docs/HOSTING.md`, `apps/gameserver/src/index.ts`). This probe is not a live ranked-queue load test. Clustered camps still send every nearby peer. Ranked stays off. |
| Rollback plan | **fail** | `docs/HOSTING.md` documents guest-save backup and restore, plus the ranked-off restart. On 2026-12-29, `apps/gameserver/test-rating-rollback.mts` rehearsed file-store snapshot/restore and Prisma `ladder_ratings` / `rating_match_results` snapshot/restore on isolated prefixes, then rehearsed the mounted host layout: `index.ts` loads `createFileRatingStore` from `EXPEDITION_RATINGS` (default `data/ratings`). The mounted rehearsal used a temp directory, snapshotted and restored `ratings.json`, and confirmed ratings and settled match IDs through `GET /ratings/:playerId` and `GET /ratings/matches/:matchId`. Nearby duels stayed unrated and ranked stayed off. Restoring the mounted store is not a live ranked rollback, so this row stays **fail**. |
| Start with one ladder | **fail** | Rating storage can isolate `(game, format)` keys. The Expedition host mounts `@wildloom/matchmaking` behind `rankedLive()`. While ranked is off, `queue` / `queueLeave` / `queuePreview` are rejected with `Ranked queue is closed. Nearby duels stay unrated.` Nearby duels stay unrated. Tests may stub `rankedLive`: a human pairing then starts the existing duel path, and ratings settle only for that stub. `RANKED_MATCHMAKING_LIVE` stays `false`. No live ladder is running. First launch must open exactly one format. This row stays **fail** while ranked is off. |
| No inactivity rating decay | **pass** | `packages/rating/src/rating.ts` updates rating only in `settleMatch` / `eloUpdate` / placement. Rating and storage modules have no decay, idle, or inactivity path. Design plan §4.7: inactivity does not lower rating. |

Reconnect, replay, moderation, capacity, and no-decay pass. Ranked still stays off
because F05, privacy review, placements, integrity monitoring,
rollback, and the missing first ladder all fail.

F04 is not a separate F10 row. Host duels now use `DUEL_WINDOW_MS` and
per-seat banks in `expedition.ts`. The web battle header shows both
window clocks and both banks.

## Host flag

| Setting | Default | Role |
|---|---|---|
| `EXPEDITION_RANKED` | unset / off | Request ranked. Ignored unless every gate item is `pass`. |
| `EXPEDITION_RANKED_LIVE` | unused while matchmaking live flag is false | F09 package flag. `RANKED_MATCHMAKING_LIVE` stays `false`. |
| `EXPEDITION_COMMIT_REVEAL` | unset / off | Optional live commit-reveal for friendly duels. Does not open ranked. |
| `EXPEDITION_PLACEMENT_PREVIEW` | unset / off | Allows the placement preview harness to settle 10 games against stored ratings. Does not open ranked and does not rate nearby duels. |

`apps/gameserver/src/rankedGate.ts` is the live checklist. `rankedLive()`
is true only when the flag is on **and** `rankedGateOpen()` is true.
On this tree `rankedGateOpen()` is false, so `EXPEDITION_RANKED=1` still
leaves ranked off.

`GET /health` includes:

- `ranked` — live ranked, currently always `false`
- `rankedRequested` — whether the flag asked for ranked
- `rankedGate` — `pass` or `fail`
- `commitReveal` — whether `EXPEDITION_COMMIT_REVEAL` asked for the live path
- `placementPreview` — whether `EXPEDITION_PLACEMENT_PREVIEW` asked for the preview harness

Friendly nearby duels stay unrated while ranked is off. The placement
preview harness may write isolated preview ratings when
`EXPEDITION_PLACEMENT_PREVIEW` is on. That path does not open a queue or
a public ladder.

The host mounts `@wildloom/matchmaking` on `/expedition`. Queue intents
are accepted only when `rankedLive()` is true. While ranked is off, those
intents are rejected with a closed-queue notice. If ranked later opens,
the host shows wait while queued and stakes after a pairing, then starts
the existing duel path. Disconnect parks a queue ticket; reconnect within
`RESUME_GRACE_MS` resumes it. Ranked stays off on this tree, so the
first-ladder row stays **fail**.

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
   store from backup using the rating restore steps in `docs/HOSTING.md`,
   settle each match id once, and keep inactivity from changing ratings.
   Isolated file and Prisma restore were rehearsed on 2026-12-29, and
   the mounted `EXPEDITION_RATINGS` file-store layout was snapshotted
   and restored without opening ranked.
7. Do not treat classic `/matchmake` or Colyseus rooms as the ranked
   ladder. Guest hosts should keep `HOST_CLASSIC=0`.

This procedure keeps ranked closed. Isolated rating restore was
rehearsed, and the mounted file-store layout can be snapshotted and
restored. Nearby duels stay unrated. Ranked stays off, so the rollback
row stays **fail** until a live ranked host can be restored.

## Remaining gaps before ranked can open

- F04 both clocks on the web client, and closing the F04 ticket
- F05 independent review. Packet: `docs/FAIRNESS-REVIEW.md`. The signature block is empty. Optional live commit-reveal exists behind `EXPEDITION_COMMIT_REVEAL`; default stays trusted-host. F05 stays **fail** until a named review is recorded in that packet. Ranked stays off until then.
- F06 account opt-in mounted on the host
- F08 rating store is mounted on the host; live ladder settlement still waits on the rest of this gate
- F09 matchmaking is mounted behind `rankedLive()`. A stubbed-live human pairing can start the existing duel path, a stubbed-live calibration-bot pairing opens the same team preview and then a live bot duel, and reconnect within grace can resume a queue ticket. Ranked stays off, so the host still rejects queue intents and no live ladder is running. `RANKED_MATCHMAKING_LIVE` stays `false`.
- Completed privacy review (notice, guest/replay/classic deletion paths, storage disclosure, operator-contact placeholders, and backup-limit notes now exist; legal review, children's clearance, a filled operator contact, proxy logging, and backup copies after live deletion are still open)
- Live ladder placements on stored ratings. A preview harness can already settle 10 games; this gate row stays fail until a live ladder exists.
- Integrity monitoring: the host observer can read stored ratings for a review-only jump check without settling nearby duels. Ranked stays off, so live ladder results still do not exist and this row stays fail. Flags are queued for moderator review and are not auto-banned; ranked still needs a completed anti-abuse review.
- Exactly one live ladder, with inactivity still leaving ratings unchanged
- F02 replay viewer (not a F10 row, but useful once ranked logs matter)

Until every gate row is `pass`, ranked stays off.
