import { expect, type Page } from "@playwright/test";

const IGNORED_CONSOLE = [
  /Download the React DevTools/i,
  /favicon\.ico/i,
  /Warning: Prop `%s` did not match/,
  /Warning: Prop `[^`]+` did not match/,
  /Warning: Text content did not match/,
  /Warning: Expected server HTML to contain/,
];

export function watchPage(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text();
    const location = message.location().url;
    if (IGNORED_CONSOLE.some(pattern => pattern.test(text) || pattern.test(location))) return;
    errors.push(`console: ${text}${location ? ` (${location})` : ""}`);
  });
  page.on("response", response => {
    const url = response.url();
    if (response.status() >= 500) errors.push(`http ${response.status()}: ${url}`);
    if (response.status() === 404 && !/favicon\.ico/i.test(url)) errors.push(`http 404: ${url}`);
  });
  return errors;
}

export async function assertNoConsoleErrors(errors: string[]): Promise<void> {
  expect(errors, errors.join("\n")).toEqual([]);
}

export async function openDialogs(page: Page) {
  return page.locator("dialog[open]");
}

export async function assertNoOpenDialog(page: Page): Promise<void> {
  await expect(await openDialogs(page)).toHaveCount(0);
}

export async function assertJoined(page: Page, hostName: string): Promise<void> {
  await expect(page.locator("main.expedition [role='alert']")).toHaveCount(0);
  await expect(page.getByRole("button", { name: new RegExp(hostName) })).toBeVisible();
}

export async function waitForStarter(page: Page, hostName: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Choose your companion" })).toBeVisible({ timeout: 45_000 });
  await assertJoined(page, hostName);
  await expect(page.locator(".choice")).toHaveCount(3);
}

export async function rollAndConfirm(page: Page, trainer: string): Promise<string> {
  await page.getByRole("button", { name: "Roll three more" }).click();
  await expect(page.getByRole("button", { name: "Roll three more" })).toBeEnabled();
  await expect(page.locator(".choice")).toHaveCount(3);
  const first = page.locator(".choice").first();
  const companion = (await first.locator("strong").innerText()).trim();
  await first.click();
  const confirm = page.getByRole("dialog", { name: "Confirm companion" });
  await expect(confirm).toBeVisible();
  await page.getByLabel("Trainer name").fill(trainer);
  await page.getByRole("button", { name: /Enter the wilds/ }).click();
  await expect(page.getByRole("button", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(trainer)).toBeVisible();
  await assertNoOpenDialog(page);
  return companion;
}

async function visible(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().isVisible().catch(() => false);
}

export async function searchWhileWalking(
  page: Page,
  found: () => Promise<boolean>,
  timeoutMs = 50_000,
): Promise<void> {
  const canvas = page.locator("canvas.world");
  if (await canvas.isVisible().catch(() => false)) await canvas.focus().catch(() => {});
  const dirs = ["d", "s", "a", "w"] as const;
  const start = Date.now();
  let stride = 1;
  while (Date.now() - start < timeoutMs) {
    if (await found()) return;
    for (const dir of dirs) {
      await page.keyboard.down(dir);
      const until = Date.now() + stride * 400;
      try {
        while (Date.now() < until) {
          if (await found()) return;
          await page.waitForTimeout(80);
        }
      } finally {
        await page.keyboard.up(dir);
        await releaseWalkKeys(page);
      }
      if (await found()) return;
      await page.waitForTimeout(40);
    }
    stride += 1;
  }
  throw new Error("Walk search timed out.");
}

export async function meetNearbyWild(page: Page): Promise<void> {
  const meet = page.locator("button").filter({ hasText: /^Meet / });
  const battle = page.getByRole("dialog", { name: "Simultaneous battle" });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await searchWhileWalking(page, () => meet.first().isVisible().catch(() => false));
    } catch { /* retry if the spirit stepped out of reach */ }
    if (!(await meet.first().isVisible().catch(() => false))) continue;
    await meet.first().click();
    const opened = await battle.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
    if (opened) return;
  }
  throw new Error("Could not meet a nearby wild spirit.");
}

export async function finishBattle(page: Page): Promise<void> {
  const preview = page.locator("dialog[open]").filter({ hasText: /Team preview|Bring / });
  if (await preview.first().isVisible().catch(() => false)) {
    const lock = page.getByRole("button", { name: "Lock team" });
    const cards = preview.locator(".preview-card").filter({ hasNot: page.locator("[disabled]") });
    const bringText = await preview.locator("h2").innerText().catch(() => "Bring 1");
    const bring = Number((bringText.match(/Bring (\d+)/) ?? [])[1] ?? 1);
    for (let i = 0; i < bring; i++) {
      const card = preview.locator("h3").filter({ hasText: /^Your candidates/ }).locator("xpath=following-sibling::div[1]//button").nth(i);
      if (await card.isEnabled().catch(() => false)) await card.click();
    }
    if (await lock.isEnabled().catch(() => false)) await lock.click();
    await expect(page.locator("dialog[open]").filter({ hasText: /Simultaneous battle|Friendly duel/ })).toBeVisible({ timeout: 20_000 });
  }
  const dialog = page.locator("dialog[open]").filter({ hasText: /Simultaneous battle|Wild encounter|Friendly duel/ });
  await expect(dialog.first()).toBeVisible();
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const back = page.locator("button").filter({ hasText: /^Back to the wilds/ });
    if (await back.first().isVisible().catch(() => false)) {
      await back.first().click({ force: true, timeout: 5_000 }).catch(async () => {
        await back.first().evaluate((button: HTMLElement) => button.click());
      });
      await expect(page.locator("dialog[open]")).toHaveCount(0, { timeout: 10_000 });
      await assertNoOpenDialog(page);
      return;
    }
    const strike = page.locator(".moves button").filter({ hasText: /^strike/ });
    if (await strike.isEnabled().catch(() => false)) await strike.click();
    await page.waitForTimeout(200);
  }
  throw new Error("Battle did not reach a result.");
}

async function releaseWalkKeys(page: Page): Promise<void> {
  for (const key of ["w", "a", "s", "d", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
    await page.keyboard.up(key).catch(() => {});
  }
}

export async function swimAcrossShore(page: Page): Promise<void> {
  const swimming = page.locator("button").filter({ hasText: /^Swimming/ });
  const swim = page.locator("button").filter({ hasText: /^Swim/ });
  if (await swimming.first().isVisible().catch(() => false)) return;

  await searchWhileWalking(page, async () =>
    (await page.getByText("Swim to cross the shoreline").isVisible().catch(() => false))
    || (await swimming.first().isVisible().catch(() => false)),
  );
  await releaseWalkKeys(page);
  if (await swimming.first().isVisible().catch(() => false)) return;

  await swim.first().click();
  await expect(page.locator("button").filter({ hasText: /Swim ready/ })).toBeVisible();

  const dirs = ["d", "a", "s", "w"] as const;
  for (const dir of dirs) {
    await page.keyboard.down(dir);
    try {
      const entered = await swimming.first().waitFor({ state: "visible", timeout: 2500 }).then(() => true).catch(() => false);
      if (entered) {
        await releaseWalkKeys(page);
        if (await swimming.first().isVisible().catch(() => false)) return;
      }
    } finally {
      await page.keyboard.up(dir);
    }
  }
  throw new Error("Armed swim but never entered water.");
}

export async function returnToLand(page: Page): Promise<void> {
  const swimming = page.locator("button").filter({ hasText: /^Swimming/ });
  if (!(await swimming.first().isVisible().catch(() => false))) return;
  const canvas = page.locator("canvas.world");
  if (await canvas.isVisible().catch(() => false)) await canvas.focus().catch(() => {});
  const start = Date.now();
  while (Date.now() - start < 20_000) {
    if (!(await swimming.first().isVisible().catch(() => false))) {
      await releaseWalkKeys(page);
      return;
    }
    await page.keyboard.down("a");
    await page.waitForTimeout(350);
    await page.keyboard.up("a");
  }
  await releaseWalkKeys(page);
}

export async function bringWithinDuelRange(page: Page): Promise<void> {
  const duel = page.locator("button").filter({ hasText: /^Duel / });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await searchWhileWalking(page, () => duel.first().isVisible().catch(() => false), 60_000);
    } catch { /* retry: WebKit can drift while swimming */ }
    if (await duel.first().isVisible().catch(() => false)) return;
  }
  await expect(duel.first()).toBeVisible();
}

async function steerToward(page: Page, dx: number, dy: number, ms: number): Promise<void> {
  const canvas = page.locator("canvas.world");
  const box = await canvas.boundingBox();
  if (!box) return;
  await canvas.focus().catch(() => {});
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
  await page.mouse.down();
  await page.waitForTimeout(ms);
  await page.mouse.up();
}

export async function closeForDuel(pageA: Page, pageB: Page): Promise<void> {
  const duel = pageA.locator("button").filter({ hasText: /^Duel / });
  if (await duel.first().isVisible().catch(() => false)) return;
  await expect(pageA.getByRole("button", { name: /G05 Browser · 2/ })).toBeVisible({ timeout: 15_000 });
  const start = Date.now();
  let step = 0;
  const vectors = [
    { ax: 180, ay: 0, bx: -180, by: 0 },
    { ax: -180, ay: 0, bx: 180, by: 0 },
    { ax: 0, ay: -180, bx: 0, by: 180 },
    { ax: 0, ay: 180, bx: 0, by: -180 },
  ] as const;
  while (Date.now() - start < 120_000) {
    if (await duel.first().isVisible().catch(() => false)) return;
    const vector = vectors[step % vectors.length]!;
    step += 1;
    await Promise.all([
      steerToward(pageA, vector.ax, vector.ay, 500),
      steerToward(pageB, vector.bx, vector.by, 500),
    ]);
  }
  await expect(duel.first()).toBeVisible();
}

export async function installBrowserProbes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const sockets: WebSocket[] = [];
    const walks: Array<{ t: string; x: number; y: number; at: number }> = [];
    (window as unknown as { __g06sockets: WebSocket[] }).__g06sockets = sockets;
    (window as unknown as { __g06walks: typeof walks }).__g06walks = walks;
    const Native = window.WebSocket;
    function TrackedWebSocket(this: WebSocket, url: string | URL, protocols?: string | string[]) {
      const socket = protocols === undefined ? new Native(url) : new Native(url, protocols);
      sockets.push(socket);
      return socket;
    }
    TrackedWebSocket.prototype = Native.prototype;
    Object.assign(TrackedWebSocket, {
      CONNECTING: Native.CONNECTING,
      OPEN: Native.OPEN,
      CLOSING: Native.CLOSING,
      CLOSED: Native.CLOSED,
    });
    window.WebSocket = TrackedWebSocket as unknown as typeof WebSocket;
    const originalSend = Native.prototype.send;
    Native.prototype.send = function send(data) {
      try {
        const message = JSON.parse(String(data)) as { t?: string; x?: number; y?: number };
        if (message?.t === "walk") {
          walks.push({ t: "walk", x: Number(message.x) || 0, y: Number(message.y) || 0, at: Date.now() });
        }
      } catch { /* ignore non-JSON frames */ }
      return originalSend.call(this, data);
    };
  });
}

export async function capturedPointerIds(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const world = document.querySelector("canvas.world") as HTMLCanvasElement | null;
    if (!world) return [];
    const ids: number[] = [];
    for (let id = 0; id < 32; id++) if (world.hasPointerCapture(id)) ids.push(id);
    return ids;
  });
}

export async function losePointerCapture(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const world = document.querySelector("canvas.world") as HTMLCanvasElement | null;
    if (!world) return [];
    const ids: number[] = [];
    for (let id = 0; id < 32; id++) if (world.hasPointerCapture(id)) ids.push(id);
    for (const id of ids) {
      world.dispatchEvent(new PointerEvent("pointercancel", {
        bubbles: true, cancelable: true, pointerId: id, pointerType: "touch",
      }));
      if (world.hasPointerCapture(id)) world.releasePointerCapture(id);
      world.dispatchEvent(new PointerEvent("lostpointercapture", {
        bubbles: true, pointerId: id, pointerType: "touch",
      }));
    }
    if (!ids.length) {
      world.dispatchEvent(new PointerEvent("lostpointercapture", {
        bubbles: true, pointerId: 1, pointerType: "touch",
      }));
    }
    return ids;
  });
}

export async function enterWilds(page: Page, webUrl: string, hostName: string, trainer: string): Promise<void> {
  await page.goto(webUrl);
  await waitForStarter(page, hostName);
  await rollAndConfirm(page, trainer);
  await expect(page.locator("canvas.world")).toBeVisible();
}

export async function closeTrackedSockets(page: Page): Promise<void> {
  await page.evaluate(() => {
    const sockets = (window as unknown as { __g06sockets?: WebSocket[] }).__g06sockets ?? [];
    for (const socket of sockets) {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    }
  });
}

export async function recentWalks(page: Page): Promise<Array<{ x: number; y: number }>> {
  return page.evaluate(() => {
    const walks = (window as unknown as { __g06walks?: Array<{ x: number; y: number }> }).__g06walks ?? [];
    return walks.map(walk => ({ x: walk.x, y: walk.y }));
  });
}

export async function clearWalks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const walks = (window as unknown as { __g06walks?: unknown[] }).__g06walks;
    if (walks) walks.length = 0;
  });
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

export async function canvasMetrics(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas.world") as HTMLCanvasElement | null;
    if (!canvas) throw new Error("World canvas missing.");
    return {
      dpr: window.devicePixelRatio,
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      bufferWidth: canvas.width,
      bufferHeight: canvas.height,
    };
  });
}
