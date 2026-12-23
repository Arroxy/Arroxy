// A part of the window that fails while drawing fails alone (CrashGuard).
// Shows: details, done, feedback, profiles, queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, openDetails } from "./journey.ts";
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

test("a side pane that fails while drawing says so in its place with Close, which closes it, the screen beside it working all along", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  const row = page.locator("#main [role=row][data-key]").filter({ hasText: "Fixture q002" });
  const details = await openDetails(page, row);
  await details.getByRole("tab", { name: "Steps" }).click();
  await breakIntl(page, "DisplayNames");
  await details.getByRole("tab", { name: "Files" }).click();
  // The message stands in for the whole pane.
  const alert = page.getByRole("alert").filter({ hasText: stopped });
  await expect(alert).toBeFocused();
  await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);
  await expect(row).toBeVisible();
  await lift(page);
  await alert.getByRole("button", { name: "Close" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Download details" })).toHaveCount(0);
  await expect(row).toBeVisible();
});

test("a crash reaches the diagnostics a feedback report would carry: which part, its message, and its stacks by the code's own names, with no address before their paths", async () => {
  const { page } = await journey(browser, "feedback-intake");
  // Lists in words are drawn beside the screens too, so the window fails whole.
  await breakIntl(page, "ListFormat");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /^Profiles/ })
    .click();
  const alert = page.getByRole("alert").filter({ hasText: stopped });
  await expect(alert).toBeFocused();
  await lift(page);
  await alert.getByRole("button", { name: "Reload" }).click();
  await page.getByRole("navigation").getByRole("button", { name: "Feedback", exact: true }).click();
  await page.getByRole("button", { name: "What a report contains" }).click();
  const shown = page.getByRole("textbox", { name: "The diagnostics a report would carry" });
  await expect(shown).toHaveValue(/"part": "root"/);
  const text = await shown.inputValue();
  expect(text).toContain('"message": "drawing failed"');
  // The words' hook that threw and the component drawing them, as the code names them.
  expect(text).toMatch(/at useText \(\/assets\/index-[^)]+\.js:\d+:\d+\)/);
  expect(text).toMatch(/at Frame \(\/assets\/index-[^)]+\.js:\d+:\d+\)/);
  expect(text).not.toMatch(/https?:\/\//);
});

test("Send feedback on a screen's crash opens the form with the crash already in what a report contains", async () => {
  const { page } = await journey(browser, "feedback-intake");
  // Only a Coming page whose stage has other entries lists them in parts.
  await page.evaluate(() => {
    Intl.ListFormat.prototype.formatToParts = () => {
      throw new Error("drawing failed");
    };
  });
  await page.getByRole("navigation").getByRole("button", { name: "Coming soon" }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: /^Subscriptions/ })
    .click();
  const alert = page.locator("#main").getByRole("alert").filter({ hasText: stopped });
  await alert.getByRole("button", { name: "Send feedback" }).click();
  await page.getByRole("button", { name: "What a report contains" }).click();
  const shown = page.getByRole("textbox", { name: "The diagnostics a report would carry" });
  await expect(shown).toHaveValue(/"message": "drawing failed"/);
  expect(await shown.inputValue()).toMatch(/"part": "coming"/);
});

test("a promise no one awaited that fails reaches the diagnostics as the window's", async () => {
  const { page } = await journey(browser, "feedback-intake");
  // The event a rejection no one handled fires; a real one would also fail
  // the journey, which counts every error the page throws.
  await page.evaluate(() =>
    dispatchEvent(
      new PromiseRejectionEvent("unhandledrejection", {
        promise: Promise.resolve(),
        reason: new Error("nobody waited"),
      }),
    ),
  );
  await page.getByRole("navigation").getByRole("button", { name: "Feedback", exact: true }).click();
  await page.getByRole("button", { name: "What a report contains" }).click();
  const shown = page.getByRole("textbox", { name: "The diagnostics a report would carry" });
  await expect(shown).toHaveValue(/"part": "promise"/);
  expect(await shown.inputValue()).toContain('"message": "nobody waited"');
});
