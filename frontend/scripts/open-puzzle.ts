import { expect, type Page } from "@playwright/test";

/**
 * Opens a puzzle, whether the page shows the picker or already has the puzzle open, as a page
 * loaded soon after opening it may or may not, depending on whether that was saved yet.
 */
export async function openPuzzle(page: Page, year: number, day: number): Promise<void> {
  // The header names the open puzzle, or offers to go back to it from the picker.
  const header = page.locator(".puzzle-button", {
    hasText: new RegExp(`^${year} · day ${day}\\b`),
  });
  await page.locator(".picker").or(header).first().waitFor();
  if (await header.isVisible()) return;
  await pickPuzzle(page, year, day);
  await expect(header).toBeVisible();
}

/**
 * Opens a puzzle from the picker, checking the year took effect first. During the event the
 * picker opens on the event's year, so a year click that didn't land would otherwise open that
 * year's day instead, and a check would wait on the wrong puzzle until it timed out.
 */
async function pickPuzzle(page: Page, year: number, day: number): Promise<void> {
  const chip = page.locator(".year-chip", { hasText: new RegExp(`^${year}$`) });
  await expect(async () => {
    await chip.click();
    await expect(chip).toHaveClass(/\bselected\b/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.locator(".day", { hasText: new RegExp(`^${day}$`) }).click();
}
