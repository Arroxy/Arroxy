// The window on a core that turns off what a release turns off (areas.ts),
// the `released` scenario: none of those areas shows, in a window with a
// stand-in for the desktop app's shell (`shell.ts`).
// Shows: explore, settings.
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

test("on a core that turns off what a release does, Explore shows a video's own page, which Download adds, with no Arroxy view to switch to and Home offers no Following, and Settings has no Library section and no Show related videos", async () => {
  const { page: p } = await journey(browser, "released", { shell: true });
  await p.getByRole("button", { name: "Explore" }).first().click();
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

  await p.getByRole("button", { name: "Settings" }).first().click();
  const sections = p.getByRole("listbox", { name: "Settings sections" });
  await sections.getByRole("option", { name: "About" }).click();
  // A row the core serves shows, so the settings it serves are in.
  await expect(p.getByRole("switch", { name: "Send anonymous usage reports" })).toBeVisible();
  await sections.getByRole("option", { name: "Explore" }).click();
  await expect(p.getByRole("combobox", { name: "Search engine" })).toBeVisible();
  await expect(p.getByRole("switch", { name: "Show related videos" })).toHaveCount(0);
  await expect(sections.getByRole("option", { name: "Library" })).toHaveCount(0);
});
