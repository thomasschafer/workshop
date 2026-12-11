import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  // CI's runners vary in speed, so on CI a failed test gets a second go. One that passes then is
  // reported as flaky rather than passed, and `scripts/ci-flakes` lists them across recent runs, so
  // they're still found and fixed.
  retries: process.env.CI ? 1 : 0,
  // On CI, the list too, so each test's output, and the servers' with it, is in the job's log.
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    // Kept in `test-results`, which CI uploads when a test fails. Traces would show more, but
    // recording them for every test slows the run enough to change the timing of what's tested.
    screenshot: "only-on-failure",
    ...devices["Pixel 7"],
    // A desktop pointer shows the box for typing what you'd say, which stands in for speech.
    hasTouch: false,
    isMobile: false,
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
          : {},
      },
    },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
