#!/usr/bin/env node
// G04 frame-budget measurement. Starts an isolated Expedition host and Next
// client, then records rAF frame times for cold camp, 60 s of diagonal walking,
// then a water crossing and return. Does not touch live saves or ports 2567/3000.
//
//   node tools/frame-budget.mjs
//
// Optional: FRAME_BUDGET_WEB=http://127.0.0.1:3000 to reuse a running client.
// Requires Microsoft Edge.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, cpus, totalmem, freemem, platform, release } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const EDGE = process.env.FRAME_BUDGET_EDGE
  || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const VIEW = { width: 1440, height: 900 };

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function summarize(label, frames) {
  const clean = frames.filter(n => Number.isFinite(n) && n > 0 && n < 1000);
  return {
    phase: label,
    frames: clean.length,
    p50: percentile(clean, 50),
    p95: percentile(clean, 95),
    max: clean.length ? Math.max(...clean) : null,
    mean: clean.length ? clean.reduce((a, b) => a + b, 0) / clean.length : null,
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(err => err ? reject(err) : resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitHttp(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 0;
    this.pending = new Map();
    ws.addEventListener("message", event => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.next;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description
        || result.exceptionDetails.text
        || "evaluate failed";
      throw new Error(text);
    }
    return result.result?.value;
  }
}

async function connectPage(debugPort, webUrl) {
  const start = Date.now();
  const origin = new URL(webUrl).origin;
  while (Date.now() - start < 30000) {
    try {
      const pages = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(r => r.json());
      const page = pages.find(p => p.type === "page" && p.webSocketDebuggerUrl && String(p.url || "").startsWith(origin));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener("open", resolve);
          ws.addEventListener("error", reject);
        });
        return new Cdp(ws);
      }
    } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error("Could not attach to the Edge debugging target");
}

async function waitFor(cdp, expression, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await cdp.evaluate(expression);
    if (value) return value;
    await sleep(150);
  }
  const text = await cdp.evaluate("document.body ? document.body.innerText.slice(0, 800) : ''");
  throw new Error(`Timed out waiting for ${label}. Page text:\n${text}`);
}

async function key(cdp, type, keyName, code, vk) {
  await cdp.send("Input.dispatchKeyEvent", {
    type,
    key: keyName,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
  });
}

async function tap(cdp, keyName, code, vk) {
  await key(cdp, "keyDown", keyName, code, vk);
  await key(cdp, "keyUp", keyName, code, vk);
}

async function hold(cdp, keys, down) {
  for (const item of keys) {
    await key(cdp, down ? "keyDown" : "keyUp", item.key, item.code, item.vk);
  }
}

const KEY = {
  d: { key: "d", code: "KeyD", vk: 68 },
  s: { key: "s", code: "KeyS", vk: 83 },
  a: { key: "a", code: "KeyA", vk: 65 },
  w: { key: "w", code: "KeyW", vk: 87 },
  space: { key: " ", code: "Space", vk: 32 },
};

async function pageState(cdp) {
  return cdp.evaluate(`(() => {
    const text = document.body ? document.body.innerText : "";
    return {
      text,
      bluewater: text.includes("Bluewater"),
      shore: text.includes("Swim to cross the shoreline"),
      swimming: text.includes("Swimming"),
      swimReady: text.includes("Swim ready"),
      playing: !!document.querySelector("canvas.world"),
    };
  })()`);
}

async function collectPhase(cdp, label, durationMs, during) {
  await cdp.evaluate(`window.__wildloomFrames = []; window.__wildloomSampling = true;`);
  const started = Date.now();
  while (Date.now() - started < durationMs) {
    if (during) await during();
    await sleep(200);
  }
  const frames = await cdp.evaluate(`(() => {
    window.__wildloomSampling = false;
    return window.__wildloomFrames.slice();
  })()`);
  collectPhase.raw = collectPhase.raw || [];
  collectPhase.raw.push(...frames);
  const memory = await cdp.evaluate(`(() => {
    const heap = performance.memory;
    return heap ? {
      usedJSHeapSize: heap.usedJSHeapSize,
      totalJSHeapSize: heap.totalJSHeapSize,
      jsHeapSizeLimit: heap.jsHeapSizeLimit,
    } : null;
  })()`);
  const cache = await cdp.evaluate(`globalThis.__wildloomFrameBudget || null`);
  const state = await pageState(cdp);
  return { ...summarize(label, frames), memory, cache, habitatHint: state.bluewater ? "Bluewater" : "land-or-other" };
}

function stopPid(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}

async function main() {
  collectPhase.raw = [];
  const gamePort = Number(process.env.FRAME_BUDGET_PORT) || await freePort();
  const ioPort = await freePort();
  const webPort = await freePort();
  const debugPort = await freePort();
  const reuseWeb = process.env.FRAME_BUDGET_WEB;
  const WEB = reuseWeb || `http://127.0.0.1:${webPort}`;
  const saves = mkdtempSync(join(tmpdir(), "wildloom-frame-budget-saves-"));
  const profile = mkdtempSync(join(tmpdir(), "wildloom-frame-budget-edge-"));
  const host = spawn(NODE, ["--import", "tsx", "src/index.ts"], {
    cwd: join(ROOT, "apps", "gameserver"),
    env: {
      ...process.env,
      COLYSEUS_PORT: String(gamePort),
      IO_PORT: String(ioPort),
      EXPEDITION_SAVES: saves,
      WORLD_SEED: "willow-reach",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let hostLog = "";
  host.stdout.on("data", chunk => { hostLog += chunk; });
  host.stderr.on("data", chunk => { hostLog += chunk; });

  let web;
  let webLog = "";
  if (!reuseWeb) {
    const nextBin = join(ROOT, "apps/web/node_modules/next/dist/bin/next");
    web = spawn(NODE, [nextBin, "dev", "-p", String(webPort), "-H", "127.0.0.1"], {
      cwd: join(ROOT, "apps/web"),
      env: {
        ...process.env,
        NEXT_DIST_DIR: ".next-g04",
        NEXT_PUBLIC_EXPEDITION_URL: `ws://127.0.0.1:${gamePort}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    web.stdout.on("data", chunk => { webLog += chunk; });
    web.stderr.on("data", chunk => { webLog += chunk; });
  }

  const edge = spawn(EDGE, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    `--window-size=${VIEW.width},${VIEW.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-sync",
    "--disable-features=msEdgeWelcomePage,msImplicitSignin",
    reuseWeb ? `${WEB}/?world=127.0.0.1:${gamePort}` : `${WEB}/`,
  ], { stdio: "ignore" });

  const cleanup = () => {
    stopPid(edge.pid);
    stopPid(host.pid);
    stopPid(web?.pid);
    try { rmSync(saves, { recursive: true, force: true }); } catch { /* ignore */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  };

  try {
    await waitHttp(`http://127.0.0.1:${gamePort}/health`, 20000);
    await waitHttp(WEB, 120000);
    const cdp = await connectPage(debugPort, WEB);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEW.width,
      height: VIEW.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await waitFor(
      cdp,
      `!!document.querySelector("canvas.world") || !!document.querySelector(".choice") || !![...document.querySelectorAll("button")].find(b => /Join server|Connect/.test(b.textContent || ""))`,
      30000,
      "invitation, starter or camp",
    );
    const invited = await cdp.evaluate(`!![...document.querySelectorAll("button")].find(b => /Join server|Connect/.test(b.textContent || "")) && !document.querySelector(".choice") && !document.querySelector("canvas.world")`);
    if (invited) {
      await cdp.evaluate(`([...document.querySelectorAll("button")].find(b => /Join server|Connect/.test(b.textContent || ""))).click()`);
    }

    await waitFor(
      cdp,
      `!!document.querySelector("canvas.world") || !!document.querySelector(".choice")`,
      30000,
      "starter or camp",
    );
    const needsStarter = await cdp.evaluate(`!!document.querySelector(".choice") && !document.querySelector("canvas.world")`);
    if (needsStarter) {
      await cdp.evaluate(`document.querySelector(".choice").click()`);
      await waitFor(cdp, `!!document.querySelector("dialog input")`, 8000, "starter confirm");
      await cdp.evaluate(`(() => {
        const input = document.querySelector("dialog input");
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setter.call(input, "Budget");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector("dialog button.primary").click();
      })()`);
    }
    await waitFor(cdp, `!!document.querySelector("canvas.world")`, 20000, "camp canvas");
    await cdp.evaluate(`document.querySelector("canvas.world").focus()`);
    await cdp.evaluate(`(() => {
      window.__wildloomFrames = [];
      window.__wildloomSampling = false;
      let last = 0;
      const tick = now => {
        if (window.__wildloomSampling && last) window.__wildloomFrames.push(now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);

    const device = await cdp.evaluate(`(() => ({
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: navigator.deviceMemory || null,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    }))()`);

    const cold = await collectPhase(cdp, "cold-camp", 8000);

    const diagonal = [KEY.d, KEY.s];
    await hold(cdp, diagonal, true);
    const walk = await collectPhase(cdp, "diagonal-walk-60s", 60000, async () => {
      const state = await pageState(cdp);
      if (state.shore && !state.swimReady && !state.swimming) await tap(cdp, KEY.space.key, KEY.space.code, KEY.space.vk);
    });
    await hold(cdp, diagonal, false);
    await sleep(400);

    const seekWater = async (limitMs) => {
      const started = Date.now();
      await hold(cdp, [KEY.d], true);
      while (Date.now() - started < limitMs) {
        const state = await pageState(cdp);
        if (state.shore && !state.swimReady && !state.swimming) {
          await tap(cdp, KEY.space.key, KEY.space.code, KEY.space.vk);
        }
        if (state.bluewater) break;
        await sleep(150);
      }
      await hold(cdp, [KEY.d], false);
    };

    let state = await pageState(cdp);
    if (!state.bluewater) await seekWater(20000);
    if (!(await pageState(cdp)).bluewater) {
      await hold(cdp, [KEY.a], true);
      const started = Date.now();
      while (Date.now() - started < 20000) {
        const now = await pageState(cdp);
        if (now.shore && !now.swimReady && !now.swimming) {
          await tap(cdp, KEY.space.key, KEY.space.code, KEY.space.vk);
        }
        if (now.bluewater) break;
        await sleep(150);
      }
      await hold(cdp, [KEY.a], false);
    }

    await hold(cdp, [KEY.d], true);
    const cross = await collectPhase(cdp, "cross-water", 8000, async () => {
      const now = await pageState(cdp);
      if (now.shore && !now.swimReady && !now.swimming) {
        await tap(cdp, KEY.space.key, KEY.space.code, KEY.space.vk);
      }
    });
    await hold(cdp, [KEY.d], false);

    await hold(cdp, [KEY.a], true);
    const back = await collectPhase(cdp, "return-from-water", 10000, async () => {
      const now = await pageState(cdp);
      if (now.shore && !now.swimReady && !now.swimming) {
        await tap(cdp, KEY.space.key, KEY.space.code, KEY.space.vk);
      }
    });
    await hold(cdp, [KEY.a], false);

    const allFrames = [cold, walk, cross, back];
    const report = {
      ticket: "G04",
      measuredAt: new Date().toISOString(),
      seed: "willow-reach",
      web: WEB,
      viewport: VIEW,
      device: {
        platform: platform(),
        release: release(),
        cpu: cpus()[0]?.model || null,
        cores: cpus().length,
        totalmem: totalmem(),
        freemem: freemem(),
        browser: device,
      },
      phases: allFrames,
      overall: summarize("all-phases", collectPhase.raw || []),
      cache: back.cache || walk.cache || cold.cache,
      memory: back.memory || walk.memory || cold.memory,
    };
    console.log(JSON.stringify(report, null, 2));
    cdp.ws.close();
  } catch (error) {
    console.error(String(error && error.stack || error));
    if (hostLog) console.error(hostLog.slice(-2000));
    if (webLog) console.error(webLog.slice(-2000));
    process.exitCode = 1;
  } finally {
    cleanup();
  }
}

await main();
