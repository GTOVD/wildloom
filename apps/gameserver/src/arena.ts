// E14 Open Arena. Temporary teams live only in memory. Persist paths must
// restore the earned collection, training ledger, loadouts, level and XP
// from the snapshot taken at enter. Leaving, forfeit and disconnect drop
// the session without writing arena state over the save. A newly picked
// spirit starts on the matching earned companion's stored trait choice.
import {
  EXPEDITION_LOADOUT_BUDGET, EXPEDITION_MOVE_TEMPLATE_IDS, GENERATION_VERSION,
  OPEN_ARENA_FORMAT, OPEN_ARENA_LEVEL, OPEN_ARENA_TEAM_SIZE, acceptLoadoutIntent,
  beginnerLoadout, cloneLoadoutBook, companionLoadoutKey, loadoutForCompanion, species, viewLoadout,
  type ArenaCatalogEntry, type ArenaMemberView, type ArenaTraitOption, type ArenaView,
  type ExpeditionLoadoutBook, type Kind,
} from "@wildloom/protocol";
import type { Creature, Element } from "./arcadeBattle.js";
import {
  createDualLab, dualLabLookup, dualLabTypeMultiplier, type DualLabBattle, type DualLabOptions,
} from "./dualLab.js";
import { type AffinitySet } from "./dualElements.js";
import { inspect, type Identity } from "./ecology.js";
import { cloneSave, type Save } from "./save.js";
import { TRAITS, type TraitId } from "./traits.js";
import {
  allocate, axisCap, cloneLedger, defaultLedger, findUnit, grantedPoints,
  materializeTrained, type AxisPoints, type TrainingLedger,
} from "./training.js";
import { cloneUnlocks, companionTraitChoice, type UnlockLedger } from "./unlocks.js";

export { OPEN_ARENA_FORMAT, OPEN_ARENA_LEVEL, OPEN_ARENA_TEAM_SIZE };

const KINDS = Object.keys(species) as Kind[];

export type EarnedSnapshot = {
  name: string;
  level: number;
  xp: number;
  team: Identity[];
  training: TrainingLedger;
  loadouts: ExpeditionLoadoutBook;
  unlocks?: UnlockLedger;
};

export type ArenaMember = {
  identity: Identity;
  trait: TraitId | null;
};

export type ArenaSession = {
  format: typeof OPEN_ARENA_FORMAT;
  level: typeof OPEN_ARENA_LEVEL;
  earned: EarnedSnapshot;
  team: ArenaMember[];
  loadouts: ExpeditionLoadoutBook;
  training: TrainingLedger;
};

export class ArenaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArenaError";
  }
}

const cloneTeam = (team: readonly Identity[]): Identity[] =>
  team.map(unit => ({
    seed: unit.seed,
    element: unit.element,
    generation: unit.generation ?? GENERATION_VERSION,
    ...(unit.speciesId !== undefined && { speciesId: unit.speciesId }),
    ...(unit.stage !== undefined && { stage: unit.stage }),
    ...(unit.secondary !== undefined && { secondary: unit.secondary }),
    ...(unit.composed !== undefined && { composed: [...unit.composed] }),
    ...(unit.passives !== undefined && { passives: [...unit.passives] }),
    // WP4: keep the pillar loadout on arena snapshots.
    ...(unit.loadoutV3 !== undefined && {
      loadoutV3: {
        strike: [...unit.loadoutV3.strike],
        guard: [...unit.loadoutV3.guard],
        status: [...unit.loadoutV3.status],
      },
    }),
  }));

export function snapshotEarned(save: Save): EarnedSnapshot {
  const cloned = cloneSave(save);
  return {
    name: cloned.name,
    level: cloned.level,
    xp: cloned.xp,
    team: cloneTeam(cloned.team),
    training: cloneLedger(cloned.training),
    loadouts: cloneLoadoutBook(cloned.loadouts),
    unlocks: save.unlocks ? cloneUnlocks(save.unlocks) : undefined,
  };
}

export function applyEarnedLedger(save: Save, snapshot: EarnedSnapshot): Save {
  save.name = snapshot.name;
  save.level = snapshot.level;
  save.xp = snapshot.xp;
  save.team = cloneTeam(snapshot.team);
  save.training = cloneLedger(snapshot.training);
  save.loadouts = cloneLoadoutBook(snapshot.loadouts);
  if (snapshot.unlocks) save.unlocks = cloneUnlocks(snapshot.unlocks);
  return save;
}

export function earnedLedgerEqual(save: Save, snapshot: EarnedSnapshot): boolean {
  if (save.name !== snapshot.name || save.level !== snapshot.level || save.xp !== snapshot.xp) return false;
  if (save.team.length !== snapshot.team.length) return false;
  if (!save.team.every((unit, i) =>
    unit.seed === snapshot.team[i]!.seed && unit.element === snapshot.team[i]!.element)) return false;
  if (JSON.stringify(save.training) !== JSON.stringify(snapshot.training)) return false;
  if (JSON.stringify(save.loadouts ?? {}) !== JSON.stringify(snapshot.loadouts ?? {})) return false;
  if (snapshot.unlocks && JSON.stringify(save.unlocks ?? null) !== JSON.stringify(snapshot.unlocks)) return false;
  return true;
}

const ARENA_CAST: Partial<Record<Kind, string>> = {
  TH: "cast:ember", CY: "cast:frost", AQ: "cast:tide", GA: "cast:volt",
  MI: "cast:stone", FL: "cast:bloom", AE: "cast:zephyr", LU: "cast:lux",
  VO: "cast:umbra", SO: "cast:zephyr", CR: "cast:bloom", PL: "cast:ember",
};

export function arenaIdentity(element: Kind, slot = 0): Identity {
  const index = KINDS.indexOf(element);
  return {
    seed: (0x0A11E000 + Math.max(0, index) * 16 + slot) >>> 0,
    element,
    generation: GENERATION_VERSION,
    speciesId: ARENA_CAST[element],
  };
}

function traitOption(id: TraitId): ArenaTraitOption {
  const spec = TRAITS.find(trait => trait.id === id)!;
  return {
    id: spec.id, name: spec.name, family: spec.family,
    benefit: spec.benefit, drawback: spec.drawback,
  };
}

export function arenaTraitOptions(family?: Kind): ArenaTraitOption[] {
  return TRAITS.filter(trait => !family || trait.family === family).map(trait => traitOption(trait.id));
}

export function openArenaCatalog(): ArenaCatalogEntry[] {
  return KINDS.map(element => ({
    element,
    name: species[element],
    unit: inspect(arenaIdentity(element, 0), OPEN_ARENA_LEVEL),
    traits: arenaTraitOptions(element),
  }));
}

export function enterArena(save: Save): ArenaSession {
  return {
    format: OPEN_ARENA_FORMAT,
    level: OPEN_ARENA_LEVEL,
    earned: snapshotEarned(save),
    team: [],
    loadouts: {},
    training: defaultLedger([], OPEN_ARENA_LEVEL),
  };
}

function parseElements(value: unknown): Kind[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > OPEN_ARENA_TEAM_SIZE) {
    throw new ArenaError(`Pick 1 to ${OPEN_ARENA_TEAM_SIZE} spirits.`);
  }
  const elements: Kind[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !Object.hasOwn(species, entry)) {
      throw new ArenaError("Unknown spirit.");
    }
    if (seen.has(entry)) throw new ArenaError("Open Arena teams use distinct spirits.");
    seen.add(entry);
    elements.push(entry as Kind);
  }
  return elements;
}

/** First earned companion of this element with a valid stored trait choice. */
export function earnedCompanionArenaTrait(session: ArenaSession, element: Kind): TraitId | null {
  const unlocks = session.earned.unlocks;
  if (!unlocks) return null;
  for (const unit of session.earned.team) {
    if (unit.element !== element) continue;
    const chosen = companionTraitChoice(unlocks, unit);
    if (!chosen) continue;
    const spec = TRAITS.find(trait => trait.id === chosen);
    if (!spec || spec.family !== element) continue;
    if (!unlocks.sidegrades.includes(spec.id)) continue;
    return spec.id;
  }
  return null;
}

export function setArenaTeam(session: ArenaSession, elements: unknown): ArenaSession {
  const kinds = parseElements(elements);
  const team = kinds.map(element => {
    const previous = session.team.find(member => member.identity.element === element);
    return {
      identity: arenaIdentity(element),
      trait: previous ? previous.trait : earnedCompanionArenaTrait(session, element),
    };
  });
  const identities = team.map(member => member.identity);
  const previous = session.training;
  const training = defaultLedger(identities, OPEN_ARENA_LEVEL);
  training.units = identities.map(identity => {
    const existing = previous.units.find(unit => unit.seed === identity.seed);
    return existing ? { ...existing, trained: { ...existing.trained } } : training.units.find(unit => unit.seed === identity.seed)!;
  });
  const loadouts: ExpeditionLoadoutBook = {};
  for (const identity of identities) {
    const key = companionLoadoutKey(identity);
    if (session.loadouts[key]) loadouts[key] = session.loadouts[key]!;
  }
  return { ...session, team, loadouts, training };
}

function memberAt(session: ArenaSession, index: unknown): ArenaMember {
  if (!Number.isInteger(index) || !session.team[index as number]) {
    throw new ArenaError("Choose an Open Arena teammate.");
  }
  return session.team[index as number]!;
}

export function setArenaLoadout(session: ArenaSession, index: unknown, intent: unknown): ArenaSession {
  const member = memberAt(session, index);
  const accepted = acceptLoadoutIntent(intent);
  const loadouts = { ...session.loadouts };
  const key = companionLoadoutKey(member.identity);
  if (accepted.preset === "beginner") delete loadouts[key];
  else loadouts[key] = accepted;
  return { ...session, loadouts };
}

export function setArenaTrait(session: ArenaSession, index: unknown, trait: unknown): ArenaSession {
  const member = memberAt(session, index);
  if (trait === null || trait === undefined || trait === "") {
    const team = session.team.map((entry, slot) => slot === index ? { ...entry, trait: null } : entry);
    return { ...session, team };
  }
  if (typeof trait !== "string") throw new ArenaError("Unknown trait.");
  const spec = TRAITS.find(entry => entry.id === trait);
  if (!spec || spec.family !== member.identity.element) {
    throw new ArenaError("That trait is not available for this spirit.");
  }
  const team = session.team.map((entry, slot) => slot === index ? { ...entry, trait: spec.id } : entry);
  return { ...session, team };
}

function asAxes(value: unknown): AxisPoints {
  if (!value || typeof value !== "object") throw new ArenaError("Training allocation rejected.");
  const raw = value as Record<string, unknown>;
  const axes = ["hp", "atk", "def", "spAtk", "spDef"] as const;
  const trained = { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 };
  for (const axis of axes) {
    if (!Number.isInteger(raw[axis]) || (raw[axis] as number) < 0) {
      throw new ArenaError("Training allocation rejected.");
    }
    trained[axis] = raw[axis] as number;
  }
  return trained;
}

export function setArenaTraining(
  session: ArenaSession,
  index: unknown,
  trained: unknown,
  unspent: unknown,
): ArenaSession {
  const member = memberAt(session, index);
  if (!Number.isInteger(unspent) || (unspent as number) < 0) {
    throw new ArenaError("Training allocation rejected.");
  }
  const current = findUnit(session.training, member.identity.seed);
  if (!current) throw new ArenaError("Training allocation rejected.");
  try {
    const next = allocate(current, asAxes(trained), unspent as number, OPEN_ARENA_LEVEL);
    return {
      ...session,
      training: {
        level: OPEN_ARENA_LEVEL,
        units: session.training.units.map(unit => unit.seed === next.seed ? next : unit),
      },
    };
  } catch {
    throw new ArenaError("Training allocation rejected.");
  }
}

export function arenaBattleTeam(session: ArenaSession): Creature[] {
  if (!session.team.length) throw new ArenaError("Pick a temporary team first.");
  return session.team.map(member => {
    const unit = findUnit(session.training, member.identity.seed);
    return materializeTrained(
      member.identity, OPEN_ARENA_LEVEL, unit, OPEN_ARENA_LEVEL, { training: true },
    );
  });
}

export function arenaRivalTeam(seed: number): Identity[] {
  return [0, 1, 2].map(slot => {
    const element = KINDS[Math.abs(seed + slot * 3) % KINDS.length]!;
    return arenaIdentity(element, slot + 8);
  });
}

export function arenaRivalCreatures(seed: number): Creature[] {
  return arenaRivalTeam(seed).map(identity =>
    materializeTrained(identity, OPEN_ARENA_LEVEL, undefined, OPEN_ARENA_LEVEL));
}

function memberView(session: ArenaSession, member: ArenaMember): ArenaMemberView {
  const unit = findUnit(session.training, member.identity.seed);
  const creature = materializeTrained(
    member.identity, OPEN_ARENA_LEVEL, unit, OPEN_ARENA_LEVEL, { training: true },
  );
  const inspected = inspect(member.identity, OPEN_ARENA_LEVEL);
  return {
    element: member.identity.element,
    unit: {
      ...inspected,
      hp: creature.hp, maxHp: creature.maxHp, atk: creature.atk, def: creature.def,
      spAtk: creature.spAtk, spDef: creature.spDef, guardType: creature.guardType,
      level: OPEN_ARENA_LEVEL,
    },
    loadout: viewLoadout(loadoutForCompanion(session.loadouts, member.identity) ?? beginnerLoadout()),
    trait: member.trait ? traitOption(member.trait) : undefined,
    training: {
      seed: member.identity.seed,
      trained: unit?.trained ?? { hp: 0, atk: 0, def: 0, spAtk: 0, spDef: 0 },
      unspent: unit?.unspent ?? 0,
      granted: grantedPoints(OPEN_ARENA_LEVEL),
      cap: axisCap(OPEN_ARENA_LEVEL),
    },
  };
}

export function viewArena(session: ArenaSession): ArenaView {
  const catalog = openArenaCatalog();
  return {
    format: OPEN_ARENA_FORMAT,
    level: OPEN_ARENA_LEVEL,
    teamSize: OPEN_ARENA_TEAM_SIZE,
    catalog,
    team: session.team.map(member => memberView(session, member)),
    options: {
      species: [...KINDS],
      moves: [...EXPEDITION_MOVE_TEMPLATE_IDS],
      traits: arenaTraitOptions(),
      loadoutBudget: EXPEDITION_LOADOUT_BUDGET,
      training: true,
    },
  };
}

/** Drop the in-memory session. The earned save is returned unchanged. */
export function leaveArena(session: ArenaSession, save: Save): Save {
  const next = cloneSave(save);
  return applyEarnedLedger(next, session.earned);
}

/** Open Arena dual affinities stay off unless a caller opts in. Live hunts ignore this. */
export const ARENA_DUAL_AFFINITIES_DEFAULT = false;

export function arenaAffinitySet(primary: Kind, secondary?: Kind | null): AffinitySet {
  if (!secondary || secondary === primary) return { primary: primary as Element };
  return { primary: primary as Element, secondary: secondary as Element };
}

export type ArenaDualLookupOptions = {
  dual?: boolean;
  attackerSecondary?: Kind | null;
  defenderSecondary?: Kind | null;
};

/** Arena host lookup. Default ignores secondary affinities. */
export function arenaTypeMultiplier(
  attacker: Kind,
  defender: Kind,
  options: ArenaDualLookupOptions = {},
): number {
  const dual = options.dual ?? ARENA_DUAL_AFFINITIES_DEFAULT;
  return dualLabTypeMultiplier(
    arenaAffinitySet(attacker, options.attackerSecondary),
    arenaAffinitySet(defender, options.defenderSecondary),
    { dual },
  );
}

export function arenaDualLookup(
  attacker: Kind,
  defender: Kind,
  options: ArenaDualLookupOptions = {},
) {
  const dual = options.dual ?? ARENA_DUAL_AFFINITIES_DEFAULT;
  return dualLabLookup(
    arenaAffinitySet(attacker, options.attackerSecondary),
    arenaAffinitySet(defender, options.defenderSecondary),
    { dual },
  );
}

/** Isolated Open Arena lab bout. Practice hunts stay on live createBattle unless a caller opts in. */
export function createArenaDualLab(
  session: ArenaSession,
  rivalSeed: number,
  playerName: string,
  options: DualLabOptions = {},
): DualLabBattle {
  return createDualLab(
    rivalSeed,
    playerName,
    arenaBattleTeam(session),
    "Open Arena",
    arenaRivalCreatures(rivalSeed),
    { ...options, dual: options.dual === true },
  );
}
