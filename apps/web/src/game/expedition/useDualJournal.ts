import { useMemo, useState } from "react";
import { affinityChart } from "@wildloom/data";
import { species, type Kind } from "@wildloom/protocol";

const chart = affinityChart.matrix as Record<Kind, Record<Kind, number>>;

export const JOURNAL_DUAL_ELEMENTS = Object.keys(species) as Kind[];
export const JOURNAL_SINGLE_WEAK = 1.25;
export const JOURNAL_SINGLE_RESIST = 1 / 1.25;
export const JOURNAL_DUAL_MULT_MIN = 2 / 3;
export const JOURNAL_DUAL_MULT_MAX = 1.5;
export const JOURNAL_UNRESTRICTED_DOUBLE_RESIST = JOURNAL_SINGLE_RESIST * JOURNAL_SINGLE_RESIST;
export const JOURNAL_DOCUMENTED_EXCEPTION = {
  attacker: "AQ" as Kind,
  attackerSecondary: "" as const,
  defender: "FL" as Kind,
  defenderSecondary: "CY" as Kind,
};

export type DualJournalSecondary = Kind | "";

export interface DualJournalAffinity {
  primary: Kind;
  secondary?: Kind;
}

export interface DualJournalInspect {
  attacker: string;
  defender: string;
  livePrimary: number;
  dualMultiplier: number;
  geometricMean: number;
  unrestrictedProduct: number;
  liveSwitch: boolean;
  doubleResistance: boolean;
  reason: string;
}

export function journalTypeMultiplier(attacker: Kind, defender: Kind): number {
  if (attacker === defender) return 1;
  const forward = chart[attacker]?.[defender] ?? 1;
  const reverse = chart[defender]?.[attacker] ?? 1;
  return forward > reverse ? JOURNAL_SINGLE_WEAK : forward < reverse ? JOURNAL_SINGLE_RESIST : 1;
}

export function journalAffinitySet(primary: Kind, secondary: DualJournalSecondary): DualJournalAffinity {
  if (!secondary || secondary === primary) return { primary };
  return { primary, secondary };
}

function affinitiesOf(set: DualJournalAffinity): Kind[] {
  if (!set.secondary || set.secondary === set.primary) return [set.primary];
  return [set.primary, set.secondary];
}

export function journalDualInspect(
  attacker: DualJournalAffinity,
  defender: DualJournalAffinity,
): DualJournalInspect {
  const singles: number[] = [];
  for (const att of affinitiesOf(attacker)) {
    for (const def of affinitiesOf(defender)) {
      singles.push(journalTypeMultiplier(att, def));
    }
  }
  const unrestrictedProduct = singles.reduce((product, value) => product * value, 1);
  const geometricMean = unrestrictedProduct ** (1 / singles.length);
  const dualMultiplier = Math.min(JOURNAL_DUAL_MULT_MAX, Math.max(JOURNAL_DUAL_MULT_MIN, geometricMean));
  const livePrimary = journalTypeMultiplier(attacker.primary, defender.primary);
  const doubleResistance = singles.filter(value => value < 1).length >= 2 && affinitiesOf(defender).length === 2;
  const reason = affinitiesOf(attacker).length === 1 && affinitiesOf(defender).length === 1
    ? "single-affinity fallback"
    : doubleResistance
      ? "restricted double resistance via geometric mean"
      : "geometric mean of single-affinity multipliers";
  return {
    attacker: affinitiesOf(attacker).join("/"),
    defender: affinitiesOf(defender).join("/"),
    livePrimary,
    dualMultiplier: singles.length === 1 ? livePrimary : dualMultiplier,
    geometricMean,
    unrestrictedProduct,
    liveSwitch: false,
    doubleResistance,
    reason,
  };
}

export function useDualJournal() {
  const [attacker, setAttacker] = useState<Kind>("AQ");
  const [attackerSecondary, setAttackerSecondary] = useState<DualJournalSecondary>("");
  const [defender, setDefender] = useState<Kind>("FL");
  const [defenderSecondary, setDefenderSecondary] = useState<DualJournalSecondary>("");
  const inspect = useMemo(
    () => journalDualInspect(
      journalAffinitySet(attacker, attackerSecondary),
      journalAffinitySet(defender, defenderSecondary),
    ),
    [attacker, attackerSecondary, defender, defenderSecondary],
  );
  const showDocumentedException = () => {
    setAttacker(JOURNAL_DOCUMENTED_EXCEPTION.attacker);
    setAttackerSecondary(JOURNAL_DOCUMENTED_EXCEPTION.attackerSecondary);
    setDefender(JOURNAL_DOCUMENTED_EXCEPTION.defender);
    setDefenderSecondary(JOURNAL_DOCUMENTED_EXCEPTION.defenderSecondary);
  };
  return {
    attacker, setAttacker, attackerSecondary, setAttackerSecondary,
    defender, setDefender, defenderSecondary, setDefenderSecondary,
    inspect, showDocumentedException,
  };
}
