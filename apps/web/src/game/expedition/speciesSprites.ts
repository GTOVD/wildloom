/** Creature sprites loaded from apps/web/public/art/species. */

const cache = new Map<string, HTMLImageElement | "missing" | "loading">();
const tinted = new Map<string, HTMLCanvasElement>();

const CAST_FILE: Record<string, string> = {
  TH: "ember", ember: "ember",
  AQ: "tide", tide: "tide",
  FL: "bloom", bloom: "bloom",
  GA: "volt", volt: "volt",
  CY: "frost", frost: "frost",
  MI: "stone", stone: "stone", ferro: "ferro",
  AE: "zephyr", zephyr: "zephyr",
  VO: "umbra", umbra: "umbra",
  LU: "lux", lux: "lux",
  SO: "zephyr", CR: "bloom", PL: "ember",
};

const AFFINITY_TINT: Record<string, string> = {
  TH: "#ff6b3d", CY: "#7ec8e3", AQ: "#1f78d1", GA: "#f4d03f",
  MI: "#8b6f47", FL: "#3c9a4a", AE: "#cfd8dc", LU: "#fff7a6",
  VO: "#3a1f5e", SO: "#b066d6", CR: "#9aff66", PL: "#ff4d8b",
};

const AFFINITY_IDS = new Set(["TH", "CY", "AQ", "GA", "MI", "FL", "AE", "LU", "VO", "SO", "CR", "PL"]);
const LEGACY_AFFINITY: Record<string, string> = {
  EMBER: "TH", FROST: "CY", TIDE: "AQ", VOLT: "GA", STONE: "MI",
  BLOOM: "FL", ZEPHYR: "AE", LUX: "LU", UMBRA: "VO", FERRO: "MI",
};

export function isCatalogSpecies(speciesId: string | undefined): speciesId is string {
  return !!speciesId && /^\d{3}$/.test(speciesId) && Number(speciesId) >= 1 && Number(speciesId) <= 100;
}

function affinityId(element: string | undefined): string | undefined {
  if (!element) return;
  const id = element.toUpperCase();
  if (AFFINITY_IDS.has(id)) return id;
  return LEGACY_AFFINITY[id];
}

export function castSpriteName(speciesId: string | undefined, element?: string): string | undefined {
  if (speciesId?.startsWith("cast:")) return speciesId.slice(5);
  if (isCatalogSpecies(speciesId)) return;
  if (!element) return;
  return CAST_FILE[element] ?? CAST_FILE[element.toUpperCase()] ?? CAST_FILE[element.toLowerCase()];
}

function variantUrl(stem: string, element?: string): string | undefined {
  const affinity = affinityId(element);
  if (!affinity) return;
  const variant = `/art/species/${stem}-${affinity}.png`;
  return cache.get(variant) === "missing" ? undefined : variant;
}

export function speciesSpriteUrl(speciesId: string | undefined, element?: string): string | undefined {
  if (isCatalogSpecies(speciesId)) {
    return variantUrl(speciesId, element) ?? `/art/species/${speciesId}.png`;
  }
  const cast = castSpriteName(speciesId, element);
  if (!cast) return;
  return variantUrl(cast, element) ?? `/art/species/${cast}.png`;
}

function loadUrl(url: string): HTMLImageElement | undefined {
  if (typeof Image === "undefined") return;
  const hit = cache.get(url);
  if (hit === "missing" || hit === "loading") return;
  if (hit) return hit.complete && hit.naturalWidth > 0 ? hit : undefined;
  const image = new Image();
  cache.set(url, "loading");
  image.onload = () => { cache.set(url, image.naturalWidth > 0 ? image : "missing"); };
  image.onerror = () => { cache.set(url, "missing"); };
  image.src = url;
  return;
}

export function loadSpeciesSprite(speciesId: string | undefined, element?: string): HTMLImageElement | undefined {
  const url = speciesSpriteUrl(speciesId, element);
  return url ? loadUrl(url) : undefined;
}

export function speciesSpritePending(speciesId: string | undefined, element?: string): boolean {
  const url = speciesSpriteUrl(speciesId, element);
  if (!url || typeof Image === "undefined") return false;
  const hit = cache.get(url);
  if (hit === "missing") return false;
  if (hit && hit !== "loading") return !(hit.complete && hit.naturalWidth > 0);
  loadUrl(url);
  return true;
}

function tintedSprite(key: string, image: HTMLImageElement, element: string | undefined) {
  const affinity = affinityId(element);
  const tint = affinity ? AFFINITY_TINT[affinity] : undefined;
  if (!tint) return image;
  const cacheKey = `${key}:${tint}`;
  const hit = tinted.get(cacheKey);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  tinted.set(cacheKey, canvas);
  return canvas;
}

export function drawSpeciesSprite(
  ctx: CanvasRenderingContext2D,
  speciesId: string | undefined,
  x: number,
  y: number,
  size: number,
  element?: string,
): boolean {
  const image = loadSpeciesSprite(speciesId, element);
  if (!image) return false;
  const stem = isCatalogSpecies(speciesId) ? speciesId : castSpriteName(speciesId, element);
  const affinity = affinityId(element);
  const loadedVariant = stem && affinity ? `/art/species/${stem}-${affinity}.png` : undefined;
  const variantLoaded = !!loadedVariant && cache.get(loadedVariant) === image;
  const catalog = isCatalogSpecies(speciesId);
  const art = catalog && !variantLoaded ? tintedSprite(speciesId, image, element) : image;
  const w = size * 1.15;
  const h = size * 1.15;
  ctx.drawImage(art, x - w / 2, y - h * 0.72, w, h);
  return true;
}
