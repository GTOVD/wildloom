// B09 optional wild packs. Meet still starts one creature. A pack is assembled
// only after the player asks for a preview, and the fight starts only after
// packStart. Nearby same-medium residents join first; remaining slots are
// deterministic packmates of the lead so a preview is always available.
import {
  PARTY_SIZE, WATER, appearanceVariant, habitats, species, type Companion, type Kind, type Point,
} from "@wildloom/protocol";
import { hashSeed } from "@wildloom/worldgen";
import { clampLevel, distance, inspect, type Wild } from "./ecology.js";

export const PACK_SIZE = PARTY_SIZE;
export const PACK_RADIUS = 80;
export const isPackMateId = (id: string): boolean => id.startsWith("pack:");

const sameMedium = (wild: Wild, wet: boolean): boolean => (wild.element === "AQ") === wet;

function packMate(
  lead: Wild, slot: number, trainerLevel: number, worldSeed: string, biomeAt: (p: Point) => string,
): Wild {
  const seed = hashSeed(`${worldSeed}/pack/${lead.id}/${slot}`);
  const pool = habitats[biomeAt(lead)]?.kinds ?? [lead.element];
  const element = (pool[seed % pool.length] ?? lead.element) as Kind;
  return {
    x: lead.x, y: lead.y, id: `pack:${lead.id}:${slot}`, seed, element,
    name: `${lead.name.split(" ")[0] ?? "Wild"} ${species[element]}`,
    level: clampLevel(trainerLevel + (seed >>> 20) % 3 - 1),
    variant: appearanceVariant(seed),
    speciesId: lead.speciesId, stage: lead.stage, secondary: lead.secondary,
  };
}

/** Lead first, then nearby residents, then generated packmates. Always PACK_SIZE. */
export function assemblePack(
  lead: Wild,
  surveyed: Wild[],
  trainerLevel: number,
  worldSeed: string,
  biomeAt: (p: Point) => string,
): Wild[] {
  const wet = sameMedium(lead, true) || biomeAt(lead) === WATER;
  const nearby = surveyed
    .filter(wild => wild.id !== lead.id && sameMedium(wild, wet) && distance(lead, wild) <= PACK_RADIUS)
    .sort((a, b) => distance(lead, a) - distance(lead, b) || a.id.localeCompare(b.id));
  const members: Wild[] = [lead];
  for (const wild of nearby) {
    if (members.length >= PACK_SIZE) break;
    if (members.some(member => member.id === wild.id)) continue;
    members.push(wild);
  }
  let slot = 1;
  while (members.length < PACK_SIZE) {
    members.push(packMate(lead, slot, trainerLevel, worldSeed, biomeAt));
    slot++;
  }
  return members;
}

export function previewPack(members: Wild[]): Companion[] {
  return members.map(wild => inspect({
    seed: wild.seed, element: wild.element,
    speciesId: wild.speciesId, stage: wild.stage, secondary: wild.secondary,
    generation: wild.speciesId && /^\d{3}$/.test(wild.speciesId) ? 2 : 1,
  }, wild.level));
}
