// The link box holds one link (ARCHITECTURE.md, Adds and subscriptions, "The
// link box holds one link"): several live in the side pane however they came,
// with the same ticks, and the links the clipboard watch offers wait in one
// row until the person opens them.
// Shows: queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, linkBox, openDetails, pasteLinks, pasteRow, routeCore } from "./journey.ts";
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
const open = (page: Page) => row(page).getByRole("button", { name: "Open", exact: true });
const several = (page: Page) => page.getByRole("complementary", { name: "Add several links" });
const severalBox = (page: Page) =>
  several(page).getByRole("textbox", { name: "Links, or any text with links in it" });
const card = (page: Page) => page.getByRole("group", { name: "Pasted link" });
const isAdd = (sent: string) => sent.startsWith('{"method":"add"');
const gone = { _tag: "invalid", message: "gone", problems: [] };
const adds = (core: { requests: () => ReadonlyArray<string> }) => core.requests().filter(isAdd);

test("a link copied while one is typed in the box waits in a row naming how many and their sites, the box untouched and nothing looked up; Open looks both up as one paste", async () => {
  const { page, a11y } = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(page);
  await linkBox(page).fill(a);
  await copy(page, b);
  await expect(page.getByRole("group", { name: "1 copied link, from Fixture site" })).toBeVisible();
  await expect(linkBox(page)).toHaveValue(a);
  await a11y("a copied link waiting beside a typed one");
  // What the box already holds, copied again, is no other link.
  await copy(page, a);
  await expect(row(page)).toHaveAccessibleName("1 copied link, from Fixture site");
  expect(adds(core)).toHaveLength(0);
  await open(page).click();
  await expect(pasteRow(page, "Fixture p001")).toBeVisible();
  await expect(pasteRow(page, "Fixture p002")).toBeVisible();
  await expect(linkBox(page)).toHaveValue("");
  await expect(row(page)).toHaveCount(0);
});

test("links copied one at a time join one row: the first fills an empty box, the second takes it into the row with it, and ones copied while Settings shows join too; the row's ✕ drops them, focus going to the box", async () => {
  const { page, a11y } = await journey(browser, "fresh", { shell: true });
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
  await row(page).getByRole("button", { name: "Dismiss the copied links" }).click();
  await expect(row(page)).toHaveCount(0);
  await expect(linkBox(page)).toBeFocused();
  await expect(linkBox(page)).toHaveValue("");
});

const ways: ReadonlyArray<{
  readonly way: string;
  readonly come: (page: Page) => Promise<unknown>;
}> = [
  {
    way: "one typed, the other pasted",
    come: async (page) => {
      await linkBox(page).fill(unknown);
      await pasteLinks(page, a);
    },
  },
  {
    way: "copied, then the Download shortcut, which starts nothing",
    come: async (page) => {
      await copy(page, a, unknown);
      await expect(row(page)).toBeVisible();
      await linkBox(page).press("ControlOrMeta+Enter");
    },
  },
];
test.each(ways)(
  "two links, one of a site Arroxy doesn't know, $way, show in Several links with that one unticked and nothing looked up",
  async ({ come }) => {
    const { page } = await journey(browser, "fresh", { shell: true });
    const core = await routeCore(page);
    await expect(linkBox(page)).toBeVisible();
    await come(page);
    const groups = several(page).getByRole("list", { name: "Links by site" });
    await expect(groups.getByRole("checkbox", { name: "Fixture site" })).toBeChecked();
    await expect(groups.getByRole("checkbox", { name: "1 other site" })).not.toBeChecked();
    await expect(several(page).getByRole("button", { name: "Look up 1 link" })).toBeEnabled();
    await expect(linkBox(page)).toHaveValue("");
    expect(adds(core)).toHaveLength(0);
  },
);

test("copied links whose look-up the core refuses are kept in Several links, with the one typed beside them, which shows over an open pane", async () => {
  const { page } = await journey(browser, "busy-queue", { shell: true });
  const core = await routeCore(page);
  core.refuse(isAdd, gone, { always: true });
  const details = await openDetails(page);
  await linkBox(page).fill(a);
  await copy(page, b, c);
  await open(page).click();
  await expect(severalBox(page)).toHaveValue([a, b, c].join("\n"));
  await expect(details).toHaveCount(0);
  await expect(linkBox(page)).toHaveValue("");
});

test("a link copied while the box's own is looked up, and one copied once its card shows, wait in the row, the box and its card left as they are", async () => {
  const { page } = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(page);
  const held = core.hold(isAdd);
  await pasteLinks(page, a);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await copy(page, b);
  held.release();
  await expect(row(page)).toHaveAccessibleName("1 copied link, from Fixture site");
  await expect(card(page)).toContainText("Fixture p001");
  await expect(linkBox(page)).toHaveValue(a);
  await copy(page, c);
  await expect(row(page)).toHaveAccessibleName("2 copied links, from Fixture site");
  await expect(card(page)).toContainText("Fixture p001");
  await expect(linkBox(page)).toHaveValue(a);
});

test("a paste of two after a link the core refused takes its place: Download starts those two alone", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const refusal = core.refuse(isAdd, gone, { always: true });
  await pasteLinks(page, a);
  await expect(page.getByText("Nothing added", { exact: true })).toBeVisible();
  await expect(linkBox(page)).toHaveValue(a);
  refusal.lift();
  await pasteLinks(page, `${b}\n${c}`);
  await expect(pasteRow(page, "Fixture p003")).toBeVisible();
  await expect(linkBox(page)).toHaveValue("");
  await linkBox(page).press("ControlOrMeta+Enter");
  await expect(page.getByText(/^Downloading 2/)).toBeVisible();
});

test("a link the clipboard watch put in the box waits in the row once another is pasted, which alone is looked up", async () => {
  const { page } = await journey(browser, "fresh", { shell: true });
  const core = await routeCore(page);
  await expect(linkBox(page)).toBeVisible();
  await copy(page, a);
  await expect(linkBox(page)).toHaveValue(a);
  await pasteLinks(page, `look at ${b}`);
  await expect(card(page)).toContainText("Fixture p002");
  await expect(linkBox(page)).toHaveValue(b);
  await expect(row(page)).toHaveAccessibleName("1 copied link, from Fixture site");
  expect(adds(core).filter((r) => r.includes(a))).toHaveLength(0);
});
