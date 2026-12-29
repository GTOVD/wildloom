import { expect, test, type Page } from "@playwright/test";
import {
  assertJoined, assertNoConsoleErrors, assertNoHorizontalOverflow, assertNoOpenDialog,
  canvasMetrics, capturedPointerIds, clearWalks, closeTrackedSockets, enterWilds,
  installBrowserProbes, losePointerCapture, recentWalks, watchPage,
} from "./helpers.mts";
import { readRuntime } from "./runtime.mts";

const DESKTOP = new Set(["chromium", "firefox", "webkit"]);
const HIDPI = new Set(["chromium-hidpi"]);
const PHONE = new Set(["phone-portrait", "phone-landscape"]);
const TOUCH = new Set(["chromium", "chromium-hidpi", "phone-portrait", "phone-landscape"]);
const OFFLINE = new Set(["chromium", "firefox", "webkit", "phone-portrait"]);

test.beforeEach(async ({ page }) => {
  await installBrowserProbes(page);
});

async function resumeIfPrompted(page: Page): Promise<void> {
  const connect = page.getByRole("button", { name: "Connect" });
  if (await connect.isVisible().catch(() => false)) await connect.click();
}

test("G06 high DPI keeps a sharp world canvas and playable HUD", async ({ page }, testInfo) => {
  test.skip(!HIDPI.has(testInfo.project.name), "High DPI project only.");
  const runtime = readRuntime();
  const errors = watchPage(page);
  await enterWilds(page, runtime.webUrl, runtime.hostName, "G06HiDPI");
  const metrics = await canvasMetrics(page);
  expect(metrics.dpr).toBeGreaterThanOrEqual(2);
  const scale = Math.min(2, metrics.dpr);
  expect(metrics.bufferWidth).toBe(Math.round(metrics.cssWidth * scale));
  expect(metrics.bufferHeight).toBe(Math.round(metrics.cssHeight * scale));
  await expect(page.getByRole("button", { name: "Journal" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Swim/ })).toBeVisible();
  await assertJoined(page, runtime.hostName);
  await assertNoOpenDialog(page);
  await assertNoHorizontalOverflow(page);
  await assertNoConsoleErrors(errors);
});

test("G06 phone layout keeps starter, journal, and controls usable", async ({ page }, testInfo) => {
  test.skip(!PHONE.has(testInfo.project.name), "Phone projects only.");
  const runtime = readRuntime();
  const errors = watchPage(page);
  const viewport = page.viewportSize();
  expect(viewport).toBeTruthy();
  if (testInfo.project.name === "phone-portrait") {
    expect(viewport!.width).toBe(390);
    expect(viewport!.height).toBe(844);
  } else {
    expect(viewport!.width).toBe(844);
    expect(viewport!.height).toBe(390);
  }

  await page.goto(runtime.webUrl);
  await expect(page.getByRole("heading", { name: "Choose your companion" })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator(".choice")).toHaveCount(3);
  await assertNoHorizontalOverflow(page);

  const trainer = testInfo.project.name === "phone-portrait" ? "G06Port" : "G06Land";
  await enterWilds(page, runtime.webUrl, runtime.hostName, trainer);
  await expect(page.getByRole("button", { name: "Journal" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Swim/ })).toBeVisible();
  await expect(page.locator("canvas.world")).toBeVisible();
  await assertNoHorizontalOverflow(page);

  await page.getByRole("button", { name: "Journal" }).click();
  await expect(page.getByRole("dialog", { name: "Field journal" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await assertNoOpenDialog(page);
  await assertJoined(page, runtime.hostName);
  await assertNoConsoleErrors(errors);
});

test("G06 pointer capture loss stops held movement", async ({ page }, testInfo) => {
  test.skip(!TOUCH.has(testInfo.project.name), "Pointer-capture projects only.");
  const runtime = readRuntime();
  const errors = watchPage(page);
  const trainer = `G06Touch${testInfo.project.name.slice(0, 4)}`;
  await enterWilds(page, runtime.webUrl, runtime.hostName, trainer.slice(0, 18));

  const canvas = page.locator("canvas.world");
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  const x = box!.x + box!.width * 0.82;
  const y = box!.y + box!.height * 0.5;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect.poll(async () => (await recentWalks(page)).some(walk => walk.x || walk.y), { timeout: 5_000 }).toBe(true);
  expect(await capturedPointerIds(page), "Canvas should capture the steering pointer.").not.toEqual([]);

  await losePointerCapture(page);
  expect(await capturedPointerIds(page)).toEqual([]);
  await page.mouse.up();

  await clearWalks(page);
  await page.waitForTimeout(450);
  const held = (await recentWalks(page)).filter(walk => walk.x || walk.y);
  expect(held, "Capture loss should stop walk intents.").toEqual([]);

  await page.keyboard.down("d");
  await expect.poll(async () => (await recentWalks(page)).some(walk => walk.x > 0), { timeout: 5_000 }).toBe(true);
  await page.keyboard.up("d");
  await assertNoOpenDialog(page);
  await assertNoConsoleErrors(errors);
});

test("G06 offline drop resumes the same guest", async ({ page, context }, testInfo) => {
  test.skip(!OFFLINE.has(testInfo.project.name), "Resume projects only.");
  const runtime = readRuntime();
  const errors = watchPage(page);
  const trainer = `G06Re${testInfo.project.name.replace(/[^a-z]/gi, "").slice(0, 8)}`.slice(0, 18);
  await enterWilds(page, runtime.webUrl, runtime.hostName, trainer);
  await expect(page.getByText(trainer)).toBeVisible();

  await context.setOffline(true);
  await closeTrackedSockets(page);
  await expect.poll(async () => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.waitForTimeout(1_200);
  await context.setOffline(false);
  await expect.poll(async () => page.evaluate(() => navigator.onLine)).toBe(true);

  await resumeIfPrompted(page);
  await expect(page.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(trainer)).toBeVisible();
  await expect(page.locator("main.expedition [role='alert']")).toHaveCount(0);
  await assertJoined(page, runtime.hostName);
  await assertNoOpenDialog(page);

  await clearWalks(page);
  await page.keyboard.down("a");
  await expect.poll(async () => (await recentWalks(page)).some(walk => walk.x < 0), { timeout: 5_000 }).toBe(true);
  await page.keyboard.up("a");

  await page.reload();
  await expect(page.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(trainer)).toBeVisible();
  await assertNoOpenDialog(page);
  const unexpected = errors.filter(error =>
    !/ERR_INTERNET_DISCONNECTED|ClientFetchError|\/api\/auth\/session|Failed to fetch|can['\u2019]t establish a connection to the server|NS_ERROR_|NetworkError/i.test(error),
  );
  await assertNoConsoleErrors(unexpected);
});

test("G06 desktop smoke still rolls and confirms", async ({ page }, testInfo) => {
  test.skip(!DESKTOP.has(testInfo.project.name), "Desktop browsers only.");
  const runtime = readRuntime();
  const errors = watchPage(page);
  const trainer = `G06${testInfo.project.name}`.slice(0, 18);
  await enterWilds(page, runtime.webUrl, runtime.hostName, trainer);
  await expect(page.getByText(trainer)).toBeVisible();
  await assertJoined(page, runtime.hostName);
  await assertNoOpenDialog(page);
  await assertNoConsoleErrors(errors);
});
