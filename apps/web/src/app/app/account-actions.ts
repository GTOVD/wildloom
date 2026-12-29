"use server";

import { auth, signOut } from "@/lib/auth";
import { deleteClassicAccount, expeditionHttpOrigin } from "@/lib/deleteAccount";
import { env } from "@/lib/env";
import { signHandoff } from "@/lib/handoff";

function userIdOf(session: { user?: { id?: string } | null } | null): string | undefined {
  const id = session?.user && "id" in session.user ? session.user.id : undefined;
  return typeof id === "string" && id ? id : undefined;
}

async function deleteExpeditionAccountCollection(userId: string): Promise<boolean> {
  try {
    const token = signHandoff(env.authSecret, userId);
    const res = await fetch(`${expeditionHttpOrigin()}/expedition/account/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoff: token, confirm: true }),
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteClassicAccountAction(formData: FormData): Promise<void> {
  const session = await auth();
  const userId = userIdOf(session);
  if (!userId) {
    throw new Error("Sign in to delete this classic account.");
  }
  if (formData.get("confirm") !== "yes") {
    throw new Error("Confirm deletion of this classic account.");
  }

  await deleteExpeditionAccountCollection(userId);
  await deleteClassicAccount(userId);
  await signOut({ redirectTo: "/privacy" });
}
