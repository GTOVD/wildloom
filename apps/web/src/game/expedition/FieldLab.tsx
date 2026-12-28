import { useEffect, useState } from "react";
import { pulseArea } from "@wildloom/combat";
import { species, type Experiment, type Intent, type Kind } from "@wildloom/protocol";

export function FieldLab({ send, example }: { send: (msg: Intent) => void; example?: Experiment }) {
  const [attacker, setAttacker] = useState<Kind>("Tide");
  const [defender, setDefender] = useState<Kind>("Ember");
  const [defense, setDefense] = useState(100);
  const [channel, setChannel] = useState<"physical" | "elemental">("elemental");
  useEffect(() => { send({ t: "study", attacker, defender }); }, [send, attacker, defender]);
  const current = example?.attacker === attacker && example.defender === defender ? example : undefined;
  const k = (current?.[channel] ?? 1) * defense / 100;
  const area = pulseArea(k);
  const curve = Array.from({ length: 61 }, (_, i) => `${i * 5},${100 - 100 * Math.exp(-k * i / 60)}`).join(" ");
  const choices = Object.keys(species).map(key => <option key={key}>{key}</option>);
  return <details className="lab details">
    <summary>Field lab · Test a matchup</summary>
    <div className="row">
      <label>Attacker<select value={attacker} onChange={e => setAttacker(e.target.value as Kind)}>{choices}</select></label>
      <label>Defender<select value={defender} onChange={e => setDefender(e.target.value as Kind)}>{choices}</select></label>
    </div>
    {!current ? <p>Checking field notes…</p> : <>
      <p><b>{attacker} → {defender} ×{current.multiplier}</b> · {current.multiplier < 1 ? `${defender} resists: ` : ""}{current.reason}.</p>
      <small>These are situational analogies. For instance, dissolved ions conduct current in river water, but very pure water conducts poorly.</small>
      <label>Contact<select value={channel} onChange={e => setChannel(e.target.value as typeof channel)}>
        <option value="physical">Physical impact</option><option value="elemental">Elemental field</option>
      </select></label>
      <label>Defense · {defense}% of level average
        <input type="range" min={50} max={200} step={5} value={defense} onChange={e => setDefense(e.target.valueAsNumber)}/>
      </label>
      <svg viewBox="-2 -4 304 108" role="img" aria-label="Intensity over one contact. Shaded area measures exposure.">
        <path d="M0 0V100H300" stroke="#567666" fill="none"/>
        <polygon points={`0,100 ${curve} 300,100`} fill="#76c4a380"/>
        <polyline points={curve} fill="none" stroke="#17664e" strokeWidth="3"/>
      </svg>
      <small>Start → end of contact · damping k = {k.toFixed(2)}</small>
      <p><b>{(area * 100).toFixed(2)}% total exposure</b> · {(Math.exp(-k) * 100).toFixed(2)}% intensity left at the end.</p>
      <p>Raise defense. The pulse fades faster, so less reaches the target. Like impulse from a changing force, it’s the area under the curve that counts, not just the last instant.</p>
      <small>Game model: intensity = exp(−kt). Its integral from 0 to 1 is (1 − exp(−k))/k. At k = 1 that’s 63.21% exposure but only 36.79% left. This example isolates damping, before guard and HP limits.</small>
    </>}
  </details>;
}
