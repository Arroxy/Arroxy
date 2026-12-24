// A part of the window that fails while drawing fails alone (CrashGuard).
// Shows: done, queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Each of `Intl`'s formatters named throws until lifted: a date or a time,
// as Done's rows draw, or a language's name, as a download's Files draw.
const breakIntl = (page: Page, name: "DateTimeFormat" | "DisplayNames" | "ListFormat") =>
  page.evaluate((name) => {
    const intl = Intl as unknown as Record<string, unknown>;
    const real = intl[name];
    intl[name] = function () {
      throw new Error("drawing failed");
    };
    (globalThis as { lift?: () => void }).lift = () => {
      intl[name] = real;
    };
  }, name);
const lift = (page: Page) => page.evaluate(() => (globalThis as { lift?: () => void }).lift?.());
const stopped = "This part of the window stopped working.";

test("a screen that fails while drawing says so in its place, focused, the sidebar still there and another screen drawn as ever, with no Send feedback where the core takes no feedback, and Reload draws the screen afresh once it can, focus in it", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await breakIntl(page, "DateTimeFormat");
  const nav = (name: RegExp) => page.getByRole("navigation").getByRole("button", { name });
  await nav(/^Done/).click();
  const alert = page.locator("#main").getByRole("alert").filter({ hasText: stopped });
  await expect(alert).toBeFocused();
  await nav(/^Downloads/).click();
  await expect(alert).toHaveCount(0);
  await expect(page.locator("#main [role=row][data-key]").first()).toBeVisible();
  await nav(/^Done/).click();
  // This core has no address for feedback, so the sidebar offers none either.
  await expect(alert.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Send feedback" })).toHaveCount(0);
  // A Reload that fails again leaves focus on the message.
  await alert.getByRole("button", { name: "Reload" }).click();
  await expect(alert).toBeFocused();
  await lift(page);
  await alert.getByRole("button", { name: "Reload" }).click();
  await expect(
    page.getByRole("grid", { name: "Done" }).getByRole("row").filter({ hasText: "Fixture" }),
  ).toHaveCount(3);
  // The screen's first control, its bar's sidebar button.
  await expect(
    page.locator("#main").getByRole("button", { name: "Hide the sidebar" }),
  ).toBeFocused();
});
