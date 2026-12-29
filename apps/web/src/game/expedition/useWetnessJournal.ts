import { useMemo, useState } from "react";
import { boundWetness, relaxWetness } from "@wildloom/combat";

/** Matches apps/gameserver/src/wetnessLab.ts. Live hunts do not read this journal. */
export const JOURNAL_ION_TRANSFER = 0.20;
export const JOURNAL_DRY_TARGET = 0;
export const JOURNAL_ELECTRICAL_ELEMENT = "GA";

export type WetnessJournalAttacker = "GA" | "AQ";

export function journalElectricalTransfer(
  attacker: string,
  defenderWetness: number,
  ionRich: boolean,
): number {
  if (attacker !== JOURNAL_ELECTRICAL_ELEMENT) return 1;
  if (!ionRich) return 1;
  return 1 + JOURNAL_ION_TRANSFER * boundWetness(defenderWetness);
}

export function journalDryThenRelax(humidity: number): number {
  return relaxWetness(JOURNAL_DRY_TARGET, humidity, 1);
}

/** Local journal draft for the D05 wetness lab. Host hunts stay on resolveTurn. */
export function useWetnessJournal() {
  const [wetness, setWetnessState] = useState(1);
  const [humidity, setHumidity] = useState(1);
  const [ionRich, setIonRich] = useState(true);
  const [attacker, setAttacker] = useState<WetnessJournalAttacker>("GA");
  const [dried, setDried] = useState(false);

  const setWetness = (value: number) => {
    setWetnessState(boundWetness(value));
    setDried(false);
  };

  const transfer = useMemo(
    () => journalElectricalTransfer(attacker, wetness, ionRich),
    [attacker, wetness, ionRich],
  );
  const afterDry = useMemo(() => journalDryThenRelax(humidity), [humidity]);
  const afterDryTransfer = useMemo(
    () => journalElectricalTransfer(attacker, afterDry, ionRich),
    [attacker, afterDry, ionRich],
  );

  const dry = () => {
    setWetnessState(afterDry);
    setDried(true);
  };

  const resetWet = () => {
    setWetnessState(boundWetness(humidity));
    setDried(false);
  };

  return {
    wetness, humidity, ionRich, attacker, dried,
    transfer, afterDry, afterDryTransfer,
    setWetness, setHumidity, setIonRich, setAttacker, dry, resetWet,
  };
}
