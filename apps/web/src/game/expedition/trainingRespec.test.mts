// Training Reset and Unlocks respec share the marks intent.
// Run from apps/web: node --import tsx --test src/game/expedition/trainingRespec.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EXPEDITION_LATER_RESPEC_COST, EXPEDITION_RESPEC_COST, expeditionRespecIntent,
} from "@wildloom/protocol";

test("Training Reset and Unlocks respec send the same marks intent", () => {
  const trainingUi = readFileSync(new URL("./Training.tsx", import.meta.url), "utf8");
  const unlocksUi = readFileSync(new URL("./Unlocks.tsx", import.meta.url), "utf8");
  assert.match(trainingUi, /expeditionRespecIntent/);
  assert.match(unlocksUi, /expeditionRespecIntent/);
  assert.equal(trainingUi.includes('op: "respec"'), false);
  assert.equal(trainingUi.includes('t: "train", op: "respec"'), false);
  assert.deepEqual(expeditionRespecIntent(2), { t: "respec", index: 2 });
});

test("host train respec and respec intents share one marks path", () => {
  const host = readFileSync(new URL("../../../../gameserver/src/expedition.ts", import.meta.url), "utf8");
  assert.match(host, /function commitMarksRespec/);
  assert.match(host, /if \(msg\.op === "respec"\) return commitMarksRespec/);
  assert.match(host, /case "respec": \{\s*return commitMarksRespec/);
  assert.match(host, /respecTraining\(/);
});

test("first respec stays free and later respecs cost five marks", () => {
  assert.equal(EXPEDITION_RESPEC_COST, 0);
  assert.equal(EXPEDITION_LATER_RESPEC_COST, 5);
});

test("Unlocks respec stays disabled when marks are short", () => {
  const unlocksUi = readFileSync(new URL("./Unlocks.tsx", import.meta.url), "utf8");
  assert.match(unlocksUi, /const marks = data\.marks \?\? 0/);
  assert.match(unlocksUi, /disabled=\{marks < respecCost\}/);
});

test("Training Reset reads journal marks and disables a later unaffordable respec", () => {
  const trainingUi = readFileSync(new URL("./Training.tsx", import.meta.url), "utf8");
  const expeditionUi = readFileSync(new URL("./Expedition.tsx", import.meta.url), "utf8");
  assert.match(expeditionUi, /<TrainingEditor[^>]*marks=\{data\.marks/);
  assert.match(trainingUi, /marks\?: number/);
  assert.match(trainingUi, /const marks = marksProp \?\? 0/);
  assert.match(trainingUi, /disabled=\{marks < cost\}/);
  assert.match(trainingUi, /onClick=\{commitReset\}/);
});

test("Training Reset shows cost and remaining marks", () => {
  const trainingUi = readFileSync(new URL("./Training.tsx", import.meta.url), "utf8");
  assert.match(trainingUi, /Reset is \{cost === 0 \? "free" : `\$\{cost\} marks`\}/);
  assert.match(trainingUi, /Remaining marks: \{marks\}/);
});

test("Apply training cannot respec when later marks are short", () => {
  const trainingUi = readFileSync(new URL("./Training.tsx", import.meta.url), "utf8");
  assert.match(trainingUi, /if \(marks < cost\) return;/);
  assert.match(trainingUi, /disabled=\{!journal\.dirty \|\| \(applyNeedsRespec && marks < cost\)\}/);
});
