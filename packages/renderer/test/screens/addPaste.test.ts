// The paste itself on a real core: Paste, a paste the core
// holds, and the bar saying what a look-up left out.
// Shows: queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteRow, routeCore, settingsLine, tabTo } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("Paste, reached and pressed by keys alone, looks the copied links up into the paste, or where the page may not read the clipboard names the keys that paste; a paste into the box or onto a button does too, leaving what was typed; Remove, its hint and description saying its row's title and status in full, takes one link out and the box's ✕, its hint saying so, clears what was typed and else the rest", async () => {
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
  await page.evaluate(() =>
    navigator.clipboard.writeText("http://fixture.test/item/q001 http://fixture.test/item/q002"),
  );
  await tabTo(page, paste, "Paste");
  await page.keyboard.press("Enter");
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  await expect(page.getByRole("button", { name: "Download 2", disabled: false })).toBeVisible();

  // A paste with focus in the box looks up only what it pasted, leaving what was typed,
  // and replaces the paste.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q003"));
  await box.focus();
  await page.keyboard.type("http://fixture.te");
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(box).toHaveValue("http://fixture.te");
  // With text typed, the box's ✕ clears only that text.
  await tabTo(page, page.getByRole("button", { name: "Clear the links" }), "Clear the links");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("");
  await expect(pasteRow(page, "q003")).toBeVisible();
  // A paste with focus on a button is the bar's too.
  await page.evaluate(() => navigator.clipboard.writeText("http://fixture.test/item/q004"));
  await settingsLine(page)
    .getByRole("button", { name: /^Profile: / })
    .focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q004")).toBeVisible();
  await expect(pasteRow(page, "q003")).toHaveCount(0);
  await box.focus();
  await expect(pasteRow(page, "q004")).toContainText("Looked up, ready to download");
  const remove = pasteRow(page, "q004").getByRole("button", { name: /^Remove / });
  await tabTo(page, remove, "Remove");
  await expect(remove).toHaveAccessibleDescription("Looked up, ready to download");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Remove Fixture q004: Looked up, ready to download",
  );
  await page.keyboard.press("Enter");
  await expect(pasteRow(page, "q004")).toHaveCount(0);
  // Focus goes back to the box, where the next paste goes.
  await expect(box).toBeFocused();

  // The box's ✕, with nothing typed, takes out the paste.
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toBeVisible();
  await tabTo(
    page,
    page.getByRole("button", { name: "Clear the pasted links" }),
    "Clear the pasted links",
  );
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Clear the pasted links",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  await expect(box).toBeFocused();
  await a11y("the paste cleared");
});

// The `pasted` scenario's paste, opened from its bar row, in the order it was pasted.
const pastedInOrder = async (page: Page) => {
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(page.getByRole("list", { name: "Pasted links" }).getByRole("listitem")).toHaveText([
    /Fixture video/,
    /Fixture playlist/,
    /item\/missing/,
  ]);
};
const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

test("a paste the core holds is one row in the bar whose Choose… shows its links in their order, the one the site removed failed with why, none among downloads and the empty list saying what to press", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  await pastedInOrder(page);
  await expect(pasteRow(page, "Fixture video")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "item/missing")).toContainText("Removed at Fixture site");
  // Not among downloads, nor waiting on the user; the empty list says what to press.
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
  await expect(page.getByText("Start what you pasted with the buttons above.")).toBeVisible();
  await a11y("a paste of three, one failed");
});

test("after a reload the paste is the same and the one the site removed is left out of Download; a link Arroxy doesn't open says why once typed and is left out, the bar saying what it left out and why until dismissed, while the rest replace the paste and the box empties; Download starts them, the box's ✕ off until the core answers", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  const core = await routeCore(page);
  await pastedInOrder(page);
  // The video and the playlist's five; the failed one starts nothing.
  await page.getByRole("button", { name: "Download 6", disabled: false }).waitFor();

  // A second look-up replaces the paste; a link Arroxy doesn't open is left out, saying why.
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(`http://fixture.test/item/q001\nhttp://fixture.test/item/q002\n${magnet}`);
  // Typed, before any look-up, the link says why as the look-up will.
  await expect(page.getByText("Arroxy doesn't open magnet links")).toBeVisible();
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(pasteRow(page, "Fixture video")).toHaveCount(0);
  await expect(box).toHaveValue("");
  await expect(pasteRow(page, "magnet:")).toHaveCount(0);
  // Said in the bar, not in a toast that would cover the side pane.
  const said = page.getByRole("status").filter({ hasText: "1 link left out" });
  // Each reason first, then the link it is about.
  await expect(said).toHaveText(/Arroxy doesn't open magnet links.*magnet:\?xt=/s);
  await expect(said).toContainText(magnet);
  await a11y("a look-up that left a link out");
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: magnet })).toHaveCount(0);
  const download = page.getByRole("button", { name: "Download 2", disabled: false });
  await download.waitFor();
  const held = core.hold();
  await download.click();
  // While the Download is on its way, the paste it sends can't be cleared.
  await expect(page.getByRole("button", { name: "Clear the pasted links" })).toBeDisabled();
  held.release();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Downloading 2" }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  // It stays until dismissed, focus going back to the link box.
  await expect(said).toBeVisible();
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
  await expect(box).toBeFocused();
});

test("the bar saying what a look-up left out is said again by the next look-up until the box's text changes, and a paste of only a failed link offers no Download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const said = page.getByRole("status").filter({ hasText: "1 link left out" });
  const lookUp = async () => {
    await box.fill(`http://fixture.test/item/missing\n${magnet}`);
    await box.press("Enter");
    await expect(pasteRow(page, "item/missing")).toContainText("Removed at Fixture site");
    await expect(said).toBeVisible();
  };
  await lookUp();
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);
  // Said again by the next look-up, until the box's text changes.
  await lookUp();
  await box.pressSequentially("x");
  await expect(said).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Download/, disabled: true })).toBeVisible();
});
