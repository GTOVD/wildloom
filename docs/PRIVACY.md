# Wildloom Expedition privacy notice

December 29, 2026 · Player-facing notice for the Expedition guest game at `/`.
This page describes what the current code stores and how a guest can delete
a local key and ask the host to delete the matching save. **It is not a
completed legal privacy review, cookie audit, or children's-privacy
assessment.** Ranked play stays off.

Related: [current game](EXPEDITION.md) · [hosting](HOSTING.md) ·
[content provenance](CONTENT-PROVENANCE.md) · [ranked gate](RANKED-GATE.md)

The same notice is published in the web app at `/privacy`.

## Who this covers

Expedition guest play does not create an account. You join a trusted host
with a browser-stored guest key. The person or group who runs that host
keeps the save files. This repository does not name a public operator.
A host who offers the game beyond local or trusted-friend play must fill
the operator name, location, and contact placeholders in
[HOSTING.md](HOSTING.md) and publish the same values on `/privacy`. Until
those fields are filled, this notice has no request path for work the
in-game delete cannot finish.

Classic routes (`/?classic=1`, `/login`, `/app`) can use Auth.js, Google
sign-in, and Prisma when those services are configured. Guest Expedition
does not need them.

## What the game stores

### Guest key (this browser)

On first join, the browser creates a 64-character guest key and keeps it in
`localStorage` under `wildloom.guest.<host websocket url>`. The last host
url is kept under `wildloom.host`. The key is a bearer secret: anyone who
has it can resume that guest on the same host. The game never puts the key
in a page URL or invite link.

The browser also keeps Expedition preferences in `localStorage`:

| Key | What it holds |
|---|---|
| `wildloom.guest.<endpoint>` | Guest key for that host |
| `wildloom.host` | Last joined host websocket url |
| `wildloom.replays.<endpoint>` | Recent replay ids from this browser |
| `wildloom.audio.mute` | Mute preference |
| `wildloom.audio.volume` | Volume preference |
| `wildloom.lowMotion` | Reduced-motion preference when set to `1` |

Clearing site data removes these values. Without the guest key, this
browser cannot reopen the old save. There is no email recovery.

### Trainer name and save (the host)

The host hashes the guest key with SHA-256 and stores one JSON save per
digest under `EXPEDITION_SAVES` (default `data/expedition`). The save holds
the trainer **name** you typed (up to 18 characters, or `Scout`), level,
XP, team, visited habitats, seen species, and other Expedition progress.
Names are labels. They are not save keys.

Nearby players on the same host receive public connection ids, trainer
names, positions, and levels. Invite links contain only the public game
origin.

If you later link an optional account, the host also stores
`accounts/<accountId>.json` and a digest binding in `bindings.json`.
Collections are never merged by trainer name.

### Replays

Finished matches write a JSON replay under `EXPEDITION_REPLAYS` (default
`replays` inside the save directory). Replay files store trainer names,
opening teams, seed, ruleset, actions, and HP. They do **not** store guest
keys or save digests. Anyone who has a replay id can fetch that redacted
log from `GET /replays/:id`. This browser may remember recent ids in
`localStorage`.

The host also keeps a private participant index beside those files, under
`participants/` in the replay directory. That index stores SHA-256 digests
of the guest keys that played the match, not the raw keys. `GET /replays/:id`
does not serve the index. A duel replay lists both guests. A wild or arena
replay lists the human guest.

Finished friendly duels and wild hunts also update aggregate seasonal
counts in `season-telemetry.json` under the save directory. That file
stores element pick and win totals, sample sizes, and recent match ids.
It does **not** store guest keys, trainer names, or save digests.

### Cookies and other site storage

Expedition guest play uses `localStorage`. It does not set its own cookies.

The web app still wraps every route in Auth.js `SessionProvider`. Classic
sign-in can set Auth.js session and CSRF cookies on this origin. Loading
`/` may contact `/api/auth/*` because that provider is mounted site-wide.
Guest Expedition does not require a signed-in session.

This notice is the storage disclosure for the current tree. It is not a
completed cookie audit of every Auth.js or browser default.

## How long data is kept

There is no automatic expiry on this tree.

- Guest keys stay in this browser until you delete them, clear site data,
  or the browser evicts storage.
- Host saves stay until you request deletion with the guest key, or the
  host operator removes the files.
- Indexed replays stay until a participant deletes them with a guest key,
  guest-save deletion erases the matches that guest played in, or the host
  operator removes the files. Deleting a duel replay removes that log for
  both players. Replays written before the participant index existed are
  not keyed to guests; the operator must remove those files.
- The participant index is deleted with its replay. It is not a public
  replay field.
- Host backups, if the operator keeps them, can retain copies after a live
  save, indexed replay, or classic account row is deleted. A later restore
  can put those copies back on the live host. This repository does not
  encrypt, expire, rotate, or remotely wipe backups. File copies, disk
  snapshots, and database dumps stay until the operator deletes them or
  the backup media is destroyed. There is no public backup service here.
- Classic Prisma backups, if the operator keeps them, have the same limit.
- Preference keys stay until site data is cleared.

## How to delete a guest

1. Open the game, then the **Server** menu.
2. Read this notice if you want the storage details.
3. Choose **Delete this guest save**, then confirm.
4. The browser sends the guest key in a `POST /expedition/delete` body.
   The key is not placed in the URL.
5. The host drops any live session for that key **without writing the save
   again**, deletes the guest save file, removes a matching account
   binding, and deletes indexed replays that guest participated in. If
   that binding was the last guest for a linked account collection, the
   host also deletes that account save file.
6. The browser then deletes the local guest key and recent replay ids for
   that host.

To delete one replay without deleting the guest save, stay joined, enter
the match id in the Server menu, and confirm. The browser sends the guest
key in a `POST /replays/:id/delete` body. The host deletes the replay only
when that key belongs to a recorded participant. A stranger's key is
rejected. The host operator can use the same path with a participant key.

If the host cannot be reached, the menu can still forget the local key.
The host save then remains until the host is reachable or the operator
deletes the file.

Deletion is permanent for that guest collection on this host. A later visit
creates a new guest key and a new empty save.

## How to delete a classic account

Guest Expedition does not need this path. Classic sign-in is a separate
store.

1. Sign in, then open `/app`.
2. Choose **Delete account**, confirm, and submit.
3. The web app asks the configured Expedition host to delete the linked
   account collection (`POST /expedition/account/delete` with a signed
   handoff). Guest keys and guest save files stay, so guest play continues.
4. The web app then deletes the Prisma user. Sessions, OAuth account rows,
   and classic creatures cascade with that user. Battle-log user ids and
   world-session host ids for that user are cleared. Ladder rows for that
   player id are removed.
5. The browser is signed out.

A signed-in player can also delete only the host account collection from
the Expedition Server menu. That path does not delete the Auth.js user.

Limits that remain after classic deletion:

- If the Expedition host is unreachable, the linked account save can stay
  until the host is reachable or the operator deletes the file.
- Google still holds its own OAuth grant until the player revokes it.
- Opponent match-history rows can keep the deleted player's id as
  `opponentId`.
- The local dev-bypass user is recreated on the next bypass sign-in.
- Database backups can retain copies until the operator removes them.

## How to delete a linked Expedition account collection

`POST /expedition/account/delete` accepts JSON
`{ "handoff": "<signed token>", "confirm": true }`. The host verifies the
handoff, unbinds matching guests, deletes `accounts/<accountId>.json`, and
never returns the account id. Guest keys are not required. Guest play
without sign-in does not use this path.

## Children

Expedition does not ask for age, birth date, or parental consent. There is
no children's-privacy program, age gate, or completed children's-privacy
review on this tree. Trainer names are free text and are visible to nearby
players. Do not treat this prototype as cleared for children.

## What this notice does not settle

These questions stay open for a later privacy review:

- Lawful basis for storing guest keys and host saves on a public host.
- Whether trainer names are personal data in a given deployment.
- Whether a filled operator contact is a real request path for this host.
  The repository only supplies placeholders in `HOSTING.md`.
- Requests the live delete paths still cannot finish: legacy unindexed
  replays, backup copies, proxy logs, Google's OAuth grant, and opponent
  match-history rows.
- Whether a reverse proxy or tunnel logs IP addresses or request bodies.
- Whether classic Google OAuth / Prisma data is reachable on the same
  public origin.
- Age gating and parental consent if the game is offered to children.

Do not treat this file as that review.

## Host delete request

`POST /expedition/delete` accepts JSON `{ "guestKey": "<64 hex>", "confirm": true }`.
The host hashes the key, deletes matching guest files and indexed replays
that guest played in, and never returns the key or digest.

`POST /replays/:id/delete` accepts the same JSON body. The host deletes
that replay only when the hashed key is on the private participant index.
A key that did not play the match is rejected.

`POST /expedition/account/delete` deletes a linked Expedition account
collection after a signed handoff. It does not delete guest keys.

`GET` is not a delete path. Ranked stays off. Privacy review stays fail
until a legal review is completed.
