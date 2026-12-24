// The offered update on every screen (DESIGN.md, An update shows twice): the
// bar, which the core's notice shows and its Dismiss ends for that version,
// and the sidebar's item, on a real core that offers one.
// Shows: agents, done, explore, nav, profiles, queue, settings, signins.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const bar = (p: Page) => p.getByRole("region", { name: "Update", exact: true });
const item = (p: Page, name: string) => p.getByRole("navigation").getByRole("button", { name });
const screens = (p: Page) =>
  p.locator("[data-slot=sidebar-content] [data-sidebar=menu-button]:not([data-coming-menu])");
const versionRow = (p: Page) => p.locator('[data-found^="Version "]');

test("an update shows in a bar on every screen and not as a line of Downloads; × closes it for good, and the sidebar's item stays, which opens Settings where the update is", async () => {
  const { page: p, a11y } = await journey(browser, "update-command");
  await expect(bar(p)).toContainText(/Arroxy 99\.0\.0 is available; you have /);
  await expect(p.getByText(/^Arroxy 99\.0\.0 is available/)).toHaveCount(1);
  await a11y("Downloads under the update's bar");
  for (let i = 0; i < (await screens(p).count()); i++) {
    await screens(p).nth(i).click();
    await expect(bar(p)).toBeVisible();
  }
  await bar(p).getByRole("button", { name: "Dismiss" }).focus();
  await p.keyboard.press("Enter");
  await expect(bar(p)).toHaveCount(0);
  await expect(item(p, "Update to 99.0.0")).toBeFocused();
  // The core remembers it for that version: a window opened afresh doesn't show it again.
  await p.reload();
  await item(p, "Update to 99.0.0").click();
  await expect(versionRow(p)).toContainText("Version 99.0.0 is out.");
  await expect(bar(p)).toHaveCount(0);
  // From another of Settings' sections it leads there again.
  await p.getByRole("option", { name: "About" }).click();
  await expect(versionRow(p)).toHaveCount(0);
  await item(p, "Update to 99.0.0").click();
  await expect(versionRow(p)).toContainText("Version 99.0.0 is out.");
  await a11y("Settings with the sidebar's update item");
});
