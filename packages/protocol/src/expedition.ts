/** JSON contract for the public browser game at /expedition. Positions are in
 * world pixels, never CSS pixels. Only the host picks positions and rolls. */
export const species = {
  Ember: "Cinderkit", Tide: "Rillfin", Bloom: "Sprigbun", Volt: "Arclynx",
  Frost: "Rimebell", Stone: "Cairnback", Zephyr: "Plumhart", Umbra: "Vesperwing",
  Lux: "Glimmersilk", Ferro: "Rivetroll",
} as const;
export type Kind = keyof typeof species;
export const habitats: Record<string, { name: string; kinds: Kind[]; note: string }> = {
  neutral_arena: { name: "Clover Downs", kinds: ["Bloom", "Zephyr", "Volt", "Lux"], note: "Open grassland gets plenty of light. Grasses grow back from near their base after grazing." },
  ancient_rainforest: { name: "Elderwood", kinds: ["Bloom", "Umbra", "Lux"], note: "Leaves return water vapor to the air through tiny pores. This is called transpiration." },
  deep_ocean_trench: { name: "Bluewater", kinds: ["Tide"], note: "Water is much denser than air. Drag rises with speed, so swimming fast costs extra energy." },
  prismatic_salt_flat: { name: "Pearl Sands", kinds: ["Stone", "Ferro", "Lux"], note: "When mineral-rich water evaporates, dissolved salts can crystallize on the surface." },
  magma_chamber: { name: "Ember Basin", kinds: ["Ember", "Stone"], note: "Molten rock is magma below ground and lava once it reaches the surface." },
  volcanic_rift: { name: "Cinder Rift", kinds: ["Ember", "Ferro", "Stone"], note: "Cooling lava can contract and fracture into columns. The cracks release stress." },
  crystalline_cavern: { name: "Glass Hollow", kinds: ["Ferro", "Lux", "Umbra"], note: "A crystal's repeating atomic structure shapes the angles between its faces." },
  thunderhead_storm: { name: "Storm Ridge", kinds: ["Volt", "Zephyr", "Frost"], note: "Ice particles collide inside storm clouds, helping separate electric charge." },
  tundra_shelf: { name: "Rime Shelf", kinds: ["Frost", "Zephyr", "Umbra"], note: "Fresh snow reflects much of the sunlight that reaches it, limiting surface heating." },
  near_vacuum_expanse: { name: "High Aerie", kinds: ["Zephyr", "Frost", "Lux"], note: "Air pressure falls with altitude because less air sits above you." },
};
export const WATER = "deep_ocean_trench";
export const REACH = 39;
export const PARTY_SIZE = 3;
export const COLLECTION_SIZE = 30;
/** Client idle keepalive interval. Host drops a guest after PRESENCE_TIMEOUT_MS without a message. */
export const HEARTBEAT_MS = 5_000;
export const PRESENCE_TIMEOUT_MS = 15_000;
/** After disconnect or presence timeout, the host keeps guest state this long for the same key. */
export const RESUME_GRACE_MS = 20_000;
export type Point = { x: number; y: number };
export type Explorer = Point & { id: string; name: string; level: number; busy: boolean };
export type Sighting = Point & { id: string; element: Kind; name: string; level: number };
export type Move = "strike" | "guard" | "setup" | "switch";
export type Companion = {
  name: string; element: Kind; level: number; hp: number; maxHp: number;
  atk: number; def: number; spAtk: number; spDef: number;
  talents: { hp?: number; atk: number; def: number; spAtk: number; spDef: number };
  guardType: string; statusFamily: string; channel: string;
  statuses: { kind: string; turnsLeft: number; stacks: number }[];
  active: boolean; boosts: number; guardStreak: number;
};
export type Journal = {
  name: string; level: number; xp: number; needed: number; roster: Companion[];
  seen: Kind[]; visited: string[];
};
export type StrikePreview = {
  response: Move; myHp: number; myMaxHp: number; theirHp: number; theirMaxHp: number;
  damage: number; counter: number; incoming: number; guarded: boolean; guardStreak: number;
};
export type Duel = {
  id: string; turn: number; rival: string; wild: boolean; waiting: boolean;
  mine: Companion[]; theirs: Companion[]; lines: string[]; seconds: number;
  last: Move[]; result?: string; previewMove?: Move; preview?: StrikePreview[];
};
export type Experiment = {
  attacker: Kind; defender: Kind; multiplier: number; reason: string;
  physical: number; elemental: number;
};
export type ExpeditionEvent =
  | { t: "ready"; id: string; seed: string; host: string; journal: Journal; options: Companion[] }
  | { t: "journal"; journal: Journal }
  | { t: "frame"; players: Explorer[]; biome: string; swimming: boolean; shore: boolean; wilds?: Sighting[] }
  | { t: "duel"; duel: Duel }
  | { t: "study"; example: Experiment }
  | { t: "invite"; from: string; name: string }
  | { t: "notice"; line: string };
export type Intent =
  | { t: "enter"; key: string }
  | { t: "roll" }
  | { t: "choose"; index: number; name: string }
  | { t: "walk"; x: number; y: number }
  | { t: "swim" }
  | { t: "study"; attacker: Kind; defender: Kind }
  | { t: "meet" | "challenge" | "accept"; id: string }
  | { t: "lead" | "release"; index: number }
  | { t: "act"; move: Move; id: string; turn: number }
  | { t: "flee"; id: string }
  | { t: "preview"; id: string; turn: number; move?: Move }
  | { t: "heartbeat" };
