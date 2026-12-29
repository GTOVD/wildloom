/** Expedition affinities restored to the original 12 scientific IDs.
 *  Display names are Thermal, Cryo, Aqueous, and the rest of V2 §6.
 *  Legacy Ember/Tide labels migrate on save load so old guests keep a roster. */

export const AFFINITY_IDS = [
  "TH", "CY", "AQ", "GA", "MI", "FL", "AE", "LU", "VO", "SO", "CR", "PL",
] as const;
export type Kind = (typeof AFFINITY_IDS)[number];

export const AFFINITY_DISPLAY_NAME: Record<Kind, string> = {
  TH: "Thermal",
  CY: "Cryo",
  AQ: "Aqueous",
  GA: "Galvanic",
  MI: "Mineral",
  FL: "Flora",
  AE: "Aero",
  LU: "Luminous",
  VO: "Void",
  SO: "Sonic",
  CR: "Corrosive",
  PL: "Plasmic",
};

export const AFFINITY_COLOR_HEX: Record<Kind, string> = {
  TH: "#ff6b3d",
  CY: "#7ec8e3",
  AQ: "#1f78d1",
  GA: "#f4d03f",
  MI: "#8b6f47",
  FL: "#3c9a4a",
  AE: "#cfd8dc",
  LU: "#fff7a6",
  VO: "#3a1f5e",
  SO: "#b066d6",
  CR: "#9aff66",
  PL: "#ff4d8b",
};

/** Old Expedition element labels mapped onto the scientific set.
 *  Ferro had no original match; Mineral is the nearest physical family. */
export const LEGACY_ELEMENT_TO_AFFINITY: Record<string, Kind> = {
  Ember: "TH",
  Frost: "CY",
  Tide: "AQ",
  Volt: "GA",
  Stone: "MI",
  Bloom: "FL",
  Zephyr: "AE",
  Lux: "LU",
  Umbra: "VO",
  Ferro: "MI",
};

export const LEGACY_SPECIES_FOR_AFFINITY: Record<Kind, string> = {
  TH: "003",
  CY: "004",
  AQ: "010",
  GA: "007",
  MI: "013",
  FL: "061",
  AE: "011",
  LU: "071",
  VO: "009",
  SO: "074",
  CR: "026",
  PL: "015",
};

export function isAffinityId(value: unknown): value is Kind {
  return typeof value === "string" && (AFFINITY_IDS as readonly string[]).includes(value);
}

export function migrateAffinity(value: unknown): Kind | undefined {
  if (isAffinityId(value)) return value;
  if (typeof value === "string" && LEGACY_ELEMENT_TO_AFFINITY[value]) {
    return LEGACY_ELEMENT_TO_AFFINITY[value];
  }
  return undefined;
}

export function affinityName(kind: Kind): string {
  return AFFINITY_DISPLAY_NAME[kind];
}

export function creatureDisplayName(
  stageName: string,
  affinity: Kind,
  secondary?: Kind,
): string {
  const primary = `${stageName} ${AFFINITY_DISPLAY_NAME[affinity]}`;
  if (secondary && secondary !== affinity) {
    return `${primary}–${AFFINITY_DISPLAY_NAME[secondary]}`;
  }
  return primary;
}

/** Compatibility label table. Creature names now come from species + affinity. */
export const species: Record<Kind, string> = { ...AFFINITY_DISPLAY_NAME };
