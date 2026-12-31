// The window's buttons over Arroxy's top row (DESIGN.md, One bar), which
// the system lays there and a browser doesn't: the journey gives the page
// the room Electron says they take, on either side.
// That Electron says it is the shell's app.journey.test.ts's to show.
// Shows: agents, details, explore, nav, profiles, queue, settings, signins.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { type Buttons, lay, overlaid } from "./overlay.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const HEIGHT = 47;
// Windows' three, GNOME's moved to the left, and a desktop with some at each end.
const SIDES: ReadonlyArray<Buttons> = [
  { left: 0, right: 138, height: HEIGHT },
  { left: 113, right: 0, height: HEIGHT },
  { left: 44, right: 82, height: HEIGHT },
];

/** A journey whose page finds the overlay as it loads, as the app's does, with no buttons until `lay`. */
const opened = async (name: string, o?: Parameters<typeof journey>[2]) =>
  (await openedWith(name, o)).page;
/** The same, with the journey's scenario. */
const openedWith = async (name: string, o?: Parameters<typeof journey>[2]) => {
  const { page: p, scenario } = await journey(browser, name, o);
  await p.addInitScript(overlaid);
  await p.reload();
  return { page: p, scenario };
};

/** What a person sees or presses that lies under the buttons, by its words. */
const under = (p: Page, b: Buttons) =>
  p.evaluate((b) => {
    const areas = [
      { from: 0, to: b.left },
      { from: window.innerWidth - b.right, to: window.innerWidth },
    ];
    const said = (el: Element) =>
      `${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40)}"`;
    const found = new Set<string>();
    for (const { from, to } of areas)
      for (let x = from + 2; x < to; x += 4)
        for (let y = 2; y < b.height; y += 4) {
          const el = document.elementFromPoint(x, y);
          const thing = el?.closest(
            "button, a, input, select, img, svg, h1, h2, h3, [tabindex='0']",
          );
          if (thing) found.add(said(thing));
          // Words of their own, outside any control.
          for (const t of el?.childNodes ?? []) {
            if (t.nodeType !== Node.TEXT_NODE || !t.textContent?.trim()) continue;
            const r = document.createRange();
            r.selectNodeContents(t);
            for (const q of r.getClientRects())
              if (q.left <= x && x <= q.right && q.top <= y && y <= q.bottom) found.add(said(el!));
          }
        }
    return [...found];
  }, b);

/** Whether the sidebar lies over the button that shows and hides it. */
const overToggle = (p: Page) =>
  p.evaluate(() =>
    [...document.querySelectorAll("[data-slot=sidebar-inset] [data-sidebar=trigger]")].some((t) => {
      const r = t.getBoundingClientRect();
      return [r.left + 2, (r.left + r.right) / 2, r.right - 2].some((x) =>
        document.elementFromPoint(x, r.top + r.height / 2)?.closest("[data-slot=sidebar]"),
      );
    }),
  );

/** The name of the button that opens Several links' pane, in `locale`'s words. */
const severalLinks = (locale: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../../src/locales/${locale}.json`, import.meta.url), "utf8"),
    ) as { readonly several: { readonly button: string } }
  ).several.button;

// Not the community's links: a click would open their real web pages.
const screens = (p: Page) =>
  p.locator("[data-slot=sidebar] [data-sidebar=menu-button]:not([data-coming-menu], a)");

test.each(["en", "ar"])(
  "in %s, nothing on any screen lies under the window's buttons, whichever side they are on, with the sidebar open or as icons, in a wide window and a narrow one, a side pane open or not",
  async (locale) => {
    const p = await opened("item-question", { locale, shell: true });
    await screens(p).first().waitFor();
    const covered: Array<string> = [];
    const look = async (where: string) => {
      for (const b of SIDES) {
        await lay(p, b);
        for (const what of await under(p, b))
          covered.push(`${where}, ${b.left} left and ${b.right} right: ${what}`);
        // Nor does the sidebar's head, which the buttons share, lie over the row's own start.
        if (await overToggle(p))
          covered.push(`${where}, ${b.left} left and ${b.right} right: the sidebar's button`);
      }
    };
    const count = await screens(p).count();
    expect(count).toBeGreaterThan(4);
    for (const sidebar of ["open", "icons"]) {
      await p.setViewportSize({ width: 1100, height: 760 });
      if (sidebar === "icons") await p.keyboard.press("ControlOrMeta+b");
      for (let i = 0; i < count; i++) {
        await screens(p).nth(i).click();
        for (const width of [1100, 800, 640]) {
          await p.setViewportSize({ width, height: 760 });
          await look(`screen ${i}, ${width} px, sidebar ${sidebar}`);
        }
        await p.setViewportSize({ width: 1100, height: 760 });
      }
      await screens(p).first().click();
      await p.locator("[role=row][data-key]").first().click();
      await p.locator("[data-pane]").waitFor();
      for (const width of [1300, 800]) {
        await p.setViewportSize({ width, height: 760 });
        await look(`a download's details, ${width} px, sidebar ${sidebar}`);
      }
      // A pane drawn into its place from the paste bar, as every pane of a paste is.
      await screens(p).first().click();
      await p.setViewportSize({ width: 1300, height: 760 });
      await p.getByRole("button", { name: severalLinks(locale), exact: true }).click();
      await p.locator("[data-pane] textarea").waitFor();
      for (const width of [1300, 800]) {
        await p.setViewportSize({ width, height: 760 });
        await look(`Several links, ${width} px, sidebar ${sidebar}`);
      }
      await p.keyboard.press("Escape");
    }
    expect(covered).toEqual([]);
  },
);
