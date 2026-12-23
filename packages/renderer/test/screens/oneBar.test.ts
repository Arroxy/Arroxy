// The window's buttons over Arroxy's top row (DESIGN.md, One bar), which
// the system lays there on Windows and Linux and a browser doesn't: the
// journey gives the page the room Electron says they take, on either side.
// That Electron says it is the shell's app.journey.test.ts's to show.
// Shows: queue, done, details, explore, profiles, settings, nav, firstStart.
import { readFileSync } from "node:fs";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** How far the buttons come in from the window's left and right. */
interface Buttons {
  readonly left: number;
  readonly right: number;
}
// Windows' three, GNOME's moved to the left, and a desktop with some at each end.
const SIDES: ReadonlyArray<Buttons> = [
  { left: 0, right: 138 },
  { left: 113, right: 0 },
  { left: 44, right: 82 },
];
const HEIGHT = 47;

/** Has the system lay its buttons over the page so, from now on. */
const lay = (p: Page, b: Buttons) =>
  p.evaluate(
    ([b, height]) => {
      const nav = navigator as unknown as { windowControlsOverlay: EventTarget };
      if (!(nav.windowControlsOverlay instanceof EventTarget) || !("__laid" in nav))
        Object.defineProperties(navigator, {
          __laid: { value: true },
          windowControlsOverlay: { value: new EventTarget() },
        });
      Object.assign(nav.windowControlsOverlay, {
        visible: true,
        getTitlebarAreaRect: () =>
          new DOMRect(b.left, 0, window.innerWidth - b.left - b.right, height),
      });
      const root = document.documentElement;
      root.style.setProperty("--buttons-left", `${b.left}px`);
      root.style.setProperty("--buttons-right", `${b.right}px`);
      root.style.setProperty("--buttons-height", `${height}px`);
      nav.windowControlsOverlay.dispatchEvent(new Event("geometrychange"));
    },
    [b, HEIGHT] as const,
  );

/** What a person sees or presses that lies under the buttons, by its words. */
const under = (p: Page, b: Buttons) =>
  p.evaluate(
    ([b, height]) => {
      const areas = [
        { from: 0, to: b.left },
        { from: window.innerWidth - b.right, to: window.innerWidth },
      ];
      const said = (el: Element) =>
        `${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40)}"`;
      const found = new Set<string>();
      for (const { from, to } of areas)
        for (let x = from + 2; x < to; x += 4)
          for (let y = 2; y < height; y += 4) {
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
                if (q.left <= x && x <= q.right && q.top <= y && y <= q.bottom)
                  found.add(said(el!));
            }
          }
      return [...found];
    },
    [b, HEIGHT] as const,
  );

/** The name of the button that opens Several links' pane, in `locale`'s words. */
const severalLinks = (locale: string) =>
  (
    JSON.parse(
      readFileSync(new URL(`../../src/locales/${locale}.json`, import.meta.url), "utf8"),
    ) as { readonly several: { readonly button: string } }
  ).several.button;

const screens = (p: Page) =>
  p.locator("[data-slot=sidebar] [data-sidebar=menu-button]:not([data-coming-menu])");

test.each(["en", "ar"])(
  "in %s, nothing on any screen lies under the window's buttons, whichever side they are on, with the sidebar open or as icons, in a wide window and a narrow one, a side pane open or not",
  async (locale) => {
    const { page: p } = await journey(browser, "item-question", { locale, shell: true });
    await screens(p).first().waitFor();
    const covered: Array<string> = [];
    const look = async (where: string) => {
      for (const b of SIDES) {
        await lay(p, b);
        for (const what of await under(p, b))
          covered.push(`${where}, ${b.left} left and ${b.right} right: ${what}`);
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

test("beside the window's own ×, a side pane's close moves to the pane's start, and stays at its end where the buttons are elsewhere", async () => {
  const { page: p } = await journey(browser, "item-question");
  await p.locator("[role=row][data-key]").first().click();
  const pane = p.locator("[data-pane]");
  const close = pane.locator("[data-slot=pane-close]");
  const fromStart = async () => (await close.boundingBox())!.x - (await pane.boundingBox())!.x;
  await lay(p, { left: 113, right: 0 });
  await expect.poll(fromStart).toBeGreaterThan(200);
  await lay(p, { left: 0, right: 138 });
  await expect.poll(fromStart).toBeLessThan(40);
  await close.click();
  await pane.waitFor({ state: "detached" });
  // The paste bar's pane too, which it draws there from the main area.
  await p.getByRole("button", { name: "Several links", exact: true }).click();
  await expect.poll(fromStart).toBeLessThan(40);
});

test("where the window is too short for an empty Downloads beside a pane, the top row stays at its top and the rest scrolls under it", async () => {
  const { page: p } = await journey(browser, "fresh");
  await lay(p, { left: 0, right: 138 });
  await p.setViewportSize({ width: 1100, height: 520 });
  await p.getByRole("button", { name: "Several links", exact: true }).click();
  await p.locator("[data-pane] textarea").waitFor();
  const words = p.getByText("Paste a link above to download it.");
  await words.scrollIntoViewIfNeeded();
  await words.waitFor();
  const row = await p
    .locator(".top-row", { has: p.getByRole("heading", { name: "Downloads" }) })
    .boundingBox();
  expect(row!.y).toBe(0);
  const box = (await words.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(520);
});

test("first start leaves the window's buttons an empty row, and none in a browser", async () => {
  const { page: p } = await journey(browser, "first-start");
  await p.getByRole("heading", { name: "Welcome to Arroxy" }).waitFor();
  const strip = async () => (await p.locator(".top-row").boundingBox())!.height;
  expect(await strip()).toBe(0);
  await lay(p, { left: 0, right: 138 });
  expect(await strip()).toBe(HEIGHT);
  expect(await under(p, { left: 0, right: 138 })).toEqual([]);
});
