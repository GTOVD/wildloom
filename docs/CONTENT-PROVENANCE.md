# Content provenance

December 28, 2026 · Inventory for ticket G07. This file records what the
repository currently contains, which licenses are declared on imported
packages, and which intellectual-property and privacy questions still need
review. **It is not a legal opinion, trademark search, privacy assessment,
or completed IP review.** Public launch still requires those reviews.

Related: [README](../README.md) · [current game](EXPEDITION.md) ·
[queue](EXPEDITION-QUEUE.md) · [privacy notice](PRIVACY.md) · [project license](../LICENSE)

## Scope and rules

Expedition is the public browser game at `/`. Classic lobby, Phaser, Godot
and account services remain in the same repository and are listed separately
because they can still be served or inspected.

Project rules for content:

- Use original art, names, creatures and rules.
- Do not ship ripped sprites, tiles, audio, fonts or other third-party game
  assets.
- Do not imitate another franchise's characters, mascots or distinctive
  trade dress.
- Do not market Wildloom as affiliated with, endorsed by, or derived from
  another monster-collecting franchise.

README.md already states that Wildloom is not affiliated with third-party
monster-collecting franchises. That statement is a project claim. It is not
evidence that a lawyer has cleared names, art or marketing.

## Authorship of original work

The repository [LICENSE](../LICENSE) is the MIT License, with:

```
Copyright (c) 2026 Wildloom contributors
```

Root `package.json` sets `"license": "SEE LICENSE FILE"`. Git history for
this repository currently lists a single commit author handle, `GTOVD`.
This inventory does not convert that handle into a personal legal name.

No contributor license agreement, assignment, or per-file copyright header
is recorded on Expedition source. AI coding tools are part of the documented
handoff workflow in `docs/EXPEDITION-QUEUE.md`. Whether that assistance
affects copyright ownership or disclosure duties is a remaining review item.

Workspace packages (`@wildloom/web`, `@wildloom/gameserver`,
`@wildloom/protocol`, `@wildloom/worldgen`, `@wildloom/combat`,
`@wildloom/species`, `@wildloom/data`, `@wildloom/types`, `@wildloom/db`)
are original monorepo code. Their `package.json` files are `"private": true`
and **do not declare a `license` field**. Treat them as covered by the root
MIT LICENSE until a reviewer says otherwise. That coverage is an inventory
assumption, not a completed clearance.

## Original Expedition art

Expedition loads original PNG creature sprites from
`apps/web/public/art/species/`. Environment, explorer, and UI art are still
drawn at runtime from original TypeScript, Canvas 2D paths and inline SVG.
If a creature sprite is missing, `fauna.ts` falls back to the Canvas painters.

| Asset | Where it lives | How it is made |
|---|---|---|
| Ten-creature cast | `apps/web/public/art/species/ember.png` and the other cast names | Original Canvas painters exported to PNG; `fauna.ts` remains the fallback if a file is missing |
| Cast elemental forms | `apps/web/public/art/species/ember-AQ.png` and the other `{cast}-{affinity}.png` files | Unique elemental evolutions of the original ten; the ten base files stay unchanged |
| Base 100 catalog sprites | `apps/web/public/art/species/001.png`–`100.png` | Original generated illustrations, one physical body per catalog species |
| Catalog elemental forms | `apps/web/public/art/species/001-TH.png` and the other `{id}-{affinity}.png` files | Unique elemental evolutions of each catalog base. A recolor, hue shift, darker copy, hollow eyes with a few shadow wisps, a plasma orb stamp, speaker discs stamped on an unchanged body, wet fur, a few droplets, a glow, a few drips, a few sparks, or tiny fin nubs is not a form, and the affinity must not replace the species with a generic fish or fire elemental |
| Explorer, rucksack, cap, swim pose | `apps/web/src/game/expedition/explorer.ts` | Canvas paths; self uses teal/orange, peers use violet/coral |
| Trees, firs, bushes, ferns, flowers, stones, crystals, mushrooms, lilies | `apps/web/src/game/expedition/woodland.ts` | Seeded Canvas brushwork |
| Terrain, trails, grass, water marks | `apps/web/src/game/expedition/terrain.ts` | Procedural colour field plus Canvas marks; biome ids and station trails come from worldgen |
| Shadows, sunflecks, ripples, field station | `apps/web/src/game/expedition/landscape.ts` | Canvas; stations use shared worldgen placement |
| Valley backdrop, portraits, landscape host | `apps/web/src/game/expedition/scenery.tsx` | Inline SVG valley; Canvas portraits call `drawCreature` |
| Brand mark | `apps/web/src/game/expedition/Expedition.tsx` | Inline SVG leaves |
| Field-lab chart | `apps/web/src/game/expedition/FieldLab.tsx` | Inline SVG polyline of host pulse values |
| Journal map | `apps/web/src/game/expedition/JournalMap.tsx` | Drawn from worldgen tiles and station trails, not a bitmap atlas |
| UI chrome, colour, layout | `apps/web/src/game/expedition/expedition.css` | CSS only |
| Footfalls, water, battle turn cues | `apps/web/src/game/expedition/audio.ts` | Original Web Audio oscillators and noise; no samples |
| Family and status marks | `apps/web/src/game/expedition/families.tsx` | Original inline SVG symbols plus the family name; not franchise type icons |
| Ecology notebook | `apps/web/src/game/expedition/EcologyNotebook.tsx` | Original observation prompts; science claims cite public USGS, NOAA, NPS, NASA, NSIDC and university pages listed in `docs/ECOLOGY-NOTEBOOK.md` |

Creature names used by Expedition come from `packages/data/json/species_catalog.json`
plus the dominant scientific affinity, for example `Felidis Thermal`. The 12
affinities are Thermal, Cryo, Aqueous, Galvanic, Mineral, Flora, Aero,
Luminous, Void, Sonic, Corrosive and Plasmic.

Habitat display names follow the worldgen biome ids (Neutral Arena, Ancient
Rainforest, Deep Ocean Trench, Prismatic Salt Flat, Magma Chamber, Volcanic
Rift, Crystalline Cavern, Thunderhead Storm, Tundra Shelf, Near-Vacuum
Expanse). A later trademark or similarity review still needs to check
species and habitat names against existing games, books and marks. This
file does not perform that check.

Old Expedition saves map Ember→TH, Tide→AQ, Frost→CY, Volt→GA, Stone→MI,
Bloom→FL, Zephyr→AE, Lux→LU, Umbra→VO, Ferro→MI.

Queue ticket X03 describes this as an original illustrated ten-creature
cast, animated explorer and environment. Git history shows those art files
entering in the Expedition commits of 2026-12-28. The live overworld and
portraits load unique base sprites and unique elemental forms for the
original ten-creature cast and for catalog species 001–100. A recolor, a
hue shift, a darker copy, hollow eyes with a few shadow wisps, a plasma orb stamp, speaker discs stamped on an unchanged body, wet fur, a few droplets, a glow, a few drips, a
few sparks, or tiny fin nubs is not an elemental form. See `docs/ELEMENTAL-FORMS.md`. Stage variants are
not drawn yet. No third-party art pack is imported by the Expedition
modules.

### Fonts used by Expedition

Expedition CSS asks for `"Trebuchet MS"`, `system-ui`, `Georgia`, `Cambria`
and `sans-serif`. Canvas nameplates use `system-ui`. No font files are
bundled, and Expedition does not call Google Fonts or `next/font`. The
browser supplies whatever face is installed. Redistribution of those system
fonts is not part of this repository.

## Original Expedition code

Playable Expedition code is original TypeScript in this repository:

- Web: `apps/web/src/app/page.tsx` (default route),
  `apps/web/src/game/expedition/*`
- Host: `apps/gameserver/src/index.ts` (`/expedition` upgrade),
  `expedition.ts`, `save.ts`, `ecology.ts`, `arcadeBattle.ts`,
  `arcadePhysics.ts`, and any other host modules those files import
- Shared: `packages/protocol/src/expedition.ts`,
  `packages/worldgen/src/*`, `packages/combat` material and pulse helpers
  used by arcade physics and the field lab

World generation comments in `packages/worldgen/src/index.ts` mention
Minecraft-style climate fields as a technical analogy. That is a design
note, not a bundled Minecraft asset. Whether the analogy is acceptable in
public docs is a remaining marketing/IP review item.

## Expedition runtime imports

Versions below are the copies currently installed in this workspace
(`pnpm-lock.yaml` plus each package's own `license` field). `package.json`
ranges can be wider than the installed copy.

### Used by the Expedition browser client

| Package | Installed | License field | Role |
|---|---|---|---|
| `next` | 14.2.35 | MIT | App Router host for `/` |
| `react` | 18.3.1 | MIT | UI |
| `react-dom` | 18.3.1 | MIT | UI |
| `simplex-noise` | 4.0.3 | MIT | Worldgen noise, via `@wildloom/worldgen` |
| `tailwindcss` | 3.4.19 | MIT | Classic/global CSS pipeline; Expedition itself uses `expedition.css` |
| `autoprefixer` | 10.5.0 | MIT | CSS tooling |
| `postcss` | 8.4.31 | MIT | CSS tooling |

The default `/` page returns `<Expedition />` and does not call `auth()`.
`apps/web/src/app/layout.tsx` still wraps every route in
`Providers` → `next-auth/react` `SessionProvider`. Guest Expedition play
therefore still loads the Auth.js client bundle even though Expedition
itself has no sign-in.

### Used by the Expedition host process

The gameserver process mounts `/expedition` on the same HTTP server as
Colyseus and `/io`. Expedition JSON sockets reuse Colyseus
`WebSocketTransport` (`ws`) without joining a Colyseus room.

| Package | Installed | License field | Role |
|---|---|---|---|
| `express` | 4.22.1 | MIT | `/health` and HTTP app |
| `@colyseus/core` | 0.16.24 | MIT | Process server object |
| `@colyseus/ws-transport` | 0.16.5 | MIT | WebSocket upgrade, including `/expedition` |
| `colyseus` | 0.16.5 | MIT | Direct gameserver dependency |
| `@colyseus/schema` | 3.0.76 | MIT | Classic rooms; installed with Colyseus |
| `@colyseus/monitor` | 0.16.7 | MIT | Direct gameserver dependency |
| `@colyseus/tools` | 0.16.20 | MIT | Direct gameserver dependency |
| `ws` | 8.20.0 | MIT | RFC 6455 sockets under the Colyseus transport |
| `simplex-noise` | 4.0.3 | MIT | Shared worldgen |

`@wildloom/data` still lists `yaml` (installed 2.8.4, ISC). The data
package README says runtime artifacts are JSON. Expedition modules do not
import `yaml` directly.

Node.js built-ins (`node:crypto`, `node:fs`, `node:http`, `node:path`) are
platform APIs, not vendored packages.

### Development tools that touch Expedition builds

| Package | Installed | License field |
|---|---|---|
| `typescript` | 5.9.3 | Apache-2.0 |
| `tsx` | 4.21.0 | MIT |
| `vitest` | 2.1.9 | MIT |
| `@types/node` | 22.19.18 | MIT |
| `@types/react` | 18.3.28 | MIT |
| `@types/react-dom` | 18.3.7 | MIT |
| `@types/express` | 4.17.25 | MIT |
| `eslint` | 8.57.1 | MIT |
| `eslint-config-next` | 14.2.35 | MIT |

Apache-2.0 packages require preserving license and NOTICE text when those
packages are redistributed. This repository does not currently collect
those NOTICE files into a project-level third-party notice.

## Other repository imports (not Expedition art)

These packages and assets are in the monorepo. They are not Expedition
illustrations. They still matter if a public host serves classic routes,
`/?classic=1`, `/app`, or `/godot`.

| Package | Installed | License field | Where used |
|---|---|---|---|
| `phaser` | 3.90.0 | MIT | Classic world and battle scenes |
| `colyseus.js` | 0.16.22 | MIT | Classic browser rooms |
| `next-auth` | 5.0.0-beta.25 | ISC | Classic Google / dev sign-in; also loaded by root layout |
| `@auth/prisma-adapter` | 2.11.2 | ISC | Classic account adapter |
| `@prisma/client` | 5.22.0 | Apache-2.0 | Classic database client |
| `prisma` | 5.22.0 | Apache-2.0 | Schema generate / migrate |

Classic and Godot art still in tree:

- `apps/web/public/art/*.svg` — small original-looking SVG tiles and a
  player figure. No sidecar license file.
- `apps/web/src/game/world/sprites.ts` and `creatures.ts` — Phaser canvas
  pixel art generated in code. Source comments describe a
  "Fields-of-Mistria / Gen-1 Pokémon look", "Stardew-like" props, and
  "Procedural Gen-1-style pixel creature sprites".
- `tools/make-sprites.mjs` — zero-dependency PNG generator whose header
  cites "Zelda:ALttP / Stardew / Gen-1 Pokémon" as style references. Output
  goes to `apps/godot-client/assets/` and preview sheets in `tools/`.
- `apps/godot-client/assets/*.png` and `apps/web/public/godot/*` — Godot
  4.8 project assets plus a web export (`index.wasm`, `index.pck`,
  `index.js`). Godot audio worklets include the Godot Engine MIT notice
  and copyright lines for Godot Engine contributors and Juan Linietsky,
  Ariel Manzur. The export folder does **not** include Godot `LICENSE.md`
  or `AUTHORS.md`.
- `apps/web/public/godot/index.icon.png`, splash and apple-touch icons —
  no provenance sidecar.

Classic Tailwind config names `"Press Start 2P"` and `"Inter"`. Those font
files are not in the repository and are not loaded from a recorded font
CDN in source. If a browser lacks them, CSS fallbacks apply. If a later
change starts shipping or fetching those fonts, their SIL Open Font
License (or other) terms must be recorded first.

Older design notes (`docs/WILDLOOM-MASTER-V2.md`, `docs/NEXT_STEPS.md`)
still mention a Pokémon Gen 1 aesthetic. `docs/GAME-DESIGN-PLAN.md` says
Expedition supersedes that visual direction. Those historical comparisons
are remaining marketing and IP review items if the docs stay public.

## Content rules versus current evidence

What this inventory can say from the tree:

- Expedition playable art is Canvas/SVG source in-repo, with no imported
  Expedition bitmap pack.
- README and the classic landing footer claim original work and no
  franchise affiliation.
- Classic Phaser comments and the sprite tool still name other commercial
  games as look references.
- Classic `apps/web/public/art/player.svg` is a small trainer figure with a
  red cap. Expedition's explorer uses an original teal coat, orange cap and
  leaf pin. Similarity of either figure to a famous trainer design is a
  review question, not a finding of this inventory.

What this inventory cannot say:

- That any name, creature silhouette or UI motif is free of trademark or
  copyright conflict.
- That generated classic PNGs are free of accidental similarity.
- That AI-assisted authoring is fully documented for every file.

## License gaps found

1. Every workspace `package.json` except the root omits `license`. Only
   the root says `SEE LICENSE FILE`.
2. There is no repository `NOTICE` or collected third-party license bundle.
3. Direct dependency licenses above were read from installed packages.
   Transitive npm licenses were **not** fully listed.
4. Next.js ships `license.md` for Next itself (MIT, Vercel). Next also
   vendors compiled third-party code under `next/dist/compiled`. Those
   nested licenses are not inventoried here.
5. The Godot web export carries MIT permission text in the audio worklets
   but does not ship Godot `LICENSE.md` / `AUTHORS.md` beside the wasm
   build.
6. Classic SVG/PNG/Godot assets have no per-file provenance or license
   sidecar.
7. Tailwind names Inter and Press Start 2P without bundling the files or
   recording font licenses.
8. Apache-2.0 packages (`prisma`, `@prisma/client`, `typescript`) need
   their license/NOTICE texts preserved on redistribution; that collection
   is not in the repo.
9. No contributor agreement is recorded for "Wildloom contributors".

## Remaining IP review items (before public launch)

These items are open. Completing G07 documentation does not close them.

- Trademark and common-law search for **Wildloom**, habitat names, and the
  ten species names.
- Similarity review of Expedition creatures, explorer, brand mark and UI
  against existing monster-collecting games and other illustrated works.
- Similarity and trade-dress review of classic Phaser/Godot pixel art,
  including the red-cap player SVG and comments that cite other games.
- Decide whether public docs may keep historical "Pokémon", "Zelda",
  "Stardew" or "Minecraft-style" comparisons, and whether those lines
  count as franchise marketing.
- Confirm no ripped assets entered through Godot imports, screenshots,
  preview PNGs or the web export.
- Record authorship for AI-assisted files if counsel requires it.
- Add missing package `license` fields and a third-party NOTICE if the
  project will be redistributed.
- Copy required Godot, Next compiled, and Apache NOTICE texts into any
  public distribution.
- Review the MIT LICENSE copyright line against actual contributors.

## Remaining privacy review items (before public launch)

Expedition is a trusted-host guest prototype. `docs/EXPEDITION.md` already
warns that guest keys and the save folder must not be published.
`docs/PRIVACY.md` and the web route `/privacy` are the player-facing
notice. **That notice is not a completed legal privacy review.**

Current Expedition data handling, from code:

- The browser stores a 64-hex guest key in `localStorage` under
  `wildloom.guest.<endpoint>`, plus the last host in `wildloom.host`.
  Preference keys also cover audio, reduced motion, and recent replay ids.
- The host hashes that key with SHA-256 and stores one JSON save per
  digest under `EXPEDITION_SAVES` (default `data/expedition`). Saves hold
  trainer **name**, level, XP, team identities, visited habitats and seen
  species. Version 1. Names are not save keys.
- Nearby players receive public connection ids, trainer names, positions
  and levels in `frame` messages. Invite links contain only the public
  game origin.
- There is no account, email, password recovery or cross-device transfer
  on the Expedition path. Clearing site data can orphan a guest.
- The default page still mounts Auth.js `SessionProvider`. Classic routes
  can use Google OAuth, Prisma/Postgres sessions and a credentials dev
  bypass when configured.
- Finished replays store trainer names and never store guest keys.
  `GET /replays/:id` serves a redacted log by id.

Implemented on this tree, with evidence:

- Published notice and retention statement: `docs/PRIVACY.md`,
  `apps/web/src/app/privacy/page.tsx`. No automatic expiry. Saves stay
  until guest deletion or operator removal. Indexed replays can be
  deleted by a participant; unindexed legacy replays stay until the
  operator removes them. Backup copies can survive live deletion.
- Operator contact placeholders: `docs/HOSTING.md` requires a public
  host to fill operator name, location, and contact. `/privacy` shows
  those values only when `NEXT_PUBLIC_OPERATOR_*` is set. This
  repository still names no operator.
- Cookie/storage disclosure: Expedition guest play uses `localStorage`
  and does not set its own cookies. Auth.js `SessionProvider` is still
  mounted site-wide. See `PRIVACY.md` § Cookies and other site storage.
- Deletion path: Server menu `GuestPrivacy.tsx` posts the guest key to
  `POST /expedition/delete`. Host `guestDelete.ts` hashes the key, calls
  `forgetGuest` so a live session cannot rewrite the file, deletes
  `<digest>.json`, unbinds `bindings.json`, and deletes the account save
  when no other guest remains bound. The browser then drops the local
  key. `test-privacy-delete.mts` covers confirm, redaction, live drop,
  and linked unbind.
- Children's privacy: `PRIVACY.md` states the current limitation. There
  is no age gate, parental-consent flow, or completed children's-privacy
  review.
- Classic Auth.js / Prisma deletion: signed-in `/app` can delete the
  Prisma user. Guest play does not need that path. Linked Expedition
  account collections can be deleted with a signed handoff. Guest keys
  stay.

Open privacy questions for launch review:

- Lawful basis for localStorage guest keys and host save files.
- Whether trainer names are personal data on a public or LAN host.
- A filled operator contact for this host. Placeholders exist in
  `HOSTING.md`; this repository still names no public operator.
- Logging of IPs or keys by the host, reverse proxy or tunnel.
- Whether classic Google OAuth / Prisma data can be reached on the same
  public origin as Expedition.
- Age gating and parental consent if the game is offered to children.
- Backup copies after a live save, replay, or classic account is
  deleted. Live deletion does not erase backups, and a restore can
  revive deleted files.
- Classic leftovers after account deletion: Google's OAuth grant,
  opponent match-history rows, and unreachable Expedition account saves.

## What to do before public launch

1. Keep Expedition art procedural and original; do not import ripped packs.
2. Keep marketing free of other franchises' names, characters and logos.
3. Fill the license gaps above or document why a gap is acceptable.
4. Commission IP review of names, art and remaining classic assets.
5. Commission privacy review of guest keys, saves, names and any classic
   account services on the same host.
6. Do not treat this file as that review.
