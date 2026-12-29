// D05 journal math. Live hunts stay on resolveTurn.
// Run from apps/web: node --import tsx --test src/game/expedition/wetnessJournal.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { boundWetness, relaxWetness } from "@wildloom/combat";
import {
  JOURNAL_DRY_TARGET, JOURNAL_ELECTRICAL_ELEMENT, JOURNAL_ION_TRANSFER,
  journalDryThenRelax, journalElectricalTransfer,
} from "./useWetnessJournal.ts";

test("journal transfer matches the D05 lab constants and exceptions", () => {
  assert.equal(JOURNAL_ION_TRANSFER, 0.20);
  assert.equal(JOURNAL_DRY_TARGET, 0);
  assert.equal(JOURNAL_ELECTRICAL_ELEMENT, "GA");
  assert.equal(journalElectricalTransfer("GA", 0, true), 1);
  assert.equal(journalElectricalTransfer("GA", 1, true), 1.20);
  assert.equal(journalElectricalTransfer("GA", 0.5, true), 1.10);
  assert.equal(journalElectricalTransfer("GA", 1, false), 1);
  assert.equal(journalElectricalTransfer("AQ", 1, true), 1);
  assert.equal(journalElectricalTransfer("GA", 2, true), 1.20);
  assert.equal(boundWetness(2), 1);
});

test("Dry clears wetness, then humidity can rewet", () => {
  assert.equal(journalDryThenRelax(0), 0);
  const rewet = journalDryThenRelax(1);
  assert.equal(rewet, relaxWetness(0, 1, 1));
  assert.ok(rewet > 0);
  assert.ok(journalElectricalTransfer("GA", rewet, true) > 1);
  assert.equal(journalElectricalTransfer("GA", rewet, false), 1);
});

test("journal panel states prediction, mechanism, exception and counter", () => {
  const panel = readFileSync(new URL("./WetnessLab.tsx", import.meta.url), "utf8");
  for (const label of ["Prediction.", "Mechanism.", "Exception.", "Counter."]) {
    assert.equal(panel.includes(label), true, label);
  }
  assert.match(panel, /resolveTurn/);
  assert.equal(panel.includes("wetnessLab: true"), false);
});

test("Expedition journal mounts WetnessLab and live hunts stay unwired", () => {
  const expeditionUi = readFileSync(new URL("./Expedition.tsx", import.meta.url), "utf8");
  assert.match(expeditionUi, /import \{ WetnessLab \} from "\.\/WetnessLab"/);
  assert.match(expeditionUi, /<WetnessLab\/>/);
  const host = readFileSync(new URL("../../../../gameserver/src/expedition.ts", import.meta.url), "utf8");
  const arcade = readFileSync(new URL("../../../../gameserver/src/arcadeBattle.ts", import.meta.url), "utf8");
  for (const source of [host, arcade]) {
    assert.equal(source.includes("wetnessLab"), false);
    assert.equal(source.includes("resolveWetnessLabTurn"), false);
  }
  assert.match(host, /resolveV2Turn\(state, a, b/);
});
