"use client";

import { useEffect, useState } from "react";
import type {
  Intent, RankedMatchPreview, RankedQueuePreview, RankedStakesPreview,
} from "@wildloom/protocol";

type Send = (msg: Intent) => void;
export type RankedPreview = RankedQueuePreview | RankedMatchPreview;
export type RankedHostStatus = { ranked: boolean; rankedRequested: boolean };

/** Same closed-queue line the host sends while rankedLive() is false. */
export const RANKED_QUEUE_CLOSED =
  "Ranked queue is closed. Nearby duels stay unrated.";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function hostHttpOrigin(wsUrl: string) {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function decodeStakes(value: unknown): RankedStakesPreview | undefined {
  if (!isRecord(value) || typeof value.rated !== "boolean" || typeof value.note !== "string") return;
  if (!finiteNumber(value.placementGames)) return;
  const win = value.win === null || finiteNumber(value.win) ? value.win : undefined;
  const loss = value.loss === null || finiteNumber(value.loss) ? value.loss : undefined;
  const draw = value.draw === null || finiteNumber(value.draw) ? value.draw : undefined;
  const placementGame = value.placementGame === null || finiteNumber(value.placementGame)
    ? value.placementGame : undefined;
  if (win === undefined || loss === undefined || draw === undefined || placementGame === undefined) return;
  return {
    rated: value.rated, win, loss, draw, placementGame,
    placementGames: Math.trunc(value.placementGames), note: value.note,
  };
}

/** Accept a host queue preview only when wait or stakes fields are complete. */
export function decodeRankedPreview(value: unknown): RankedPreview | undefined {
  if (!isRecord(value) || typeof value.playerId !== "string") return;
  if (!finiteNumber(value.waitMs) || !finiteNumber(value.window) || !finiteNumber(value.publicRating)) return;
  if (value.phase !== "placement" && value.phase !== "established") return;
  if (value.opponent == null && value.stakes == null) {
    if (typeof value.game !== "string" || typeof value.format !== "string") return;
    const nextWidenMs = value.nextWidenMs === null || finiteNumber(value.nextWidenMs)
      ? value.nextWidenMs : undefined;
    if (nextWidenMs === undefined) return;
    return {
      playerId: value.playerId, game: value.game, format: value.format,
      waitMs: Math.max(0, Math.trunc(value.waitMs)), window: Math.trunc(value.window),
      publicRating: value.publicRating, phase: value.phase,
      opponent: null, stakes: null,
      nextWidenMs: nextWidenMs === null ? null : Math.max(0, Math.trunc(nextWidenMs)),
    };
  }
  if (!isRecord(value.opponent) || typeof value.opponent.playerId !== "string") return;
  if (value.opponent.kind !== "human" && value.opponent.kind !== "calibration-bot") return;
  if (value.opponent.phase !== "placement" && value.opponent.phase !== "established" && value.opponent.phase !== "bot") return;
  if (!finiteNumber(value.opponent.publicRating)) return;
  const stakes = decodeStakes(value.stakes);
  if (!stakes) return;
  return {
    playerId: value.playerId,
    waitMs: Math.max(0, Math.trunc(value.waitMs)),
    window: Math.trunc(value.window),
    publicRating: value.publicRating,
    phase: value.phase,
    opponent: {
      playerId: value.opponent.playerId,
      kind: value.opponent.kind,
      phase: value.opponent.phase,
      publicRating: value.opponent.publicRating,
    },
    stakes,
  };
}

/** Use /health ranked flags only when the payload actually reports them. */
export function readRankedHealth(value: unknown): RankedHostStatus | undefined {
  if (!isRecord(value) || typeof value.ranked !== "boolean") return;
  return { ranked: value.ranked, rankedRequested: value.rankedRequested === true };
}

export async function fetchRankedHealth(worldUrl: string): Promise<RankedHostStatus | undefined> {
  try {
    const res = await fetch(`${hostHttpOrigin(worldUrl)}/health`, { cache: "no-store" });
    if (!res.ok) return;
    return readRankedHealth(await res.json());
  } catch {
    return;
  }
}

/** Ready wins when it reports ranked. Otherwise /health. Missing flags stay closed. */
export function rankedQueueOpen(
  readyRanked: boolean | undefined,
  health: RankedHostStatus | undefined,
): boolean {
  if (readyRanked === true) return true;
  if (readyRanked === false) return false;
  return health?.ranked === true;
}

function seconds(ms: number) {
  return `${Math.max(0, Math.round(ms / 1000))}s`;
}

function signed(value: number | null) {
  if (value === null) return "—";
  return value > 0 ? `+${value}` : `${value}`;
}

function isMatchPreview(preview: RankedPreview): preview is RankedMatchPreview {
  return preview.opponent !== null && preview.stakes !== null;
}

export function RankedQueue({
  playing, worldUrl, readyRanked, readyRankedRequested, preview, send, onClear,
}: {
  playing: boolean;
  worldUrl?: string;
  readyRanked?: boolean;
  readyRankedRequested?: boolean;
  preview?: RankedPreview;
  send: Send;
  onClear?: () => void;
}) {
  const [health, setHealth] = useState<RankedHostStatus>();
  useEffect(() => {
    setHealth(undefined);
    if (!worldUrl) return;
    let cancelled = false;
    fetchRankedHealth(worldUrl).then(status => {
      if (!cancelled) setHealth(status);
    });
    return () => { cancelled = true; };
  }, [worldUrl]);

  const open = rankedQueueOpen(readyRanked, health);
  const requested = readyRankedRequested === true || health?.rankedRequested === true;
  const waiting = !!preview && !isMatchPreview(preview);
  const matched = preview && isMatchPreview(preview) ? preview : undefined;

  useEffect(() => {
    if (!open || !waiting) return;
    const timer = window.setInterval(() => send({ t: "queuePreview" }), 1000);
    return () => window.clearInterval(timer);
  }, [open, waiting, send]);

  if (!playing) return null;

  return <section className="ranked-queue" aria-label="Ranked queue">
    <h3>Ranked queue</h3>
    {!open ? <>
      <p role="status">{RANKED_QUEUE_CLOSED}</p>
      <p>Nearby friendly duels stay available and unrated.</p>
      {requested && <p>This host asked for ranked, and the release gate still keeps the queue closed.</p>}
    </> : matched ? <>
      <p>Pairing found. Review wait and stakes before play.</p>
      <p>Wait {seconds(matched.waitMs)} · window {matched.window} · your rating {matched.publicRating}</p>
      <p>Opponent · {matched.opponent.kind === "calibration-bot" ? "Calibration bot" : "Trainer"} · rating {matched.opponent.publicRating}</p>
      {matched.stakes.win !== null && <p>Win {signed(matched.stakes.win)} · Loss {signed(matched.stakes.loss)} · Draw {signed(matched.stakes.draw)}</p>}
      {matched.stakes.placementGame !== null &&
        <p>Placement game {matched.stakes.placementGame} of {matched.stakes.placementGames}</p>}
      <p>{matched.stakes.note}</p>
      <p>{matched.stakes.rated ? "This pairing is rated." : "This pairing does not change an established rating."}</p>
      <button type="button" className="dark" onClick={() => { send({ t: "queueLeave" }); onClear?.(); }}>Leave queue</button>
    </> : preview && !isMatchPreview(preview) ? <>
      <p>Waiting for a nearby public rating. Opponent and stakes stay hidden until a pairing exists.</p>
      <p>Wait {seconds(preview.waitMs)} · window {preview.window} · rating {preview.publicRating}</p>
      {preview.nextWidenMs !== null && <p>Window widens in {seconds(preview.nextWidenMs)}</p>}
      <button type="button" className="dark" onClick={() => { send({ t: "queueLeave" }); onClear?.(); }}>Leave queue</button>
    </> : <>
      <p>Join the ranked queue to see wait, then win and loss stakes, before play.</p>
      <p>Nearby friendly duels stay available and unrated until a ranked match starts.</p>
      <button type="button" className="gold" onClick={() => send({ t: "queue" })}>Join ranked queue</button>
    </>}
  </section>;
}
