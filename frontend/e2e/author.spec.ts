import { execFileSync } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, devices, expect, type Page } from "@playwright/test";
import { AUTHOR_HOME, AUTHOR_PORT, createAuthorHome, UNBRIEFED_DESIGN } from "./fixture";
import { testWith } from "./server";

const test = testWith({ home: AUTHOR_HOME, port: AUTHOR_PORT, create: createAuthorHome });

// The tests share one phone and run in order, from a server whose pack is a git repo of its
// own, with stand-ins for the author's two models.
test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let phone: Page;

const token = () => readFileSync(join(AUTHOR_HOME, "config", "token"), "utf8").trim();
const pack = join(AUTHOR_HOME, "pack");

/** The pack repo's commit subjects, newest first. */
function commits(): string[] {
  return execFileSync("git", ["log", "--format=%s"], { cwd: pack, encoding: "utf8" })
    .trim()
    .split("\n");
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: `http://127.0.0.1:${AUTHOR_PORT}`,
  });
  phone = await context.newPage();
  await phone.goto(`/?token=${token()}`);
});

test.afterAll(async () => {
  await context?.close();
});

test("shows the Author row on the home screen, pacing status, pause/resume, Packs link and standing notes", async () => {
  // Home screen's Progress section shows the Author row with its current pacing status.
  const authorRow = phone.getByRole("button", { name: /^Author/ });
  await expect(authorRow).toContainText("Waiting: plenty to practise");
  await authorRow.tap();
  await expect(phone).toHaveURL(/\/author$/);

  const status = phone.getByRole("region", { name: "Status" });
  await expect(status).toContainText("Sample pack");
  await expect(status).toContainText(/Waiting: \d+ items you haven't tried/);
  await expect(status).toContainText("writer with fakewriter writes up to 3 items");
  await expect(status).toContainText(
    "The reviewer is set under [author] in your config, and uses another provider than the writer's.",
  );
  // Scheduled weekly, and run just now, so its next check is in a week.
  const due = await phone.evaluate(() =>
    new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }),
  );
  await expect(status).toContainText("Checks every 7 days. Next check: ");
  await expect(status).toContainText(due);

  // Pause persists across reloads, updates the home screen row, and links from Packs.
  await phone.getByRole("button", { name: "Pause" }).tap();
  await expect(status).toContainText("Paused: scheduled runs won't happen until you resume them.");
  await expect(phone.getByRole("button", { name: "Resume" })).toBeVisible();
  await phone.reload();
  await expect(phone.getByRole("button", { name: "Resume" })).toBeVisible();

  await phone.getByRole("button", { name: "Home" }).tap();
  await expect(phone).toHaveURL(/\/$/);
  await expect(phone.getByRole("button", { name: /^Author/ })).toContainText("Paused");

  // Packs links to the Author screen instead of rendering it inline.
  await phone.getByRole("button", { name: /^Packs/ }).tap();
  await expect(phone).toHaveURL(/\/pack$/);
  await expect(phone.getByRole("button", { name: "Top up now" })).toHaveCount(0);
  const packAuthorLink = phone.getByRole("button", { name: /^Author/ });
  await expect(packAuthorLink).toContainText("Paused");
  await packAuthorLink.tap();
  await expect(phone).toHaveURL(/\/author$/);

  await phone.getByRole("button", { name: "Resume" }).tap();
  await expect(phone.getByRole("button", { name: "Pause" })).toBeVisible();

  // Standing notes per pack save and survive reloads.
  const notes = phone.getByRole("region", { name: "Notes for the author" });
  const notesBox = notes.getByLabel("Sample pack");
  await notesBox.fill("Short items only for now");
  await notes.getByRole("button", { name: "Save notes" }).tap();
  await expect(phone.getByRole("status")).toContainText("Notes saved for Sample pack.");
  await phone.reload();
  await expect(
    phone.getByRole("region", { name: "Notes for the author" }).getByLabel("Sample pack"),
  ).toHaveValue("Short items only for now");

  const width = phone.viewportSize()?.width ?? 0;
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
});

test("tops up the pack, records run history, answers by choice, dismisses questions, and approves queued items", async () => {
  await phone.goto("/author");
  await phone.getByRole("button", { name: "Top up now" }).tap();

  // The run appears at the top of Run history and expands to its full details.
  const historyList = phone.getByRole("list", { name: "Run history" }).locator(":scope > li");
  await expect(historyList).toHaveCount(1, { timeout: 30_000 });
  const latest = historyList.first();
  await expect(latest).toContainText("Sample pack");
  await expect(latest).toContainText("1 added, 1 waiting");
  await latest.locator("summary").tap();
  await expect(latest).toContainText("From the app");
  await expect(latest).toContainText("items/author/linear-scan.md");
  await expect(latest).toContainText("items/author/vague-scan.md");
  await expect(latest).toContainText("Would you like more on sorting?");

  expect(commits()[0]).toBe(
    "Add an item from the author: What does finding the largest of n numbers…",
  );
  expect(execFileSync("git", ["status", "--porcelain"], { cwd: pack, encoding: "utf8" })).toBe("");

  // Questions show choices as tappable buttons alongside free text, plus Dismiss and Dismiss all.
  const questions = phone.getByRole("region", { name: "Questions" });
  const items = questions.getByRole("list", { name: "Questions" }).locator(":scope > li");
  await expect(items).toHaveCount(3);
  const firstQuestion = items.nth(0);
  await expect(firstQuestion).toContainText("Would you like more on sorting?");
  // With only one pack, the pack name isn't repeated on each question.
  await expect(firstQuestion).not.toContainText("Sample pack");
  const yesChoice = firstQuestion.getByRole("button", { name: "Yes, please" });
  await yesChoice.tap();
  await expect(phone.getByRole("status")).toContainText("the next run will see your answer");
  await expect(yesChoice).toHaveAttribute("aria-pressed", "true");
  await expect(firstQuestion).toContainText("Answered: Yes, please");

  // Home row reflects the remaining unanswered questions and item waiting for approval.
  await phone.getByRole("button", { name: "Home" }).tap();
  await expect(phone.getByRole("button", { name: /^Author/ })).toContainText(
    "2 questions · 1 waiting for approval",
  );
  await phone.getByRole("button", { name: /^Author/ }).tap();
  await expect(phone).toHaveURL(/\/author$/);

  // Dismiss a single question, then Dismiss all remaining unanswered questions (keeping answered).
  const secondQuestion = items.filter({ hasText: "Should new items be shorter?" });
  await secondQuestion.getByRole("button", { name: "Dismiss" }).tap();
  await expect(items).toHaveCount(2);
  await expect(questions).not.toContainText("Should new items be shorter?");

  await questions.getByRole("button", { name: "Dismiss all" }).tap();
  await expect(items).toHaveCount(1);
  await expect(questions).toContainText("Would you like more on sorting?");
  await expect(questions).not.toContainText("Any topic to focus on next?");

  // The one they couldn't agree on waits, with what they said.
  const waiting = phone.getByRole("list", { name: "Waiting for approval" }).locator(":scope > li");
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("A scan of what, and how?");
  await waiting.getByText("The item, and what they said").tap();
  await expect(waiting).toContainText("A scan looks at each item once.");
  const width = phone.viewportSize()?.width ?? 0;
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
  await waiting.getByRole("button", { name: "Approve" }).tap();
  await expect(phone.getByText("Nothing is waiting.")).toBeVisible();
  expect(commits()[0]).toBe("Add an item from the author, approved: What does a scan cost?");
});

test("imports a question into the pack as a draft", async () => {
  await phone.goto("/pack");
  const form = phone.getByRole("region", { name: "Add a question" });
  await form.getByLabel("The question").fill("What does a hash table's worst lookup cost?");
  await form.getByLabel("Where it's from (optional)").fill("A friend's quiz");
  await form.getByLabel("What it should become").selectOption("card");
  await form.getByLabel("Hashing").check();
  await form.getByRole("button", { name: "Add as a draft" }).tap();
  await expect(form.getByRole("status")).toContainText(
    "Added as drafts/what-does-a-hash-table-s.md, in commit",
  );
  const drafts = phone.getByRole("list", { name: "Drafts" });
  await expect(drafts).toContainText("A friend's quiz");
  expect(commits()[0]).toBe("Add a draft question: What does a hash table's worst lookup cost?");
});

test("practises the items the author added", async () => {
  await phone.goto("/");
  // The sample pack's heap card waits for its lesson, so it isn't counted as new.
  await expect(phone.locator(".track", { hasText: "Review" })).toContainText("1 lesson · 11 new");
});

test("answers a Teach me lesson request by writing a lesson, revising on audit, and linking the item", async () => {
  // Open Review, skip its existing lesson, and tap "Teach me" on an unlinked card to request a lesson.
  await phone.locator(".track", { hasText: "Review" }).tap();
  await expect(phone).toHaveURL(/\/practice\/review$/);
  await expect(phone.locator(".learn-sync")).toHaveText("Saved");
  const flowCard = phone.locator(".lesson-flow-card");
  await expect(flowCard).toBeVisible();
  await flowCard.getByRole("button", { name: "Not now" }).tap();
  await expect(phone.getByRole("button", { name: "Teach me" })).toBeVisible();
  await phone.getByRole("button", { name: "Teach me" }).tap();
  await expect(phone.locator(".learn-answer")).toContainText("Lesson requested");
  await expect(phone.locator(".learn-sync")).toHaveText("Saved");

  // Author lists the request; Top up now writes a lesson (revised after reviewer audit)
  // with 3 new items and links the requested card to it.
  await phone.goto("/author");
  const requests = phone.getByRole("list", { name: "Lesson requests" });
  await expect(requests).toBeVisible();

  await phone.getByRole("button", { name: "Top up now" }).tap();
  const historyList = phone.getByRole("list", { name: "Run history" }).locator(":scope > li");
  await expect(historyList).toHaveCount(2, { timeout: 30_000 });
  const latest = historyList.first();
  await expect(latest).toContainText("4 added, 1 linked");
  await latest.locator("summary").tap();
  await expect(latest).toContainText("sorting-stability");
  await expect(phone.getByRole("list", { name: "Lesson requests" })).toHaveCount(0);
  // The lesson file was revised on the reviewer's audit objection and committed cleanly.
  const lessonFile = readFileSync(
    join(pack, "items", "lessons", "sorting-stability", "item.md"),
    "utf8",
  );
  expect(lessonFile).toContain("Merge sort and Timsort are stable");
  // The deck now has the new lesson and the requested card links to it.
  const deck = (await (await phone.request.get("/api/learning/deck?utc_offset=0")).json()) as {
    lessons: { key: string }[];
    items: { key: string; lesson?: string | null }[];
  };
  expect(deck.lessons.some((l) => l.key === "sample/sorting-stability")).toBe(true);
  expect(deck.items.filter((i) => i.lesson === "sample/sorting-stability").length).toBe(4);
  expect(execFileSync("git", ["status", "--porcelain"], { cwd: pack, encoding: "utf8" })).toBe("");
});

test("warns on the home screen when notifications have stopped, and lets you dismiss or turn them back on", async ({
  browser,
}) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const subscription = {
    endpoint: "http://127.0.0.1:9/push/device",
    expirationTime: null,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };

  // Without mobile Safari emulation (which hides PushManager and Notification until added to the
  // home screen in WebKit), matching workshop.spec.ts's notifications test.
  const notifContext = await browser.newContext({
    baseURL: `http://127.0.0.1:${AUTHOR_PORT}`,
  });
  await notifContext.grantPermissions(["notifications"]);
  const device = await notifContext.newPage();
  await device.addInitScript((json) => {
    let current: PushSubscription | null = null;
    const fake = {
      endpoint: json.endpoint,
      toJSON: () => json,
      unsubscribe: async () => {
        current = null;
        return true;
      },
    } as unknown as PushSubscription;
    PushManager.prototype.subscribe = async () => {
      current = fake;
      return fake;
    };
    PushManager.prototype.getSubscription = async () => current;
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    Notification.requestPermission = async () => "granted";
  }, subscription);

  await device.goto(`/?token=${token()}`);
  const notice = device.getByRole("status", { name: "Notifications" });
  await expect(notice).toContainText("Notifications have stopped on this device.");

  // On the Author screen, a device without notifications is offered a button to turn them on.
  await device.getByRole("button", { name: /^Author/ }).click();
  await expect(device).toHaveURL(/\/author$/);
  await expect(device.getByRole("region", { name: "Notifications" })).toContainText(
    "The author's questions arrive as notifications",
  );
  await expect(device.getByRole("button", { name: "Turn notifications on" })).toBeVisible();

  // Back home: dismissing hides the stopped notice on this device across reloads.
  await device.getByRole("button", { name: "Home" }).click();
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await device.reload();
  await expect(notice).toHaveCount(0);

  // Clearing the device dismissal brings it back; turning notifications back on subscribes and hides both.
  await device.evaluate(() => localStorage.removeItem("workshop:notifications-stopped-dismissed"));
  await device.reload();
  await expect(notice).toBeVisible();
  await notice.getByRole("button", { name: "Turn back on" }).click();
  await expect(notice).toHaveCount(0);

  await device.getByRole("button", { name: /^Author/ }).click();
  await expect(device.getByRole("button", { name: "Turn notifications on" })).toHaveCount(0);

  await notifContext.close();
});

test("shows each question's pack name on the Author screen when the learner has multiple packs", async ({
  browser,
}) => {
  const multiContext = await browser.newContext({
    ...devices["Pixel 7"],
    baseURL: `http://127.0.0.1:${AUTHOR_PORT}`,
  });
  const page = await multiContext.newPage();
  await page.route("**/api/author", async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const body = (await response.json()) as {
      packs: { id: string; name: string; notes: string; pacing: unknown }[];
      questions: {
        id: string;
        pack?: string;
        text: string;
        choices: string[];
        asked_at: number;
        answer: string | null;
      }[];
    };
    body.packs.push({
      id: "side",
      name: "Side project",
      notes: "",
      pacing: body.packs[0]?.pacing ?? null,
    });
    body.questions = [
      {
        id: "q-sample",
        pack: "sample",
        text: "More graph cards?",
        choices: ["Yes", "No"],
        asked_at: 1,
        answer: null,
      },
      {
        id: "q-side",
        pack: "side",
        text: "Focus on parsers?",
        choices: [],
        asked_at: 2,
        answer: null,
      },
      {
        id: "q-legacy",
        text: "Older question without a pack?",
        choices: [],
        asked_at: 3,
        answer: null,
      },
    ];
    await route.fulfill({ response, json: body });
  });

  await page.goto(`/author?token=${token()}`);
  const items = page.getByRole("list", { name: "Questions" }).locator(":scope > li");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Sample pack");
  await expect(items.nth(0)).toContainText("More graph cards?");
  await expect(items.nth(1)).toContainText("Side project");
  await expect(items.nth(1)).toContainText("Focus on parsers?");
  await expect(items.nth(2)).toContainText("Older question without a pack?");
  await expect(items.nth(2)).not.toContainText("Sample pack");
  await expect(items.nth(2)).not.toContainText("Side project");

  await multiContext.close();
});

test("makes up a brief for a design prompt without one, and keeps it across a reload", async () => {
  const key = `sample/${UNBRIEFED_DESIGN}`;
  await phone.goto(`/design/${key}`);
  await phone.getByRole("button", { name: "Start the session" }).tap();
  const coach = phone.getByRole("region", { name: "Coach" });
  const ask = async (question: string, answers: number) => {
    await coach.getByLabel("Your question").fill(question);
    await coach.getByRole("button", { name: "Ask the coach" }).tap();
    await expect(coach.locator(".design-turn.coach")).toHaveCount(answers);
    return (await coach.locator(".design-turn.coach").last().textContent()) ?? "";
  };
  // The made-up brief's peak is drawn afresh each time one's made.
  const first = await ask("How many requests at peak?", 1);
  expect(first).toMatch(/^Peak: \d+ requests a second, from 300 clients\.$/);
  // What it says beyond what's asked stays hidden, on the page and from the app.
  await expect(phone.getByText("billing")).toHaveCount(0);
  const sent = await (await phone.request.get(`/api/design/${key}`)).text();
  expect(sent).not.toContain("billing");
  const width = phone.viewportSize()?.width ?? 0;
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );

  // After a reload, the coach answers from the same brief.
  await phone.reload();
  await expect(coach.locator(".design-turn.coach")).toHaveCount(1);
  expect(await ask("And the requests per second again?", 2)).toBe(first);
  // Something the brief doesn't cover is settled, and kept with it.
  await ask("Does each client have quotas?", 3);
  const saved = JSON.parse(
    readFileSync(join(AUTHOR_HOME, "data", "design", "sessions", `${key}.json`), "utf8"),
  ) as { brief: { source: string; text: string; added: string[] } };
  expect(saved.brief.source).toBe("coach");
  expect(saved.brief.text).toContain(first);
  expect(saved.brief.added).toEqual(['It doesn\'t: "Does each client have quotas?"']);
  await phone.getByRole("button", { name: "Stop here for now" }).tap();
  await expect(phone).toHaveURL(/\/design$/);
});
