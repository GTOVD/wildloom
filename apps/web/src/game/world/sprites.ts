// Pixel-art asset library for the overworld. Everything is drawn as hard,
// integer-aligned pixels with limited palettes, outline passes and dithering —
// the Fields-of-Mistria / Gen-1 Pokémon look — instead of smooth vector shapes.
// Texture keys are stable so the world scene picks them up without rewiring.

import * as Phaser from "phaser";

export const SPRITE_TILE = 16;

type Ctx = CanvasRenderingContext2D;

function make(scene: Phaser.Scene, key: string, w: number, h: number, paint: (c: Ctx, w: number, h: number) => void): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  paint(tex.getContext(), w, h);
  tex.refresh();
}

function px(c: Ctx, x: number, y: number, w: number, h: number, color: string): void {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

// Deterministic per-pixel noise in [0,1).
function n2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function pick<T>(arr: T[], r: number): T {
  const i = Math.min(arr.length - 1, Math.max(0, Math.floor(r * arr.length)));
  return arr[i] as T;
}

function mirror(rows: string[]): string[] {
  return rows.map((r) => r.split("").reverse().join(""));
}

// Draws an ASCII pixel map; unknown characters are transparent.
function drawMap(c: Ctx, map: string[], pal: Record<string, string>, ox = 0, oy = 0): void {
  for (let y = 0; y < map.length; y++) {
    const row = map[y] ?? "";
    for (let x = 0; x < row.length; x++) {
      const col = pal[row.charAt(x)];
      if (col) px(c, ox + x, oy + y, 1, 1, col);
    }
  }
}

// ---------------------------------------------------------------- terrain tiles
// Procedural pixel terrain: per-pixel palette noise + terrain-specific accents.

interface TerrainArt {
  palette: string[];
  seed: number;
}

const TERRAIN_ART: Record<string, TerrainArt> = {
  grass: { palette: ["#4aa454", "#449b4e", "#50ae5b", "#3f9149"], seed: 3 },
  tall_grass: { palette: ["#2c7a3c", "#277136", "#338544", "#226a30"], seed: 5 },
  water: { palette: ["#2f86d6", "#2a7cc9", "#358fdd", "#2573b8"], seed: 7 },
  sand: { palette: ["#e6d29a", "#dfca8f", "#eedaa7", "#d6c186"], seed: 11 },
  rock: { palette: ["#8a96a3", "#828e9b", "#929ea9", "#7a8693"], seed: 13 },
  snow: { palette: ["#e8f1f7", "#e2ecf4", "#eef5fa", "#d9e7f1"], seed: 17 },
  volcanic: { palette: ["#5a3226", "#522d22", "#63382a", "#4a281e"], seed: 19 },
  crystal: { palette: ["#7a6ec8", "#7266bf", "#8478d2", "#6a5eb4"], seed: 23 },
  storm: { palette: ["#46536a", "#414d63", "#4b5871", "#3c4759"], seed: 29 },
  void: { palette: ["#241f33", "#211c2f", "#272237", "#1e1a2b"], seed: 31 },
  path: { palette: ["#a08657", "#977d4f", "#ab9060", "#8d7448"], seed: 37 },
};

export function generatePixelTerrain(scene: Phaser.Scene): void {
  for (const terrain of Object.keys(TERRAIN_ART)) {
    for (let v = 0; v < 3; v++) {
      make(scene, `ptile_${terrain}_${v}`, SPRITE_TILE, SPRITE_TILE, (c) => {
        paintTerrainPixels(c, terrain, v);
      });
    }
  }
}

function paintTerrainPixels(c: Ctx, terrain: string, variant: number): void {
  const art = TERRAIN_ART[terrain] as TerrainArt;
  const seed = art.seed + variant * 101;
  for (let y = 0; y < SPRITE_TILE; y++) {
    for (let x = 0; x < SPRITE_TILE; x++) {
      // Coarse the noise slightly so tiles do not read as pure static.
      const r = n2(Math.floor(x / 2), Math.floor(y / 2), seed) * 0.7 + n2(x, y, seed) * 0.3;
      c.fillStyle = pick(art.palette, r);
      c.fillRect(x, y, 1, 1);
    }
  }
  switch (terrain) {
    case "grass": {
      // Dark tufts with a lighter tip — reads as grass, not noise.
      for (let i = 0; i < 5; i++) {
        const x = 1 + Math.floor(n2(i, 7, seed) * 13);
        const y = 2 + Math.floor(n2(i, 13, seed) * 12);
        px(c, x, y, 1, 3, "#2f7a42");
        px(c, x, y - 1, 1, 1, "#66c173");
        if (n2(i, 3, seed) > 0.5) px(c, x + 1, y + 1, 1, 2, "#2f7a42");
      }
      break;
    }
    case "tall_grass": {
      for (let x = 1; x < SPRITE_TILE; x += 3) {
        const h = 6 + Math.floor(n2(x, 5, seed) * 6);
        px(c, x, SPRITE_TILE - h, 1, h, "#1d5c2a");
        px(c, x, SPRITE_TILE - h, 1, 2, "#4da065");
        if (n2(x, 9, seed) > 0.4) px(c, x + 1, SPRITE_TILE - h + 3, 1, h - 3, "#277136");
      }
      break;
    }
    case "water": {
      px(c, 0, 11, SPRITE_TILE, 5, "#2573b8");
      for (const y of [3, 7]) {
        for (let x = 1; x < SPRITE_TILE; x += 5) px(c, x, y + (n2(x, y, seed) > 0.5 ? 1 : 0), 3, 1, "#6fb3ec");
      }
      break;
    }
    case "sand": {
      for (let i = 0; i < 8; i++) {
        const x = Math.floor(n2(i, 1, seed) * 15);
        const y = Math.floor(n2(i, 2, seed) * 15);
        px(c, x, y, 1, 1, i % 2 ? "#c9b276" : "#f4e6bd");
      }
      // gentle dune shading on one side
      px(c, 0, 0, 2, SPRITE_TILE, "rgba(201,178,118,0.35)");
      break;
    }
    case "rock": {
      // cracked stone: a few connected crack pixels + pebbles
      c.fillStyle = "#5f6a75";
      let x = 2 + Math.floor(n2(0, 0, seed) * 4);
      let y = 3;
      for (let i = 0; i < 7; i++) {
        px(c, x, y, 1, 1, "#5f6a75");
        x += n2(i, 1, seed) > 0.5 ? 1 : 0;
        y += 1;
        if (y >= 14) break;
      }
      px(c, 9, 8, 2, 1, "#5f6a75");
      px(c, 12, 3, 1, 1, "#a3adb8");
      px(c, 5, 11, 1, 1, "#a3adb8");
      break;
    }
    case "snow": {
      for (let i = 0; i < 5; i++) {
        const x = Math.floor(n2(i, 4, seed) * 15);
        const y = Math.floor(n2(i, 5, seed) * 15);
        px(c, x, y, 1, 1, "#ffffff");
      }
      px(c, 0, 12, SPRITE_TILE, 1, "rgba(194,217,232,0.5)");
      // Wind-blown drift ridge: a lit crest over a shaded underside.
      let dx = 1 + Math.floor(n2(3, 9, seed) * 4);
      let dy = 4 + Math.floor(n2(4, 10, seed) * 6);
      for (let i = 0; i < 10; i++) {
        px(c, dx, dy, 2, 1, "#f8fbfe");
        px(c, dx, dy + 1, 2, 1, "#c2d9e8");
        dx += 1;
        if (n2(i, 11, seed) > 0.6) dy += 1;
        else if (n2(i, 12, seed) > 0.6) dy -= 1;
        dy = Math.max(2, Math.min(13, dy));
        if (dx >= 14) break;
      }
      break;
    }
    case "volcanic": {
      // glowing lava cracks
      c.fillStyle = "#e8541e";
      let lx = 1;
      let ly = 4 + Math.floor(n2(1, 1, seed) * 6);
      for (let i = 0; i < 12; i++) {
        px(c, lx, ly, 1, 1, n2(i, 2, seed) > 0.7 ? "#f2a03c" : "#e8541e");
        lx += 1;
        if (n2(i, 3, seed) > 0.5) ly += 1;
        else if (n2(i, 4, seed) > 0.6) ly -= 1;
        ly = Math.max(1, Math.min(14, ly));
        if (lx >= 15) break;
      }
      px(c, 3 + Math.floor(n2(5, 5, seed) * 9), 11, 1, 1, "#ff7a3c");
      px(c, 10, 2, 1, 1, "#3a2018");
      break;
    }
    case "crystal": {
      // small faceted shards
      const shards: Array<[number, number]> = [
        [4, 9],
        [11, 5],
      ];
      for (const [sx, sy] of shards) {
        px(c, sx, sy, 1, 1, "#e6defc");
        px(c, sx - 1, sy + 1, 1, 2, "#b9aef0");
        px(c, sx, sy + 1, 1, 3, "#8f7ad8");
        px(c, sx + 1, sy + 2, 1, 2, "#6a5eb4");
      }
      break;
    }
    case "storm": {
      for (let i = 0; i < 4; i++) {
        const x = 2 + i * 4;
        const y = 3 + Math.floor(n2(i, 6, seed) * 9);
        px(c, x, y, 2, 1, "#5f6f8c");
        px(c, x + 1, y + 1, 2, 1, "#3c4759");
      }
      break;
    }
    case "void": {
      // Faint star specks so the dark ground reads as sky-void, not a flat fill.
      for (let i = 0; i < 10; i++) {
        const x = Math.floor(n2(i, 7, seed) * 16);
        const y = Math.floor(n2(i, 8, seed) * 16);
        px(c, x, y, 1, 1, i % 3 === 0 ? "#cfd8dc" : "#8f86c8");
      }
      // Soft nebula patches for depth.
      for (let i = 0; i < 3; i++) {
        const x = Math.floor(n2(i, 21, seed) * 12);
        const y = Math.floor(n2(i, 22, seed) * 12);
        px(c, x, y, 2, 2, "#2c2740");
        px(c, x + 1, y, 1, 1, "#332d4a");
      }
      break;
    }
    case "path": {
      // worn dirt: pebbles + a darker rut line
      for (let i = 0; i < 6; i++) {
        const x = Math.floor(n2(i, 1, seed) * 15);
        const y = Math.floor(n2(i, 2, seed) * 15);
        px(c, x, y, 1, 1, i % 2 ? "#7d6540" : "#bfa470");
      }
      px(c, 2, 7 + Math.floor(n2(9, seed) * 3), 12, 1, "#8d7448");
      break;
    }
  }
}

// ---------------------------------------------------------------- structures
// Bridges and docks so water crossings read as built, not accidental.

export function generateStructures(scene: Phaser.Scene): void {
  make(scene, "bridge_h", SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
    // water beneath
    px(c, 0, 0, w, h, "#2f86d6");
    px(c, 0, 10, w, 6, "#2a7cc9");
    // horizontal planks with rails
    for (let y = 2; y < h - 2; y += 3) {
      px(c, 1, y, w - 2, 2, n2(0, y, 83) > 0.5 ? "#8a6a45" : "#7d5f3d");
    }
    px(c, 0, 1, w, 1, "#5a3d26");
    px(c, 0, h - 2, w, 1, "#5a3d26");
    px(c, 1, 0, 1, h, "#6b4a2f");
    px(c, w - 2, 0, 1, h, "#6b4a2f");
  });
  make(scene, "bridge_v", SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
    px(c, 0, 0, w, h, "#2f86d6");
    px(c, 0, 10, w, 6, "#2a7cc9");
    for (let x = 2; x < w - 2; x += 3) {
      px(c, x, 1, 2, h - 2, n2(x, 0, 89) > 0.5 ? "#8a6a45" : "#7d5f3d");
    }
    px(c, 1, 0, 1, h, "#5a3d26");
    px(c, w - 2, 0, 1, h, "#5a3d26");
    px(c, 0, 1, w, 1, "#6b4a2f");
    px(c, 0, h - 2, w, 1, "#6b4a2f");
  });
  make(scene, "dock", SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
    px(c, 0, 0, w, h, "#2a7cc9");
    px(c, 0, 0, w, 8, "#8a6a45");
    for (let x = 0; x < w; x += 4) px(c, x, 0, 1, 8, "#6b4a2f");
    px(c, 2, 8, 2, 4, "#5a3d26"); // support posts
    px(c, w - 4, 8, 2, 4, "#5a3d26");
  });
}

// ---------------------------------------------------------------- terrain edges
// Directional pixel fringes so a terrain shows an organic border where it meets
// another terrain. `dir` is the edge the decoration sits on.

export function generateEdgeTiles(scene: Phaser.Scene): void {
  const terrains: Array<[string, string, string]> = [
    ["grass", "#4aa454", "#2f7a42"],
    ["sand", "#e6d29a", "#c9b276"],
    ["rock", "#8a96a3", "#65707b"],
    ["snow", "#e8f1f7", "#c2d9e8"],
    ["volcanic", "#5a3226", "#e8541e"],
  ];
  for (const [name, base, edge] of terrains) {
    for (const dir of ["top", "bottom", "left", "right"]) {
      make(scene, `edge_${name}_${dir}`, SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
        const seed = name.length * 7 + dir.length * 13;
        // Irregular fringe of the edge color along the given side.
        for (let i = 0; i < w; i++) {
          const depth = 2 + Math.floor(n2(i, seed, 0) * 3);
          for (let d = 0; d < depth; d++) {
            if (dir === "top") px(c, i, d, 1, 1, edge);
            if (dir === "bottom") px(c, i, h - 1 - d, 1, 1, edge);
            if (dir === "left") px(c, d, i, 1, 1, edge);
            if (dir === "right") px(c, w - 1 - d, i, 1, 1, edge);
          }
          // scatter base-color pixels beyond the fringe for an organic boundary
          if (n2(i, seed + 1, 0) > 0.6) {
            if (dir === "top") px(c, i, depth, 1, 1, base);
            if (dir === "bottom") px(c, i, h - 1 - depth, 1, 1, base);
            if (dir === "left") px(c, depth, i, 1, 1, base);
            if (dir === "right") px(c, w - 1 - depth, i, 1, 1, base);
          }
        }
        // crisp seam line just inside the fringe
        c.fillStyle = "rgba(0,0,0,0.4)";
        if (dir === "top") c.fillRect(0, 4, w, 1);
        if (dir === "bottom") c.fillRect(0, h - 5, w, 1);
        if (dir === "left") c.fillRect(4, 0, 1, h);
        if (dir === "right") c.fillRect(w - 5, 0, 1, h);
      });
    }
  }
}

// ---------------------------------------------------------------- cliffs
// Pixel cliff faces: stone lip on top, brick-like face with cracks below.

export function generateCliffs(scene: Phaser.Scene): void {
  make(scene, "cliff_top", SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (y < 4) {
          c.fillStyle = pick(["#9aa7b4", "#92a0ac", "#a2aeb9"], n2(x, y, 41));
        } else {
          c.fillStyle = pick(["#6d7985", "#67737e", "#737f8b"], n2(x, y, 43));
        }
        c.fillRect(x, y, 1, 1);
      }
    }
    px(c, 0, 4, w, 1, "#4d5865");
    // brick seams on the face
    px(c, 0, 8, w, 1, "#57636f");
    px(c, 0, 12, w, 1, "#57636f");
    px(c, 5, 5, 1, 3, "#57636f");
    px(c, 11, 9, 1, 3, "#57636f");
  });
  make(scene, "cliff_face", SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        c.fillStyle = pick(["#6d7985", "#67737e", "#737f8b", "#616d78"], n2(x, y, 47));
        c.fillRect(x, y, 1, 1);
      }
    }
    px(c, 0, 5, w, 1, "#57636f");
    px(c, 0, 11, w, 1, "#57636f");
    px(c, 3, 1, 1, 4, "#57636f");
    px(c, 9, 6, 1, 5, "#57636f");
    px(c, 0, 0, 1, h, "#4d5865");
    px(c, 0, 0, w, 1, "#7e8a96");
  });
}

// ---------------------------------------------------------------- trees & bushes
// Canopies are unions of pixel circles with an outline pass and directional
// dithered shading (light from the top-left), like modern pixel-art trees.

function canopyPaint(
  c: Ctx,
  w: number,
  h: number,
  circles: Array<[number, number, number]>,
  colors: { outline: string; dark: string; base: string; mid: string; light: string },
  seed: number,
): void {
  const inside = (x: number, y: number): boolean =>
    circles.some(([bx, by, r]) => (x - bx) * (x - bx) + (y - by) * (y - by) <= r * r);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      if (edge) {
        px(c, x, y, 1, 1, colors.outline);
        continue;
      }
      // light bias toward the top-left of the canopy center
      const [cx0, cy0] = circles[0] as [number, number, number];
      const bias = ((cx0 - x) + (y - cy0)) * 0.025;
      const n = n2(x, y, seed) * 0.75 + 0.125 + bias;
      let col = colors.base;
      if (n > 0.86) col = colors.light;
      else if (n > 0.66) col = colors.mid;
      else if (n < 0.25) col = colors.dark;
      px(c, x, y, 1, 1, col);
    }
  }
}

function groundShadow(c: Ctx, cx: number, y: number, rx: number): void {
  c.fillStyle = "rgba(0,0,0,0.25)";
  for (let i = 0; i < 4; i++) {
    const ww = Math.round(rx * 2 * Math.sqrt(1 - (i / 4) * (i / 4)));
    c.fillRect(cx - ww / 2, y + i, ww, 1);
  }
}

export function generateTrees(scene: Phaser.Scene): void {
  // Oak — broad layered canopy, larger than one tile.
  make(scene, "tree_oak", 40, 48, (c, w, h) => {
    const cx = w / 2;
    groundShadow(c, cx + 2, h - 6, 14);
    // trunk with bark shading + roots
    px(c, cx - 3, h - 18, 6, 14, "#6b4a2f");
    px(c, cx - 3, h - 18, 2, 14, "#5a3d26");
    px(c, cx + 2, h - 18, 1, 14, "#8a6a45");
    px(c, cx - 6, h - 6, 4, 2, "#5a3d26");
    px(c, cx + 3, h - 6, 4, 2, "#5a3d26");
    canopyPaint(
      c, w, h,
      [
        [cx, h - 30, 13],
        [cx - 9, h - 24, 9],
        [cx + 9, h - 24, 9],
        [cx - 4, h - 37, 8],
        [cx + 5, h - 36, 8],
      ],
      { outline: "#1d4a26", dark: "#276633", base: "#2f7a3c", mid: "#3f9a50", light: "#57b768" },
      59,
    );
  });
  // Pine — stacked conical tiers with outline + lit left edge.
  make(scene, "tree_pine", 32, 48, (c, w, h) => {
    const cx = w / 2;
    groundShadow(c, cx + 2, h - 5, 10);
    px(c, cx - 2, h - 12, 4, 9, "#5a3d26");
    px(c, cx - 2, h - 12, 1, 9, "#4a311e");
    const tiers: Array<[number, number]> = [
      [h - 12, 11],
      [h - 24, 9],
      [h - 35, 7],
    ];
    for (const [baseY, halfW] of tiers) {
      const apexY = baseY - 13;
      for (let y = apexY; y <= baseY; y++) {
        const t = (y - apexY) / (baseY - apexY);
        const hw = Math.max(1, Math.round(halfW * t));
        for (let x = cx - hw; x <= cx + hw; x++) {
          const edge = x === cx - hw || x === cx + hw || y === baseY;
          if (edge) px(c, x, y, 1, 1, "#143d20");
          else if (x <= cx - hw + 1) px(c, x, y, 1, 1, "#2f7a42");
          else if (n2(x, y, 61) > 0.7) px(c, x, y, 1, 1, "#27713a");
          else px(c, x, y, 1, 1, "#1f5c30");
        }
      }
    }
    // snow-capped tip for a crisp silhouette
    px(c, cx - 1, h - 46, 3, 2, "#dcecd8");
  });
  make(scene, "bush", 24, 20, (c, w, h) => {
    const cx = w / 2;
    groundShadow(c, cx + 1, h - 5, 8);
    canopyPaint(
      c, w, h,
      [
        [cx, h - 10, 7],
        [cx - 6, h - 7, 5],
        [cx + 6, h - 7, 5],
      ],
      { outline: "#1d4a26", dark: "#276633", base: "#2f7a3c", mid: "#3f9a50", light: "#57b768" },
      67,
    );
    // a few berries
    px(c, cx - 4, h - 12, 1, 1, "#d64545");
    px(c, cx + 3, h - 9, 1, 1, "#d64545");
  });
}

// ---------------------------------------------------------------- buildings
// Modular pixel house: shingled roof, plank walls, framed door and windows.

export function generateBuildings(scene: Phaser.Scene): void {
  make(scene, "house", 64, 64, (c, w, h) => {
    groundShadow(c, w / 2, h - 7, 26);
    // walls with plank lines
    px(c, 8, 26, w - 16, h - 34, "#d8c9a8");
    for (let y = 30; y < h - 8; y += 5) px(c, 8, y, w - 16, 1, "#c7b795");
    px(c, 8, 26, w - 16, 2, "#bfb08d");
    // stone foundation
    for (let x = 8; x < w - 8; x += 6) {
      px(c, x, h - 8, 5, 3, n2(x, 1, 71) > 0.5 ? "#8a96a3" : "#7a8693");
    }
    // roof: pixel shingle triangle, two-tone with a lit left slope
    const apexY = 6;
    for (let y = apexY; y <= 27; y++) {
      const t = (y - apexY) / (27 - apexY);
      const hw = Math.round(4 + t * (w / 2 - 8));
      for (let x = Math.round(w / 2 - hw); x <= Math.round(w / 2 + hw); x++) {
        const rowShade = (x + (y % 2) * 3) % 7 < 3;
        let col = rowShade ? "#a8433c" : "#9c3d36";
        if (x < w / 2 - 2) col = rowShade ? "#b34d45" : "#a8433c";
        if (y === 27) col = "#7c2f2a";
        px(c, x, y, 1, 1, col);
      }
    }
    // chimney
    px(c, w - 20, 8, 6, 14, "#7a8693");
    px(c, w - 21, 8, 8, 2, "#5f6a75");
    // door with frame and knob
    px(c, w / 2 - 7, h - 24, 14, 18, "#5a3d26");
    px(c, w / 2 - 6, h - 23, 12, 17, "#6b4a2f");
    px(c, w / 2 - 6, h - 23, 12, 2, "#7d5a3a");
    px(c, w / 2 + 3, h - 15, 2, 2, "#e8d5a3");
    // windows: frame, glass, highlight, cross bars
    for (const wx of [14, w - 26]) {
      px(c, wx - 1, 33, 12, 12, "#5a3d26");
      px(c, wx, 34, 10, 10, "#7ab8f2");
      px(c, wx, 34, 10, 2, "#a8d4f8");
      px(c, wx + 4, 34, 2, 10, "#5a3d26");
      px(c, wx, 38, 10, 2, "#5a3d26");
    }
  });
}

// ---------------------------------------------------------------- water animation
// Four frames of pixel water: banded base, moving crest dashes, foam pixels.

export function generateWater(scene: Phaser.Scene): void {
  for (let f = 0; f < 4; f++) {
    make(scene, `water_${f}`, SPRITE_TILE, SPRITE_TILE, (c, w, h) => {
      paintWaterFrame(c, f);
    });
  }
}

function paintWaterFrame(c: Ctx, f: number): void {
  px(c, 0, 0, SPRITE_TILE, SPRITE_TILE, "#2f86d6");
  px(c, 0, 10, SPRITE_TILE, 6, "#2a7cc9");
  px(c, 0, 13, SPRITE_TILE, 3, "#2573b8");
  const rows = [3, 7, 11];
  for (let ri = 0; ri < rows.length; ri++) {
    const y = rows[ri] as number;
    const off = (f * 2 + ri * 3) % 8;
    for (let x = -off; x < SPRITE_TILE; x += 8) {
      px(c, Math.max(0, x), y, 3, 1, ri === 1 ? "#3d97e2" : "#6fb3ec");
      px(c, Math.max(0, x + 4), y + 1, 3, 1, "#2573b8");
    }
  }
  // drifting foam specks
  const fx = (f * 4 + 3) % 13;
  px(c, fx, 5, 1, 1, "rgba(205,233,255,0.9)");
  px(c, (fx + 7) % 15, 12, 1, 1, "rgba(205,233,255,0.8)");
}

// ---------------------------------------------------------------- trainer walk cycle
// Pixel-art trainer: red cap, jacket with white trim, dark pants. Four
// directions x two walk frames, drawn from ASCII maps (right = mirrored left).

const TRAINER_PAL: Record<string, string> = {
  r: "#d64545", // cap
  R: "#a83232", // cap brim
  s: "#f2c9a0", // skin
  e: "#26221e", // eyes
  h: "#5a3d26", // hair
  j: "#c94040", // jacket
  J: "#a52f2f", // jacket shade
  w: "#f5f0e6", // jacket trim
  p: "#3a4657", // pants
  b: "#26221e", // shoes
};

const TRAINER_DOWN_0: string[] = [
  "....rrrr....",
  "...rrrrrr...",
  "..rrrrrrrr..",
  "..RRRRRRRR..",
  "..ssssssss..",
  "..sessssse..",
  "...ssssss...",
  "..jjjjjjjj..",
  ".sjjwwwwjjs.",
  ".sjjwwwwjjs.",
  "..jjwwwwjj..",
  "..JJJJJJJJ..",
  "..ppp..ppp..",
  "..ppp..ppp..",
  ".bbb....bbb.",
];

const TRAINER_DOWN_1: string[] = [
  "....rrrr....",
  "...rrrrrr...",
  "..rrrrrrrr..",
  "..RRRRRRRR..",
  "..ssssssss..",
  "..sessssse..",
  "...ssssss...",
  "..jjjjjjjj..",
  ".sjjwwwwjjs.",
  ".sjjwwwwjjs.",
  "..jjwwwwjj..",
  "..JJJJJJJJ..",
  "...pppppp...",
  "...pppppp...",
  "..bbbbbbb...",
];

const TRAINER_UP: string[] = [
  "....rrrr....",
  "...rrrrrr...",
  "..rrrrrrrr..",
  "..RRRRRRRR..",
  "..hhhhhhhh..",
  "..hhhhhhhh..",
  "...hhhhhh...",
  "..jjjjjjjj..",
  ".sjjwwwwjjs.",
  ".sjjwwwwjjs.",
  "..jjwwwwjj..",
  "..JJJJJJJJ..",
  "..ppp..ppp..",
  "..ppp..ppp..",
  ".bbb....bbb.",
];

const TRAINER_LEFT: string[] = [
  "...rrrr.....",
  "..rrrrrr....",
  ".rrrrrrrr...",
  ".RRRRRRR....",
  ".sssssss....",
  ".ssessss....",
  ".sssssss....",
  "..jjjjjj....",
  ".sjjwwwj....",
  ".sjjwwwj....",
  "..jjwwwj....",
  "..JJJJJJ....",
  "..pppppp....",
  "..ppp.ppp...",
  ".bbb...bbb..",
];

const TRAINER_RIGHT: string[] = mirror(TRAINER_LEFT);

function trainerMap(dir: "down" | "up" | "left" | "right", frame: number): string[] {
  if (dir === "down") return frame === 0 ? TRAINER_DOWN_0 : TRAINER_DOWN_1;
  if (dir === "up") return frame === 0 ? TRAINER_UP : TRAINER_DOWN_1;
  return dir === "left" ? TRAINER_LEFT : TRAINER_RIGHT;
}

function drawTrainerWith(c: Ctx, pal: Record<string, string>, dir: "down" | "up" | "left" | "right", frame: number): void {
  const w = 16, h = 20;
  c.clearRect(0, 0, w, h);
  // pixel shadow under the feet
  c.fillStyle = "rgba(0,0,0,0.25)";
  c.fillRect(4, 18, 8, 2);
  drawMap(c, trainerMap(dir, frame), pal, 2, 3);
}

function drawTrainer(c: Ctx, dir: "down" | "up" | "left" | "right", frame: number): void {
  drawTrainerWith(c, TRAINER_PAL, dir, frame);
}

// NPC color variants so a populated town has different people, not clones.
const NPC_PALS: Array<Record<string, string>> = [
  { r: "#2f6fb3", R: "#24568c", s: "#f2c9a0", e: "#26221e", h: "#26221e", j: "#3f8f5a", J: "#2f7046", w: "#e8e4d8", p: "#4a3a2c", b: "#26221e" },
  { r: "#8a4fb3", R: "#6f3a94", s: "#e8b48a", e: "#26221e", h: "#5a3d26", j: "#b3562f", J: "#8d4224", w: "#f5f0e6", p: "#2c3e50", b: "#26221e" },
  { r: "#3aa08a", R: "#2c7f6e", s: "#d9a878", e: "#26221e", h: "#1a1224", j: "#5a6577", J: "#465061", w: "#d8dce4", p: "#3a2c22", b: "#26221e" },
];

export function generateNPCs(scene: Phaser.Scene): void {
  const dirs: Array<"down" | "up" | "left" | "right"> = ["down", "up", "left", "right"];
  NPC_PALS.forEach((pal, i) => {
    for (const dir of dirs) {
      for (let f = 0; f < 2; f++) {
        make(scene, `npc_${i}_${dir}_${f}`, 16, 20, (c) => drawTrainerWith(c, pal, dir, f));
      }
    }
  });
}

export function generateTrainer(scene: Phaser.Scene): void {
  const dirs: Array<"down" | "up" | "left" | "right"> = ["down", "up", "left", "right"];
  for (const dir of dirs) {
    for (let f = 0; f < 2; f++) {
      make(scene, `trainer_${dir}_${f}`, 16, 20, (c) => drawTrainer(c, dir, f));
    }
  }
}

export function createAnimations(scene: Phaser.Scene): void {
  const dirs: Array<"down" | "up" | "left" | "right"> = ["down", "up", "left", "right"];
  for (const dir of dirs) {
    const key = `walk_${dir}`;
    if (scene.anims.exists(key)) continue;
    scene.anims.create({
      key,
      frames: [
        { key: `trainer_${dir}_0` },
        { key: `trainer_${dir}_1` },
      ],
      frameRate: 6,
      repeat: -1,
    });
  }
  if (!scene.anims.exists("water")) {
    scene.anims.create({
      key: "water",
      frames: [
        { key: "water_0" },
        { key: "water_1" },
        { key: "water_2" },
        { key: "water_3" },
      ],
      frameRate: 3,
      repeat: -1,
    });
  }
}

// ---------------------------------------------------------------- props
// Small pixel ground props that make the world feel lived-in (Stardew-like).

export function generateProps(scene: Phaser.Scene): void {
  make(scene, "stump", 16, 14, (c, w, h) => {
    groundShadow(c, w / 2, h - 4, 6);
    px(c, w / 2 - 4, h - 9, 8, 7, "#6b4a2f");
    px(c, w / 2 - 4, h - 9, 8, 2, "#8a6a45");
    px(c, w / 2 - 2, h - 8, 4, 1, "#5a3d26");
    px(c, w / 2 - 1, h - 7, 2, 1, "#5a3d26");
    px(c, w / 2 - 5, h - 4, 2, 2, "#5a3d26");
    px(c, w / 2 + 4, h - 4, 2, 2, "#5a3d26");
  });
  make(scene, "mushroom", 12, 12, (c, w, h) => {
    px(c, w / 2 - 1, h - 5, 3, 4, "#e8e0d0");
    px(c, w / 2 - 2, h - 8, 5, 3, "#c0392b");
    px(c, w / 2 - 1, h - 9, 3, 1, "#c0392b");
    px(c, w / 2 - 3, h - 7, 7, 1, "#c0392b");
    px(c, w / 2 - 2, h - 8, 1, 1, "#ffffff");
    px(c, w / 2 + 1, h - 8, 1, 1, "#ffffff");
    px(c, w / 2, h - 7, 1, 1, "#ffffff");
  });
  make(scene, "reed", 12, 18, (c, w, h) => {
    for (let i = 0; i < 3; i++) {
      const x = w / 2 - 3 + i * 3;
      const top = 4 + i * 2;
      px(c, x, top, 1, h - 2 - top, i === 1 ? "#3f9a50" : "#2f7a42");
      px(c, x, top, 1, 2, "#6b4a2f"); // cattail head
    }
  });
  make(scene, "log", 28, 12, (c, w, h) => {
    groundShadow(c, w / 2, h - 4, 11);
    px(c, 2, h - 9, w - 4, 6, "#6b4a2f");
    px(c, 2, h - 9, w - 4, 2, "#8a6a45");
    px(c, 2, h - 4, w - 4, 1, "#5a3d26");
    // end grain rings
    px(c, w - 5, h - 8, 3, 4, "#8a6a45");
    px(c, w - 4, h - 7, 1, 2, "#6b4a2f");
  });
  make(scene, "crop", 14, 16, (c, w, h) => {
    px(c, w / 2 - 1, h - 7, 2, 6, "#3f9a50");
    px(c, w / 2 - 4, h - 10, 3, 1, "#4da065");
    px(c, w / 2 + 1, h - 12, 3, 1, "#4da065");
    px(c, w / 2 - 2, h - 14, 4, 3, "#e8b23c");
    px(c, w / 2 - 1, h - 15, 2, 1, "#f2d066");
  });
  // growth stages: sprout -> mid -> ready (crop above is the ready stage)
  make(scene, "crop_0", 14, 16, (c, w, h) => {
    px(c, w / 2 - 1, h - 5, 2, 3, "#4da065");
    px(c, w / 2 - 2, h - 6, 1, 1, "#6cc473");
    px(c, w / 2 + 1, h - 6, 1, 1, "#6cc473");
  });
  make(scene, "crop_1", 14, 16, (c, w, h) => {
    px(c, w / 2 - 1, h - 8, 2, 6, "#3f9a50");
    px(c, w / 2 - 3, h - 9, 2, 1, "#4da065");
    px(c, w / 2 + 1, h - 11, 2, 1, "#4da065");
  });
  // pixel boulder prop for rocky ground
  make(scene, "rock_prop", 24, 20, (c, w, h) => {
    groundShadow(c, w / 2 + 1, h - 4, 9);
    for (let y = 4; y < h - 3; y++) {
      const t = (y - 4) / (h - 7);
      const hw = Math.round((4 + t * 6) * (1 - 0.25 * Math.abs(t - 0.5) * 2));
      for (let x = Math.round(w / 2 - hw); x <= Math.round(w / 2 + hw); x++) {
        const edge = x === Math.round(w / 2 - hw) || x === Math.round(w / 2 + hw) || y === 4 || y === h - 4;
        if (edge) px(c, x, y, 1, 1, "#57636f");
        else if (x < w / 2 - 1 && n2(x, y, 97) > 0.6) px(c, x, y, 1, 1, "#a3adb8");
        else px(c, x, y, 1, 1, n2(x, y, 101) > 0.7 ? "#8a96a3" : "#7a8693");
      }
    }
  });
}

// ---------------------------------------------------------------- decorations
// Flowers, fences, signs and crates — cheap charm for populated areas.

export function generateDecorations(scene: Phaser.Scene): void {
  const flowerPal = (petal: string, center: string): Record<string, string> => ({
    s: "#3a8a47",
    p: petal,
    c: center,
  });
  make(scene, "flower_red", 10, 12, (c, w, h) => {
    drawMap(
      c,
      [
        "..s..s..",
        ".spssps.",
        "..sccs..",
        "..ssss..",
        "...ss...",
        "...s....",
      ],
      flowerPal("#e86a6a", "#fff3b0"),
      1,
      4,
    );
  });
  make(scene, "flower_yellow", 10, 12, (c, w, h) => {
    drawMap(
      c,
      [
        "..s..s..",
        ".spssps.",
        "..sccs..",
        "..ssss..",
        "...ss...",
        "...s....",
      ],
      flowerPal("#f2d066", "#c94040"),
      1,
      4,
    );
  });
  make(scene, "fence", 32, 14, (c, w, h) => {
    for (const x of [2, 14, 26]) {
      px(c, x, 2, 3, 11, "#8a6a45");
      px(c, x, 2, 3, 2, "#a07b52");
      px(c, x, 12, 3, 1, "#6b4a2f");
    }
    px(c, 2, 5, w - 4, 2, "#7d5f3d");
    px(c, 2, 9, w - 4, 2, "#7d5f3d");
  });
  make(scene, "sign", 14, 16, (c, w, h) => {
    px(c, w / 2 - 1, 8, 3, 7, "#6b4a2f");
    px(c, 2, 2, 10, 7, "#a07b52");
    px(c, 2, 2, 10, 1, "#8a6a45");
    px(c, 4, 4, 6, 1, "#5a3d26");
    px(c, 4, 6, 4, 1, "#5a3d26");
  });
  make(scene, "crate", 14, 14, (c, w, h) => {
    groundShadow(c, w / 2, h - 3, 6);
    px(c, 1, 1, 12, 11, "#a07b52");
    px(c, 1, 1, 12, 2, "#b58a5c");
    px(c, 1, 11, 12, 1, "#7d5f3d");
    px(c, 1, 1, 1, 11, "#7d5f3d");
    px(c, 12, 1, 1, 11, "#7d5f3d");
    // diagonal brace
    for (let i = 0; i < 10; i++) px(c, 2 + i, 2 + i, 1, 1, "#8a6a45");
  });
}

export function generateAssets(scene: Phaser.Scene): void {
  generatePixelTerrain(scene);
  generateEdgeTiles(scene);
  generateCliffs(scene);
  generateTrees(scene);
  generateBuildings(scene);
  generateStructures(scene);
  generateWater(scene);
  generateTrainer(scene);
  generateNPCs(scene);
  generateProps(scene);
  generateDecorations(scene);
  createAnimations(scene);
}