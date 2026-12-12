// A pasted list's row on a real core: the playlist a pasted video names, a
// channel, a list whose count is unknown or past a thousand, and the size
// questions they ask.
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
} from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Sets the paste's How many in every choice of the side pane, which it then closes. */
async function howMany(page: Page, value: string) {
  await allChoices(page);
  const pane = page.locator("[data-pane]");
  const fold = pane.locator("[data-slot=collapsible-trigger]", {
    hasText: /^Playlists and channels/,
  });
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  await pane.getByRole("combobox", { name: "How many" }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
  await page.keyboard.press("Escape");
}

test("a pasted link that names a video and its list shows its list's row, naming the video pasted from it, with Open the playlist, Download this video and Download all with the list's count, each Download's menu holding Add without starting; Download this video, by keys, downloads the video alone, focus going back to the link box, and Download all downloads the list", async () => {
  const { page, a11y } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  const grid = page.getByRole("grid", { name: "Downloads" });
  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  // The fixture's playlist holds 5 videos; the pasted one is its second.
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("You pasted “Fixture p002” from it");
  const buttons = [
    "Remove Fixture playlist",
    "Open the playlist",
    "Download this video",
    "More ways to download this video",
    "Download all 5",
    "More ways to download all the videos",
  ];
  await expect(row.getByRole("button")).toHaveCount(buttons.length);
  for (const [n, name] of buttons.entries())
    await expect(row.getByRole("button").nth(n)).toHaveAccessibleName(name);
  await a11y("a pasted link naming a video and its list");
  for (const [more, items] of [
    ["More ways to download this video", [/^Add without starting/]],
    ["More ways to download all the videos", [/^Add all 5 without starting/]],
  ] as const) {
    await row.getByRole("button", { name: more, disabled: false }).click();
    await expect(page.getByRole("menuitem")).toHaveText(items);
    await page.keyboard.press("Escape");
  }
  await tabTo(
    page,
    row.getByRole("button", { name: "Download this video", exact: true }),
    "Download this video",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(row).toHaveCount(0);
  // The buttons went with the row: focus goes back to the box.
  await expect(box).toBeFocused();
  // The fixture's video is small, so it is done at once: Done holds it alone.
  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.getByRole("grid", { name: "Done" }).getByRole("row").filter({ hasText: "Fixture" }),
  ).toHaveText([/Fixture p002/]);
  await nav.getByRole("button", { name: /^Downloads/ }).click();

  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  // The video just downloaded is had, so Download all makes the other four.
  await row.getByRole("button", { name: "Download all 4", disabled: false }).click();
  await expect(grid.getByText("Fixture playlist").first()).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a pasted channel's row opens it as a channel, not a playlist, and still reads Download all, but Download and its count under How many 10, though that count is all its site says it has", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/channel");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture channel");
  await expect(
    row.getByRole("button", { name: "Open the channel", disabled: false }),
  ).toBeVisible();
  await expect(row.getByRole("button", { name: "Open the playlist" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: /^Download all/ })).toBeVisible();
  await howMany(page, "10");
  await expect(row.getByRole("button", { name: /^Download \d+$/, disabled: false })).toBeVisible();
});

test("Open the playlist, on a pasted video's list row, opens the list's chooser in the side pane with every video ticked, and Download there starts as many as are left ticked", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("You pasted “Fixture p002” from it");
  await row.getByRole("button", { name: "Open the playlist", disabled: false }).click();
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

test("Download all, on a pasted video's list row, downloads every video of the list", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await row.getByRole("button", { name: "Download all 5", disabled: false }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/5 videos · Finished/);
});

test("Add without starting, in Download all's menu on a pasted video's list row, adds every video of the list paused", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await row
    .getByRole("button", { name: "More ways to download all the videos", disabled: false })
    .click();
  await page.getByRole("menuitem", { name: /^Add all 5 without starting/ }).click();
  await expect(row).toHaveCount(0);
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/5 videos · Paused/);
});

test("Open the playlist, on a pasted video's list row, opens the list's pane; once it is closed the row has its buttons back, Download all 5's menu holds Add all 5 without starting, and the keys download the list", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002?list=playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await row.getByRole("button", { name: "Open the playlist", disabled: false }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("heading", { name: "Fixture playlist" })).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  // Opening the list answered item or list, so the video alone is no longer offered.
  await expect(row.getByRole("button")).toHaveText(["", "Open the playlist", "Download all 5", ""]);
  await row.getByRole("button", { name: "More ways to download all" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Add all 5 without starting/]);
  await page.keyboard.press("Escape");
  await box.focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByText("5 downloads finished.")).toBeVisible();
});

test("a pasted list whose site says its total says it is looking up the playlist while its later pages are listed, names that count on Download all and its options from its first page on, and keeps Download all and Open disabled until it is all listed; a 300-entry list names its 300", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/slow-list");
  await box.press("Enter");
  // Its first page is in, with its title and its 5; the rest are held.
  const row = pasteRow(page, "Fixture slow playlist");
  await expect(row).toContainText("Looking up the playlist…");
  await expect(row).toContainText("Playlist · 5 videos");
  const download = row.getByRole("button", { name: /^Download all/ });
  // At most the site's 5 while the rest is listed: the same count as the row's.
  await expect(download).toHaveAccessibleName("Download all 5");
  await expect(download).toBeDisabled();
  await expect(row.getByRole("button", { name: "Open the playlist" })).toBeDisabled();
  // The paste's choices reach as many.
  await allChoices(page);
  await expect(
    page.locator("[data-pane]").getByRole("heading", { name: "These 5 downloads" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await scenario.pull("release", "slow-list");
  await expect(download).toBeEnabled();
  await expect(download).toHaveAccessibleName("Download all 5");

  // 300 at most, from the site's count: named, though not exact.
  await row.getByRole("button", { name: "Remove Fixture slow playlist" }).click();
  await box.fill("http://fixture.test/list/big-list");
  await box.press("Enter");
  await expect(
    pasteRow(page, "Fixture playlist of 300").getByRole("button", { name: /^Download all/ }),
  ).toHaveAccessibleName("Download all 300");
});

test("a pasted list's row under How many 10 of its 300 reads Download 10, its menu More ways to download holding Add without starting, none of them all", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/big-list");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist of 300");
  await expect(
    row.getByRole("button", { name: "Download all 300", disabled: false }),
  ).toBeVisible();
  await howMany(page, "10");
  await expect(row.getByRole("button", { name: "Download 10", disabled: false })).toBeVisible();
  await row.getByRole("button", { name: "More ways to download", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/^Add without starting/]);
});

test("a link pasted twice, the first time with a tracker the core strips, is one row, the other listed under Not added as the same as that row's link, and counts once in Download, which leaves it out once its row is unticked", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(
    [
      "http://fixture.test/item/q001?utm_source=share",
      "http://fixture.test/item/video",
      "http://fixture.test/item/q001",
    ].join("\n"),
  );
  await box.press("Enter");
  const rows = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  // Pasted twice: the same download from the start, one row, with no toast. The core keeps
  // that link without its tracker; its row keeps its place, and the other is not added.
  await expect(rows).toHaveText([/Fixture q001/, /Fixture video/]);
  // The look-up has answered once the box empties, so no toast is still to come.
  await expect(box).toHaveValue("");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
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

test("a paste's size question names the one link it asks about; Back or Escape steps back to Download, focus on it, as does a Start them the core refuses, saying why and keeping the links", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uncounted");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  // One list's row says Download all, uncounted; two lists' bar says Download.
  const download = page.getByRole("button", { name: /^Download( all)?$/, disabled: false });
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await download.click();
  await expect(unknown.getByRole("button", { name: "Back" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(unknown).toHaveCount(0);
  await expect(download).toBeFocused();
  await page.keyboard.press("Enter");
  await unknown.getByRole("button", { name: "Back" }).click();
  await expect(unknown).toHaveCount(0);
  await expect(download).toBeFocused();
  await download.click();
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

test("a paste's size question's Start them starts the one link it asked about and says so, focus back on the link box; two such lists pasted together are asked about as an unknown number of downloads, naming none", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uncounted");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  const download = page.getByRole("button", { name: /^Download( all)?$/, disabled: false });
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await download.click();
  await expect(unknown).toBeVisible();
  await unknown.getByRole("button", { name: "Start them" }).click();
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(
    page.getByRole("grid", { name: "Downloads" }).getByText("Fixture uncounted playlist").first(),
  ).toBeVisible();
  await expect(pasteRow(page, "Fixture uncounted playlist")).toHaveCount(0);
  await expect(box).toBeFocused();

  // Two lists no site counts, asked about together, name none.
  await box.fill("http://fixture.test/list/uncounted\nhttp://fixture.test/list/uncounted-mix");
  await box.press("Enter");
  await download.click();
  await expect(
    page.getByRole("group", { name: "Start an unknown number of downloads?" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(download).toBeFocused();
});

test("Start them, said to a paste's size question, starts the links it asked about and says so", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uncounted");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  // One list's row says Download all, uncounted; two lists' bar says Download.
  const download = page.getByRole("button", { name: /^Download( all)?$/, disabled: false });
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await download.click();
  await expect(unknown).toBeVisible();
  await unknown.getByRole("button", { name: "Start them" }).click();
  // The list it asked about starts, and says so.
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(
    page.getByRole("grid", { name: "Downloads" }).getByText("Fixture uncounted playlist").first(),
  ).toBeVisible();
  await expect(pasteRow(page, "Fixture uncounted playlist")).toHaveCount(0);
});

test("a list pasted while a paste's size question asks replaces that paste, the question closing, and is asked about on its own, named", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const download = page.getByRole("button", { name: /^Download( all)?$/, disabled: false });
  const unknown = page.getByRole("group", {
    name: "Start an unknown number of downloads from Fixture uncounted playlist?",
  });
  await box.fill("http://fixture.test/list/uncounted");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toContainText("ready to download");
  await download.click();
  await expect(unknown).toBeVisible();
  await box.fill("http://fixture.test/list/uncounted-mix");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted mix")).toContainText("ready to download");
  await expect(pasteRow(page, "Fixture uncounted playlist")).toHaveCount(0);
  await expect(unknown).toHaveCount(0);
  await download.click();
  await expect(
    page.getByRole("group", {
      name: "Start an unknown number of downloads from Fixture uncounted mix?",
    }),
  ).toBeVisible();
});

test("Start them, said to the size question of the uncounted mix, starts its downloads, focus back on the link box", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uncounted-mix");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture uncounted mix")).toContainText("ready to download");
  await page.getByRole("button", { name: /^Download( all)?$/, disabled: false }).click();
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

test("a list counted past a thousand asks its size on its row, whose Download all ends in … and whose warning says what the count means, and in its chooser, whose Download ends in … and asks Start all or Cancel", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/huge-list");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist of 1,100");
  const all = row.getByRole("button", { name: "Download all 1,100…", exact: true });
  await all.click();
  await expect(row.getByRole("alert")).toHaveText(
    "That is 1,100 videos: days of downloading and hundreds of gigabytes.",
  );
  await expect(row.getByRole("button", { name: "Download all 1,100…" })).toHaveCount(0);
  await expect(
    row.getByRole("button", { name: "More ways to download all the videos" }),
  ).toHaveCount(0);
  await row.getByRole("button", { name: "Start all 1,100" }).waitFor();
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(all).toBeFocused();
  await row.getByRole("button", { name: /^Open the playlist/ }).click();
  const pane = page.locator("[data-pane]");
  await pane.getByRole("button", { name: "Download 1,100 videos…", exact: true }).click();
  await expect(
    pane.getByText("1,100 videos is days of downloading. Start all of them?"),
  ).toBeVisible();
  await expect(pane.getByRole("button", { name: "Start all 1,100" })).toBeVisible();
  await pane.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    pane.getByRole("button", { name: "Download 1,100 videos…", exact: true }),
  ).toBeVisible();
});

test("a pasted list's pane keeps only the list's own, its profile and choices the settings line's: a quality changed there reaches the videos its Download starts, which waits until the window has the list's task as that change left it", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await row.getByRole("button", { name: "Open the playlist", disabled: false }).click();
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
