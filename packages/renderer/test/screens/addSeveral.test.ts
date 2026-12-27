// Several links on a real core: its composer in the side pane, the links it
// finds grouped by site with those no known site claims unticked, its Look
// up of the ticked links, and a paste that goes to it instead of its look-up.
// Shows: queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteRow, routeCore } from "./journey.ts";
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
  const pane = page.getByRole("complementary", { name: "Several links or names" });
  const box = pane.getByRole("textbox", {
    name: "Links or names, one per line, or any text with links in it",
  });
  const lookUp = pane.getByRole("button", { name: /^Look up/ });
  // Its hint says several links are welcome.
  await several.hover();
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(
    "Add a list of links or names, any text with links in it, or a file of them",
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
  await expect(pane.getByText("5 links found · 2 typed, 3 from the files")).toBeVisible();
  await expect(pane.getByRole("checkbox", { name: "1 line without a link" })).not.toBeChecked();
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
