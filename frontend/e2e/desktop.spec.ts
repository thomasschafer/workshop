import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, expect, type Page } from "@playwright/test";
import { createCodingHome, DESKTOP_HOME, DESKTOP_PORT } from "./fixture";
import { testWith } from "./server";

const test = testWith({
  home: DESKTOP_HOME,
  port: DESKTOP_PORT,
  create: () => createCodingHome(DESKTOP_HOME, DESKTOP_PORT),
});

// One learner at a computer, with a mouse and a keyboard, from a server that starts with nothing
// done.
test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;

const ITEM = "sample/first-repeat";
/** The key shortcuts are held with, as the app works it out from the browser. */
let mod: "Meta" | "Control";

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    baseURL: `http://127.0.0.1:${DESKTOP_PORT}`,
  });
  page = await context.newPage();
  const token = readFileSync(join(DESKTOP_HOME, "config", "token"), "utf8").trim();
  await page.goto(`/?token=${token}`);
  mod = (await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control";
});

test.afterAll(async () => {
  await context?.close();
});

const sidebar = () => page.getByRole("navigation", { name: "Workshop" });
const link = (name: string) => sidebar().getByRole("button", { name });

/** Nothing's wider than the window, whatever's on it. */
async function fitsTheWindow(): Promise<void> {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over).toBeLessThanOrEqual(0);
}

test("goes between tracks and screens from the sidebar", async () => {
  await expect(page.locator(".continue")).toBeVisible();
  await expect(link("Home")).toHaveAttribute("aria-current", "page");
  await expect(link("Coding")).toContainText("26 new");
  await fitsTheWindow();
  await link("Coding").click();
  await expect(page).toHaveURL(/\/coding$/);
  await expect(link("Coding")).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".coding-item")).toHaveCount(26);
  await link("Goals").click();
  await expect(page.getByRole("heading", { name: "Goals", level: 1 })).toBeVisible();
  // Going to the screen that's open doesn't add to the history, so Back leaves it.
  await link("Goals").click();
  await page.goBack();
  await expect(page).toHaveURL(/\/coding$/);
  await fitsTheWindow();
});

test("narrows the list of problems by where they stand and by name", async () => {
  await page.getByLabel("Find a problem").fill("first word");
  await expect(page.locator(".coding-item")).toHaveCount(1);
  await page.getByLabel("Find a problem").fill("nothing like this");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.getByLabel("Find a problem").fill("");
  await page.getByRole("button", { name: "New 26" }).click();
  await expect(page.locator(".coding-item")).toHaveCount(26);
  await page.locator(".coding-item", { hasText: "The first word to repeat" }).click();
  await expect(page).toHaveURL(new RegExp(`/coding/${ITEM}$`));
});

test("keeps the problem beside each step, without giving its first answer away", async () => {
  const problem = page.getByRole("complementary", { name: "Problem" });
  await expect(problem).toContainText("the first word");
  await expect(problem.getByRole("region", { name: "Example 1" })).toHaveCount(0);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(problem.getByRole("region", { name: "Example 1" })).toBeVisible();
  await page.getByLabel("How will you solve it?").fill("Keep a set of the words seen.");
  await page.getByRole("button", { name: "Next: code" }).click();
  await expect(page.locator(".cm-content")).toContainText("def first_repeat");
  await expect(problem.getByRole("region", { name: "Your plan" })).toContainText("Keep a set");
  // The tutor is beside the code too, rather than over it.
  await problem.getByRole("tab", { name: "Tutor" }).click();
  await expect(problem.getByPlaceholder("Or type a question")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".cm-content")).toBeVisible();
  await problem.getByRole("tab", { name: "Problem" }).click();
  // The page itself never scrolls: each pane does.
  const scrolls = await page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  );
  expect(scrolls).toBeLessThanOrEqual(0);
  await fitsTheWindow();
});

test("resizes the problem's pane, and keeps it", async () => {
  const problem = page.getByRole("complementary", { name: "Problem" });
  const width = async () => (await problem.boundingBox())?.width ?? 0;
  const before = await width();
  const divider = page.getByRole("separator", { name: "Problem width" });
  const box = await divider.boundingBox();
  if (!box) throw new Error("there's no divider to drag");
  await page.mouse.move(box.x + 0.5, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(before + 100);
  const wider = await width();
  await page.reload();
  await expect.poll(async () => Math.round(await width())).toBe(Math.round(wider));
  await divider.dblclick();
  await expect.poll(async () => Math.round(await width())).toBe(Math.round(before));
});

test("runs, submits and moves between steps from the keyboard, with the results by the code", async () => {
  await page.locator(".cm-content").click();
  await page.keyboard.press(`${mod}+Enter`);
  await expect(page.getByRole("region", { name: "Examples run" })).toContainText(
    "0 of 2 examples right",
    { timeout: 20_000 },
  );
  await page.keyboard.press(`${mod}+Shift+Enter`);
  await expect(page.getByRole("region", { name: "Test results" })).toContainText("went wrong", {
    timeout: 30_000,
  });
  await expect(page.locator(".step.current")).toHaveText("Test");
  await expect(page.locator(".cm-content")).toBeVisible();

  const opened = (await (await page.request.post(`/api/coding/items/${ITEM}/open`)).json()) as {
    languages: { id: string; code: { version: string } }[];
  };
  const python = opened.languages.find((l) => l.id === "python");
  if (!python) throw new Error("the problem has no Python draft");
  const solution = readFileSync("../packs/sample/items/coding/first-repeat/reference.py", "utf8");
  await page.request.put(`/api/coding/items/${ITEM}/code/python`, {
    data: { text: solution, version: python.code.version },
  });
  await page.reload();
  await expect(page.locator(".cm-content")).toContainText("seen");
  await page.keyboard.press(`${mod}+Shift+Enter`);
  await expect(page.locator(".step.current")).toHaveText("Review", { timeout: 30_000 });
  // The learner's code and a solution are open side by side.
  await expect(page.locator(".coding-reference")).toHaveCount(2);
  await expect(page.locator(".coding-reference").first()).toBeVisible();
  await page.keyboard.press("Alt+BracketLeft");
  await expect(page.locator(".step.current")).toHaveText("Test");
  await expect(page.getByText("It passed every test.")).toBeVisible();
  await page.getByRole("button", { name: "Mark as done" }).click();
  await page.getByRole("button", { name: "Good" }).click();
  await expect(page.getByRole("region", { name: "Done" })).toContainText("comes back in about");
});

test("answers with the number keys, but not while typing", async () => {
  await link("Coding").click();
  await page.locator(".coding-item", { hasText: "Holding a reference" }).click();
  await expect(page.locator(".learn-choice").first()).toBeVisible();
  await page.keyboard.press("3");
  await expect(page.locator(".learn-choice").nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".learn-verdict")).toBeVisible();
  // The key isn't part of a choice's name.
  await link("Coding").click();
  await page.locator(".coding-item", { hasText: "Dividing negative numbers" }).click();
  await page.getByLabel("What it prints").fill("");
  await page.getByLabel("What it prints").pressSequentially("-3 -1");
  await expect(page.getByLabel("What it prints")).toHaveValue("-3 -1");
});

test("keeps to one pane once the window's too narrow for two", async () => {
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(sidebar()).toHaveCount(0);
  await expect(page.getByRole("banner").getByRole("button", { name: "Home" })).toBeVisible();
  await expect(page.getByLabel("What it prints")).toHaveValue("-3 -1");
  await fitsTheWindow();
});
