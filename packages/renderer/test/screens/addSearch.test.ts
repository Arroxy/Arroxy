// What is typed or pasted in the box where links go, a link, words or a list
// of names, is looked up only once the person asks.
// Shows: choices, details, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, linkBox, pasteLinks, pasteRow, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a link typed into the box, or words put there, look nothing up until a tile: a link's Download starts it, and words get Search in its place; the site picked in its ▾ is searched at once, its results open with the top one ticked, whose Download downloads it alone, and the next words go to that site with Enter; names pasted one a line open Several links or names, each ticked, and nothing is looked up before Look up; each gets the result that fits it, and one that fits none its top one, marked to check; Next result takes another in its place, which a reload keeps, and where one found nothing the others download, by the videos taken, while it goes back to the text to search for elsewhere", async () => {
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
  // It goes by the one it took.
  const grid = page.getByRole("grid", { name: "Downloads" });
  await expect(
    grid.getByRole("row").filter({ hasText: "Fixture p001" }).filter({ hasText: "Finished" }),
  ).toHaveCount(1);
  await expect(grid.getByText("lofi mix")).toHaveCount(0);

  await expect(linkBox(page)).toHaveValue("");
  await linkBox(page).fill("lofi mix");
  await expect(
    page.getByRole("button", { name: "Search Fixture site for “lofi mix”" }),
  ).toBeEnabled();
  await linkBox(page).press("Enter");
  await expect(results.getByRole("row").filter({ hasText: "Fixture p002" })).toBeVisible();

  // A list of names, one a line, goes to a site of its own.
  const asked = adds().length;
  await pasteLinks(page, "1. Fixture p002\n2. Paper Moon\n3. Nowhere Song\n");
  const composer = page.getByRole("complementary", { name: "Several links or names" });
  const names = composer.getByRole("region", { name: "3 names" });
  await expect(names.getByRole("checkbox", { name: "Fixture p002" })).toBeChecked();
  await expect(names.getByRole("checkbox", { name: "Paper Moon" })).toBeChecked();
  await names.getByRole("combobox", { name: "Search on" }).click();
  await page.getByRole("option", { name: "Fixture site" }).click();
  await a11y("a pasted list of names");
  expect(adds()).toHaveLength(asked);
  await composer.getByRole("button", { name: "Look up 3 names", disabled: false }).click();

  const pane = page.getByRole("complementary", { name: "Your paste" });
  const choose = page.getByRole("button", { name: "Choose…" });
  await expect(pane.or(choose).first()).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(pasteRow(page, "for “Fixture p002”")).toContainText("Fixture p002");
  const moon = pasteRow(page, "for “Paper Moon”");
  await expect(moon).toContainText("Fixture p001");
  await expect(moon).toContainText("Check this one: “Paper Moon” isn't in its title");
  await expect(pane.getByRole("button", { name: "1 to check" })).toBeVisible();
  await a11y("the results taken for a list of names");
  const next = moon.getByRole("button", { name: "Next result for “Paper Moon”" });
  await next.click();
  await expect(moon).toContainText("Fixture p002");
  await next.click();
  await expect(moon).toContainText("Fixture p003");
  await expect(moon).not.toContainText("Check this one");

  await page.reload();
  await choose.click();
  await expect(moon).toContainText("Fixture p003");
  // One found nothing: it goes back to the text for another site, the others downloading.
  await pane.getByRole("button", { name: "Download the others, search for it elsewhere" }).click();
  await expect(composer.getByRole("checkbox", { name: "Nowhere Song" })).toBeChecked();
  await composer.getByRole("button", { name: "Close Several links" }).click();
  for (const title of ["Fixture p002", "Fixture p003"])
    await expect(
      grid.getByRole("row").filter({ hasText: title }).filter({ hasText: "Finished" }),
    ).toHaveCount(1);
  for (const words of ["Paper Moon", "Nowhere Song"])
    await expect(grid.getByText(words)).toHaveCount(0);
});
