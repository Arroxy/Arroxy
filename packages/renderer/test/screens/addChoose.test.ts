// A pasted link pasted again, and Choose…: the paste's questions in the
// side pane, one link at a time.
// Shows: details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteRow, pasteLinks } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Each download's own file name, as the core reads it.
const fileNames = (data: string): Promise<ReadonlyArray<unknown>> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records.map((t: any) => t.resolved["fileName"]?.value);
      }),
    ),
  );

test("a link pasted again while its card waits for Download is looked up afresh, the new paste replacing the waiting one: pasted again its card shows it once more, and looked up beside a new link the bar shows the new paste's rows alone", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const rows = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");

  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await expect(box).toHaveValue("http://fixture.test/item/q001");
  await a11y("a link already pasted, pasted again");

  await pasteLinks(page, "http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await expect(box).toHaveValue("");
  await expect(rows).toHaveText([/Fixture q001/, /Fixture q002/]);
  await expect(rows.first()).not.toContainText("Also pasted as");
});

test("a row's Choose… in the paste's pane opens the paste's questions at its link, n of m, each named by its link and not repeating its row's look-up: ‹ › step between them, focus staying on the arrow, the list's selection following, and each holds its picks for the paste's Download, its Back to the paste bringing the pane back", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/q002\nhttp://fixture.test/item/q001");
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

test("a pasted video's Choose first… pane has Add without starting on its Download's arrow, which adds the video paused", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/video");
  const row = pasteRow(page, "Fixture");
  await expect(row).toContainText("Looked up, ready to download");
  await page.getByRole("button", { name: "Choose first…", disabled: false }).click();
  const pane = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await pane.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Add without starting/]);
  await page.getByRole("menuitem", { name: /^Add without starting/ }).click();
  await expect(page.locator("[role=row][data-key]", { hasText: "Paused" })).toBeVisible();
});

test("a pasted video's Choose first… pane has its file's name under the title, Arroxy's until one is typed: a name typed is the file's, a line saying what it is saved as where no file can be called that, and emptied it is Arroxy's again", async () => {
  const { page, a11y, scenario } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/video");
  await expect(pasteRow(page, "Fixture")).toContainText("Looked up, ready to download");
  await page.getByRole("button", { name: "Choose first…", disabled: false }).click();
  const pane = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const name = pane.getByRole("textbox", { name: "File name", exact: true });
  await expect(name).toHaveValue("Fixture video [video]");
  await expect(name).not.toBeFocused();
  await name.fill("Grandma: 80?");
  await expect(pane).toContainText("Saves as \u2068Grandma_ 80.");
  await expect(pane).toContainText("A file name can't hold everything you typed.");
  await a11y("a typed file name");
  // Its button comes before the way out of the field.
  await name.fill("");
  await name.press("Tab");
  await expect(pane.getByRole("button", { name: "Back to Arroxy's name" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(name).toHaveValue("Fixture video [video]");
  await name.fill("Grandma's birthday");
  await expect(pane).not.toContainText("Saves as");
  await pane
    .getByRole("button", { name: /^Download/ })
    .first()
    .click();
  // Answered: the question and its field go.
  await expect(name).toHaveCount(0);
  expect(await fileNames(scenario.data)).toEqual([{ text: "Grandma's birthday" }]);
});

test("a pasted list's chooser keeps only Add without starting on its arrow, and Cmd or Ctrl+Enter from its rows downloads what is ticked, never with nothing ticked", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await page.getByRole("button", { name: "Choose first…" }).click();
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
  // Under a profile that takes the playlist's videos, which are plain files.
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/playlist\nhttp://fixture.test/item/q001");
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
