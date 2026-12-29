// Classic Auth.js / Prisma account deletion. Guest Expedition does not use this
// store and does not need DATABASE_URL. Remaining copies can survive in backups,
// Google's OAuth grant, and opponent match-history rows.
import { prisma } from "@wildloom/db";

export type ClassicAccountDeleteResult = {
  deleted: boolean;
};

export async function deleteClassicAccount(userId: string): Promise<ClassicAccountDeleteResult> {
  if (!userId) return { deleted: false };
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true },
  });
  if (!user) return { deleted: false };

  await prisma.$transaction(async (tx) => {
    await tx.battleLog.updateMany({
      where: { attackerId: userId },
      data: { attackerId: null },
    });
    await tx.battleLog.updateMany({
      where: { defenderId: userId },
      data: { defenderId: null },
    });
    await tx.worldSession.updateMany({
      where: { hostUserId: userId },
      data: { hostUserId: null },
    });
    await tx.ladderRating.deleteMany({ where: { playerId: userId } });
    await tx.ratingMatchResult.deleteMany({ where: { playerId: userId } });
    if (user.email) {
      await tx.verificationToken.deleteMany({ where: { identifier: user.email } });
    }
    await tx.user.delete({ where: { id: userId } });
  });

  return { deleted: true };
}

export function expeditionHttpOrigin(
  raw = process.env.NEXT_PUBLIC_EXPEDITION_URL || process.env.NEXT_PUBLIC_COLYSEUS_URL || "ws://localhost:2567",
): string {
  const url = new URL(raw);
  url.protocol = url.protocol === "wss:" || url.protocol === "https:" ? "https:" : "http:";
  return url.origin;
}
