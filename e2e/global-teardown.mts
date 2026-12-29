import { spawnSync } from "node:child_process";
import { existsSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNTIME_PATH, type Runtime } from "./runtime.mts";

function stopPid(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
}

export default async function globalTeardown(): Promise<void> {
  if (!existsSync(RUNTIME_PATH)) return;
  const runtime = JSON.parse(readFileSync(RUNTIME_PATH, "utf8")) as Runtime;
  for (const pid of runtime.pids) stopPid(pid);
  rmSync(runtime.saves, { recursive: true, force: true });
  if (runtime.tsconfig) {
    const tsconfigPath = join(dirname(fileURLToPath(import.meta.url)), "../apps/web/tsconfig.json");
    writeFileSync(tsconfigPath, runtime.tsconfig);
  }
  rmSync(RUNTIME_PATH, { force: true });
}
