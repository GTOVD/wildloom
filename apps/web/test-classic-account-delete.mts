// Classic Auth.js / Prisma deletion. Uses a throwaway user; guest play is untouched.
import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "@wildloom/db";
import { deleteClassicAccount } from "./src/lib/deleteAccount.ts";

const EMAIL = `privacy-delete-${Date.now()}@wildloom.local`;

test("classic account deletion removes the Prisma user and owned creatures", async (t) => {
  t.after(async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    await prisma.$disconnect();
  });

  const user = await prisma.user.create({
    data: { email: EMAIL, displayName: "Privacy Delete" },
  });
  await prisma.creature.create({
    data: {
      ownerUserId: user.id,
      speciesId: "sprout",
      payload: { test: true },
    },
  });
  await prisma.session.create({
    data: {
      sessionToken: `privacy-delete-${user.id}`,
      userId: user.id,
      expires: new Date(Date.now() + 60_000),
    },
  });

  const result = await deleteClassicAccount(user.id);
  assert.equal(result.deleted, true);
  assert.equal(await prisma.user.findUnique({ where: { id: user.id } }), null);
  assert.equal(await prisma.creature.count({ where: { ownerUserId: user.id } }), 0);
  assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);

  const again = await deleteClassicAccount(user.id);
  assert.equal(again.deleted, false);
});
