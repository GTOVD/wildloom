// F09 simulations: sparse queues, calibration bots, placer isolation, helper opt-out.

import { describe, expect, it } from "vitest";

import {
  runHelperOptOutSim,
  runPlacerIsolationSim,
  runCalibrationBotSim,
  runSparseQueueSim,
  runAllSimulations,
} from "../src/index";

describe("F09 sparse queue simulation", () => {
  it("matches a close pair immediately and a distant pair only after widening", () => {
    const result = runSparseQueueSim();
    expect(result.closePair.matched).toBe(true);
    expect(result.closePair.waitMs).toBe(0);
    expect(result.closePair.ratingGap).toBeLessThanOrEqual(50);

    expect(result.distantPair.matched).toBe(true);
    expect(result.distantPair.waitMs).toBeGreaterThan(0);
    expect(result.distantPair.ratingGap).toBeGreaterThan(50);
    expect(result.distantPair.windowAtMatch).toBeGreaterThanOrEqual(
      result.distantPair.ratingGap,
    );

    expect(result.extremePair.matched).toBe(false);
    expect(result.extremePair.remaining).toBe(2);
  });
});

describe("F09 calibration bot simulation", () => {
  it("gives a lonely placer a bot after the calibration wait, with stakes preview", () => {
    const result = runCalibrationBotSim();
    expect(result.matched).toBe(true);
    expect(result.opponentKind).toBe("calibration-bot");
    expect(result.waitMs).toBeGreaterThanOrEqual(result.botAfterMs);
    expect(result.preview.stakes.placementGame).toBe(1);
    expect(result.preview.waitMs).toBe(result.waitMs);
    expect(result.humanPreferredOverBot).toBe(true);
  });
});

describe("F09 placer isolation simulation", () => {
  it("keeps a placer off the established ladder and still finds a bot", () => {
    const result = runPlacerIsolationSim();
    expect(result.matchedEstablished).toBe(false);
    expect(result.matchedPlacerPeer).toBe(true);
    expect(result.lonelyPlacerGotBot).toBe(true);
  });
});

describe("F09 helper opt-out simulation", () => {
  it("matches an opted-in helper only with isolation off, and never an opted-out helper", () => {
    const result = runHelperOptOutSim();
    expect(result.isolationBlocksHelper).toBe(true);
    expect(result.optedInHelperMatched).toBe(true);
    expect(result.optedOutHelperMatched).toBe(false);
    expect(result.optedInHelperWinStake).toBe(0);
  });
});

describe("F09 combined simulation report", () => {
  it("returns all four scenarios", () => {
    const report = runAllSimulations();
    expect(report.sparse.closePair.matched).toBe(true);
    expect(report.bots.matched).toBe(true);
    expect(report.isolation.matchedEstablished).toBe(false);
    expect(report.helpers.optedOutHelperMatched).toBe(false);
  });
});
