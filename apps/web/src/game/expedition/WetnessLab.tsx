import { useWetnessJournal } from "./useWetnessJournal";

const format = (value: number, digits = 2) => value.toFixed(digits);

export function WetnessLab() {
  const lab = useWetnessJournal();

  return <details className="lab details">
    <summary>Wetness lab · Ion-rich water and Volt</summary>
    <p>Ion-rich wetness makes Volt Strikes hit harder, and drying spends a turn to clear that wetness.</p>
    <p><b>Prediction.</b> With this lab on and ion-rich water, a Volt Strike against wetness 1 deals more HP than the same Strike against wetness 0. Host sample, always-strike Volt vs Stone, 64 seeds, both seats: dry Volt score 3.13%, wet Volt score 17.97%.</p>
    <p><b>Mechanism.</b> A Volt Strike multiplies by 1 + 0.20 × W when the defender’s water is ion-rich. W is wetness in [0, 1].</p>
    <p><b>Exception.</b> Pure water at any wetness leaves Volt damage unchanged. A Tide Strike ignores defender wetness. Dry on the same turn as an incoming Strike does not reduce that hit.</p>
    <p><b>Counter.</b> Dry spends the turn, sets W to 0, and deals no Strike. Humidity can rewet after Dry. Guard still braces the current hit.</p>
    <div className="row">
      <label>Attacker
        <select value={lab.attacker} onChange={e => lab.setAttacker(e.target.value as typeof lab.attacker)}>
          <option value="GA">Volt</option>
          <option value="AQ">Tide</option>
        </select>
      </label>
      <label>Water
        <select value={lab.ionRich ? "ion-rich" : "pure"} onChange={e => lab.setIonRich(e.target.value === "ion-rich")}>
          <option value="ion-rich">Ion-rich</option>
          <option value="pure">Pure</option>
        </select>
      </label>
    </div>
    <label>Wetness W · {format(lab.wetness)}
      <input type="range" min={0} max={1} step={0.05} value={lab.wetness} onChange={e => lab.setWetness(e.target.valueAsNumber)}/>
    </label>
    <label>Humidity · {format(lab.humidity)}
      <input type="range" min={0} max={1} step={0.05} value={lab.humidity} onChange={e => lab.setHumidity(e.target.valueAsNumber)}/>
    </label>
    <p><b>{lab.attacker} transfer ×{format(lab.transfer, 3)}</b> · {lab.ionRich ? "ion-rich" : "pure"} water · W = {format(lab.wetness)}</p>
    <div className="row">
      <button type="button" className="dark" onClick={lab.dry}>Dry this turn</button>
      <button type="button" className="dark" onClick={lab.resetWet}>Reset to humidity</button>
    </div>
    {lab.dried && <p>Dry spent the turn. W went to 0, then relaxed toward humidity {format(lab.humidity)} and is now {format(lab.afterDry)}. Next {lab.attacker} transfer is ×{format(lab.afterDryTransfer, 3)}. A same-turn incoming Strike would still have used the wetness from before Dry.</p>}
    <small>Dry sets W to 0 before one turn of humidity relaxation. Transfer stays 1 unless the attacker is Volt, the water is ion-rich, and W is above 0. A Strike that lands on the Dry turn still uses the wetness from before Dry.</small>
    <p>This journal example stays outside live hunts. Live battles still use resolveTurn and ignore wetness.</p>
  </details>;
}
