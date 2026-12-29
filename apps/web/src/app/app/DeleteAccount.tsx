"use client";

import { useState } from "react";

import { deleteClassicAccountAction } from "./account-actions";

export function DeleteAccount() {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <details className="relative text-xs text-wild-parch/70">
      <summary className="cursor-pointer rounded border border-wild-parch/20 px-3 py-1 hover:bg-wild-parch/10">
        Delete account
      </summary>
      <form
        className="absolute right-0 z-10 mt-2 w-72 rounded border border-wild-parch/20 bg-wild-ink p-3 shadow-xl"
        action={async (formData) => {
          setBusy(true);
          setError("");
          try {
            await deleteClassicAccountAction(formData);
          } catch (err) {
            if (typeof err === "object" && err && "digest" in err) throw err;
            setError(err instanceof Error ? err.message : "Could not delete this classic account.");
            setBusy(false);
          }
        }}
      >
        <p className="text-wild-parch/80">
          This deletes the signed-in Auth.js / Prisma account, sessions, and
          classic creatures. Guest Expedition keys stay in this browser.
          Host backups can still hold copies until the operator removes them.
        </p>
        <label className="mt-2 flex items-start gap-2">
          <input
            type="checkbox"
            name="confirm"
            value="yes"
            checked={confirm}
            onChange={(event) => setConfirm(event.target.checked)}
          />
          <span>I understand this classic account deletion is permanent on the live database.</span>
        </label>
        <button
          type="submit"
          disabled={!confirm || busy}
          className="mt-3 rounded border border-wild-parch/20 px-3 py-1 hover:bg-wild-parch/10 disabled:opacity-40"
        >
          {busy ? "Deleting…" : "Permanently delete account"}
        </button>
        {error ? <p className="mt-2 text-red-300" role="alert">{error}</p> : null}
      </form>
    </details>
  );
}
