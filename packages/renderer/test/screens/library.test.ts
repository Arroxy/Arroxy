// The Library on a real core: what it shows of everything downloaded, a
// course's own page, and taking things out, back and to the trash.
// Shows: library, nav.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The entries that show, by the one label each has. */
const entries = (page: Page) => page.getByRole("grid", { name: "Library" }).getByRole("row");
const shows = async (page: Page, ...names: ReadonlyArray<RegExp>) => {
  await expect(entries(page)).toHaveCount(names.length);
  // Those downloaded side by side end in either order.
  for (const name of names)
    await expect(entries(page).and(page.getByRole("row", { name }))).toHaveCount(1);
};
const chip = (page: Page, name: RegExp) =>
  page.getByRole("group", { name: "Show", exact: true }).getByRole("button", { name });

const course = /^Watercolour from zero, 3 of 4, Course, 1 didn't arrive$/;
const bread = /^Making bread at home, /;
const album = /^Dusk, 3 tracks, Album, Northern Lights$/;
const maps = /^A short history of maps, Not found$/;

test("the Library shows each thing downloaded once, a course as one that says a lesson didn't arrive; its page gets that lesson; what is taken out leaves, waits under Taken out and comes back; the trash asks first, naming what stays; and as a table it goes by name both ways", async () => {
  const { page } = await journey(browser, "library");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await shows(page, course, bread, album, maps);
  await chip(page, /^Music/).click();
  await shows(page, album);
  await chip(page, /^Media/).click();

  // The course's page, by the keyboard, and back to where the person was.
  await entries(page).filter({ hasText: "Watercolour" }).focus();
  await page.keyboard.press("Enter");
  const lessons = page.getByRole("grid", { name: "Watercolour from zero" }).getByRole("row");
  await expect(lessons).toHaveText([
    /Brushes and paper/,
    /Your first wash/,
    /Mixing greens.*Cancelled/,
    /Skies/,
    /Wet on wet.*Taken out/,
  ]);
  const get = page.getByRole("button", { name: "Get the missing one" });
  await get.click();
  await expect(get).toHaveCount(0);
  await expect(lessons.nth(2)).not.toContainText(/Cancelled|On its way/);
  await lessons.nth(2).focus();
  await page.keyboard.press("Escape");
  const back = entries(page).filter({ hasText: "Watercolour" });
  await expectFocus(page, back, "the course");
  await expect(back).toHaveAccessibleName(/^Watercolour from zero, 4 lessons, Course, /);

  // Taken out, its files stay, and the message brings it back.
  await entries(page).filter({ hasText: "Dusk" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Take out of the Library" }).click();
  await expect(entries(page).filter({ hasText: "Dusk" })).toHaveCount(0);
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Taken out" }).click();
  await page.keyboard.press("Escape");
  await shows(page, /^Wet on wet, /, /^Spring garden tour, /, album);
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Put back" }).click();
  await shows(page, /^Wet on wet, /, /^Spring garden tour, /);
  await page.getByRole("button", { name: "Stop filtering by Taken out" }).click();
  await expect(entries(page).filter({ hasText: "Dusk" })).toHaveCount(1);

  // The trash says how many files go and what stays, and leaving the question keeps them.
  await entries(page).filter({ hasText: "Watercolour" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to trash…" }).click();
  const question = page.getByRole("dialog", { name: "Move 4 files to the trash?" });
  await expect(question).toContainText("Wet on wet: you took it out of the Library by itself");
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(question).toHaveCount(0);
  await expect(entries(page).filter({ hasText: "Watercolour" })).toHaveCount(1);

  // As a table, a heading orders it, and the other way round.
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const names = entries(page).filter({ hasNot: page.getByRole("columnheader") });
  const head = page.getByRole("columnheader", { name: "Name", exact: true }).getByRole("button");
  await head.click();
  await expect(names).toHaveText([/^A short history/, /^Dusk/, /^Making bread/, /^Watercolour/]);
  await head.click();
  await expect(names).toHaveText([/^Watercolour/, /^Making bread/, /^Dusk/, /^A short history/]);
});
