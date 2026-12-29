// E05 journal inspect. Live hunts stay on the primary chart.
// Run from apps/web: node --import tsx --test src/game/expedition/dualJournal.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { typeMultiplier, type Element } from "../../../../gameserver/src/arcadeBattle.ts";
import { DUAL_ELEMENTS_LIVE } from "../../../../gameserver/src/dualElements.ts";
import { dualLabJournalInspect, dualLabLookup } from "../../../../gameserver/src/dualLab.ts";
import {
  JOURNAL_DOCUMENTED_EXCEPTION, JOURNAL_DUAL_ELEMENTS, JOURNAL_SINGLE_RESIST,
  JOURNAL_UNRESTRICTED_DOUBLE_RESIST, journalAffinitySet, journalDualInspect,
  journalTypeMultiplier,
} from "./useDualJournal.ts";

const EPS = 1e-12;
const dual = (primary: Element, secondary: Element) => ({ primary, secondary });
const single = (primary: Element) => ({ primary });

test("journal primary chart matches the live host chart", () => {
  assert.equal(DUAL_ELEMENTS_LIVE, false);
  for (const attacker of JOURNAL_DUAL_ELEMENTS) {
    for (const defender of JOURNAL_DUAL_ELEMENTS) {
      assert.equal(journalTypeMultiplier(attacker, defender), typeMultiplier(attacker, defender));
    }
  }
});

test("journal inspect matches dualLabLookup primary vs dual multipliers", () => {
  const pairs = [
    [journalAffinitySet("AQ", ""), journalAffinitySet("FL", "CY")],
    [journalAffinitySet("AQ", ""), journalAffinitySet("TH", "FL")],
    [journalAffinitySet("AQ", "GA"), journalAffinitySet("TH", "MI")],
    [journalAffinitySet("TH", ""), journalAffinitySet("FL", "")],
  ] as const;

  for (const [attacker, defender] of pairs) {
    const journal = journalDualInspect(attacker, defender);
    const host = dualLabJournalInspect(attacker, defender);
    const lookup = dualLabLookup(attacker, defender, { dual: true });
    const live = dualLabLookup(attacker, defender);
    assert.equal(host.liveSwitch, false);
    assert.equal(live.enabled, false);
    assert.equal(live.multiplier, live.livePrimary);
    assert.equal(journal.livePrimary, host.livePrimary);
    assert.equal(journal.livePrimary, lookup.livePrimary);
    assert.ok(Math.abs(journal.dualMultiplier - host.dualMultiplier) < EPS);
    assert.ok(Math.abs(journal.dualMultiplier - lookup.multiplier) < EPS);
    assert.ok(Math.abs(journal.unrestrictedProduct - host.unrestrictedProduct) < EPS);
    assert.equal(journal.reason, host.reason);
    assert.equal(journal.doubleResistance, host.doubleResistance);
  }
});

test("documented Aqueous vs Flora/Cryo exception keeps 0.8 and rejects 0.64", () => {
  const inspect = journalDualInspect(
    journalAffinitySet(JOURNAL_DOCUMENTED_EXCEPTION.attacker, JOURNAL_DOCUMENTED_EXCEPTION.attackerSecondary),
    journalAffinitySet(JOURNAL_DOCUMENTED_EXCEPTION.defender, JOURNAL_DOCUMENTED_EXCEPTION.defenderSecondary),
  );
  const host = dualLabJournalInspect(single("AQ"), dual("FL", "CY"));
  assert.equal(inspect.livePrimary, JOURNAL_SINGLE_RESIST);
  assert.ok(Math.abs(inspect.dualMultiplier - JOURNAL_SINGLE_RESIST) < EPS);
  assert.ok(Math.abs(inspect.unrestrictedProduct - JOURNAL_UNRESTRICTED_DOUBLE_RESIST) < EPS);
  assert.equal(inspect.doubleResistance, true);
  assert.notEqual(inspect.dualMultiplier, inspect.unrestrictedProduct);
  assert.equal(host.livePrimary, inspect.livePrimary);
  assert.ok(Math.abs(host.dualMultiplier - inspect.dualMultiplier) < EPS);
});

test("journal panel states prediction, mechanism, exception and counter", () => {
  const panel = readFileSync(new URL("./DualLab.tsx", import.meta.url), "utf8");
  for (const label of ["Prediction.", "Mechanism.", "Exception.", "Counter."]) {
    assert.equal(panel.includes(label), true, label);
  }
  assert.match(panel, /resolveTurn/);
  assert.match(panel, /Aqueous vs Flora\/Cryo/);
  assert.equal(panel.includes("DUAL_ELEMENTS_LIVE = true"), false);
});

test("Expedition journal mounts DualLab and live hunts stay unwired", () => {
  const expeditionUi = readFileSync(new URL("./Expedition.tsx", import.meta.url), "utf8");
  assert.match(expeditionUi, /import \{ DualLab \} from "\.\/DualLab"/);
  assert.match(expeditionUi, /<DualLab\/>/);
  const host = readFileSync(new URL("../../../../gameserver/src/expedition.ts", import.meta.url), "utf8");
  const arcade = readFileSync(new URL("../../../../gameserver/src/arcadeBattle.ts", import.meta.url), "utf8");
  const physics = readFileSync(new URL("../../../../gameserver/src/arcadePhysics.ts", import.meta.url), "utf8");
  const arenaUi = readFileSync(new URL("./Arena.tsx", import.meta.url), "utf8");
  const fieldLab = readFileSync(new URL("./FieldLab.tsx", import.meta.url), "utf8");
  for (const source of [host, arcade, physics, arenaUi, fieldLab]) {
    assert.equal(source.includes("dualLab"), false);
    assert.equal(source.includes("dualLabJournalInspect"), false);
    assert.equal(source.includes("DualLab"), false);
  }
  assert.match(host, /resolveV2Turn\(state, a, b/);
  assert.match(arcade, /matchup\(c\.element, d\.element\)/);
  assert.match(fieldLab, /study/);
});
