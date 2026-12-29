# Hosting a Wildloom expedition

This note is for a trusted friend-hosted game. It is not a public-service
runbook. Do not expose the development servers, classic Colyseus rooms,
`/io`, or the save directory to the Internet. Hidden duel choices still
live on that host; [FAIRNESS.md](FAIRNESS.md) explains why a published
seed is not a fairness proof and why ranked stays off.

Local play on `localhost` keeps working with no extra host settings. The
browser page on `http://localhost:3000/` still reaches the game server on
port 2567. `GET /season-vote` returns the closed F11 level-cap vote
record. Ballots stay closed while ranked is off.

A clean production build should stay away from a running Next dev server.
From the repo root, `pnpm build:full` writes `apps/web/.next-full` instead
of the live `.next` directory. The production build forces
`AUTH_DEV_BYPASS=0` because local `.env` enables the bypass and production
refuses it. Next standalone output normally recreates pnpm links with
symlinks; on Windows without Developer Mode that fails with EPERM, so the
web build copies the package files into the standalone tree and reconnects
the original link locations with junctions.

## Operator identity (required before a public host)

This repository does not name a public operator. Local `localhost` play
does not need these fields. A host who offers the game beyond local or
trusted-friend play **must fill every placeholder below** and publish the
same values on `/privacy` before that host is used.

| Field | Placeholder — replace before a public host |
|---|---|
| Operator name | `[FILL: legal name of the person or group who runs this host]` |
| Location | `[FILL: country or region where save files and backups are stored]` |
| Contact | `[FILL: email or other request path for privacy requests]` |

Set the same filled values in the web environment so `/privacy` can show
them:

```sh
NEXT_PUBLIC_OPERATOR_NAME=
NEXT_PUBLIC_OPERATOR_LOCATION=
NEXT_PUBLIC_OPERATOR_CONTACT=
```

Leave those variables empty until the placeholders above are filled. Do
not invent an operator. Players use the contact for requests the in-game
delete cannot finish: legacy unindexed replays, backup copies, proxy
logs, and classic-account leftovers. Filling these fields is not a
completed legal privacy review.

## Guest service and classic endpoints

One gameserver process can serve both:

- Guest play: `GET /health`, `GET /season-vote`, `GET /replays/:id`, `GET /ratings/:playerId`, `POST /expedition/delete`, `POST /replays/:id/delete`, `POST /expedition/account/delete` and WebSocket `/expedition`.
- Classic experiments: Colyseus rooms, `/matchmake`, and `/io` on the same
  port, plus the standalone classic gateway on `IO_PORT` (default 2568).

Those classic routes are development-only. For a hosted guest world set
`HOST_CLASSIC=0`. The process then listens only for `/health`,
`GET /season-vote`, `GET /replays/:id`, `GET /ratings/:playerId`, `POST /expedition/delete`, `POST /replays/:id/delete`,
`POST /expedition/account/delete` and `/expedition`. Classic upgrades and `/matchmake` are refused. Leave
`HOST_CLASSIC` unset for ordinary local development so `/?classic=1` and
Godot `/io` still work.

Bind a hosted process to loopback and put TLS on a reverse proxy:

```sh
HOST_BIND=127.0.0.1
HOST_CLASSIC=0
COLYSEUS_PORT=2567
EXPEDITION_SAVES=data/expedition
ALLOWED_ORIGINS=https://play.example.org
```

`HOST_BIND` unset keeps the historical listen-on-all-interfaces behavior
used by local and trusted-LAN play. A public host should bind loopback and
publish only the proxy.

## Default limits

| Setting | Default | Role |
|---|---|---|
| `ALLOWED_ORIGINS` | unset | Any browser origin. Local `localhost` play needs no list. |
| `HOST_CLASSIC` | on | Classic `/io` and Colyseus stay available locally. |
| `EXPEDITION_CAPACITY` | 32 | Admitted guests, including a seat held for the 20s resume window. |
| `EXPEDITION_CONNECTIONS` | 48 | Simultaneous `/expedition` sockets, including clients that have not entered yet. Raised to capacity if you set capacity higher. |
| `EXPEDITION_RANKED` | off | Request ranked. Ranked stays off unless every item in `docs/RANKED-GATE.md` is pass. |
| `EXPEDITION_RATINGS` | `data/ratings` | File rating store directory. Separate from `EXPEDITION_SAVES`. Settlement stays behind `rankedLive()`. |
| `EXPEDITION_MOD_SECRET` | unset | Host secret for `/expedition` mute, kick, ban, unmute, unban, review listing, report listing, and dismiss of a review or report. Ordinary guests cannot moderate. |
| `EXPEDITION_MOD_ALLOWLIST` | unset | Comma-separated 64-hex guest keys or digests that may moderate without sending the secret. |
| Expedition message size | 1024 bytes | Application close `1008 Message limit`. |
| Transport `maxPayload` | 4096 bytes | Finite WebSocket frame cap on the shared port. |
| Message rate | 40 burst | Existing expedition budget, refilled over time. |

When `ALLOWED_ORIGINS` is set, list full origins separated by commas, for
example `https://play.example.org,http://localhost:3000`. The browser
`Origin` is the page origin, not the game-server host. A reverse proxy
must forward that header. Clients that omit `Origin` (the Node wire test,
curl) are still accepted; browsers always send it.

A full world closes a new guest with `1013 This world is full.` A guest
already in the resume window can still reconnect. Extra sockets above the
connection limit receive HTTP 503 before the handshake.

`GET /health` reports `ok`, classic mode, capacity, live expedition
connections, the connection limit, and ranked status. `ranked` stays
`false` on this tree even if `EXPEDITION_RANKED=1`, because the F10 gate
in `docs/RANKED-GATE.md` still fails. Friendly duels stay unrated.

## Moderation

Joined guests may send `{ t: "report", id, reason }` for another explorer.
The Server menu lists nearby trainers so a guest can report from the UI.
Mute, kick, ban, unmute, unban, listing review flags, listing reports,
dismissing a review item, and dismissing a report require a moderator:
either the intent carries `secret` matching `EXPEDITION_MOD_SECRET`, or
the guest digest is listed in `EXPEDITION_MOD_ALLOWLIST`. If neither
setting is configured, those actions fail closed. Ordinary guests cannot
see mute, kick, ban, unmute or unban controls, and they cannot list or
dismiss flags or reports. Allowlisted moderators receive those tools on
join. Other operators unlock them with the host secret. After unlock,
the Server menu requests open integrity review flags and recent reports.
Reports show save digests, never guest keys. Dismissing a review item
closes that flag for later listing and does not mute, kick, or ban.
Dismissing a report closes that report for later listing, keeps the
closed row in `moderation.json`, and does not mute, kick, or ban. A
closed report stays closed after restart.

A muted guest can still walk, meet wilds and finish PvE. Challenge,
accept, rematch and invite codes are refused. `/expedition` has no chat
channel; a future `chat` intent would be refused the same way. Kick
closes the socket (`4006`); the same key may rejoin. Ban writes the
digest to `moderation.json` and refuses later enters (`4005`). Unmute
clears a mute so challenges work again. Unban removes a digest so that
guest key can enter. Do not publish that file or the host secret.

## TLS

Terminate TLS on the reverse proxy. The gameserver can stay HTTP on
loopback. Browser pages served over HTTPS must use `wss://`.

Forward WebSocket upgrades and keep the `/expedition` path intact:

```nginx
map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  listen 443 ssl;
  server_name play.example.org;
  ssl_certificate     /etc/letsencrypt/live/play.example.org/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/play.example.org/privkey.pem;

  location /expedition {
    proxy_pass http://127.0.0.1:2567;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header Origin $http_origin;
    proxy_read_timeout 3600s;
  }

  location /health {
    proxy_pass http://127.0.0.1:2567;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
  }

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
  }
}
```

Use a certificate from your usual ACME client. Keep idle timeouts longer
than the 15s presence window. Do not proxy classic `/io` or `/matchmake`
on a guest host.

The checked-in `infra/nginx.conf` is the older classic Docker layout. It
is not a guest TLS config.

Point the web app at the public game origin with
`NEXT_PUBLIC_EXPEDITION_URL=wss://play.example.org` before building, or
serve `/expedition` on the same HTTPS host as the page.

## Reverse proxy on one machine

A local check can use any HTTP proxy that forwards `/health` and
`/expedition` to `127.0.0.1:2567`. Two browsers, or two WebSocket clients,
should join through the proxy port, see each other, then survive a clean
gameserver restart: stop the process, start it again with the same
`EXPEDITION_SAVES`, and re-enter with the same guest keys. Collections
reload from disk. Position and unfinished battles are session-only.

## Backups

Player progress is one JSON file per guest-key digest under
`EXPEDITION_SAVES` (default `data/expedition`, relative to the gameserver
working directory). Names and connection ids are not save keys.
Linked accounts also keep `accounts/<accountId>.json` and `bindings.json`
in that directory. Include those files in a backup.
`moderation.json` in the same directory holds mute, ban and report
digests, plus open integrity review items. Closed reports stay in that
file so a dismissed report does not return after restart. Dismissed
flags stay closed in `integrity/integrity.json`. Include those files if
you need host actions and review state to survive restore.
Finished matches also write redacted JSON under `EXPEDITION_REPLAYS`
(default `replays` inside the save directory). Those files hold opening
rosters, seed, ruleset, actions and HP, never guest keys. `GET /replays/:id`
returns one of those files. It does not list the save directory and does not
accept a guest key.
Finished friendly duels and wild hunts also update
`season-telemetry.json` in the save directory. That file holds aggregate
element pick and win counts plus recent match ids. It never stores guest
keys, names, or save digests. Include it if a season report should keep
the live sample. Ranked stays off.
Rating storage is separate from those guest files. The Prisma tables
`ladder_ratings` and `rating_match_results` settle each match ID once in
one database transaction. A guest-file host can instead keep
`ratings.json` in its own directory; that snapshot is not mixed into
`save.ts`. `index.ts` loads that file store by default from
`EXPEDITION_RATINGS` (default `data/ratings`). `GET /ratings/:playerId`
reads one stored rating and never settles. Friendly duels stay unrated
unless ranked is actually live. Ranked matchmaking stays off.

1. Stop the gameserver, or copy after writes have settled. Each save is
   written to a temp file and renamed, so a finished file is complete.
2. Copy the whole save directory to offline storage. Include the current
   `WORLD_SEED` in the backup notes; the seed is not stored in each file.
3. Do not publish the directory, the files, or guest keys. Anyone with a
   key can resume that guest on this host.
4. A guest can ask this host to delete their save with
   `POST /expedition/delete` and `{ guestKey, confirm: true }` in the
   body. The player-facing steps are in `docs/PRIVACY.md`. Live deletion
   can erase the guest save and indexed replays that guest played in.
   It does **not** erase backup copies, disk snapshots, or database
   dumps. A later restore can put a deleted save back on the live host.
   This repository does not rotate, expire, or remotely wipe backups.
   After a deletion request, the operator must remove matching files
   from every backup the host still keeps, or wait until those backups
   are destroyed. Unindexed legacy replays also stay until the operator
   removes them.
5. The host mounts a file rating store at `EXPEDITION_RATINGS` (default
   `data/ratings`). Stop writers and copy `ratings.json` with
   `snapshotFileRatingStore` in `apps/gameserver/src/ratingStore.ts`.
   Keep that backup directory distinct from `EXPEDITION_SAVES`.
6. If Prisma ladder rows exist, dump `ladder_ratings` and
   `rating_match_results` with `snapshotPrismaRatingStore`. Do not put
   `DATABASE_URL` or other secrets in the snapshot file.

Classic `data/progress.json`, Prisma databases and `.env` files are
separate. Back those up only if you still run classic account services.

## Restore

1. Stop the gameserver.
2. Replace `EXPEDITION_SAVES` with the backup directory. Keep the same
   `WORLD_SEED` if you want the same map and resident identities.
3. Start the gameserver. Confirm `GET /health`.
4. Rejoin from the same browser origin and host so the stored guest key
   still matches. A different host alias is a different key slot.

A damaged file is rejected on load and that guest cannot enter until the
file is repaired or removed. Removing a file creates a new empty guest
the next time that key joins. Do not reset someone else's live saves to
test a restore; use a copy of the directory.

Rating restore is a separate stop-and-replace:

1. Stop the gameserver so no in-process rating store is writing.
2. File store: `restoreFileRatingStore` replaces live `ratings.json` in
   the mounted `EXPEDITION_RATINGS` directory from the backup directory.
   Reload the store after restore.
3. Prisma store: `restorePrismaRatingStore` replaces ladder rows from the
   snapshot in one transaction. A rehearsal restore should pass an
   isolated `idPrefix` so unrelated rows stay intact. A full operator
   restore omits that prefix and replaces every ladder row.
4. Confirm a restored match ID settles once (`applied: false` on the
   second submit) and that idle reads leave ratings unchanged.
5. Confirm `GET /health` still shows `ranked: false`.

## Restart

Stop the process, wait for the port to free, then start it again with the
same environment. Guests reconnect with the same key. After the 20s
resume window a live session is gone, but the saved collection remains.
Restart after pulling host changes: an older process can still answer
`/health` or classic `/io` without the current `/expedition` behavior.

## Ranked rollback

Ranked is a gated request, not a live service. To keep or return to
unrated play: leave `EXPEDITION_RANKED` unset or set it off, restart with
the same saves, and confirm `GET /health` shows `ranked: false`. Restore
guest collections with the backup steps above. Restore rating rows with
the rating restore steps above.

On 2026-12-29 this tree rehearsed that rating restore in
`apps/gameserver/test-rating-rollback.mts`:

- File store: snapshot `ratings.json`, damage the live file, restore,
  reload, and confirm isolated `(game, format)` ratings, settled match
  IDs, exactly-once duplicate settlement, and unchanged guest saves.
- Mounted file store: the host loads `createFileRatingStore` from
  `EXPEDITION_RATINGS` (default `data/ratings`). The rehearsal used a
  temp directory as that mounted path, not live `data/ratings`. After
  stop, snapshot, damage, restore, and restart, `GET /ratings/:playerId`
  and `GET /ratings/matches/:matchId` returned the snapshotted ratings
  and settled match IDs. Nearby duels stayed unrated against the
  restored mounted store.
- Prisma store: available on this machine without printing secrets.
  Isolated prefix rows were snapshotted, mutated, restored, and cleaned
  up. A sentinel row outside the prefix survived. Snapshot JSON did not
  contain a database URL.
- Ranked stayed off: `rankedLive("1")` is false and `GET /health` reports
  `ranked: false` while the F10 gate fails.

The host now mounts a file rating store, and that mounted layout can be
snapshotted and restored, but ranked stays off, so this rehearsal is not
a live ranked rollback. Full gate evidence is in `docs/RANKED-GATE.md`.
