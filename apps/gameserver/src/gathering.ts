/** Renewable noncombat forage. Host position and personal cooldown decide a pick.
 * Gathering never gates friendly duels or wild meets. */

import { INTEREST_RADIUS, REACH, type Point } from "@wildloom/protocol";
import { createWorld, hashSeed, tileAt, tileCenter } from "@wildloom/worldgen";

export const GATHER_KINDS = ["clover", "reed", "crystal"] as const;
export type GatherKind = (typeof GATHER_KINDS)[number];

export const PACK_CAPACITY = 12;
export const GATHER_COOLDOWN_MS = 45_000;
export const GATHER_REACH = REACH;
export const GATHER_CELL_TILES = 8;

export type GatherNode = Point & { id: string; kind: GatherKind; name: string };
export type GatherNote = { kind: GatherKind; name: string; note: string };
export type GatherBook = {
  pack: Record<GatherKind, number>;
  notes: GatherKind[];
};
export type SatchelView = {
  capacity: number;
  used: number;
  items: { kind: GatherKind; name: string; count: number }[];
  notes: GatherNote[];
};

export const GATHER_CATALOG: Record<GatherKind, { name: string; note: string }> = {
  clover: {
    name: "Clover tuft",
    note: "Soft meadow leaves that grow back from the crown after a careful pick. Harmless forage, never a battle reagent.",
  },
  reed: {
    name: "River reed",
    note: "Hollow stems from the dry bank. They bend with the current and return after the patch rests.",
  },
  crystal: {
    name: "Salt crystal",
    note: "A small evaporite flake from mineral ground. Collecting one does not change a creature's stats.",
  },
};

const WATER = "deep_ocean_trench";
const NODE_ID = /^g:(-?\d+):(-?\d+)$/;

export function emptyGathering(): GatherBook {
  return { pack: { clover: 0, reed: 0, crystal: 0 }, notes: [] };
}

export function cloneGathering(book: GatherBook | undefined): GatherBook {
  const src = book ?? emptyGathering();
  return {
    pack: { clover: src.pack.clover, reed: src.pack.reed, crystal: src.pack.crystal },
    notes: [...src.notes],
  };
}

function isKind(value: unknown): value is GatherKind {
  return value === "clover" || value === "reed" || value === "crystal";
}

function readCount(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0) return 0;
  return Math.min(PACK_CAPACITY, value as number);
}

/** Missing or malformed books become an empty satchel. Extra items are dropped. */
export function readGathering(raw: unknown): GatherBook {
  const book = emptyGathering();
  if (!raw || typeof raw !== "object") return book;
  const src = raw as Record<string, unknown>;
  const pack = src.pack && typeof src.pack === "object" ? src.pack as Record<string, unknown> : {};
  for (const kind of GATHER_KINDS) book.pack[kind] = readCount(pack[kind]);
  let used = packCount(book);
  if (used > PACK_CAPACITY) {
    for (const kind of [...GATHER_KINDS].reverse()) {
      const extra = Math.min(book.pack[kind], used - PACK_CAPACITY);
      book.pack[kind] -= extra;
      used -= extra;
      if (used <= PACK_CAPACITY) break;
    }
  }
  if (Array.isArray(src.notes)) {
    for (const entry of src.notes) {
      if (!isKind(entry) || book.notes.includes(entry)) continue;
      book.notes.push(entry);
    }
  }
  return book;
}

export function packCount(book: GatherBook): number {
  return GATHER_KINDS.reduce((sum, kind) => sum + book.pack[kind], 0);
}

export function satchelView(book: GatherBook | undefined): SatchelView {
  const current = book ?? emptyGathering();
  return {
    capacity: PACK_CAPACITY,
    used: packCount(current),
    items: GATHER_KINDS.map(kind => ({ kind, name: GATHER_CATALOG[kind].name, count: current.pack[kind] })),
    notes: current.notes.map(kind => ({ kind, name: GATHER_CATALOG[kind].name, note: GATHER_CATALOG[kind].note })),
  };
}

function tileOf(value: number): number {
  return Math.floor(value / 16);
}

function cellOf(tile: number): number {
  return Math.floor(tile / GATHER_CELL_TILES);
}

function isShore(tx: number, ty: number, biomeAt: (x: number, y: number) => string): boolean {
  return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).some(([dx, dy]) => biomeAt(tx + dx, ty + dy) === WATER);
}

function kindFor(
  tx: number, ty: number, biome: string, hash: number, biomeAt: (x: number, y: number) => string,
): GatherKind {
  if (isShore(tx, ty, biomeAt)) return "reed";
  if (biome === "prismatic_salt_flat" || biome === "crystalline_cavern") return "crystal";
  if (biome === "neutral_arena" || biome === "ancient_rainforest") return "clover";
  return GATHER_KINDS[hash % GATHER_KINDS.length]!;
}

function dryTileInCell(
  cx: number, cy: number, hash: number, biomeAt: (x: number, y: number) => string,
): { x: number; y: number } | undefined {
  const span = GATHER_CELL_TILES - 2;
  const startX = 1 + (hash % span);
  const startY = 1 + ((hash >>> 5) % span);
  for (let i = 0; i < span * span; i++) {
    const lx = 1 + ((startX - 1 + i) % span);
    const ly = 1 + ((startY - 1 + Math.floor(i / span)) % span);
    const x = cx * GATHER_CELL_TILES + lx;
    const y = cy * GATHER_CELL_TILES + ly;
    if (biomeAt(x, y) !== WATER) return { x, y };
  }
  return undefined;
}

export function nodeId(tx: number, ty: number): string {
  return `g:${tx}:${ty}`;
}

export function createGathering(seed: string) {
  const world = createWorld(seed);
  const cache = new Map<string, string>();
  const biomeAt = (x: number, y: number) => {
    const key = `${x},${y}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size > 16000) cache.clear();
    if (world.memo.size > 32000) world.memo.clear();
    const biome = tileAt(world, x, y).primary;
    cache.set(key, biome);
    return biome;
  };

  function nodeInCell(cx: number, cy: number): GatherNode | undefined {
    const hash = hashSeed(`${seed}/gather/${cx},${cy}`);
    if (hash % 4 === 0) return undefined;
    const tile = dryTileInCell(cx, cy, hash, biomeAt);
    if (!tile) return undefined;
    const biome = biomeAt(tile.x, tile.y);
    const kind = kindFor(tile.x, tile.y, biome, hash, biomeAt);
    const at = tileCenter(tile.x, tile.y);
    return { id: nodeId(tile.x, tile.y), kind, name: GATHER_CATALOG[kind].name, x: at.x, y: at.y };
  }

  function nodeFromId(id: string): GatherNode | undefined {
    const match = NODE_ID.exec(id);
    if (!match) return undefined;
    const tx = Number(match[1]), ty = Number(match[2]);
    const node = nodeInCell(cellOf(tx), cellOf(ty));
    if (!node || node.id !== id) return undefined;
    return node;
  }

  function survey(p: Point): GatherNode[] {
    const tileX = tileOf(p.x), tileY = tileOf(p.y);
    const cx = cellOf(tileX), cy = cellOf(tileY);
    const nodes: GatherNode[] = [];
    for (let y = cy - 4; y <= cy + 4; y++) {
      for (let x = cx - 5; x <= cx + 5; x++) {
        const node = nodeInCell(x, y);
        if (!node) continue;
        if (Math.hypot(p.x - node.x, p.y - node.y) > INTEREST_RADIUS + 48) continue;
        nodes.push(node);
      }
    }
    return nodes;
  }

  function findKind(kind: GatherKind, origin: Point, cellRadius = 24): GatherNode | undefined {
    const cx = cellOf(tileOf(origin.x)), cy = cellOf(tileOf(origin.y));
    let best: GatherNode | undefined;
    let bestDist = Infinity;
    for (let y = cy - cellRadius; y <= cy + cellRadius; y++) {
      for (let x = cx - cellRadius; x <= cx + cellRadius; x++) {
        const node = nodeInCell(x, y);
        if (!node || node.kind !== kind) continue;
        const dist = Math.hypot(origin.x - node.x, origin.y - node.y);
        if (dist < bestDist) {
          best = node;
          bestDist = dist;
        }
      }
    }
    return best;
  }

  return { seed, biomeAt, nodeInCell, nodeFromId, survey, findKind };
}

export type GatherMap = ReturnType<typeof createGathering>;

export type GatherAttempt =
  | { ok: true; book: GatherBook; line: string }
  | { ok: false; line: string };

export function attemptGather(opts: {
  book: GatherBook;
  node: GatherNode | undefined;
  at: Point;
  coolingUntil: number | undefined;
  now: number;
}): GatherAttempt {
  const { book, node, at, coolingUntil, now } = opts;
  if (!node) return { ok: false, line: "That patch is not here." };
  if (Math.hypot(at.x - node.x, at.y - node.y) > GATHER_REACH) {
    return { ok: false, line: "Move closer to gather." };
  }
  if (coolingUntil !== undefined && coolingUntil > now) {
    return { ok: false, line: "That patch is still recovering." };
  }
  if (packCount(book) >= PACK_CAPACITY) {
    return { ok: false, line: "Pack is full." };
  }
  const next = cloneGathering(book);
  next.pack[node.kind] += 1;
  const first = !next.notes.includes(node.kind);
  if (first) next.notes.push(node.kind);
  const line = first
    ? `Gathered ${node.name}. Collection note added.`
    : `Gathered ${node.name}.`;
  return { ok: true, book: next, line };
}
