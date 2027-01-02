# WP4 — 3-pillar × 4-slot loadout model (implementation plan)

Master spec: `docs/V3-IMPLEMENTATION-PLAN.md` §WP4 (line 137). Queue item 4
(est 3–4h). **Goal:** the 12-move Strike/Guard/Status loadout exists in
saves, protocol and host validation before any UI depends on it.

**Acceptance (master plan):** host tests: equip 4/4/4, reject
duplicates/over-cap, migration from an E11 save, replay re-sim with slot ids;
typecheck all.

**Risk:** medium — save migration + replay contract need care; behind the
existing `EXPEDITION_CUSTOM_MOVES_LIVE` umbrella until WP6 (report, don't
flip — standing rule).

---

## Recon (2027-01-02, factory run)

- `apps/gameserver/src/save.ts`: `SAVE_VERSION = 1`; `SaveData.loadouts:
  ExpeditionLoadoutBook`; migration: unversioned → v1; `version > SAVE_VERSION`
  throws (line ~156). WP4 bumps to **2** with a v1→v2 migration adding
  `loadoutV3`.
- `packages/protocol/src/expeditionLoadout.ts`: `ExpeditionLoadoutBook =
  Record<string, ExpeditionStoredLoadout>` (line 92); `ExpeditionLiveMove`
  (line 95: move_id, title, liveAction, channel, strikeScale, pierce,
  powerRatio, …) — the combat attachment shape the custom-move path already
  uses. **Step 1 recon:** ExpeditionStoredLoadout fields, book key semantics.
- `packages/protocol/src/expedition.ts:39`: `RULESET_ID = "expedition-2"` →
  WP4 bumps to **expedition-3** (replay contract records slot ids; E01 rule).
- `EXPEDITION_CUSTOM_MOVES_LIVE`: env-backed config, surfaced via
  `customMovesLive` in cooldown.ts:580 + expedition.ts:517. WP4 gating:
  loadoutV3 equip/intent handling works regardless (host validation), battle
  mapping active only when the umbrella is on.
- Identity/passives precedent: `{ t: "passives" }` intent pattern in
  expedition.ts (WP0-B) — the loadoutV3 intent follows the same shape.
- Battle custom-move path: test-loadout "host resolves equipped custom moves
  and records a matching replay" — **Step 1 recon:** where equipped moves
  resolve in v2Battle/arcadeBattle + replay recording.

## Design (draft — refine in Step 1)

- `packages/types`: `export interface PillarLoadout { strike: string[];
  guard: string[]; status: string[] }` (≤4 ids each; validation helper
  `validatePillarLoadout` in types or protocol).
- Save: **PER-COMPANION** `Identity.loadoutV3?: PillarLoadout` (the E11
  book is keyed by `companionLoadoutKey(unit)` — confirmed via
  `loadoutForCompanion`); `SAVE_VERSION = 2`; migration v1→v2 derives each
  companion's pillars from its own book entry (kind mapping
  physical/pulse→strike, guard→guard, status→status; cap 4, dedupe,
  leftovers dropped); `stampIdentity` carries legal values and drops
  illegal ones defensively (old saves never hard-fail); unversioned → v2
  with the same derivation. **(First cut put loadoutV3 on Save — reworked
  per-companion in the same milestone before Step 3; tests cover both
  single- and multi-companion derivation.)**
- Protocol: intent `{ t: "loadout_v3", pillar: "strike"|"guard"|"status",
  slot: 0..3, move_id: string | null }` — equip (move_id) / unequip (null);
  host validation: move owned by identity, pillar cap ≤4, no duplicates
  across pillars, budget caps via WP1 registry where applicable.
- Battle mapping: `strike`/`guard`/`status` actions resolve through the
  active pillar-slot move (extend the existing custom-move path from 1 to 4
  options; slot index = the action's slot arg or the equipped-first default);
  replay records `{ pillar, slot }` ids; RULESET_ID bump.

## Steps

- [ ] **Step 1 — Recon close-out**: ExpeditionStoredLoadout shape + book key
      semantics; v2Battle/arcadeBattle custom-move resolution path; replay
      recording + re-sim contract. Update this doc.
- [x] **Step 2 — types + save schema** DONE 2027-01-02 `27e64d5`:
      PillarLoadout + validatePillarLoadout (types), SAVE_VERSION 2,
      loadoutV3 field, v1→v2 + unversioned migration (kind mapping
      physical/pulse→strike, guard→guard, status→status; cap 4, cross-pillar
      dedupe), validate() detached-copy + illegal-shape rejection, 8 tests;
      gameserver 472/474 (exactly the 2 D4 prisma fails), typecheck clean.
      **Deviation D-logged:** the spec's "leftovers dropped with a journal
      note" — the save has no journal store, so drops are silent but
      deterministic (cap-ordered, deduped); a journal note belongs to the
      WP5 composer UI (field-guide surface), not the migration.
- [x] **Step 3 — protocol intent + host validation** — DESIGN LOCKED
      DONE 2027-01-02: intent `986513f`; validator + handler + 7 tests
      `5704e6e` (gameserver 482 tests / 480 pass / exactly the 2 D4 prisma
      fails; typecheck 0). Note: unequip past current length →
      LoadoutV3Error("nothing to unequip") rather than silent no-op.
      2027-01-02 (intent type landed in protocol `expedition.ts`:
      `{ t: "loadout_v3"; index; pillar: "strike"|"guard"|"status"; slot;
      move_id: string|null }`):
      - Pure validator `applyLoadoutV3Edit(loadout, pillar, slot, move_id,
        ownedIds)` (gameserver, throws `LoadoutV3Error` with clear messages):
        slot ∈ 0..3 integer; equip at slot i → replace if i < len, push if
        i === len, else "slot beyond loadout"; unequip (null) → splice(i,1);
        equip cap ≤ PILLAR_SLOT_CAP; duplicate id across pillars rejected.
      - **Ownership**: ownedIds = identity.composed move_ids ∪ the
        companion's E11 book entry move_ids (via companionLoadoutKey).
        (WP5 composer formalizes owned-move supply; D-log if it changes.)
      - **Budget caps (WP1 registry)**: D-log deviation — priced only when
        the equipped move carries a WP3 `composer.point_buy` snapshot:
        priceAbilityBuild(carrier).total ≤ registry ability_cap; carrier-less
        (legacy) moves skip the price check.
      - Handler `case "loadout_v3"` in expedition.ts following the
        `case "passives"` pattern: validate → cloneSave → team[index].
        loadoutV3 = edited → persist → notice(err.message) on throw.
        Battle USE stays gated by EXPEDITION_CUSTOM_MOVES_LIVE (Step 4).
      - Tests: equip 4/4/4; reject duplicate (same + cross-pillar), over-cap
        (5th), unowned id, bad slot/pillar; unequip shrinks; v3 save keeps
        it (round-trip).
- [ ] **Step 4 — battle mapping + replay**: pillar-slot resolution through
      the custom-move path (umbrella-gated), replay slot ids, RULESET_ID
      expedition-3, re-sim test with slot ids.
- [ ] **Step 5 — gates + close**: full gate (typecheck all; gameserver =
      exactly the 2 D4 prisma fails; combat/protocol/data green), commit per
      step, TIMING rows, Discord ping, HANDOFF checkpoint, tick this doc.