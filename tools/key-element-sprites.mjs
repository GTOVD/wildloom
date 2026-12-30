import { mkdir, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import sharp from "sharp";

const srcDir = process.argv[2] ?? "art-src/elemental";
const destDir = process.argv[3] ?? "apps/web/public/art/species";
const only = new Set(process.argv.slice(4));

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function destName(file) {
  const stem = basename(file).replace(/\.(png|jpg|jpeg|webp)$/i, "");
  const catalog = stem.match(/(?:species-)?(\d{3})-([A-Z]{2})$/i);
  if (catalog) return `${catalog[1]}-${catalog[2].toUpperCase()}.png`;
  const cast = stem.match(/(?:species-)?(ember|tide|bloom|volt|frost|stone|zephyr|umbra|lux|ferro)-([A-Z]{2})$/i);
  if (cast) return `${cast[1].toLowerCase()}-${cast[2].toUpperCase()}.png`;
  return;
}

function isScreenGreen(rgb) {
  const [r, g, b] = rgb;
  return g >= 140 && r <= 110 && b <= 110 && g >= r + 50 && g >= b + 50;
}

function isChroma(rgb, bg) {
  if (isScreenGreen(rgb)) return true;
  return dist(rgb, bg) < 42;
}

function neighbors(x, y, w, h) {
  const out = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < w && ny < h) out.push([nx, ny]);
  }
  return out;
}

function cleanFringe(data, w, h, passes) {
  for (let pass = 0; pass < passes; pass++) {
    const kill = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (!data[i + 3]) continue;
        let edge = false;
        for (const [nx, ny] of neighbors(x, y, w, h)) {
          if (data[(ny * w + nx) * 4 + 3] === 0) edge = true;
        }
        if (!edge) continue;
        const rgb = [data[i], data[i + 1], data[i + 2]];
        if (isScreenGreen(rgb) || (rgb[1] > rgb[0] + 36 && rgb[1] > rgb[2] + 36 && rgb[1] > 120)) {
          kill.push(i);
        } else if (rgb[1] > Math.max(rgb[0], rgb[2]) + 8) {
          data[i + 1] = Math.max(rgb[0], rgb[2]);
        }
      }
    }
    for (const i of kill) data[i + 3] = 0;
  }
}

await mkdir(destDir, { recursive: true });
const files = (await readdir(srcDir)).filter(name => /\.(png|jpg|jpeg|webp)$/i.test(name));
for (const file of files) {
  const out = destName(file);
  if (!out) continue;
  if (only.size && ![...only].some(id => out.startsWith(id))) continue;
  const { data, info } = await sharp(join(srcDir, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const corners = [sample(2, 2), sample(w - 3, 2), sample(2, h - 3), sample(w - 3, h - 3)];
  const bg = corners[0].map((_, k) => Math.round(corners.reduce((sum, c) => sum + c[k], 0) / corners.length));
  const seen = new Uint8Array(w * h);
  const queue = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (seen[idx]) return;
    const i = idx * 4;
    if (!isChroma([data[i], data[i + 1], data[i + 2]], bg)) return;
    seen[idx] = 1;
    queue.push(idx);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (queue.length) {
    const idx = queue.pop();
    const x = idx % w, y = (idx / w) | 0;
    data[idx * 4 + 3] = 0;
    push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
  }
  // Enclosed chroma pockets, such as gaps between legs, never touch the border.
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const rgb = [data[i], data[i + 1], data[i + 2]];
    if (isScreenGreen(rgb) || dist(rgb, bg) < 28) data[i + 3] = 0;
  }
  cleanFringe(data, w, h, 4);
  const keyed = await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  cleanFringe(keyed.data, keyed.info.width, keyed.info.height, 3);
  await sharp(keyed.data, { raw: { width: keyed.info.width, height: keyed.info.height, channels: 4 } })
    .png()
    .toFile(join(destDir, out));
  console.log(out);
}
