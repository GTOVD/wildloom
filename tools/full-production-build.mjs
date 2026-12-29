import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const liveDist = path.join(repoRoot, "apps/web/.next");
const distDir = process.env.NEXT_DIST_DIR || ".next-full";
const webBuild = path.join(repoRoot, "tools/next-web-build.mjs");

if (distDir === ".next" || distDir === "./.next") {
  console.error(
    "Refusing to write a Full production build into the live .next directory. Set NEXT_DIST_DIR to a separate folder such as .next-full.",
  );
  process.exit(1);
}

const liveBuildId = path.join(liveDist, "BUILD_ID");
const liveStandalone = path.join(liveDist, "standalone");
const liveBuildIdBefore = existsSync(liveBuildId)
  ? statSync(liveBuildId).mtimeMs
  : null;
const liveStandaloneBefore = existsSync(liveStandalone);

const child = spawn(process.execPath, [webBuild], {
  cwd: repoRoot,
  env: {
    ...process.env,
    NEXT_DIST_DIR: distDir,
  },
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  const wroteLiveBuildId =
    existsSync(liveBuildId) &&
    (liveBuildIdBefore === null ||
      statSync(liveBuildId).mtimeMs !== liveBuildIdBefore);
  const wroteLiveStandalone =
    existsSync(liveStandalone) && !liveStandaloneBefore;
  if (wroteLiveBuildId || wroteLiveStandalone) {
    console.error(
      "Live .next received production build output. Full builds must use NEXT_DIST_DIR.",
    );
    process.exit(1);
  }
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
