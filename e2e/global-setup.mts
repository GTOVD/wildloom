import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RUNTIME_PATH, TEST_HOST_NAME, TEST_SEED, type Runtime,
} from "./runtime.mts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const node = process.execPath;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(error => error ? reject(error) : resolve(port));
    });
    server.on("error", reject);
  });
}

function waitForOutput(child: ChildProcess & { output: () => string }, pattern: RegExp, timeoutMs: number, label: string): Promise<RegExpMatchArray> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`${label} did not become ready.\n${child.output()}`));
    }, timeoutMs);
    const check = () => {
      const match = child.output().match(pattern);
      if (match) {
        cleanup();
        resolve(match);
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`${label} exited before ready (${code}).\n${child.output()}`));
    };
    const poll = setInterval(check, 50);
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(poll);
      child.off("exit", onExit);
    };
    child.once("exit", onExit);
    child.once("error", error => {
      cleanup();
      reject(error);
    });
    check();
  });
}

async function waitForHttp(url: string, timeoutMs: number, child?: ChildProcess & { output: () => string }): Promise<void> {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < timeoutMs) {
    if (child && child.exitCode !== null) {
      throw new Error(`Process exited before ${url} became ready (${child.exitCode}).\n${child.output()}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
      last = `${response.status} ${response.statusText}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}: ${last}${child ? `\n${child.output()}` : ""}`);
}

function spawnLogged(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess & { output: () => string } {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  }) as ChildProcess & { output: () => string };
  let buffer = "";
  const append = (chunk: Buffer | string) => {
    buffer += chunk.toString();
    process.stdout.write(chunk);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", chunk => {
    buffer += chunk.toString();
    process.stderr.write(chunk);
  });
  child.output = () => buffer;
  return child;
}

function stopPid(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}

export default async function globalSetup(): Promise<void> {
  const saves = mkdtempSync(join(tmpdir(), "wildloom-g05-saves-"));
  if (saves.replaceAll("\\", "/").includes("apps/gameserver/data/expedition")) {
    throw new Error("Refusing to use the live expedition save directory.");
  }

  const gamePort = await freePort();
  const webPort = await freePort();
  if (gamePort === 2567 || webPort === 3000) {
    throw new Error(`Refusing live ports (game ${gamePort}, web ${webPort}).`);
  }

  const tsconfigPath = join(root, "apps/web/tsconfig.json");
  const tsconfig = readFileSync(tsconfigPath, "utf8");
  const children: Array<ChildProcess & { output: () => string }> = [];
  try {
    const game = spawnLogged(node, ["--import", "tsx", "src/index.ts"], join(root, "apps/gameserver"), {
      ...process.env,
      WORLD_SEED: TEST_SEED,
      WORLD_NAME: TEST_HOST_NAME,
      EXPEDITION_SAVES: saves,
      COLYSEUS_PORT: String(gamePort),
      IO_PORT: String(await freePort()),
      HOST_CLASSIC: "0",
      HOST_BIND: "127.0.0.1",
      EXPEDITION_CAPACITY: "64",
      ALLOWED_ORIGINS: `http://127.0.0.1:${webPort}`,
    });
    children.push(game);

    await waitForOutput(game, /gameserver listening on :(\d+)/, 30_000, "gameserver");
    await waitForHttp(`http://127.0.0.1:${gamePort}/health`, 10_000, game);

    const nextBin = join(root, "apps/web/node_modules/next/dist/bin/next");
    const web = spawnLogged(node, [nextBin, "dev", "-p", String(webPort), "-H", "127.0.0.1"], join(root, "apps/web"), {
      ...process.env,
      NEXT_DIST_DIR: ".next-e2e",
      NEXT_PUBLIC_EXPEDITION_URL: `ws://127.0.0.1:${gamePort}`,
    });
    children.push(web);

    await waitForHttp(`http://127.0.0.1:${webPort}/`, 120_000, web);

    const runtime: Runtime = {
      webUrl: `http://127.0.0.1:${webPort}/`,
      gameUrl: `ws://127.0.0.1:${gamePort}`,
      gamePort,
      webPort,
      saves,
      seed: TEST_SEED,
      hostName: TEST_HOST_NAME,
      pids: children.map(child => child.pid).filter((pid): pid is number => typeof pid === "number"),
      tsconfig,
    };
    writeFileSync(RUNTIME_PATH, JSON.stringify(runtime, null, 2));
    writeFileSync(tsconfigPath, tsconfig);
  } catch (error) {
    for (const child of children) stopPid(child.pid);
    writeFileSync(tsconfigPath, tsconfig);
    throw error;
  }
}
