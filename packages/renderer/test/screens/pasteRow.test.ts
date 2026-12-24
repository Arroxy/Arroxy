// A pasted link's card on the add bar on a real core and the fixture site:
// what it says before anything is asked, and the tiles it keeps.
// Shows: details, queue.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser, Page } from "playwright";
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
  pasteLinks,
  linkBox,
} from "./journey.ts";
import { answer } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The add bar's tile of this title, and its ▾. */
const tile = (page: Page, title: string) => page.getByRole("button", { name: title, exact: true });
const more = (page: Page, title: string) =>
  page.getByRole("button", { name: `More ways: ${title}`, exact: true });
const chooseFirst = (page: Page) => page.getByRole("button", { name: "Choose first…" });

// Add without starting on one video read "Adds them paused", and its row
// "Paused with the rest of its add", when there was no rest.
test("Add without starting says it adds one video paused, and several links them; the one video's row reads as any pause, with no others", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const paused = page.getByRole("dialog").getByRole("button", { name: /^Add without starting/ });
  await pasteLinks(page, "http://fixture.test/item/p001");
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await more(page, "Download").click();
  await expect(paused).toContainText("Adds it paused; Resume starts it");
  await paused.click();
  const row = page.locator("[role=row][data-key]", { hasText: "Fixture p001" });
  await expect(row).toContainText("Paused");
  await expect(row).not.toContainText("added with it");
  await pasteLinks(page, "http://fixture.test/item/p002\nhttp://fixture.test/item/p003");
  await page.getByRole("button", { name: "More ways to add", disabled: false }).click();
  await expect(paused).toContainText("Adds them paused; Resume starts them");
});

test("a pasted list the site says is gone shows why on its card, and its Download has nothing to start", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/nope");
  await expect(pasteRow(page, "")).toContainText("Removed at Fixture site");
  await expect(tile(page, "Download")).toBeDisabled();
});

test("Choose first has nothing to ask of a pasted link the site says is gone, before the paste's own watch has answered too", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  // The window reads the link's failure from its watch of every download first.
  const own = core.hold((sent) => sent.includes('"quietLookUp":true') && sent.includes('"add":['));
  await pasteLinks(page, "http://fixture.test/list/nope");
  await expect(pasteRow(page, "")).toContainText("Removed at Fixture site");
  await expect.poll(() => own.asked).toBeGreaterThan(0);
  await expect(chooseFirst(page)).toBeDisabled();
});

// A new install's first paste usually comes before its tools are set up.
test("a pasted link whose look-up waits while its tool is set up says Preparing on its card with the setup's progress, never naming the tool, and so does its download's row once started", async () => {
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
  await tile(page, "Download").click();
  const queued = page.locator("[role=row][data-key]").filter({ hasText: "media/clip.mp4" });
  await expect(queued).toContainText("Preparing");
  await expect(queued).not.toContainText("yt-dlp");
  await expect(queued.getByRole("progressbar", { name: "Progress" })).toHaveAttribute(
    "aria-valuenow",
    "50",
  );
});

test("a pasted link whose look-up waits to set its tool up again says on its card that it tries again, and when", async () => {
  const { page } = await journey(browser, "paste-tool-retry");
  const row = pasteRow(page, "media/clip.mp4");
  await expect(row).toContainText(/Preparing failed; trying again shortly \(tries again in /);
  await expect(row.getByRole("progressbar")).toHaveCount(0);
});

test("a pasted playlist's card names its kind and how many it holds, and Choose first… opens its chooser, the profile card kept and the card in place, focus coming back to Choose first… once it closes", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/playlist");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos");
  await chooseFirst(page).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("grid", { name: "Which videos?" })).toBeVisible();
  // The profile card stays: its profile and changes are the whole list's.
  await expect(settingsLine(page).getByRole("button", { name: /^Profile: / })).toBeVisible();
  await expect(row).toContainText("Playlist · 5 videos");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(chooseFirst(page)).toBeFocused();
});

test("a playlist whose every video you have says so on its card, its Download keeping its place and Choose first… usable", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("5 videos");
  await tile(page, "Download").click();
  // The playlist's own row finishes with its five videos' downloads and counts as none of them.
  await expect(
    page.getByRole("navigation").getByLabel("5 downloads finished since you last looked"),
  ).toBeVisible();
  await pasteLinks(page, "http://fixture.test/list/playlist");
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Playlist · 5 videos, you have all 5");
  await expect(chooseFirst(page)).toBeEnabled();
  await expect(tile(page, "Download")).toBeVisible();
});

test("a video of a playlist whose every video you have says so on its card, its tiles This video again and The playlist kept and This video again usable", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("5 videos");
  await tile(page, "Download").click();
  await expect(
    page.getByRole("navigation").getByLabel("5 downloads finished since you last looked"),
  ).toBeVisible();
  await pasteLinks(page, "http://fixture.test/item/p004?list=playlist");
  const row = pasteRow(page, "Fixture p004");
  await expect(row).toContainText("In the playlist Fixture playlist · 5 videos, you have all 5");
  await expect(tile(page, "This video again")).toBeEnabled();
  await expect(tile(page, "The playlist")).toBeVisible();
});

test("a playlist pasted after one of its videos was downloaded says on its card how many of it you have", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p001");
  const video = pasteRow(page, "Fixture p001");
  await expect(video).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Playlist · 5 videos, you have 1");
});

// How many downloads of `url` the core holds, with or without a list named after it, a
// look-up waiting for its Download and one that ended as a duplicate left out.
const copiesOf = (data: string, url: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records.filter(
          (t: any) =>
            (t.input?.url === url || t.input?.url?.startsWith(`${url}?`)) &&
            t.origin.length === 0 &&
            t.state?.wait?._tag !== "looked_up" &&
            !t.notices.some((n: any) => n.code === "duplicate"),
        ).length as number;
      }),
    ),
  );

test.each([
  { window: "wide", size: {} },
  { window: "phone-width", size: { width: 390, height: 844 } },
])(
  "a paste's Download that the core leaves a link out of for its copy in Downloads says Already in Downloads where no toast covers it, whose Show opens that copy, focus on it, and whose Add it again adds a second, focus back on the link box, in a $window window",
  async ({ size }) => {
    const { page, scenario } = await journey(browser, "fresh", { everything: true, ...size });
    const copies = () => copiesOf(scenario.data, "http://fixture.test/item/p001");
    await pasteLinks(page, "http://fixture.test/item/p001");
    await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
    await more(page, "Download").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Add without starting/ })
      .click();
    await expect.poll(copies).toBe(1);
    // Pasted again beside another link: the paste's Download starts the other one only.
    await pasteLinks(page, "http://fixture.test/item/p001\nhttp://fixture.test/item/p002");
    await page.getByRole("button", { name: /^Download \d/, disabled: false }).click();
    // Started, it may already be done: the fixture's download takes about a second, then
    // leaves Downloads for Done, so its row is no proof either way.
    await expect.poll(() => copiesOf(scenario.data, "http://fixture.test/item/p002")).toBe(1);
    const said = page.getByRole("status").filter({ hasText: "Already in Downloads" });
    await expect(said).toBeVisible();
    expect(await copies()).toBe(1);
    await said.getByRole("button", { name: "Show the copy in Downloads" }).click();
    // Beside, a complementary pane; as a page, a region: both carry this name.
    const details = page.locator('[aria-label^="Download details"]');
    await expect(details).toContainText("Paused");
    await expect
      .poll(() => details.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    await details.getByRole("button", { name: /^(Back to Downloads|Close details)$/ }).click();
    await said.getByRole("button", { name: "Add it again" }).click();
    await expect.poll(copies).toBe(2);
    await expect(said).toHaveCount(0);
    await expect(linkBox(page)).toBeFocused();
  },
);

// quarantine: it finds a second copy of the video before Add it again, about once in 18 runs alone and often under load, on next as on any branch: a likely product race, since the second task the core holds then reads as the playlist's own task, added before the window said Already in Downloads, so This video on a link naming a list may add that task before its duplicate check answers; the flaky-test item for it names this test.
// oxlint-disable-next-line vitest/no-disabled-tests -- quarantined, as the comment above says
test.skip("This video, on a link naming a video already in Downloads and its playlist, says the video is already in Downloads, and Add it again adds a second", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const copies = () => copiesOf(scenario.data, "http://fixture.test/item/p001");
  await pasteLinks(page, "http://fixture.test/item/p001");
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect.poll(copies).toBe(1);
  await pasteLinks(page, "http://fixture.test/item/p001?list=playlist");
  await tile(page, "This video").click();
  const said = page.getByRole("status").filter({ hasText: "Already in Downloads" });
  await expect(said).toBeVisible();
  expect(await copies()).toBe(1);
  await said.getByRole("button", { name: "Add it again" }).click();
  await expect.poll(copies).toBe(2);
  await expect(said).toHaveCount(0);
});

// Bug: Downloads then said Already in Downloads twice, on the card and under the tiles.
test("a Download pressed while its link is looked up, which the core leaves out for its copy in Downloads once the person is on Done, says so in a toast whose Show opens Downloads at Already in Downloads, said once, and its Add it again adds a second", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  const core = await routeCore(page);
  const held = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, link);
  await expect.poll(() => held.asked).toBeGreaterThan(0);
  await expect(tile(page, "Download")).toBeVisible();
  // Its copy joins Downloads, added paused by another client, after the window planned the link,
  // so its tile is still the plain Download.
  const planned = core.hold((sent) => sent.startsWith('{"method":"plan"'));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: link }], want: "paused" } as never);
      }),
    ),
  );
  await expect.poll(copies).toBe(1);
  await tile(page, "Download").click();
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  held.release();
  planned.release();
  const toast = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Not started: the link is already in Downloads." });
  await toast.getByRole("button", { name: "Show" }).click();
  const said = page.getByRole("status").filter({ hasText: "Already in Downloads" });
  await expect(said).toBeVisible();
  await expect(page.getByText("Already in Downloads")).toHaveCount(1);
  await said.getByRole("button", { name: "Add it again" }).click();
  await expect.poll(copies).toBe(2);
});

/** Removes the downloads of `url` in Downloads, as another window would. */
const removeCopies = (data: string, url: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        const batch = got.records
          .filter(
            (t: any) =>
              t.input?.url === url && t.origin.length === 0 && t.state?.wait?._tag !== "looked_up",
          )
          .map((t: any) => ({ ref: t.ref }));
        yield* c.call("remove", { batch } as never);
      }),
    ),
  );

test("Already in Downloads under the add bar goes once another window removes the copy it names", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const copies = () => copiesOf(scenario.data, "http://fixture.test/item/p001");
  await pasteLinks(page, "http://fixture.test/item/p001");
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect.poll(copies).toBe(1);
  await pasteLinks(page, "http://fixture.test/item/p001\nhttp://fixture.test/item/p002");
  await page.getByRole("button", { name: /^Download \d/, disabled: false }).click();
  // The note of the Download, not a row's own verdict: it offers Add it again.
  const said = page
    .getByRole("status")
    .filter({ hasText: "Already in Downloads" })
    .filter({ has: page.getByRole("button", { name: "Add it again" }) });
  await expect(said).toBeVisible();
  await removeCopies(scenario.data, "http://fixture.test/item/p001");
  await expect.poll(copies).toBe(0);
  await expect(said).toHaveCount(0);
});

// Bug: a link naming a video you have and its list read This video, a plain Download, until its
// look-up answered, and pressed then, left the video out as already in Downloads.
test("a link naming a video in Downloads and its list reads This video again, typed before any look-up and once looked up, which switches to the video and adds another copy in one change", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const copies = () => copiesOf(scenario.data, "http://fixture.test/item/p001");
  await pasteLinks(page, "http://fixture.test/item/p001");
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect.poll(copies).toBe(1);
  const core = await routeCore(page);
  const both = "http://fixture.test/item/p001?list=playlist";
  await linkBox(page).fill(both);
  await expect(tile(page, "This video again")).toBeVisible();
  await expect(tile(page, "This video")).toHaveCount(0);
  await pasteLinks(page, both);
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await tile(page, "This video again").click();
  await expect.poll(copies).toBe(2);
  await expect(page.getByRole("button", { name: "Add it again" })).toHaveCount(0);
  const sent = core
    .requests()
    .filter((r) => r.includes('"method":"edit"') && r.includes('"again":true'));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('"itemOrList":"item"');
});

test("a pasted video already in Downloads downloads again from its Download again tile, unasked, and its ▾'s Add again without starting adds another paused", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect.poll(copies).toBe(1);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Already in Downloads");
  await tile(page, "Download again").click();
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect.poll(copies).toBe(2);
  await expect(page.getByRole("button", { name: "Add it again" })).toHaveCount(0);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Already in Downloads");
  await more(page, "Download again").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add again without starting/ })
    .click();
  await expect.poll(copies).toBe(3);
});

test("a pasted video you have already downloaded makes another copy from its Download again tile", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("You have it");
  await expect(
    page.getByText("You have it: Download again makes another copy", { exact: true }),
  ).toBeVisible();
  await tile(page, "Download again").click();
  await expect(page.getByText("2 downloads finished.")).toBeVisible();
  await expect.poll(copies).toBe(2);
});

// Bug: a link that doesn't say whether it is a video or a list kept its plain Download once it was
// found to be a video you have, and that made nothing and said nothing.
test("a link that doesn't say whether it is a video or a list, found to be a video you have, makes another copy from either of its tiles", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://open.test/embed/q001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(tile(page, "One video: it's not a list")).toBeEnabled();
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  for (const [i, name] of ["Download again", "One video: it's not a list"].entries()) {
    await pasteLinks(page, link);
    await expect(tile(page, "Download again")).toBeEnabled();
    await tile(page, name).click();
    await expect(page.getByText(`${i + 2} downloads finished.`)).toBeVisible();
    await expect.poll(copies).toBe(i + 2);
  }
});

// Bug: Choose first on a video you have showed Download, which ended as a duplicate, though the
// add bar said Download again makes another copy.
test("Choose first on a pasted video you have reads Download again in its pane, which makes another copy, and Add again without starting on its arrow", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("You have it");
  await chooseFirst(page).click();
  const pane = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const main = pane.getByRole("button", { name: /^Download/ }).first();
  await expect(main).toBeVisible();
  // The pane, when asked for: `CAPTURES=<folder>`, named by `CAPTURE_AS`.
  const folder = process.env["CAPTURES"];
  if (folder !== undefined) {
    fs.mkdirSync(folder, { recursive: true });
    await page.screenshot({
      path: path.join(folder, `${process.env["CAPTURE_AS"] ?? "after"}-choose-first.png`),
    });
  }
  await expect(main).toHaveAccessibleName(/^Download again/);
  await pane.getByRole("button", { name: "More ways to download" }).click();
  await expect(page.getByRole("menuitem", { name: /^Add again without starting/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await main.click();
  await expect(page.getByText("2 downloads finished.")).toBeVisible();
  await expect.poll(copies).toBe(2);
});

// Bug: a link of a video you have, typed or put in the box by the clipboard watch, offered a
// plain Download before its look-up, which ended as a duplicate.
test("a video you have, typed into the link box or put there by the clipboard watch, shows its title and reads Download again before any look-up, which makes another copy", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true, shell: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  for (const [i, put] of [
    () => linkBox(page).fill(link),
    () => answer(page, { copy: [link] }),
  ].entries()) {
    await put();
    await expect(linkBox(page)).toHaveValue(link);
    await expect(
      page.getByText("You have it: Download again makes another copy", { exact: true }),
    ).toBeVisible();
    await expect(pasteRow(page, "Fixture p001")).toContainText("You have it");
    await tile(page, "Download again").click();
    await expect(page.getByText(`${i + 2} downloads finished.`)).toBeVisible();
    await expect.poll(copies).toBe(i + 2);
  }
});

// A link naming a video you have and its list `list`, typed into the link box: its list tile's Add
// without starting, pressed once the core has listed the list, or, `held`, with the list's listing
// waiting until the press has landed. The list is added without starting, never another copy of
// the video, and the press is never refused.
const listTilePaused = async (list: string, held: boolean) => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const video = "http://fixture.test/item/p001";
  const both = `${video}?list=${list}`;
  // The downloads of `url`: whether each takes the list or the video, and its state, paused by its
  // add where a press added it without starting.
  const taken = (url: string) => () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          return got.records
            .filter((t: any) => t.input?.url === url)
            .map((t: any) => [
              t.choicesReach === "entries" ? "list" : "video",
              t.state.wait?._tag === "paused" && t.state.wait.cause === "want"
                ? "paused by its add"
                : (t.state.wait?._tag ?? t.state._tag),
            ]);
        }),
      ),
    );
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("add", { inputs: [{ _tag: "link", url: video }] } as never);
      }),
    ),
  );
  await expect.poll(taken(video)).toEqual([["video", "done"]]);
  const core = await routeCore(page);
  const pressed = core.hold((sent) => sent.includes('"method":"edit"'));
  await linkBox(page).fill(both);
  await more(page, "The playlist").click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("button", { name: /^Add again without starting/ })).toHaveCount(0);
  await menu.getByRole("button", { name: /^Add without starting/ }).click();
  await expect.poll(() => pressed.asked).toBeGreaterThan(0);
  pressed.release();
  if (held) await scenario.pull("release", list);
  // The states of the downloads the list's task added, each paused by its add where it waits.
  const downloads = () =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const c = yield* connect(scenario.data, "cli");
          const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
          const list = got.records.find((t: any) => t.input?.url === both);
          return got.records
            .filter((t: any) => t.origin?.at(-1)?.task === list?.ref.id)
            .map((t: any) => t.state.wait?.by ?? t.state._tag);
        }),
      ),
    );
  // A copy of the video would wait paused, and a refused press would leave the look-up waiting.
  return { taken: taken(both), downloads };
};

test("a link naming a video you have and its list, typed into the link box, keeps its list tile's Add without starting, which takes the list, never another copy of the video", async () => {
  const { taken } = await listTilePaused("playlist", false);
  // Listed before the press landed, the list has ended, having nothing of its own to fetch, unless
  // the press came first.
  await expect.poll(taken).toEqual([["list", expect.stringMatching(/^(paused by its add|done)$/)]]);
});

test("a link naming a video you have and its list, typed into the link box, whose list tile's Add without starting lands before the list is listed, lists it through that pause, adding its downloads paused, never another copy of the video", async () => {
  const { taken, downloads } = await listTilePaused("slow-list", true);
  await expect.poll(taken).toEqual([["list", "done"]]);
  const paused = await downloads();
  expect(paused.length).toBeGreaterThan(0);
  expect(new Set(paused)).toEqual(new Set(["add"]));
});

test("a pasted video already in Downloads says so on its card, whose Show opens that download, its tile reading Download again, and says you have it once that download finishes", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p001");
  const first = pasteRow(page, "Fixture p001");
  await expect(first).toContainText("Looked up, ready to download");
  await expect(first).not.toContainText("Already in Downloads");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  await expect(page.locator("[role=row][data-key]", { hasText: "Paused" })).toBeVisible();
  await pasteLinks(page, "http://fixture.test/item/p001");
  const again = pasteRow(page, "Fixture p001");
  await expect(again).toContainText("Already in Downloads");
  await expect(tile(page, "Download again")).toBeEnabled();
  await expect(
    page.getByText("Already in Downloads: Download again adds another copy", { exact: true }),
  ).toBeVisible();
  await again.getByRole("button", { name: "Show the copy in Downloads" }).click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await expect(details).toContainText("Paused");
  await details.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(again).toContainText("You have it");
  await expect(again).not.toContainText("Already in Downloads");
});

test("a pasted channel's card names its Videos tab and counts it, though its site counts no tab, with how many you have, and its chooser says the tab and who made it", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/item/p001");
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByText("1 download finished.")).toBeVisible();
  await pasteLinks(page, "http://fixture.test/list/channel");
  const row = pasteRow(page, "Fixture channel");
  await expect(row).toContainText(
    "Channel by Fixture Studio, its Videos tab · 3 videos, you have 1",
  );
  // Its chooser says the tab and then who made it, as two facts.
  await chooseFirst(page).click();
  await expect(
    page.getByRole("complementary", { name: /^Choose from the / }).locator("header p"),
  ).toHaveText("Channel, Videos tab, by Fixture Studio · 3 videos");
});

test("a pasted channel tab's card says what its chooser says, the channel and its tab, and its How many names it a channel", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/channel-videos");
  const row = pasteRow(page, "Fixture channel - Videos");
  await expect(row).toContainText("Channel by Fixture channel, its Videos tab");
  await more(page, "Download").click();
  await expect(page.getByRole("dialog")).toContainText("How many from this channel");
  await page.keyboard.press("Escape");
  await chooseFirst(page).click();
  await expect(
    page.getByRole("complementary", { name: /^Choose from the / }).locator("header p"),
  ).toContainText("Channel, Videos tab, by Fixture channel");
});

test("a video linked with a list its site doesn't serve is a video once looked up: one Download tile, no Mix or playlist tile", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/video?list=RDvideo");
  const row = pasteRow(page, "Fixture video");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(tile(page, "Download")).toBeEnabled();
  await expect(
    page.getByRole("button", { name: /^(The Mix|The playlist|This video)$/ }),
  ).toHaveCount(0);
  await expect(chooseFirst(page)).toBeEnabled();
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

test("a video-in-a-playlist link pasted while another's playlist was picked from with Choose first… isn't given that link's answer: it replaces that paste and waits for its own", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const first = "http://fixture.test/item/p001?list=playlist";
  const next = "http://fixture.test/item/p002?list=playlist";
  await pasteLinks(page, first);
  const row = pasteRow(page, "Fixture p001");
  await expect(row).toContainText("5 videos");
  // The playlist, picked from Choose first…: that link's own answer, kept as the chooser
  // closes.  The chooser opens once the core keeps it, held here as on a loaded machine, and
  // Escape closes it only once it shows.
  const kept = core.hold((sent) => sent.includes('"itemOrList":"list"'));
  await chooseFirst(page).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Pick from the playlist/ })
    .click();
  await expect.poll(() => kept.asked).toBe(1);
  const chooser = page.getByRole("grid", { name: "Which videos?" });
  await expect(chooser).toHaveCount(0);
  kept.release();
  await expect(chooser).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chooser).toHaveCount(0);
  // Taken as its playlist, it offers no video alone.
  await expect(tile(page, "This video")).toHaveCount(0);
  expect((await addChoices(scenario.data))[first]).toMatchObject({ itemOrList: "list" });
  await pasteLinks(page, next);
  await expect(pasteRow(page, "Fixture p002")).toBeVisible();
  await expect(row).toHaveCount(0);
  const own = await addChoices(scenario.data);
  expect(Object.keys(own)).toEqual([next]);
  expect(own[next]).not.toHaveProperty("itemOrList");
});

test("a pasted channel's Folder in the profile card's picker says it saves where a channel's downloads go, not where a plain download goes", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/uploads");
  const row = pasteRow(page, "");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(row).toContainText("Channel · 150 videos");
  const picker = await openPicker(page);
  await expect(picker.getByRole("button", { name: /^Folder/ })).toContainText(
    "Videos folder / Channels",
  );
});

test("links that save to different folders make the profile card's picker say how many folders", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/list/uploads\nhttp://fixture.test/item/p001");
  await expect(page.getByRole("list", { name: "Pasted links" }).getByRole("listitem")).toHaveCount(
    2,
  );
  const picker = await openPicker(page);
  await expect(picker.getByRole("button", { name: /^Folder/ })).toContainText("Saves to 2 folders");
});

test("the picker's All choices… opens the paste's pane over a download's open details, which close", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("5 videos");
  await more(page, "Download").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Add without starting/ })
    .click();
  const details = await openDetails(page);
  await pasteLinks(page, "http://fixture.test/item/q001");
  await allChoices(page);
  await expect(page.getByRole("complementary", { name: "Choices for the paste" })).toBeVisible();
  await expect(details).toHaveCount(0);
});

test("a pasted video's card says who made it with its look-up, a list's what it holds, and neither names the site", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/q001");
  const video = pasteRow(page, "Fixture q001");
  await expect(video).toContainText("Looked up, ready to download");
  await expect(video).not.toContainText("Fixture site");
  await pasteLinks(page, "http://fixture.test/list/playlist");
  const list = pasteRow(page, "Fixture playlist");
  await expect(list).toContainText("Playlist · 5 videos");
  await expect(list).not.toContainText("Fixture site");
});

test("a pasted video's card says it is looking the link up until its look-up ends, its Download and Choose first… working all the while", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/slow");
  const row = pasteRow(page, "");
  await expect(row).toContainText("Looking up the link");
  await expect(tile(page, "Download")).toBeEnabled();
  await expect(chooseFirst(page)).toBeEnabled();
  await scenario.pull("release", "slow");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(chooseFirst(page)).toBeEnabled();
});

test.each([
  ["mix", "Fixture Mix", "It changes every time you open it · 50 videos this time", "Mix"],
  [
    "mix-long",
    "Fixture long Mix",
    "It changes every time you open it · 150 videos this time",
    "Mix",
  ],
  ["album", "Fixture album", "Album by Fixture Artist · 8 tracks", "album"],
  ["dated-list", "Fixture dated playlist", "Playlist by Fixture Channel · 60 videos", "playlist"],
])(
  "a pasted %s names what it is in its card's words and in its How many",
  async (id, title, says, kind) => {
    const { page } = await journey(browser, "fresh");
    await pasteLinks(page, `http://fixture.test/list/${id}`);
    await expect(pasteRow(page, title)).toContainText(says);
    await more(page, "Download").click();
    await expect(page.getByRole("dialog")).toContainText(`How many from this ${kind}`);
  },
);

/**
 * Pastes `link` with its look-up held, then lets it answer: the tiles named
 * `before` while it is held, and `after` once `says` shows on its card, are
 * where they were, and no change in between moved the first.
 */
async function tilesStay(
  page: Page,
  link: string,
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
  says: string,
) {
  const core = await routeCore(page);
  await expect(linkBox(page)).toBeVisible();
  const added = core.hold((sent) => sent.startsWith('{"method":"add"'));
  await pasteLinks(page, link);
  await expect.poll(() => added.asked).toBe(1);
  await expect(pasteRow(page, "")).toBeVisible();
  await expect(tile(page, before[0]!)).toBeEnabled();
  const at = await Promise.all(before.map((title) => tile(page, title).boundingBox()));
  // Every change the page goes through, from here to the card's last word, keeps the first
  // tile where it was.
  await tile(page, before[0]!).evaluate((el) => {
    const tops: Array<number> = [];
    (window as unknown as { tops: Array<number> }).tops = tops;
    new MutationObserver(() => tops.push(Math.round(el.getBoundingClientRect().top))).observe(
      document.body,
      { subtree: true, childList: true, characterData: true, attributes: true },
    );
  });
  added.release();
  await expect(pasteRow(page, "")).toContainText(says);
  await expect(tile(page, after[0]!)).toBeEnabled();
  expect(await Promise.all(after.map((title) => tile(page, title).boundingBox()))).toEqual(at);
  const tops = await page.evaluate(() => (window as unknown as { tops: Array<number> }).tops);
  expect(tops.length).toBeGreaterThan(0);
  expect(new Set(tops)).toEqual(new Set([Math.round(at[0]!.y)]));
}

test("a link that doesn't say whether it is a video or a list gets One video and A playlist, which keep their places and sizes when its look-up answers, only their titles changing, and the line that said so gone once it is one video; at 390 px a song under a video profile keeps its Download in place as its card's note and fix come, with Choose first… and Several links stacked at full height", async () => {
  const { page } = await journey(browser, "fresh", { everything: true });
  const link = "http://open.test/embed/q001";
  // Typed, it is read without asking its site: it doesn't say.
  await linkBox(page).fill(link);
  await expect(tile(page, "One video")).toBeEnabled();
  await expect(tile(page, "A playlist")).toBeEnabled();
  await expect(page.getByText(/^Not known yet if it's a list/)).toBeVisible();
  await tilesStay(
    page,
    link,
    ["One video", "A playlist"],
    ["Download", "One video: it's not a list"],
    "A page · 1 video",
  );
  await expect(page.getByText(/^Not known yet if it's a list/)).toHaveCount(0);

  const narrow = await journey(browser, "fresh", { width: 390, height: 844 });
  await tilesStay(
    narrow.page,
    "http://fixture.test/item/song",
    ["Download"],
    ["Download"],
    "This link has no video",
  );
  await expect(narrow.page.getByRole("button", { name: /^Use / })).toBeVisible();
  // Stacked, the lower row's tiles keep their height.
  for (const name of ["Choose first…", "Several links"])
    expect(
      (await narrow.page.getByRole("button", { name, exact: true }).boundingBox())!.height,
    ).toBe(32);
});

test("a look-up that finds the profile's kind isn't in its link says so on the card, with its fix, before any Download: the line says Download would leave it in Needs you, and the fix switches the profile, starting nothing", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/song");
  const card = pasteRow(page, "Second Wind");
  await expect(card).toContainText("This link has no video");
  await expect(
    page.getByText("Download leaves it in Needs you until you pick what to make of it"),
  ).toBeVisible();
  await card.getByRole("button", { name: "Use Audio only" }).click();
  await expect(card).not.toContainText("This link has no video");
  await expect(page.getByText(/^Download leaves it in Needs you/)).toHaveCount(0);
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
  await expect(tile(page, "Download")).toBeEnabled();
});

// Each record of the look-up of `link` that runs reads as one whose site has stopped answering
// it for 25 s, as a core sends it once its probe goes quiet (contract `Wait`, `quiet`).
const quietly = (link: string) => (frame: string) => {
  if (!frame.includes(link)) return frame;
  const since = new Date(Date.now() - 25_000).toISOString();
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) as any;
    const state = o.state;
    return o.input?.url === link && (state?._tag === "queued" || state?._tag === "active")
      ? {
          ...o,
          state: {
            ...state,
            wait: {
              _tag: "quiet",
              message: "No answer from Fixture site yet",
              movedBy: "arroxy",
              cause: "network",
              step: state.wait?.step ?? "lookup",
              site: "fixture",
              since,
            },
          },
        }
      : o;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

test("at 390 px a look-up whose site has stopped answering says so on its card, on up to two lines in its facts' place, uncut, the card keeping its height", async () => {
  const { page } = await journey(browser, "fresh", { width: 390, height: 844 });
  await routeCore(page, undefined, quietly("http://fixture.test/list/slow-list"));
  await pasteLinks(page, "http://fixture.test/list/slow-list");
  const card = pasteRow(page, "Fixture slow playlist");
  const words = card.getByText("No answer from Fixture site yet", { exact: true });
  await expect(words).toBeVisible();
  // Nothing of it is cut: it fits the line it shows on.
  expect(
    await words.evaluate((el) => {
      const line = el.closest("bdi")!;
      return line.scrollWidth <= line.clientWidth && line.scrollHeight <= line.clientHeight;
    }),
  ).toBe(true);
  expect((await card.boundingBox())?.height).toBe(68);
});
