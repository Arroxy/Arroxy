// Done's and the queue's bars on a phone in a language people read, beside
// the pseudo-locale walks (pseudo.ts): French runs longer than English.
// Shows: done, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { journey } from "./journey.ts";
import { barsHold, resizeTo } from "./pseudo.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test.each([
  ["busy-queue", 0],
  ["ended-downloads", 1],
])(
  "on a phone, in French, %s's bar holds its controls whole and side by side, and its search circle opens over them",
  async (scenario, screen) => {
    const { page } = await journey(browser, scenario, { locale: "fr" });
    await page
      .locator("[data-slot=sidebar] [data-sidebar=menu-button]:not([data-coming-menu])")
      .nth(screen)
      .click();
    await page.locator("#main [role=row][data-key], [role=grid] [role=row]").first().waitFor();
    await page.setViewportSize({ ...page.viewportSize()!, height: 640 });
    await resizeTo(page, 360);
    await expect.poll(() => page.locator("[data-slot=find-box]").count()).toBe(1);
    expect(await barsHold(page)).toEqual([]);
  },
);
