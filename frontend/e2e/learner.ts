// What tests of the app's own scheduling set up: a clock to move on, and a deck to start from.
import type { BrowserContext, Page } from "@playwright/test";
import { type Link, setOffline } from "./network";

/** Gives `page` a clock that can be moved on, and returns how. Call before it opens the app. */
export async function movableClock(page: Page): Promise<(minutes: number) => Promise<void>> {
  await page.addInitScript(() => {
    const realNow = Date.now.bind(Date);
    let shift = 0;
    Date.now = () => realNow() + shift;
    Object.assign(window, {
      advanceMinutes: (minutes: number) => {
        shift += minutes * 60_000;
      },
    });
  });
  return (minutes) =>
    page.evaluate(
      (m) => (window as unknown as { advanceMinutes: (n: number) => void }).advanceMinutes(m),
      minutes,
    );
}

/**
 * Has every deck the server sends `page` changed by `change` first, then returns how to take its
 * context offline, after which the app keeps to the changed deck. The app syncs whenever a
 * screen opens, so decks stay changed until nothing can reach the server: a sync that got through
 * unchanged would put the server's own deck in its place.
 */
export async function startFromDeck<Deck>(
  context: BrowserContext,
  link: Link,
  page: Page,
  change: (deck: Deck) => void,
): Promise<() => Promise<void>> {
  const syncs = "**/api/learning/sync*";
  await page.route(syncs, async (route) => {
    const response = await route.fetch().catch(() => null);
    // The link was cut while the sync was on its way.
    if (response === null) return route.abort("internetdisconnected");
    const deck = (await response.json()) as Deck;
    change(deck);
    await route.fulfill({ response, json: deck });
  });
  return async () => {
    await setOffline(context, link, true);
    await page.unrouteAll({ behavior: "wait" });
  };
}
