// Run from apps/gameserver: node --import tsx --test test-moves.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EXPEDITION_BUILD_BUDGET,
  EXPEDITION_MOVE_COST_CAP,
  EXPEDITION_MOVE_SCHEMA,
  EXPEDITION_MOVE_TEMPLATE_IDS,
  EXPEDITION_PRICE_RULES,
  ExpeditionMoveSchemaError,
  GUARD_BRACE_TEMPLATE,
  PHYSICAL_SLAM_TEMPLATE,
  PRICE_GUARD_VALUE,
  PRICE_PULSE_CHANNEL,
  PRICE_STATUS_SWING,
  PRICE_STRIKE_VALUE,
  PULSE_BLAST_TEMPLATE,
  STATUS_DAZE_TEMPLATE,
  STATUS_MEND_TEMPLATE,
  STATUS_POISON_TEMPLATE,
  STATUS_SAP_TEMPLATE,
  STATUS_SEAL_TEMPLATE,
  encodeExpeditionMove,
  expeditionMoveDrawbackCoupon,
  parseExpeditionMove,
  parseExpeditionMoveJson,
  priceExpeditionBuild,
  priceExpeditionMove,
  serializeExpeditionMove,
  splitExpeditionMoveComponents,
  type ExpeditionMoveDraft,
} from "@wildloom/protocol";

const templates: ExpeditionMoveDraft[] = [
  PHYSICAL_SLAM_TEMPLATE,
  PULSE_BLAST_TEMPLATE,
  GUARD_BRACE_TEMPLATE,
  STATUS_POISON_TEMPLATE,
  STATUS_DAZE_TEMPLATE,
  STATUS_SAP_TEMPLATE,
  STATUS_SEAL_TEMPLATE,
  STATUS_MEND_TEMPLATE,
];

test("draft templates keep stable string IDs through JSON round-trip", () => {
  assert.deepEqual([...EXPEDITION_MOVE_TEMPLATE_IDS], [
    "expedition.physical.slam",
    "expedition.pulse.blast",
    "expedition.guard.brace",
    "expedition.status.poison",
    "expedition.status.daze",
    "expedition.status.sap",
    "expedition.status.seal",
    "expedition.status.mend",
  ]);
  for (const template of templates) {
    const json = serializeExpeditionMove(template);
    const parsed = parseExpeditionMoveJson(json);
    assert.equal(parsed.schema, EXPEDITION_MOVE_SCHEMA);
    assert.equal(parsed.move_id, template.move_id);
    assert.equal(parsed.template_id, template.template_id);
    assert.equal(parsed.frame_id, template.frame_id);
    assert.equal(parsed.kind, template.kind);
    assert.deepEqual(parsed, encodeExpeditionMove(template));
    assert.equal(serializeExpeditionMove(parsed), json);
  }
  assert.equal(PHYSICAL_SLAM_TEMPLATE.kind, "physical");
  assert.equal(PULSE_BLAST_TEMPLATE.kind, "pulse");
  assert.equal(GUARD_BRACE_TEMPLATE.kind, "guard");
  assert.equal(STATUS_POISON_TEMPLATE.kind, "status");
  assert.equal(STATUS_MEND_TEMPLATE.frame_id, "mend");
});

test("unknown fields are rejected at the move and modality objects", () => {
  const base = encodeExpeditionMove(PHYSICAL_SLAM_TEMPLATE);
  assert.throws(
    () => parseExpeditionMove({ ...base, cooldown_turns: 1 }),
    (err: unknown) =>
      err instanceof ExpeditionMoveSchemaError &&
      err.message === "unknown field move.cooldown_turns",
  );
  assert.throws(
    () => parseExpeditionMove({
      ...base,
      strike_modalities: { ...base.strike_modalities, crush: 0 },
    }),
    (err: unknown) =>
      err instanceof ExpeditionMoveSchemaError &&
      err.message === "unknown field move.strike_modalities.crush",
  );
  assert.throws(
    () => parseExpeditionMoveJson(JSON.stringify({ ...base, extra: true })),
    (err: unknown) =>
      err instanceof ExpeditionMoveSchemaError &&
      err.message === "unknown field move.extra",
  );
});

test("unsupported schema versions and unknown template IDs are rejected", () => {
  const base = encodeExpeditionMove(PULSE_BLAST_TEMPLATE);
  assert.throws(
    () => parseExpeditionMove({ ...base, schema: "expedition.move.v2" }),
    (err: unknown) =>
      err instanceof ExpeditionMoveSchemaError &&
      /unsupported schema/.test(err.message),
  );
  assert.throws(
    () => parseExpeditionMove({ ...base, template_id: "expedition.pulse.lance" }),
    (err: unknown) =>
      err instanceof ExpeditionMoveSchemaError &&
      /unknown template_id/.test(err.message),
  );
});

const draftFrom = (
  template: ExpeditionMoveDraft,
  move_id: string,
  patch: Partial<ExpeditionMoveDraft>,
): ExpeditionMoveDraft =>
  parseExpeditionMove({ ...encodeExpeditionMove(template), move_id, ...patch });

test("E10 prices the templates from live HP-swing units", () => {
  const slam = priceExpeditionMove(PHYSICAL_SLAM_TEMPLATE);
  const blast = priceExpeditionMove(PULSE_BLAST_TEMPLATE);
  const brace = priceExpeditionMove(GUARD_BRACE_TEMPLATE);
  const poison = priceExpeditionMove(STATUS_POISON_TEMPLATE);

  assert.equal(slam.rules, EXPEDITION_PRICE_RULES);
  assert.equal(slam.units.strike_value, PRICE_STRIKE_VALUE);
  assert.equal(slam.units.guard_value, PRICE_GUARD_VALUE);
  assert.equal(PRICE_STRIKE_VALUE, 26);
  assert.equal(PRICE_GUARD_VALUE, 38);

  const slamSwing = 0.9 * (PRICE_STRIKE_VALUE * 1 * 1 + 0.1 * 8);
  const blastSwing = 0.9 * (PRICE_STRIKE_VALUE * PRICE_PULSE_CHANNEL + 0.2 * 8);
  assert.equal(slam.expected_swing, Math.round(slamSwing * 100) / 100);
  assert.equal(blast.expected_swing, Math.round(blastSwing * 100) / 100);
  assert.equal(brace.expected_swing, PRICE_GUARD_VALUE);
  assert.equal(poison.expected_swing, Math.round(0.9 * PRICE_STATUS_SWING.poison * 100) / 100);

  for (const price of [slam, blast, brace, poison]) {
    assert.equal(price.convex_cost, 0);
    assert.equal(price.synergy_cost, 0);
    assert.equal(price.drawback_refund, 0);
    assert.ok(price.total > 0);
    assert.ok(price.total <= EXPEDITION_MOVE_COST_CAP);
  }

  const drafted = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.tuned", {
    base_power: 70,
    accuracy: 92,
    pierce: 0.25,
  });
  const draftedPrice = priceExpeditionMove(drafted);
  assert.ok(draftedPrice.expected_swing > slam.expected_swing);
  assert.ok(draftedPrice.convex_cost > 0);
  assert.ok(draftedPrice.synergy_cost > 0);
  assert.ok(draftedPrice.total > slam.total);
});

test("splitting a move into components cannot create free power or a net refund", () => {
  const drafted = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.split", {
    base_power: 80,
    accuracy: 95,
    pierce: 0.3,
  });
  const original = priceExpeditionMove(drafted);

  for (const parts of [2, 4]) {
    const components = splitExpeditionMoveComponents(drafted, parts);
    const prices = components.map((part) => priceExpeditionMove(part));
    const splitTotal = prices.reduce((sum, price) => sum + price.total, 0);
    const splitSwing = prices.reduce((sum, price) => sum + price.expected_swing, 0);

    assert.equal(components.length, parts);
    for (const price of prices) {
      assert.ok(price.expected_swing > 0);
      assert.ok(price.total > 0, "a powered component cannot be free");
    }
    assert.ok(splitTotal >= 0, "split cannot produce a net refund");
    assert.ok(
      splitTotal + 1e-9 >= original.total,
      "split components cannot cost less than the unsplit move",
    );
    assert.ok(Math.abs(splitSwing - original.expected_swing) < 0.05);
  }

  const bandHalves = splitExpeditionMoveComponents(PHYSICAL_SLAM_TEMPLATE, 2);
  const bandTotal = bandHalves.reduce((sum, part) => sum + priceExpeditionMove(part).total, 0);
  assert.ok(bandTotal + 1e-9 >= priceExpeditionMove(PHYSICAL_SLAM_TEMPLATE).total);

  const highPower = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.110", { base_power: 110 });
  const highHalves = splitExpeditionMoveComponents(highPower, 2);
  const highSplit = highHalves.reduce((sum, part) => sum + priceExpeditionMove(part).total, 0);
  assert.ok(highSplit + 1e-9 >= priceExpeditionMove(highPower).total);

  const weak = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.weak", { accuracy: 60 });
  const weakPrice = priceExpeditionMove(weak);
  const coupon = expeditionMoveDrawbackCoupon(weak);
  const couponPrice = priceExpeditionMove(coupon);
  assert.ok(weakPrice.drawback_refund > 0);
  assert.ok(weakPrice.drawback_refund <= 0.35 * (weakPrice.slot_cost + weakPrice.swing_cost + weakPrice.convex_cost + weakPrice.synergy_cost) + 1e-9);
  assert.ok(weakPrice.total > 0);
  assert.ok(couponPrice.total >= 0);
  assert.equal(couponPrice.expected_swing, 0);
  assert.ok(
    weakPrice.total + couponPrice.total + 1e-9 >= weakPrice.total,
    "a drawback coupon cannot mint a net refund",
  );

  const powerOnly = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.power", { base_power: 80 });
  const accOnly = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.acc", { accuracy: 100 });
  const both = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.slam.both", {
    base_power: 80,
    accuracy: 100,
  });
  const combined = priceExpeditionMove(both).total;
  const independent =
    priceExpeditionMove(powerOnly).total
    + priceExpeditionMove(accOnly).total
    - priceExpeditionMove(PHYSICAL_SLAM_TEMPLATE).total;
  assert.ok(combined + 1e-9 >= independent, "synergy is a penalty, not a discount");
});

test("legal starter build of the three templates stays inside the budget", () => {
  const legal = priceExpeditionBuild([
    PHYSICAL_SLAM_TEMPLATE,
    PULSE_BLAST_TEMPLATE,
    GUARD_BRACE_TEMPLATE,
  ]);
  assert.equal(legal.legal, true);
  assert.equal(legal.reason, null);
  assert.equal(legal.budget, EXPEDITION_BUILD_BUDGET);
  assert.ok(legal.total > 0);
  assert.ok(legal.total <= EXPEDITION_BUILD_BUDGET);
  assert.deepEqual(
    legal.moves.map((price) => price.move_id),
    [
      "expedition.physical.slam",
      "expedition.pulse.blast",
      "expedition.guard.brace",
    ],
  );
});

test("extreme drafted slam is rejected by the per-move cost cap", () => {
  const extreme = draftFrom(PHYSICAL_SLAM_TEMPLATE, "draft.extreme.slam", {
    base_power: 160,
    accuracy: 100,
    pierce: 0.95,
  });
  const rejected = priceExpeditionBuild([extreme]);
  assert.equal(rejected.legal, false);
  assert.ok(rejected.moves[0]!.total > EXPEDITION_MOVE_COST_CAP);
  assert.match(rejected.reason ?? "", /exceeds cap/);
});
