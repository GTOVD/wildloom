// WP0-E — smoke test for the balance registry (packages/data/json/
// balance_values.json). Guards against drift: after `balance:derive` runs,
// every catalog passive must carry a derived magnitude and every status a
// derived base. Lives in the combat suite (vitest is wired there) but exercises
// the @wildloom/data registry accessors.
import { describe, expect, it } from "vitest";

import {
  getBalanceReference,
  getPassiveMagnitude,
  getStatusBase,
  listCatalogPassives,
  listPassiveMagnitudes,
  listStatusBases,
} from "@wildloom/data";

describe("WP0-E balance registry", () => {
  it("derives a magnitude for every catalog passive", () => {
    const catalog = listCatalogPassives();
    const mags = listPassiveMagnitudes();
    expect(mags.length).toBe(catalog.length);
    for (const p of catalog) {
      const m = getPassiveMagnitude(p.id);
      expect(m, `${p.id} missing a derived magnitude`).toBeDefined();
      expect(Number.isFinite(m!.magnitude), `${p.id} magnitude not finite`).toBe(true);
    }
  });

  it("prices all 12 statuses at a non-negative base", () => {
    const bases = listStatusBases();
    expect(Object.keys(bases).length).toBe(12);
    for (const [id, base] of Object.entries(bases)) {
      expect(base, `${id} status base`).toBeGreaterThanOrEqual(0);
      expect(getStatusBase(id)).toBe(base);
    }
  });

  it("keeps reference anchors positive", () => {
    const r = getBalanceReference();
    expect(r.battle_turns).toBeGreaterThan(0);
    expect(r.incoming_stress_per_turn).toBeGreaterThan(0);
    expect(r.hit_share).toBeGreaterThan(0);
    expect(r.hit_share).toBeLessThanOrEqual(1);
  });

  it("prices world perks at zero (non-combat)", () => {
    const world = listCatalogPassives().filter((p) => p.family === "world");
    expect(world.length).toBeGreaterThan(0);
    for (const p of world) {
      expect(getPassiveMagnitude(p.id)!.magnitude, `${p.id} world perk`).toBe(0);
    }
  });
});