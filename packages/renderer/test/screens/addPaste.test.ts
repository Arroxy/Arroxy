// The paste itself on a real core: Paste, and a Download or a Clear pressed
// while a pasted link is looked up.
// Shows: profiles, queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  journey,
  linkBox,
  pasteLinks,
  pasteRow,
  routeCore,
  settingsLine,
  tabTo,
} from "./journey.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Paste, reached and pressed by keys alone, looks the copied links up into the paste, or where the page may not read the clipboard names the keys that paste, and says when the clipboard has no text, until the next Paste; a paste of one link into the box or onto a button fills the box with it, its card showing what it is; the box's ✕, its hint saying so, clears the paste and the box, focus staying in the box", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const paste = page.getByRole("button", { name: "Paste", exact: true });
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(/^Arroxy can't read the clipboard here\. Press (⌘V|Ctrl\+V)/),
  ).toBeVisible();
  await expect(box).toBeFocused();

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  const empty = page.getByText(/^The clipboard has no text yet\./);
  await expect(empty).toBeVisible();
  await expect(box).toHaveValue("");
  // Under the pointer it doesn't leave by itself, so what takes it away is the next Paste.
  await empty.hover();
  await page.evaluate(() =>
    navigator.clipboard.writeText("http://fixture.test/item/q001 http://fixture.test/item/q002"),
  );
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  await expect(empty).toHaveCount(0, { timeout: SOON_MS });
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: "Download 2", disabled: false })).toBeVisible();

  // A paste of one link with focus in the box fills it and replaces the paste.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q003"));
  await box.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(box).toHaveValue("http://fixture.test/item/q003");
  await expect(pasteRow(page, "q003")).toContainText("Looked up, ready to download");
  // A paste with focus on a button is the bar's too.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q004"));
  await settingsLine(page)
    .getByRole("button", { name: /^Profile: / })
    .focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q004")).toBeVisible();
  await expect(pasteRow(page, "q003")).toHaveCount(0);
  await expect(box).toHaveValue("http://fixture.test/item/q004");
  await expect(pasteRow(page, "q004")).toContainText("Looked up, ready to download");
  // The ✕ is the box's next stop.
  const clear = page.getByRole("button", { name: "Clear the pasted links" });
  await box.focus();
  await tabTo(page, clear, "Clear the pasted links");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Clear the pasted links",
  );
  await page.keyboard.press("Enter");
  await expect(pasteRow(page, "q004")).toHaveCount(0);
  await expect(box).toHaveValue("");
  // Focus goes back to the box, where the next paste goes.
  await expect(box).toBeFocused();

  // The box's ✕, with a paste of several, takes out the paste.
  await pasteLinks(page, "http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await expect(pasteRow(page, "q002")).toBeVisible();
  await tabTo(page, clear, "Clear the pasted links");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  await expect(box).toBeFocused();
  await a11y("the paste cleared");
});

const first = "http://fixture.test/item/file";
const other = "http://fixture.test/item/p001";
const download = (page: Page, tile = "Download") =>
  page.getByRole("button", { name: tile, exact: true, disabled: false });

test("a Download pressed while its link is looked up starts it though the person went to another screen, and it shows in Downloads once finished", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await download(page).click();
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: /^Profiles/ }).click();
  held.release();
  await expect
    .poll(() => core.requests().filter((r) => r.startsWith('{"method":"edit"')).length)
    .toBeGreaterThan(0);
  await nav.getByRole("button", { name: /^Downloads/ }).click();
  await expect(
    page
      .getByRole("rowgroup")
      .filter({ hasText: /^(Today|Yesterday)/ })
      .locator("[role=row][data-key]"),
  ).toHaveCount(1);
});

test("Clear, pressed after a Download while the pasted link is looked up, leaves the box empty, starts nothing and clears the paste the look-up made", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, first);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await download(page).click();
  await page.getByRole("button", { name: "Clear the box" }).click();
  await expect(linkBox(page)).toHaveValue("");
  held.release();
  const cleared = (r: string) => r.startsWith('{"method":"edit"') && r.includes('"clear":true');
  await expect.poll(() => core.requests().filter(cleared).length).toBe(1);
  await expect(linkBox(page)).toBeEditable();
  await expect(linkBox(page)).toHaveValue("");
  // Nothing started: no Download was sent for it, by the time a later paste is looked up.
  await pasteLinks(page, other);
  await expect(page.getByText("Looked up, ready to download")).toBeVisible();
  expect(
    core.requests().filter((r) => r.startsWith('{"method":"edit"') && r.includes('"accept"')),
  ).toEqual([]);
});
