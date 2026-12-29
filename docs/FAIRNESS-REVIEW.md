# Expedition fairness independent-review packet

December 29, 2026 · Packet for a named reviewer. This file collects the
claims, threat model, test evidence, and open questions for Expedition
hidden simultaneous choices. **It is not a completed independent review,
a ranked-play claim, or a public-service guarantee.**

Related: [fairness note](FAIRNESS.md) · [ranked gate](RANKED-GATE.md) ·
[current game](EXPEDITION.md) · [hosting](HOSTING.md)

F05 on the F10 gate stays **fail** until a named reviewer records a
signature in the block at the end of this file. Ranked play stays off.
`FAIRNESS_COMMIT_REVEAL_LIVE` stays `false`. Enabling
`EXPEDITION_COMMIT_REVEAL` does not open ranked.

The signature block is empty. No reviewer has signed.

## Scope

This packet covers:

- the default trusted-host lock path in `apps/gameserver/src/expedition.ts`
- the `wildloom-commit-v1` library in `apps/gameserver/src/fairness.ts`
  and `packages/protocol/src/expeditionFairness.ts`
- the optional live path behind `EXPEDITION_COMMIT_REVEAL=1`
- the browser encoder in `apps/web/src/game/expedition/fairnessClient.ts`

This packet does **not** cover matchmaking integrity, rating storage,
privacy law, capacity, or a public ranked server. Those stay on other
F10 rows.

Default live combat still stores `pending` on the host. Set
`EXPEDITION_COMMIT_REVEAL=1` to require commit-then-reveal on friendly
duels. An unset flag keeps current `act` clients working.

## Claims under review

These are project claims. A reviewer must accept, reject, or qualify
each one. They are not signed findings.

| ID | Claim | Current source |
|---|---|---|
| C1 | Default Expedition play is a trusted-host protocol. Players trust the host not to peek, stall, rewrite a pending move, or invent a seed after seeing both choices. | `docs/FAIRNESS.md`; `expedition.ts` stores `pending` in the clear |
| C2 | Publishing a battle seed, or the live FNV-1a fingerprint, does not prove hidden simultaneous choices. `seedPublicationProvesHiddenChoices()` is always false. | `docs/FAIRNESS.md`; `fairness.ts`; `arcadeBattle.ts` `battleSeedHash` |
| C3 | `wildloom-commit-v1` binds one seat's choice for one turn with SHA-256 over canonical JSON of `{ alg, matchId, move, nonce, ruleset, scheme, seat, target, turn }`. A custom pick also includes `move_id`. Beginner encodings omit that field. | `fairness.ts`; `expeditionFairness.ts`; `docs/FAIRNESS.md` |
| C4 | Hiding depends on a fresh 32-byte nonce. Hashing the tiny action set alone would be trivial to invert. Reused nonces are rejected. | `fairness.ts` `freshNonce`, `createTurnSession`, `verifyTranscript` |
| C5 | Canonical encoding uses Node `crypto` / Web Crypto only: SHA-256, `randomBytes` / `getRandomValues`, `timingSafeEqual`, UTF-8, sorted keys, no extra whitespace, safe integers. `strike` / `guard` / `setup` force `target: null`. A non-switch with a target is rejected. | `fairness.ts`; `expeditionFairness.ts`; `fairnessClient.ts` |
| C6 | A public commit view contains the 64-character commitment and no move or nonce. A reveal is refused until both seats have committed, or until a missing seat is a public timeout default. | `createTurnSession`; `docs/FAIRNESS.md` |
| C7 | A hash mismatch or reused nonce rejects the turn, drops held openings, and does not publish either nonce or the honest seat's move. | `createTurnSession`; live `rejectFairness` |
| C8 | Anyone with a finished transcript can recompute every SHA-256 digest. That check still assumes commitments were collected before reveals. | `verifyTranscript`; `docs/FAIRNESS.md` |
| C9 | Optional live commit-reveal applies to friendly duels only. Wild encounters, Open Arena, and KO send-in picks still use host `act` / `pending`. Plain `act` is ignored on those combat turns. | `expedition.ts` `usesCommitReveal` |
| C10 | Custom `move_id` is inside the commitment hash when present. Slam and Blast cannot share one Strike commitment. Beginner reveals without `move_id` still verify. The host still sees both openings before it resolves HP and remains the resolver. | `docs/FAIRNESS.md`; `acceptReveal` |
| C11 | Finished optional-path matches store the fairness transcript on the replay when at least one turn completed. Guest-key scanning ignores those 64-hex commitments and nonces. | `expedition.ts` `finish`; `replay.ts` `stripFairnessHex` |
| C12 | `provesHiddenSimultaneousChoices` accepts a verified transcript whose seats are `commit-reveal` or `timeout-default`. Seed-only logs fail. | `fairness.ts` |
| C13 | Independent review is outstanding. Ranked stays off. Enabling the host flag does not open ranked. | `docs/FAIRNESS.md`; `docs/RANKED-GATE.md`; `rankedGate.ts` |

## Threat model

### Assets

- each seat's unrevealed Strike / Guard / Setup / Switch choice
- the 32-byte nonce that hides that choice
- the battle seed and the resolved HP / result
- the finished action log and, on the optional path, the fairness transcript
- guest keys and save files (private; see [HOSTING.md](HOSTING.md))

### Parties

| Party | Default trusted-host | Optional `wildloom-commit-v1` live path |
|---|---|---|
| Seat A / seat B | Sends `act`. Rival snapshot omits `pending`. | Sends `commit`, then `reveal`. Public view shows hashes only until both honest openings. |
| Friend host | Sees both `pending` moves before resolution. Chooses seed, clocks, timeout defaults, disconnect grace. | Sees both openings after reveal, then resolves HP. Still chooses seed, clocks, timeout defaults, and match abort. |
| Spectator | Delayed public watch snapshot. `publicWatchDuel` omits pending locks. | Same watch path. Live tests do not cover spectator frames during commit-reveal. |
| Replay reader | Can re-simulate HP from seed and action log (F01). That does not show that each player locked without seeing the rival lock. | Can also recompute transcript hashes when the optional path stored one. Default trusted-host replays omit commitments. |
| Network observer | Sees each guest's `act` to the host. | Sees commitments, then openings. Hiding before both commits depends on the nonce and on the host not leaking openings. |

### Adversary goals a reviewer should consider

1. A rival learns the other seat's choice before locking their own.
2. A host, or a host colluding with one seat, rewrites a pending move, invents a timeout, or chooses a seed after seeing both choices.
3. A seat opens a different move than the one committed.
4. A commitment is replayed onto another match, turn, seat, or ruleset.
5. A mismatch or abort leaks the honest seat's nonce or move.
6. A published seed or FNV fingerprint is treated as a hidden-choice proof.
7. A finished transcript is rewritten after the fact by whoever holds both openings.
8. A custom `move_id` is swapped at reveal after the hashed Strike / Guard / Setup kind is bound.
9. Browser `sessionStorage` leaks a nonce before reveal (shared machine, XSS, or a later tab).
10. Classic `/io` PvP still locks `pending` on the host. That path is outside Expedition commit-reveal.

### Trust that remains even if C3–C8 hold

Commit-reveal can bind a seat to a prior hash. It does not make the
friend host a public bulletin board.

- The host still collects both openings and then runs `resolveTurn`.
- Timeout defaults are host decisions and carry no nonce.
- A committed seat that never reveals ends the live match as
  `A committed choice was not revealed.`
- The host can abort, stall, or refuse to publish.
- F01 re-simulation shows that the published log matches recorded HP.
  It does not, by itself, show that commitments were collected first.

Use a host you trust. Do not treat a friend's process as a public ranked
server.

## Test evidence

Packet author ran these commands on 2026-12-29 from `apps/gameserver`
with Node `v24.12.0` (`C:\Users\vicke\AppData\Local\Programs\Strata\node\node.exe`).
This run is evidence for the reviewer. It is not a signed review.

```sh
node --import tsx --test test-fairness.mts test-commit-reveal.mts test-ranked-gate.mts
```

Result: **20 passed, 0 failed.**

### Library (`test-fairness.mts`, 12 tests)

| Test | What it checks |
|---|---|
| live commit-reveal stays off by default and the host flag does not open ranked | `FAIRNESS_COMMIT_REVEAL_LIVE` is false; unset / `0` stay off; `1` / `true` turn the live helper on; seed publication stays false |
| fresh nonces are 32-byte hex and unique | 32 draws, 64 lowercase hex chars, no repeat in that sample |
| canonical encoding is stable and independently hashable | documented payload, no spaces, independent SHA-256 reimplementation, directed switch vs default switch |
| honest openings verify and a flipped move is a mismatch | mismatch reason omits the nonce; `timingSafeEqual` path accepts equal digests |
| commitments bind match, turn, seat and ruleset | cross-seat, cross-turn, cross-match, and cross-ruleset openings fail |
| public commit view hides the choice and nonce until both honest reveals | early reveal rejected; half-open view hides both nonces; complete view publishes openings |
| mismatch rejects the turn without publishing either opening | rejected view and reject payload omit both nonces; transcript stays incomplete |
| reused nonce is rejected without publishing secrets | second turn reuse fails; public view omits the reused nonce |
| honest match transcript verifies independently | two-turn transcript, JSON round-trip, tampered move fails without echoing the nonce |
| seed publication alone cannot prove hidden simultaneous choices | seed + action log fails; openings without `kind` fail |
| timeout default can complete a turn without a nonce | one commit plus one host default reaches `complete` |
| uppercase or short nonces are rejected | nonce alphabet and length; non-switch with a target throws |

### Optional live path (`test-commit-reveal.mts`, 3 tests)

| Test | What it checks |
|---|---|
| default host still accepts trusted-host act locks | unset path: no `commitReveal` on `ready` / duel; `act` still locks and resolves |
| honest live commit-reveal transcript resolves and lands in the replay | `ready` and duel advertise `commitReveal`; turn 0 commit snapshots omit both nonces; finished replay transcript verifies; F01 HP re-simulation matches |
| mismatch rejects the live turn without publishing secrets | live mismatch ends as `Commitment mismatch.`; later events omit both nonces and `"move":"guard"`; `last` stays empty |

### Ranked gate (`test-ranked-gate.mts`, 5 tests)

| Test | What it checks |
|---|---|
| current tree fails the ranked gate | F05 result is `fail`; gate stays closed |
| ranked request flags parse on values only | flag parsing |
| host flag cannot open ranked while any gate item fails | `EXPEDITION_RANKED=1` leaves ranked off |
| ranked opens only when the flag is on and every item passes | synthetic all-pass table only |
| health reports ranked off even when EXPEDITION_RANKED=1 | live `/health`: `ranked: false`, `rankedGate: fail` |

### Observed while preparing this packet

These observations are for the reviewer. They are not signed findings.

- A transcript whose only seats are `timeout-default` currently verifies,
  and `provesHiddenSimultaneousChoices` returns `true` for that object.
  `test-fairness.mts` asserts that such a transcript verifies. It does
  not assert the proof helper on that object.
- Live `finish` stores `seed` on the fairness transcript and omits
  `seedHash`.
- `ReplayViewer.tsx` has no fairness transcript display.
- `HOSTING.md` does not document `EXPEDITION_COMMIT_REVEAL`.
- Live tests do not cover ignored `act`, timeout default, unrevealed
  commit, KO send-in, wild / arena exclusion, custom `move_id`,
  reconnect during commit or reveal, or browser hashing.

## Open questions a reviewer must sign

A named reviewer must answer each item in writing, then fill the
signature block. Leaving any item blank keeps F05 **fail**.

1. Are C1–C13 accurate against the current tree, including the default
   trusted-host path and the optional live path?
2. Is SHA-256 with a fresh 32-byte nonce an acceptable hiding and
   binding commitment for this action set?
3. Is the canonical JSON encoding stable across the Node host and the
   browser Web Crypto client, including switch `target: null` versus a
   bench index?
4. Does binding `matchId`, `ruleset`, `turn`, and `seat` stop
   cross-context replay of a commitment?
5. Is nonce uniqueness per match enough, given `usedNonces` lives on the
   in-memory match?
6. Does the public commit / reveal view hide moves and nonces until
   every committed seat has opened honestly, including the live mismatch
   abort?
7. Should `provesHiddenSimultaneousChoices` return true for a
   timeout-only transcript, or should that helper require at least one
   hidden `commit-reveal` seat?
8. Does binding `move_id` when present stop a Slam commitment from
   opening as Blast, while beginner reveals without `move_id` still
   verify?
9. Is it acceptable that the host still sees both openings before HP
   resolution, and remains the seed, clock, timeout, and abort authority?
10. Must ranked require commit-reveal on by default, or can F05 pass
    while `FAIRNESS_COMMIT_REVEAL_LIVE` stays false and the flag stays
    optional?
11. Are wild encounters, Open Arena, KO send-in, and classic `/io`
    allowed to stay on trusted-host locks if Expedition friendly duels
    later use commit-reveal for ranked?
12. Do the current tests suffice, or must live coverage add ignored
    `act`, timeout, unrevealed commit, reconnect, custom moves, spectator
    frames, and a browser hash cross-check before F05 can pass?
13. Does storing 64-hex commitments and nonces on public replays create
    a guest-key confusion or privacy issue, given `stripFairnessHex`
    before the 64-hex guest-key scan?
14. Is a host-held transcript enough for ranked, or must commitments be
    published to a log the host cannot rewrite after seeing openings?
15. After answering 1–14, does the reviewer accept F05, reject F05, or
    accept only with named remaining conditions?

Until those answers and a named signature are recorded here, F05 stays
**fail**, ranked stays off, and this tree must not advertise provable
fairness or ranking.

## Signature block

Leave every field empty until a named independent reviewer records the
review. Packet authors, implementers, and this repository do not sign
this block.

| Field | Record |
|---|---|
| Reviewer name | |
| Independence statement | |
| Review date | |
| Tree or commit reviewed | |
| Answers to open questions 1–15 | |
| Decision (`accept` / `reject` / `accept with conditions`) | |
| Conditions, if any | |
| Signature | |

F05 stays **fail** while this block is empty.
