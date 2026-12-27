import { createWorld, tileAt } from "@wildloom/worldgen";
const world = createWorld("io-arena");
const WILD = new Set(["neutral_arena", "ancient_rainforest"]);
const t = (x: number, y: number) => tileAt(world, x, y).primary;
// Spawn tile from the test run: 53,-8. Probe a spiral for wild tiles.
console.log("spawn 53,-8 =", t(53, -8));
let found = 0;
outer: for (let r = 0; r <= 20 && found < 12; r++) {
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const p = t(53 + dx, -8 + dy);
      if (WILD.has(p)) { console.log(`wild at (${53 + dx},${-8 + dy}) r=${r}: ${p}`); found++; if (found >= 12) break outer; }
    }
  }
}
// Also report terrain along +x walk path 53..98
const path: string[] = [];
for (let x = 53; x <= 98; x++) path.push(t(x, -8));
console.log("+x path terrain:", path.join(","));