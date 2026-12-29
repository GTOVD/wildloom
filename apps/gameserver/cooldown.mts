// E13 cooldown experiment. From apps/gameserver: node --import tsx cooldown.mts
// Compare no cooldown vs one-turn cooldown vs repetition decay. Live combat
// stays on policy none. Equipped moves resolve as Strike or Guard with draft scales.
import assert from "node:assert/strict";
import { RULESET_ID } from "@wildloom/protocol";
import {
  LIVE_COOLDOWN_POLICY, formatCooldownLines, runCooldownReport,
} from "./src/cooldown.js";

assert.equal(LIVE_COOLDOWN_POLICY, "none");

console.log(`Ruleset ${RULESET_ID}`);
const report = runCooldownReport();
for (const sample of report.samples) {
  assert.equal(sample.forcedSkips, 0, `${sample.policy} forced a skip`);
  assert.ok(sample.minLegal >= 1, `${sample.policy} emptied the legal set`);
}
for (const line of formatCooldownLines(report)) console.log(line);
