# Hosting a Wildloom expedition

This note is for a trusted friend-hosted game. It is not a public-service
runbook. Do not expose the development servers, classic Colyseus rooms,
`/io`, or the save directory to the Internet. Hidden duel choices still
live on that host; [FAIRNESS.md](FAIRNESS.md) explains why a published
seed is not a fairness proof and why ranked stays off.

Local play on `localhost` keeps working with no extra host settings. The
browser page on `http://localhost:3000/` still reaches the game server on
port 2567.

## Guest service and classic endpoints

One gameserver process can serve both:

- Guest play: `GET /health`, `GET /replays/:id` and WebSocket `/expedition`.
- Classic experiments: Colyseus rooms, `/matchmake`, and `/io` on the same
  port, plus the standalone classic gateway on `IO_PORT` (default 2568).

Those classic routes are development-only. For a hosted guest world set
`HOST_CLASSIC=0`. The process then listens only for `/health`,
`GET /replays/:id` and `/expedition`. Classic upgrades and `/matchmake` are refused. Leave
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
Finished matches also write redacted JSON under `EXPEDITION_REPLAYS`
(default `replays` inside the save directory). Those files hold opening
rosters, seed, ruleset, actions and HP, never guest keys. `GET /replays/:id`
returns one of those files. It does not list the save directory and does not
accept a guest key.
Rating storage is separate from those guest files. The Prisma tables
`ladder_ratings` and `rating_match_results` settle each match ID once in
one database transaction. A guest-file host can instead keep
`ratings.json` in its own directory; that snapshot is not mixed into
`save.ts`. Friendly duels stay unrated. Ranked matchmaking stays off.

1. Stop the gameserver, or copy after writes have settled. Each save is
   written to a temp file and renamed, so a finished file is complete.
2. Copy the whole save directory to offline storage. Include the current
   `WORLD_SEED` in the backup notes; the seed is not stored in each file.
3. Do not publish the directory, the files, or guest keys. Anyone with a
   key can resume that guest on this host.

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
guest collections with the backup steps above. Rating store files may
exist for F08 tests; ranked restore of those rows has not been rehearsed.
Full gate evidence is in `docs/RANKED-GATE.md`.
