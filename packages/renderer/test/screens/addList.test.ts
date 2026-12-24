// A pasted list on the add bar on a real core: the playlist a pasted video
// names, a channel, a list past the load limit, one whose count is unknown
// or past a thousand, and the size questions How many's All asks.
// Shows: choices, details, done, queue.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { afterAll, beforeAll, test } from "vitest";
import {
  allChoices,
  journey,
  openPicker,
  pasteRow,
  routeCore,
  settingsLine,
  tabTo,
  pasteLinks,
  linkBox,
} from "./journey.ts";
import { openAll, pick, rowOf } from "./rows.ts";
import { toastDid, toastOver } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Sets the paste's How many in every choice of the side pane, which it then closes. */
async function howMany(page: Page, value: string) {
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  await openAll(pane);
  await pick(rowOf(pane, "How many"), value);
  await page.keyboard.press("Escape");
}

/** The add bar's tile of this title, and its ▾. */
const tile = (page: Page, title: string) => page.getByRole("button", { name: title, exact: true });
const more = (page: Page, title: string) =>
  page.getByRole("button", { name: `More ways: ${title}`, exact: true });

// Bug: a Mix's card said "In the Mix Mix - …", its title saying Mix already, and 50 videos
// while its How many said its size wasn't known yet.
test("a pasted link that names a video in a Mix calls the list a Mix, never a playlist: its card names it by its title alone, with the size its How many says, The Mix, and This video's hint leaves the rest of the Mix", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/m001?list=mix");
  await expect(pasteRow(page, "m001")).toContainText("In Fixture Mix · 50 videos");
  await expect(tile(page, "The Mix")).toBeVisible();
  await more(page, "The Mix").click();
  await expect(page.getByRole("dialog")).toContainText("It has 50 videos.");
  await page.keyboard.press("Escape");
  await expect(tile(page, "This video")).toBeEnabled();
  await tabTo(page, tile(page, "This video"), "This video");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(
    "Download only this video, not the rest of the Mix",
  );
});

// Bug: a tile pressed before its link's look-up stayed pending past it, and went to the next
// link that offered it.
test("a tile pressed before its link is looked up is for that link alone: Download, pressed on a typed video and pasted over before that video's paste shows, starts nothing, nor does the link pasted over it until a press", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const box = linkBox(page);
  await box.fill("http://fixture.test/item/p001");
  // The pastes stay out of sight until the second link is in the box.
  const news = core.holdEvents();
  await tile(page, "Download").click();
  // Its look-up answered: the box takes a paste again.
  await expect(box).toBeEditable();
  await pasteLinks(page, "http://fixture.test/item/p002");
  await expect(box).toHaveValue("http://fixture.test/item/p002");
  await expect(box).toBeEditable();
  news.release();
  const next = pasteRow(page, "Fixture p002");
  await expect(next).toContainText("Looked up, ready to download");
  await expect(tile(page, "Download")).toBeEnabled();
  // A round trip to the core after the paste offered Download: still nothing started.
  await openPicker(page);
  await page.keyboard.press("Escape");
  await expect(next).toBeVisible();
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
});

test("a pasted link that names a video and its list shows the video on its card, with the list it is in and that list's size, and two tiles, This video and The playlist, each ▾ holding Add without starting and The playlist's How many too; This video, by keys, downloads the video alone, focus going back to the link box, and The playlist downloads the list; a line says what of the list that takes only where it isn't all of it", async () => {
  const { page, a11y } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  const grid = page.getByRole("grid", { name: "Downloads" });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  // The fixture's playlist holds 5 videos; the pasted one is its second.
  const card = pasteRow(page, "Fixture p002");
  await expect(card).toContainText("In the playlist Fixture playlist · 5 videos");
  // The playlist is taken whole, so no line says what of it.
  await expect(page.getByText(/just this one/)).toHaveCount(0);
  await a11y("a pasted link naming a video and its list");
  await more(page, "This video").click();
  await expect(page.getByRole("dialog").getByRole("button")).toHaveText([/^Add without starting/]);
  await page.keyboard.press("Escape");
  await more(page, "The playlist").click();
  const menu = page.getByRole("dialog");
  await expect(menu).toContainText("How many from this playlistIt has 5 videos.");
  await expect(menu.getByRole("button", { name: "All 5" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Add without starting/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await tabTo(page, tile(page, "This video"), "This video");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(
    "Download only this video, not the rest of the playlist",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(box).toHaveValue("");
  // The tiles stay, the box empty: focus goes back to it.
  await expect(box).toBeFocused();
  // The fixture's video is small, so it is done at once: Done holds it alone.
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.getByRole("grid", { name: "Done" }).getByRole("row").filter({ hasText: "Fixture" }),
  ).toHaveText([/Fixture p002/]);
  await nav.getByRole("button", { name: /^Downloads/ }).click();

  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(card).toContainText("5 videos");
  await tile(page, "The playlist").click();
  await expect(grid.getByText("Fixture playlist").first()).toBeVisible();
  await expect(card).toHaveCount(0);

  await pasteLinks(page, "http://fixture.test/item/p002?list=big-list");
  await expect(
    page.getByText(
      "This video: just this one · The playlist: the first 100 of 300 (All 300 in its ▾)",
      { exact: true },
    ),
  ).toBeVisible();
});

test("a pasted channel's How many names it a channel, and under How many 10, more than the 3 its site says it has, no line says Download takes a part of it", async () => {
  // Under a profile that takes its videos, which are plain files.
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/channel");
  await expect(pasteRow(page, "Fixture channel")).toContainText("Channel");
  await more(page, "Download").click();
  await expect(page.getByRole("dialog")).toContainText("How many from this channel");
  await page.keyboard.press("Escape");
  await howMany(page, "10");
  await expect(tile(page, "Download")).toBeEnabled();
  await expect(page.getByText(/^Download: /)).toHaveCount(0);
});

test("Choose first… on a pasted video in a list asks which; Pick from the playlist opens the list's chooser in the side pane with every video ticked, and Download there starts as many as are left ticked", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(pasteRow(page, "Fixture p002")).toContainText("5 videos");
  const choose = page.getByRole("button", { name: "Choose first…" });
  await choose.click();
  // Anchored to its trigger, the menu shows under it: an unanchored one
  // stays transparent in the page's corner.
  const which = page.getByRole("dialog");
  await expect(which).toHaveCSS("opacity", "1");
  expect((await which.boundingBox())!.y).toBeGreaterThan((await choose.boundingBox())!.y);
  await which.getByRole("button", { name: /^Pick from the playlist/ }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const list = details.getByRole("grid", { name: "Which videos?" });
  await expect(details.getByText("5 of 5 ticked")).toBeVisible();
  await list.getByRole("row", { name: /Fixture p001/ }).click();
  await expect(details.getByText("4 of 5 ticked")).toBeVisible();
  await details.getByRole("button", { name: "Download 4 videos", disabled: false }).click();
  // The fixture's videos are small, so they are done at once: Done holds the four ticked.
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/4 videos · Finished/);
});

test("The playlist, on a pasted video in a list, downloads every video of the list", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(pasteRow(page, "Fixture p002")).toContainText("5 videos");
  await tile(page, "The playlist").click();
  await expect(pasteRow(page, "Fixture p002")).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/5 videos · Finished/);
});

// Bug: with a number typed in How many's Any number, Add without starting
// beside it added the list's whole default, not that number; then it added
// that number but its toast counted the whole list.
test.each([
  ["every video of the list", undefined, 5],
  ["the number typed in its How many, which its words name,", "2", 2],
] as const)(
  "Add without starting, in The playlist's ▾ on a pasted video in a list, adds %s paused, its toast counting what it added",
  async (_, typed, videos) => {
    const { page } = await journey(browser, "fresh", { everything: true });
    await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
    await expect(pasteRow(page, "Fixture p002")).toContainText("5 videos");
    await more(page, "The playlist").click();
    const menu = page.getByRole("dialog");
    if (typed !== undefined) await menu.getByRole("spinbutton").fill(typed);
    const add =
      typed === undefined ? "Add without starting" : `Add the first ${typed} without starting`;
    await menu.getByRole("button", { name: new RegExp(`^${add}`) }).click();
    await expect(pasteRow(page, "Fixture p002")).toHaveCount(0);
    await expect(
      page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
    ).toContainText(new RegExp(`${videos} videos · Paused`));
    await expect(
      page.locator("[data-sonner-toast]").getByText(`Added ${videos} downloads, paused`),
    ).toBeVisible();
  },
);

test("Pick from the playlist, on a pasted video in a list, opens the list's pane; once it is closed the bar holds the list alone, its Download's ▾ holding How many and Add without starting, and the keys download the list", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(pasteRow(page, "Fixture p002")).toContainText("5 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Pick from the playlist/ })
    .click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  // Picking from the list answered item or list, so the video alone is no longer offered.
  await expect(tile(page, "This video")).toHaveCount(0);
  await more(page, "Download").click();
  await expect(page.getByRole("dialog")).toContainText("How many from this playlist");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: /^Add without starting/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await box.focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByText("5 downloads finished.")).toBeVisible();
});

test("a pasted list whose site says its total says on its card it is looking up the playlist while its later pages are listed, naming that count from its first page on, and its Download doesn't wait for the listing; its line says how many of it the profile takes, and a 300-entry list's that Download keeps its first 100 of 300", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/slow-list");
  // Its first page is in, with its title and its 5; the rest are held.
  const card = pasteRow(page, "Fixture slow playlist");
  await expect(card).toContainText("Looking up the playlist…");
  await expect(card).toContainText("Playlist · 5 videos");
  await expect(tile(page, "Download")).toBeEnabled();
  // The paste's choices reach as many.
  await allChoices(page);
  await expect(
    page.locator("[data-pane]").getByRole("heading", { name: "These 5 downloads" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await scenario.pull("release", "slow-list");
  // Its videos are plain files, none of which the video profile takes.
  await expect(page.getByText("Download: 0 of 5", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await pasteLinks(page, "http://fixture.test/list/big-list");
  await expect(pasteRow(page, "Fixture playlist of 300")).toContainText("300 videos");
  await expect(
    page.getByText("Download: the first 100 of 300 (All 300 in its ▾)", { exact: true }),
  ).toBeVisible();
});

test("a pasted list's Download, pressed before its look-up answers, starts at once and keeps the load limit's first entries, its list saying how many it kept", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  // A load limit under the playlist's 5 videos.
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 3 } }],
        } as never);
      }),
    ),
  );
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await tile(page, "Download").click();
  await expect(page.getByRole("group", { name: /^Start/ })).toHaveCount(0);
  await expect(pasteRow(page, "Fixture playlist")).toHaveCount(0);
  // Its walk keeps the load limit's first 3 and lists no further.
  await expect.poll(() => entries(scenario.data)).toBe(3);
  await expect.poll(() => notices(scenario.data)).toContain("kept_first");
});

test("a pasted list of 300 under How many 10 keeps its Download tile, the line saying it takes the first 10 of 300, its ▾ holding All 300 and the presets under 300", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/big-list");
  await expect(pasteRow(page, "Fixture playlist of 300")).toContainText("300 videos");
  await howMany(page, "10");
  await expect(
    page.getByText("Download: the first 10 of 300 (All 300 in its ▾)", { exact: true }),
  ).toBeVisible();
  await expect(tile(page, "Download")).toBeEnabled();
  await more(page, "Download").click();
  await expect(page.getByRole("dialog").getByRole("button")).toHaveText([
    "All 300",
    "First 50",
    "First 100",
    "First 250",
    "Download",
    /^Add without starting/,
  ]);
});

test("a link pasted twice, the first time with a tracker the core strips, is one row, the other listed under Not added as the same as that row's link, and counts once in Download, which leaves it out once its row is unticked", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await pasteLinks(
    page,
    [
      "http://fixture.test/item/q001?utm_source=share",
      "http://fixture.test/item/video",
      "http://fixture.test/item/q001",
    ].join("\n"),
  );
  const rows = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  // Pasted twice: the same download from the start, one row, with no toast. The core keeps
  // that link without its tracker; its row keeps its place, and the other is not added.
  await expect(rows).toHaveText([/Fixture q001/, /Fixture video/]);
  // The look-up has answered once the box empties, so no toast is still to come.
  await expect(box).toHaveValue("");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: SOON_MS });
  const notAdded = page.getByRole("region", { name: "Not added · 1" });
  await expect(notAdded.getByRole("listitem")).toHaveText([
    /^3http:\/\/fixture\.test\/item\/q001Same as link 1$/,
  ]);
  await a11y("links repeating another in the paste");
  await page.getByRole("button", { name: "Download 2", disabled: false }).waitFor();
  // Unticked, its download leaves Download.
  await rows.first().getByRole("checkbox", { name: "Untick Fixture q001" }).click();
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).waitFor();
});

/** The entries the core made of the paste's list, each a task of its own. */
const entries = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records.filter((t: any) => t.origin.length > 0).length as number;
      }),
    ),
  );
/** The codes of the notices on the paste's list's own task. */
const notices = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records
          .filter((t: any) => t.origin.length === 0)
          .flatMap((t: any) => (t.notices ?? []).map((n: any) => n.code)) as Array<string>;
      }),
    ),
  );

/** Opens the bar's Download's How many and picks All, which asks the yes to a size past what is seen. */
async function all(page: Page) {
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^All( \d|$)/ })
    .click();
}

test("a paste's size question, which How many's All of an uncounted list asks, names the one link it asks about; Back or Escape steps back to the Download tile, focus on it, as does a Start them the core refuses, saying why and keeping the link", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await pasteLinks(page, "http://fixture.test/list/uncounted");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  const download = tile(page, "Download");
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await all(page);
  await expect(unknown.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(unknown).toHaveCount(0);
  await expect(download).toBeFocused();
  await all(page);
  await unknown.getByRole("button", { name: "Back" }).click();
  await expect(unknown).toHaveCount(0);
  await expect(download).toBeFocused();
  await all(page);
  await expect(unknown).toBeVisible();
  // A yes the core refuses starts nothing: the question goes, the toast says why, the
  // link stays pasted, and focus is back on Download.
  core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["batch", 0, "patch", "accept", "sizeOk"],
        code: "invalid",
        message: "Not a value this core accepts",
        expected: [{ code: "true_or_false", message: "?" }],
      },
    ],
  });
  await unknown.getByRole("button", { name: "Start them" }).click();
  await expect(unknown).toHaveCount(0);
  await expect(page.locator("[data-sonner-toast]")).toContainText(
    /^Not saved\s*Not a value this core accepts/,
  );
  await expect(pasteRow(page, "Fixture uncounted playlist")).toBeVisible();
  await expect(download).toBeFocused();
});

test("a paste's size question's Start them starts the one link it asked about and says so, focus back on the link box; an uncounted list's plain Download asks nothing, keeping the load limit", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await pasteLinks(page, "http://fixture.test/list/uncounted");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await all(page);
  await unknown.getByRole("button", { name: "Start them" }).click();
  await expect(page.locator("[data-sonner-toast]")).toContainText("Downloading");
  await expect(
    page.getByRole("grid", { name: "Downloads" }).getByText("Fixture uncounted playlist").first(),
  ).toBeVisible();
  await expect(pasteRow(page, "Fixture uncounted playlist")).toHaveCount(0);
  await expect(box).toBeFocused();

  await pasteLinks(page, "http://fixture.test/list/uncounted-mix");
  await expect(pasteRow(page, "Fixture uncounted mix")).toContainText("ready to download");
  await tile(page, "Download").click();
  await expect(page.getByRole("group", { name: /^Start/ })).toHaveCount(0);
  await expect(pasteRow(page, "Fixture uncounted mix")).toHaveCount(0);
});

/** Pastes the uncounted list with its add held, picks How many's All while it is looked up, and releases the add once `away` has gone elsewhere. */
async function allWhileLookedUp(page: Page, away: (page: Page) => Promise<void>) {
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, "http://fixture.test/list/uncounted");
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await all(page);
  await away(page);
  held.release();
}
const uncountedAsks = (page: Page) =>
  page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
const nothingYet =
  "Nothing started yet: Arroxy asks in Downloads before starting this many downloads.";

test("How many's All, pressed while an uncounted list is looked up, asks its size once the person is on Done by a toast, which goes once Downloads shows the question", async () => {
  const { page } = await journey(browser, "fresh");
  await allWhileLookedUp(page, (p) =>
    p.getByRole("navigation").getByRole("button", { name: /^Done/ }).click(),
  );
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: nothingYet });
  await expect(toast.getByRole("button", { name: "Show" })).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Downloads", exact: true })
    .click();
  await expect(uncountedAsks(page)).toBeVisible();
  await expect(toast).toHaveCount(0, { timeout: SOON_MS });
});

test("How many's All, pressed while an uncounted list is looked up, asks its size once the person is in Explore by a toast over its page whose Show opens Downloads at the question", async () => {
  const { page } = await journey(browser, "fresh", { shell: true });
  await allWhileLookedUp(page, (p) => p.getByRole("button", { name: "Explore" }).first().click());
  const over = await toastOver(page, nothingYet);
  expect(over.buttons.map((b) => b.label)).toEqual(["Show"]);
  await toastDid(page, { _tag: "press", toast: over.id, button: over.buttons[0]!.id });
  await expect(uncountedAsks(page)).toBeVisible();
});

test("How many's All, pressed while an uncounted list is looked up on Downloads, asks its size in the bar, and no toast says it waits there", async () => {
  const { page } = await journey(browser, "fresh");
  await allWhileLookedUp(page, async () => {});
  await uncountedAsks(page).getByRole("button", { name: "Start them" }).click();
  // The toast after the question's: one before it would still show beside it.
  const toasts = page.locator("[data-sonner-toast]");
  await expect(toasts.filter({ hasText: "Downloading" })).toBeVisible();
  await expect(toasts.filter({ hasText: nothingYet })).toHaveCount(0, { timeout: SOON_MS });
});

test("a list pasted while a paste's size question asks replaces that paste, the question closing, and is asked about on its own, named", async () => {
  const { page } = await journey(browser, "fresh");
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await pasteLinks(page, "http://fixture.test/list/uncounted");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  await all(page);
  await expect(unknown).toBeVisible();
  await pasteLinks(page, "http://fixture.test/list/uncounted-mix");
  await expect(pasteRow(page, "Fixture uncounted mix")).toContainText("ready to download");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toHaveCount(0);
  await expect(unknown).toHaveCount(0);
  await all(page);
  await expect(
    page.getByRole("group", {
      name: "Start an unknown number of downloads from Fixture uncounted mix?",
    }),
  ).toBeVisible();
});

test("Start them, said to the size question of the uncounted mix, starts its downloads, focus back on the link box", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await pasteLinks(page, "http://fixture.test/list/uncounted-mix");
  await expect(pasteRow(page, "Fixture uncounted mix")).toContainText("ready to download");
  await all(page);
  const mix = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted mix?",
  });
  await mix.getByRole("button", { name: "Start them" }).click();
  await expect(
    page.getByRole("grid", { name: "Downloads" }).getByText("Fixture uncounted mix").first(),
  ).toBeVisible();
  await expect(pasteRow(page, "Fixture uncounted mix")).toHaveCount(0);
  await expect(box).toBeFocused();
});

// Everything: a video profile turns its file entries away as their probes end, lowering the count.
test("a list counted past a thousand keeps its first 100 on Download, its How many's All 1,100 asks the size in the tiles' place, warning what the count means, Cancel stepping back to Download", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/huge-list");
  await expect(pasteRow(page, "Fixture playlist of 1,100")).toContainText("1,100 videos");
  await expect(
    page.getByText("Download: the first 100 of 1,100 (All 1,100 in its ▾)", { exact: true }),
  ).toBeVisible();
  await all(page);
  await expect(page.getByRole("alert")).toHaveText(
    "That is 1,100 videos: days of downloading and hundreds of gigabytes.",
  );
  await expect(tile(page, "Download")).toHaveCount(0);
  await page.getByRole("button", { name: "Start all 1,100" }).waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(tile(page, "Download")).toBeFocused();
});

test("a pasted list's pane keeps only the list's own, its profile and choices the settings line's: a quality changed there reaches the videos its Download starts, which waits until the window has the list's task as that change left it", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("5 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  await expect(details.getByRole("grid", { name: "Which videos?" })).toBeVisible();
  // One for all is the line's profile: the pane has no profile, quality or folder of its own.
  await expect(details.getByRole("button", { name: "One for all of them" })).toBeVisible();
  await expect(details.getByRole("button", { name: "A different profile for some" })).toBeVisible();
  await expect(details.getByRole("button", { name: /^Profile: / })).toHaveCount(0);
  await expect(details.getByRole("button", { name: "These downloads' choices" })).toHaveCount(0);
  await expect(details.getByRole("combobox", { name: "Highest quality" })).toHaveCount(0);
  // The line stays, and its change reaches every video the pane's Download starts. The change
  // moves the list's task on, and until the window has the task as it left it, the pane's
  // Download waits, even once the line's own write has landed: it would answer the task the
  // core has moved past, and be refused.
  const task = core.holdEvents((frame) => frame.includes('"record":{"_tag":"task"'));
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: /^Highest quality(?!:)/ }).click();
  await picker.getByRole("radio", { name: "720p", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(
    settingsLine(page).getByRole("button", {
      name: "Highest quality: Up to 720p, changed for this download",
    }),
  ).toBeVisible();
  await expect(settingsLine(page)).toHaveAttribute("aria-busy", "false");
  const download = details.getByRole("button", { name: "Download 5 videos" });
  await expect(download).toBeDisabled();
  task.release();
  await download.and(page.getByRole("button", { disabled: false })).click();
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/5 videos · Finished/);
  // Each video it started resolves the line's height.
  const heights = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records
          .filter((t: any) => t.origin.length > 0)
          .map((t: any) => t.resolved["quality.height"]?.value);
      }),
    ),
  );
  expect(heights).toEqual([720, 720, 720, 720, 720]);
});

// Bug: a list added without starting offered, on its row's ⋯, Pause and
// Start now for entries already paused, and no Resume.
test("a list added without starting leads its row's menu with its add's Resume, then Start now, its button being that Resume, which lets them go, and its Pause says it keeps them paused when you resume", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(pasteRow(page, "Fixture p002")).toContainText("5 videos");
  await more(page, "The playlist").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  const row = page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" });
  await expect(row).toContainText(/5 videos · Paused/);
  await row.getByRole("button", { name: "More for this list" }).click();
  await expect(page.getByRole("menuitem").first()).toHaveText("Resume the 5 added together");
  await expect(page.getByRole("menuitem").nth(1)).toHaveText("Start now");
  await expect(
    page.getByRole("menuitem", { name: "Pause: Keeps them paused when you resume" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await row.getByRole("button", { name: "Resume the 5 added together" }).click();
  // Let go, none of them waits in Paused any more.
  await expect(page.getByRole("rowgroup", { name: /^Paused/ })).toHaveCount(0);
});
