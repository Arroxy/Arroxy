// The sidebar in every language the window ships: each screen's name and
// Coming soon's fit whole (the features' names are in its menu, which takes
// their width). A name the sidebar cuts with an ellipsis
// hides what the entry is, and the sidebar has no tooltip to show the rest,
// so a translation too long for it fails here, before a person meets it.
// The pseudo-locales, whose words are padded on purpose, are left out:
// the layout checks (pseudo.ts) hold them to their boxes. The update's item
// takes a second line for long words, so it is held to them too.
// Shows: strings.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { languages } from "../../src/lib/i18n.ts";
import { pseudo, pseudoLocales } from "../../src/lib/pseudo.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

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

/** What the update's item says in `lang` on offer, downloading, ready and failed. */
const itemWords = (lang: string) => {
  const padded = (pseudoLocales as ReadonlyArray<string>).includes(lang);
  const file = new URL(`../../src/locales/${padded ? "en" : lang}.json`, import.meta.url);
  const { offered, downloading, ready, failed } = (
    JSON.parse(readFileSync(file, "utf8")) as {
      update: { item: Record<"offered" | "downloading" | "ready" | "failed", string> };
    }
  ).update.item;
  return [offered, downloading, ready, failed].map((w) =>
    pseudo(lang, w.replace("{version}", "99.0.0").replace("{percent}", "100%")),
  );
};

/** Which of those don't fit the item, each put where the window itself put the offer's. */
const cutInItem = async (page: Page, lang: string) => {
  const words = page.locator("[data-slot=sidebar] [data-update-item] > span").first();
  const all = itemWords(lang);
  await expect(words).toHaveText(all[0]!);
  await page.evaluate(() => document.fonts.ready);
  const out: Array<string> = [];
  for (const w of all) {
    const fits = await words.evaluate((el, w) => {
      el.textContent = w;
      // Its own box, and the item's, which grows with a second line.
      return [el, el.parentElement!].every(
        (b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1,
      );
    }, w);
    if (!fits) out.push(w);
  }
  return out;
};

test.each(shipped)(
  "in %s, every name in the sidebar fits whole, and so does the update's item on offer, downloading, ready and failed",
  async (lang) => {
    const { page } = await journey(browser, "update-command", { locale: lang });
    const sidebar = page.locator("[data-slot=sidebar]").first();
    await sidebar.locator("[data-coming-menu]").waitFor();
    expect(await page.evaluate(() => document.documentElement.lang)).toBe(lang);
    // Measured in the window's own fonts, not the narrower fallback shown while they load.
    await page.evaluate(() => document.fonts.ready);
    expect(await cut(page)).toEqual([]);
    expect(await cutInItem(page, lang)).toEqual([]);
  },
);

test.each(pseudoLocales)(
  "in %s, the update's item fits whole on offer, downloading, ready and failed",
  async (lang) => {
    const { page } = await journey(browser, "update-command", { locale: lang });
    expect(await cutInItem(page, lang)).toEqual([]);
  },
);
