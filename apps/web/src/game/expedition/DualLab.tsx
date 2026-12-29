import type { Kind } from "@wildloom/protocol";
import { JOURNAL_DUAL_ELEMENTS, JOURNAL_UNRESTRICTED_DOUBLE_RESIST, useDualJournal, type DualJournalSecondary } from "./useDualJournal";

const format = (value: number, digits = 3) => value.toFixed(digits);

const secondaryChoices = (primary: Kind) =>
  JOURNAL_DUAL_ELEMENTS.filter(element => element !== primary);

export function DualLab() {
  const lab = useDualJournal();
  const inspect = lab.inspect;
  const differs = Math.abs(inspect.dualMultiplier - inspect.livePrimary) > 1e-12;
  const stacked = Math.abs(inspect.unrestrictedProduct - inspect.dualMultiplier) > 1e-12;

  return <details className="lab details">
    <summary>Dual lab · Geometric-mean affinities</summary>
    <p>Two affinities average the live chart. A second resistance does not stack to {format(JOURNAL_UNRESTRICTED_DOUBLE_RESIST, 2)}.</p>
    <p><b>Prediction.</b> Aqueous vs Flora/Cryo uses dual multiplier {format(1 / 1.25, 2)}, not the unrestricted product {format(JOURNAL_UNRESTRICTED_DOUBLE_RESIST, 2)}. Live hunts still use Aqueous vs Flora only.</p>
    <p><b>Mechanism.</b> The trial multiplier is the geometric mean of every live single-affinity pairing, then clamped to [2/3, 1.5]. Single vs single still matches the live chart.</p>
    <p><b>Exception.</b> Aqueous vs Flora/Cryo is the documented double-resistance case: both singles are {format(1 / 1.25, 2)}, the unrestricted product is {format(JOURNAL_UNRESTRICTED_DOUBLE_RESIST, 2)}, and the trial keeps {format(1 / 1.25, 2)}.</p>
    <p><b>Counter.</b> Live 1v1, arena practice and the field lab stay on the primary chart. This journal inspects the opted-in dual lab and does not switch live combat.</p>
    <div className="row">
      <label>Attacker
        <select value={lab.attacker} onChange={e => lab.setAttacker(e.target.value as Kind)}>
          {JOURNAL_DUAL_ELEMENTS.map(element => <option key={element} value={element}>{element}</option>)}
        </select>
      </label>
      <label>Attacker secondary
        <select value={lab.attackerSecondary} onChange={e => lab.setAttackerSecondary(e.target.value as DualJournalSecondary)}>
          <option value="">None</option>
          {secondaryChoices(lab.attacker).map(element => <option key={element} value={element}>{element}</option>)}
        </select>
      </label>
    </div>
    <div className="row">
      <label>Defender
        <select value={lab.defender} onChange={e => lab.setDefender(e.target.value as Kind)}>
          {JOURNAL_DUAL_ELEMENTS.map(element => <option key={element} value={element}>{element}</option>)}
        </select>
      </label>
      <label>Defender secondary
        <select value={lab.defenderSecondary} onChange={e => lab.setDefenderSecondary(e.target.value as DualJournalSecondary)}>
          <option value="">None</option>
          {secondaryChoices(lab.defender).map(element => <option key={element} value={element}>{element}</option>)}
        </select>
      </label>
    </div>
    <p><b>{inspect.attacker} → {inspect.defender}</b></p>
    <p>Live primary ×{format(inspect.livePrimary)} · Dual trial ×{format(inspect.dualMultiplier)}</p>
    <p>{inspect.reason}. Geometric mean ×{format(inspect.geometricMean)}. Unrestricted product ×{format(inspect.unrestrictedProduct)}.</p>
    {differs && <p>The dual trial differs from the live primary chart for this pair. Live hunts still use ×{format(inspect.livePrimary)}.</p>}
    {inspect.doubleResistance && stacked && <p>Double resistance stays restricted. The unrestricted product ×{format(inspect.unrestrictedProduct)} is not the trial multiplier.</p>}
    <div className="row">
      <button type="button" className="dark" onClick={lab.showDocumentedException}>Show Aqueous vs Flora/Cryo</button>
    </div>
    <small>Secondary affinities are optional and must differ from the primary. The field lab still asks the host for the live primary matchup.</small>
    <p>This journal example stays outside live hunts. Live battles still use resolveTurn and one affinity per creature.</p>
  </details>;
}
