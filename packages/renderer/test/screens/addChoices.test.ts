// A paste's choices in the side pane on a real core: what they reach, the
// defaults they make, and the pane a download's details take their place in.
// Shows: choices, details, queue, settings.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  addAsking,
  allChoices,
  choicesOfAddWith,
  editAddChoices,
  journey,
  openDetails,
  pasteRow,
  settingsLine,
  usePlainProfile,
} from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("All choices… opens the paste's choices in the side pane, its title saying how many downloads they reach: the everyday choices first and the rest folded by group right under them, with no pick that needs the look-up and a pinned Done that closes it; Escape closes it too, and so does the paste's Download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001 http://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toContainText("Looked up, ready to download");
  const pane = page.locator("[data-pane]");
  // The paste of several links shows in the pane; the choices take its place.
  await expect(page.getByRole("complementary", { name: "Your paste" })).toBeVisible();
  await allChoices(page);
  await expect(pane.getByRole("heading", { name: "These 2 downloads" })).toBeVisible();
  await expect(pane.getByText("These 2 downloads (editing)")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Choices for the paste" })).toBeVisible();
  await expect(pane.getByRole("combobox", { name: "Highest quality" })).toBeVisible();
  await expect(pane.getByText("Subtitle languages")).toBeVisible();
  // The rest follows folded, with no toggle, and a pick about one link's look-up isn't among it.
  await expect(pane.getByRole("button", { name: "All options" })).toHaveCount(0);
  await expect(pane.getByText("Folder, List folder, File name")).toBeVisible();
  // Folded by group, as Settings' defaults are: each group is one row naming its choices.
  await expect(pane.getByText("Where files go", { exact: true })).toBeVisible();
  await expect(pane.getByText("Folder, List folder, File name")).toBeVisible();
  await expect(pane.getByRole("combobox", { name: "Folder" })).toHaveCount(0);
  await expect(pane.getByText("Formats", { exact: true })).toHaveCount(0);
  await expect(pane).not.toContainText("Only for these downloads");
  await expect(pane.locator("footer").getByRole("button", { name: "Done" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await expect(settingsLine(page).getByRole("button", { name: /^Profile: / })).toBeFocused();
  // One link: the same pane, saying "This download".
  await box.fill("http://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toContainText("Looked up, ready to download");
  await allChoices(page);
  await expect(pane.getByRole("heading", { name: "This download" })).toBeVisible();
  await expect(pane).not.toContainText("Only for this download");
  // Done ends the editing from its pinned footer.
  await pane.getByRole("button", { name: "Done" }).click();
  await expect(pane).toHaveCount(0);
  await allChoices(page);
  // The paste's Download takes the pane with it: the next paste's button is closed.
  await pasteRow(page, "q002")
    .getByRole("button", { name: "Download", exact: true, disabled: false })
    .click();
  await page.getByText("Started 1 download").waitFor();
  await box.fill("http://fixture.test/item/q003");
  await box.press("Enter");
  await expect(pasteRow(page, "q003")).toContainText("Looked up, ready to download");
  await expect(pane).toHaveCount(0);
});

// Bug: an option the paste's add left as preselected (`accepted`, which gives way to the
// layers below) reached the pane as a value, so a list's row broke the whole pane.
test("All choices… reads the options a paste's add left as preselected as the layers below give them, a list's included, never as a value", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001 http://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toContainText("Looked up, ready to download");
  const pane = page.locator("[data-pane]");
  const rows = () => pane.getByRole("combobox").evaluateAll((all) => all.map((e) => e.textContent));
  const quality = pane.getByRole("combobox", { name: "Highest quality" });
  await allChoices(page);
  await expect(pane.getByText("Subtitle languages")).toBeVisible();
  const inherited = await rows();
  const was = await quality.textContent();
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  // One real pick beside the two left as preselected, which shows when the pane has the new add.
  await editAddChoices(scenario.data, {
    "quality.height": 720,
    "subtitles.languages": "accepted",
    "names.item": "accepted",
  });
  await allChoices(page);
  await expect(quality).not.toHaveText(was!);
  await expect(page.getByText("This part of the window stopped working")).toHaveCount(0);
  // Every other row reads as it did.
  const now = await quality.textContent();
  expect((await rows()).filter((t) => t !== now)).toEqual(inherited.filter((t) => t !== was));
  // A link pasted on goes on with what the paste left as preselected, which the core reads as
  // an answer, as it doesn't an unset choice.
  await page.keyboard.press("Escape");
  await box.fill("http://fixture.test/item/q003");
  await box.press("Enter");
  await expect(pasteRow(page, "q003")).toContainText("Looked up, ready to download");
  expect(await choicesOfAddWith(scenario.data, "http://fixture.test/item/q003")).toMatchObject({
    "subtitles.languages": "accepted",
    "names.item": "accepted",
  });
});

test("the paste pane's banner says how many downloads its changes reach", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001 http://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toContainText("Looked up, ready to download");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  await pane.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  await expect(pane.getByRole("status")).toContainText(
    "1 change, only for these 2 downloads: Highest quality",
  );
});

test("a paste's changed row offers Make its value your default, naming it, which saves it to your defaults", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  const quality = pane.locator('[data-found="Highest quality"]');
  await expect(quality).toBeVisible();
  // Nothing changed yet: nothing offers it.
  await expect(pane.getByRole("button", { name: /^Make .* your default$/ })).toHaveCount(0);
  await pane.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  // One changed row: its own button, and the banner's Make it your default.
  await expect(pane.getByRole("button", { name: "Make 720p your default" })).toHaveCount(1);
  await expect(pane.getByRole("button", { name: "Make it your default" })).toHaveCount(1);
  await expect(pane.getByRole("status")).toContainText(
    "1 change, only for this download: Highest quality",
  );
  // A second changed row: each has its own, and one button above them writes both.
  await pane.getByRole("combobox", { name: "What to download" }).click();
  await page.getByRole("option", { name: "Audio only" }).click();
  await expect(pane.getByRole("button", { name: /^Make .* your default$/ })).toHaveCount(2);
  await expect(pane.getByRole("button", { name: "Make it your default" })).toHaveCount(0);
  await expect(pane.getByRole("button", { name: "Make them your defaults" })).toHaveCount(1);
  await expect(pane.getByRole("status")).toContainText("2 changes, only for this download:");
  // Each row's button names the value it saves.
  await expect(pane.getByRole("button", { name: "Make Audio only your default" })).toHaveCount(1);
  await quality.getByRole("button", { name: "Make 720p your default" }).click();
  await expect(page.getByText("Saved to your defaults")).toBeVisible();
  // The pane reads again over your new defaults: that row now comes from them, so it offers
  // nothing to save, and the other changed row still does.
  await expect(quality.getByRole("button", { name: "Make 720p your default" })).toHaveCount(0);
  await expect(pane.getByRole("button", { name: "Make Audio only your default" })).toHaveCount(1);
  // Your defaults hold that row's value and not the other row's.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  const defaults = page.locator("[data-defaults]");
  await expect(defaults.locator('[data-found="Highest quality"]')).toContainText("720p");
  await expect(defaults.locator('[data-found="What to download"]')).toContainText("Automatic");
});

test("a paste's row made your default reads from your defaults at once: no mark as changed here, and its value stays", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  const quality = pane.locator('[data-found="Highest quality"]');
  await quality.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  await expect(quality.getByRole("img", { name: "Changed here" })).toBeVisible();
  await quality.getByRole("button", { name: "Make 720p your default" }).click();
  await expect(page.getByText("Saved to your defaults")).toBeVisible();
  await expect(quality.getByRole("img", { name: "Changed here" })).toHaveCount(0);
  await expect(quality.getByRole("combobox", { name: "Highest quality" })).toHaveText(/720p/);
});

test("a paste's changed Folder, too long to read in a button, offers Make this your default, naming no value", async () => {
  const { page } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  await pane.getByText("Where files go", { exact: true }).click();
  const folder = pane.locator('[data-found="Folder"]');
  await folder.getByRole("button", { name: /^Folder: / }).click();
  await page.getByRole("button", { name: /^Custom/ }).click();
  const typed = page.getByRole("dialog", { name: "Save to" });
  await typed.getByRole("textbox").fill("/srv/media/downloads/from-the-paste");
  await typed.getByRole("button", { name: "Save to" }).click();
  await expect(folder.getByRole("button", { name: "Make this your default" })).toHaveCount(1);
});

test("a download's toast offers Pause only while something of it can be paused: once it has finished the offer goes, though the toast stays", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p001");
  await box.press("Enter");
  await pasteRow(page, "Fixture p001")
    .getByRole("button", { name: "Download", exact: true, disabled: false })
    .click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Started 1 download" });
  await expect(toast).toBeVisible();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: /^(Pause|Resume)/ })).toHaveCount(0);
});

test("Make this your default's toast offers Undo, which puts your defaults back as they were", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  const quality = pane.locator('[data-found="Highest quality"]');
  await pane.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  await quality.getByRole("button", { name: "Make 720p your default" }).click();
  await expect(page.getByText("Saved to your defaults")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: "Downloads" })
    .click();
  await expect(
    page.locator("[data-defaults]").locator('[data-found="Highest quality"]'),
  ).toContainText("Automatic");
});

test("a download's details take the place of the paste's choices in the side pane", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  await box.press("Enter");
  await page
    .getByRole("button", { name: "Download this video", exact: true, disabled: false })
    .click();
  await page.getByText("Started 1 download").waitFor();
  await box.fill("http://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "q002")).toContainText("Looked up, ready to download");
  await allChoices(page);
  await expect(
    page.locator("[data-pane]").getByRole("heading", { name: "This download" }),
  ).toBeVisible();
  await page.locator("[role=row][data-key]").filter({ hasText: "subtitled" }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details).toContainText("subtitled");
  await expect(details.getByRole("heading", { name: "This download" })).toHaveCount(0);
});

test("a profile picked in the bar is for that download only: after a reload the bar is back on your profile", async () => {
  const { page } = await journey(browser, "item-question");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const link = "http://fixture.test/item/q001";
  await box.fill(link);
  await page.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await page.getByRole("button", { name: /^Audio only/ }).click();
  await expect(page.getByRole("button", { name: /^Profile: Audio only/ })).toBeVisible();
  await page.reload();
  await box.fill(link);
  await expect(
    page.getByRole("button", { name: /^Profile: 1080p video, your profile/ }),
  ).toBeVisible();
});

test("a download that asks its Folder takes the answer in the Save to field, with its places, never a text box", async () => {
  const { page, scenario } = await journey(browser, "fresh", { width: 1280, height: 1000 });
  await addAsking(scenario.data, "http://fixture.test/item/q001", { "*": "ask", folder: "ask" });
  const row = (
    await openDetails(page, page.locator("[role=row][data-key]").filter({ hasText: "q001" }))
  ).locator('[data-found="Folder"]');
  await expect(row).toHaveAttribute("data-asked", "folder");
  await expect(row.getByRole("textbox")).toHaveCount(0);
  await row.getByRole("button", { name: /^Folder: / }).click();
  await expect(page.getByRole("button", { name: /^Custom/ })).toBeVisible();
});
