// The add bar's profile card on a real core: the profile, the values a
// paste changes from it, Save, and the one-time changes in its picker.
// Shows: choices, queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  allChoices,
  journey,
  openDetails,
  openPicker,
  pasteRow,
  settingsLine,
  pasteLinks,
} from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Picks `value` for `setting` among the picker's one-time changes, and closes the picker. */
async function pickOnce(page: Page, setting: string, value: string) {
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: new RegExp(`^${setting}(?!:)`) }).click();
  await picker.getByRole("radio", { name: value, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
}

/** The line's link for a changed value, by its setting and its words. */
const changed = (page: Page, setting: string, words: string) =>
  settingsLine(page).getByRole("button", {
    name: `${setting}: ${words}, changed for this download`,
  });

test("with an empty bar the profile card is the profile alone; a quality picked in the picker shows on the line as a link, whose menu's Back to the profile takes it off", async () => {
  const { page } = await journey(browser, "fresh");
  const line = settingsLine(page);
  await expect(
    line.getByRole("button", { name: "Profile: 1080p video. Switch profile" }),
  ).toBeVisible();
  await expect(line.getByRole("button")).toHaveCount(1);
  await pickOnce(page, "Highest quality", "720p");
  const link = changed(page, "Highest quality", "Up to 720p");
  await expect(link).toHaveText("Up to 720p");
  await link.click();
  // Its whole list, then the way back.
  for (const v of ["2160p", "1080p", "720p", "480p", "No limit", "Ask every time"])
    await expect(page.getByRole("menuitemradio", { name: v, exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Back to 1080p video" }).click();
  await expect(link).toHaveCount(0);
  await expect(line.getByRole("button")).toHaveCount(1);
});

test("the picker reads a choice that doesn't act as not used before a paste, no subtitles and Audio only's reason for its quality, and the same after pasting a link whose item lacks the kind, while its question asks what to make of it", async () => {
  const { page } = await journey(browser, "fresh");
  let picker = await openPicker(page);
  const subtitles = () => picker.getByRole("button", { name: /^Subtitle languages(?!:)/ });
  const quality = () => picker.getByRole("button", { name: /^Highest quality(?!:)/ });
  // 1080p video takes no subtitles, the languages it ships not acting.
  await expect(subtitles()).toHaveText(/No subtitles$/);
  await picker.getByRole("button", { name: /^Audio only/ }).click();
  await page.keyboard.press("Escape");
  picker = await openPicker(page);
  await expect(quality()).toHaveText(/Not used for audio only$/);
  await expect(subtitles()).toHaveText(/No subtitles$/);
  await page.keyboard.press("Escape");
  // The fixture's item has no sound, so the paste asks what to make of it,
  // and until then it reads as Audio only would.
  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect(pasteRow(page, "q001")).toContainText("Looked up");
  picker = await openPicker(page);
  await expect(subtitles()).toHaveText(/No subtitles$/);
  await expect(quality()).toHaveText(/Not used for audio only$/);
});

test("picking the profile's own value is no change, before a paste and after one", async () => {
  const { page } = await journey(browser, "fresh");
  await pickOnce(page, "Highest quality", "720p");
  await expect(changed(page, "Highest quality", "Up to 720p")).toBeVisible();
  await pickOnce(page, "Highest quality", "1080p");
  await expect(settingsLine(page).getByRole("button")).toHaveCount(1);
  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await pickOnce(page, "Highest quality", "480p");
  const link = changed(page, "Highest quality", "Up to 480p");
  await expect(link).toBeVisible();
  await link.click();
  await page.getByRole("menuitemradio", { name: "1080p", exact: true }).click();
  await expect(link).toHaveCount(0);
  await expect(settingsLine(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
});

test("a pasted link's change shows Save, listing the core's offers then Back to the profile, which clears the line; Download takes the change and leaves the line with none", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/subtitled");
  await expect(pasteRow(page, "subtitled")).toContainText("Looked up, ready to download");
  await expect(settingsLine(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await pickOnce(page, "Highest quality", "720p");
  const save = settingsLine(page).getByRole("button", { name: /^Save/ });
  await save.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Save as new profile…",
    "Update 1080p video…",
    "Back to 1080p video",
  ]);
  await menu.getByRole("menuitem", { name: "Back to 1080p video" }).click();
  await expect(changed(page, "Highest quality", "Up to 720p")).toHaveCount(0);
  await expect(save).toHaveCount(0);
  // Changed again and downloaded: the download has it, and the line goes back to the profile.
  await pickOnce(page, "Highest quality", "720p");
  await expect(changed(page, "Highest quality", "Up to 720p")).toBeVisible();
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await page.getByText("Started 1 download").waitFor();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(settingsLine(page).getByRole("button")).toHaveCount(1);
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "subtitled" }),
  );
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Set for this download/);
});

test("Save before any paste updates the profile with the change, which then is no change", async () => {
  const { page } = await journey(browser, "fresh");
  await pickOnce(page, "Highest quality", "720p");
  await settingsLine(page).getByRole("button", { name: /^Save/ }).click();
  await page.getByRole("menuitem", { name: "Update 1080p video…" }).click();
  const review = page.getByRole("dialog", { name: "Update 1080p video?" });
  await expect(review).toContainText("Highest quality");
  await review.getByRole("button", { name: "Update profile" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  await expect(changed(page, "Highest quality", "Up to 720p")).toHaveCount(0);
  const picker = await openPicker(page);
  await expect(picker.getByRole("button", { name: /^Highest quality/ })).toContainText(
    "Up to 720p",
  );
});

test("a choice changed in All choices… shows on the line by its name, and a profile switch keeps every change", async () => {
  const { page } = await journey(browser, "fresh");
  await pickOnce(page, "Highest quality", "720p");
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  await pane.getByText("Picture", { exact: true }).click();
  await pane.getByRole("combobox", { name: "Highest frame rate" }).click();
  await page.getByRole("option", { name: "30 fps" }).click();
  await page.keyboard.press("Escape");
  const fps = changed(page, "Highest frame rate", "Highest frame rate: 30 fps");
  await expect(fps).toBeVisible();
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: /^480p video/ }).click();
  await expect(
    settingsLine(page).getByRole("button", {
      name: "Profile: 480p video, this download. Switch profile",
    }),
  ).toBeVisible();
  await expect(changed(page, "Highest quality", "Up to 720p")).toBeVisible();
  await expect(fps).toBeVisible();
});

test("on a narrow bar the profile card holds the changed values and Save under the profile, with no sideways scroll", async () => {
  const { page } = await journey(browser, "fresh", { width: 420, height: 800 });
  await pickOnce(page, "Highest quality", "720p");
  await pickOnce(page, "What to download", "Audio only");
  const profile = (await settingsLine(page)
    .getByRole("button", { name: /^Profile: / })
    .boundingBox())!;
  const save = (await settingsLine(page).getByRole("button", { name: /^Save/ }).boundingBox())!;
  const value = (await changed(page, "Highest quality", "Up to 720p").boundingBox())!;
  expect(value.y).toBeGreaterThan(profile.y + profile.height - 1);
  expect(save.y).toBeGreaterThan(profile.y + profile.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
