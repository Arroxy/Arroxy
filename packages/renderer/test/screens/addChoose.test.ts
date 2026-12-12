// A pasted link pasted again, and Choose…: the paste's questions in the
// side pane, one link at a time.
// Shows: details, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteRow } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("a link pasted again while its row waits for Download is looked up afresh, the new paste replacing the waiting one: typed again it offers Look up, and looked up beside a new link the bar shows the new paste's rows alone", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const rows = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");

  await box.fill("http://fixture.test/item/q001");
  await expect(page.getByRole("button", { name: "Look up" })).toBeEnabled();
  await a11y("a link already pasted, typed again");

  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(rows).toHaveText([/Fixture q001/, /Fixture q002/]);
  await expect(rows.first()).not.toContainText("Also pasted as");
});

test("a row's Choose… in the paste's pane opens the paste's questions at its link, n of m, each named by its link and not repeating its row's look-up: ‹ › step between them, focus staying on the arrow, the list's selection following, and each holds its picks for the paste's Download, its Back to the paste bringing the pane back", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q002\nhttp://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q002")
    .getByRole("button", { name: "Choose what to download from Fixture q002" })
    .click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("heading", { name: "Fixture q002" })).toBeFocused();
  await expect(details).toContainText("1 of 2");
  await expect(details.locator("header")).toContainText("Fixture q002");
  await expect(details).not.toContainText("Looked up, ready to download");
  await a11y("the paste's first question in the side pane");
  const after = details.getByRole("button", { name: "The next question" });
  const before = details.getByRole("button", { name: "The question before" });
  await expect(before).toBeDisabled();
  await after.focus();
  await page.keyboard.press("Enter");
  await expect(details.getByRole("heading", { name: "Fixture q001" })).toBeVisible();
  await expect(details).toContainText("2 of 2");
  await expect(details.locator("header")).toContainText("Fixture q001");
  await expect(after).toBeDisabled();
  await before.focus();
  await page.keyboard.press("Enter");
  await expect(details).toContainText("1 of 2");
  // At the first, ‹ is off: focus goes to ›.
  await expect(after).toBeFocused();
  await after.click();
  // The list's selection is what the pane shows, never a bulk selection's bar.
  await expect(page.getByText(/ selected/)).toHaveCount(0);
  // Nothing in the paste starts before its Download: each question holds its picks for it,
  // with Back to the paste in place of a Download of its own.
  await expect(details.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(details.locator("footer")).toContainText("Your picks wait for the paste's Download");
  await details.getByRole("button", { name: "Back to the paste" }).click();
  await expect(details).toHaveCount(0);
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
});

test("a pasted video's Pick formats and files… pane has Add without starting on its Download's arrow, which adds the video paused", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/video");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture");
  await expect(row).toContainText("Looked up, ready to download");
  await row.getByRole("button", { name: "Pick formats and files…", disabled: false }).click();
  const pane = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await pane.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Add without starting/]);
  await page.getByRole("menuitem", { name: /^Add without starting/ }).click();
  await expect(page.locator("[role=row][data-key]", { hasText: "Paused" })).toBeVisible();
});

test("a pasted list's chooser keeps only Add without starting on its arrow, and Cmd or Ctrl+Enter from its rows downloads what is ticked, never with nothing ticked", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: /^Open the playlist/ })
    .click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const grid = details.getByRole("grid", { name: "Which videos?" });
  await expect(grid).toBeVisible();
  await details.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Add without starting/]);
  await page.keyboard.press("Escape");
  // With nothing ticked the key does what the button does: nothing.
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Untick all/ }).click();
  await grid.getByRole("row").first().focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(grid).toBeVisible();
  await details.getByRole("button", { name: "Tick", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Tick all/ }).click();
  await grid.getByRole("row").first().focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  // The pane moves on to the list's own details, started, not added paused.
  await expect(grid).toBeHidden();
  await expect(details).not.toContainText("Paused");
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
});

test("a list row's door in the paste's pane opens its question, and closing a row's question closes the pane, leaving the paste's row in the bar, whose Choose… opens the paste's pane again, the paste still looked up", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist\nhttp://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: /: All 5$/ })
    .click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeFocused();
  await expect(details.getByRole("grid", { name: "Which videos?" })).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Your paste" })).toHaveCount(0);
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q001")
    .getByRole("button", { name: "Choose what to download from Fixture q001" })
    .click();
  await expect(details.getByRole("heading", { name: "Fixture q001" })).toBeFocused();
  await expect(details).toContainText("2 of 2");
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
});
