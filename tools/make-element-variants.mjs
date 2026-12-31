import { readdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const dir = process.argv[2] ?? "apps/web/public/art/species";
const only = new Set(process.argv.slice(3));

const AFFINITIES = {
  TH: { hue: 18, sat: 1.15, light: 1.02, mark: [255, 122, 48] },
  CY: { hue: 196, sat: 0.85, light: 1.08, mark: [170, 220, 255] },
  AQ: { hue: 206, sat: 1.05, light: 1.0, mark: [64, 156, 220] },
  GA: { hue: 50, sat: 1.2, light: 1.06, mark: [244, 208, 63] },
  MI: { hue: 32, sat: 0.55, light: 0.96, mark: [150, 124, 86] },
  FL: { hue: 118, sat: 1.05, light: 1.0, mark: [72, 168, 78] },
  AE: { hue: 190, sat: 0.35, light: 1.12, mark: [220, 232, 236] },
  LU: { hue: 48, sat: 0.9, light: 1.14, mark: [255, 236, 150] },
  VO: { hue: 274, sat: 0.8, light: 0.78, mark: [92, 52, 140] },
  SO: { hue: 286, sat: 0.95, light: 1.02, mark: [176, 102, 214] },
  CR: { hue: 96, sat: 1.15, light: 1.0, mark: [154, 230, 90] },
  PL: { hue: 328, sat: 1.1, light: 1.04, mark: [255, 92, 150] },
};

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function recolor(data, spec) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 16) continue;
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (l < 0.08 || l > 0.94) continue;
    const mix = s < 0.12 ? 0.55 : 0.88;
    let delta = spec.hue - h;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const nh = h + delta * mix;
    const ns = Math.min(1, s * spec.sat * 0.55 + spec.sat * 0.35);
    const nl = Math.min(0.92, Math.max(0.08, l * spec.light));
    const [r, g, b] = hslToRgb(nh, ns, nl);
    data[i] = r; data[i + 1] = g; data[i + 2] = b;
  }
}

function opaqueBounds(data, w, h) {
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 24) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}

function stamp(data, w, h, x, y, rgb, radius) {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = (py * w + px) * 4;
      data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = 255;
    }
  }
}

function addMarks(data, w, h, affinity, spec) {
  const box = opaqueBounds(data, w, h);
  if (box.maxX <= box.minX) return;
  const cx = Math.round((box.minX + box.maxX) / 2);
  const top = box.minY;
  const right = box.maxX;
  if (affinity === "TH") {
    stamp(data, w, h, cx, Math.max(2, top - 2), spec.mark, 5);
    stamp(data, w, h, cx - 6, top + 4, [255, 196, 80], 3);
  } else if (affinity === "CY") {
    stamp(data, w, h, box.minX + 8, top + 10, spec.mark, 4);
    stamp(data, w, h, right - 8, top + 12, spec.mark, 3);
  } else if (affinity === "AQ") {
    stamp(data, w, h, right - 6, Math.round((box.minY + box.maxY) / 2), spec.mark, 4);
  } else if (affinity === "GA") {
    stamp(data, w, h, right - 4, top + 8, spec.mark, 3);
    stamp(data, w, h, right - 10, top + 16, [255, 244, 170], 2);
  } else if (affinity === "MI") {
    stamp(data, w, h, cx, top + 2, spec.mark, 4);
  } else if (affinity === "FL") {
    stamp(data, w, h, cx - 8, top + 2, spec.mark, 4);
    stamp(data, w, h, cx + 8, top + 3, [120, 196, 90], 3);
  } else if (affinity === "AE") {
    stamp(data, w, h, box.minX + 4, Math.round((top + box.maxY) / 2), spec.mark, 3);
    stamp(data, w, h, right - 4, Math.round((top + box.maxY) / 2) + 6, spec.mark, 3);
  } else if (affinity === "LU") {
    stamp(data, w, h, cx, top + 1, spec.mark, 4);
  } else if (affinity === "VO") {
    stamp(data, w, h, cx, top + 6, spec.mark, 5);
  } else if (affinity === "SO") {
    stamp(data, w, h, box.minX + 6, top + 14, spec.mark, 3);
    stamp(data, w, h, right - 6, top + 14, spec.mark, 3);
  } else if (affinity === "CR") {
    stamp(data, w, h, cx + 10, box.maxY - 8, spec.mark, 3);
  } else if (affinity === "PL") {
    stamp(data, w, h, right - 8, top + 6, spec.mark, 4);
  }
}

const files = (await readdir(dir)).filter(name => /^\d{3}\.png$/.test(name) && (only.size === 0 || only.has(name.slice(0, 3))));
for (const file of files) {
  const id = file.slice(0, 3);
  const input = join(dir, file);
  for (const [affinity, spec] of Object.entries(AFFINITIES)) {
    const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    recolor(data, spec);
    addMarks(data, info.width, info.height, affinity, spec);
    await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
      .png({ compressionLevel: 9 })
      .toFile(join(dir, `${id}-${affinity}.png`));
  }
  console.log(`variants ${id}`);
}
