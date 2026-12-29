import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(toolsDir, "../apps/web");
const require = createRequire(path.join(webRoot, "package.json"));
const nextBin = require.resolve("next/dist/bin/next");
const preload = path.join(toolsDir, "windows-standalone-copy.cjs");

const env = { ...process.env };
if (env.AUTH_DEV_BYPASS === "1" || env.AUTH_DEV_BYPASS === "true") {
  console.warn(
    "AUTH_DEV_BYPASS is set in the local environment; production builds force AUTH_DEV_BYPASS=0.",
  );
}
env.AUTH_DEV_BYPASS = "0";

const child = spawn(
  process.execPath,
  ["--require", preload, nextBin, "build", ...process.argv.slice(2)],
  {
    cwd: webRoot,
    env,
    stdio: "inherit",
  },
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
