import { defineConfig, devices } from "@playwright/test";
import { browserInstalled } from "./e2e/browsers.mts";

const desktopViewport = { width: 1280, height: 800 };
const desktopSpecs = /(?:expedition|g06-matrix)\.spec\.mts/;
const matrixSpecs = /g06-matrix\.spec\.mts/;
const missingBrowser = /$never-g06-missing-browser/;

const chromiumReady = browserInstalled("chromium");
const firefoxReady = browserInstalled("firefox");
const webkitReady = browserInstalled("webkit");

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.mts/,
  timeout: 420_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "test-results",
  globalSetup: "./e2e/global-setup.mts",
  globalTeardown: "./e2e/global-teardown.mts",
  use: {
    headless: true,
    viewport: desktopViewport,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    {
      name: "chromium",
      testMatch: chromiumReady ? desktopSpecs : missingBrowser,
      use: {
        ...devices["Desktop Chrome"],
        browserName: "chromium",
        viewport: desktopViewport,
      },
    },
    {
      name: "firefox",
      testMatch: firefoxReady ? desktopSpecs : missingBrowser,
      use: {
        ...devices["Desktop Firefox"],
        browserName: "firefox",
        viewport: desktopViewport,
      },
    },
    {
      name: "webkit",
      testMatch: webkitReady ? desktopSpecs : missingBrowser,
      use: {
        ...devices["Desktop Safari"],
        browserName: "webkit",
        viewport: desktopViewport,
      },
    },
    {
      name: "chromium-hidpi",
      testMatch: chromiumReady ? matrixSpecs : missingBrowser,
      use: {
        ...devices["Desktop Chrome"],
        browserName: "chromium",
        viewport: desktopViewport,
        deviceScaleFactor: 2,
      },
    },
    {
      name: "phone-portrait",
      testMatch: chromiumReady ? matrixSpecs : missingBrowser,
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: devices["Pixel 7"].userAgent,
      },
    },
    {
      name: "phone-landscape",
      testMatch: chromiumReady ? matrixSpecs : missingBrowser,
      use: {
        browserName: "chromium",
        viewport: { width: 844, height: 390 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: devices["Pixel 7"].userAgent,
      },
    },
    {
      name: "g02-readability",
      testMatch: chromiumReady ? /g02-readability\.spec\.mts/ : missingBrowser,
      use: {
        ...devices["Desktop Chrome"],
        browserName: "chromium",
        viewport: { width: 320, height: 640 },
      },
    },
    {
      name: "journal",
      testMatch: chromiumReady ? /journal\.spec\.mts/ : missingBrowser,
      use: {
        ...devices["Desktop Chrome"],
        browserName: "chromium",
        viewport: desktopViewport,
      },
    },
  ],
});
