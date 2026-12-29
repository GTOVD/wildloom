/** Compact per-seed exploration pages. Host position is authoritative. */

export const DISCOVERY_TILE_PX = 16;
export const DISCOVERY_PAGE = 16;
export const DISCOVERY_PAGE_BITS = DISCOVERY_PAGE * DISCOVERY_PAGE;
export const DISCOVERY_BITS_HEX = DISCOVERY_PAGE_BITS / 4;
export const MAX_DISCOVERY_PAGES = 8;
export const MAX_DISCOVERY_SEEDS = 4;
export const MAX_DISCOVERY_SEED_CHARS = 64;
export const MAX_DISCOVERY_TILES = MAX_DISCOVERY_PAGES * DISCOVERY_PAGE_BITS;
export const MAX_DISCOVERY_CLAIM_PAGES = MAX_DISCOVERY_PAGES;

export type DiscoveryPage = { x: number; y: number; bits: string };
export type DiscoveryRegion = { seed: string; pages: DiscoveryPage[] };
export type DiscoveryBook = DiscoveryRegion[];

const HEX = /^[0-9a-f]{64}$/;
const EMPTY_BITS = "0".repeat(DISCOVERY_BITS_HEX);

export function emptyDiscovery(): DiscoveryBook {
  return [];
}

export function worldTile(x: number, y: number): { x: number; y: number } {
  return { x: Math.floor(x / DISCOVERY_TILE_PX), y: Math.floor(y / DISCOVERY_TILE_PX) };
}

export function tileKey(tile: { x: number; y: number }): string {
  return `${tile.x},${tile.y}`;
}

function pageCoord(tile: number): number {
  return Math.floor(tile / DISCOVERY_PAGE);
}

function localCoord(tile: number): number {
  return ((tile % DISCOVERY_PAGE) + DISCOVERY_PAGE) % DISCOVERY_PAGE;
}

function bitIndex(tileX: number, tileY: number): number {
  return localCoord(tileY) * DISCOVERY_PAGE + localCoord(tileX);
}

function clonePage(page: DiscoveryPage): DiscoveryPage {
  return { x: page.x, y: page.y, bits: page.bits };
}

export function cloneDiscovery(book: DiscoveryBook | undefined): DiscoveryBook {
  return (book ?? []).map(region => ({
    seed: region.seed,
    pages: region.pages.map(clonePage),
  }));
}

function readBits(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const bits = value.toLowerCase();
  if (!HEX.test(bits)) return;
  return bits;
}

function readPage(value: unknown): DiscoveryPage | undefined {
  if (!value || typeof value !== "object") return;
  const page = value as Record<string, unknown>;
  if (!Number.isInteger(page.x) || !Number.isInteger(page.y)) return;
  const bits = readBits(page.bits);
  if (!bits) return;
  return { x: page.x as number, y: page.y as number, bits };
}

function readRegion(value: unknown): DiscoveryRegion | undefined {
  if (!value || typeof value !== "object") return;
  const region = value as Record<string, unknown>;
  if (typeof region.seed !== "string" || !region.seed || region.seed.length > MAX_DISCOVERY_SEED_CHARS) return;
  if (!Array.isArray(region.pages)) return;
  const pages: DiscoveryPage[] = [];
  const seen = new Set<string>();
  for (const raw of region.pages) {
    const page = readPage(raw);
    if (!page) continue;
    const key = `${page.x},${page.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pages.push(page);
    if (pages.length >= MAX_DISCOVERY_PAGES) break;
  }
  return { seed: region.seed, pages };
}

/** Load-time sanitizer: missing, malformed or oversized books become a bounded copy. */
export function readDiscovery(raw: unknown): DiscoveryBook {
  if (!Array.isArray(raw)) return [];
  const book: DiscoveryBook = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const region = readRegion(entry);
    if (!region || seen.has(region.seed)) continue;
    seen.add(region.seed);
    book.push(region);
    if (book.length >= MAX_DISCOVERY_SEEDS) break;
  }
  return book;
}

function regionOf(book: DiscoveryBook, seed: string): DiscoveryRegion | undefined {
  return book.find(region => region.seed === seed);
}

function ensureRegion(book: DiscoveryBook, seed: string): DiscoveryRegion {
  const existing = regionOf(book, seed);
  if (existing) return existing;
  if (book.length >= MAX_DISCOVERY_SEEDS) book.shift();
  const created = { seed, pages: [] as DiscoveryPage[] };
  book.push(created);
  return created;
}

function pageOf(region: DiscoveryRegion, x: number, y: number): DiscoveryPage | undefined {
  return region.pages.find(page => page.x === x && page.y === y);
}

function getBit(bits: string, index: number): boolean {
  const nibble = Number.parseInt(bits[Math.floor(index / 4)]!, 16);
  return ((nibble >> (index % 4)) & 1) === 1;
}

function setBit(bits: string, index: number): string {
  const chars = bits.split("");
  const slot = Math.floor(index / 4);
  const nibble = Number.parseInt(chars[slot]!, 16) | (1 << (index % 4));
  chars[slot] = nibble.toString(16);
  return chars.join("");
}

export function hasTile(book: DiscoveryBook, seed: string, tileX: number, tileY: number): boolean {
  const region = regionOf(book, seed);
  if (!region) return false;
  const page = pageOf(region, pageCoord(tileX), pageCoord(tileY));
  if (!page) return false;
  return getBit(page.bits, bitIndex(tileX, tileY));
}

export function markWorld(book: DiscoveryBook, seed: string, x: number, y: number): { book: DiscoveryBook; changed: boolean } {
  if (!seed || seed.length > MAX_DISCOVERY_SEED_CHARS) return { book, changed: false };
  const tile = worldTile(x, y);
  if (hasTile(book, seed, tile.x, tile.y)) return { book, changed: false };
  const next = cloneDiscovery(book);
  const region = ensureRegion(next, seed);
  const px = pageCoord(tile.x), py = pageCoord(tile.y);
  let page = pageOf(region, px, py);
  if (!page) {
    if (region.pages.length >= MAX_DISCOVERY_PAGES) return { book, changed: false };
    page = { x: px, y: py, bits: EMPTY_BITS };
    region.pages.push(page);
  }
  page.bits = setBit(page.bits, bitIndex(tile.x, tile.y));
  return { book: next, changed: true };
}

export function exploredTiles(book: DiscoveryBook, seed: string): string[] {
  const region = regionOf(book, seed);
  if (!region) return [];
  const tiles: string[] = [];
  for (const page of region.pages) {
    for (let index = 0; index < DISCOVERY_PAGE_BITS; index++) {
      if (!getBit(page.bits, index)) continue;
      const x = page.x * DISCOVERY_PAGE + (index % DISCOVERY_PAGE);
      const y = page.y * DISCOVERY_PAGE + Math.floor(index / DISCOVERY_PAGE);
      tiles.push(tileKey({ x, y }));
      if (tiles.length >= MAX_DISCOVERY_TILES) return tiles;
    }
  }
  return tiles;
}

export function pageCount(book: DiscoveryBook, seed?: string): number {
  if (seed) return regionOf(book, seed)?.pages.length ?? 0;
  return book.reduce((sum, region) => sum + region.pages.length, 0);
}

function claimedTiles(pages: DiscoveryPage[]): { x: number; y: number }[] {
  const tiles: { x: number; y: number }[] = [];
  for (const page of pages) {
    for (let index = 0; index < DISCOVERY_PAGE_BITS; index++) {
      if (!getBit(page.bits, index)) continue;
      tiles.push({
        x: page.x * DISCOVERY_PAGE + (index % DISCOVERY_PAGE),
        y: page.y * DISCOVERY_PAGE + Math.floor(index / DISCOVERY_PAGE),
      });
      if (tiles.length > MAX_DISCOVERY_TILES) return tiles;
    }
  }
  return tiles;
}

export type DiscoveryClaim = { seed: string; pages: DiscoveryPage[] };

export function readClaim(raw: unknown): DiscoveryClaim | undefined {
  if (!raw || typeof raw !== "object") return;
  const claim = raw as Record<string, unknown>;
  if (typeof claim.seed !== "string" || !Array.isArray(claim.pages)) return;
  if (claim.pages.length > MAX_DISCOVERY_CLAIM_PAGES) return;
  const pages: DiscoveryPage[] = [];
  for (const entry of claim.pages) {
    const page = readPage(entry);
    if (!page) return;
    pages.push(page);
  }
  return { seed: claim.seed, pages };
}

/** Client reports never add tiles. Oversized or unvisited claims are rejected. */
export function claimAllowed(
  claim: DiscoveryClaim, book: DiscoveryBook, seed: string, x: number, y: number,
): boolean {
  if (claim.seed !== seed) return false;
  if (claim.pages.length > MAX_DISCOVERY_CLAIM_PAGES) return false;
  const here = worldTile(x, y);
  for (const tile of claimedTiles(claim.pages)) {
    if (tile.x === here.x && tile.y === here.y) continue;
    if (!hasTile(book, seed, tile.x, tile.y)) return false;
  }
  return true;
}

export function claimOversized(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const pages = (raw as { pages?: unknown }).pages;
  return Array.isArray(pages) && pages.length > MAX_DISCOVERY_CLAIM_PAGES;
}
