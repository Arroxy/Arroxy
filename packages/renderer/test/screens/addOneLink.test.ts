// The link box holds one link (ARCHITECTURE.md, Adds and subscriptions, "The
// link box holds one link"): several live in the side pane however they came,
// with the same ticks, and the links the clipboard watch offers wait in one
// row until the person opens them.
// Shows: queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, linkBox, pasteLinks, routeCore } from "./journey.ts";
import { answer } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const a = "http://fixture.test/item/p001";
const b = "http://fixture.test/item/p002";
const c = "http://fixture.test/item/p003";
/** A link no site Arroxy knows claims. */
const unknown = "http://example.org/page/17";
const copy = (page: Page, ...links: ReadonlyArray<string>) => answer(page, { copy: links });
const row = (page: Page) => page.getByRole("group", { name: /copied links?, from / });
const isAdd = (sent: string) => sent.startsWith('{"method":"add"');

test("links copied one at a time join one row: the first fills an empty box, the second takes it into the row with it, and ones copied while Settings shows join too, none looked up while it waits; the row's ✕ drops them, focus going to the box", async () => {
  const { page, a11y } = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(page);
  await expect(linkBox(page)).toBeVisible();
  await copy(page, a);
  await expect(linkBox(page)).toHaveValue(a);
  await expect(page.getByText("Link added from clipboard")).toBeVisible();
  await copy(page, b);
  await expect(row(page)).toHaveAccessibleName("2 copied links, from Fixture site");
  await expect(linkBox(page)).toHaveValue("");
  // The toast's Undo has nothing left to undo.
  await expect(page.getByText("Link added from clipboard")).toHaveCount(0, { timeout: SOON_MS });
  await page.getByRole("button", { name: "Settings" }).first().click();
  await copy(page, c);
  await copy(page, unknown);
  await page.getByRole("button", { name: "Downloads" }).first().click();
  await expect(row(page)).toHaveAccessibleName("4 copied links, from Fixture site and example.org");
  await a11y("copied links waiting, the box empty");
  // A copied link is the person's only once they say so: none is looked up before.
  expect(core.requests().filter(isAdd)).toEqual([]);
  await row(page).getByRole("button", { name: "Dismiss the copied links" }).click();
  await expect(row(page)).toHaveCount(0);
  await expect(linkBox(page)).toBeFocused();
  await expect(linkBox(page)).toHaveValue("");
});

const presses: ReadonlyArray<{
  readonly what: string;
  readonly pasted: ReadonlyArray<string>;
  /** Arrives while the button is down, up to the window having it. */
  readonly comes: (page: Page, core: Awaited<ReturnType<typeof routeCore>>) => Promise<unknown>;
  readonly shows: (page: Page) => Promise<unknown>;
  readonly starts: RegExp;
}> = [
  {
    what: "a link is copied elsewhere, whose row comes over it",
    pasted: [a],
    comes: (page) => copy(page, b),
    shows: (page) => expect(row(page)).toBeVisible(),
    starts: /^Started 1 download/,
  },
  {
    what: "a second link joins the one being read, whose paste takes its place",
    pasted: [a, b],
    // The window asks for a paste's own links once it has the paste: here, the one both make.
    comes: (_, core) =>
      expect
        .poll(() => {
          const sent = core.requests();
          const second = sent.findIndex((r) => isAdd(r) && r.includes(b));
          const own = (r: string) => r.includes('"quietLookUp":true') && r.includes('"add":[');
          return second >= 0 && sent.slice(second).some(own);
        })
        .toBe(true),
    shows: (page) => expect(linkBox(page)).toHaveValue(""),
    starts: /^Downloading 2/,
  },
];
test.each(presses)(
  "Download, pressed as $what, stays under the pointer until it is let go, and starts what was pasted",
  async ({ pasted, comes, shows, starts }) => {
    const { page } = await journey(browser, "fresh", { shell: true, everything: true });
    const core = await routeCore(page);
    await expect(linkBox(page)).toBeVisible();
    const held = core.hold(isAdd);
    for (const link of pasted) {
      await pasteLinks(page, link);
      await expect.poll(() => held.asked).toBeGreaterThan(0);
    }
    const download = page.getByRole("button", { name: "Download", exact: true });
    await download.hover();
    const at = (await download.boundingBox())!;
    await page.mouse.down();
    held.release();
    await comes(page, core);
    // What came is drawn by the second frame.
    await page.evaluate(
      () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
    );
    // A pressed button is drawn 1 px lower.
    const now = await download.boundingBox();
    expect(now).toMatchObject({ x: at.x, width: at.width });
    expect(Math.abs(now!.y - at.y)).toBeLessThan(2);
    await page.mouse.up();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: starts })).toBeVisible();
    await shows(page);
  },
);
