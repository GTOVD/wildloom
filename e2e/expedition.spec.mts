import { readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  assertJoined, assertNoConsoleErrors, assertNoOpenDialog,
  closeForDuel, finishBattle, meetNearbyWild, returnToLand, rollAndConfirm, swimAcrossShore, waitForStarter, watchPage,
} from "./helpers.mts";
import { readRuntime } from "./runtime.mts";

test.describe.configure({ mode: "serial" });

test("G05 first roll, confirm, reload, wild fight, swim, and duel", async ({ browser }) => {
  const runtime = readRuntime();
  expect(runtime.gamePort).not.toBe(2567);
  expect(runtime.webPort).not.toBe(3000);
  expect(runtime.seed).toBe("g05-browser");
  expect(runtime.saves.replaceAll("\\", "/")).toMatch(/wildloom-g05-saves-/);
  expect(runtime.saves.replaceAll("\\", "/")).not.toMatch(/apps\/gameserver\/data\/expedition/);

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const errorsA = watchPage(pageA);
  const errorsB = watchPage(pageB);

  try {
    await pageA.goto(runtime.webUrl);
    await waitForStarter(pageA, runtime.hostName);
    const companion = await rollAndConfirm(pageA, "G05Scout");
    expect(companion.length).toBeGreaterThan(0);
    expect(readdirSync(runtime.saves).some(name => name.endsWith(".json"))).toBe(true);

    await pageA.reload();
    await expect(pageA.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
    await expect(pageA.getByText("G05Scout")).toBeVisible();
    await assertJoined(pageA, runtime.hostName);
    await assertNoOpenDialog(pageA);

    await meetNearbyWild(pageA);
    await finishBattle(pageA);
    await expect(pageA.getByRole("button", { name: "Journal" })).toBeVisible();

    await swimAcrossShore(pageA);
    await expect(pageA.locator("button").filter({ hasText: /^Swimming/ })).toBeVisible();
    await assertNoOpenDialog(pageA);
    await returnToLand(pageA);

    await pageA.reload();
    await expect(pageA.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
    await assertNoOpenDialog(pageA);

    await pageB.goto(runtime.webUrl);
    await waitForStarter(pageB, runtime.hostName);
    await rollAndConfirm(pageB, "G05Rival");
    await expect(pageA.getByRole("button", { name: /G05 Browser · 2/ })).toBeVisible({ timeout: 15_000 });

    await closeForDuel(pageA, pageB);
    await pageA.locator("button").filter({ hasText: /^Duel / }).click();
    await expect(pageB.getByRole("button", { name: "Accept" })).toBeVisible({ timeout: 10_000 });
    await pageB.getByRole("button", { name: "Accept" }).click();
    await expect(pageA.getByRole("button", { name: "Lock team" })).toBeVisible({ timeout: 10_000 });
    await expect(pageB.getByRole("button", { name: "Lock team" })).toBeVisible({ timeout: 10_000 });
    await pageA.getByRole("button", { name: "Lock team" }).click();
    await pageB.getByRole("button", { name: "Lock team" }).click();

    await Promise.all([finishBattle(pageA), finishBattle(pageB)]);
    await assertNoOpenDialog(pageA);
    await assertNoOpenDialog(pageB);
    await expect(pageA.getByRole("button", { name: "Journal" })).toBeVisible();
    await expect(pageB.getByRole("button", { name: "Journal" })).toBeVisible();

    await assertNoConsoleErrors(errorsA);
    await assertNoConsoleErrors(errorsB);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
