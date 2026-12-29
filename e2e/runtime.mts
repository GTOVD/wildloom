import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const RUNTIME_PATH = join(tmpdir(), "wildloom-g05-e2e.json");
export const TEST_SEED = "g05-browser";
export const TEST_HOST_NAME = "G05 Browser";

export type Runtime = {
  webUrl: string;
  gameUrl: string;
  gamePort: number;
  webPort: number;
  saves: string;
  seed: string;
  hostName: string;
  pids: number[];
  tsconfig: string;
};

export function readRuntime(): Runtime {
  return JSON.parse(readFileSync(RUNTIME_PATH, "utf8")) as Runtime;
}
