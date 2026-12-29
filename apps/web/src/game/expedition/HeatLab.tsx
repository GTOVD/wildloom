import { useMemo, useState } from "react";
import {
  FANTASY_HP_IS_NOT_JOULES,
  IRON_SPECIFIC_HEAT,
  LAB_ENERGY_J,
  LAB_MASS_KG,
  LAB_TEMP_K,
  WATER_SPECIFIC_HEAT,
  compareEqualEnergy,
} from "@wildloom/combat";

const MATERIALS = {
  water: { label: "Water", specificHeat: WATER_SPECIFIC_HEAT },
  iron: { label: "Iron", specificHeat: IRON_SPECIFIC_HEAT },
} as const;

type MaterialId = keyof typeof MATERIALS;

const format = (value: number, digits = 3) => value.toFixed(digits);

export function HeatLab() {
  const [energyJ, setEnergyJ] = useState(LAB_ENERGY_J);
  const [massA, setMassA] = useState(LAB_MASS_KG);
  const [massB, setMassB] = useState(LAB_MASS_KG);
  const [materialA, setMaterialA] = useState<MaterialId>("water");
  const [materialB, setMaterialB] = useState<MaterialId>("iron");

  const compared = useMemo(() => compareEqualEnergy(
    { massKg: massA, specificHeat: MATERIALS[materialA].specificHeat, initialTempK: LAB_TEMP_K },
    { massKg: massB, specificHeat: MATERIALS[materialB].specificHeat, initialTempK: LAB_TEMP_K },
    energyJ,
  ), [energyJ, massA, massB, materialA, materialB]);

  return <details className="lab details">
    <summary>Heat lab · Equal energy, two masses</summary>
    <p>Deposit the same energy into two samples. The warmer sample is the one with the smaller heat capacity.</p>
    <label>Deposited energy · {format(energyJ, 0)} J
      <input type="range" min={0} max={8368} step={1} value={energyJ} onChange={e => setEnergyJ(e.target.valueAsNumber)}/>
    </label>
    <div className="row">
      <label>Sample A
        <select value={materialA} onChange={e => setMaterialA(e.target.value as MaterialId)}>
          <option value="water">Water</option>
          <option value="iron">Iron</option>
        </select>
      </label>
      <label>Mass A · {format(massA, 2)} kg
        <input type="range" min={0.5} max={2} step={0.5} value={massA} onChange={e => setMassA(e.target.valueAsNumber)}/>
      </label>
    </div>
    <div className="row">
      <label>Sample B
        <select value={materialB} onChange={e => setMaterialB(e.target.value as MaterialId)}>
          <option value="water">Water</option>
          <option value="iron">Iron</option>
        </select>
      </label>
      <label>Mass B · {format(massB, 2)} kg
        <input type="range" min={0.5} max={2} step={0.5} value={massB} onChange={e => setMassB(e.target.valueAsNumber)}/>
      </label>
    </div>
    <p><b>A · {MATERIALS[materialA].label}</b> · C = {format(compared.a.heatCapacity, 1)} J/K · ΔT = {format(compared.a.deltaTempK)} K</p>
    <p><b>B · {MATERIALS[materialB].label}</b> · C = {format(compared.b.heatCapacity, 1)} J/K · ΔT = {format(compared.b.deltaTempK)} K</p>
    <small>C = m c. ΔT = Q / C. Both samples receive Q = {format(compared.energyJ, 0)} J. Start temperature is {LAB_TEMP_K} K.</small>
    <p>{FANTASY_HP_IS_NOT_JOULES} This journal example stays outside live battles and the wetness lab.</p>
  </details>;
}
