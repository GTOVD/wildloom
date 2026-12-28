# Wildloom — Next Steps

**Start with [the Expedition task queue](EXPEDITION-QUEUE.md) and
[current game](EXPEDITION.md).** The notes below are archived from
2026-12-20 and refer to the classic clients, not the public browser game.

## Current state (what works)

- **Web app** (`apps/web`): Next.js 14 + Phaser 3 client. Auth/lobby, baked-chunk
  overworld renderer (single canvas texture per chunk, direction-aware dithered
  seams, macro luminance drift), procedural pixel-art terrain/creature/NPC/
  structure textures, battle scene. Colyseus multiplayer via `apps/gameserver`.
- **Worldgen** (`packages/worldgen`): v0.2 rule cascade (elevation/moisture/
  temperature fbm + ridged rivers + coastal beach pass), memoized noise,
  deterministic from seed. Tests pass.
- **Game server** (`apps/gameserver`): Colyseus WorldRoom/BattleRoom on :2567
  **plus** an .io-style JSON-over-WebSocket gateway on :2568 (`ioServer.ts`,
  dependency-free): level-band spawning, live position sync, random encounters,
  simple turn battles. `IO_DEMO=1` auto-triggers an encounter after join.
- **Godot client** (`apps/godot-client`, Godot 4.8): GDScript port of worldgen
  rules, baked-chunk renderer (one `Image`+`Sprite2D` per chunk), WASD walk,
  camera follow, .io gateway networking (join/move/attack), remote player
  sprites, battle overlay. Verified with a two-client screenshot (remote
  trainer visible + encounter overlay). Godot binary:
  `C:\Users\vicke\tools\godot\Godot_v4.8-stable_win64.exe`.

## Next steps (ordered)

1. **PvP battles** — extend `ioServer.ts` `attack` to accept a target player id;
   broadcast battle lines to both sides; Godot battle overlay shows the other
   trainer and their HP. Wins grant XP.
2. **XP / levels** — server tracks XP per account; level changes the spawn ring
   radius and stats; show level above trainers' heads in Godot.
3. **Battle polish in Godot** — port creature art from
   `apps/web/src/game/world/creatures.ts` to GDScript; HP bars; battle
   animations; victory/defeat flow instead of instant faint.
4. **World polish in Godot** — port scenery (trees/rocks/props), animated water
   (2-frame or shader), richer tile accents; match the web `sprites.ts` look.
5. **Movement rules** — terrain-based collision (water/mountain impassable or
   slowed); snap-to-tile movement like Gen-1 Pokémon for authentic feel.
6. **Auth handoff** — Godot login with the web account system (token from
   NextAuth → gateway `join`); ban/skip guests or allow anonymous .io play.
7. **Parity tests** — assert GDScript worldgen matches TS worldgen tile-for-tile
   on shared seeds; io gateway protocol tests with Node WebSocket clients.
8. **Deployment** — package Godot desktop export; deploy web + gameserver
   (docker compose already covers postgres/redis); public URL for .io play.
9. **Audio** — overworld loop + battle SFX (open-source CC0 packs).
10. **Mobile** — touch joystick + tap-to-attack in Godot export.

## Known pitfalls (do not repeat)

- Discord POST from shell always 403s; use `shared-context.md` as the log.
- tsx watch restarts can orphan child processes holding :2567/:2568 — check
  `Get-NetTCPConnection` before assuming the server is down; listeners now retry
  on EADDRINUSE.
- Killing + `Start-Process` in one pwsh call aborts the job runner; split them.
- Godot cold runs may lack the global-class cache — use `preload`, not
  `class_name`, for cross-script references in game scripts.
- Per-frame chunk re-baking starved the Godot main loop; chunks are baked once
  and cached (`last_center` guard).