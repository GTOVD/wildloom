// F10 placement preview harness. Settles 10 games against stored ratings.
// Ranked stays off. Friendly nearby duels stay unrated.
//
//   EXPEDITION_PLACEMENT_PREVIEW=1 node --import tsx placement-preview.mts
//
// Optional: --dir <rating-dir>  --player <id>  --opponent <id>

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isEstablished } from "@wildloom/rating";
import {
  establishPreviewPlayer,
  placementPreviewRequested,
  runPlacementPreview,
  tenPreviewGames,
} from "./src/placementPreview.js";
import { createFileRatingStore } from "./src/ratingStore.js";
import { rankedHealth, rankedLive } from "./src/rankedGate.js";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

if (!placementPreviewRequested()) {
  console.error("Placement preview is off. Set EXPEDITION_PLACEMENT_PREVIEW=1.");
  process.exit(1);
}

if (rankedLive("1") || rankedHealth("1").ranked) {
  console.error("Placement preview refuses to run while ranked is live.");
  process.exit(1);
}

const directory = arg("--dir")
  ?? process.env.EXPEDITION_RATINGS?.trim()
  ?? mkdtempSync(join(tmpdir(), "wildloom-placement-preview-"));
const playerId = arg("--player") ?? "preview-placer";
const opponentId = arg("--opponent") ?? "preview-helper";
const dummyId = "preview-dummy";
const prefix = `preview-${Date.now().toString(36)}`;

const store = createFileRatingStore(directory);
const helper = await establishPreviewPlayer(store, opponentId, dummyId, prefix);
const report = await runPlacementPreview(store, {
  playerId,
  preview: true,
  games: tenPreviewGames(prefix, opponentId, [
    "win", "loss", "win", "loss", "win", "loss", "win", "loss", "win", "loss",
  ]),
});

if (!isEstablished(report.playerAfter) || !isEstablished(helper)) {
  console.error("Placement preview did not publish stored ratings.");
  process.exit(1);
}

const health = rankedHealth("1");
console.log(JSON.stringify({
  directory,
  ranked: health.ranked,
  rankedGate: health.rankedGate,
  helperRating: helper.rating,
  playerRating: report.playerAfter.rating,
  gamesSettled: report.gamesSettled,
  recorded: report.recorded,
}, null, 2));
