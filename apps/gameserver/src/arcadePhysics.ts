import { composites, psiConcussive, pulseArea } from "@wildloom/combat";
import type { MaterialProfile } from "@wildloom/types";
import type { Element } from "./arcadeBattle.js";

// Only winning directions are authored. The same mechanism explains the
// reverse resistance; other pairs (including self) have no type multiplier.
const edges: Record<Element, Partial<Record<Element, string>>> = {
  Ember: { Bloom: "dry leaves ignite", Frost: "heat melts ice", Ferro: "heat softens metal" },
  Tide: { Ember: "water carries heat away", Stone: "waves erode rock", Ferro: "salt water speeds rust" },
  Bloom: { Tide: "roots take up water", Stone: "roots widen cracks", Lux: "leaf pigments absorb light" },
  Volt: { Tide: "ions in water carry current", Ferro: "metal conducts current", Zephyr: "sparks ionize air" },
  Frost: { Tide: "freezing stops flow", Bloom: "ice damages cells", Stone: "freezing water expands in cracks" },
  Stone: { Volt: "dry quartz insulates", Ember: "rock starves a flame of air", Zephyr: "rock walls shelter from wind" },
  Zephyr: { Ember: "a gust snuffs a flame", Lux: "windblown dust scatters light", Umbra: "wind disperses smoke" },
  Umbra: { Bloom: "shade slows photosynthesis", Frost: "soot on ice traps sunlight", Volt: "shade cuts solar power" },
  Lux: { Frost: "sunlight melts ice", Volt: "glare saturates light sensors", Umbra: "a second lamp fills shadows" },
  Ferro: { Lux: "polished metal reflects light", Umbra: "mesh filters soot", Zephyr: "turbine blades extract wind energy" },
};

export function matchup(attacker: Element, defender: Element) {
  const win = edges[attacker][defender];
  const loss = edges[defender][attacker];
  return { multiplier: win ? 1.25 : loss ? 1 / 1.25 : 1, reason: win ?? loss ?? "neutral" };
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
  Ember: material(0.4, 0.6, 0.3), Tide: material(0.2, 0.3, 0.9),
  Bloom: material(0.4, 0.7, 0.5), Volt: material(0.5, 0.5, 0.3),
  Frost: material(0.7, 0.4, 0.7), Stone: material(0.9, 0.3, 0.8),
  Zephyr: material(0.1, 0.9, 0.1), Umbra: material(0.3, 0.7, 0.2),
  Lux: material(0.5, 0.5, 0.2), Ferro: material(0.9, 0.1, 0.6),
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
