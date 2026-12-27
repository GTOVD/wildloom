#!/usr/bin/env node
// tools/make-sprites.mjs — Wildloom pixel-art asset generator (zero dependencies).
// Retro 16-bit style (Zelda:ALttP / Stardew / Gen-1 Pokémon) PNGs into
// apps/godot-client/assets/ plus preview sheets into tools/.
// Run: node tools/make-sprites.mjs

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = join(ROOT, "apps", "godot-client", "assets");

// ---------- color utils ----------
function hex(h) {
  h = h.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function shade(rgb, f) { return rgb.map(v => Math.max(0, Math.min(255, Math.round(v * f)))); }
function mix(a, b, t) { return a.map((v, i) => Math.round(v + (b[i] - v) * t)); }

// ---------- PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * stride + 1);
  }
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- image helpers ----------
function makeImg(w, h) { return { w, h, d: new Uint8Array(w * h * 4) }; }
function setPx(img, x, y, rgb, a = 255) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  const i = (y * img.w + x) * 4;
  img.d[i] = rgb[0]; img.d[i + 1] = rgb[1]; img.d[i + 2] = rgb[2]; img.d[i + 3] = a;
}
function getPx(img, x, y) {
  const i = (y * img.w + x) * 4;
  return [img.d[i], img.d[i + 1], img.d[i + 2], img.d[i + 3]];
}
function fillRect(img, x, y, w, h, rgb) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) setPx(img, i, j, rgb);
}
// Alpha-composite rgb over whatever is already at (x, y).
function blendPx(img, x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  const i = (y * img.w + x) * 4;
  img.d[i] = Math.round(img.d[i] * (1 - a) + rgb[0] * a);
  img.d[i + 1] = Math.round(img.d[i + 1] * (1 - a) + rgb[1] * a);
  img.d[i + 2] = Math.round(img.d[i + 2] * (1 - a) + rgb[2] * a);
}
function fillEllipse(img, cx, cy, rx, ry, rgb) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) setPx(img, x, y, rgb);
    }
}
function outlineEllipse(img, cx, cy, rx, ry, rgb) {
  for (let y = Math.floor(cy - ry) - 1; y <= Math.ceil(cy + ry) + 1; y++)
    for (let x = Math.floor(cx - rx) - 1; x <= Math.ceil(cx + rx) + 1; x++) {
      const ox = (x - cx) / (rx + 1), oy = (y - cy) / (ry + 1);
      const inOuter = ox * ox + oy * oy <= 1;
      const ix = (x - cx) / rx, iy = (y - cy) / ry;
      const inInner = ix * ix + iy * iy <= 1;
      if (inOuter && !inInner) setPx(img, x, y, rgb);
    }
}
function shadeEllipse(img, cx, cy, rx, ry, dark, light) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const q = dx * dx + dy * dy;
      if (q > 1) continue;
      if (dy > 0.3) setPx(img, x, y, dark);
      else if (dx < -0.3 && dy < -0.35 && q < 0.75) setPx(img, x, y, light);
    }
}
function line(img, x0, y0, x1, y1, rgb) {
  let dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    setPx(img, x0, y0, rgb);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function hashNoise(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------- grid rendering ----------
function renderGridAt(img, rows, palette, ox, oy, label) {
  const w = rows[0].length;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    if (row.length !== w) throw new Error(`${label}: row ${y} length ${row.length} != ${w}`);
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      if (ch === "." || ch === " ") continue;
      const col = palette[ch];
      if (!col) throw new Error(`${label}: unknown char '${ch}' at (${x},${y})`);
      setPx(img, ox + x, oy + y, col);
    }
  }
}
function stamp(img, x, y, rows, palette) {
  for (let dy = 0; dy < rows.length; dy++)
    for (let dx = 0; dx < rows[dy].length; dx++) {
      const ch = rows[dy][dx];
      if (ch === "." || ch === " ") continue;
      const col = palette[ch];
      if (col) setPx(img, x + dx, y + dy, col);
    }
}
function mirrorRows(rows) { return rows.map(r => r.split("").reverse().join("")); }

// ---------- output helpers ----------
function savePNG(path, img) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, encodePNG(img.w, img.h, img.d));
}
function blitScaled(dst, src, dx, dy, scale) {
  for (let sy = 0; sy < src.h; sy++)
    for (let sx = 0; sx < src.w; sx++) {
      const p = getPx(src, sx, sy);
      if (p[3] === 0) continue;
      for (let j = 0; j < scale; j++)
        for (let i = 0; i < scale; i++)
          setPx(dst, dx + sx * scale + i, dy + sy * scale + j, [p[0], p[1], p[2]], p[3]);
    }
}

// ---------- shared sprite outline pass ----------
// Adds a 1px dark border around any transparent pixel touching opaque art.
function outline(img, rgb) {
  const add = [];
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      if (getPx(img, x, y)[3] > 0) continue;
      const near =
        (x > 0 && getPx(img, x - 1, y)[3] > 0) ||
        (x < img.w - 1 && getPx(img, x + 1, y)[3] > 0) ||
        (y > 0 && getPx(img, x, y - 1)[3] > 0) ||
        (y < img.h - 1 && getPx(img, x, y + 1)[3] > 0);
      if (near) add.push([x, y]);
    }
  for (const [x, y] of add) setPx(img, x, y, rgb);
}

// ---------- tiles ----------
const TILE = 16;
const TERRAIN_KEYS = ["grass","tall_grass","water","sand","rock","snow","volcanic","crystal","storm","void","path"];

const TILE_PAL = {
  grass:      { base:"#4ca259", dark:"#3d8a4a", light:"#5cb568" },
  tall_grass: { base:"#3f8f4a", dark:"#2f7040", light:"#4ca259" },
  water:      { base:"#3f6fd8", dark:"#2f56b0", light:"#5f8fe0", foam:"#cfe6f8" },
  sand:       { base:"#e0cf9a", dark:"#c8b47e", light:"#eedeae" },
  rock:       { base:"#9a7a4c", dark:"#7a5c34", light:"#b0905e", crack:"#6b4e2a" },
  snow:       { base:"#e8f0f6", dark:"#c8d4e2", light:"#f4f8fb", shadow:"#aebdd0" },
  volcanic:   { base:"#4a3a34", dark:"#3a2c26", light:"#5e4a42", crack:"#f2762f", crack2:"#d8541e", ember:"#ffb24a" },
  crystal:    { base:"#5e549e", dark:"#4a4280", light:"#7a6cc0", shard:"#b9aef2", shine:"#eae6fb" },
  storm:      { base:"#4a5a70", dark:"#3a4658", light:"#5e7088", rain:"#8aa2bc", flash:"#e8f4ff" },
  void:       { base:"#1a1430", dark:"#120e24", light:"#2a2048", star1:"#f4f2ff", star2:"#b8aef0", star3:"#7a6cc0" },
  path:       { base:"#a8865a", dark:"#8a6a42", light:"#bc9a6c", stone:"#7a5c34" }
};

const DENSITY = { grass:.05, tall_grass:.07, water:.02, sand:.05, rock:.06, snow:.03, volcanic:.07, crystal:.05, storm:.05, void:.04, path:.05 };

// Random speckle texture only on rough terrain. Grass, tall grass, water, sand
// and paths get near-flat bases plus structured decals — the clean hand-tiled
// look of ALttP — instead of noise static.
const NOISE = { grass:false, tall_grass:false, water:false, sand:false, rock:true, snow:true, volcanic:true, crystal:true, storm:true, void:true, path:false };

const DECALS = {
  grass(img, P, rng, v) {
    // Structured tufts at fixed spots per variant — hand-placed grass detail
    // instead of random speckle. Each tuft: dark blades with a light tip.
    const spots = [
      [[3, 7], [10, 12]],
      [[7, 4], [12, 9]],
      [[4, 11], [11, 6]],
      [[9, 8], [2, 5]],
      [[6, 12], [13, 7]],
      [[12, 4], [5, 9]]
    ];
    for (const [tx, ty] of spots[v]) {
      setPx(img, tx - 1, ty, hex(P.dark));
      setPx(img, tx, ty, hex(P.dark));
      setPx(img, tx + 1, ty, hex(P.dark));
      setPx(img, tx - 1, ty - 1, hex(P.dark));
      setPx(img, tx, ty - 1, hex(P.light));
      setPx(img, tx + 1, ty - 1, hex(P.light));
    }
    if (v === 1) { setPx(img, 11, 4, hex("#e8a06a")); }
    if (v === 2) { setPx(img, 4, 11, hex("#e8a06a")); }
  },
  tall_grass(img, P, rng, v) {
    // Dense staggered blade field at fixed heights per variant — reads as
    // ALttP's cuttable tall grass instead of noise.
    for (let x = 0; x < TILE; x++) {
      const h = 5 + ((x + v * 3) % 3);
      const top = TILE - 1 - h;
      for (let y = TILE - 1; y >= top; y--) setPx(img, x, y, hex(P.dark));
      setPx(img, x, top, hex(P.light));
      if ((x + v) % 4 === 0) setPx(img, x, top - 1, hex(P.light));
    }
  },
  water(img, P, rng, v) {
    // Structured wave set per variant: a light crest arc over a dark trough,
    // fixed positions, no speckle — ALttP's clean water tiles.
    const spots = [[4, 5], [9, 9], [6, 12], [11, 4], [3, 10], [8, 7]];
    const [wx, wy] = spots[v];
    setPx(img, wx, wy, hex(P.light));
    setPx(img, wx + 1, wy - 1, hex(P.light));
    setPx(img, wx + 2, wy - 1, hex(P.light));
    setPx(img, wx + 3, wy, hex(P.light));
    setPx(img, wx + 1, wy + 1, hex(P.dark));
    setPx(img, wx + 2, wy + 1, hex(P.dark));
    if (v === 2) { setPx(img, 12, 12, hex(P.foam)); }
  },
  sand(img, P, rng, v) {
    // Wind ripples: light crests over dark troughs, plus grit.
    for (let i = 0; i < 2; i++) {
      const x0 = 2 + ((rng() * 7) | 0), y0 = 4 + ((rng() * 8) | 0);
      setPx(img, x0, y0, hex(P.light)); setPx(img, x0 + 1, y0 - 1, hex(P.light));
      setPx(img, x0 + 2, y0 - 1, hex(P.light)); setPx(img, x0 + 3, y0, hex(P.light));
      setPx(img, x0 + 1, y0 + 1, hex(P.dark)); setPx(img, x0 + 2, y0 + 1, hex(P.dark));
    }
    for (let i = 0; i < 5; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.dark));
    if (v === 2) { setPx(img, 11, 10, hex("#f4efe2")); setPx(img, 12, 10, hex(P.dark)); setPx(img, 12, 11, hex(P.dark)); }
  },
  rock(img, P, rng, v) {
    // Contour striations: near-continuous dark bands per variant, plus pits.
    for (const y of [3, 8, 12]) {
      const gap = 2 + ((hashSeed(v * 7 + y) * 9) | 0);
      for (let x = 0; x < TILE; x++) {
        if (Math.abs(x - gap) <= 1) continue;
        setPx(img, x, y, hex(P.dark));
      }
    }
    for (let i = 0; i < 3; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.crack));
    if (v === 1) { setPx(img, 4, 5, hex(P.light)); setPx(img, 5, 5, hex(P.light)); }
  },
  snow(img, P, rng, v) {
    // Drift bands with shadowed undersides, sparkles, soft dips.
    for (let band = 0; band < 2; band++) {
      const y0 = 2 + ((rng() * 9) | 0) + band * 5;
      const ph = rng() * 6;
      for (let x = 0; x < TILE; x++) {
        const y = ((y0 + Math.round(Math.sin((x + ph) * 0.7) * 2)) % TILE + TILE) % TILE;
        setPx(img, x, y, hex(P.shadow));
        if (y > 0) setPx(img, x, y - 1, hex(P.light));
      }
    }
    for (let i = 0; i < 3; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex("#ffffff"));
    const cx = 3 + ((rng() * 9) | 0), cy = 3 + ((rng() * 9) | 0);
    fillEllipse(img, cx, cy, 2, 1.5, hex(P.dark));
  },
  volcanic(img, P, rng, v) {
    // Glowing lava crack with ember sparks, plus basalt pits.
    let x = 2 + ((rng() * 4) | 0), y = 3 + ((rng() * 8) | 0);
    for (let s = 0; s < 9; s++) {
      setPx(img, x, y, hex(P.crack));
      setPx(img, x, y + 1, hex(P.crack2));
      if (rng() < 0.6) setPx(img, Math.min(TILE - 1, x + 1), y, hex(P.ember));
      x += 1 + ((rng() * 2) | 0); y += ((rng() * 3) | 0) - 1;
      x = Math.max(0, Math.min(TILE - 1, x)); y = Math.max(0, Math.min(TILE - 1, y));
    }
    for (let i = 0; i < 5; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.dark));
  },
  crystal(img, P, rng, v) {
    // Shard clusters on only some tiles, low-contrast faceted bumps.
    const clusters = v === 2 ? 2 : 1;
    for (let c = 0; c < clusters; c++) {
      if (rng() > 0.45) continue;
      const cx = 3 + ((rng() * 9) | 0), cy = 4 + ((rng() * 8) | 0);
      setPx(img, cx, cy - 2, hex(P.shine));
      setPx(img, cx - 1, cy - 1, hex(P.light)); setPx(img, cx, cy - 1, hex(P.light)); setPx(img, cx + 1, cy - 1, hex(P.light));
      setPx(img, cx - 1, cy, hex(P.light)); setPx(img, cx, cy, hex(P.light)); setPx(img, cx + 1, cy, hex(P.dark));
      setPx(img, cx, cy + 1, hex(P.dark));
    }
    for (let i = 0; i < 4; i++) blendPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.dark), 0.5);
  },
  storm(img, P, rng, v) {
    // Rolling cloud shadows (only on some tiles) with lit tops, sparse rain.
    if (rng() < 0.5) {
      const cx = 3 + ((rng() * 9) | 0), cy = 3 + ((rng() * 9) | 0);
      fillEllipse(img, cx, cy, 3, 2, hex(P.dark));
      fillEllipse(img, cx, cy - 1, 2, 1.5, hex(P.light));
    }
    if (rng() < 0.55) {
      const drops = 1 + ((rng() * 2) | 0);
      for (let i = 0; i < drops; i++) {
        const x = 1 + ((rng() * 13) | 0), y = 1 + ((rng() * 10) | 0);
        setPx(img, x, y, hex(P.rain)); setPx(img, x + 1, y + 2, hex(P.rain));
      }
    }
    if (v === 2) {
      const x = 3 + ((rng() * 9) | 0), y = 2 + ((rng() * 4) | 0);
      setPx(img, x, y, hex(P.flash)); setPx(img, x + 1, y + 1, hex(P.flash)); setPx(img, x, y + 2, hex(P.flash));
    }
  },
  void(img, P, rng, v) {
    // Nebula wisp plus starfield.
    const cx = 4 + ((rng() * 8) | 0), cy = 4 + ((rng() * 8) | 0);
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const q = (dx * dx) / 16 + (dy * dy) / 4;
        if (q <= 1 && rng() < 0.5) blendPx(img, cx + dx, cy + dy, hex(P.star3), 0.35);
      }
    for (let i = 0; i < 6; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.star1));
    for (let i = 0; i < 4; i++) setPx(img, (rng() * 16) | 0, (rng() * 16) | 0, hex(P.star2));
    if (v === 1) {
      const sx = 4 + ((rng() * 8) | 0), sy = 4 + ((rng() * 8) | 0);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
        if (rng() < 0.6) setPx(img, sx + dx, sy + dy, hex(P.star3));
    }
  },
  path(img, P, rng, v) {
    // Smooth packed dirt: a few fixed grit specks and faint worn streaks.
    // ALttP paths are clean dirt roads, not cobblestone.
    const grit = [[3, 4], [9, 6], [5, 11], [12, 9], [7, 13], [13, 3]];
    for (let i = 0; i < 3; i++) {
      const [gx, gy] = grit[(i * 2 + v) % grit.length];
      setPx(img, gx, gy, hex(P.dark));
    }
    const sx = 2 + ((v * 3) % 8);
    setPx(img, sx, 3 + (v % 9), hex(P.light));
    setPx(img, sx + 1, 4 + (v % 9), hex(P.light));
  }
};

function nhash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
  const a = nhash(xi, yi, s), b = nhash(xi + 1, yi, s), c = nhash(xi, yi + 1, s), d2 = nhash(xi + 1, yi + 1, s);
  const t = a + (b - a) * sx, u = c + (d2 - c) * sx;
  return t + (u - t) * sy;
}

function makeTile(terrain, v) {
  const P = TILE_PAL[terrain];
  const img = makeImg(TILE, TILE);
  const rng = mulberry32((hashSeed(terrain + "_" + v) ^ Math.imul(v + 1, 7919)) >>> 0);
  // Per-variant base tint jitter, very subtle — reference tiles are near-flat.
  const j = Math.round((rng() * 2 - 1) * 3);
  const base = hex(P.base);
  fillRect(img, 0, 0, TILE, TILE, [
    Math.max(0, Math.min(255, base[0] + j)),
    Math.max(0, Math.min(255, base[1] + j)),
    Math.max(0, Math.min(255, base[2] + j))
  ]);
  const d = DENSITY[terrain];
  if (NOISE[terrain]) {
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        // Clumped texture: speckle only inside low-frequency patches so terrain
        // reads as organic blotches instead of a uniform dot matrix.
        if (vnoise((x + v * 6) / 5.5, (y + v * 3) / 5.5, 91) < 0.62) continue;
        const r = rng();
        if (r < d * 0.45) setPx(img, x, y, hex(P.dark));
        else if (r < d) setPx(img, x, y, hex(P.light));
      }
  }
  DECALS[terrain](img, P, rng, v);
  return img;
}

// ---------- props (16x16, transparent) ----------
const PROP_DEFS = {
  tree: {
    pal: { L:"#7ac87f", g:"#3f9149", G:"#2f7040", l:"#5cb568", t:"#7a5230", T:"#5e3d22" },
    rows: [
      "................",
      ".....lLgLg......",
      "....LLgggGG.....",
      "...LLgggggGG....",
      "..LLLgggggGGG...",
      "..LLggggggGGG...",
      "..LgggggggGGG...",
      "..LgggggggGGG...",
      "...LgggggGGG....",
      "....LgggGGG.....",
      ".......tT.......",
      ".......tT.......",
      ".......tT.......",
      "................",
      "................",
      "................"
    ]
  },
  pine: {
    pal: { L:"#4a9450", g:"#2c6e3a", G:"#245a2e", l:"#5ea464", t:"#6b4a2e", T:"#503722" },
    rows: [
      "................",
      ".......LL.......",
      "......LgG.......",
      "......LgG.......",
      ".....LLgGG......",
      ".....LggGG......",
      "....LLggGG......",
      "....LgggGG......",
      "...LLgggGGG.....",
      "...LggggGGG.....",
      "..LLggggGGGG....",
      "..LLggggGGGG....",
      ".LLgggggGGGGG...",
      ".......tT.......",
      ".......tT.......",
      "................"
    ]
  },
  rockprop: {
    pal: { r:"#9a7a4c", R:"#b0905e", d:"#6b4e2a" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      ".....RRRRR......",
      "....RRrrrRR.....",
      "...RrrRrrrrR....",
      "..RrrrrrrRrrR...",
      "..RrRrrrrrrrR...",
      "..RrrrRrrrrrR...",
      "..RrrrrrrrrrR...",
      "...RrrrrrrrR....",
      "..dRRrrrrRRd....",
      "..ddRRRRRRdd....",
      "...dddddddd.....",
      "................"
    ]
  },
  bush: {
    pal: { g:"#3f9149", G:"#2f7040", B:"#e86a6a", l:"#4ca259" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      ".....llll.......",
      "....llgggG......",
      "...llggBggG.....",
      "...lggggggG.....",
      "...lgBggggG.....",
      "...lgggggGG.....",
      "....lGGGGG......",
      ".....GGGG.......",
      "................",
      "................",
      "................",
      "................"
    ]
  },
  flower: {
    pal: { R:"#e86a6a", Y:"#f5d76e", G:"#3f9149", g:"#2f7040" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      "................",
      "......RR........",
      ".....RYR........",
      "......RR........",
      ".......G........",
      ".......G........",
      "......GG........",
      ".......G........",
      "................",
      "................",
      "................",
      "................"
    ]
  },
  shell: {
    pal: { P:"#f0b8c8", p:"#d88aa0", W:"#f8e4ec" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      "................",
      "................",
      ".....PPPP.......",
      "....PpPpPP......",
      "....PWpPPP......",
      ".....PPpP.......",
      "................",
      "................",
      "................",
      "................",
      "................",
      "................"
    ]
  },
  crystalprop: {
    pal: { S:"#b9aef2", s:"#8f84d8", W:"#eae6fb" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      ".......W........",
      "......SSW.......",
      "......SssS......",
      ".....SSssS......",
      ".....SsssS......",
      "....SSssssS.....",
      "....SsssssS.....",
      "...SSsssssssS...",
      "...ssssssssss...",
      "....ssssssss....",
      "................",
      "................"
    ]
  },
  larock: {
    pal: { r:"#4a3a34", d:"#3a2c26", C:"#f2762f", E:"#ffb24a" },
    rows: [
      "................",
      "................",
      "................",
      "................",
      "................",
      ".....rrrrr......",
      "....rrdrrrr.....",
      "...rrdCrrrrr....",
      "..rrrdrrdrrrr...",
      "..rrdrrrrdrrr...",
      "..rrrrCrrrrrr...",
      "...rrrrrrrrr....",
      "....rrrrrrr.....",
      "................",
      "................",
      "................"
    ]
  }
};

const PROP_OUTLINE = {
  tree:"#22331f", pine:"#1d3320", rockprop:"#4a3820", bush:"#22331f",
  flower:"#402a2a", shell:"#7a5560", crystalprop:"#4a4280", larock:"#241a16"
};

// Ground-shadow radius per prop (ellipse under the sprite, transparent pixels only).
const PROP_SHADOW = { tree:5, pine:4, rockprop:4, bush:4, flower:2, shell:2, crystalprop:3, larock:4 };

function makeProp(name) {
  const def = PROP_DEFS[name];
  const pal = {};
  for (const k in def.pal) pal[k] = hex(def.pal[k]);
  const img = makeImg(TILE, TILE);
  renderGridAt(img, def.rows, pal, 0, 0, name);
  outline(img, hex(PROP_OUTLINE[name]));
  // Soft ground shadow beneath the prop; only painted where nothing is drawn yet.
  const rx = PROP_SHADOW[name] || 4;
  const cx = 8, cy = 13;
  for (let y = cy - 2; y <= cy + 2; y++)
    for (let x = cx - rx; x <= cx + rx; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / 2;
      if (dx * dx + dy * dy > 1) continue;
      if (getPx(img, x, y)[3] === 0) setPx(img, x, y, [16, 12, 26], 88);
    }
  return img;
}

// ---------- trainers (16x16 frames, 2-frame 32x16 sheets) ----------
const FRONT = [
  "......hhh.......",
  ".....hhhhh......",
  "....hhhhhhh.....",
  "....hhhhhhh.....",
  ".....sesses.....",
  "......ssss......",
  ".....ccccc......",
  "....ccccccc.....",
  "...scccccccs....",
  "...scccccccs....",
  "....ccccccc.....",
  ".....ppppp......",
  ".....ppppp......",
  ".....p...p......",
  ".....b...b......",
  "................"
];

const BACK = [
  "......hhh.......",
  ".....hhhhh......",
  "....hhhhhhh.....",
  "....hhhhhhh.....",
  ".....hhhhh......",
  "......ssss......",
  ".....ccccc......",
  "....ccccccc.....",
  "...scccccccs....",
  "...scccccccs....",
  "....ccccccc.....",
  ".....ppppp......",
  ".....ppppp......",
  ".....p...p......",
  ".....b...b......",
  "................"
];

const SIDE_BODY = [
  "......hhh.......",
  ".....hhhhh......",
  "....hhhhhh......",
  "....hhhhhh......",
  "....sshh........",
  "....eshh........",
  ".....ss.........",
  ".....cccc.......",
  "....cccc........",
  "....cccc........",
  "....cccc........",
  ".....cc.........",
  "................",
  "................",
  "................",
  "................"
];

const SIDE_LEGS_A = [
  ".....pp.........",
  ".....pp.........",
  ".....bb.........",
  "................"
];
const SIDE_LEGS_B = [
  "....pp.p........",
  "....p..p........",
  "....b..b........",
  "................"
];

const COLORWAYS = [
  { h:"#5e3d22", c:"#c23a3a", p:"#2b3550" },
  { h:"#26213a", c:"#3a6ec2", p:"#26262e" },
  { h:"#3f9149", c:"#3f9149", p:"#5e4a3a" },
  { h:"#8a3f22", c:"#d88a3a", p:"#3a3a44" },
  { h:"#26213a", c:"#8f5ec2", p:"#2b3550" },
  { h:"#e8e4d8", c:"#c25a6e", p:"#3a4658" },
  { h:"#3a3a3a", c:"#4a9450", p:"#5e3d22" },
  { h:"#b0522f", c:"#3f6fd8", p:"#26262e" }
];

function trainerPalette(cw) {
  return { h: hex(cw.h), s: hex("#e8b48a"), e: hex("#26213a"), c: hex(cw.c), p: hex(cw.p), b: hex("#26213a") };
}

function trainerSheet(dir, cwIdx) {
  const P = trainerPalette(COLORWAYS[cwIdx]);
  const img = makeImg(32, 16);
  if (dir === "front" || dir === "back") {
    const rows = dir === "front" ? FRONT : BACK;
    renderGridAt(img, rows, P, 0, 0, dir + "A");
    renderGridAt(img, rows, P, 16, 1, dir + "B"); // 1px bob = idle animation
  } else {
    const body = dir === "right" ? mirrorRows(SIDE_BODY) : SIDE_BODY;
    const legsA = dir === "right" ? mirrorRows(SIDE_LEGS_A) : SIDE_LEGS_A;
    const legsB = dir === "right" ? mirrorRows(SIDE_LEGS_B) : SIDE_LEGS_B;
    renderGridAt(img, body, P, 0, 0, dir + "A_body");
    renderGridAt(img, legsA, P, 0, 12, dir + "A_legs");
    renderGridAt(img, body, P, 16, 0, dir + "B_body");
    renderGridAt(img, legsB, P, 16, 12, dir + "B_legs");
  }
  outline(img, hex("#221c30"));
  return img;
}

// ---------- creatures (24x24, code-drawn) ----------
function drawRustMite() {
  const img = makeImg(24, 24);
  const body = hex("#b4552f"), dark = hex("#8a3f22"), out = hex("#5e2c18");
  // legs first so body overlaps their tops
  line(img, 7, 15, 3, 20, dark); line(img, 16, 15, 20, 20, dark);
  line(img, 7, 12, 2, 13, dark); line(img, 16, 12, 21, 13, dark);
  line(img, 8, 18, 5, 22, dark); line(img, 15, 18, 18, 22, dark);
  // antennae
  line(img, 9, 8, 6, 3, dark); line(img, 14, 8, 17, 3, dark);
  setPx(img, 6, 3, out); setPx(img, 17, 3, out);
  // body + shading
  fillEllipse(img, 12, 14, 7, 6, body);
  shadeEllipse(img, 12, 14, 7, 6, dark, mix(body, [255, 255, 255], 0.3));
  // segment ridges
  for (const x of [8, 11, 14, 17]) line(img, x, 9, x, 19, dark);
  // eyes
  fillRect(img, 8, 11, 2, 2, hex("#ffd9a0")); fillRect(img, 14, 11, 2, 2, hex("#ffd9a0"));
  setPx(img, 9, 12, out); setPx(img, 15, 12, out);
  // mouthparts
  setPx(img, 10, 18, out); setPx(img, 13, 18, out);
  outline(img, out);
  return img;
}

function drawBogWisp() {
  const img = makeImg(24, 24);
  const g = hex("#46c8a8"), d = hex("#2f9e86"), core = hex("#aef2d8"), deep = hex("#1e6e5c");
  // flame tip
  fillEllipse(img, 12, 5, 2, 3, g);
  fillEllipse(img, 12, 6, 3, 3, g);
  // ghost body
  fillEllipse(img, 12, 14, 7, 8, g);
  shadeEllipse(img, 12, 14, 7, 8, d, core);
  // inner glow
  fillEllipse(img, 12, 15, 3, 4, core);
  // trailing wisps
  setPx(img, 8, 21, d); setPx(img, 15, 22, d); setPx(img, 12, 22, d);
  // eye sockets
  fillRect(img, 8, 12, 2, 3, deep); fillRect(img, 14, 12, 2, 3, deep);
  // mouth
  fillRect(img, 11, 17, 2, 1, deep);
  outline(img, deep);
  return img;
}

function drawThornHound() {
  const img = makeImg(24, 24);
  const fur = hex("#7a5a3f"), furD = hex("#5e4430"), thorn = hex("#4a6e33");
  const eye = hex("#e84a3a"), out = hex("#2e2418");
  // legs
  fillRect(img, 6, 16, 2, 6, furD); fillRect(img, 15, 16, 2, 6, furD);
  fillRect(img, 9, 17, 2, 5, fur); fillRect(img, 12, 17, 2, 5, fur);
  // body
  fillEllipse(img, 12, 14, 8, 5, fur);
  shadeEllipse(img, 12, 14, 8, 5, furD, mix(fur, [255, 255, 255], 0.25));
  // head (front-left)
  fillEllipse(img, 5, 10, 4, 3, fur);
  shadeEllipse(img, 5, 10, 4, 3, furD, mix(fur, [255, 255, 255], 0.25));
  // ears
  fillRect(img, 3, 5, 2, 3, furD); fillRect(img, 6, 4, 2, 3, furD);
  // snout + nose
  fillRect(img, 1, 11, 3, 2, furD); setPx(img, 1, 11, out);
  // eyes
  setPx(img, 4, 9, eye); setPx(img, 6, 9, eye);
  // thorn spikes along the back
  for (const x of [8, 11, 14, 17]) {
    line(img, x, 9, x, 5, thorn);
    setPx(img, x, 4, thorn); setPx(img, x + 1, 5, thorn); setPx(img, x - 1, 6, thorn);
  }
  // tail with thorn tip
  line(img, 19, 13, 22, 10, furD); setPx(img, 22, 10, thorn);
  outline(img, out);
  return img;
}

function drawAshBeetle() {
  const img = makeImg(24, 24);
  const shell = hex("#3f3a44"), shellD = hex("#2b2833");
  const crack = hex("#f2762f"), crack2 = hex("#ffb24a");
  const eye = hex("#ffd24a"), out = hex("#191720");
  // legs
  line(img, 6, 15, 2, 20, shellD); line(img, 17, 15, 21, 20, shellD);
  line(img, 6, 12, 2, 10, shellD); line(img, 17, 12, 21, 10, shellD);
  // body dome
  fillEllipse(img, 12, 14, 8, 6, shell);
  shadeEllipse(img, 12, 14, 8, 6, shellD, mix(shell, [255, 255, 255], 0.3));
  // head + horn
  fillEllipse(img, 12, 6, 3, 2, shellD);
  line(img, 12, 4, 12, 2, shellD); setPx(img, 12, 2, crack2);
  // center split
  line(img, 12, 8, 12, 19, shellD);
  // ember cracks
  line(img, 8, 11, 6, 15, crack); setPx(img, 6, 15, crack2);
  line(img, 16, 11, 18, 15, crack); setPx(img, 18, 15, crack2);
  line(img, 9, 17, 11, 19, crack);
  line(img, 15, 17, 13, 19, crack);
  setPx(img, 10, 13, crack2); setPx(img, 14, 13, crack2);
  // eyes
  setPx(img, 10, 6, eye); setPx(img, 14, 6, eye);
  outline(img, out);
  return img;
}

function drawMireLurker() {
  const img = makeImg(24, 24);
  const body = hex("#5e7a3f"), bodyD = hex("#46602f"), hi = hex("#8aa85e");
  const eyeW = hex("#f2f0e0"), pupil = hex("#26213a"), out = hex("#2a3a1e");
  // lumpy top
  fillEllipse(img, 8, 7, 3, 3, body); fillEllipse(img, 15, 6, 3, 3, body);
  // main blob
  fillEllipse(img, 12, 14, 8, 7, body);
  shadeEllipse(img, 12, 14, 8, 7, bodyD, hi);
  // base puddle
  fillEllipse(img, 12, 20, 9, 2, bodyD);
  // big eyes
  fillEllipse(img, 8, 12, 2, 3, eyeW); fillEllipse(img, 15, 12, 2, 3, eyeW);
  // cross-eyed pupils
  setPx(img, 9, 12, pupil); setPx(img, 9, 13, pupil);
  setPx(img, 14, 12, pupil); setPx(img, 14, 13, pupil);
  // grin with teeth
  line(img, 7, 17, 16, 17, pupil);
  setPx(img, 8, 18, eyeW); setPx(img, 11, 18, eyeW); setPx(img, 14, 18, eyeW);
  // drips
  setPx(img, 4, 19, bodyD); setPx(img, 19, 18, bodyD); setPx(img, 20, 21, bodyD);
  outline(img, out);
  return img;
}

const CREATURES = [
  { slug: "rust_mite", name: "Rust Mite", draw: drawRustMite },
  { slug: "bog_wisp", name: "Bog Wisp", draw: drawBogWisp },
  { slug: "thorn_hound", name: "Thorn Hound", draw: drawThornHound },
  { slug: "ash_beetle", name: "Ash Beetle", draw: drawAshBeetle },
  { slug: "mire_lurker", name: "Mire Lurker", draw: drawMireLurker }
];

// ---------- tiny 3x5 font (preview labels only) ----------
const FONT = {
  "A": [".#.", "#.#", "###", "#.#", "#.#"],
  "B": ["##.", "#.#", "##.", "#.#", "##."],
  "D": ["##.", "#.#", "#.#", "#.#", "##."],
  "E": ["###", "#..", "##.", "#..", "###"],
  "G": ["###", "#..", "#.#", "#.#", "###"],
  "H": ["#.#", "#.#", "###", "#.#", "#.#"],
  "I": ["###", ".#.", ".#.", ".#.", "###"],
  "K": ["#.#", "##.", "#..", "##.", "#.#"],
  "L": ["#..", "#..", "#..", "#..", "###"],
  "M": ["#.#", "###", "#.#", "#.#", "#.#"],
  "N": ["#.#", "###", "###", "#.#", "#.#"],
  "O": ["###", "#.#", "#.#", "#.#", "###"],
  "P": ["###", "#.#", "###", "#..", "#.."],
  "R": ["###", "#.#", "###", "##.", "#.#"],
  "S": ["###", "#..", "###", "..#", "###"],
  "T": ["###", ".#.", ".#.", ".#.", ".#."],
  "U": ["#.#", "#.#", "#.#", "#.#", "###"],
  "V": ["#.#", "#.#", "#.#", "#.#", ".#."],
  "W": ["#.#", "#.#", "###", "###", "#.#"]
};

function drawText(img, x, y, str, rgb) {
  let cx = x;
  for (const ch of String(str).toUpperCase()) {
    if (ch === " ") { cx += 4; continue; }
    const g = FONT[ch];
    if (!g) { cx += 4; continue; }
    for (let gy = 0; gy < 5; gy++)
      for (let gx = 0; gx < 3; gx++)
        if (g[gy][gx] === "#") setPx(img, cx + gx, y + gy, rgb);
    cx += 4;
  }
}

// ---------- battle background (400x280, fills the viewport) ----------
function drawBattleBg() {
  const img = makeImg(400, 280);
  // sky bands, light getting paler toward the horizon
  const bands = [
    { y0: 0, y1: 38, c: "#5f9fd8" },
    { y0: 38, y1: 76, c: "#79b4e6" },
    { y0: 76, y1: 114, c: "#96c9ef" },
    { y0: 114, y1: 150, c: "#b8dcf6" }
  ];
  for (const b of bands) fillRect(img, 0, b.y0, 400, b.y1 - b.y0, hex(b.c));
  // dithered transitions between bands (2-row checkerboard)
  for (let i = 0; i < bands.length - 1; i++) {
    const a = hex(bands[i].c), b2 = hex(bands[i + 1].c);
    const y = bands[i + 1].y0;
    for (let x = 0; x < 400; x++) {
      setPx(img, x, y - 1, x % 2 ? a : b2);
      setPx(img, x, y, x % 2 ? b2 : a);
    }
  }
  // clouds: shadow first, then body
  function cloud(cx, cy) {
    fillEllipse(img, cx, cy + 3, 15, 4, hex("#cfe3f2"));
    fillEllipse(img, cx, cy, 14, 5, hex("#f4f9fd"));
    fillEllipse(img, cx - 9, cy + 1, 8, 4, hex("#f4f9fd"));
    fillEllipse(img, cx + 10, cy + 1, 8, 4, hex("#f4f9fd"));
  }
  cloud(70, 34); cloud(210, 22); cloud(332, 44);
  // horizon band
  fillRect(img, 0, 148, 400, 4, hex("#8fbf7a"));
  // grassy ground with speckle noise
  const gBase = hex("#4ca259"), gDark = hex("#3d8a4a"), gLight = hex("#5cb568");
  for (let y = 152; y < 280; y++)
    for (let x = 0; x < 400; x++) {
      const n = hashNoise(x, y);
      setPx(img, x, y, n < 0.12 ? gDark : n < 0.2 ? gLight : gBase);
    }
  // floating battle platforms
  function platform(cx, cy, rx, ry) {
    fillEllipse(img, cx, cy, rx, ry, hex("#a8894f"));
    outlineEllipse(img, cx, cy, rx, ry, hex("#6e5a33"));
    shadeEllipse(img, cx, cy, rx, ry, hex("#8a6f3d"), hex("#c2a468"));
  }
  platform(288, 116, 52, 13);
  platform(96, 204, 56, 14);
  return img;
}

// ---------- main ----------
function main() {
  mkdirSync(ASSETS, { recursive: true });
  let count = 0;

  // terrain tiles: 6 variants each (client picks per-tile to break grid repeat)
  for (const t of TERRAIN_KEYS)
    for (let v = 0; v < 6; v++) {
      savePNG(join(ASSETS, `tile_${t}_${v}.png`), makeTile(t, v));
      count++;
    }

  // props
  for (const name of Object.keys(PROP_DEFS)) {
    savePNG(join(ASSETS, `prop_${name}.png`), makeProp(name));
    count++;
  }

  // trainer sheets: 4 directions x 8 colorways (32x16 two-frame)
  for (const dir of ["front", "back", "side", "right"])
    for (let cw = 0; cw < COLORWAYS.length; cw++) {
      savePNG(join(ASSETS, `trainer_${dir}_${cw}.png`), trainerSheet(dir, cw));
      count++;
    }

  // creatures
  for (const c of CREATURES) {
    savePNG(join(ASSETS, `${c.slug}.png`), c.draw());
    count++;
  }

  // battle background
  savePNG(join(ASSETS, "battle_bg.png"), drawBattleBg());
  count++;

  // ----- preview sheets into tools/ -----
  // tiles
  {
    const n = TERRAIN_KEYS.length;
    const img = makeImg(150, n * 26 + 10);
    fillRect(img, 0, 0, 150, n * 26 + 10, hex("#1a1626"));
    TERRAIN_KEYS.forEach((t, i) => {
      const y = 8 + i * 26;
      for (let v = 0; v < 3; v++)
        blitScaled(img, makeTile(t, v), 8 + v * 20, y, 1);
      drawText(img, 76, y + 6, t, hex("#e8e4d8"));
    });
    savePNG(join(ROOT, "tools", "preview-tiles.png"), img);
  }
  // props (scale 2, 4 per row)
  {
    const names = Object.keys(PROP_DEFS);
    const cols = 4, cell = 40;
    const rows = Math.ceil(names.length / cols);
    const img = makeImg(cols * cell + 8, rows * cell + 8);
    fillRect(img, 0, 0, cols * cell + 8, rows * cell + 8, hex("#1a1626"));
    names.forEach((name, i) => {
      const x = 8 + (i % cols) * cell, y = 8 + Math.floor(i / cols) * cell;
      blitScaled(img, makeProp(name), x, y, 2);
    });
    savePNG(join(ROOT, "tools", "preview-props.png"), img);
  }
  // trainers: one row per direction
  {
    const dirs = ["front", "back", "side", "right"];
    const cell = 68; // 32*2 + 4
    const img = makeImg(COLORWAYS.length * cell + 8, dirs.length * 44 + 8);
    fillRect(img, 0, 0, COLORWAYS.length * cell + 8, dirs.length * 44 + 8, hex("#1a1626"));
    dirs.forEach((d, i) => {
      const y = 8 + i * 44;
      drawText(img, 8, y, d, hex("#8ad0ff"));
      for (let cw = 0; cw < COLORWAYS.length; cw++)
        blitScaled(img, trainerSheet(d, cw), 8 + cw * cell, y + 8, 2);
    });
    savePNG(join(ROOT, "tools", "preview-trainers.png"), img);
  }
  // creatures (scale 3) with labels
  {
    const n = CREATURES.length;
    const img = makeImg(n * 80 + 8, 104);
    fillRect(img, 0, 0, n * 80 + 8, 104, hex("#1a1626"));
    CREATURES.forEach((c, i) => {
      blitScaled(img, c.draw(), 8 + i * 80, 8, 3);
      drawText(img, 8 + i * 80, 88, c.name, hex("#e8e4d8"));
    });
    savePNG(join(ROOT, "tools", "preview-creatures.png"), img);
  }

  console.log(`wrote ${count} PNGs to ${ASSETS} + 4 preview sheets to tools/`);
}

main();