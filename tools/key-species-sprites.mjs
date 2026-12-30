import { mkdir, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import sharp from "sharp";

const srcDir = process.argv[2];
const destDir = process.argv[3] ?? "apps/web/public/art/species";
if (!srcDir) {
  console.error("usage: node tools/key-species-sprites.mjs <source-dir> [dest-dir]");
  process.exit(1);
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

await mkdir(destDir, { recursive: true });
  const files = (await readdir(srcDir)).filter(name => /^species-\d{3}(?:-[A-Z]{2})?-.+\.(png|jpg|jpeg|webp)$/i.test(name) || /^species-\d{3}-[A-Z]{2}\.(png|jpg|jpeg|webp)$/i.test(name));
for (const file of files) {
  const variant = file.match(/species-(\d{3})-([A-Z]{2})(?:-|\.)/);
  const id = variant ? `${variant[1]}-${variant[2]}` : file.match(/species-(\d{3})-/)?.[1];
  if (!id) continue;
  const input = join(srcDir, file);
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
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
    if (dist([data[i], data[i + 1], data[i + 2]], bg) > 72) return;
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
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      let nearClear = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (data[((y + dy) * w + (x + dx)) * 4 + 3] === 0) nearClear = true;
      }
      if (!nearClear) continue;
      const d = dist([data[i], data[i + 1], data[i + 2]], bg);
      if (d < 110) data[i + 3] = 0;
      else {
        data[i + 1] = Math.min(data[i + 1], Math.max(data[i], data[i + 2]) + 8);
      }
    }
  }
  await sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(join(destDir, `${id}.png`));
  console.log(`keyed ${basename(file)} -> ${id}.png`);
}
