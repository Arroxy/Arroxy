// A pasted list's row on a real core and the fixture site: what it says and
// offers before anything is asked, and its stepping aside while its chooser
// is open in the side pane.
// Shows: details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import {
  allChoices,
  journey,
  openDetails,
  openPicker,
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

test("a pasted list the site says is gone shows why on its row, which offers nothing to download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/nope");
  await box.press("Enter");
  const row = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(row).toContainText("Removed at Fixture site");
  await expect(row.getByRole("button", { name: /^Open the/ })).toHaveCount(0);
  await expect(row.getByRole("button", { name: /^Download/ })).toHaveCount(0);
});

// A new install's first paste usually comes before its tools are set up.
test("a pasted link whose look-up waits while its tool is set up says Preparing on its row with the setup's progress, never naming the tool, and so does its download's row once started", async () => {
  const { page, a11y } = await journey(browser, "paste-tool-setup");
  const row = pasteRow(page, "media/clip.mp4");
  await expect(row).toContainText("Preparing");
  await expect(row).not.toContainText("yt-dlp");
  // The scenario stalls the setup's download halfway.
  await expect(row.getByRole("progressbar", { name: "Progress" })).toHaveAttribute(
    "aria-valuenow",
    "50",
  );
  await a11y("a pasted link waiting while its tool is set up");
  // Started, its download's row in the queue says the same.
  await row.getByRole("button", { name: /^Download/ }).click();
  const queued = page.locator("[role=row][data-key]").filter({ hasText: "media/clip.mp4" });
  await expect(queued).toContainText("Preparing");
  await expect(queued).not.toContainText("yt-dlp");
  await expect(queued.getByRole("progressbar", { name: "Progress" })).toHaveAttribute(
    "aria-valuenow",
    "50",
  );
});

test("a pasted link whose look-up waits to set its tool up again says on its row that it tries again, and when", async () => {
  const { page } = await journey(browser, "paste-tool-retry");
  const row = pasteRow(page, "media/clip.mp4");
  await expect(row).toContainText(/Preparing failed; trying again shortly \(tries again in /);
  await expect(row.getByRole("progressbar")).toHaveCount(0);
});

test("a pasted playlist's row names its kind and how many it holds, stays marked with its buttons gone while its chooser is open, the settings line kept, and has them back when it closes", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos");
  await row.getByRole("button", { name: /^Open the playlist/ }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("grid", { name: "Which videos?" })).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(row.getByRole("button", { name: /^Open the/ })).toHaveCount(0);
  // The settings line stays: its profile and changes are the whole list's.
  await expect(settingsLine(page).getByRole("button", { name: /^Profile: / })).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Playlist · 5 videos");
  // Keyboard focus comes back to the button that opened it, which was gone meanwhile.
  await expect(page.getByRole("button", { name: /^Open the playlist/ })).toBeFocused();
});

test("a playlist whose every video you have says so on its row, keeps Open the playlist usable and offers no Download all", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: /^Download all 5\b/ })
    .click();
  // The playlist's own row finishes with its five videos' downloads and counts as none of them.
  await expect(
    page.getByRole("navigation").getByLabel("5 downloads finished since you last looked"),
  ).toBeVisible();
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos, you have all 5");
  await expect(row.getByRole("button", { name: /^Open the playlist/ })).toBeEnabled();
  await expect(row.getByRole("button", { name: /^Download all/ })).toHaveCount(0);
});

test("a video of a playlist whose every video you have says so on its row, keeps Open the playlist usable and Download this video, and offers no Download all", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: /^Download all 5\b/ })
    .click();
  await expect(
    page.getByRole("navigation").getByLabel("5 downloads finished since you last looked"),
  ).toBeVisible();
  await box.fill("http://fixture.test/item/p004?list=playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos, you have all 5");
  await expect(row.getByRole("button", { name: /^Open the playlist/ })).toBeEnabled();
  await expect(row.getByRole("button", { name: "Download this video", exact: true })).toBeEnabled();
  await expect(row.getByRole("button", { name: /^Download all/ })).toHaveCount(0);
});

test("a playlist pasted after one of its videos was downloaded says on its row how many of it you have, and its Download all counts only the other four", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p001");
  await box.press("Enter");
  const video = pasteRow(page, "Fixture p001");
  await expect(video).toContainText("Looked up, ready to download");
  await video.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos, you have 1");
  await expect(row.getByRole("button", { name: /^Download all 4\b/ })).toBeVisible();
});

test("a pasted channel's row names its Videos tab and counts it, though its site counts no tab, and its Download all counts the ones you lack", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p001");
  await box.press("Enter");
  await pasteRow(page, "Fixture p001")
    .getByRole("button", { name: "Download", exact: true, disabled: false })
    .click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await box.fill("http://fixture.test/list/channel");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture channel");
  await expect(row).toContainText(
    "Channel by Fixture Studio, its Videos tab · 3 videos, you have 1",
  );
  await expect(row.getByRole("button", { name: /^Download all 2\b/ })).toBeVisible();
  // Its chooser says the tab and then who made it, as two facts.
  await row.getByRole("button", { name: /^Open the / }).click();
  await expect(
    page.getByRole("complementary", { name: /^Choose from the / }).locator("header p"),
  ).toHaveText("Channel, Videos tab, by Fixture Studio · 3 videos");
});

test("a pasted channel tab's row says what its chooser says, the channel and its tab, and opens with Open the channel", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/channel-videos");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture channel - Videos");
  await expect(row).toContainText("Channel by Fixture channel, its Videos tab");
  await row.getByRole("button", { name: "Open the channel" }).click();
  await expect(
    page.getByRole("complementary", { name: /^Choose from the / }).locator("header p"),
  ).toContainText("Channel, Videos tab, by Fixture channel");
});

test("a video linked with a list its site doesn't serve is a video: Pick formats and files… and Download this video, no Mix and no Download all", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/video?list=RDvideo");
  await box.press("Enter");
  const row = pasteRow(page, "Fixture video");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(row.getByRole("button", { name: "Pick formats and files…" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Download this video", exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: /Mix|playlist|Download all/ })).toHaveCount(0);
});

// Each add's own choices by the link it was given, as the core holds them.
const addChoices = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const got: any = yield* s.call("find", { of: { _tag: "add", where: {} } });
        return Object.fromEntries(
          got.records.map((r: any) => [r.spec.inputs[0].url, r.spec.choices ?? {}]),
        );
      }),
    ),
  );

test("a video-in-a-playlist link pasted while another's playlist was opened from its row isn't given that link's answer: it replaces that paste and waits for its own", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  const first = "http://fixture.test/item/p001?list=playlist";
  const next = "http://fixture.test/item/p002?list=playlist";
  await box.fill(first);
  await box.press("Enter");
  const row = pasteRow(page, "Fixture p001");
  await row.getByRole("button", { name: /^Download all 5\b/ }).waitFor();
  // The playlist, picked on its row: that link's own answer, kept as the chooser closes.  The
  // chooser opens once the core keeps it, held here as on a loaded machine, and Escape closes
  // it only once it shows.
  const kept = core.hold((sent) => sent.includes('"itemOrList":"list"'));
  await row.getByRole("button", { name: /^Open the playlist/ }).click();
  await expect.poll(() => kept.asked).toBe(1);
  const chooser = page.getByRole("grid", { name: "Which videos?" });
  await expect(chooser).toHaveCount(0);
  kept.release();
  await expect(chooser).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chooser).toHaveCount(0);
  // Taken as its playlist, it offers no video alone.
  await expect(row.getByRole("button", { name: "Download this video", exact: true })).toHaveCount(
    0,
  );
  expect((await addChoices(scenario.data))[first]).toMatchObject({ itemOrList: "list" });
  await box.fill(next);
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture p002")).toBeVisible();
  await expect(row).toHaveCount(0);
  const own = await addChoices(scenario.data);
  expect(Object.keys(own)).toEqual([next]);
  expect(own[next]).not.toHaveProperty("itemOrList");
});

test("a pasted channel's Folder in the settings line's picker says it saves where a channel's downloads go, not where a plain download goes", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uploads");
  await box.press("Enter");
  const row = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(row).toContainText("Channel · 150 videos");
  const picker = await openPicker(page);
  await expect(picker.getByRole("button", { name: /^Folder/ })).toContainText(
    "Videos folder / Channels",
  );
});

test("links that save to different folders make the settings line's picker say how many folders", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/uploads\nhttp://fixture.test/item/p001");
  await box.press("Enter");
  await expect(page.getByRole("list", { name: "Pasted links" }).getByRole("listitem")).toHaveCount(
    2,
  );
  const picker = await openPicker(page);
  await expect(picker.getByRole("button", { name: /^Folder/ })).toContainText("Saves to 2 folders");
});

test("the picker's All choices… opens the paste's pane over a download's open details, which close", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: "More ways to download all the videos", disabled: false })
    .click();
  await page.getByRole("menuitem", { name: /^Add all 5 without starting/ }).click();
  const details = await openDetails(page);
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  await allChoices(page);
  await expect(page.getByRole("complementary", { name: "Choices for the paste" })).toBeVisible();
  await expect(details).toHaveCount(0);
});

test("a pasted video's row says who made it with its look-up, a list's what it holds with no status line, and neither names the site", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  await box.press("Enter");
  const video = pasteRow(page, "Fixture q001");
  await expect(video).toContainText("Looked up, ready to download");
  await expect(video).not.toContainText("Fixture site");
  await expect(video.getByRole("button", { name: "Pick formats and files…" })).toBeVisible();
  await box.fill("http://fixture.test/list/playlist");
  await box.press("Enter");
  const list = pasteRow(page, "Fixture playlist");
  await expect(list).toContainText("Playlist · 5 videos");
  await expect(list).not.toContainText("Fixture site");
});

test("a pasted video's Pick formats and files… waits for its look-up, which has nothing to pick before it ends", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/slow");
  await box.press("Enter");
  const row = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(row).toContainText("Looking up the link");
  await expect(row.getByRole("button", { name: "Pick formats and files…" })).toBeDisabled();
  await scenario.pull("release", "slow");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(row.getByRole("button", { name: "Pick formats and files…" })).toBeEnabled();
});

test.each([
  ["mix", "Fixture Mix", "It changes every time you open it · 50 videos this time", "Open the Mix"],
  [
    "mix-long",
    "Fixture long Mix",
    "It changes every time you open it · 150 videos this time",
    "Open the Mix",
  ],
  ["album", "Fixture album", "Album by Fixture Artist · 8 tracks", "Open the album"],
  [
    "dated-list",
    "Fixture dated playlist",
    "Playlist by Fixture Channel · 60 videos",
    "Open the playlist",
  ],
])("a pasted %s names what it is in its row's words", async (id, title, says, open) => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(`http://fixture.test/list/${id}`);
  await box.press("Enter");
  const row = pasteRow(page, title);
  await expect(row).toContainText(says);
  await expect(row.getByRole("button", { name: open })).toBeVisible();
});
