// A site's profile on a real core and the fixture site: the add bar's
// Remember box beside its picker, a pick for this download only, Sites,
// and removing a profile a site remembers.
// Shows: details, profiles, queue, signins.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { allChoices, journey, openPicker, pasteRow, routeCore, settingsLine } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Looks one link up from the bar's box, as Enter does. */
async function paste(page: Page, link: string, title: string) {
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(link);
  await box.press("Enter");
  await expect(pasteRow(page, title)).toBeVisible();
}
const picker = (page: Page) =>
  settingsLine(page).getByRole("button", { name: /^Profile: .*Switch profile$/ });
/** Calls the journey's core as the CLI does. */
const caller = (data: string) => (method: string, payload: object) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        return (yield* c.call(method, payload as never)) as {
          readonly spec?: { readonly profile?: string };
        };
      }),
    ),
  );
/** The line under the bar that says which profile applies and why. */
const why = (page: Page, text: string | RegExp) =>
  page.locator("p").filter({ hasText: text }).first();

test("Remember for the site keeps the bar's profile for the site's next links and unticking forgets it, offering Undo, and the box is off, with nothing saying to tick it, while the bar shows links typed but not pasted; a pick is for this download only, and Sites shows the site's profile and forgets it, with an Undo that brings it back", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  await paste(page, "http://fixture.test/item/q001", "q001");
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
  await expect(why(page, "1080p video because it is your profile.")).toBeVisible();
  const remember = page.getByRole("checkbox", { name: "Remember for fixture.test" });
  await expect(remember).not.toBeChecked();
  // A link typed over the paste is what the line shows, and the box, which
  // writes the paste, can't remember for its site.
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await expect(page.getByRole("checkbox", { name: "Remember for youtube.com" })).toBeDisabled();
  await box.fill("");
  await remember.click();
  const remembered = page.getByRole("checkbox", { name: "Remembered for fixture.test" });
  await expect(remembered).toBeChecked();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, fixture.test. Switch profile",
  );
  // Unticked, the site forgets it and the paste is back on your profile;
  // the toast's Undo remembers it again.
  await remembered.click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
  const forgot = page.getByRole("listitem").filter({ hasText: "fixture.test forgot its profile" });
  await forgot.getByRole("button", { name: "Undo" }).click();
  await expect(remembered).toBeChecked();
  await expect(forgot).toHaveCount(0);
  await a11y("a site's profile remembered from the bar");

  // The next paste of the site gets its profile, and says why.
  await paste(page, "http://fixture.test/item/q002", "q002");
  await expect(remembered).toBeChecked();
  await expect(why(page, "1080p video because fixture.test remembers it.")).toBeVisible();

  // A plain pick is for this download only: the site keeps its own.
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(remember).not.toBeChecked();
  await expect(
    why(page, /Audio only for this download only\. fixture\.test keeps 1080p video/),
  ).toBeVisible();
  // With a link typed over the paste the box is off, so nothing says to tick it.
  await box.fill("http://fixture.test/item/q003");
  await expect(
    page.locator("p").filter({
      hasText: /^Audio only for this download only\. fixture\.test keeps 1080p video\.$/,
    }),
  ).toBeVisible();
  await openPicker(page);
  await expect(page.getByRole("dialog", { name: "Profile for this download" })).not.toContainText(
    "Tick",
  );
  await page.keyboard.press("Escape");
  await box.fill("");

  // Sites shows the site's profile apart from its sign-in, and forgets it.
  await page.getByRole("button", { name: "Sites" }).first().click();
  const profile = page.getByRole("combobox", { name: "Profile for Fixture site" });
  await expect(profile).toContainText("1080p video");
  await page
    .getByRole("listitem")
    .filter({ has: profile })
    .getByRole("button", { name: "Forget" })
    .click();
  await expect(profile).toContainText("Your profile · 1080p video");
  await forgot.getByRole("button", { name: "Undo" }).click();
  await expect(profile).toContainText("1080p video");
  await expect(profile).not.toContainText("Your profile");
});

test("hiding a built-in profile, or deleting one of your own, that sites remember asks first, naming them, with focus back on More on Cancel and on the profile's row once hidden; the sites forget it, and Undo brings it and them back", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  await call("edit", {
    batch: [{ ref: { _tag: "site", site: "fixture" }, patch: { profile: "builtin.audio" } }],
  });
  await page.getByRole("navigation").getByRole("button", { name: "Profiles" }).click();
  await page.getByRole("option", { name: /^Audio only/ }).click();
  await expect(page.getByText("Remembered for 1 site: fixture.test")).toBeVisible();
  const more = page.getByRole("button", { name: "More for this profile" });
  const ask = page.getByRole("dialog", { name: "Hide Audio only?" });
  // From the keyboard, as a person who can't use a pointer goes.
  const hide = async () => {
    await more.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Hide" }).focus();
    await page.keyboard.press("Enter");
    await expect(ask).toBeVisible();
  };
  await hide();
  await ask.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.press("Enter");
  await expect(ask).toBeHidden();
  await expect(more).toBeFocused();
  await hide();
  await expect(ask).toContainText("A site remembers it: fixture.test.");
  await ask.getByRole("button", { name: "Hide" }).focus();
  await page.keyboard.press("Enter");
  await expect(ask).toBeHidden();
  await expect(page.getByRole("option", { name: /^Audio only/ })).toBeFocused();
  await expect(page.getByText("1 site remembered this profile and forgot it")).toBeVisible();
  expect((await call("get", { ref: { _tag: "site", site: "fixture" } })).spec).toEqual({});
  await page.getByRole("button", { name: "Undo" }).click();
  // The profile is back, shown, and the site remembers it again.
  await expect(page.getByText("Remembered for 1 site: fixture.test")).toBeVisible();
  await expect(page.getByRole("option", { name: /^Audio only/ })).not.toContainText("Hidden");
  expect((await call("get", { ref: { _tag: "site", site: "fixture" } })).spec).toEqual({
    profile: "builtin.audio",
  });

  // A profile of your own is deleted, not hidden, with the same question.
  const made = (await call("edit", {
    batch: [{ ref: { _tag: "profile" }, patch: { name: "Mine", choices: {} } }],
  })) as unknown as { results: ReadonlyArray<{ created?: { key: string } }> };
  const mine = made.results[0]!.created!.key;
  await call("edit", {
    batch: ["fixture", "youtube"].map((site) => ({
      ref: { _tag: "site", site },
      patch: { profile: mine },
    })),
  });
  await page.getByRole("option", { name: /^Mine/ }).click();
  await expect(page.getByText(/^Remembered for 2 sites: /)).toBeVisible();
  await more.click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const del = page.getByRole("dialog", { name: "Delete Mine?" });
  await expect(del).toContainText("2 sites remember it");
  await del.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("2 sites remembered this profile and forgot it")).toBeVisible();
  for (const site of ["fixture", "youtube"])
    expect((await call("get", { ref: { _tag: "site", site } })).spec).toEqual({});
  await page
    .getByRole("listitem")
    .filter({ hasText: "Deleted Mine" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(page.getByText(/^Remembered for 2 sites: /)).toBeVisible();
  for (const site of ["fixture", "youtube"])
    expect((await call("get", { ref: { _tag: "site", site } })).spec).toEqual({ profile: mine });
});

test("the line under the bar and All choices… count the downloads a pick covers: the links typed while they are what the bar plans, and a playlist's as these downloads; before any link it names no site, and the pick reaches the links pasted next", async () => {
  const { page } = await journey(browser, "fresh");
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(
    why(page, "Audio only for this download only. Your profile (1080p video) is unchanged."),
  ).toBeVisible();
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(["q001", "q002", "q003"].map((q) => `http://fixture.test/item/${q}`).join("\n"));
  await box.press("Enter");
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(
    why(
      page,
      "Audio only for these 3 downloads only. fixture.test and your profile (1080p video) are unchanged.",
    ),
  ).toBeVisible();
  // A link typed over the paste is what the line is about.
  await box.fill("http://fixture.test/item/q004");
  await expect(
    why(page, "for this download only. fixture.test and your profile (1080p video) are unchanged."),
  ).toBeVisible();
  await allChoices(page);
  await expect(
    page.locator("[data-pane]").getByRole("heading", { name: "This download" }),
  ).toBeVisible();
  await page.locator("[data-pane]").getByRole("button", { name: "Done" }).click();
  // A playlist's downloads aren't counted until it is looked up.
  await box.fill("");
  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await box.fill("http://fixture.test/list/uncounted");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toBeVisible();
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(
    why(
      page,
      "for these downloads only. fixture.test and your profile (1080p video) are unchanged.",
    ),
  ).toBeVisible();
  await expect(await openPicker(page)).toHaveAccessibleName("Profile for these downloads");
  await expect(page.getByText("Only these downloads.")).toBeVisible();
});

test("a profile picked while a link is being looked up is the one its paste gets, after a second look-up that replaces the first's paste too", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  // The pastes stay out of sight until the picks are made: the core's news
  // of them is held.
  const news = core.holdEvents();
  await box.press("Enter");
  await (await openPicker(page)).getByRole("button", { name: /^720p video/ }).click();
  await box.fill("http://fixture.test/item/q002");
  await box.press("Enter");
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  news.release();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(page.getByText("Not saved")).toHaveCount(0);
});

test("Remember ticked while a pick is on its way keeps the pick for the site", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const core = await routeCore(page);
  await paste(page, "http://fixture.test/item/q001", "q001");
  // The window hears nothing of the pick before the box is ticked.
  const news = core.holdEvents();
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await page.getByRole("checkbox", { name: "Remember for fixture.test" }).click();
  news.release();
  await expect(page.getByRole("checkbox", { name: "Remembered for fixture.test" })).toBeChecked();
  expect((await call("get", { ref: { _tag: "site", site: "fixture" } })).spec).toEqual({
    profile: "builtin.audio",
  });
});

test("Sites sets a site's profile from a link or a site's name, says when the words name no site, and Forget all asks first, naming the sites, forgets every site's, and Undo brings them back", async () => {
  const { page } = await journey(browser, "fresh");
  await page.getByRole("button", { name: "Sites" }).first().click();
  const setFor = async (word: string, profile?: RegExp) => {
    await page.getByRole("button", { name: "Set a profile for a site…" }).click();
    const form = page.getByRole("dialog", { name: "Set a profile for a site" });
    await form.getByRole("textbox", { name: "A link or a site's name" }).fill(word);
    if (profile) {
      await form.getByRole("combobox", { name: "Profile" }).click();
      await page.getByRole("option", { name: profile }).click();
    }
    await form.getByRole("button", { name: "Set", exact: true }).click();
    return form;
  };
  const youtube = page.getByRole("combobox", { name: "Profile for YouTube" });
  const fixture = page.getByRole("combobox", { name: "Profile for Fixture site" });
  await setFor("https://www.youtube.com/watch?v=dQw4w9WgXcQ", /^Audio only/);
  await expect(youtube).toHaveText(/^Audio only/);
  // With no profile picked, the form sets your profile.
  await setFor("fixture.test");
  await expect(fixture).toHaveText(/^1080p video/);
  const form = await setFor("notasite");
  await expect(form.getByRole("alert")).toHaveText("No site Arroxy knows by that name or link.");
  await page.keyboard.press("Escape");
  const forgetAll = page.getByRole("button", { name: "Forget all 2" });
  await forgetAll.click();
  const ask = page.getByRole("dialog", { name: "Forget all 2 sites' profiles?" });
  await expect(ask).toContainText(
    "youtube.com and fixture.test forget their profiles, and their links get your profile, 1080p video.",
  );
  // Cancel forgets nothing and gives focus back to the button.
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  await expect(forgetAll).toBeFocused();
  await expect(youtube).toHaveText(/^Audio only/);
  await forgetAll.click();
  await ask.getByRole("button", { name: "Forget all 2" }).click();
  await expect(youtube).toHaveText(/^Your profile · 1080p video/);
  await expect(fixture).toHaveText(/^Your profile · 1080p video/);
  await expect(page.getByText("2 sites forgot their profiles")).toBeVisible();
  await expect(page.getByRole("button", { name: "Set a profile for a site…" })).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(youtube).toHaveText(/^Audio only/);
  await expect(fixture).toHaveText(/^1080p video/);
});

test("Per site's popover sets and forgets each site's profile, and a profile picked there for all of the paste leaves the sites' alone", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const site = async (key: string) =>
    (await call("get", { ref: { _tag: "site", site: key } })).spec;
  await call("edit", {
    batch: [{ ref: { _tag: "site", site: "fixture" }, patch: { profile: "builtin.audio" } }],
  });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await box.press("Enter");
  await settingsLine(page)
    .getByRole("button", { name: /^Per site/ })
    .click();
  const sites = page.getByRole("dialog", { name: "Profiles per site" });
  await sites.getByRole("button", { name: "Profile for youtube.com: 1080p video" }).click();
  await page.getByRole("menuitemradio", { name: "720p video" }).click();
  await expect(
    sites.getByRole("button", { name: "Profile for youtube.com: 720p video" }),
  ).toBeVisible();
  await sites.getByRole("button", { name: "Forget the profile for fixture.test" }).click();
  await expect(
    sites.getByRole("button", { name: "Profile for fixture.test: 1080p video" }),
  ).toBeVisible();
  expect(await site("fixture")).toEqual({});
  expect(await site("youtube")).toEqual({ profile: "builtin.720p" });
  await sites.getByRole("button", { name: /^Use one profile for/ }).click();
  await page.getByRole("menuitemradio", { name: "480p video" }).click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 480p video, this download. Switch profile",
  );
  expect(await site("youtube")).toEqual({ profile: "builtin.720p" });
});

test("Remember ticked and then another profile picked, while a write is on its way, keeps the ticked one for the site and gives the pick to these downloads only", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const core = await routeCore(page);
  await paste(page, "http://fixture.test/item/q001", "q001");
  // The core's answer to the first pick is held, so what follows waits behind it.
  const held = core.hold((p) => p.includes('"method":"edit"'));
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await page.getByRole("checkbox", { name: "Remember for fixture.test" }).click();
  await (await openPicker(page)).getByRole("button", { name: /^720p video/ }).click();
  expect(held.asked).toBeGreaterThan(0);
  held.release();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 720p video, this download. Switch profile",
  );
  expect((await call("get", { ref: { _tag: "site", site: "fixture" } })).spec).toEqual({
    profile: "builtin.audio",
  });
});

// A page that embeds another site's video takes the page's site's profile,
// and its row and the line under the bar say where the video comes from.
test("a page whose video is embedded from another site says so on its row and under the bar, the video following the page's site", async () => {
  const { page } = await journey(browser, "fresh");
  await paste(page, "http://open.test/embed/q001", "q001");
  const row = pasteRow(page, "q001");
  await expect(row).toContainText("· open.test");
  await expect(row).toContainText("A page · 1 video (embedded from fixture.test)");
  await expect(
    why(
      page,
      "1080p video because it is your profile. The page is open.test; the video it embeds from fixture.test follows the page.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Remember for open.test" })).toBeVisible();
  // A link typed over the paste is what the line is about: no embed of the paste's.
  await page
    .getByRole("textbox", { name: "Links to download" })
    .fill("http://fixture.test/item/q002");
  await expect(why(page, "1080p video because it is your profile.")).toBeVisible();
  await expect(page.getByText("embeds from", { exact: false })).toHaveCount(0);
});
