// C09 habitat audit. From apps/gameserver: node --import tsx --test test-survey.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import { habitats, WATER } from "@wildloom/protocol";
import { CAMP_BANDS, createWorld, findCampTile, tileAt, worldBiomeAt } from "@wildloom/worldgen";
import {
  DEFAULT_SEED,
  LOCAL_RADIUS,
  RARE_BIOME_FIXTURES,
  RARE_BIOMES,
  checkRareFixtures,
  stepsToFirstWater,
  surveyWorld,
} from "./survey.mts";

test("willow-reach survey walks every cohort camp and finds water nearby", () => {
  const audit = surveyWorld(DEFAULT_SEED);
  assert.equal(audit.camps.length, CAMP_BANDS);
  assert.equal(audit.seed, DEFAULT_SEED);
  const world = createWorld(DEFAULT_SEED);
  const biomeAt = worldBiomeAt(world);
  for (const camp of audit.camps) {
    const tile = findCampTile(camp.band, biomeAt);
    assert.deepEqual(camp.camp, tile);
    assert.notEqual(camp.campBiome, WATER);
    assert.equal(biomeAt(camp.camp.x, camp.camp.y), camp.campBiome);
    assert.ok(camp.waterSteps !== null && camp.waterSteps >= 1, `band ${camp.band} water`);
    assert.ok(camp.waterSteps! <= 8, `band ${camp.band} water ${camp.waterSteps} too far`);
    assert.ok(camp.waterTile);
    assert.equal(biomeAt(camp.waterTile!.x, camp.waterTile!.y), WATER);
    assert.ok(camp.habitats.includes("neutral_arena"));
    assert.ok(camp.families.includes("Bloom"));
    assert.ok(camp.residentFamilies.includes("Tide"));
    assert.ok(camp.families.includes("Tide"));
  }
  assert.equal(audit.camps[0]!.camp.x, -3);
  assert.equal(audit.camps[0]!.camp.y, 3);
  assert.equal(audit.camps[0]!.waterSteps, 4);
  assert.ok(audit.families.includes("Bloom"));
  assert.ok(audit.families.includes("Tide"));
  assert.ok(audit.residentFamilies.length >= 6);
});

test("survey is deterministic and a second seed can differ", () => {
  const a = surveyWorld(DEFAULT_SEED);
  const b = surveyWorld(DEFAULT_SEED);
  assert.deepEqual(a, b);
  const jade = surveyWorld("jade");
  assert.equal(jade.camps.length, CAMP_BANDS);
  const sameCamps = a.camps.every((camp, i) =>
    camp.camp.x === jade.camps[i]!.camp.x && camp.camp.y === jade.camps[i]!.camp.y);
  assert.equal(sameCamps, false);
});

test("steps to first water match a dry-land walk from camp", () => {
  const world = createWorld(DEFAULT_SEED);
  const biomeAt = worldBiomeAt(world);
  const camp = findCampTile(0, biomeAt);
  const water = stepsToFirstWater(camp, biomeAt);
  assert.ok(water);
  assert.equal(water!.steps, 4);
  assert.equal(biomeAt(water!.tile.x, water!.tile.y), WATER);
  assert.notEqual(biomeAt(camp.x, camp.y), WATER);
});

test("rare biome fixtures cover every rare habitat on willow-reach", () => {
  const check = checkRareFixtures(DEFAULT_SEED);
  assert.deepEqual(check.failures, []);
  assert.equal(check.ok, true);
  const covered = new Set(RARE_BIOME_FIXTURES.map(fixture => fixture.biome));
  for (const biome of RARE_BIOMES) {
    assert.ok(covered.has(biome), biome);
    assert.ok(habitats[biome], biome);
  }
  const world = createWorld(DEFAULT_SEED);
  for (const fixture of RARE_BIOME_FIXTURES) {
    assert.equal(tileAt(world, fixture.tile.x, fixture.tile.y).primary, fixture.biome);
  }
});

test("inaccessible habitats are generated biomes that sampled routes missed", () => {
  const audit = surveyWorld(DEFAULT_SEED);
  for (const id of audit.inaccessible) {
    assert.ok(audit.generated.includes(id), id);
    assert.equal(audit.reached.includes(id), false, id);
  }
  for (const id of audit.reached) {
    assert.ok(audit.generated.includes(id) || audit.camps.some(camp => camp.habitats.includes(id)));
  }
  assert.ok(audit.reached.includes("deep_ocean_trench"));
  assert.ok(LOCAL_RADIUS >= 42);
});

test("negative camp coordinates still report water and families", () => {
  const audit = surveyWorld(DEFAULT_SEED);
  const starter = audit.camps[0]!;
  assert.ok(starter.camp.x < 0);
  assert.ok(starter.waterSteps !== null);
  const high = audit.camps[8]!;
  assert.ok(audit.camps.some(camp => camp.camp.x < 0 && camp.camp.y < 0));
  assert.ok(high.families.length > 0);
});
