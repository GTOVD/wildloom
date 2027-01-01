"use client";

import { useEffect, useState } from "react";
import { forgetLocalGuest, peekGuestKey } from "./connection";
import { isSafeReplayId } from "./replayView";

function hostOrigin(wsUrl: string) {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

export function GuestPrivacy({ worldUrl }: { worldUrl?: string }) {
  const [confirm, setConfirm] = useState(false);
  const [replayConfirm, setReplayConfirm] = useState(false);
  const [replayId, setReplayId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [hostFailed, setHostFailed] = useState(false);
  const [guestKey, setGuestKey] = useState<string>();
  useEffect(() => {
    setGuestKey(worldUrl ? peekGuestKey(worldUrl) : undefined);
  }, [worldUrl]);

  async function deleteGuest() {
    if (!worldUrl || !guestKey) throw new Error("This browser has no guest key for the current host.");
    if (!confirm) throw new Error("Confirm deletion of this guest save.");
    const res = await fetch(`${hostOrigin(worldUrl)}/expedition/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ guestKey, confirm: true }),
    });
    const body = await res.json() as { error?: string };
    if (!res.ok) throw new Error(body.error || "Host could not delete this guest save.");
    forgetLocalGuest(worldUrl);
    location.reload();
  }

  async function deleteReplay() {
    if (!worldUrl || !guestKey) throw new Error("This browser has no guest key for the current host.");
    const id = replayId.trim();
    if (!isSafeReplayId(id)) throw new Error("Use the match id from a finished battle.");
    if (!replayConfirm) throw new Error("Confirm deletion of this replay.");
    const res = await fetch(`${hostOrigin(worldUrl)}/replays/${encodeURIComponent(id)}/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ guestKey, confirm: true }),
    });
    const body = await res.json() as { error?: string };
    if (!res.ok) throw new Error(body.error || "Host could not delete this replay.");
    setReplayId("");
    setReplayConfirm(false);
    setNotice("The host deleted that replay.");
  }

  function forgetBrowserOnly() {
    if (!worldUrl) return;
    forgetLocalGuest(worldUrl);
    location.reload();
  }

  return <section className="guest-privacy">
    <h3>Privacy and deletion</h3>
    <p><a href="/privacy">Privacy notice</a> — guest keys, trainer names, saves, replays, retention, and storage.</p>
    {guestKey ? <>
      <p>Delete removes this browser&apos;s guest key and asks the host to erase the matching save and indexed replays this guest played in. Replay files keep trainer names until a participant deletes them. The guest key stays in the request body.</p>
      <button type="button" className="dark" disabled={busy} onClick={() => {
        if (!confirm) { setConfirm(true); setError(""); setNotice(""); return; }
        setBusy(true); setError(""); setNotice(""); setHostFailed(false);
        deleteGuest().catch(err => {
          setHostFailed(true);
          setError(err instanceof Error ? err.message : "Could not delete this guest save.");
        }).finally(() => setBusy(false));
      }}>{confirm ? "Permanently delete? Click to confirm" : "Delete this guest save"}</button>
      <label>Replay id to delete<input value={replayId} onChange={event => {
        setReplayId(event.target.value);
        setReplayConfirm(false);
      }} spellCheck={false} placeholder="Match id"/></label>
      <button type="button" className="dark" disabled={busy} onClick={() => {
        if (!replayConfirm) { setReplayConfirm(true); setError(""); setNotice(""); return; }
        setBusy(true); setError(""); setNotice("");
        deleteReplay().catch(err => {
          setError(err instanceof Error ? err.message : "Could not delete this replay.");
        }).finally(() => setBusy(false));
      }}>{replayConfirm ? "Permanently delete this replay? Click to confirm" : "Delete this replay"}</button>
      {hostFailed && <button type="button" className="dark" onClick={forgetBrowserOnly}>
        Forget this browser key anyway
      </button>}
    </> : <p>Join a world first to delete a guest save from this browser.</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p>{notice}</p>}
    {hostFailed && <p>The host save stays until this host is reachable or the operator deletes the file.</p>}
  </section>;
}
