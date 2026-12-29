// D08 — evidence ledger lint. Live combat stays unchanged.
// Run from apps/gameserver: node --import tsx --test test-evidence.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  EVIDENCE_DOC, EVIDENCE_FIELD_LABELS, EVIDENCE_FIELDS, LIVE_EVIDENCE_IDS,
  PROTOTYPE_EVIDENCE_IDS, REQUIRED_EVIDENCE_IDS, lintEvidenceEntries,
  lintEvidenceFile, lintEvidenceMarkdown, parseEvidenceLedger, readUtf8,
  type EvidenceEntry, type EvidenceField,
} from "./src/evidence.js";

const MISSING: Record<EvidenceField, string> = {
  source: "a source",
  prediction: "an observable prediction",
  scaling: "dimensionless scaling",
  counterexample: "a counterexample",
  cost: "a gameplay cost",
  tests: "tests",
  playerSentence: "a player-facing sentence",
};
import { TRAITS } from "./src/traits.js";

const complete = (id: string, over: Partial<EvidenceEntry> = {}): EvidenceEntry => ({
  id,
  source: "apps/gameserver/src/arcadeBattle.ts",
  prediction: "A connecting Strike can apply this effect on a later active turn.",
  scaling: "Tick size is a 0.03 fraction of max HP, a dimensionless ratio.",
  counterexample: "A Guard that reduces the hit to zero prevents the status from landing.",
  cost: "The effect spends later active turns and can be paused by Switch.",
  tests: "apps/gameserver/test-battle.mts",
  playerSentence: "This effect changes later turns and has a reachable answer.",
  ...over,
});

test("live ledger covers current effects and isolated prototypes", () => {
  const entries = lintEvidenceFile();
  const ids = new Set(entries.map((entry) => entry.id));
  for (const id of REQUIRED_EVIDENCE_IDS) assert.equal(ids.has(id), true, id);
  for (const id of LIVE_EVIDENCE_IDS) assert.equal(ids.has(id), true, id);
  assert.equal(ids.has("wetness"), true);
  assert.equal(ids.has("wetness.lab"), true);
  assert.equal(ids.has("heat"), true);
  for (const trait of TRAITS) assert.equal(ids.has(trait.id), true, trait.id);
  assert.equal(PROTOTYPE_EVIDENCE_IDS.length, 3 + TRAITS.length);
  const markdown = readUtf8(EVIDENCE_DOC);
  for (const field of EVIDENCE_FIELDS) {
    assert.match(markdown, new RegExp(EVIDENCE_FIELD_LABELS[field]));
  }
});

test("lint fails incomplete entries and missing coverage", () => {
  const full = REQUIRED_EVIDENCE_IDS.map((id) => complete(id));
  lintEvidenceEntries(full);

  for (const field of EVIDENCE_FIELDS) {
    const broken = full.map((entry, i) => i === 0 ? { ...entry, [field]: "" } : entry);
    assert.throws(
      () => lintEvidenceEntries(broken),
      new RegExp(`effect ${full[0]!.id} lacks ${MISSING[field]}`),
    );
  }

  assert.throws(
    () => lintEvidenceEntries(full.filter((entry) => entry.id !== "poison")),
    /effect poison lacks an evidence entry/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.filter((entry) => entry.id !== "wetness")),
    /effect wetness lacks an evidence entry/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.filter((entry) => entry.id !== "wetness.lab")),
    /effect wetness.lab lacks an evidence entry/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.filter((entry) => entry.id !== "heat")),
    /effect heat lacks an evidence entry/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.filter((entry) => entry.id !== "ember.kindling")),
    /effect ember.kindling lacks an evidence entry/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.map((entry, i) => i === 0
      ? { ...entry, scaling: "Damage equals 12 joules of deposited energy." }
      : entry)),
    /dimensionless scaling cites an SI unit/,
  );
  assert.throws(
    () => lintEvidenceEntries(full.map((entry, i) => i === 0
      ? { ...entry, tests: "apps/gameserver/missing-evidence-test.mts" }
      : entry)),
    /cites missing path/,
  );
  assert.throws(
    () => lintEvidenceEntries([...full, complete("poison")]),
    /duplicate evidence entry poison/,
  );
});

test("markdown parser treats a missing field as incomplete", () => {
  const markdown = [
    "### poison",
    "- Source: apps/gameserver/src/arcadeBattle.ts",
    "- Observable prediction: Poison ticks on later active turns.",
    "- Dimensionless scaling: 0.03 fraction of max HP.",
    "- Counterexample: Stone resists poison.",
    "- Gameplay cost: Three active turns of HP loss.",
    "- Tests: apps/gameserver/test-battle.mts",
    "",
    "### wetness",
    "- Source: packages/combat/src/wetness.ts",
    "- Observable prediction: Excess halves after tau ln 2.",
    "- Dimensionless scaling: time enters as t/tau.",
    "- Counterexample: Equal wetness and humidity stay put.",
    "- Gameplay cost: Isolated prototype with no live combat cost.",
    "- Tests: packages/combat/test/wetness.test.ts",
    "- Player-facing sentence: Wetness drifts toward local humidity over several turns.",
  ].join("\n");

  const parsed = parseEvidenceLedger(markdown);
  assert.equal(parsed[0]?.playerSentence, "");
  assert.throws(
    () => lintEvidenceMarkdown(markdown, { requiredIds: ["poison", "wetness"] }),
    /effect poison lacks a player-facing sentence/,
  );
});

test("live combat sources stay free of wetness and trait imports", () => {
  const battle = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  const physics = readFileSync(new URL("./src/arcadePhysics.ts", import.meta.url), "utf8");
  for (const source of [battle, expedition, physics]) {
    assert.equal(/wetness/.test(source), false);
  }
  for (const source of [battle, physics]) {
    assert.equal(/traits:\s*true/.test(source), false);
    assert.equal(/from "\.\/traits/.test(source), false);
  }
  assert.equal(/resolveTraitTurn/.test(expedition), false);
  assert.match(expedition, /resolveAssignedTurn/);
  assert.match(expedition, /resolveV2Turn\(state, a, b/);
});

test("live combat and the wetness lab stay free of the heat lab", () => {
  const battle = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  const physics = readFileSync(new URL("./src/arcadePhysics.ts", import.meta.url), "utf8");
  const wetnessLab = readFileSync(new URL("./src/wetnessLab.ts", import.meta.url), "utf8");
  for (const source of [battle, expedition, physics, wetnessLab]) {
    assert.equal(/compareEqualEnergy|depositHeat|HEAT_LAB_UNITS|statedEqualEnergyExample/.test(source), false);
    assert.equal(/from ["']@wildloom\/combat["']/.test(source) && /heatCapacity/.test(source), false);
    assert.equal(source.includes("heat.ts"), false);
  }
});
