// Several links on a real core: its composer in the side pane, the links it
// finds grouped by site with those no known site claims unticked, its Look
// up of the ticked links, and a paste that goes to it instead of its look-up.
// Shows: queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteLinks, pasteRow, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const bookmarks = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><A HREF="http://fixture.test/item/q002">Fixture q002</A>
<DT><A HREF="http://fixture.test/item/q001">Fixture q001</A>
<DT><A HREF="http://other.example/x">Some page</A>
</DL>`;

test("the Several links tile's hint says it takes a list or a file of links; Several links, pressed while its composer is open, finds typed and opened or dropped links once each, groups them by site with the links no known site claims unticked in their own group, opens a group to untick one link, and looks up only the ticked links as the paste, then empty and closed, opened again before the core answers staying open with what is typed in it; its ✕ closes it with nothing added, and while a paste waits it says Look up replaces it", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const several = page.getByRole("button", { name: "Several links", exact: true });
  const pane = page.getByRole("complementary", { name: "Add several links" });
  const box = pane.getByRole("textbox", { name: "Links, or any text with links in it" });
  const lookUp = pane.getByRole("button", { name: /^Look up/ });
  // Its hint says several links are welcome.
  await several.hover();
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Add a list of links, any text with links in it, or a file of them",
  );
  await several.click();
  await expect(several).toHaveAttribute("aria-pressed", "true");
  await expect(box).toBeFocused();
  await expect(pane.getByText("Paste, type or open a file to start")).toBeVisible();
  await expect(lookUp).toBeDisabled();
  await pane.getByRole("button", { name: "Close Several links" }).click();
  await expect(pane).toHaveCount(0);
  await expect(several).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);

  await several.click();
  await box.fill("Notes from Tuesday:\nhttp://fixture.test/item/q001\nhttp://example.org/page/17");
  const chooser = page.waitForEvent("filechooser");
  await pane.getByRole("button", { name: "Open a file…" }).click();
  await (
    await chooser
  ).setFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(bookmarks) });
  await expect(pane.getByText("bookmarks.html · 3 links")).toBeVisible();
  // A file dropped anywhere on the pane is read as an opened one.
  const dropped = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["http://fixture.test/item/q003"], "more.txt", { type: "text/plain" }));
    return d;
  });
  await box.dispatchEvent("drop", { dataTransfer: dropped });
  await expect(pane.getByText("more.txt · 1 link")).toBeVisible();
  await expect(
    pane.getByText("5 links found · 2 typed, 3 from the files · 1 line has no link"),
  ).toBeVisible();
  const groups = pane.getByRole("list", { name: "Links by site" });
  await expect(groups.getByRole("checkbox", { name: "Fixture site" })).toBeChecked();
  await expect(groups.getByRole("checkbox", { name: "2 other sites" })).not.toBeChecked();
  await expect(groups.getByText("most such pages hold nothing to download")).toBeVisible();
  await expect(pane.getByText("2 links left unticked")).toBeVisible();
  await expect(lookUp).toHaveText("Look up 3 links");
  await a11y("Several links with a file of links opened");

  await groups.getByRole("button", { name: /^Fixture site/, expanded: false }).click();
  await groups.getByRole("checkbox", { name: "http://fixture.test/item/q002" }).click();
  await expect(groups.getByRole("checkbox", { name: "Fixture site" })).toHaveAttribute(
    "aria-checked",
    "mixed",
  );
  await expect(groups.getByText("2 of 3")).toBeVisible();
  await expect(pane.getByText("3 links left unticked")).toBeVisible();
  // The add's answer is held until the composer has opened again: once it
  // comes, the composer stays open with what was typed in it, started
  // empty, and says a Look up replaces the paste waiting.
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await lookUp.click();
  await expect(pane).toHaveCount(0);
  await expect.poll(() => added.asked).toBe(1);
  await several.click();
  await box.fill("http://fixture.test/item/q004");
  added.release();
  // The bar's ✕ waits while a look-up is on its way.
  await expect(page.getByRole("button", { name: "Clear the pasted links" })).toBeEnabled();
  await expect(box).toHaveValue("http://fixture.test/item/q004");
  await expect(pane.getByText("bookmarks.html")).toHaveCount(0);
  await expect(pane.getByText("Look up replaces the 2 waiting links")).toBeVisible();
  // The paste holds only the ticked links.
  await pane.getByRole("button", { name: "Close Several links" }).click();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(pasteRow(page, "q001")).toBeVisible();
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(pasteRow(page, "q002")).toHaveCount(0);
  await expect(pasteRow(page, "page/17")).toHaveCount(0);
});

test("a look-up's paste that shows after Several links was opened again leaves the composer open with what is typed in it", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const several = page.getByRole("button", { name: "Several links", exact: true });
  const pane = page.getByRole("complementary", { name: "Add several links" });
  const box = pane.getByRole("textbox", { name: "Links, or any text with links in it" });
  await several.click();
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q003");
  const lookUp = pane.getByRole("button", { name: "Look up 2 links", disabled: false });
  await lookUp.waitFor();
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  const shown = core.holdEvents();
  await lookUp.click();
  await expect(pane).toHaveCount(0);
  await several.click();
  await expect(box).toHaveValue("");
  await box.fill("http://fixture.test/item/q004");
  shown.release();
  await expect(page.getByText("2 links you pasted").first()).toBeVisible();
  await expect(box).toHaveValue("http://fixture.test/item/q004");
  added.release();
  await expect(page.getByRole("button", { name: "Clear the pasted links" })).toBeEnabled();
  await expect(box).toHaveValue("http://fixture.test/item/q004");
});

test("a paste of several links some of which no known site claims opens Several links with them, those unticked, and looks nothing up; a paste whose links every one a known site claims is looked up at once", async () => {
  const { page } = await journey(browser, "fresh");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const pane = page.getByRole("complementary", { name: "Add several links" });
  const copied = "http://fixture.test/item/q001 http://example.org/page/17";
  await page.evaluate((t) => navigator.clipboard.writeText(t), copied);
  const bar = page.getByRole("textbox", { name: "Links to download" });
  await bar.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(
    pane.getByRole("textbox", { name: "Links, or any text with links in it" }),
  ).toHaveValue(copied);
  await expect(pane.getByRole("checkbox", { name: "1 other site" })).not.toBeChecked();
  await expect(pane.getByRole("button", { name: "Look up 1 link" })).toBeEnabled();
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);

  await pane.getByRole("button", { name: "Close Several links" }).click();
  await page.evaluate(() =>
    navigator.clipboard.writeText("http://fixture.test/item/q001 http://fixture.test/item/q002"),
  );
  await bar.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(pane).toHaveCount(0);
});

test("while Several links' pane is open the bar narrows, its field reading Paste links; in the composer Enter looks up the ticked links, the composer coming back with them when the core refuses, and Shift+Enter starts a new line, which a hint under the box says, and a pasted list's door is named by its list", async () => {
  // Under a profile that takes the playlist's videos, which are plain files.
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const field = page.getByRole("textbox", { name: "Links to download" });
  await expect(field).toHaveAttribute("placeholder", "Paste links to download");
  await page.getByRole("button", { name: "Several links", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Add several links" });
  await expect(field).toHaveAttribute("placeholder", "Paste links");
  const box = pane.getByRole("textbox", { name: "Links, or any text with links in it" });
  await expect(box).toHaveAccessibleDescription(/looks up the links.*starts a new line/);
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Shift+Enter");
  await expect(box).toHaveValue("http://fixture.test/list/playlist\n");
  await box.pressSequentially("http://fixture.test/item/q001");
  await expect(
    pane.getByRole("button", { name: "Look up 2 links", disabled: false }),
  ).toBeVisible();
  // A look-up the core refuses gives the composer back with its links.
  const refusal = core.refuse((sent) => sent.startsWith('{"method":"add"'), {
    _tag: "invalid",
    message: "gone",
    problems: [],
  });
  await box.press("Enter");
  await refusal.refused;
  await expect(box).toHaveValue("http://fixture.test/list/playlist\nhttp://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pane).toHaveCount(0);
  const paste = page.getByRole("complementary", { name: "Your paste" });
  await expect(paste.getByRole("heading", { name: "2 links you pasted" })).toBeVisible();
  await expect(
    pasteRow(page, "Fixture playlist").getByRole("button", {
      name: "Choose from the playlist “Fixture playlist”: All 5",
    }),
  ).toBeVisible();
});

test("a file of links dropped on the queue while no pane is open opens Several links with the file opened, its links found, as one opened from the composer", async () => {
  const { page } = await journey(browser, "fresh");
  const pane = page.getByRole("complementary", { name: "Add several links" });
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toBeVisible();
  await expect(pane).toHaveCount(0);
  const dropped = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(
      new File(["http://fixture.test/item/q001\nhttp://fixture.test/item/q002"], "links.txt", {
        type: "text/plain",
      }),
    );
    return d;
  });
  await page.locator("body").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(pane.getByText("links.txt · 2 links")).toBeVisible();
  await expect(pane.getByRole("button", { name: "Look up 2 links" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Several links", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a file dropped outside the composer's box while a pane is open is left alone: the window's drop only opens the composer from the queue with no pane beside it", async () => {
  const { page } = await journey(browser, "fresh");
  await page.getByRole("button", { name: "Several links", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Add several links" });
  await expect(pane).toBeVisible();
  const dropped = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(["http://fixture.test/item/q001"], "links.txt", { type: "text/plain" }));
    return d;
  });
  await pane.locator("header").dispatchEvent("drop", { dataTransfer: dropped });
  await expect(pane.getByText("links.txt")).toHaveCount(0);
  await expect(pane).toBeVisible();
});

test("Several links says on each link's row and in its count which links you have and which are already in Downloads, whose Show opens that download, and counts a link as had once its download finishes, with the window open or closed", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const download = page.getByRole("button", { name: "Download", exact: true, disabled: false });
  await pasteLinks(page, "http://fixture.test/item/p001");
  await download.click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await pasteLinks(page, "http://fixture.test/item/p002");
  await page.getByRole("button", { name: "More ways: Download", disabled: false }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect(page.locator("[role=row][data-key]", { hasText: "Paused" })).toBeVisible();

  const several = page.getByRole("button", { name: "Several links", exact: true });
  const pane = page.getByRole("complementary", { name: "Add several links" });
  await several.click();
  await pane
    .getByRole("textbox", { name: "Links, or any text with links in it" })
    .fill(
      "http://fixture.test/item/p001\nhttp://fixture.test/item/p002\nhttp://fixture.test/item/p003",
    );
  await expect(
    pane.getByText("3 links found · you have 1 of them · 1 already in Downloads"),
  ).toBeVisible();
  const groups = pane.getByRole("list", { name: "Links by site" });
  await groups.getByRole("button", { name: /^Fixture site/, expanded: false }).click();
  const row = (id: string) =>
    groups
      .getByRole("listitem")
      .filter({ has: page.getByRole("checkbox", { name: `http://fixture.test/item/${id}` }) })
      .filter({ hasNot: page.getByRole("list") });
  await expect(row("p001")).toContainText("You have it");
  await expect(row("p002")).toContainText("Already in Downloads");
  await expect(row("p003")).not.toContainText(/You have it|Already in Downloads/);
  await row("p002").getByRole("button", { name: "Show the copy in Downloads" }).click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await expect(details).toContainText("Paused");
  // Resumed from Downloads while the window is open, the copy finishes and
  // the window says you have it.
  await several.click();
  await expect(
    pane.getByText("3 links found · you have 1 of them · 1 already in Downloads"),
  ).toBeVisible();
  const paused = page
    .getByRole("grid", { name: "Downloads" })
    .getByRole("rowgroup")
    .filter({ hasText: "Paused" })
    .locator("[role=row][data-key]");
  await paused.getByRole("button", { name: /^More for / }).click();
  await page
    .getByRole("menu")
    .getByRole("menuitem", { name: /^Resume/ })
    .first()
    .click();
  await expect(pane.getByText("3 links found · you have 2 of them")).toBeVisible();
  // One downloaded while the window is closed, Downloads empty again as
  // when it was last asked, counts once it is open again.
  await pane.getByRole("button", { name: "Close Several links" }).click();
  await pasteLinks(page, "http://fixture.test/item/p003");
  await download.click();
  await expect(page.getByText("3 downloads finished.")).toBeVisible();
  await several.click();
  await expect(pane.getByText("3 links found · you have 3 of them")).toBeVisible();
});
