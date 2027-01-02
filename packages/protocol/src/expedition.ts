/** JSON contract for the public browser game at /expedition. Positions are in
 * world pixels, never CSS pixels. Only the host picks positions and rolls. */
import { AFFINITY_IDS, type Kind } from "./expeditionAffinity";
export type { Kind };
export const habitats: Record<string, { name: string; kinds: Kind[]; note: string }> = {
  neutral_arena: { name: "Neutral Arena", kinds: [...AFFINITY_IDS], note: "Open grassland gets plenty of light. Grasses grow back from near their base after grazing." },
  ancient_rainforest: { name: "Ancient Rainforest", kinds: ["FL", "AQ", "LU", "AE", "GA"], note: "Leaves return water vapor to the air through tiny pores. This is called transpiration." },
  deep_ocean_trench: { name: "Deep Ocean Trench", kinds: ["AQ", "SO", "GA", "CY"], note: "Water is much denser than air. Drag rises with speed, so swimming fast costs extra energy." },
  prismatic_salt_flat: { name: "Prismatic Salt Flat", kinds: ["LU", "CR", "MI", "GA"], note: "When mineral-rich water evaporates, dissolved salts can crystallize on the surface." },
  magma_chamber: { name: "Magma Chamber", kinds: ["TH", "PL", "MI", "CR"], note: "Molten rock is magma below ground and lava once it reaches the surface." },
  volcanic_rift: { name: "Volcanic Rift", kinds: ["TH", "PL", "MI", "CR"], note: "Cooling lava can contract and fracture into columns. The cracks release stress." },
  crystalline_cavern: { name: "Crystalline Cavern", kinds: ["MI", "SO", "LU", "GA"], note: "A crystal's repeating atomic structure shapes its preferred faces." },
  thunderhead_storm: { name: "Thunderhead Storm", kinds: ["GA", "AE", "SO", "PL", "LU"], note: "Ice particles collide inside storm clouds, helping separate electric charge." },
  tundra_shelf: { name: "Tundra Shelf", kinds: ["CY", "MI", "AQ", "AE", "SO"], note: "Fresh snow reflects much of the sunlight that reaches it, limiting surface heating." },
  near_vacuum_expanse: { name: "Near-Vacuum Expanse", kinds: ["VO", "LU", "MI", "CY", "PL"], note: "Air pressure falls with altitude because less air sits above you." },
};
export const WATER = "deep_ocean_trench";
export const REACH = 39;
export const PARTY_SIZE = 3;
/** Friendly-duel preview shows this many roster candidates when the collection has them. */
export const TEAM_PREVIEW_SIZE = 6;
/** Ready-stage window after a duel is accepted. Decline or timeout cancels before turn 1. */
export const PREVIEW_MS = 20_000;
/** Status families each affinity resists. Host copies this onto team-preview candidates. */
export const STATUS_RESISTED_BY: Record<string, readonly Kind[]> = {
  poison: ["MI", "CY"],
  daze: ["LU", "GA"],
  sap: ["TH", "PL"],
  seal: ["FL", "AE"],
  mend: ["VO", "AQ"],
};
export function resistancesOf(element: Kind): string[] {
  return Object.entries(STATUS_RESISTED_BY)
    .filter(([, kinds]) => kinds.includes(element))
    .map(([status]) => status);
}
export const COLLECTION_SIZE = 30;
/** Immutable combat-rules identifier. Bump only when live battle math changes. */
export const RULESET_ID = "expedition-3";
/** Current identity-generation algorithm. Old companions keep the version they were recorded with. */
export const GENERATION_VERSION = 2;
/** Saves and identities written before generation was recorded used this algorithm. */
export const LEGACY_GENERATION_VERSION = 1;
/** Client idle keepalive interval. Host drops a guest after PRESENCE_TIMEOUT_MS without a message. */
export const HEARTBEAT_MS = 5_000;
export const PRESENCE_TIMEOUT_MS = 15_000;
/** After disconnect or presence timeout, the host keeps guest state this long for the same key. */
export const RESUME_GRACE_MS = 20_000;
/** Nearby explorer snapshot radius in world pixels. Host positions decide membership.
 * 320 covers a 1440×900 view (half-diagonal ≈ 251) and stays above the 96 px duel range.
 * Survey cells are 80 px; crossing a cell edge does not by itself drop a peer. */
export const INTEREST_RADIUS = 320;
/** Friendly-duel decision window. Live value sits in the 15–20s band. */
export const DUEL_WINDOW_MS = 20_000;
/** Per-player reserve. Debited only after that seat's decision window expires. */
export const DUEL_BANK_MS = 30_000;
/** Wild encounters keep a single two-minute clock and no bank. */
export const WILD_TURN_MS = 120_000;
/** Nearby duel request lifetime. */
export const NEARBY_INVITE_MS = 15_000;
/** Private invite-code lifetime. Codes are single-use. */
export const INVITE_CODE_MS = 300_000;
export const INVITE_CODE_LEN = 8;
/** After a friendly duel, both seats must choose rematch within this window. */
export const REMATCH_MS = 20_000;
/** Spectators see resolved public snapshots this far behind live play. */
export const SPECTATE_DELAY_MS = 8_000;
export type Point = { x: number; y: number };
export type Explorer = Point & { id: string; name: string; level: number; busy: boolean };
/** Cosmetic looks only. Never a rarity, talent or power signal. */
export const APPEARANCE_VARIANTS = 4;
export function appearanceVariant(seed: number): number {
  return (Math.imul(seed >>> 0, 0x9e3779b1) >>> 0) % APPEARANCE_VARIANTS;
}
export type Sighting = Point & {
  id: string; element: Kind; name: string; level: number; variant: number;
  speciesId?: string; stage?: 1 | 2 | 3; secondary?: Kind;
};
export type Move = "strike" | "guard" | "setup" | "switch";
export type Companion = {
  name: string; element: Kind; level: number; hp: number; maxHp: number;
  atk: number; def: number; spAtk: number; spDef: number;
  talents: { hp?: number; atk: number; def: number; spAtk: number; spDef: number };
  guardType: string; statusFamily: string; channel: string;
  statuses: { kind: string; turnsLeft: number; stacks: number }[];
  active: boolean; boosts: number; guardStreak: number;
  variant: number;
  speciesId?: string;
  stage?: 1 | 2 | 3;
  secondary?: Kind;
  moves?: { title: string; category: string; affinity?: Kind; kineticShare: number }[];
  /** Present on host inspect previews. Combat snapshots may omit these IDs. */
  ruleset?: string;
  generation?: number;
  /** Player-chosen passive ability ids (WP0-B). Absent = spawn-roll default. */
  passives?: string[];
};
/** Compact 16×16-tile discovery page. `bits` is 64 lowercase hex chars. */
export type DiscoveryPage = { x: number; y: number; bits: string };
/** WP0-G: room-creation settings. Host-picked at room creation and persisted
 *  with the room, so joiners see them before entering. `levelCap` clamps the
 *  creature levels used in this room's battles/spawns (D7); `slotCap` caps
 *  creature passive slots per companion (flat 5 default; room may lower it). */
export type RoomSettings = { levelCap: number; slotCap: number };
/** Private station-garden snapshot. Cosmetic dye only; no combat stats. */
export type HomesteadView = {
  plant: string; moisture: number; growth: number;
  ripe: boolean; dry: boolean; wet: boolean; dye: number;
};
export type Journal = {
  name: string; level: number; xp: number; needed: number; roster: Companion[];
  seen: Kind[]; visited: string[];
  /** Species catalog ids already recruited or met. */
  seenSpecies?: string[];
  /** Tile keys `x,y` explored on this world seed. Host-authored and bounded. */
  explored?: string[];
  /** Parallel to `roster`. Missing entries mean the beginner preset. */
  loadouts?: import("./expeditionLoadout").ExpeditionLoadoutView[];
  /** WP5: parallel to `roster`. Null/missing = no pillar loadout set yet. */
  loadoutV3s?: (import("@wildloom/types").PillarLoadout | null)[];
  /** WP5: parallel to `roster`. Owned moves = composed ∪ E11 book entry;
   * `carrier` marks a WP3 point-buy snapshot (UI can show a live cost). */
  ownedMoves?: { move_id: string; title: string; kind: string; carrier?: boolean }[][];
  customMovesLive?: boolean;
  /** Host-authored training preview. Live combat still uses current growth. */
  training?: import("./expeditionTraining").ExpeditionTrainingView;
  /** Owner's station garden. Other guests never receive this field. */
  homestead?: HomesteadView;
  /** Earned marks. Never purchased and never converted into combat power. */
  marks?: number;
  /** WP0-F: trainer-owned passive ids. Display + settlement contract only. */
  trainerPassives?: string[];
  cosmetics?: string[];
  sidegrades?: string[];
  /** Parallel to `roster`. Null means the first unlocked catalog entry. */
  traitChoices?: (string | null)[];
  /** Noncombat forage satchel. Never required for duel eligibility. */
  satchel?: {
    capacity: number;
    used: number;
    items: { kind: string; name: string; count: number }[];
    notes: { kind: string; name: string; note: string }[];
  };
  /** One station request. Cosmetic field patch only; never combat stats. */
  job?: StationJobView;
};
/** Host-authored C12 station request. Steps stay ordered; the patch is cosmetic. */
export type StationJobView = {
  id: string; title: string;
  observed: boolean; swam: boolean; complete: boolean;
  patch?: string;
  steps: { id: string; label: string; done: boolean }[];
  hint: string;
};
export type GatherSighting = Point & { id: string; kind: string; name: string };
export type StrikePreview = {
  response: Move; myHp: number; myMaxHp: number; theirHp: number; theirMaxHp: number;
  damage: number; counter: number; incoming: number; guarded: boolean; guardStreak: number;
};
export type Duel = {
  id: string; turn: number; rival: string; wild: boolean; waiting: boolean;
  mine: Companion[]; theirs: Companion[]; lines: string[]; seconds: number;
  last: Move[]; result?: string; previewMove?: Move; previewMoveId?: string; preview?: StrikePreview[];
  /** True while the match clock is frozen for a resume-grace seat. */
  paused?: boolean;
  /** Shared decision-window seconds left. Friendly duels only. */
  windowSeconds?: number;
  /** This seat's remaining bank seconds. Friendly duels only. */
  bankSeconds?: number;
  /** Rival total remaining seconds (window leftover + their bank). */
  rivalSeconds?: number;
  /** Rival remaining bank seconds. Friendly duels only. */
  rivalBankSeconds?: number;
  /** True while this seat must pick a living bench ally after a KO. */
  replacing?: boolean;
  /** Active creature loadout for the battle menu. Custom picks send `move_id`. */
  loadout?: import("./expeditionLoadout").ExpeditionLoadoutView;
  customMovesLive?: boolean;
  /** True on delayed read-only spectator snapshots. */
  spectating?: boolean;
  /** Public trainer names for a spectator view. */
  names?: [string, string];
  rematchYou?: boolean;
  rematchThem?: boolean;
  /** True for isolated Open Arena practice. No XP or recruitment. */
  arena?: boolean;
  /** True when this friendly duel uses live commit-reveal. */
  commitReveal?: boolean;
  /** This seat in the commitment hash. Friendly commit-reveal only. */
  seat?: "p1" | "p2";
  /** Commit or reveal phase. Openings stay off this snapshot. */
  fairnessPhase?: "commit" | "reveal" | "complete" | "rejected";
  /** This seat has published a commitment. */
  committed?: boolean;
  rivalCommitted?: boolean;
  /** Public commitment hashes. Never a move or nonce. */
  commitment?: string;
  rivalCommitment?: string;
};
/** Optional sidegrade shown on a team-preview card when the host recorded one. */
export type PreviewTrait = { id: string; name: string; benefit: string; drawback: string };
export type PreviewCandidate = Companion & {
  resistance: string[];
  loadout: import("./expeditionLoadout").ExpeditionLoadoutView;
  trait?: PreviewTrait;
};
export type TeamPreview = {
  id: string; rival: string; mine: PreviewCandidate[]; theirs: PreviewCandidate[];
  seconds: number; waiting: boolean; ruleset: string; result?: string;
  /** Ordered bring count. Short rosters use min(3, both preview pools). */
  bring: number;
  /** This seat locked its private ordered slots. */
  locked?: boolean;
  rivalLocked?: boolean;
  /** Own locked order. Never copied onto the rival payload. */
  mineSlots?: number[];
  /** Both ordered teams, only after both seats lock. */
  revealed?: { mine: number[]; theirs: number[] };
};
/** Optional wild-pack preview used by B09. Meet still starts a solo hunt. */
export type PackPreview = {
  id: string; leadId: string; partySize: number; packSize: number; members: Companion[];
};
export type Experiment = {
  attacker: Kind; defender: Kind; multiplier: number; reason: string;
  physical: number; elemental: number;
};
/** Open integrity review item listed to moderators. Never a ban. */
export type IntegrityReviewItem = {
  id: string; source: "integrity"; kind: string; status: "open"; disposition: "review";
  playerIds: [string, string]; matchIds: string[]; reason: string; at: number;
};
/** Recent guest report listed to moderators. Digests only; never a guest key. */
export type ModerationReportItem = {
  id: string; at: number; from: string; target: string; reason: string;
};
export type ExpeditionEvent =
  | { t: "ready"; id: string; seed: string; host: string; journal: Journal; options: Companion[]; timeIndex?: number; commitReveal?: boolean; moderation?: boolean; moderator?: boolean; ranked?: boolean; rankedRequested?: boolean; room?: RoomSettings }
  /** WP0-G: host changed room settings; every linked guest receives the new caps. */
  | { t: "roomSettings"; room: RoomSettings }
  | { t: "journal"; journal: Journal }
  | { t: "frame"; players: Explorer[]; guests: number; biome: string; swimming: boolean; shore: boolean; wilds?: Sighting[]; nodes?: GatherSighting[]; timeIndex?: number }
  | { t: "duel"; duel: Duel }
  | { t: "study"; example: Experiment }
  | { t: "invite"; from: string; name: string }
  | { t: "lineup"; lineup: TeamPreview }
  | { t: "pack"; preview: PackPreview }
  | { t: "packClear" }
  | { t: "notice"; line: string }
  | { t: "retry"; line: string }
  | { t: "link"; code: string; until: number }
  | { t: "watch"; duel: Duel }
  | { t: "arena"; arena: import("./expeditionArena").ArenaView | null }
  | { t: "queue"; preview: import("./expeditionQueue").RankedQueuePreview | import("./expeditionQueue").RankedMatchPreview }
  | { t: "moderation"; moderator: true; muted: string[]; banned: string[]; reviews?: IntegrityReviewItem[]; reports?: ModerationReportItem[] }
  | { t: "flags"; items: IntegrityReviewItem[] }
  | { t: "reports"; items: ModerationReportItem[] };
export type Intent =
  | { t: "enter"; key: string }
  | { t: "roll" }
  | { t: "choose"; index: number; name: string }
  | { t: "walk"; x: number; y: number }
  | { t: "swim" }
  | { t: "study"; attacker: Kind; defender: Kind }
  | { t: "meet" | "challenge" | "accept"; id: string }
  | { t: "lead" | "release"; index: number }
  | { t: "act"; move: Move; id: string; turn: number; target?: number; move_id?: string }
  | { t: "commit"; id: string; turn: number; commitment: string }
  | { t: "reveal"; id: string; turn: number; move: Move; nonce: string; target?: number; move_id?: string }
  | { t: "flee"; id: string }
  | { t: "preview"; id: string; turn: number; move?: Move; move_id?: string }
  | { t: "heartbeat" }
  | { t: "retry" }
  | { t: "discover"; seed: string; pages: DiscoveryPage[] }
  | { t: "loadout"; index: number; preset: "beginner" | "custom"; moves?: unknown[]; total?: number; absorbHeal?: boolean }
  | { t: "compose"; index: number; slot: number; move: unknown }
  | { t: "train"; op: import("./expeditionTraining").ExpeditionTrainOp; index: number; revision: number; level: number; trained?: unknown; unspent?: unknown }
  | { t: "mint" }
  | { t: "redeem"; code: string }
  | { t: "rematch" | "decline"; id: string }
  | { t: "spectate"; id: string }
  | { t: "leaveWatch" }
  | { t: "ready"; id: string }
  | { t: "garden"; action: string }
  | { t: "unlock"; kind: "cosmetic" | "sidegrade"; id: string }
  | { t: "trait"; index: number; trait: string | null }
  | { t: "passives"; index: number; ids: string[] }
  | { t: "trainerPassives"; ids: string[] }
  /** WP4: equip/unequip one pillar slot (move_id null = unequip). Host
   *  validates ownership + caps + duplicates; battle use is gated by
   *  EXPEDITION_CUSTOM_MOVES_LIVE until WP6. */
  | { t: "loadout_v3"; index: number; pillar: "strike" | "guard" | "status"; slot: number; move_id: string | null }
  /** WP0-G: host sets room caps (level + passive slots). Host-persisted. */
  | { t: "roomSettings"; levelCap: number; slotCap: number }
  | { t: "respec"; index: number }
  | { t: "packPreview" | "packStart" | "packCancel"; id: string }
  | { t: "lock"; id: string; slots: number[] }
  | { t: "gather"; id: string }
  | { t: "report"; id: string; reason?: string }
  | { t: "modauth"; secret?: string }
  | { t: "flags"; secret?: string }
  | { t: "reports"; secret?: string }
  | { t: "dismiss"; id: string; secret?: string }
  | { t: "mute" | "kick" | "ban"; id: string; secret?: string }
  | { t: "unmute" | "unban"; id?: string; digest?: string; secret?: string }
  | import("./expeditionArena").ArenaIntent
  | import("./expeditionQueue").RankedQueueIntent;
