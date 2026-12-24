// A site's profile on a real core and the fixture site: the add bar's
// Remember box beside its picker, a pick for this download only, Sites,
// and removing a profile a site remembers.
// Shows: details, profiles, queue, signins.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import {
  allChoices,
  journey,
  openPicker,
  pasteRow,
  routeCore,
  settingsLine,
  pasteLinks,
  linkBox,
} from "./journey.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Looks one link up from the bar's box, as Enter does. */
async function paste(page: Page, link: string, title: string) {
  await pasteLinks(page, link);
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

test("Remember for the site keeps the bar's profile for the site's next links and unticking forgets it, offering Undo, and the box is off, with nothing saying to tick it, while the bar shows links typed but not pasted; a pick is for this download only, and Sites shows the site's profile and forgets it, with an Undo that brings it back", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  await paste(page, "http://fixture.test/item/q001", "q001");
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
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
  await expect(forgot).toHaveCount(0, { timeout: SOON_MS });
  await a11y("a site's profile remembered from the bar");

  // The next paste of the site gets its profile, and the box says so.
  await paste(page, "http://fixture.test/item/q002", "q002");
  await expect(remembered).toBeChecked();

  // A plain pick is for this download only: the site keeps its own.
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(remember).not.toBeChecked();
  // With a link typed over the paste the box is off, so nothing says to tick it.
  await box.fill("http://fixture.test/item/q003");
  await openPicker(page);
  await expect(page.getByRole("dialog", { name: "Profile for this download" })).not.toContainText(
    "Tick",
  );
  await page.keyboard.press("Escape");
  await box.fill("");

  // Sites lists the site for its profile, apart from its sign-in, and
  // Default forgets it, which leaves the site with nothing set off the list.
  await page.getByRole("button", { name: "Sites" }).first().click();
  const profile = page.getByRole("combobox", { name: "Profile for Fixture site" });
  await expect(profile).toHaveText(/^1080p video\W?$/);
  await profile.click();
  await page.getByRole("option", { name: "Default (1080p video)" }).click();
  await expect(profile).toHaveCount(0);
  // Focus stays on the screen, on what is left of it.
  await expect(page.getByRole("button", { name: "Give a site a profile…" })).toBeFocused();
  await forgot.getByRole("button", { name: "Undo" }).click();
  await expect(profile).toHaveText(/^1080p video\W?$/);
});

test("hiding a built-in profile, or deleting one of your own, that sites remember asks first, naming them, with focus back on More on Cancel and on the profile's row once hidden; the sites forget it, and Undo brings it and them back", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  await call("edit", {
    batch: [{ ref: { _tag: "site", site: "fixture" }, patch: { profile: "builtin.audio" } }],
  });
  await page.getByRole("navigation").getByRole("button", { name: "Profiles" }).click();
  await page.getByRole("row", { name: /^Audio only/ }).click();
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
  await expect(page.getByRole("row", { name: /^Audio only/ })).toBeFocused();
  await expect(page.getByText("1 site remembered this profile and forgot it")).toBeVisible();
  expect((await call("get", { ref: { _tag: "site", site: "fixture" } })).spec).toEqual({});
  await page.getByRole("button", { name: "Undo" }).click();
  // The profile is back, shown, and the site remembers it again.
  await expect(page.getByText("Remembered for 1 site: fixture.test")).toBeVisible();
  await expect(page.getByRole("row", { name: /^Audio only/ })).not.toContainText("Hidden");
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
  await page.getByRole("row", { name: /^Mine/ }).click();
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

test("hiding from its row a profile that new downloads use and a site remembers asks first and says what moved, and showing it again while that is said gives both back", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const site = { _tag: "site", site: "fixture" };
  await call("edit", { batch: [{ ref: site, patch: { profile: "builtin.1080p" } }] });
  await page.getByRole("navigation").getByRole("button", { name: "Profiles" }).click();
  const list = page.getByRole("group", { name: "Profiles" });
  const starred = list
    .getByRole("row")
    .filter({ has: page.getByRole("img", { name: "Used for new downloads" }) });
  await expect(starred).toContainText("1080p video");
  await expect(page.getByText("Remembered for 1 site: fixture.test")).toBeVisible();
  // Another profile is open: the question is about the row's.
  await list.getByRole("row", { name: /^4K video/ }).click();
  const eye = list.getByRole("row", { name: /^1080p video/ }).getByRole("button");
  await eye.click();
  const ask = page.getByRole("dialog", { name: "Hide 1080p video?" });
  await expect(ask).toContainText("fixture.test");
  await ask.getByRole("button", { name: "Hide" }).click();
  const said = page.locator("[data-sonner-toast]");
  await expect(said).toContainText("1 device used this profile and now uses Best quality");
  await expect(said).toContainText("1 site remembered this profile and forgot it");
  await expect(starred).toContainText("Best quality");
  await eye.click();
  await expect(starred).toContainText("1080p video");
  await expect(said).toHaveCount(0);
  expect((await call("get", { ref: site })).spec).toEqual({ profile: "builtin.1080p" });
});

test("the picker and All choices… count the downloads a pick covers: the links pasted, the one typed over them while it is what the bar plans, and an uncounted playlist's as the load limit's first 100, which its Download keeps; before any link it names no site, and the pick reaches the links pasted next", async () => {
  const { page } = await journey(browser, "fresh");
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(await openPicker(page)).toHaveAccessibleName("Profile for this download");
  await expect(page.getByText("Only this download.")).toBeVisible();
  await page.keyboard.press("Escape");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await pasteLinks(
    page,
    ["q001", "q002", "q003"].map((q) => `http://fixture.test/item/${q}`).join("\n"),
  );
  await expect(pasteRow(page, "q003")).toBeVisible();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(await openPicker(page)).toHaveAccessibleName("Profile for these 3 downloads");
  await page.keyboard.press("Escape");
  // A link typed over the paste is what the picker is about.
  await box.fill("http://fixture.test/item/q004");
  await expect(await openPicker(page)).toHaveAccessibleName("Profile for this download");
  await page.keyboard.press("Escape");
  await allChoices(page);
  await expect(
    page.locator("[data-pane]").getByRole("heading", { name: "This download" }),
  ).toBeVisible();
  await page.locator("[data-pane]").getByRole("button", { name: "Done" }).click();
  // A playlist whose site gives no count: its Download keeps the load limit's first 100.
  await box.fill("");
  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await pasteLinks(page, "http://fixture.test/list/uncounted");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("Looked up");
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await expect(await openPicker(page)).toHaveAccessibleName("Profile for these 100 downloads");
  await expect(page.getByText("Only these 100 downloads.")).toBeVisible();
});

test("a profile picked while a link is being looked up is the one its paste gets, after a second look-up that replaces the first's paste too", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await expect(linkBox(page)).toBeVisible();
  // The pastes stay out of sight until the picks are made: the core's news
  // of them is held.
  const news = core.holdEvents();
  await pasteLinks(page, "http://fixture.test/item/q001");
  await (await openPicker(page)).getByRole("button", { name: /^720p video/ }).click();
  // Paste again once the first look-up has ended: a link pasted during a look-up joins that
  // look-up's box instead of replacing its paste.
  await expect(linkBox(page)).toBeEditable();
  await pasteLinks(page, "http://fixture.test/item/q002");
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  news.release();
  await expect(pasteRow(page, "q002")).toBeVisible();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: Audio only, this download. Switch profile",
  );
  await expect(page.getByText("Not saved")).toHaveCount(0, { timeout: SOON_MS });
});

// Bug: the bar kept a cleared paste's one-time profile on the next link while it was looked up.
test("a cleared paste's one-time profile stays with it: the next link shows your profile while it is looked up", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await paste(page, "http://fixture.test/item/q001", "q001");
  await expect(pasteRow(page, "q001")).toContainText("Looked up");
  await (await openPicker(page)).getByRole("button", { name: /^720p video/ }).click();
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 720p video, this download. Switch profile",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, "http://fixture.test/item/q002");
  await expect.poll(() => added.asked).toBe(1);
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
  added.release();
  await expect(pasteRow(page, "q002")).toContainText("Looked up");
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
});

test("Remember ticked while a pick is on its way keeps the pick for the site", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const core = await routeCore(page);
  await paste(page, "http://fixture.test/item/q001", "q001");
  await expect(pasteRow(page, "q001")).toContainText("Looked up");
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

test("Sites gives a site a profile from a link or a site's name, says when the words name no site, and Forget all asks first, naming the sites, forgets every site's, leaving the list, and Undo brings them back", async () => {
  const { page } = await journey(browser, "fresh");
  await page.getByRole("button", { name: "Sites" }).first().click();
  const setFor = async (word: string, profile?: RegExp) => {
    await page.getByRole("button", { name: "Give a site a profile…" }).click();
    const form = page.getByRole("dialog", { name: "Give a site a profile" });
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
  // With nothing else set, both leave the list.
  await expect(youtube).toHaveCount(0);
  await expect(fixture).toHaveCount(0);
  await expect(page.getByText("2 sites forgot their profiles")).toBeVisible();
  await expect(page.getByRole("button", { name: "Give a site a profile…" })).toBeFocused();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(youtube).toHaveText(/^Audio only/);
  await expect(fixture).toHaveText(/^1080p video/);
});

const q001 = "http://fixture.test/item/q001";
const youtube = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
test("on a phone, Per site's popover, opened while the pasted links are looked up, closes as the paste's page covers the bar once the look-up ends, focus on that page", async () => {
  const { page, scenario } = await journey(browser, "fresh", { width: 390, height: 800 });
  // fixture.test's own profile, which makes the two links' profiles Per site.
  await caller(scenario.data)("edit", {
    batch: [{ ref: { _tag: "site", site: "fixture" }, patch: { profile: "builtin.audio" } }],
  });
  const core = await routeCore(page);
  // The look-up held before it adds, so its paste and the page over the bar come once it goes on.
  const added = core.hold((sent) => sent.includes('"light":true'));
  await pasteLinks(page, `${q001}\n${youtube}`);
  await expect.poll(() => added.asked).toBe(1);
  await settingsLine(page)
    .getByRole("button", { name: /^Per site/ })
    .click();
  const sites = page.getByRole("dialog", { name: "Profiles per site" });
  await expect(sites).toBeVisible();
  added.release();
  const paste = page.locator("section[data-page]");
  await expect(paste).toContainText("2 links you pasted");
  await expect(sites).toHaveCount(0);
  // The page takes the focus its trigger, now out of reach, can't.
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest("section[data-page]")))
    .toBe(true);
});

test("Per site's popover, opened while the pasted links are looked up, stays open as their paste shows; it sets and forgets each site's profile, and a profile picked there for all of the paste leaves the sites' alone", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const call = caller(scenario.data);
  const site = async (key: string) =>
    (await call("get", { ref: { _tag: "site", site: key } })).spec;
  await call("edit", {
    batch: [{ ref: { _tag: "site", site: "fixture" }, patch: { profile: "builtin.audio" } }],
  });
  // The look-up's answer is held while Per site opens, and the paste it makes held longer: the
  // look-up answers before its paste shows, as the core may answer before its watches tell.
  const core = await routeCore(page);
  const perSite = settingsLine(page).getByRole("button", { name: /^Per site/ });
  await expect(linkBox(page)).toBeVisible();
  const told = core.holdEvents();
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, `${q001}\n${youtube}`);
  await expect.poll(() => added.asked).toBe(1);
  await expect(perSite).toBeVisible();
  await perSite.click();
  const sites = page.getByRole("dialog", { name: "Profiles per site" });
  await expect(sites).toBeVisible();
  // Until the paste shows, the bar plans the links it looked up, never an empty box, whose plan
  // would answer Per site away. Per site still showing could be read before that plan answers,
  // so the plan the window sends is checked too: it is what closes the gap, not a detail.
  const emptyPlans = () =>
    core
      .requests()
      .filter((r) => r.includes('"method":"plan"') && r.includes('"_tag":"add","inputs":[]'))
      .length;
  const before = emptyPlans();
  added.release();
  await expect(linkBox(page)).toHaveValue("");
  await expect(perSite).toBeVisible();
  await expect(sites).toBeVisible();
  told.release();
  await expect(page.getByText("2 links you pasted").first()).toBeVisible();
  expect(emptyPlans()).toBe(before);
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
// and its card says where the video comes from.
test("a page whose video is embedded from another site says so on its card, the Remember box naming the page's site, whose profile the video follows", async () => {
  const { page } = await journey(browser, "fresh");
  await paste(page, "http://open.test/embed/q001", "q001");
  const row = pasteRow(page, "q001");
  await expect(row).toContainText("A page · 1 video (embedded from fixture.test)");
  await expect(page.getByRole("checkbox", { name: "Remember for open.test" })).toBeVisible();
});
