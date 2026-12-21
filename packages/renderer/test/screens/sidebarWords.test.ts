// The sidebar in every language the window ships: each screen's name and
// Coming soon's fit whole (the features' names are in its menu, which takes
// their width). A name the sidebar cuts with an ellipsis
// hides what the entry is, and the sidebar has no tooltip to show the rest,
// so a translation too long for it fails here, before a person meets it.
// The pseudo-locales, whose words are padded on purpose, are left out:
// the layout checks (pseudo.ts) hold them to their boxes.
// Shows: strings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { languages } from "../../src/lib/i18n.ts";
import { pseudoLocales } from "../../src/lib/pseudo.ts";
import { journey } from "./journey.ts";
import { launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Each piece of text in the sidebar that its box cuts short, with what it says. */
const cut = (page: Page) =>
  page
    .locator("[data-slot=sidebar]")
    .first()
    .evaluate((sidebar) => {
      const out: Array<string> = [];
      for (const el of sidebar.querySelectorAll("*")) {
        const style = getComputedStyle(el);
        if (style.textOverflow !== "ellipsis" || style.display === "none") continue;
        if (el.scrollWidth > el.clientWidth + 1) out.push(el.textContent?.trim() ?? "");
      }
      return out;
    });

const shipped = languages.filter((l) => !(pseudoLocales as ReadonlyArray<string>).includes(l));

test.each(shipped)("in %s, every name in the sidebar fits whole", async (lang) => {
  const { page } = await journey(browser, "fresh", { locale: lang });
  const sidebar = page.locator("[data-slot=sidebar]").first();
  await sidebar.locator("[data-coming-menu]").waitFor();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe(lang);
  // Measured in the window's own fonts, not the narrower fallback shown while they load.
  await page.evaluate(() => document.fonts.ready);
  expect(await cut(page)).toEqual([]);
});
