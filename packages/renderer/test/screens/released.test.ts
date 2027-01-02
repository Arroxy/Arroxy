// The window on a core that turns off what a release turns off (areas.ts),
// the `released` scenario: what a later release brings stands locked and the
// rest of them doesn't show, in a window with a
// stand-in for the desktop app's shell (`shell.ts`).
// Shows: explore, queue, settings.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { placedLast } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("on a core that turns off what a release does, Explore shows a video's own page, which Download adds, with no Arroxy view to switch to and Home offers no Following, the box where links go says words are no link and offers no search for them or for a list of names, and Settings has no Show related videos, and on its AI page what comes later is locked, says so as it is pressed and is found by no search", async () => {
  const { page: p } = await journey(browser, "released", { shell: true });
  await p.getByRole("button", { name: "Explore" }).first().click();
  await expect(p.getByRole("button", { name: /^Torrents/ })).toHaveCount(0);
  const address = p.getByRole("textbox", { name: "Address" });
  await address.fill("https://www.youtube.com/watch?v=ten00000010");
  await address.press("Enter");
  const bar = p.getByRole("toolbar").first();
  await bar.getByRole("button", { name: "Download", exact: true }).waitFor();
  // The site's own page shows: a core with the view on shows its Watch screen in its place.
  await placedLast(p, "show");
  await expect(p.getByRole("group", { name: "View" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Download", exact: true }).click();
  // The first one brings out Downloads beside the page, whose row says it.
  const panel = p.getByRole("complementary", { name: "Downloads" });
  await expect(panel.locator("[role=row][data-key]")).toHaveCount(1);
  await bar.getByRole("button", { name: "Home" }).click();
  const menu = p.getByRole("menu");
  await expect(menu.getByRole("menuitem").first()).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Following" })).toHaveCount(0);
  await p.keyboard.press("Escape");

  await p.getByRole("button", { name: "Downloads" }).first().click();
  const box = p.getByRole("textbox", { name: "Links to download", exact: true });
  await expect(box).toHaveAttribute("placeholder", "Paste a link to nearly any file");
  await box.fill("lofi mix");
  await expect(p.getByText("No link found. A link starts with https://")).toBeVisible();
  await expect(p.getByRole("button", { name: /Search/ })).toHaveCount(0);
  await p.getByRole("button", { name: "Several links", exact: true }).click();
  const several = p.getByRole("complementary", { name: "Add several links" });
  await several.getByRole("textbox").fill("Paper Moon\nGlass River");
  await expect(several.getByText("No link found. A link starts with https://")).toBeVisible();
  await expect(several.getByText(/name|song/i)).toHaveCount(0);

  await p.getByRole("button", { name: "Settings" }).first().click();
  const sections = p.getByRole("listbox", { name: "Settings sections" });
  await sections.getByRole("option", { name: "About" }).click();
  // Nor does a heading stand over pages the release doesn't have.
  await expect(sections.getByRole("group", { name: "Downloading" })).toBeVisible();
  await expect(sections.getByRole("group", { name: "Torrents" })).toHaveCount(0);
  // A row the core serves shows, so the settings it serves are in.
  await expect(p.getByRole("switch", { name: "Send anonymous usage reports" })).toBeVisible();
  await sections.getByRole("option", { name: "Explore" }).click();
  await expect(p.getByRole("combobox", { name: "Search engine" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Show related videos" })).toHaveCount(0);
  await sections.getByRole("option", { name: "AI" }).click();
  await p.getByRole("button", { name: "Translate a transcript, coming soon" }).click();
  await expect(p.getByRole("dialog")).toContainText("in one of the next releases");
  await p.keyboard.press("Escape");
  await p.getByRole("searchbox").fill("speech to text");
  // The search is done once what it was asked beside is hidden.
  await expect(p.getByText("Folder for notes")).toBeHidden();
  await expect(p.locator("main [data-coming-here]")).toHaveCount(0);
});
