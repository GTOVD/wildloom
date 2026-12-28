// D04 — independent checks of the isolated wetness relaxation prototype.
// Half-life and range are computed here from first principles, not by
// importing a half-life helper from the module under test.

import { describe, expect, it } from "vitest";

import {
  WETNESS_MAX,
  WETNESS_MIN,
  WETNESS_TAU,
  ambientWetness,
  boundWetness,
  relaxWetness,
} from "../src/wetness";

/** Stated τ duplicated so the half-life check does not trust a derived export. */
const TAU = 8;
const LN2 = Math.log(2);
const HALF_LIFE = TAU * LN2;

describe("D04 wetness prototype — stated constants", () => {
  it("states τ = 8 turns and the registry range [0, 1]", () => {
    expect(WETNESS_TAU).toBe(TAU);
    expect(WETNESS_MIN).toBe(0);
    expect(WETNESS_MAX).toBe(1);
  });
});

describe("D04 wetness prototype — half-life", () => {
  it("halves the excess over ambient after τ ln(2)", () => {
    const w0 = 1;
    const humidity = 0;
    const ambient = 0;
    const after = relaxWetness(w0, humidity, HALF_LIFE, TAU);
    const excess0 = w0 - ambient;
    const excess = after - ambient;

    expect(after).toBeGreaterThanOrEqual(0);
    expect(excess / excess0).toBeCloseTo(0.5, 12);
    expect(after).toBeCloseTo(0.5, 12);
  });

  it("halves excess when relaxing toward a nonzero humidity", () => {
    const w0 = 0.2;
    const humidity = 0.8;
    const after = relaxWetness(w0, humidity, HALF_LIFE, TAU);
    const excess0 = w0 - humidity;
    const excess = after - humidity;

    expect(excess / excess0).toBeCloseTo(0.5, 12);
    expect(after).toBeCloseTo(humidity + 0.5 * excess0, 12);
  });

  it("leaves one-quarter excess after two independent half-lives", () => {
    const once = relaxWetness(1, 0, HALF_LIFE, TAU);
    const twice = relaxWetness(once, 0, HALF_LIFE, TAU);
    expect(twice).toBeCloseTo(0.25, 12);
  });

  it("measures half-life by scanning dt against τ ln(2)", () => {
    const w0 = 1;
    const ambient = 0;
    let lo = 0;
    let hi = TAU * 4;
    for (let i = 0; i < 60; i++) {
      const mid = 0.5 * (lo + hi);
      const w = relaxWetness(w0, ambient, mid, TAU);
      if (w - ambient > 0.5 * (w0 - ambient)) lo = mid;
      else hi = mid;
    }
    const measured = 0.5 * (lo + hi);
    expect(measured).toBeCloseTo(HALF_LIFE, 8);
  });
});

describe("D04 wetness prototype — nonnegative bounded range", () => {
  const samples: Array<[number, number, number]> = [
    [0, 0, 1],
    [1, 1, 1],
    [0, 1, 0.5],
    [1, 0, 0.5],
    [0.3, 0.7, 3],
    [-4, 0.5, 2],
    [4, 0.5, 2],
    [0.5, -2, 2],
    [0.5, 3, 2],
    [Number.NaN, 0.4, 1],
    [0.4, Number.NaN, 1],
    [0.4, 0.6, -5],
    [0.4, 0.6, Number.POSITIVE_INFINITY],
  ];

  it("keeps every sample inside [0, 1]", () => {
    for (const [w, h, dt] of samples) {
      const next = relaxWetness(w, h, dt, TAU);
      expect(Number.isFinite(next)).toBe(true);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThanOrEqual(1);
    }
  });

  it("never returns a negative wetness, including from negative inputs", () => {
    expect(boundWetness(-0.01)).toBe(0);
    expect(boundWetness(-100)).toBe(0);
    expect(ambientWetness(-1)).toBe(0);
    expect(relaxWetness(-1, -1, 10, TAU)).toBeGreaterThanOrEqual(0);
    expect(relaxWetness(0, 0, 100, TAU)).toBe(0);
  });

  it("stays at ambient once already equilibrated", () => {
    expect(relaxWetness(0.5, 0.5, 12, TAU)).toBeCloseTo(0.5, 12);
  });

  it("approaches ambient after many e-folding times without leaving [0, 1]", () => {
    const wet = relaxWetness(1, 0.25, TAU * 20, TAU);
    const dry = relaxWetness(0, 0.75, TAU * 20, TAU);
    expect(wet).toBeGreaterThanOrEqual(0);
    expect(wet).toBeLessThanOrEqual(1);
    expect(wet).toBeCloseTo(0.25, 6);
    expect(dry).toBeGreaterThanOrEqual(0);
    expect(dry).toBeLessThanOrEqual(1);
    expect(dry).toBeCloseTo(0.75, 6);
  });
});
