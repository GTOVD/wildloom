# Wildloom fairness and the trusted-host model

December 29, 2026 · This note describes how Expedition decides hidden
simultaneous choices, and the optional `wildloom-commit-v1` live path.
It is **not** a ranked-play claim, a completed security review, or a
public-service guarantee.

Default live combat still uses the trusted-host locks in `expedition.ts`.
Set `EXPEDITION_COMMIT_REVEAL=1` to require commit-then-reveal on friendly
duels. `FAIRNESS_COMMIT_REVEAL_LIVE` stays `false`, so an unset flag keeps
current `act` clients working. Independent review is outstanding.
The review packet is [FAIRNESS-REVIEW.md](FAIRNESS-REVIEW.md). F05 stays
fail until a named reviewer records a signature there.

## Trusted-host model

A friend-hosted Expedition process is the authority for:

- guest identity (bearer key → save digest)
- positions, encounters and battle seeds
- pending Strike / Guard / Setup / Switch choices
- turn clocks, timeout defaults and disconnect grace
- HP, statuses, result and the F01 replay file

Each guest sends `act` to that host. The host stores the move on the
guest as `pending` and tells only that guest `waiting: true`. The rival
snapshot never includes the locked move. When both seats have locked, or
the clock expires, the host resolves both actions from one state
snapshot and then publishes the resolved lines.

That is a **trusted-host** protocol:

- Players trust the host not to peek, stall, rewrite a pending move, or
  invent a seed after seeing both choices.
- The host sees both choices in the clear before resolution.
- A replay can re-simulate HP from the published seed and action log
  (F01). Re-simulation shows that the log matches the recorded HP. It
  does **not** show that each player locked a choice without seeing the
  rival's lock.
- Classic `/io` publishes a battle seed and a short FNV fingerprint.
  That fingerprint is a replay label, not a cryptographic commitment.

Use a host you trust. Do not treat a friend's process as a public ranked
server. Guest keys and the save folder stay private; see
[HOSTING.md](HOSTING.md).

## What seed publication cannot prove

Publishing the battle seed, or a hash of that seed, lets a third party
replay the same deterministic engine. It does **not** prove hidden
simultaneous choices:

1. The live seed fingerprint is FNV-1a, not SHA-256. It is not a hiding
   or binding commitment.
2. Even a strong seed hash only binds the RNG stream. It says nothing
   about whether seat A waited to see seat B's `pending` move.
3. Timeout defaults are host decisions. A seed does not show that a
   missing lock was actually missing.
4. An honest-looking action log can be written after the fact by whoever
   holds both pending moves.

`seedPublicationProvesHiddenChoices()` is therefore always false.
`provesHiddenSimultaneousChoices` accepts a transcript only when every
hidden choice is opened against a prior commitment.

## Commitment scheme (`wildloom-commit-v1`)

Established primitives, from Node `crypto` only:

| Piece | Choice |
|---|---|
| Hash | SHA-256 (`createHash("sha256")`) |
| Nonce | 32 bytes from `randomBytes`, lowercase hex |
| Compare | `timingSafeEqual` on the 32-byte digests |
| Encoding | Canonical JSON: UTF-8, sorted object keys, no extra whitespace, safe integers only |

A commitment binds one seat's choice for one turn:

```
SHA-256( canonical JSON of {
  alg, matchId, move, nonce, ruleset, scheme, seat, target, turn
} )
```

When a custom loadout pick is committed, the same payload also includes
`move_id`. Beginner Strike / Guard / Setup / Switch omit that field, so
an old client that never sent `move_id` still hashes and verifies the
same beginner encoding.

```
SHA-256( canonical JSON of {
  alg, matchId, move, move_id, nonce, ruleset, scheme, seat, target, turn
} )
```

Canonical choice encoding:

- `strike`, `guard` and `setup` always use `target: null`.
- `switch` uses `target: null` for the next-living default, or a
  non-negative integer bench index.
- A non-switch with a target is rejected, so two encodings cannot hide
  the same intent.
- A present `move_id` is a stable loadout id (`preview.slam`,
  `preview.blast`). Slam and Blast both map onto live Strike, so the
  hash binds the equipped id as well as the action. Omitting `move_id`
  after committing one, or swapping Slam for Blast at reveal, is a
  mismatch.
- `switch` cannot carry a `move_id`.

The nonce must be fresh for every commitment. Reusing a nonce across
turns or seats is rejected. The match id, ruleset, turn index and seat
are inside the hash, so a commitment cannot be replayed onto another
match, turn or seat.

Hiding depends on the nonce. The action set is tiny; hashing the move
alone would be trivial to invert.

The browser client uses the same canonical encoding from
`packages/protocol/src/expeditionFairness.ts` and Web Crypto SHA-256.

## Turn protocol

1. **Commit.** Each seat publishes only the 64-character commitment.
   The public view contains no move and no nonce.
2. **Wait.** A reveal is refused until both seats have committed, or
   until a seat that never committed is recorded as a timeout default.
3. **Reveal.** Each committed seat opens `{ move, target, nonce }`, plus
   `move_id` when that id was inside the commitment. The verifier
   recomputes the hash. A mismatch rejects the turn.
4. **Publish.** Openings become public only after every committed seat
   on that turn has opened honestly. A rejected turn drops held openings
   and does not publish nonces or moves from the failed reveal.

Timeout defaults are public and carry no nonce. They are not hidden
choices.

Anyone with the finished transcript can recompute every SHA-256 digest.
That independent check is the point of the scheme. It still assumes the
commitments were collected **before** reveals.

## Optional live path

When `EXPEDITION_COMMIT_REVEAL=1`:

- Friendly duels advertise `commitReveal` on `ready` and on the duel
  snapshot.
- Clients send `commit` with the hash, then `reveal` with move and nonce
  after both seats have committed. A custom pick also sends the same
  `move_id` that was hashed.
- Plain `act` is ignored for those combat turns and for KO send-in
  picks so a current client cannot skip the commitment.
- A KO send-in target is committed, then revealed. Only seats that must
  replace lock a switch. If both sides faint together, neither reveal
  opens until both commitments are in. Timeout still sends the next
  living ally.
- A hash mismatch ends the match as `Commitment mismatch.` Held openings
  are dropped. The reject path does not publish either nonce or the
  honest seat's move.
- Finished matches store the fairness transcript on the replay when at
  least one turn completed. Guest-key scanning ignores those 64-hex
  commitments and nonces.

Wild encounters and Open Arena still use the host `act` / pending path.
Custom `move_id` is inside the commitment hash when present, and the
reveal must open that same id. Beginner reveals without `move_id` still
verify. The host still sees both openings before it resolves HP;
commit-reveal binds the choices, and the host remains the resolver.

Leave the flag unset for ordinary trusted-host play.

## What this ticket does not do

- It does not enable commit-reveal by default.
- It does not add F04 decision banks or change the friendly clock.
- It does not claim ranked readiness, matchmaking integrity, or a
  completed independent review. F10 still requires that review.

Until that review, do not advertise provable fairness or ranking.
Enabling the host flag does not open ranked play.
