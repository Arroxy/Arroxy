// What is typed in the box where links go, a link or words, is looked up only
// once the person asks.
// Shows: choices, details, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, linkBox, pasteRow, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a link typed into the box, or words put there, look nothing up until a tile: a link's Download starts it, and words get Search in its place; the site picked in its ▾ is searched at once, its results open with the top one ticked, whose Download downloads it alone, and the next words go to that site with Enter", async () => {
  const { page, a11y } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const adds = () => core.requests().filter((sent) => sent.startsWith('{"method":"add"'));
  const results = page.getByRole("complementary", { name: /^Choose from the search results/ });
  const ticked = results.getByRole("row", { selected: true });
  await linkBox(page).fill("http://fixture.test/item/q001");
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  // Read without asking its site: its tiles work, and no card waits on a look-up.
  await expect
    .poll(() => core.requests().some((r) => r.startsWith('{"method":"plan"') && r.includes("q001")))
    .toBe(true);
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  expect(adds()).toEqual([]);
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(linkBox(page)).toHaveValue("");

  const before = adds().length;
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("lofi mix"));
  await linkBox(page).focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(page.getByRole("button", { name: "Search YouTube for “lofi mix”" })).toBeEnabled();
  await a11y("words in the link box");
  expect(adds()).toHaveLength(before);
  await page.getByRole("button", { name: "Search on", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Fixture site", exact: true }).click();
  await expect(ticked).toHaveText([/Fixture p001/]);
  await expect(linkBox(page)).toHaveValue("lofi mix");
  await a11y("a search's results, its top one ticked");
  await results.getByRole("button", { name: /^Download 1/, disabled: false }).click();
  // One list of the one it took.
  const grid = page.getByRole("grid", { name: "Downloads" });
  await expect(grid.getByRole("row").filter({ hasText: "lofi mix" })).toHaveText([
    /1 video · Finished/,
  ]);

  await expect(linkBox(page)).toHaveValue("");
  await linkBox(page).fill("lofi mix");
  await expect(
    page.getByRole("button", { name: "Search Fixture site for “lofi mix”" }),
  ).toBeEnabled();
  await linkBox(page).press("Enter");
  await expect(results.getByRole("row").filter({ hasText: "Fixture p002" })).toBeVisible();
});
