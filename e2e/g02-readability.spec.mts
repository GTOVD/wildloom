import { expect, test, type Page } from "@playwright/test";
import {
  assertNoConsoleErrors, assertNoOpenDialog, searchWhileWalking, waitForStarter, watchPage,
} from "./helpers.mts";
import { readRuntime } from "./runtime.mts";

const FAMILIES = ["Ember", "Tide", "Bloom", "Volt", "Frost", "Stone", "Zephyr", "Umbra", "Lux", "Ferro"];
const LONG_NAME = "WWWWWWWWWWWWWWWWWW";

async function visible(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().isVisible().catch(() => false);
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "horizontal overflow").toBeLessThanOrEqual(1);
}

async function familyMarksHaveText(page: Page) {
  const marks = page.locator(".family-mark");
  await expect(marks.first()).toBeVisible();
  const count = await marks.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    const mark = marks.nth(i);
    await expect(mark.locator(".family-label")).not.toHaveText("");
    await expect(mark.locator("svg.family-glyph")).toHaveCount(1);
    const family = await mark.getAttribute("data-family");
    expect(FAMILIES).toContain(family);
  }
}

async function applyDeuteranopia(page: Page) {
  await page.evaluate(() => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.style.position = "absolute";
    svg.style.width = "0";
    svg.style.height = "0";
    svg.innerHTML = `<filter id="g02-deuteranopia"><feColorMatrix type="matrix" values="0.367 0.861 -0.228 0 0  0.280 0.673 0.047 0 0  -0.012 0.043 0.969 0 0  0 0 0 1 0"/></filter>`;
    document.body.appendChild(svg);
    document.documentElement.style.filter = "url(#g02-deuteranopia)";
  });
}

test("G02 family marks, colour deficiency, 320px, zoom, long names, live turns, keyboard", async ({ browser }) => {
  const runtime = readRuntime();
  expect(runtime.gamePort).not.toBe(2567);
  expect(runtime.webPort).not.toBe(3000);

  const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
  const page = await context.newPage();
  const errors = watchPage(page);

  try {
    await page.goto(runtime.webUrl);
    await waitForStarter(page, runtime.hostName);
    await familyMarksHaveText(page);
    await expect(page.locator(".status-mark").first()).toBeVisible();
    await noHorizontalOverflow(page);

    await applyDeuteranopia(page);
    await familyMarksHaveText(page);
    await expect(page.locator(".choice .family-label").first()).toBeVisible();

    await page.locator(".choice").first().focus();
    await page.keyboard.press("Enter");
    const confirm = page.getByRole("dialog", { name: "Confirm companion" });
    await expect(confirm).toBeVisible();
    await expect(confirm.locator(".family-mark")).toBeVisible();
    await page.getByLabel("Trainer name").fill(LONG_NAME);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(LONG_NAME)).toBeVisible();
    await noHorizontalOverflow(page);

    await page.getByRole("button", { name: "Journal" }).focus();
    await page.keyboard.press("Enter");
    const journal = page.getByRole("dialog", { name: "Field journal" });
    await expect(journal).toBeVisible();
    await expect(journal.locator(".family-legend .family-mark")).toHaveCount(10);
    for (const family of FAMILIES) {
      await expect(journal.locator(`.family-legend [data-family="${family}"] .family-label`)).toHaveText(family);
    }
    await expect(journal.locator(".family-legend .status-mark")).toHaveCount(5);
    await noHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await expect(journal).toHaveCount(0);
    await assertNoOpenDialog(page);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await expect(page.getByRole("button", { name: "Journal" })).toBeVisible();
    await expect(page.getByText(LONG_NAME)).toBeVisible();
    await page.getByRole("button", { name: "Journal" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Field journal" })).toBeVisible();
    await page.keyboard.press("Escape");
    await assertNoOpenDialog(page);

    await page.evaluate(() => { document.documentElement.style.zoom = "1"; });
    await page.setViewportSize({ width: 320, height: 640 });

    await searchWhileWalking(page, () => visible(page, "button:has-text('Meet ')"), 120_000);
    await expect(page.getByRole("button", { name: /^Meet / })).toBeVisible();
    await expect(page.locator(".nearby-wilds")).toBeVisible();
    await expect(page.locator(".nearby-wilds b").first()).not.toHaveText("");
    await expect(page.locator(".nearby-wilds .family-label").first()).not.toHaveText("");
    await familyMarksHaveText(page);
    await noHorizontalOverflow(page);
    await page.keyboard.press("e");
    await expect(page.getByRole("dialog", { name: "Simultaneous battle" })).toBeVisible();
    const battle = page.getByRole("dialog", { name: "Simultaneous battle" });
    await expect(battle).toBeVisible();
    const live = battle.locator("[aria-live='polite']");
    await expect(live).toHaveAttribute("aria-atomic", "true");
    await expect(live).toContainText(/Turn 1/);
    await expect(live).toContainText(/health/);
    await familyMarksHaveText(page);
    await expect(battle.locator("[role='meter']").first()).toBeVisible();
    await noHorizontalOverflow(page);

    await page.keyboard.press("1");
    await expect(live).toContainText(/Turn |Move locked|Waiting|Battle over/, { timeout: 15_000 });

    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const back = page.getByRole("button", { name: "Back to the wilds" });
      if (await back.isVisible().catch(() => false)) {
        await back.focus();
        await page.keyboard.press("Enter");
        break;
      }
      const strike = page.locator(".moves button").filter({ hasText: /^strike/ });
      if (await strike.isEnabled().catch(() => false)) await page.keyboard.press("1");
      await page.waitForTimeout(200);
    }
    await expect(page.getByRole("dialog", { name: "Simultaneous battle" })).toHaveCount(0);
    await assertNoOpenDialog(page);
    await assertNoConsoleErrors(errors);
  } finally {
    await context.close();
  }
});

async function collectionSize(page: Page): Promise<number> {
  await page.getByRole("button", { name: "Journal" }).focus();
  await page.keyboard.press("Enter");
  const journal = page.getByRole("dialog", { name: "Field journal" });
  await expect(journal).toBeVisible();
  const count = await journal.locator(".entry").count();
  await page.keyboard.press("Escape");
  await expect(journal).toHaveCount(0);
  return count;
}

async function finishBattleFromKeyboard(page: Page, custom: boolean): Promise<void> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const back = page.getByRole("button", { name: "Back to the wilds" });
    if (await back.isVisible().catch(() => false)) {
      await back.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog", { name: "Simultaneous battle" })).toHaveCount(0);
      return;
    }
    const strike = page.locator(".moves button").filter({ hasText: /^strike/ });
    if (await strike.isEnabled().catch(() => false)) {
      await page.keyboard.press("1");
      if (custom) {
        const menu = page.locator(".loadout-menu");
        if (await menu.isVisible().catch(() => false)) await page.keyboard.press("1");
      }
    }
    await page.waitForTimeout(200);
  }
  throw new Error("Battle did not reach a result.");
}

test("G02 nearby labels, custom loadout keys, and multi-creature switch", async ({ browser }) => {
  const runtime = readRuntime();
  expect(runtime.gamePort).not.toBe(2567);
  expect(runtime.webPort).not.toBe(3000);

  const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
  const page = await context.newPage();
  const errors = watchPage(page);

  try {
    await page.goto(runtime.webUrl);
    await waitForStarter(page, runtime.hostName);
    await page.locator(".choice").first().focus();
    await page.keyboard.press("Enter");
    await page.getByLabel("Trainer name").fill("G02Keys");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });

    await searchWhileWalking(page, () => visible(page, ".nearby-wilds"));
    await expect(page.locator(".nearby-wilds")).toBeVisible();
    await expect(page.locator(".nearby-wilds li").first()).toContainText(/Lv\./);
    await expect(page.locator(".nearby-wilds .family-label").first()).not.toHaveText("");
    await familyMarksHaveText(page);
    await noHorizontalOverflow(page);

    await page.getByRole("button", { name: "Journal" }).focus();
    await page.keyboard.press("Enter");
    const journal = page.getByRole("dialog", { name: "Field journal" });
    await expect(journal).toBeVisible();
    await journal.getByRole("button", { name: /Loadout ·/ }).first().focus();
    await page.keyboard.press("Enter");
    const loadout = page.getByRole("dialog", { name: "Creature loadout" });
    await expect(loadout).toBeVisible();
    await expect(loadout.getByText(/Keyboard: Tab through presets/)).toBeVisible();
    await loadout.getByRole("button", { name: "Custom loadout" }).focus();
    await page.keyboard.press("Enter");
    await loadout.getByRole("button", { name: "Add to loadout" }).focus();
    await page.keyboard.press("Enter");
    await loadout.getByLabel("Template").selectOption("expedition.guard.brace");
    await loadout.getByRole("button", { name: "Add to loadout" }).focus();
    await page.keyboard.press("Enter");
    await loadout.getByRole("button", { name: "Save loadout" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Creature loadout" })).toHaveCount(0);
    await expect(journal.getByRole("button", { name: /Loadout · custom/ })).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Escape");
    await expect(journal).toHaveCount(0);
    await assertNoOpenDialog(page);

    await searchWhileWalking(page, () => visible(page, "button:has-text('Meet ')"), 120_000);
    await page.keyboard.press("e");
    const battle = page.getByRole("dialog", { name: "Simultaneous battle" });
    await expect(battle).toBeVisible();
    const live = battle.locator("[aria-live='polite']");
    await expect(live).toContainText(/Turn 1/);
    await expect(live).toContainText(/health/);
    await expect(battle.getByText(/1 Strike menu, 2 Guard menu, 3 Status menu/)).toBeVisible();

    await page.keyboard.press("1");
    await expect(page.getByRole("group", { name: "strike abilities" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "strike abilities" })).toHaveCount(0);
    await page.keyboard.press("2");
    await expect(page.getByRole("group", { name: "guard abilities" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("3");
    await expect(page.getByRole("group", { name: "status abilities" })).toBeVisible();
    await page.keyboard.press("1");
    await expect(live).toContainText(/Turn |Move locked|Waiting|Battle over/, { timeout: 15_000 });
    await finishBattleFromKeyboard(page, true);
    await assertNoOpenDialog(page);

    const recruitUntil = Date.now() + 240_000;
    while (Date.now() < recruitUntil && await collectionSize(page) < 2) {
      await searchWhileWalking(page, () => visible(page, "button:has-text('Meet ')"), 120_000);
      await page.keyboard.press("e");
      await expect(page.getByRole("dialog", { name: "Simultaneous battle" })).toBeVisible();
      await finishBattleFromKeyboard(page, true);
    }
    expect(await collectionSize(page)).toBeGreaterThan(1);

    await searchWhileWalking(page, () => visible(page, "button:has-text('Meet ')"), 120_000);
    await page.keyboard.press("e");
    await expect(page.getByRole("dialog", { name: "Simultaneous battle" })).toBeVisible();
    const switchBattle = page.getByRole("dialog", { name: "Simultaneous battle" });
    await expect(switchBattle.locator(".moves button").filter({ hasText: /^switch/ })).toBeEnabled();
    await page.keyboard.press("4");
    const picker = page.getByRole("group", { name: "Switch to a bench ally" });
    await expect(picker).toBeVisible();
    await expect(picker.locator("button[aria-keyshortcuts]").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await page.keyboard.press("4");
    await expect(picker).toBeVisible();
    await page.keyboard.press("1");
    await expect(switchBattle.locator("[aria-live='polite']")).toContainText(/Turn |Move locked|Waiting|Battle over/, { timeout: 15_000 });
    await finishBattleFromKeyboard(page, true);
    await assertNoOpenDialog(page);
    await assertNoConsoleErrors(errors);
  } finally {
    await context.close();
  }
});
