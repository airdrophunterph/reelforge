import { defineConfig, devices } from "@playwright/test";
// Runs against the isolated copy: tests/stack.sh up && tests/stack.sh hosted
const touch = { isMobile: true, hasTouch: true };
export default defineConfig({
  testDir: "e2e", outputDir: "../tests/.stack/e2e", timeout: 40_000, expect: { timeout: 8_000 }, fullyParallel: true, workers: 5, reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:13100", trace: "off", screenshot: "only-on-failure" },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
    { name: "tablet", use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, ...touch } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
});
