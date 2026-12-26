// The profile a pasted link gets, on a real core and the fixture site: a pick
// in the add bar, what it can be used for, and Settings' Profiles for links.
// Shows: profiles, queue, settings, signins.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import {
  allChoices,
  journey,
  linkBox,
  openPicker,
  pasteLinks,
  pasteRow,
  routeCore,
  settingsLine,
} from "./journey.ts";
import { expect, launch } from "./window.ts";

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
/** The Undo of the toast that says `text`. */
const toast = (page: Page, text: string) =>
  page.getByRole("listitem").filter({ hasText: text }).getByRole("button", { name: "Undo" });

test("a profile picked for a link is that download's alone until Use Audio only for gives it to the site's links, which its Undo takes back to the pick; the site's next link then gets it and says why, a pick over it has a way back, and Change opens the list at that line, which a word then typed in Settings' search leaves as it is, and where Remove takes it away and its Undo brings it back", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const shows = (what: string) =>
    expect(picker(page)).toHaveAccessibleName(`Profile: ${what}. Switch profile`);
  const pick = async (name: RegExp) =>
    (await openPicker(page)).getByRole("button", { name }).click();
  await paste(page, "http://fixture.test/item/q001", "q001");
  await shows("1080p video, your profile");
  await pick(/^Audio only/);
  await shows("Audio only, this download");
  const useFor = page.getByRole("group", { name: "Use Audio only for:" });
  await expect(useFor.getByRole("button")).toHaveText([
    "This download",
    "Fixture site links",
    "All other links",
  ]);
  await useFor.getByRole("button", { name: "Fixture site links" }).click();
  await shows("Audio only, Fixture site");
  await expect(useFor).toHaveCount(0);
  await toast(page, "Fixture site links now: Audio only").click();
  await shows("Audio only, this download");
  await useFor.getByRole("button", { name: "Fixture site links" }).click();
  await shows("Audio only, Fixture site");
  await a11y("a site's line set from the bar");

  // The site's next link gets its line, and a pick over it goes back to it.
  await paste(page, "http://fixture.test/item/q002", "q002");
  await shows("Audio only, Fixture site");
  await pick(/^720p video/);
  await shows("720p video, this download");
  await page.getByRole("button", { name: "Back to Audio only" }).click();
  await shows("Audio only, Fixture site");

  await expect(page.getByText("Audio only, your profile for Fixture site.")).toBeVisible();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const line = page.getByRole("combobox", { name: "Profile for Fixture site" });
  await expect(line).toHaveText(/^Audio only\W?$/);
  await a11y("Profiles for links, with a site's line");
  // The page is drawn anew at the letters its title fits; the line it opened at has had its focus.
  const find = page.getByRole("searchbox", { name: /^Find a setting/ });
  await find.pressSequentially("folder");
  await expect(find).toHaveValue("folder");
  await find.fill("");
  await expect(line).toHaveText(/^Audio only\W?$/);
  await page.getByRole("button", { name: "Remove the line for Fixture site" }).click();
  await expect(line).toHaveCount(0);
  // Focus stays on the page, on what is left of its list.
  await expect(page.getByRole("button", { name: "Give a site a profile…" })).toBeFocused();
  await toast(page, "Removed the line for Fixture site").click();
  await expect(line).toHaveText(/^Audio only\W?$/);
});

/** What each download the core holds takes, a paste still waiting for its Download left out. */
const downloads = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records
          .filter((t: any) => t.state.wait?._tag !== "looked_up")
          .map((t: any) => ({
            link: t.input.url,
            profile: t.readsProfile,
            quality: t.resolved["quality.height"]?.value,
          }));
      }),
    ),
  );
const downloadTile = (page: Page) => page.getByRole("button", { name: "Download", exact: true });
const accepts = (requests: ReadonlyArray<string>) =>
  requests.filter((r) => r.includes('"accept":')).length;

test.each([
  { when: "before the first one's paste shows", over: false },
  { when: "over the first one's paste", over: true },
])(
  "a profile and a quality picked after a second link was pasted $when are what its Download takes, pressed as soon as it shows and before the core has said it took them",
  async ({ over }) => {
    const { page, scenario } = await journey(browser, "fresh");
    const core = await routeCore(page);
    await expect(linkBox(page)).toBeVisible();
    const pick = async (name: RegExp) =>
      (await openPicker(page)).getByRole("button", { name }).click();
    // The core's news of a paste is held until the picks are made.
    let news = over ? undefined : core.holdEvents();
    await pasteLinks(page, "http://fixture.test/item/q001");
    if (over) await expect(pasteRow(page, "q001")).toBeVisible();
    await pick(/^Audio only/);
    if (over)
      await expect(picker(page)).toHaveAccessibleName(
        "Profile: Audio only, this download. Switch profile",
      );
    // Pasted again once the first look-up has ended: a link pasted during a look-up joins it.
    await expect(linkBox(page)).toBeEditable();
    news ??= core.holdEvents();
    // So are, until Download is pressed, what the bar asks of the paste and the answers to what it
    // writes to it.
    const words = core.hold((sent) => /^\{"method":"(get|edit)"/.test(sent));
    await pasteLinks(page, "http://fixture.test/item/q002");
    await expect(linkBox(page)).toBeEditable();
    await pick(/^720p video/);
    await allChoices(page);
    await page.getByRole("combobox", { name: "Highest quality" }).click();
    await page.getByRole("option", { name: "480p" }).click();
    news.release();
    await expect(pasteRow(page, "q002")).toBeVisible();
    await expect(pasteRow(page, "q001")).toHaveCount(0);
    await downloadTile(page).click();
    // Pressed, it can't be pressed twice.
    await expect(downloadTile(page)).toBeDisabled();
    words.release();
    await expect
      .poll(() => downloads(scenario.data))
      .toEqual([{ link: "http://fixture.test/item/q002", profile: "builtin.720p", quality: 480 }]);
    expect(accepts(core.requests())).toBe(1);
  },
);

test("a Download pressed before a pick reached the core, which then refuses the pick, downloads nothing and says it wasn't saved, and the link stays, for a Download of what the bar then shows", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await expect(linkBox(page)).toBeVisible();
  const news = core.holdEvents();
  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect(linkBox(page)).toBeEditable();
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await downloadTile(page).click();
  const refuse = () =>
    core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
      _tag: "invalid",
      message: "Some values aren't ones this core accepts",
      problems: [],
    });
  refuse();
  news.release();
  await expect(page.getByText("Not saved")).toBeVisible();
  await expect(pasteRow(page, "q001")).toContainText("Looked up, ready to download");
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
  expect(accepts(core.requests())).toBe(0);
  // Refused with no Download waiting for it, a pick goes from the bar just so.
  const again = refuse();
  await (await openPicker(page)).getByRole("button", { name: /^Audio only/ }).click();
  await again.refused;
  await expect(picker(page)).toHaveAccessibleName(
    "Profile: 1080p video, your profile. Switch profile",
  );
  await downloadTile(page).click();
  await expect
    .poll(() => downloads(scenario.data))
    .toEqual([{ link: "http://fixture.test/item/q001", profile: "builtin.1080p", quality: 1080 }]);
});

test("an option changed on a paste of two links is what its Download takes, and starts both", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await expect(page.getByText("2 links you pasted").first()).toBeVisible();
  await allChoices(page);
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "480p" }).click();
  await page.getByRole("button", { name: "Download 2", disabled: false }).first().click();
  await expect
    .poll(async () => (await downloads(scenario.data)).map((d: any) => d.quality))
    .toEqual([480, 480]);
});
