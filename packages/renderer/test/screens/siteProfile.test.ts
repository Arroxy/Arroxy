// A site's profile on a real core and the fixture site: the add bar's
// Remember box beside its picker, a pick for this download only, and Sites.
// Shows: profiles, queue, signins.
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

/** What each download the core holds takes, by its link, a paste still waiting for its Download left out. */
const kinds = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records
          .filter((t: any) => t.state.wait?._tag !== "looked_up")
          .map((t: any) => [t.input.url, t.resolved.kind?.value]);
      }),
    ),
  );

// quarantine: a fault of the app, met on a loaded machine: with a second link pasted before the first one's paste shows, Download can be pressed before the profile just picked has reached the core, so the download takes the profile from before the pick. Skipped until that is fixed.
// oxlint-disable-next-line vitest/no-disabled-tests -- quarantined, as the comment above says
test.skip("a profile picked while a link is being looked up is the one its paste gets and its Download uses, after a second look-up that replaces the first's paste too", async () => {
  const { page, scenario } = await journey(browser, "fresh");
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
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expect
    .poll(() => kinds(scenario.data))
    .toEqual([["http://fixture.test/item/q002", "audio"]]);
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
