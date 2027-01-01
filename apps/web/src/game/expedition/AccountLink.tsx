"use client";

import { useSession } from "next-auth/react";
import { useState } from "react";
import { readGuestKey } from "./connection";

type RosterCard = { seed: number; element: string; generation: number; name: string };
type CollectionPreview = {
  empty: boolean; name: string; level: number; xp: number; roster: RosterCard[];
};
type Preview = {
  ok: true; bound: boolean; conflict: boolean; needsChoice: boolean;
  guest: CollectionPreview; account: CollectionPreview;
};

function hostOrigin(wsUrl: string) {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === "wss:" ? "https:" : "http:";
  return url.origin;
}

function CollectionCard({ title, data }: { title: string; data: CollectionPreview }) {
  return <section className="account-card">
    <h3>{title}</h3>
    {data.empty ? <p>No collection yet.</p> : <>
      <p>{data.name || "Unnamed trainer"} · Lv. {data.level} · {data.xp} XP</p>
      <ul>
        {data.roster.map(unit =>
          <li key={`${unit.seed}-${unit.element}-${unit.generation}`}>
            {unit.name} · {unit.element} · seed {unit.seed}
          </li>)}
      </ul>
    </>}
  </section>;
}

export function AccountLink({ worldUrl, onLinked }: { worldUrl?: string; onLinked?: () => void }) {
  const { data: session, status } = useSession();
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const signedIn = !!session?.user;

  async function handoffToken() {
    const res = await fetch("/api/auth/handoff", { credentials: "same-origin", cache: "no-store" });
    const body = await res.json() as { token?: string; error?: string };
    if (!res.ok || !body.token) throw new Error(body.error || "Sign in to link an account.");
    return body.token;
  }

  async function post(step: "preview" | "attach", extra: Record<string, unknown> = {}) {
    if (!worldUrl) throw new Error("Join a world before linking an account.");
    const guestKey = readGuestKey(worldUrl);
    const handoff = await handoffToken();
    const res = await fetch(`${hostOrigin(worldUrl)}/expedition/account`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ step, guestKey, handoff, ...extra }),
    });
    const body = await res.json() as Preview & { error?: string; preview?: Preview; idempotent?: boolean };
    if (!res.ok) {
      if (body.preview) setPreview(body.preview);
      throw new Error(body.error || "Host could not link this account.");
    }
    return body;
  }

  async function loadPreview() {
    setBusy(true); setError(""); setDone("");
    try {
      if (!confirm) throw new Error("Confirm that this browser owns the guest collection.");
      setPreview(await post("preview"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not preview collections.");
    } finally { setBusy(false); }
  }

  async function deleteAccountCollection() {
    setBusy(true); setError(""); setDone("");
    try {
      if (!worldUrl) throw new Error("Join a world before deleting a linked account collection.");
      if (!deleteConfirm) throw new Error("Confirm deletion of this host account collection.");
      const handoff = await handoffToken();
      const res = await fetch(`${hostOrigin(worldUrl)}/expedition/account/delete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handoff, confirm: true }),
      });
      const body = await res.json() as { error?: string };
      if (!res.ok) throw new Error(body.error || "Host could not delete this account collection.");
      setDone("This host deleted the linked account collection. Guest keys and guest saves stay.");
      onLinked?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this account collection.");
    } finally { setBusy(false); }
  }

  async function attach(choice?: "guest" | "account") {
    setBusy(true); setError("");
    try {
      if (!confirm) throw new Error("Confirm that this browser owns the guest collection.");
      const result = await post("attach", { confirmOwnership: true, choice });
      setPreview(result.preview ?? result);
      setDone(result.idempotent ? "This guest is already linked to the signed-in account." : "Guest collection linked to the signed-in account.");
      onLinked?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not attach this collection.");
    } finally { setBusy(false); }
  }

  return <section className="account-link">
    <h3>Optional account</h3>
    <p>Guest play does not need Google or any sign-in. Linking is optional and keeps this host collection with an account.</p>
    {status === "loading" ? <p>Checking sign-in…</p> : !signedIn ? (
      <p><a href="/login?callbackUrl=/">Sign in to link this guest</a></p>
    ) : <>
      <label className="account-confirm">
        <input type="checkbox" checked={confirm} onChange={e => { setConfirm(e.target.checked); setPreview(undefined); }}/>
        I own this browser&apos;s guest collection and want to attach it.
      </label>
      <button type="button" className="dark" disabled={!confirm || busy} onClick={loadPreview}>Preview collections</button>
      {preview && <div className="account-preview">
        <CollectionCard title="This guest" data={preview.guest}/>
        <CollectionCard title="Signed-in account" data={preview.account}/>
        {preview.bound ? <p>Already linked. Importing again leaves the account collection unchanged.</p>
          : preview.needsChoice ? <>
            <p>These collections differ. Names are labels only; pick one collection. They are never merged.</p>
            <button type="button" className="primary" disabled={busy} onClick={() => attach("guest")}>Keep guest collection</button>
            <button type="button" className="dark" disabled={busy} onClick={() => attach("account")}>Keep account collection</button>
          </> : <button type="button" className="primary" disabled={busy} onClick={() => attach()}>Attach this guest</button>}
      </div>}
      <label className="account-confirm">
        <input type="checkbox" checked={deleteConfirm} onChange={e => setDeleteConfirm(e.target.checked)}/>
        Delete this host&apos;s linked account collection. Guest keys and guest saves stay.
      </label>
      <button type="button" className="dark" disabled={!deleteConfirm || busy} onClick={deleteAccountCollection}>
        Delete linked account collection
      </button>
    </>}
    {error && <p role="alert">{error}</p>}
    {done && <p role="status">{done}</p>}
  </section>;
}
