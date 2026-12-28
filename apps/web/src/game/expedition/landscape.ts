import { fieldStations, tileCenter } from "@wildloom/worldgen";
import { drawExplorer, type Stride } from "./explorer";
import { drawCreature } from "./fauna";
import { createTerrain, SPAN, TILE, type Scenery } from "./terrain";
import { createIllustrations, oval, path, random, TAU, wash } from "./woodland";

type Point = { x: number; y: number };
type Player = Point & { id: string; name: string };
type Wild = Point & { element: string; name: string };
type Brush = CanvasRenderingContext2D;
type Layer =
  | { feet: number; prop: Scenery }
  | { feet: number; wild: Wild }
  | { feet: number; player: Player; swimming: boolean; motion: Stride }
  | { feet: number; station: Point };

const UNITS = TILE / 16;
const isTree = (p: Scenery) => p.kind === "tree" || p.kind === "fir";

function shadows() {
  // The crown casts a broken-edged pool of cool shade to the lower right.
  const image = document.createElement("canvas");
  image.width = 190;
  image.height = 124;
  const c = image.getContext("2d")!;
  const rng = random(379);
  c.translate(85, 59);
  c.rotate(.28);
  c.scale(1, .61);
  oval(c, wash(c, 0, 0, 85, "#092f38b5", "#093a3b00"), 0, 0, 85, 85);
  for (let i = 0; i < 60; i++) {
    const a = rng() * TAU, d = Math.sqrt(rng()) * 59;
    oval(c, "#093e3d1e", Math.cos(a) * d, Math.sin(a) * d, rng() * 15 + 6, rng() * 13 + 6);
  }
  return image;
}

function sunflecks() {
  const image = document.createElement("canvas");
  image.width = 320;
  image.height = 180;
  const c = image.getContext("2d")!;
  const rng = random(740);
  c.translate(160, 90);
  c.scale(1, .55);
  oval(c, wash(c, 0, 0, 150, "#fff68937", "#fff19c00"), 0, 0, 150, 150);
  for (let i = 0; i < 36; i++) {
    const a = rng() * TAU, d = Math.sqrt(rng()) * 117;
    const x = Math.cos(a) * d, y = Math.sin(a) * d;
    const r = 8 + rng() * 30;
    oval(c, wash(c, x, y, r, "#ffffa650", "#fff7b300"), x, y, r, r);
  }
  return image;
}

function ripple(c: Brush, x: number, y: number, phase: number, size: number) {
  const t = Math.sin(phase);
  x += 3 * Math.cos(phase);
  y += 1.8 * t;
  c.globalAlpha = .5 + .35 * t;
  c.beginPath();
  c.moveTo(x - size * 2.5, y);
  c.quadraticCurveTo(x - size, y + 2.4, x + size * 2.5, y - 1.3);
  c.quadraticCurveTo(x, y + 4, x - size * 2.5, y);
  c.fillStyle = "#c3fffa";
  c.fill();
  oval(c, "#edfffd", x + size, y + 4, size * .7, .82);
  if (t > .72) {
    oval(c, "#ffffff", x, y + 1, .94, size * (t - .72) * 3);
    oval(c, "#ffffff", x, y + 1, size, .89);
  }
  c.globalAlpha = 1;
}

function paintFieldStation(c: Brush) {
  c.lineJoin = "round";
  c.lineCap = "round";
  oval(c, "#0d2c2a55", 8, 10, 62, 16);
  oval(c, "#c4a46a", 0, 8, 54, 14);
  oval(c, "#d8bc82", -4, 6, 38, 9);

  path(c, "M-46 6 L-40 -78 L-34 6 Z", "#6a4328", "#2c2118", 1.6);
  path(c, "M38 8 L44 -74 L50 8 Z", "#5a3822", "#2c2118", 1.6);
  path(c, "M-41 -76 L45 -72", "transparent", "#d9c39a", 1.4);

  path(c, "M-58 -52 Q-8 -86 62 -50 L54 -34 Q-6 -62 -52 -36 Z", "#1d4f4a", "#163833", 1.5);
  path(c, "M-60 -56 Q-6 -92 64 -54 L58 -40 Q-4 -70 -54 -40 Z", "#e2b15a", "#8a5424", 1.6);
  path(c, "M-52 -50 Q-4 -78 54 -48", "transparent", "#f3d48a", 2.2);
  for (let i = 0; i < 7; i++) {
    const x = -48 + i * 16;
    path(c, `M${x} -42 Q${x + 8} -34 ${x + 16} -42`, "#c9843a", "#8a5424", 1.1);
  }
  path(c, "M-54 -40 Q-50 -18 -46 4", "transparent", "#cbb892", 1.2);
  path(c, "M56 -38 Q52 -16 48 6", "transparent", "#cbb892", 1.2);

  path(c, "M-28 8 L-22 -28 L-16 8 Z", "#7a4a2a", "#2d1d14", 1.3);
  path(c, "M-8 8 L-14 -28 L-20 8 Z", "#6a3f24", "#2d1d14", 1.3);
  path(c, "M-36 -26 L-4 -30 L-2 -4 L-34 0 Z", "#efe2bf", "#5a3b24", 1.5);
  path(c, "M-33 -23 L-8 -26 L-7 -8 L-32 -5 Z", "#d7ebc4");
  path(c, "M-30 -12 Q-22 -20 -14 -14 Q-18 -8 -28 -9", "transparent", "#3d86a0", 1.6);
  oval(c, "#c4482d", -18, -16, 1.8, 1.8);
  path(c, "M-12 -22 L-10 -18 L-8 -22 L-10 -24 Z", "#2c5a48");
  oval(c, "#2c5a48", -10, -20.5, 3.2, 3.2);
  path(c, "M-10 -23.4 V-17.6 M-12.8 -20.5 H-7.2", "transparent", "#f4efe0", 0.8);

  path(c, "M20 8 H42 V-8 H20 Z", "#8a5a32", "#2d1d14", 1.3);
  path(c, "M23 1 H39", "transparent", "#c99658", 1.1);
  path(c, "M31 -8 V-52", "transparent", "#3a2a22", 2.4);
  path(c, "M31 -52 Q44 -52 44 -40", "transparent", "#3a2a22", 2);
  path(c, "M38 -40 H50 L48 -22 H40 Z", "#d7a441", "#5a3a16", 1.4);
  oval(c, "#ffe7a0", 44, -31, 5.2, 6.4);
  oval(c, "#fff6c8", 43, -33, 2.1, 2.4);
  path(c, "M39 -41 H49 V-38 H39 Z", "#6b4a22");
}

function stationSprite() {
  const image = document.createElement("canvas");
  image.width = 280;
  image.height = 260;
  const c = image.getContext("2d")!;
  c.translate(140, 196);
  paintFieldStation(c);
  return image;
}

function lanternGlow(c: Brush, x: number, y: number, time: number) {
  const flicker = .72 + .28 * Math.sin(time * 7.3);
  const glow = wash(c, x, y, 28, `#ffe08a${Math.round(70 * flicker).toString(16).padStart(2, "0")}`, "#ffe08a00");
  oval(c, glow, x, y, 28, 22);
}

function sunlight(c: Brush, left: number, top: number, w: number, h: number, time: number) {
  const spacing = 680;
  for (let i = Math.floor((left - 30) / spacing); i <= Math.floor((left + w + 30) / spacing); i++) {
    for (let j = Math.floor((top - 30) / spacing); j <= Math.floor((top + h + 30) / spacing); j++) {
      const rng = random(19873 + i * 13941 + j * 43933);
      const ox = i * spacing - left, oy = j * spacing - top;
      for (let n = 0; n < 40; n++) {
        const t = time * .52 + rng() * TAU;
        const x = ox + rng() * spacing + Math.cos(t) * 21;
        const y = oy + rng() * spacing + Math.sin(t * 2) * 9;
        if (n === 0) {
          const flutter = .23 + Math.abs(Math.sin(time * 13 + i)) * .77;
          oval(c, "#793f25", x, y, 1, 4, .23);
          for (const side of [-1, 1]) {
            oval(c, "#fff3a0", x + side * flutter * 4, y - 1, flutter * 4.5, 4, side * .8);
            oval(c, "#ffb945", x + side * flutter * 3, y + 3, flutter * 2.8, 2.3);
          }
        } else {
          const brightness = Math.sin(t * 3 + i + j);
          if (brightness > 0) {
            c.globalAlpha = brightness;
            oval(c, "#fff98f4a", x, y, 4, 4);
            oval(c, "#fffed6", x, y, 1.6, 1.6);
            c.globalAlpha = 1;
          }
        }
      }
    }
  }
  const vignette = c.createRadialGradient(w * .48, h * .45, 0, w * .5, h * .5, Math.hypot(w, h) * .54);
  vignette.addColorStop(0, "#fff69e08");
  vignette.addColorStop(.48, "#06223500");
  vignette.addColorStop(1, "#041b306e");
  c.fillStyle = vignette;
  c.fillRect(0, 0, w, h);
}

/** Retain one renderer per seed. Positions are signed world pixels; time is in seconds. */
export function createLandscape(seed: string) {
  const terrain = createTerrain(seed);
  const sprite = createIllustrations();
  const movement = new Map<string, Stride>();
  const stations = fieldStations(seed).map(({ station }) => {
    const at = tileCenter(station.x, station.y);
    return { x: at.x * UNITS, y: at.y * UNITS };
  });
  let shade: HTMLCanvasElement | undefined;
  let light: HTMLCanvasElement | undefined;
  let outpost: HTMLCanvasElement | undefined;
  return function render(
    ctx: Brush, width: number, height: number, x: number, y: number, time: number,
    players: Player[], wilds: Wild[], selfId: string,
  ): void {
    if (!(width > 0 && height > 0)) return;
    const zoom = Math.min(1, Math.max(38 / TILE, width / 860));
    const w = width / zoom, h = height / zoom;
    const left = x * UNITS - w / 2, top = y * UNITS - h / 2;
    const right = left + w, bottom = top + h;
    const visible = (p: Point) => p.x * UNITS >= left - 70 && p.x * UNITS <= right + 70 &&
      p.y * UNITS >= top - 70 && p.y * UNITS <= bottom + 70;
    const actors: Point[] = [];
    const layers: Layer[] = [];
    const patches = [];
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.scale(zoom, zoom);
    ctx.translate(-left, -top);
    shade ??= shadows();
    light ??= sunflecks();
    const x0 = Math.floor((left - 154) / SPAN), x1 = Math.floor((right + 100) / SPAN);
    const y0 = Math.floor((top - 106) / SPAN), y1 = Math.floor((bottom + 196) / SPAN);
    // Keep at least the viewport plus a one-patch ring, including on 4K
    // displays. Warm one approaching patch per frame to avoid row-sized hitches.
    const capacity = (x1 - x0 + 3) * (y1 - y0 + 3);
    let painted = false;
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        if (!terrain.cached(i, j)) painted = true;
        const patch = terrain.patch(i, j, capacity);
        patches.push(patch);
        // The two-unit bleed is painted from the same global coordinates
        // on both sides, so fractional camera movement can't open a seam.
        ctx.drawImage(patch.floor, i * SPAN - 2, j * SPAN - 2, SPAN + 4, SPAN + 4);
      }
    }
    if (!painted) {
      warm: for (let j = Math.floor((top - 204) / SPAN); j <= Math.floor((bottom + 294) / SPAN); j++) {
        for (let i = Math.floor((left - 252) / SPAN); i <= Math.floor((right + 198) / SPAN); i++) {
          if (!terrain.cached(i, j)) {
            terrain.patch(i, j, capacity);
            break warm;
          }
        }
      }
    }
    for (const patch of patches) {
      for (const wave of patch.waves) {
        ripple(ctx, wave.x, wave.y, wave.phase + time * 1.8, wave.size);
      }
      for (const prop of patch.props) {
        const { x: px, y: py, scale } = prop;
        if (px < left - 154 || px > right + 100 || py < top - 106 || py > bottom + 196) continue;
        if (isTree(prop)) {
          ctx.drawImage(shade, px - 48 * scale, py - 44 * scale, 190 * scale, 124 * scale);
          oval(ctx, "#092e3270", px + scale * 5, py + scale, 32 * scale, 8 * scale);
          if (prop.variant === 0) {
            const drift = Math.sin(time * .72 + px) * 6;
            ctx.drawImage(light, px - 171 * scale + drift, py - 48 * scale, 208 * scale, 117 * scale);
          }
        } else if (prop.kind !== "lily") {
          const r = (prop.kind === "bush" ? 30 : 18) * scale;
          oval(ctx, "#133d3540", px + r * .28, py, r, r * .31);
        }
        layers.push({ feet: py, prop });
      }
    }
    outpost ??= stationSprite();
    for (const station of stations) {
      if (station.x < left - 160 || station.x > right + 160 || station.y < top - 180 || station.y > bottom + 80) continue;
      layers.push({ feet: station.y + 6, station });
    }
    for (const wild of wilds) {
      if (!visible(wild)) continue;
      layers.push({ feet: wild.y * UNITS + 22, wild });
      actors.push(wild);
    }
    for (const player of players) {
      if (!visible(player)) continue;
      const motion = movement.get(player.id) ?? {
        x: player.x, y: player.y, left: false, back: false, phase: 0, lastStep: -1,
      };
      const dx = player.x - motion.x, dy = player.y - motion.y;
      const distance = Math.hypot(dx, dy);
      if (distance > .01) {
        motion.phase += distance * .24;
        motion.lastStep = time;
        if (Math.abs(dx) > .01) motion.left = dx < 0;
        motion.back = dy < -Math.abs(dx);
        motion.x = player.x;
        motion.y = player.y;
      }
      movement.set(player.id, motion);
      actors.push(player);
      const swimming = terrain.swimming(player.x, player.y);
      layers.push({ feet: player.y * UNITS + (swimming ? 19 : 30), player, motion, swimming });
    }
    if (movement.size > players.length) {
      for (const id of movement.keys()) {
        if (!players.some(p => p.id === id)) movement.delete(id);
      }
    }
    layers.sort((a, b) => a.feet - b.feet);
    for (const layer of layers) {
      ctx.save();
      if ("prop" in layer) {
        const { prop } = layer;
        const { kind, leaves, variant, scale, x: px, y: py } = prop;
        const image = sprite(kind, leaves, variant);
        ctx.translate(px, py);
        ctx.scale(scale, scale);
        if (isTree(prop) || kind === "bush") {
          const tall = isTree(prop);
          const radius = tall ? 64 : 33;
          const sway = Math.sin(time * 1.48 + px * .012 + py * .007);
          ctx.transform(1, 0, sway * (tall ? .018 : .045), 1, 0, 0);
          for (const actor of actors) {
            const dx = (actor.x * UNITS - px) / scale;
            const dy = (actor.y * UNITS - py) / scale + (tall ? 76 : 16);
            const distance = Math.hypot(dx, dy * (tall ? .85 : 1.3));
            ctx.globalAlpha = Math.min(ctx.globalAlpha, Math.max(.12, (distance - radius) / 27));
          }
        }
        ctx.drawImage(image, -image.width / 4, 12 - image.height / 2, image.width / 2, image.height / 2);
      } else if ("station" in layer) {
        const { station } = layer;
        for (const actor of actors) {
          const dx = actor.x * UNITS - station.x;
          const dy = actor.y * UNITS - station.y + 18;
          const distance = Math.hypot(dx, dy * 1.15);
          ctx.globalAlpha = Math.min(ctx.globalAlpha, Math.max(.34, (distance - 52) / 28));
        }
        ctx.drawImage(outpost!, station.x - 140, station.y - 196);
        lanternGlow(ctx, station.x + 44, station.y - 31, time);
      } else if ("wild" in layer) {
        const { wild } = layer;
        drawCreature(ctx, wild.element, wild.x * UNITS, wild.y * UNITS, 50, time);
      } else {
        const { player, motion, swimming } = layer;
        ctx.translate(player.x * UNITS, player.y * UNITS);
        drawExplorer(ctx, motion, swimming, time, player.id === selfId);
      }
      ctx.restore();
    }
    // Names stay legible when a peer is behind a branch.
    ctx.font = "bold 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4;
    ctx.fillStyle = "#fffde9";
    ctx.strokeStyle = "#162c36";
    for (const p of players) {
      if (p.id === selfId || !visible(p)) continue;
      ctx.strokeText(p.name, p.x * UNITS, p.y * UNITS - 44, 158);
      ctx.fillText(p.name, p.x * UNITS, p.y * UNITS - 44, 158);
    }
    ctx.translate(left, top);
    sunlight(ctx, left, top, w, h, time);
    ctx.restore();
  };
}
