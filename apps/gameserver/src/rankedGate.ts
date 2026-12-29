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
    evidence: "Live commit-reveal is optional behind EXPEDITION_COMMIT_REVEAL. Default remains trusted-host. Independent-review packet is docs/FAIRNESS-REVIEW.md; F05 stays fail until a named review is recorded there.",
  },
  {
    id: "reconnect",
    requirement: "Reconnect",
    result: "pass",
    evidence: "A04/A05 resume: 20s grace, same key restores guest and live duel clock. A stubbed-live queue ticket also resumes within RESUME_GRACE_MS. Ranked stays off.",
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
    result: "pass",
    evidence: "Host report, mute, kick, ban, unmute and unban require a configured secret or allowlist; muted guests keep PvE and banned digests cannot join until unbanned.",
  },
  {
    id: "privacy",
    requirement: "Privacy review",
    result: "fail",
    evidence: "Notice, deletion path, and storage disclosure exist; legal privacy review is still outstanding.",
  },
  {
    id: "placements",
    requirement: "Placements",
    result: "fail",
    evidence: "Host mounts a file rating store. A placement preview harness can settle 10 games. Friendly nearby duels stay unrated while ranked is off. Live ladder placements stay closed until a live ladder exists.",
  },
  {
    id: "integrity",
    requirement: "Integrity monitoring",
    result: "fail",
    evidence: "Farm, win-trade, replay-mismatch, smurf, and rating-jump flags are queued on the moderation book for review and do not auto-ban. The host observer can read stored ratings without settling nearby duels; ranked stays off so live ladder results still do not exist.",
  },
  {
    id: "capacity",
    requirement: "Capacity test",
    result: "pass",
    evidence: "2026-12-29 measure-interest.mts 50-guest tick p95 36.2 ms and 30.2 ms, both under 50 ms. Default capacity remains 32.",
  },
  {
    id: "rollback",
    requirement: "Rollback plan",
    result: "fail",
    evidence: "Host mounts a file rating store; mounted-store snapshot/restore was rehearsed and nearby duels stayed unrated. Ranked stays off, so this is not a live ranked rollback.",
  },
  {
    id: "one-ladder",
    requirement: "Start with one ladder",
    result: "fail",
    evidence: "Host queue sits behind rankedLive() and rejects intents while ranked is off. A stubbed-live pairing can start the existing duel path. No live ladder is running. First launch must open only one format.",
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
