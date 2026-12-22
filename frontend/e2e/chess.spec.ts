import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, devices, expect, type Locator, type Page } from "@playwright/test";
import {
  CHESS_HOME,
  CHESS_LESSON,
  CHESS_MIX,
  CHESS_PLAY,
  CHESS_PORT,
  CHESS_TRACK,
  createChessHome,
} from "./fixture";
import { keptOnDevice, Link, setOffline } from "./network";
import { testWith } from "./server";

const test = testWith({
  home: CHESS_HOME,
  port: CHESS_PORT,
  create: createChessHome,
});

test.describe.configure({ mode: "serial" });

let link: Link;
let context: BrowserContext;
let phone: Page;

const token = () => readFileSync(join(CHESS_HOME, "config", "token"), "utf8").trim();

async function tapMove(page: Page, from: string, to: string, board?: Locator): Promise<void> {
  const root = board ?? page.locator(".chess-board").first();
  await root.locator(`[data-square="${from}"]`).tap();
  await root.locator(`[data-square="${to}"]`).tap();
}

async function dragMove(page: Page, from: string, to: string, board?: Locator): Promise<void> {
  const root = board ?? page.locator(".chess-board").first();
  const fromEl = root.locator(`[data-square="${from}"]`);
  const toEl = root.locator(`[data-square="${to}"]`);
  await fromEl.scrollIntoViewIfNeeded();
  const fromBox = await fromEl.boundingBox();
  const toBox = await toEl.boundingBox();
  expect(fromBox).not.toBeNull();
  expect(toBox).not.toBeNull();
  if (!fromBox || !toBox) return;
  const fx = fromBox.x + fromBox.width / 2;
  const fy = fromBox.y + fromBox.height / 2;
  const tx = toBox.x + toBox.width / 2;
  const ty = toBox.y + toBox.height / 2;
  // Simulate a touch drag via PointerEvents (works identically in mobile Chromium and WebKit,
  // and exercises the lifted-above-finger touch drag path + target square highlight).
  await fromEl.evaluate(
    async (el, coords) => {
      const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
      const init = (x: number, y: number): PointerEventInit => ({
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: x,
        clientY: y,
      });
      el.dispatchEvent(new PointerEvent("pointerdown", init(coords.fx, coords.fy)));
      await frame();
      window.dispatchEvent(new PointerEvent("pointermove", init(coords.fx, coords.fy - 16)));
      await frame();
      window.dispatchEvent(new PointerEvent("pointermove", init(coords.tx, coords.ty)));
      await frame();
      window.dispatchEvent(
        new PointerEvent("pointerup", { ...init(coords.tx, coords.ty), buttons: 0 }),
      );
    },
    { fx, fy, tx, ty },
  );
}

async function assertNoHorizontalOverflow(page: Page, width = 320): Promise<void> {
  const prev = page.viewportSize();
  await page.setViewportSize({ width, height: 640 });
  await page.waitForTimeout(50);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
  if (prev) await page.setViewportSize(prev);
}

test.beforeAll(async ({ browser }) => {
  link = await Link.open(CHESS_PORT);
  context = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 390, height: 844 },
    baseURL: link.url,
  });
  phone = await context.newPage();
  await phone.goto(`/?token=${token()}`);
  await keptOnDevice(phone);
  await expect(phone.locator(".track", { hasText: "Chess" })).toBeVisible();
});

test.afterAll(async () => {
  await context?.close();
  await link?.close();
});

test("chess screen shows all five sections in order and has no sideways scrolling at 320px", async () => {
  await phone.locator(".track", { hasText: "Chess" }).tap();
  await expect(phone).toHaveURL(/\/practice\/pack%3Achess$/);

  const headings = phone.locator(".chess-hub > section > h2");
  await expect(headings).toHaveText([
    "Today's position",
    "Learn",
    "Puzzles",
    "Play it out",
    "Your games",
  ]);
  await expect(phone.locator("#chess-today-heading").locator("..")).toContainText("Not done");
  await expect(phone.locator("#chess-puzzles-heading").locator("..")).toContainText(
    "Finding your level",
  );
  await expect(phone.locator("#chess-play-heading").locator("..")).toContainText(
    "Doubled rooks on the e-file",
  );
  await expect(phone.locator("#chess-games-heading").locator("..")).toContainText(
    "Your username is sent to Lichess",
  );

  await assertNoHorizontalOverflow(phone, 320);
});

test("lesson renders a ```chess diagram, move checks, and skips explain when omitted", async () => {
  await phone.goto(`/lessons/${CHESS_LESSON}`);
  await expect(phone.getByRole("heading", { name: "Back-rank basics" })).toBeVisible();
  await phone.getByRole("button", { name: "Start" }).tap();

  // Segment 1 has a ```chess diagram with Start / Back / Forward controls.
  const diagram = phone.locator(".chess-diagram");
  await expect(diagram).toBeVisible();
  await expect(diagram).toContainText("The rook delivers checkmate on e8.");
  await expect(diagram.locator(".chess-move-counter")).toContainText("0 / 1");
  await diagram.getByRole("button", { name: "Forward" }).tap();
  await expect(diagram.locator(".chess-move-counter")).toContainText("1 / 1 (Re8#)");
  await diagram.getByRole("button", { name: "Start" }).tap();
  await expect(diagram.locator(".chess-move-counter")).toContainText("0 / 1");

  // Segment 1 move check: play Re8# on the check board.
  const checkBoard = phone.locator(".lesson-check .chess-board");
  await expect(checkBoard).toBeVisible();
  await assertNoHorizontalOverflow(phone, 320);
  await tapMove(phone, "e1", "e8", checkBoard);
  await expect(phone.locator(".lesson-check .learn-verdict")).toContainText("Right");
  await phone.getByRole("button", { name: "Continue" }).tap();

  // Segment 2 move check: play Rd8#.
  const checkBoard2 = phone.locator(".lesson-check .chess-board");
  await expect(checkBoard2).toBeVisible();
  await tapMove(phone, "d1", "d8", checkBoard2);
  await expect(phone.locator(".lesson-check .learn-verdict")).toContainText("Right");
  await phone.getByRole("button", { name: "Continue" }).tap();

  // No `explain` step: goes straight to Recap.
  await expect(phone.getByRole("heading", { name: "Recap" })).toBeVisible();
  await phone.getByRole("button", { name: "Done" }).tap();
  await expect(phone).toHaveURL(/\/practice\/pack%3Achess$/);
});

test("line right first time with sound move taken back, wrong move with punishment and drag, keyboard only, choice, and pool offline then synced", async () => {
  await phone.goto(`/practice/${encodeURIComponent(CHESS_TRACK)}`);
  await phone
    .locator("#chess-learn-heading")
    .locator("..")
    .getByRole("button", { name: /Start/ })
    .tap();

  // 1. Line item 1: setup move Kg8 plays after a beat, then sound move Re7 is taken back without
  // penalty, then tap Re8# solves right first time ("✓ Solved", rated good).
  await expect(phone.locator(".chess-status")).toContainText("Your move.", { timeout: 5_000 });
  await assertNoHorizontalOverflow(phone, 320);

  // Sound move (slower mate e1e7) under `best`: taken back, no penalty.
  await tapMove(phone, "e1", "e7");
  await expect(phone.locator(".chess-status")).toContainText(
    "That's a good move, but there's a better one.",
  );
  // Wait for take-back to finish and return to e1.
  await expect(phone.locator('[data-square="e1"] .chess-piece')).toBeVisible({ timeout: 5_000 });

  // Tap-to-move e1 -> e8: right first time (no penalty from the sound move!).
  await tapMove(phone, "e1", "e8");
  await expect(phone.locator(".learn-verdict")).toContainText("Solved");
  await expect(phone.locator(".learn-verdict")).not.toContainText("miss");
  await expect(phone.getByRole("button", { name: "Explore" })).toBeVisible();
  await expect(phone.getByRole("button", { name: "Play on from here" })).toBeVisible();
  await phone.getByRole("button", { name: "Next" }).tap();

  // 2. Line item 2: wrong move d1 -> d2 plays punishing line, reverts, then DRAG d1 -> d8.
  await expect(phone.locator(".chess-status")).toContainText("Your move.");
  await tapMove(phone, "d1", "d2");
  await phone.getByRole("button", { name: "Try again" }).tap({ timeout: 8_000 });
  await expect(phone.locator('[data-square="d1"] .chess-piece')).toBeVisible();

  // Drag d1 to d8.
  await dragMove(phone, "d1", "d8");
  await expect(phone.locator(".learn-verdict")).toContainText("Solved after a miss");
  await phone.getByRole("button", { name: "Next" }).tap();

  // 3. Line item 3: KEYBOARD ONLY move c1 -> c8.
  await expect(phone.locator(".chess-status")).toContainText("Your move.");
  const focused = phone.locator('.chess-board button[tabindex="0"]');
  await focused.focus();
  // Starting focused square is e4: move Left twice (e->c) and Down three times (4->1) to c1.
  await phone.keyboard.press("ArrowLeft");
  await phone.keyboard.press("ArrowLeft");
  await phone.keyboard.press("ArrowDown");
  await phone.keyboard.press("ArrowDown");
  await phone.keyboard.press("ArrowDown");
  await expect(phone.locator('[data-square="c1"]')).toBeFocused();
  await phone.keyboard.press("Enter");
  // Move Up seven times (1->8) to c8 and press Enter.
  for (let i = 0; i < 7; i++) {
    await phone.keyboard.press("ArrowUp");
  }
  await expect(phone.locator('[data-square="c8"]')).toBeFocused();
  await phone.keyboard.press("Enter");
  await expect(phone.locator(".learn-verdict")).toContainText("Solved");
  await phone.getByRole("button", { name: "Next" }).tap();

  // 4. Choice question item.
  await expect(phone.locator(".learn-choices")).toBeVisible();
  await phone.getByRole("button", { name: "Back-rank checkmate" }).tap();
  await expect(phone.locator(".learn-verdict")).toContainText("Right");
  await phone.getByRole("button", { name: "Got it" }).tap();

  // 5. Pool item A: go OFFLINE, solve position, check local attempt has seed, come back online and sync!
  await expect(phone.locator(".chess-status")).toContainText("Your move.", { timeout: 5_000 });
  await setOffline(context, link, true);
  await tapMove(phone, "e1", "e8");
  await expect(phone.locator(".learn-verdict")).toContainText("Solved");

  // Verify the attempt was stored locally with a seed while offline.
  const pendingSeed = await phone.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("workshop:learning") ?? "{}") as {
      attempts?: { item: string; seed?: number }[];
    };
    const a = (saved.attempts ?? []).find((x) => x.item === "chess/05-pool-a");
    return a?.seed ?? null;
  });
  expect(pendingSeed).not.toBeNull();

  // Come back online and sync.
  await setOffline(context, link, false);
  await phone.getByRole("button", { name: "Next" }).tap();
  await expect(phone.locator(".learn-sync")).toHaveText("Saved", { timeout: 10_000 });
});

test("mixed puzzles run reveals pattern and level, and reload stays put", async () => {
  await phone.goto(`/chess/puzzles/${CHESS_MIX}`);
  await expect(phone.locator(".learn-count")).toContainText("Finding your level");
  await assertNoHorizontalOverflow(phone, 320);

  // Reloading stays on the puzzles route.
  await phone.reload();
  await expect(phone).toHaveURL(new RegExp(`/chess/puzzles/${CHESS_MIX}$`));
  await expect(phone.locator(".chess-status")).toContainText("Your move.", { timeout: 5_000 });

  // Solve whichever pool position was drawn (either rook e1->e8 or queen d1->d8).
  const hasRookOnE1 = await phone.locator('[data-square="e1"][aria-label*="white rook"]').count();
  if (hasRookOnE1 > 0) {
    await tapMove(phone, "e1", "e8");
  } else {
    await tapMove(phone, "d1", "d8");
  }
  await expect(phone.locator(".learn-verdict")).toContainText("Pattern:");
  await phone.getByRole("button", { name: "Next" }).tap();
  await expect(phone.locator(".chess-status")).toContainText("Your move.", { timeout: 5_000 });
  await phone.getByRole("button", { name: "Stop" }).tap();
  await expect(phone).toHaveURL(/\/practice\/pack%3Achess$/);
});

test("today's position has its own route, reloads in place, and marks done on the hub", async () => {
  await phone.goto(`/chess/today/${CHESS_MIX}`);
  await expect(phone.locator(".learn-count")).toContainText("Today's position");
  await phone.reload();
  await expect(phone).toHaveURL(new RegExp(`/chess/today/${CHESS_MIX}$`));
  await expect(phone.locator(".chess-status")).toContainText("Your move.", { timeout: 5_000 });

  const hasRookOnE1 = await phone.locator('[data-square="e1"][aria-label*="white rook"]').count();
  if (hasRookOnE1 > 0) {
    await tapMove(phone, "e1", "e8");
  } else {
    await tapMove(phone, "d1", "d8");
  }
  await expect(phone.locator(".learn-verdict")).toContainText("Solved");
  await phone.getByRole("button", { name: "Done" }).tap();
  await expect(phone).toHaveURL(/\/practice\/pack%3Achess$/);
  await expect(phone.locator("#chess-today-heading").locator("..")).toContainText("Done");
});

test("play it out wins against the fake UCI engine and marks done on the hub", async () => {
  await phone.goto(`/chess/play/${CHESS_PLAY}`);
  await expect(phone.getByRole("heading", { name: "Doubled rooks on the e-file" })).toBeVisible();
  await expect(phone.locator(".chess-play-meta")).toContainText("Win by checkmate within 5 moves");
  await assertNoHorizontalOverflow(phone, 320);

  // Move 1: 1. Re8+ -> fake engine plays forced 1... Rxe8 after a beat.
  await tapMove(phone, "e2", "e8");
  await expect(phone.locator('[data-square="e8"][aria-label*="black rook"]')).toBeVisible({
    timeout: 8_000,
  });
  await expect(phone.locator(".chess-status")).toContainText("Re8+");

  // Move 2: 2. Rxe8# -> checkmate -> Aim met!
  await tapMove(phone, "e1", "e8");
  await expect(phone.locator(".learn-verdict")).toContainText("Aim met", { timeout: 8_000 });
  await expect(phone.getByRole("button", { name: "Try again" })).toBeVisible();
  await phone.getByRole("button", { name: "Done" }).tap();
  await expect(phone).toHaveURL(/\/practice\/pack%3Achess$/);
  await expect(phone.locator("#chess-play-heading").locator("..")).toContainText("Done");
});

test("importing a PGN chooses player, runs analysis with fake engine, and reports moments", async () => {
  await phone.goto(`/practice/${encodeURIComponent(CHESS_TRACK)}`);
  const games = phone.locator("#chess-games-heading").locator("..");
  await games.getByRole("tab", { name: "Paste PGN" }).tap();

  const pgn = `[Event "Test Game"]
[Site "https://example.test/game-1"]
[White "LearnerOne"]
[Black "OpponentTwo"]
[Result "0-1"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Bc5 5. h3 d6 6. Nc3 O-O 0-1
`;
  await games.getByLabel("PGN").fill(pgn);
  // Click the detected player button for LearnerOne.
  await games.getByRole("button", { name: "LearnerOne" }).tap();
  await games.getByRole("button", { name: "Import PGN" }).tap();

  await expect(games).toContainText("Analysed 1 game", { timeout: 15_000 });
  await expect(games).toContainText("1 moment");
});
