import { existsSync } from "node:fs";
import { chromium, firefox, webkit, type BrowserType } from "@playwright/test";

export type Engine = "chromium" | "firefox" | "webkit";

const engines: Record<Engine, BrowserType> = { chromium, firefox, webkit };

export function browserExecutable(engine: Engine): string | undefined {
  try {
    const path = engines[engine].executablePath();
    return existsSync(path) ? path : undefined;
  } catch {
    return undefined;
  }
}

export function browserInstalled(engine: Engine): boolean {
  return !!browserExecutable(engine);
}
