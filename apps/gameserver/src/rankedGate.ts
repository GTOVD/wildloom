// F10 ranked release gate. Ranked stays off unless every checklist item is
// true. This module does not start a ladder, queue, or rating store.

export type RankedGateResult = "pass" | "fail";

export type RankedGateItem = {
  id: string;
  requirement: string;
  result: RankedGateResult;
  evidence: string;
};

/** Current-tree checklist. Keep in lockstep with docs/RANKED-GATE.md. */
export const RANKED_GATE_ITEMS: readonly RankedGateItem[] = [
  {
    id: "f05",
    requirement: "F05 fairness protocol",
    result: "fail",
    evidence: "Commit-reveal library exists, but live duels still use host-held pending locks and independent review is outstanding.",
  },
  {
    id: "reconnect",
    requirement: "Reconnect",
    result: "pass",
    evidence: "A04/A05 resume: 20s grace, same key restores guest and live duel clock.",
  },
  {
    id: "replay",
    requirement: "Replay",
    result: "pass",
    evidence: "F01 persist, redact guest keys, and re-simulate every HP value.",
  },
  {
    id: "moderation",
    requirement: "Moderation",
    result: "fail",
    evidence: "No report, mute, kick, or ban path on the expedition host.",
  },
  {
    id: "privacy",
    requirement: "Privacy review",
    result: "fail",
    evidence: "CONTENT-PROVENANCE.md still lists privacy review as outstanding.",
  },
  {
    id: "placements",
    requirement: "Placements",
    result: "fail",
    evidence: "F07/F08 libraries exist; the host does not settle live placement games.",
  },
  {
    id: "integrity",
    requirement: "Integrity monitoring",
    result: "fail",
    evidence: "No win-trade, smurf, or rating-anomaly monitoring.",
  },
  {
    id: "capacity",
    requirement: "Capacity test",
    result: "fail",
    evidence: "A10 50-guest tick p95 exceeded 50 ms; default capacity is 32.",
  },
  {
    id: "rollback",
    requirement: "Rollback plan",
    result: "fail",
    evidence: "Guest-save restore exists; ranked rating restore is unrehearsed and the store is not mounted.",
  },
  {
    id: "one-ladder",
    requirement: "Start with one ladder",
    result: "fail",
    evidence: "Matchmaking stays off. First launch must open only one format.",
  },
  {
    id: "no-decay",
    requirement: "No inactivity rating decay",
    result: "pass",
    evidence: "@wildloom/rating never lowers a rating for idle time.",
  },
];

export function rankedRequested(raw: string | undefined = process.env.EXPEDITION_RANKED): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "on" || value === "yes";
}

export function rankedGateOpen(items: readonly RankedGateItem[] = RANKED_GATE_ITEMS): boolean {
  return items.length > 0 && items.every((item) => item.result === "pass");
}

/** Live ranked play. The host flag cannot override a failing gate. */
export function rankedLive(
  raw: string | undefined = process.env.EXPEDITION_RANKED,
  items: readonly RankedGateItem[] = RANKED_GATE_ITEMS,
): boolean {
  return rankedRequested(raw) && rankedGateOpen(items);
}

export function rankedHealth(
  raw: string | undefined = process.env.EXPEDITION_RANKED,
  items: readonly RankedGateItem[] = RANKED_GATE_ITEMS,
) {
  return {
    ranked: rankedLive(raw, items),
    rankedRequested: rankedRequested(raw),
    rankedGate: rankedGateOpen(items) ? "pass" : "fail",
  };
}
