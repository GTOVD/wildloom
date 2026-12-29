import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertJoined, assertNoConsoleErrors, assertNoOpenDialog, enterWilds, waitForStarter, watchPage,
} from "./helpers.mts";
import { readRuntime } from "./runtime.mts";

function guestSlot(gameUrl: string): string {
  return `wildloom.guest.${gameUrl}/expedition`;
}

function guestSavePath(directory: string, guestKey: string): string {
  const digest = createHash("sha256").update(guestKey).digest("hex");
  return join(directory, `${digest}.json`);
}

function assertIsolatedRuntime(): ReturnType<typeof readRuntime> {
  const runtime = readRuntime();
  expect(runtime.gamePort).not.toBe(2567);
  expect(runtime.webPort).not.toBe(3000);
  expect(runtime.webUrl).not.toMatch(/:3000(?:\/|$)/);
  expect(runtime.gameUrl).not.toMatch(/:2567(?:\/|$)/);
  expect(runtime.seed).toBe("g05-browser");
  expect(runtime.saves.replaceAll("\\", "/")).toMatch(/wildloom-g05-saves-/);
  expect(runtime.saves.replaceAll("\\", "/")).not.toMatch(/apps\/gameserver\/data\/expedition/);
  return runtime;
}

async function openJournal(page: Page) {
  await page.getByRole("button", { name: "Journal", exact: true }).click();
  const journal = page.getByRole("dialog", { name: "Field journal" });
  await expect(journal).toBeVisible();
  return journal;
}

test("journal shows marks, wetness lab, ecology notebook, loadout, training, and privacy", async ({ page }) => {
  const runtime = assertIsolatedRuntime();
  const errors = watchPage(page);

  await page.goto(runtime.webUrl);
  await waitForStarter(page, runtime.hostName);
  const privacy = page.getByRole("link", { name: "Privacy" });
  await expect(privacy).toBeVisible();
  await expect(privacy).toHaveAttribute("href", "/privacy");
  await privacy.click();
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  await expect(page.getByText(/How to delete a guest/)).toBeVisible();
  await page.getByRole("link", { name: "Back to the game" }).click();
  await waitForStarter(page, runtime.hostName);

  await enterWilds(page, runtime.webUrl, runtime.hostName, "MarksE2E");
  await expect(page.getByRole("link", { name: "Privacy" })).toHaveCount(0);

  const journal = await openJournal(page);
  const marks = journal.getByRole("region", { name: "Earned marks" });
  await expect(marks).toBeVisible();
  await expect(marks.getByRole("heading", { name: /Marks · \d+/ })).toBeVisible();
  await expect(marks.getByText(/Marks are earned from play/)).toBeVisible();
  await expect(marks.getByRole("heading", { name: "Buy a cosmetic" })).toBeVisible();

  const wetness = journal.locator("details.lab").filter({
    has: page.locator("summary", { hasText: "Wetness lab · Ion-rich water and Volt" }),
  });
  await expect(wetness.locator("summary")).toHaveText(/Wetness lab · Ion-rich water and Volt/);
  await wetness.locator("summary").click();
  await expect(wetness.getByText(/Prediction\./)).toBeVisible();
  await expect(wetness.getByText(/This journal example stays outside live hunts/)).toBeVisible();
  await expect(wetness.getByLabel("Attacker")).toBeVisible();
  await wetness.getByLabel("Water").selectOption("pure");
  await expect(wetness.getByText(/Volt transfer ×1\.000/)).toBeVisible();

  await journal.getByRole("button", { name: "Ecology notebook" }).click();
  const notebook = page.getByRole("dialog", { name: "Ecology notebook" });
  await expect(notebook).toBeVisible();
  await expect(notebook.getByRole("heading", { name: "Ecology notebook" })).toBeVisible();
  await expect(notebook.getByText(/Observation prompts for all ten regions/)).toBeVisible();
  await expect(notebook.locator(".ecology-entry")).toHaveCount(10);
  await expect(notebook.getByText(/\d+ of 10 region notes recorded/)).toBeVisible();
  await expect(notebook.locator(".ecology-entry[open]")).toHaveCount(1);
  await expect(notebook.locator(".ecology-entry[open]").getByText(/Assumptions\./)).toBeVisible();
  await expect(notebook.locator("summary").filter({ hasText: /locked/ }).first()).toBeVisible();
  await notebook.getByRole("button", { name: "Back to journal" }).click();
  await expect(page.getByRole("dialog", { name: "Field journal" })).toBeVisible();

  await journal.getByRole("button", { name: /Loadout ·/ }).first().click();
  const loadout = page.getByRole("dialog", { name: "Creature loadout" });
  await expect(loadout).toBeVisible();
  await expect(loadout.getByRole("heading", { name: /Loadout ·/ })).toBeVisible();
  await expect(loadout.getByRole("button", { name: "Beginner preset" })).toBeVisible();
  await loadout.getByRole("button", { name: "Back to journal" }).click();
  await expect(page.getByRole("dialog", { name: "Field journal" })).toBeVisible();

  await journal.getByRole("button", { name: /Training ·/ }).first().click();
  const training = page.getByRole("dialog", { name: "Creature training" });
  await expect(training).toBeVisible();
  await expect(training.getByRole("heading", { name: /Training ·/ })).toBeVisible();
  await expect(training.getByRole("table")).toBeVisible();
  await expect(training.getByText(/Remaining points:/)).toBeVisible();
  await training.getByRole("button", { name: "Back to journal" }).click();
  await expect(page.getByRole("dialog", { name: "Field journal" })).toBeVisible();

  await page.getByRole("button", { name: "Close" }).click();
  await assertNoOpenDialog(page);
  await assertJoined(page, runtime.hostName);

  await page.locator("button.server").click();
  const server = page.getByRole("dialog", { name: "Join server" });
  await expect(server).toBeVisible();
  await expect(server.getByRole("heading", { name: "Privacy and deletion" })).toBeVisible();
  const notice = server.getByRole("link", { name: "Privacy notice" });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("href", "/privacy");
  await expect(server.getByRole("button", { name: "Delete this guest save" })).toBeVisible();

  await assertNoConsoleErrors(errors);
});

test("journal Dual lab keeps Tide vs Bloom/Frost at 0.8 and the closed vote panel stays L5", async ({ page }) => {
  const runtime = assertIsolatedRuntime();
  const errors = watchPage(page);

  await enterWilds(page, runtime.webUrl, runtime.hostName, "DualVote");
  const journal = await openJournal(page);

  const dual = journal.locator("details.lab").filter({
    has: page.locator("summary", { hasText: "Dual lab · Geometric-mean affinities" }),
  });
  await expect(dual.locator("summary")).toHaveText(/Dual lab · Geometric-mean affinities/);
  await dual.locator("summary").click();
  await dual.getByRole("button", { name: "Show Tide vs Bloom/Frost" }).click();
  const dualSelects = dual.locator("select");
  await expect(dualSelects).toHaveCount(4);
  await dualSelects.nth(0).selectOption("AQ");
  await dualSelects.nth(1).selectOption("");
  await dualSelects.nth(2).selectOption("FL");
  await dualSelects.nth(3).selectOption("CY");
  await expect(dual.getByText(/Tide vs Bloom\/Frost uses dual multiplier 0\.80, not the unrestricted product 0\.64/)).toBeVisible();
  await expect(dual.getByText("Tide → Bloom/Frost")).toBeVisible();
  await expect(dual.getByText(/Live primary ×0\.800 · Dual trial ×0\.800/)).toBeVisible();
  await expect(dual.getByText(/Unrestricted product ×0\.640/)).toBeVisible();
  await expect(dual.getByText(/Double resistance stays restricted/)).toBeVisible();
  await expect(dual.getByText(/Dual trial ×0\.640/)).toHaveCount(0);
  await expect(dual.getByText(/This journal example stays outside live hunts/)).toBeVisible();

  const field = journal.locator("details.lab").filter({
    has: page.locator("summary", { hasText: "Field lab · Test a matchup" }),
  });
  await expect(field.locator("summary")).toHaveText(/Field lab · Test a matchup/);
  await field.locator("summary").click();
  await field.getByLabel("Attacker").selectOption("AQ");
  await field.getByLabel("Defender").selectOption("FL");
  await expect(field.getByText(/Tide → Bloom ×0\.8/)).toBeVisible();
  await expect(field.getByText(/Bloom resists/)).toBeVisible();
  await expect(field.getByLabel("Defender secondary")).toHaveCount(0);
  await expect(field.getByText(/Dual trial/)).toHaveCount(0);

  const vote = journal.getByRole("region", { name: "Closed level-cap vote" });
  await expect(vote.getByRole("heading", { name: "Level-cap vote" })).toBeVisible();
  await expect(vote.getByText(/The vote is closed\. Ballots stay closed while ranked is off/)).toBeVisible();
  await expect(vote.getByText("Live friendly duels stay at level 5.", { exact: true })).toBeVisible();
  await expect(vote.getByText(/Open Arena is available/)).toBeVisible();
  await expect(vote.getByRole("alert")).toHaveCount(0);
  await expect(vote.getByRole("button")).toHaveCount(0);

  await page.getByRole("button", { name: "Close" }).click();
  await assertNoOpenDialog(page);
  await expect(page.getByRole("button", { name: "Open Arena" })).toBeVisible();
  await assertJoined(page, runtime.hostName);
  await assertNoConsoleErrors(errors);
});

test("journal Heat lab deposits equal energy and iron warms more than water", async ({ page }) => {
  const runtime = assertIsolatedRuntime();
  const errors = watchPage(page);

  await enterWilds(page, runtime.webUrl, runtime.hostName, "HeatLab");
  const journal = await openJournal(page);

  const heat = journal.locator("details.lab").filter({
    has: page.locator("summary", { hasText: "Heat lab · Equal energy, two masses" }),
  });
  await expect(heat.locator("summary")).toHaveText(/Heat lab · Equal energy, two masses/);
  await heat.locator("summary").click();
  await expect(heat.getByText(/Deposit the same energy into two samples/)).toBeVisible();
  await expect(heat.getByText(/The warmer sample is the one with the smaller heat capacity/)).toBeVisible();
  await expect(heat.getByLabel(/Deposited energy · 4184 J/)).toBeVisible();
  await expect(heat.getByLabel("Sample A")).toHaveValue("water");
  await expect(heat.getByLabel("Sample B")).toHaveValue("iron");
  await expect(heat.getByLabel(/Mass A · 1\.00 kg/)).toBeVisible();
  await expect(heat.getByLabel(/Mass B · 1\.00 kg/)).toBeVisible();
  await expect(heat.getByText(/A · Water/)).toBeVisible();
  await expect(heat.getByText(/C = 4184\.0 J\/K · ΔT = 1\.000 K/)).toBeVisible();
  await expect(heat.getByText(/B · Iron/)).toBeVisible();
  await expect(heat.getByText(/C = 449\.0 J\/K · ΔT = 9\.318 K/)).toBeVisible();
  await expect(heat.getByText(/C = m c\. ΔT = Q \/ C\. Both samples receive Q = 4184 J/)).toBeVisible();
  await expect(heat.getByText(/Start temperature is 293\.15 K/)).toBeVisible();
  await expect(heat.getByText(/Fantasy HP is not joules/)).toBeVisible();
  await expect(heat.getByText(/This journal example stays outside live battles and the wetness lab/)).toBeVisible();

  await heat.getByLabel(/Mass A/).fill("2");
  await expect(heat.getByLabel(/Mass A · 2\.00 kg/)).toBeVisible();
  await expect(heat.getByLabel(/Deposited energy · 4184 J/)).toBeVisible();
  await expect(heat.getByText(/A · Water/)).toBeVisible();
  await expect(heat.getByText(/C = 8368\.0 J\/K · ΔT = 0\.500 K/)).toBeVisible();
  await expect(heat.getByText(/B · Iron/)).toBeVisible();
  await expect(heat.getByText(/C = 449\.0 J\/K · ΔT = 9\.318 K/)).toBeVisible();
  await expect(heat.getByText(/C = m c\. ΔT = Q \/ C\. Both samples receive Q = 4184 J/)).toBeVisible();

  await heat.getByLabel(/Mass A/).fill("1");
  await heat.getByLabel("Sample B").selectOption("water");
  await expect(heat.getByLabel("Sample A")).toHaveValue("water");
  await expect(heat.getByLabel("Sample B")).toHaveValue("water");
  await expect(heat.getByLabel(/Mass A · 1\.00 kg/)).toBeVisible();
  await expect(heat.getByLabel(/Mass B · 1\.00 kg/)).toBeVisible();
  await expect(heat.getByText(/A · Water/)).toBeVisible();
  await expect(heat.getByText(/B · Water/)).toBeVisible();
  await expect(heat.getByText(/C = 4184\.0 J\/K · ΔT = 1\.000 K/)).toHaveCount(2);
  await expect(heat.getByText(/C = 449\.0 J\/K · ΔT = 9\.318 K/)).toHaveCount(0);
  await expect(heat.getByText(/C = m c\. ΔT = Q \/ C\. Both samples receive Q = 4184 J/)).toBeVisible();

  await page.getByRole("button", { name: "Close" }).click();
  await assertNoOpenDialog(page);
  await assertJoined(page, runtime.hostName);
  await assertNoConsoleErrors(errors);
});

test("guest can confirm privacy deletion on the isolated host", async ({ page }) => {
  const runtime = assertIsolatedRuntime();
  const errors = watchPage(page);

  await enterWilds(page, runtime.webUrl, runtime.hostName, "GuestDel");
  const slot = guestSlot(runtime.gameUrl);
  const guestKey = await page.evaluate(key => localStorage.getItem(key), slot);
  expect(guestKey).toMatch(/^[0-9a-f]{64}$/);
  const savePath = guestSavePath(runtime.saves, guestKey!);
  expect(existsSync(savePath)).toBe(true);

  await page.locator("button.server").click();
  const server = page.getByRole("dialog", { name: "Join server" });
  await expect(server.getByRole("heading", { name: "Privacy and deletion" })).toBeVisible();
  await server.getByRole("button", { name: "Delete this guest save" }).click();
  await expect(server.getByRole("button", { name: "Permanently delete? Click to confirm" })).toBeVisible();
  await server.getByRole("button", { name: "Permanently delete? Click to confirm" }).click();

  await waitForStarter(page, runtime.hostName);
  await expect(page.getByRole("link", { name: "Privacy" })).toBeVisible();
  await expect.poll(() => existsSync(savePath)).toBe(false);
  const nextKey = await page.evaluate(key => localStorage.getItem(key), slot);
  expect(nextKey).toMatch(/^[0-9a-f]{64}$/);
  expect(nextKey).not.toBe(guestKey);
  await assertNoConsoleErrors(errors);
});
