"use client";

import { useEffect, useState } from "react";

type SeasonVoteRecord = {
  status: "closed";
  voteOpen: false;
  rankedLive: false;
  liveFriendly: 5;
  maxAdditional: 2;
  additional: number[];
  liveAdditional: [];
  openArenaKept: true;
  ballots: [];
  note?: string;
};

type SeasonVoteInspect = {
  vote: SeasonVoteRecord;
  liveFriendly: 5;
  liveAdditional: [];
  openArena: { live: boolean; status: "available" | "planned" };
  ballotsClosed: true;
  rankedLive: false;
};

function hostOrigin(wsUrl: string) {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

function decodeInspect(value: unknown): SeasonVoteInspect {
  if (!value || typeof value !== "object") throw new Error("Host vote record is unreadable.");
  const row = value as Record<string, unknown>;
  const vote = row.vote;
  if (!vote || typeof vote !== "object") throw new Error("Host vote record is unreadable.");
  const record = vote as Record<string, unknown>;
  if (record.status !== "closed" || record.voteOpen !== false) {
    throw new Error("The level-cap vote is closed while ranked is off.");
  }
  if (record.rankedLive !== false || row.rankedLive !== false) {
    throw new Error("Ranked stays off.");
  }
  if (record.liveFriendly !== 5 || row.liveFriendly !== 5) {
    throw new Error("The live friendly cap stays level 5.");
  }
  if (!Array.isArray(record.additional) || record.additional.length > 2) {
    throw new Error("A season may list at most two extra level caps.");
  }
  if (!Array.isArray(record.liveAdditional) || record.liveAdditional.length !== 0) {
    throw new Error("Listed extra caps are not live formats.");
  }
  if (!Array.isArray(row.liveAdditional) || row.liveAdditional.length !== 0) {
    throw new Error("Listed extra caps are not live formats.");
  }
  if (record.openArenaKept !== true) {
    throw new Error("Open Arena stays available beside any listed level caps.");
  }
  if (!Array.isArray(record.ballots) || record.ballots.length !== 0 || row.ballotsClosed !== true) {
    throw new Error("Ballots stay closed while ranked is off.");
  }
  const additional = record.additional.map((cap) => {
    if (!Number.isInteger(cap)) throw new Error("Listed extra caps must be whole levels.");
    return cap as number;
  });
  const openArena = row.openArena;
  if (!openArena || typeof openArena !== "object") throw new Error("Open Arena status is unreadable.");
  const arena = openArena as { live?: unknown; status?: unknown };
  if (arena.status !== "available" && arena.status !== "planned") {
    throw new Error("Open Arena status is unreadable.");
  }
  return {
    vote: {
      status: "closed",
      voteOpen: false,
      rankedLive: false,
      liveFriendly: 5,
      maxAdditional: 2,
      additional,
      liveAdditional: [],
      openArenaKept: true,
      ballots: [],
      note: typeof record.note === "string" ? record.note : undefined,
    },
    liveFriendly: 5,
    liveAdditional: [],
    openArena: { live: arena.live === true, status: arena.status },
    ballotsClosed: true,
    rankedLive: false,
  };
}

export function SeasonVotePanel({ host }: { host?: string }) {
  const [inspect, setInspect] = useState<SeasonVoteInspect>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!host) {
      setInspect(undefined);
      setError("Join a world to read this host's closed vote record.");
      return;
    }
    let cancelled = false;
    setError("");
    fetch(`${hostOrigin(host)}/season-vote`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json() as { error?: string };
        if (!res.ok) throw new Error(body.error || "Host could not read the closed vote record.");
        return decodeInspect(body);
      })
      .then((next) => { if (!cancelled) setInspect(next); })
      .catch((err) => {
        if (cancelled) return;
        setInspect(undefined);
        setError(err instanceof Error ? err.message : "Host could not read the closed vote record.");
      });
    return () => { cancelled = true; };
  }, [host]);

  const listed = inspect?.vote.additional ?? [];
  return <section className="season-vote" aria-label="Closed level-cap vote">
    <h3>Level-cap vote</h3>
    {error && <p role="alert">{error}</p>}
    {!error && !inspect && <p role="status">Reading the closed vote record…</p>}
    {inspect && <>
      <p>The vote is <b>closed</b>. Ballots stay closed while ranked is off.</p>
      <p>Live friendly duels stay at level <b>{inspect.liveFriendly}</b>.</p>
      <p>Open Arena is <b>{inspect.openArena.status}</b>
        {inspect.openArena.live ? " on this host and client." : "."}</p>
      <p>Listed extra caps: {listed.length ? listed.map(cap => `L${cap}`).join(", ") : "none"}.
        Extra listed caps are not live formats. A season may list at most {inspect.vote.maxAdditional}.</p>
      {inspect.vote.note && <p>{inspect.vote.note}</p>}
    </>}
  </section>;
}
