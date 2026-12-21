// Procedural Gen-1-style pixel creature sprites for battles. Each species id
// hashes to a deterministic body plan + palette so every creature looks
// consistent across sessions, drawn as hard pixels with an outline pass.

import * as Phaser from "phaser";

type Ctx = CanvasRenderingContext2D;

function n2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hexRGB(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexRGB(a);
  const [br, bg, bb] = hexRGB(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${c(ar, br)},${c(ag, bg)},${c(ab, bb)})`;
}

const BASE_COLORS = [
  "#e05a4e", "#4e8fe0", "#5ab35a", "#e0a94e",
  "#9a5ae0", "#4ed0b8", "#e07ab8", "#b08a5a",
];

export function creatureKey(speciesId: string): string {
  return `creature_${speciesId}`;
}

export function generateCreature(scene: Phaser.Scene, key: string, seed: number): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, 32, 32);
  if (!tex) return;
  const c = tex.getContext();
  paintCreature(c, seed);
  tex.refresh();
}

type Shape = (x: number, y: number) => boolean;

function paintCreature(c: Ctx, seed: number): void {
  c.clearRect(0, 0, 32, 32);
  const base = BASE_COLORS[seed % BASE_COLORS.length] as string;
  const dark = mix(base, "#000000", 0.35);
  const light = mix(base, "#ffffff", 0.35);
  const belly = mix(base, "#ffffff", 0.6);
  const outline = mix(base, "#000000", 0.6);
  const plan = Math.floor(n2(0, 0, seed) * 5);

  // ground shadow
  c.fillStyle = "rgba(0,0,0,0.25)";
  c.fillRect(8, 28, 16, 2);

  let shape: Shape;
  let eyes: Array<[number, number]> = [];
  const cx = 16;

  if (plan === 0) {
    // blob: round body with ear bumps
    shape = (x, y) => {
      const dx = x - cx, dy = y - 18;
      if (dx * dx + dy * dy <= 11 * 11) return true;
      // ears
      if ((x - cx + 6) * (x - cx + 6) + (y - 7) * (y - 7) <= 3 * 3) return true;
      if ((x - cx - 6) * (x - cx - 6) + (y - 7) * (y - 7) <= 3 * 3) return true;
      return false;
    };
    eyes = [[cx - 4, 16], [cx + 3, 16]];
  } else if (plan === 1) {
    // quadruped: horizontal body, head, legs, tail
    shape = (x, y) => {
      const dx = x - cx + 2, dy = y - 18;
      if ((dx * dx) / (10 * 10) + (dy * dy) / (6 * 6) <= 1) return true; // body
      const hx = x - (cx + 8), hy = y - 12;
      if (hx * hx + hy * hy <= 5 * 5) return true; // head
      if (y >= 22 && y <= 27 && (x === cx - 6 || x === cx - 1 || x === cx + 3 || x === cx + 7)) return true; // legs
      if (y >= 14 && y <= 16 && x >= cx - 12 && x <= cx - 8) return true; // tail
      return false;
    };
    eyes = [[cx + 8, 11], [cx + 10, 11]];
  } else if (plan === 2) {
    // biped: torso, head, arms
    shape = (x, y) => {
      if (Math.abs(x - cx) <= 5 && y >= 14 && y <= 24) return true; // torso
      const hx = x - cx, hy = y - 8;
      if (hx * hx + hy * hy <= 6 * 6) return true; // head
      if (y >= 15 && y <= 20 && (Math.abs(x - cx) === 6 || Math.abs(x - cx) === 7)) return true; // arms
      if (y >= 25 && y <= 28 && (x === cx - 3 || x === cx - 2 || x === cx + 2 || x === cx + 3)) return true; // legs
      return false;
    };
    eyes = [[cx - 3, 7], [cx + 2, 7]];
  } else if (plan === 3) {
    // serpent: coiled S body
    shape = (x, y) => {
      const t = (x - 6) / 20;
      if (t < 0 || t > 1) return false;
      const midY = 18 + Math.sin(t * Math.PI * 2) * 5;
      if (Math.abs(y - midY) <= 3) return true;
      const hx = x - 24, hy = y - 14;
      if (hx * hx + hy * hy <= 5 * 5) return true;
      return false;
    };
    eyes = [[cx + 8, 13]];
  } else {
    // insect: round body + wings + antennae
    shape = (x, y) => {
      const dx = x - cx, dy = y - 20;
      if (dx * dx + dy * dy <= 8 * 8) return true;
      const hx = x - cx, hy = y - 11;
      if (hx * hx + hy * hy <= 5 * 5) return true;
      // wings
      if ((x - cx - 9) * (x - cx - 9) / 16 + (y - 16) * (y - 16) / 25 <= 1) return true;
      if ((x - cx + 9) * (x - cx + 9) / 16 + (y - 16) * (y - 16) / 25 <= 1) return true;
      // antennae
      if ((y === 5 || y === 6) && (x === cx - 3 || x === cx + 3)) return true;
      return false;
    };
    eyes = [[cx - 2, 10], [cx + 1, 10]];
  }

  const inside = (x: number, y: number): boolean => shape(x, y);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      if (!inside(x, y)) continue;
      const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
      if (edge) {
        c.fillStyle = outline;
        c.fillRect(x, y, 1, 1);
        continue;
      }
      // belly shading on the lower half, lit top
      const n = n2(x, y, seed + 7);
      let col: string = base;
      if (y > 20 && inside(x, y + 1)) col = belly;
      else if (n > 0.8) col = light;
      else if (n < 0.15) col = dark;
      c.fillStyle = col;
      c.fillRect(x, y, 1, 1);
    }
  }

  // eyes with a highlight
  for (const [ex, ey] of eyes) {
    c.fillStyle = "#1a1224";
    c.fillRect(ex, ey, 2, 2);
    c.fillStyle = "#ffffff";
    c.fillRect(ex, ey, 1, 1);
  }
  // mouth
  c.fillStyle = outline;
  const [mx, my] = eyes[0] as [number, number];
  c.fillRect(mx + 1, my + 4, 2, 1);
}