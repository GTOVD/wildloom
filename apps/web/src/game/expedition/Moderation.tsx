"use client";

import { useEffect, useState } from "react";
import type { Explorer, IntegrityReviewItem, Intent, ModerationReportItem } from "@wildloom/protocol";

type Send = (msg: Intent) => void;
type Book = {
  moderator: true;
  muted: string[];
  banned: string[];
  reviews?: IntegrityReviewItem[];
  reports?: ModerationReportItem[];
};

const HEX64 = /^[0-9a-f]{64}$/;

function shortDigest(digest: string) {
  return `${digest.slice(0, 12)}…`;
}

function withSecret(secret: string, intent: Intent): Intent {
  return secret ? { ...intent, secret } as Intent : intent;
}

export function ExpeditionModeration({
  playing, selfId, players, send, hostModeration, hostModerator, book,
}: {
  playing: boolean;
  selfId?: string;
  players: Explorer[];
  send: Send;
  hostModeration?: boolean;
  hostModerator?: boolean;
  book?: Book;
}) {
  const [reason, setReason] = useState("");
  const [secret, setSecret] = useState("");
  const [unbanDigest, setUnbanDigest] = useState("");
  const moderator = !!(hostModerator || book?.moderator);
  useEffect(() => {
    if (!playing || !selfId || !moderator) return;
    send(withSecret(secret, { t: "flags" }));
    send(withSecret(secret, { t: "reports" }));
  }, [playing, selfId, moderator, secret, send]);
  if (!playing || !selfId) return null;
  const nearby = players.filter(player => player.id !== selfId);
  const muted = book?.muted ?? [];
  const banned = book?.banned ?? [];
  const reviews = book?.reviews ?? [];
  const reports = book?.reports ?? [];

  return <section className="expedition-moderation">
    <h3>Nearby trainers</h3>
    {nearby.length ? <>
      <label>Report reason
        <input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} placeholder="Optional"/>
      </label>
      <ul>
      {nearby.map(player => <li key={player.id}>
        <b>{player.name}</b> · Lv. {player.level}
        <button type="button" className="dark" onClick={() => send({ t: "report", id: player.id, reason })}>
          Report {player.name}
        </button>
        {moderator && <>
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "mute", id: player.id }))}>Mute {player.name}</button>
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "unmute", id: player.id }))}>Unmute {player.name}</button>
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "kick", id: player.id }))}>Kick {player.name}</button>
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "ban", id: player.id }))}>Ban {player.name}</button>
        </>}
      </li>)}
    </ul></> : <p>No other trainers nearby.</p>}
    {hostModeration && !moderator && <form onSubmit={e => {
      e.preventDefault();
      send({ t: "modauth", secret });
    }}>
      <label>Moderator secret
        <input type="password" value={secret} autoComplete="off" spellCheck={false}
          onChange={e => setSecret(e.target.value)}/>
        <small>Host operators only. Ordinary guests cannot mute, kick, or ban.</small>
      </label>
      <button type="submit" className="dark">Unlock moderator tools</button>
    </form>}
    {moderator && <>
      <h3>Host moderation</h3>
      <p>Mute, kick, ban, unmute, and unban stay on this host. Digests are not guest keys.</p>
      <h3>Open review flags</h3>
      {reviews.length ? <ul aria-label="Open review flags">
        {reviews.map(item => <li key={item.id}>
          <b>{item.kind}</b> · {shortDigest(item.playerIds[0])} vs {shortDigest(item.playerIds[1])}
          <p>{item.reason}</p>
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "dismiss", id: item.id }))}>
            Dismiss review
          </button>
        </li>)}
      </ul> : <p>No open review flags.</p>}
      <h3>Recent reports</h3>
      {reports.length ? <ul aria-label="Recent reports">
        {reports.map(item => <li key={item.id}>
          {shortDigest(item.from)} reported {shortDigest(item.target)}
          {item.reason ? <p>{item.reason}</p> : null}
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "dismiss", id: item.id }))}>
            Dismiss report
          </button>
        </li>)}
      </ul> : <p>No recent reports.</p>}
      {muted.length ? <ul aria-label="Muted guests">
        {muted.map(digest => <li key={digest}>
          Muted {shortDigest(digest)}
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "unmute", digest }))}>Unmute</button>
        </li>)}
      </ul> : <p>No muted guests.</p>}
      {banned.length ? <ul aria-label="Banned guests">
        {banned.map(digest => <li key={digest}>
          Banned {shortDigest(digest)}
          <button type="button" className="dark" onClick={() => send(withSecret(secret, { t: "unban", digest }))}>Unban</button>
        </li>)}
      </ul> : <p>No banned guests.</p>}
      <label>Unban digest
        <input value={unbanDigest} spellCheck={false} onChange={e => setUnbanDigest(e.target.value.trim().toLowerCase())}
          placeholder="64-character digest"/>
      </label>
      <button type="button" className="dark" disabled={!HEX64.test(unbanDigest)}
        onClick={() => send(withSecret(secret, { t: "unban", digest: unbanDigest }))}>Unban digest</button>
    </>}
  </section>;
}
