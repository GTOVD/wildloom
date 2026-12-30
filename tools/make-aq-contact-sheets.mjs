import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const srcDir = process.argv[2] ?? "apps/web/public/art/species";
const destDir = process.argv[3] ?? "art-src/qa";
const affinity = (process.argv[4] ?? "AQ").toUpperCase();
const cell = 128;
const cols = 10;

await mkdir(destDir, { recursive: true });
const files = (await readdir(srcDir))
  .filter(name => name.endsWith(`-${affinity}.png`))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const rows = Math.ceil(files.length / cols);
const canvas = sharp({
  create: {
    width: cols * cell,
    height: rows * cell,
    channels: 4,
    background: { r: 18, g: 18, b: 22, alpha: 1 },
  },
});

const composites = [];
for (let i = 0; i < files.length; i++) {
  const x = (i % cols) * cell;
  const y = Math.floor(i / cols) * cell;
  const buf = await sharp(join(srcDir, files[i]))
    .resize(cell - 8, cell - 22, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const label = Buffer.from(
    `<svg width="${cell}" height="18"><text x="4" y="13" font-size="11" font-family="sans-serif" fill="#ddd">${files[i].replace(".png", "")}</text></svg>`
  );
  composites.push({ input: buf, left: x + 4, top: y + 18 });
  composites.push({ input: label, left: x, top: y });
}

await canvas.composite(composites).png().toFile(join(destDir, `${affinity}-forms.png`));
console.log(`${affinity}-forms.png`, files.length);
