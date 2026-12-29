import { WORLD_TILE_PX, bridgeAt, bridgeAxis, createWorld, hashSeed, tileAt, trailDistance } from "@wildloom/worldgen";
import { createScenery } from "./collision";
import { oval, random, TAU, type Leaves, type Prop } from "./woodland";

export const TILE = 54;
export const PATCH = 6; // tiles
export const SPAN = PATCH * TILE;
const RES = 27; // colour samples per tile, underneath the full-resolution brushwork
const SEA = "deep_ocean_trench";
const DUNE = "prismatic_salt_flat";

const meadow = 0x80ba52;
const biomes: Record<string, number> = {
  neutral_arena: meadow,
  ancient_rainforest: 0x51aa5d,
  [DUNE]: 0xb1c75f,
  [SEA]: 0xe9c780,
  tundra_shelf: 0xc0dddf,
  magma_chamber: 0x904b41,
  volcanic_rift: 0xb07750,
  crystalline_cavern: 0x867fc1,
  thunderhead_storm: 0x60928b,
  near_vacuum_expanse: 0x564e8e,
};

export type Scenery = {
  kind: Prop;
  leaves: Leaves;
  variant: number;
  x: number;
  y: number;
  scale: number;
};

type TerrainPatch = {
  floor: HTMLCanvasElement;
  props: Scenery[];
  waves: { x: number; y: number; phase: number; size: number }[];
};

function hash(x: number, y: number, seed: number) {
  let n = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(y, 0x739a2d97) ^ seed;
  n = Math.imul(n ^ n >>> 16, 0x7feb352d);
  n = Math.imul(n ^ n >>> 15, 0x846ca68b);
  return (n ^ n >>> 16) >>> 0;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number) => a * a * (3 - 2 * a);
const unit = (a: number) => Math.min(1, Math.max(0, a));

function noise(x: number, y: number, seed: number) {
  const i = Math.floor(x), j = Math.floor(y);
  const tx = smooth(x - i), ty = smooth(y - j);
  return mix(
    mix(hash(i, j, seed), hash(i + 1, j, seed), tx),
    mix(hash(i, j + 1, seed), hash(i + 1, j + 1, seed), tx),
    ty,
  ) / 0x80000000 - 1;
}

// C05 station trails. Distance comes from worldgen so painted dirt, pebbles
// and scenery clearance share one network. Deep water stays unpainted
// unless a bridge occupies that tile.

function grass(c: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  c.beginPath();
  c.moveTo(x - size * .44, y);
  c.lineTo(x - size, y - size * .7);
  c.quadraticCurveTo(x - .5 * size, y - size * .6, x - size * .17, y - size * .23);
  c.lineTo(x - .15 * size, y - size);
  c.lineTo(x + .2 * size, y - size * .24);
  c.lineTo(x + size, y - size * .78);
  c.lineTo(x + size * .46, y);
  c.fillStyle = color;
  c.fill();
}

type Sample = { id: string; r: number; g: number; b: number; sea: number; bridge: boolean };

export function createTerrain(seed: string) {
  const world = createWorld(seed), salt = hashSeed(seed);
  const samples = new Map<string, Sample>();
  const cache = new Map<string, TerrainPatch>();
  const scenery = createScenery(seed);
  const canvasPerWorld = TILE / WORLD_TILE_PX;
  function sample(tx: number, ty: number): Sample {
    const key = `${tx}:${ty}`;
    const hit = samples.get(key);
    if (hit) return hit;
    const id = tileAt(world, tx, ty).primary;
    const color = biomes[id] ?? meadow;
    const deck = id === SEA && bridgeAt(seed, tx, ty);
    const s = { id, r: color >> 16, g: color >> 8 & 255, b: color & 255, sea: id === SEA && !deck ? 1 : 0, bridge: deck };
    if (samples.size > 8192) {
      samples.clear();
      world.memo.clear();
    }
    samples.set(key, s);
    return s;
  }

  function paint(px: number, py: number): TerrainPatch {
    // A halo of real neighbours on every side lets both the colour field
    // and the little foreground marks continue across cached patch borders.
    const ox = px * PATCH, oy = py * PATCH, stride = PATCH + 4;
    const grid: Sample[] = [];
    for (let j = -2; j < PATCH + 2; j++) {
      for (let i = -2; i < PATCH + 2; i++) grid.push(sample(ox + i, oy + j));
    }
    // Soften staircase corners, but keep every tile centre on the right
    // side of the shoreline, even for one-tile islands and narrow streams.
    const shore = new Float32Array(grid.length);
    for (let j = 1; j < stride - 1; j++) {
      for (let i = 1; i < stride - 1; i++) {
        const k = j * stride + i;
        const centre = grid[k]!.sea;
        const adjacent = grid[k - 1]!.sea + grid[k + 1]!.sea + grid[k - stride]!.sea + grid[k + stride]!.sea;
        const corners = grid[k - stride - 1]!.sea + grid[k - stride + 1]!.sea +
          grid[k + stride - 1]!.sea + grid[k + stride + 1]!.sea;
        const blurred = (centre * 4 + adjacent * 2 + corners) / 16;
        shore[k] = centre ? Math.max(.64, blurred) : Math.min(.36, blurred);
      }
    }
    const floor = document.createElement("canvas");
    const size = PATCH * RES + 2;
    floor.width = floor.height = size * 3;
    const c = floor.getContext("2d", { alpha: false })!;
    const base = document.createElement("canvas");
    base.width = base.height = size;
    const brush = base.getContext("2d")!;
    const pixels = brush.createImageData(size, size);
    const data = pixels.data;
    let offset = 0;
    for (let j = 0; j < size; j++) {
      const y = oy + (j - .5) / RES;
      for (let i = 0; i < size; i++) {
        const x = ox + (i - .5) / RES;
        const broad = noise(x * .35, y * .35, salt);
        const mid = noise(x * 1.6, y * 1.6, salt + 1);
        const fine = noise(x * 6, y * 6, salt + 2);
        const grit = (hash(ox * RES + i, oy * RES + j, salt) / 0xffffffff - .5);
        const sx = x - ox + 1.5 + mid * .062 + fine * .014;
        const sy = y - oy + 1.5 + broad * .082 - fine * .022;
        const k = Math.floor(sx) + Math.floor(sy) * stride;
        const a = grid[k]!, b = grid[k + 1]!, d = grid[k + stride]!, e = grid[k + stride + 1]!;
        const tx = sx % 1, ty = sy % 1;
        const water = mix(mix(shore[k]!, shore[k + 1]!, tx), mix(shore[k + stride]!, shore[k + stride + 1]!, tx), ty);
        let r: number, g: number, blue: number;
        const deck = bridgeAt(seed, Math.floor(x), Math.floor(y));
        if (deck) {
          const axis = bridgeAxis(seed, Math.floor(x), Math.floor(y)) ?? "ew";
          const along = axis === "ew" ? y : x;
          const across = axis === "ew" ? x : y;
          const plank = Math.abs((along * 7) % 1 - .5);
          const rail = Math.min(across - Math.floor(across), 1 - (across - Math.floor(across)));
          const grain = grit * 10 + fine * 8 + mid * 6;
          r = 118 + grain - plank * 28;
          g = 78 + grain * .7 - plank * 18;
          blue = 42 + grain * .35 - plank * 10;
          if (rail < .08) {
            r -= 28; g -= 20; blue -= 12;
          }
        } else if (water > .5) {
          const foam = unit((.54 - water) * 32);
          const shallows = unit((1 - water) * 2);
          const streak = noise(x * 2.2 + mid * .4, y * 9 + mid * 1.5, salt);
          const glint = Math.max(0, streak - .55) * 56;
          const light = broad * 20 + mid * 6 + streak * 5 + grit * 3 + glint;
          r = 18 + shallows * 62 + light * .6 + foam * 123;
          g = 148 + shallows * 65 + light + foam * 39;
          blue = 167 + shallows * 26 + light * .55 + foam * 50;
        } else {
          const light = broad * 26 + mid * 9 + fine * 6 + grit * 6;
          r = mix(mix(a.r, b.r, tx), mix(d.r, e.r, tx), ty) + light * 1.35;
          g = mix(mix(a.g, b.g, tx), mix(d.g, e.g, tx), ty) + light * .87;
          blue = mix(mix(a.b, b.b, tx), mix(d.b, e.b, tx), ty) + light * .14;
          const road = trailDistance(seed, x, y) + mid * .13 + fine * .074 + grit * .05;
          const beach = unit((water - .095) * 4.3);
          const amount = Math.max(smooth(beach), smooth(unit((.84 - road + broad * .14) * 2.8)));
          if (amount > 0) {
            const shift = mid * 10 + fine * 7 + grit * 8 + broad * 9 + beach * 14;
            const edge = Math.max(0, road - .32) * 36 * (1 - beach);
            const lip = water > .44 ? (water > .48 ? 30 : -19) : 0;
            r = mix(r, 224 + shift - edge + lip, amount);
            g = mix(g, 186 + shift - edge + lip, amount);
            blue = mix(blue, 113 + shift - edge + lip, amount);
          }
        }
        data[offset++] = r;
        data[offset++] = g;
        data[offset++] = blue;
        data[offset++] = 255;
      }
    }
    brush.putImageData(pixels, 0, 0);
    c.drawImage(base, 0, 0, floor.width, floor.height);
    c.translate(3, 3);
    c.scale(1.5, 1.5);
    const props: Scenery[] = [], waves: TerrainPatch["waves"] = [];
    for (let j = -1; j <= PATCH; j++) {
      for (let i = -1; i <= PATCH; i++) {
        const x = ox + i, y = oy + j;
        const rng = random(hash(x, y, salt));
        const tile = grid[(j + 2) * stride + i + 2]!;
        const { id } = tile;
        const sea = id === SEA && !tile.bridge;
        const inside = i >= 0 && i < PATCH && j >= 0 && j < PATCH;
        for (let s = 0; s < (sea ? 9 : 17); s++) {
          const u = rng(), v = rng();
          const ax = (i + u) * TILE, ay = (j + v) * TILE;
          const light = rng() < .53;
          const length = 1 + rng() * 5;
          if (sea) {
            oval(c, light ? "#9bfff534" : "#095b8629", ax, ay, length * 2, .55 + rng() * 1.4, -.08);
            if (s === 0 && rng() < .7 && inside) {
              waves.push({ x: (x + u) * TILE, y: (y + v) * TILE, phase: rng() * TAU, size: length });
            }
          } else if (trailDistance(seed, x + u, y + v) < .61 || (id === DUNE && rng() < .55)) {
            oval(c, light ? "#fff2ad62" : "#9452223d", ax, ay, length * .7, length * .29, rng() - .5);
          } else if (s < 4) {
            grass(c, ax, ay, length + 2, light ? "#edff856e" : "#1458374c");
          } else {
            oval(c, light ? "#e8ff852e" : "#075b4626", ax, ay, length, .5 + rng() * 1.2, rng() - .68);
          }
        }
        if (!inside) continue;
        const placed = scenery.propAt(x, y);
        if (placed) {
          props.push({
            kind: placed.kind,
            leaves: placed.leaves,
            variant: placed.variant,
            x: placed.x * canvasPerWorld,
            y: placed.y * canvasPerWorld,
            scale: placed.scale,
          });
        }
      }
    }
    return { floor, props, waves };
  }

  return {
    swimming: (x: number, y: number) => {
      const tile = sample(Math.floor(x / 16), Math.floor(y / 16));
      return tile.id === SEA && !tile.bridge;
    },
    cached: (px: number, py: number) => cache.has(`${px}:${py}`),
    stats() {
      let bytes = 0;
      for (const patch of cache.values()) bytes += patch.floor.width * patch.floor.height * 4;
      return { patches: cache.size, samples: samples.size, bytes };
    },
    patch(px: number, py: number, capacity: number) {
      const key = `${px}:${py}`;
      const patch = cache.get(key) ?? paint(px, py);
      cache.delete(key);
      cache.set(key, patch);
      while (cache.size > capacity) cache.delete(cache.keys().next().value!);
      return patch;
    },
  };
}
