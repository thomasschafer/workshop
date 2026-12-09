import { expect, type Page } from "@playwright/test";

/**
 * Opens a puzzle from the picker, checking each step took effect. During the event the picker
 * opens on the event's year, so a year click that doesn't land would otherwise open that year's
 * day instead, and a check would wait on the wrong puzzle until it timed out.
 */
export async function pickPuzzle(page: Page, year: number, day: number): Promise<void> {
  const chip = page.locator(".year-chip", { hasText: new RegExp(`^${year}$`) });
  await expect(async () => {
    await chip.click();
    await expect(chip).toHaveClass(/\bselected\b/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.locator(".day", { hasText: new RegExp(`^${day}$`) }).click();
  await expect(page.locator(".puzzle-button")).toHaveText(new RegExp(`^${year} · day ${day}\\b`));
}
