// Adding on a real core, from the keyboard alone: what the core
// makes of pasted links before anything is added, and the profile new
// downloads use on this device.
// Shows: choices, details, done, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { allChoices, journey, openDetails, pasteRow, routeCore, tabTo } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("links typed by keys alone show what each one is before anything is added", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await tabTo(page, box, "the link box");
  await page.keyboard.type("http://fixture.test/list/playlist");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("http://fixture.test/item/file");
  // What the core makes of each link, asking no site: the playlist says it is one.
  const lines = page.getByRole("listitem");
  await expect(lines.filter({ hasText: "list/playlist" })).toContainText("Playlist");
  await expect(lines.filter({ hasText: "item/file" })).not.toContainText("Playlist");
  await a11y("two links read before they are added");
});

test("links looked up by Enter show in the paste as their look-up stands and not among downloads", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist\nhttp://fixture.test/item/file");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();
  // Each link once Arroxy has looked it up, by its title, waiting for Download.
  await expect(pasteRow(page, "Fixture file")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
  await a11y("a paste looked up");
});

test("a pasted link's Download says Download this video only for a video: a song's and a post's say Download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const looked = async (link: string, title: string) => {
    await box.fill(link);
    await box.press("Enter");
    const row = pasteRow(page, title);
    await expect(row).toContainText("Looked up, ready to download");
    return row;
  };
  for (const [link, title] of [
    ["http://fixture.test/item/song", "Second Wind"],
    ["http://fixture.test/item/post", "Post post"],
  ] as const) {
    const row = await looked(link, title);
    await expect(row.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
    await expect(row.getByRole("button", { name: /this video/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear the pasted links" }).click();
    await expect(row).toHaveCount(0);
  }
  const video = await looked("http://fixture.test/item/video", "Fixture video");
  await expect(
    video.getByRole("button", { name: "Download this video", exact: true }),
  ).toBeEnabled();
});

// Both parts below open on the paste the core already holds (`pasted`: a video
// and a playlist's five wait for Download), so no look-up is repeated.
test("a profile picked by keys in place of the user's defaults a new device starts with is the one the paste's switcher names", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  await page.getByRole("button", { name: "Download 6", disabled: false }).waitFor();
  await tabTo(page, page.getByRole("button", { name: /^Profile: 1080p video/ }), "the profile");
  await page.keyboard.press("Enter");
  const audio = page.getByRole("button", { name: /^Audio only/ });
  await tabTo(page, audio, "Audio only");
  await a11y("the profile switcher open");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Profile: Audio only/ })).toBeVisible();
});

test("Download, counting what the paste starts, starts its links with the profile picked in place of the user's defaults, says so and empties the paste, and the next link is back on your profile", async () => {
  const { page, a11y } = await journey(browser, "pasted");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await page.getByRole("button", { name: "Download 6", disabled: false }).waitFor();
  await page.getByRole("button", { name: /^Profile: 1080p video/ }).click();
  await page.getByRole("button", { name: /^Audio only/ }).click();
  await expect(page.getByRole("button", { name: /^Profile: Audio only/ })).toBeVisible();
  // Download is off until the pick's write lands (`options.settled`), and the
  // key does nothing meanwhile.
  await page.getByRole("button", { name: "Download 6", disabled: false }).waitFor();
  await tabTo(page, box, "the link box");
  // The video, and the playlist's link starts each of its five videos.
  await page.keyboard.press("ControlOrMeta+Enter");
  const started = page.locator("[data-sonner-toast]").filter({ hasText: "Downloading 6" });
  await expect(started).toBeVisible();
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  await expect(box).toBeFocused();
  await a11y("the paste downloading");
  // The playlist's videos, finished, leave Downloads for Done.
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.locator("[role=row][data-key]").filter({ hasText: "Fixture playlist" }),
  ).toHaveCount(1);
  // The download's own choices say what it takes from the profile.
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "Fixture playlist" }),
  );
  // The tabs are one Tab stop; the arrow keys move between them.
  await tabTo(page, details.getByRole("tab", { selected: true }), "the details' tabs");
  const choices = details.getByRole("tab", { name: "Choices" });
  for (let i = 0; i < 3 && !(await choices.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(choices).toHaveAttribute("aria-selected", "true");
  await expect(details.getByRole("tabpanel", { name: "Choices" })).toContainText("Audio only");
  // The pick was for those downloads: the next link gets your profile.
  await nav.getByRole("button", { name: /^Downloads/ }).click();
  await box.fill("http://fixture.test/item/q001");
  await expect(
    page.getByRole("button", { name: /^Profile: 1080p video, your profile/ }),
  ).toBeVisible();
});

test("an option changed while the links are being looked up reaches the downloads the look-up adds", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  // The look-up stays on its way until the option is changed: the core's
  // answer to what it plans, with the options as they were, is held.
  const held = core.hold((p) => p.includes('"method":"plan"') && p.includes('"choices":{}'));
  await box.press("Enter");
  await allChoices(page);
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  expect(held.asked).toBeGreaterThan(0);
  held.release();
  await expect(pasteRow(page, "subtitled")).toContainText("Looked up, ready to download");
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
  await page
    .getByRole("button", { name: "Download this video", exact: true, disabled: false })
    .click();
  // The download it started holds the option as its own.
  await page.getByText("Started 1 download").waitFor();
  await page.getByRole("button", { name: "Dismiss" }).click();
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "subtitled" }),
  );
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Set for this download/);
});

// Bug: the core may answer a look-up's add before its watch shows the paste,
// and the bar emptied the link box at the answer, so its panel closed until
// the paste showed, taking with it a list open in the paste's choices.
test("The paste's choices stay open after a look-up added its links and before they show in the paste, and an option picked then reaches the paste", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  await allChoices(page);
  const events = core.holdEvents();
  await box.press("Enter");
  // The look-up's add answered: the links left the box, their paste hasn't shown.
  await expect(box).toHaveValue("");
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  await expect(pasteRow(page, "subtitled")).toHaveCount(0);
  events.release();
  await expect(pasteRow(page, "subtitled")).toContainText("Looked up, ready to download");
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
  // The core's paste holds it, not only this window: a reload reads it back.
  await page.reload();
  await allChoices(page);
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
});

// Bug: the bar's panel stayed open for a look-up whose add the core answered
// for as long as its paste never showed, such as an add the core no longer has.
test("The bar's panel closes again when the core has no paste for the look-up's add, though no paste showed", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  const events = core.holdEvents();
  let added = false;
  // Hand-written around the refusal's shape (`invalid` with no problems, the
  // contract's own test line) for a read of the add's task, which stands for it being gone.
  core.refuse(
    (sent) => {
      if (sent.startsWith('{"method":"add"')) added = true;
      return added && sent.startsWith('{"method":"get"');
    },
    { _tag: "invalid", message: "gone", problems: [] },
  );
  await box.press("Enter");
  await expect(box).toHaveValue("");
  // The bar's hint shows only while the bar is closed.
  await expect(page.getByText("anywhere in the window")).toBeVisible();
  events.release();
});
