import { createWorld, tileAt } from "@wildloom/worldgen";

const world = createWorld("io-arena");
// Player spawn tile is (55, 9) from pixel 884,148 (floor(884/16)=55, floor(148/16)=9).
const cx = 55, cy = 9;
const R = 8;
for (let y = cy - R; y <= cy + R; y++) {
  let row = "";
  for (let x = cx - R; x <= cx + R; x++) {
    const p = tileAt(world, x, y).primary;
    let ch = "?";
    if (p === "neutral_arena") ch = "N";        // wild
    else if (p === "ancient_rainforest") ch = "R"; // wild
    else if (p === "deep_ocean_trench") ch = "~";
    else if (p === "prismatic_salt_flat") ch = "s";
    else if (p === "tundra_shelf") ch = "t";
    else if (p === "crystalline_cavern") ch = "c";
    else if (p === "volcanic_rift") ch = "v";
    else if (p === "magma_chamber") ch = "m";
    else if (p === "thunderhead_storm") ch = "T";
    else if (p === "near_vacuum_expanse") ch = "^";
    row += ch;
  }
  const mark = y === cy ? "  <- spawn row" : "";
  console.log(row + mark);
}
console.log("\nLegend: N=neutral_arena(wild) R=ancient_rainforest(wild) ~=ocean s=saltflat t=tundra c=crystal v=volcano m=magma T=storm ^=vacuum");
console.log("Center tile (" + cx + "," + cy + "):", tileAt(world, cx, cy).primary);