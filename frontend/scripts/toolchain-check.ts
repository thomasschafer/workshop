// What the checks against real toolchains share: a home using one built-in language profile, a
// server on it, the language's programs installed as setup installs them, and a phone's browser.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, devices, type Page } from "@playwright/test";
import { serverToken, writeHome } from "../e2e/fixture.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");

export interface ToolchainCheck {
  /** Names the home, so each check and language has its own. */
  name: string;
  language: string;
  port: number;
  puzzle: string;
  input: string;
  check: (page: Page, home: string, log: (message: string) => void) => Promise<void>;
}

export async function runToolchainCheck(options: ToolchainCheck): Promise<void> {
  const { name, language, port, puzzle, input, check } = options;
  const home = join(tmpdir(), `workshop-${name}-${language}`);
  writeHome({ home, port, year: 2017, day: 4, puzzle, input, stars: {}, model: "fake" });
  // The fixture's own profiles use stand-ins; this uses the built-in ones.
  const config = join(home, "config", "config.toml");
  const text = readFileSync(config, "utf8");
  writeFileSync(
    config,
    text
      .slice(0, text.indexOf("[languages.python]"))
      .replace('language = "python"', `language = "${language}"`),
  );

  // Before the server starts, so a browser that won't launch doesn't leave it running.
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const server = spawn(join(ROOT, "target", "debug", "workshop"), ["serve"], {
    env: { ...process.env, WORKSHOP_HOME: home, RUST_LOG: "workshop=warn" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const started = Date.now();
  const log = (message: string) =>
    console.log(`${language} ${((Date.now() - started) / 1000).toFixed(1)}s: ${message}`);
  try {
    const token = await serverToken(home, port);
    const page = await browser.newPage({ ...devices["Pixel 7"] });
    await page.goto(`http://127.0.0.1:${port}/advent-of-code?token=${token}`);
    // The programs come from the profile's own mise config, as when setup installs them, so the
    // checks use what learners get rather than whatever is on this machine's PATH.
    const installed = await page.request.post(`http://127.0.0.1:${port}/api/setup/toolchain`, {
      timeout: 0,
    });
    if (!installed.ok()) {
      throw new Error(`Installing ${language}'s programs failed: ${await installed.text()}`);
    }
    log("installed its programs");
    // The page loaded before they were, so it may be offering to install them.
    await page.reload();
    try {
      await check(page, home, log);
    } catch (err) {
      const screenshot = join(home, "failure.png");
      await page.screenshot({ path: screenshot });
      throw new Error(`${language} failed; the page at that point is in ${screenshot}.`, {
        cause: err,
      });
    }
  } finally {
    await browser.close();
    server.kill("SIGTERM");
  }
}
