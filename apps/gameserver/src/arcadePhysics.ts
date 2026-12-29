import { composites, psiConcussive, pulseArea } from "@wildloom/combat";
import type { MaterialProfile } from "@wildloom/types";
import { affinityChart } from "@wildloom/data";
import type { Element } from "./arcadeBattle.js";

const chart = affinityChart.matrix as Record<Element, Record<Element, number>>;

export function matchup(attacker: Element, defender: Element) {
  if (attacker === defender) return { multiplier: 1, reason: "same affinity" };
  const forward = chart[attacker]?.[defender] ?? 1;
  const reverse = chart[defender]?.[attacker] ?? 1;
  const multiplier = forward > reverse ? 1.25 : forward < reverse ? 0.8 : 1;
  const reason = forward > reverse
    ? `${attacker} has a physical advantage over ${defender}`
    : forward < reverse
      ? `${defender} resists ${attacker}`
      : "neutral";
  return { multiplier, reason };
}

// Arcade material proxies, not measured properties. Neutral unused axes keep
// the full combat package's MaterialProfile contract intact.
function material(rigidity: number, porosity: number, thermal_mass: number): MaterialProfile {
  return {
    rigidity, porosity, thermal_mass, conductivity: 0.5, polarity: 0.5, density: 0.5,
    elasticity: 0.5, reflectivity: 0.5, acoustic_impedance: 0.5, chemical_reactivity: 0.5,
    magnetization: 0.5, permeability: 0.5,
  };
}

const materials: Record<Element, MaterialProfile> = {
  TH: material(0.4, 0.6, 0.3), AQ: material(0.2, 0.3, 0.9),
  FL: material(0.4, 0.7, 0.5), GA: material(0.5, 0.5, 0.3),
  CY: material(0.7, 0.4, 0.7), MI: material(0.9, 0.3, 0.8),
  AE: material(0.1, 0.9, 0.1), VO: material(0.3, 0.7, 0.2),
  LU: material(0.5, 0.5, 0.2), SO: material(0.4, 0.5, 0.4),
  CR: material(0.3, 0.8, 0.4), PL: material(0.2, 0.4, 0.2),
};

export { pulseArea };

export function pulseResponse(element: Element, physical: boolean, defenseRatio: number) {
  const m = materials[element];
  const damping = physical
    ? 0.5 + 0.5 * psiConcussive(m)
    : 0.75 + 0.5 * composites(m).cohesion_no_fracture;
  const area = pulseArea(defenseRatio * damping);
  return { area, relative: area / pulseArea(1), damping };
}
