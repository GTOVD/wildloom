import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { HANDOFF_TTL_MS, signHandoff } from "@/lib/handoff";

export const dynamic = "force-dynamic";

function userIdOf(session: { user?: { id?: string } | null } | null): string | undefined {
  const id = session?.user && "id" in session.user ? session.user.id : undefined;
  return typeof id === "string" && id ? id : undefined;
}

/** Signed server-issued handoff. Requires an Auth.js session. Guest play does not. */
export async function GET() {
  const session = await auth();
  const userId = userIdOf(session);
  if (!userId) {
    return Response.json({ error: "Sign in to link an account." }, { status: 401 });
  }
  try {
    const token = signHandoff(env.authSecret, userId);
    return Response.json({
      token,
      expiresInMs: HANDOFF_TTL_MS,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Could not issue an account handoff." }, { status: 500 });
  }
}
