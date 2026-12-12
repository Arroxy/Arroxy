// Done on a real core: the downloads done with, as its filters, search and
// Clear reach them, what a finished download's ⋯ menu does, and what its
// row says of files no longer there.
// Shows: choices, done.
import * as fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, Option, Stream } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, routeCore } from "./journey.ts";
import { answer, revealed } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const done = async (page: Page) => {
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  return page.getByRole("grid", { name: "Done" });
};
const rows = (page: Page) =>
  page.getByRole("grid", { name: "Done" }).getByRole("row").filter({
    hasText: "Fixture",
  });
const show = (page: Page, name: string) =>
  page.getByRole("group", { name: "Show" }).getByRole("button", { name }).click();

test("Done lists every download that finished or was cancelled, the last to end first under the day it ended, and its filters and search show only what they name; a failed download stays in Downloads", async () => {
  const { page } = await journey(browser, "ended-downloads");
  const grid = await done(page);
  // One day, whichever: the scenario's downloads end moments apart.
  await expect(grid.getByRole("rowgroup")).toHaveCount(1);
  await expect(grid.getByRole("rowgroup").getByRole("row")).toHaveText([
    /^(Today|Yesterday)/,
    /Fixture q003/,
    /Fixture q002/,
    /Fixture q001/,
  ]);

  await expect(page.getByRole("group", { name: "Show" }).getByRole("button")).toHaveText([
    /^All/,
    /^Finished/,
    /^Cancelled/,
  ]);
  const search = page.getByRole("textbox", { name: "Search Done by title or link" });
  // The failed download's link: Done doesn't hold it.
  await search.fill("item/q004");
  await expect(page.getByText("Nothing in Done matches.")).toBeVisible();
  // Done holds downloads, so there is nowhere else to go from here.
  await expect(page.getByRole("button", { name: "Go to Downloads" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show all of Done" }).click();
  await expect(rows(page)).toHaveCount(3);
  await show(page, "Cancelled");
  await expect(rows(page)).toHaveText([/Fixture q003/]);
  await show(page, "Finished");
  await expect(rows(page)).toHaveText([/Fixture q002/, /Fixture q001/]);

  // Only q001's link holds this, not its title.
  await show(page, "Finished");
  await search.fill("item/q001");
  await expect(rows(page)).toHaveText([/Fixture q001/]);

  await page
    .getByRole("navigation")
    .getByRole("button", { name: /^Downloads/ })
    .click();
  await expect(
    page.getByRole("grid", { name: "Downloads" }).getByRole("row").filter({ hasText: "Fixture" }),
  ).toHaveText([/Fixture q004/]);
});

test("each row in Done says the time of day it ended, which its day's heading leaves to it, the site it came from, and what a finished download got", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  const at = String.raw`\d{1,2}:\d{2}(\s?[AP]M)?`;
  // The fixture site's plain files are 256 KiB each; a cancelled download got none.
  await expect(rows(page)).toHaveText([
    new RegExp(`Fixture q003.*Cancelled ${at}\\s*· Fixture site$`),
    new RegExp(`Fixture q002.*Finished ${at}\\s*· Fixture site\\s*· 262 kB$`),
    new RegExp(`Fixture q001.*Finished ${at}\\s*· Fixture site\\s*· 262 kB$`),
  ]);
});

test("a finished post's row in Done says how many images it got before their size", async () => {
  const { page } = await journey(browser, "ended-post");
  await done(page);
  // The fixture site's post: three images of 4 KiB each, 12,288 bytes.
  await expect(
    page.getByRole("grid", { name: "Done" }).getByRole("row").filter({ hasText: "Post post" }),
  ).toHaveText(/Finished .*· Fixture site\s*· 3 images · 12 kB$/);
});

test("each of Done's filters shows how many downloads it would list, under the current search", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  const filter = (name: string) =>
    page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  // Two finished and one cancelled; the failed one isn't Done's.
  await expect(filter("All 3 downloads")).toBeVisible();
  await expect(filter("Finished 2 downloads")).toBeVisible();
  await expect(filter("Cancelled 1 download")).toBeVisible();

  // A picked filter lists its own set, yet every count stays the one that filter would list.
  await show(page, "Finished");
  await expect(rows(page)).toHaveCount(2);
  await expect(filter("Cancelled 1 download")).toBeVisible();
  // Only q001's link holds this: the counts follow the search.
  await page.getByRole("textbox", { name: "Search Done by title or link" }).fill("item/q001");
  await expect(filter("All 1 download")).toBeVisible();
  await expect(filter("Finished 1 download")).toBeVisible();
  await expect(filter("Cancelled 0 downloads")).toBeVisible();
  await expect(rows(page)).toHaveText([/Fixture q001/]);
});

test("a download's details opened in Done stay with Done: Downloads shows none, and back in Done they show again", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  await rows(page).filter({ hasText: "Fixture q002" }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details.getByRole("heading", { name: "Fixture q002" })).toBeVisible();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /^Downloads/ })
    .click();
  await page.getByRole("grid", { name: "Downloads" }).waitFor();
  await expect(details).toHaveCount(0);
  await done(page);
  await expect(details.getByRole("heading", { name: "Fixture q002" })).toBeVisible();
});

test("Clear… in Done, confirmed, removes every download its filter shows and no other", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  await show(page, "Finished");
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Clear…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove 2 downloads from the list?" });
  await dialog.getByRole("button", { name: /Remove/ }).click();
  await expect(page.getByText("Nothing in Done matches.")).toBeVisible();
  // Clear removed the finished ones: the counts follow.
  const counted = (name: string) =>
    page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  await expect(counted("Finished 0 downloads")).toBeVisible();
  await expect(counted("All 1 download")).toBeVisible();

  await show(page, "All");
  await expect(rows(page)).toHaveText([/Fixture q003/]);
});

test("a finished download's ⋯ menu copies its link and opens it at the site", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await done(page);
  const row = rows(page).filter({ hasText: "Fixture q001" });
  await row.getByRole("button", { name: "More for Fixture q001" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Copied the link.")).toBeVisible();
  // The link the scenario added q001 from, at the fixture site.
  const link = "http://fixture.test/item/q001";
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await row.getByRole("button", { name: "More for Fixture q001" }).click();
  await expect(page.getByRole("menuitem", { name: "Open at the site" })).toHaveAttribute(
    "href",
    link,
  );
});

test("a download that finishes leaves Downloads, and Done's sidebar entry counts it, never one cancelled, across a reload, until Done is opened, and the emptied Downloads says where it went and leads there; the next one counts from there", async () => {
  const opened = await journey(browser, "fresh", { everything: true });
  const { page } = opened;
  const links = page.getByRole("textbox", { name: "Links to download" });
  const nav = page.getByRole("navigation");
  const download = async (link: string) => {
    await links.fill(link);
    await links.press("Enter");
    await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  };
  await download("http://fixture.test/item/file");
  // A screen reader hears the count with the entry it belongs to, and no bare number.
  await expect(
    nav.getByRole("button", { name: "Done, 1 download finished since you last looked" }),
  ).toBeVisible();
  expect(await nav.getByRole("listitem").filter({ hasText: "Done" }).ariaSnapshot()).toBe(
    '- listitem:\n  - button "Done, 1 download finished since you last looked": Done',
  );
  await expect(page.getByRole("grid", { name: "Downloads" })).toHaveCount(0);
  await expect(page.getByText("1 download finished. It's in Done.")).toBeVisible();
  const { scenario } = opened;
  // Its file held, so it can be cancelled before it finishes.
  await scenario.pull("stall", "q002");
  await download("http://fixture.test/item/q002");
  // Its menu opens only once it's under Downloading: a row that moves from In line as its
  // download starts is drawn anew, closing a menu opened on it.
  const cancelled = page
    .getByRole("rowgroup", { name: "Downloading" })
    .locator("[role=row][data-key]")
    .filter({ hasText: "Fixture q002" });
  await cancelled.getByRole("button", { name: "More for Fixture q002" }).click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await expect(page.getByRole("grid", { name: "Downloads" })).toHaveCount(0);
  // A reload reads the count afresh, so it shows only once the core's count is settled.
  await page.reload();
  await expect(nav.getByLabel("1 download finished since you last looked")).toBeVisible();

  await page.getByRole("button", { name: "See finished downloads" }).focus();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveText([/Fixture q002.*Cancelled/, /Fixture file/]);
  await expect(nav.getByRole("button", { name: /^Done/ })).toBeFocused();
  await expect(nav.getByLabel(/finished since you last looked/)).toHaveCount(0);
  await nav.getByRole("button", { name: /^Downloads/ }).click();
  await expect(nav.getByLabel(/finished since you last looked/)).toHaveCount(0);
  await expect(page.getByText("Paste a link above to download it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "See finished downloads" })).toHaveCount(0);
  await download("http://fixture.test/item/q001");
  await expect(nav.getByLabel("1 download finished since you last looked")).toBeVisible();
});

// Another client downloads q001, then downloads it again and cancels that
// mid-fetch: the task ends cancelled, its record still naming the first result.
const finishedThenCancelled = (data: string, stall: () => Promise<unknown>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const send = (action: any) => {
          const { _tag, ...payload } = action.call;
          return s.call(_tag, payload);
        };
        const added: any = yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/q001" }],
        });
        const ref = added.tasks[0].ref;
        yield* s.call("wait", { ref });
        yield* Effect.promise(stall);
        const done: any = yield* s.call("get", { ref });
        yield* send(done.actions.find((a: any) => a.code === "download_again"));
        const fetching = yield* s.watch({ of: ref }).pipe(
          Stream.filter(
            (e: any) =>
              e._tag === "record" &&
              e.record.steps.some((x: any) => x.kind === "fetch" && x.state === "running"),
          ),
          Stream.runHead,
        );
        yield* send(
          (Option.getOrThrow(fetching) as any).record.actions.find((a: any) => a.code === "cancel"),
        );
        yield* s.call("wait", { ref });
      }),
    ),
  );

test("a download cancelled after an earlier finish says no size in Done, since this run got nothing", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  await finishedThenCancelled(scenario.data, () => scenario.pull("stall", "q001"));
  await done(page);
  await expect(rows(page)).toHaveText([/Fixture q001.*Cancelled .*Fixture site$/]);
});

test("Done's sidebar entry counts none of the downloads that finished before it was first shown", async () => {
  const { page } = await journey(browser, "ended-downloads", { everything: true });
  const links = page.getByRole("textbox", { name: "Links to download" });
  await links.fill("http://fixture.test/item/file");
  await links.press("Enter");
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expect(
    page.getByRole("navigation").getByLabel("1 download finished since you last looked"),
  ).toBeVisible();
});

test("a finished download leads its row with Show in folder and its details' footer with Open; once its file was deleted outside Arroxy it says its files are missing in Done and in its details' Files, and neither its row, its footer nor its Files offer Show in folder; one whose file is there says nothing of it", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  const row = (name: string) => rows(page).filter({ hasText: name });
  const showIn = { name: "Show in folder", exact: true };
  await expect(row("Fixture q002").getByRole("button", showIn)).toHaveCount(1);
  const details = await openDetails(page, row("Fixture q002"));
  await expect(details.locator("footer").getByRole("button").first()).toHaveAccessibleName("Open");
  await details.getByRole("tab", { name: "Files" }).click();
  const files = details.getByRole("tabpanel", { name: "Files" });
  await expect(files.getByRole("button", { name: "Show in folder" })).not.toHaveCount(0);
  const file = await files.locator("bdi[dir=ltr]").first().textContent();
  fs.rmSync(file!);
  // Done reads its downloads again when shown again.
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /^Downloads/ })
    .click();
  await done(page);
  await expect(rows(page)).toHaveText([
    /Fixture q003.*Cancelled .*Fixture site$/,
    /Fixture q002.*Finished .*Fixture site\s*· 262 kB\s*Files missing$/,
    /Fixture q001.*Finished .*Fixture site\s*· 262 kB$/,
  ]);
  const again = await openDetails(page, row("Fixture q002"));
  await again.getByRole("tab", { name: "Files" }).click();
  const gone = again.getByRole("tabpanel", { name: "Files" });
  await expect(gone).toContainText("Files missing");
  await expect(gone.getByText(file!)).toBeVisible();
  await expect(gone.getByRole("button", { name: "Show in folder" })).toHaveCount(0);
  await expect(again.locator("footer").getByRole("button").first()).toHaveAccessibleName(
    "Download again",
  );
  await expect(row("Fixture q002").getByRole("button", showIn)).toHaveCount(0);
  await expect(row("Fixture q001").getByRole("button", showIn)).toHaveCount(1);
});

// Another client on the core's computer moves every result's files to the
// trash, as the result's own "Move to trash" does.
const trashResults = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const got: any = yield* s.call("find", { of: { _tag: "result", where: {} } });
        for (const r of got.records) {
          const remove = r.actions.find((a: any) => a.code === "remove");
          if (remove === undefined) throw new Error("a result offered no Move to trash");
          const { _tag, ...payload } = remove.call;
          yield* s.call(_tag, payload);
        }
      }),
    ),
  );

test("a finished download whose files were moved to the trash through Arroxy says its files are removed in Done", async () => {
  const { page, scenario } = await journey(browser, "ended-downloads");
  await trashResults(scenario.data);
  await done(page);
  await expect(rows(page)).toHaveText([
    /Fixture q003.*Cancelled .*Fixture site$/,
    /Fixture q002.*Finished .*Fixture site\s*· 262 kB\s*Files removed$/,
    /Fixture q001.*Finished .*Fixture site\s*· 262 kB\s*Files removed$/,
  ]);
});

// The scenario's downloads all ended today, and a scenario writes no row, so the
// oldest finished one is dated 8 days back in the core's database, as it would
// be had it finished then.
const endedLongAgo = (data: string) => {
  const db = new DatabaseSync(path.join(data, "arroxy.db"));
  try {
    db.exec(`UPDATE tasks_tasks SET ended = ended - 8 * 86400 * 1000000
      WHERE id = (SELECT id FROM tasks_tasks WHERE end_state = 'done' ORDER BY ended LIMIT 1)`);
  } finally {
    db.close();
  }
};

test("Done's time span lists the downloads that ended within it, its filter counts follow the span, and Clear… removes only those shown", async () => {
  const { page, scenario } = await journey(browser, "ended-downloads");
  endedLongAgo(scenario.data);
  await done(page);
  const filter = (name: string) =>
    page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  const span = page.getByRole("combobox", { name: "Ended" });
  const pick = async (name: string) => {
    await span.click();
    await page.getByRole("option", { name }).click();
  };
  await expect(rows(page)).toHaveText([/Fixture q003/, /Fixture q002/, /Fixture q001/]);
  await expect(filter("All 3 downloads")).toBeVisible();
  await expect(filter("Finished 2 downloads")).toBeVisible();

  await pick("Past 7 days");
  await expect(rows(page)).toHaveText([/Fixture q003/, /Fixture q002/]);
  await expect(filter("All 2 downloads")).toBeVisible();
  await expect(filter("Finished 1 download")).toBeVisible();
  await expect(filter("Cancelled 1 download")).toBeVisible();

  await pick("Today");
  await expect(rows(page)).toHaveText([/Fixture q003/, /Fixture q002/]);
  await page.getByRole("button", { name: "Clear…" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove 2 downloads from the list?" });
  await dialog.getByRole("button", { name: /Remove/ }).click();
  await expect(page.getByText("Nothing in Done matches.")).toBeVisible();

  await pick("Any time");
  await expect(rows(page)).toHaveText([/Fixture q001/]);
});

test("Clear…'s dialog says what it would remove, everything in Done or only the filter, span and search shown, and Keep them closes it", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  const clear = async () => {
    await page.getByRole("button", { name: "Clear…" }).click();
    return page.getByRole("dialog");
  };
  let dialog = await clear();
  await expect(dialog).toHaveAccessibleDescription(
    /^Everything in Done\.\s*Their files stay where they are\.$/,
  );
  await dialog.getByRole("button", { name: "Keep them" }).click();

  await show(page, "Finished");
  await page.getByRole("combobox", { name: "Ended" }).click();
  await page.getByRole("option", { name: "Today" }).click();
  // Every link holds the second search, so it keeps both finished ones (the
  // core asks before removing more than one); the first shows it applied.
  const search = page.getByRole("textbox", { name: "Search Done by title or link" });
  await search.fill("item/q001");
  await expect(rows(page)).toHaveText([/Fixture q001/]);
  await search.fill("item/q");
  await expect(rows(page)).toHaveText([/Fixture q002/, /Fixture q001/]);
  dialog = await clear();
  await expect(dialog).toHaveAccessibleDescription(
    /^Only those shown: finished, ended today, matching “item\/q”\.\s*Their files stay where they are\.$/,
  );
  await dialog.getByRole("button", { name: "Keep them" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a span picked as Today moves on at this computer's midnight, so the downloads that ended the day before leave it", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await page.clock.install();
  await done(page);
  await page.getByRole("combobox", { name: "Ended" }).click();
  await page.getByRole("option", { name: "Today" }).click();
  await expect(rows(page)).toHaveCount(3);
  const toMidnight = await page.evaluate(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    return midnight.getTime() - Date.now();
  });
  await page.clock.fastForward(toMidnight + 1000);
  await expect(page.getByText("Nothing in Done matches.")).toBeVisible();
});

// The scenarios that open on Done (dev/src/scenarios/endedDownloads.ts), each
// the state its name says, counted as Done's own filters count it.
const counts = (page: Page, all: number, finished: number, cancelled: number) =>
  expect(page.getByRole("group", { name: "Show" }).getByRole("button")).toHaveText([
    new RegExp(`^All\\s*${all}\\b`),
    new RegExp(`^Finished\\s*${finished}\\b`),
    new RegExp(`^Cancelled\\s*${cancelled}\\b`),
  ]);

test("a core with nothing finished shows Done's empty state with its words, three counts of zero and no search to clear", async () => {
  const { page } = await journey(browser, "done-empty");
  await done(page);
  await expect(
    page.getByText("Downloads show here once they finish or you cancel them."),
  ).toBeVisible();
  await counts(page, 0, 0, 0);
  await expect(page.getByRole("button", { name: "Show all of Done" })).toHaveCount(0);
  // It says where to go next, and the button goes there.
  await page.getByRole("button", { name: "Go to Downloads" }).click();
  await expect(
    page.getByRole("navigation").getByRole("button", { name: /^Downloads/ }),
  ).toHaveAttribute("data-active", "");
});

test("a download cancelled mid-fetch is Done's only row, counted under Cancelled and not Finished", async () => {
  const { page } = await journey(browser, "done-cancelled");
  await done(page);
  await expect(rows(page)).toHaveText([/Fixture q001.*Cancelled/]);
  await counts(page, 1, 0, 1);
});

test("downloads that finished on two days are grouped under Today and Yesterday, the newest group first, each with its own downloads", async () => {
  const { page } = await journey(browser, "done-days");
  const grid = await done(page);
  await counts(page, 2, 2, 0);
  await expect(grid.getByRole("row")).toHaveText([
    /^Today/,
    /Fixture q002.*Finished/,
    /^Yesterday/,
    /Fixture q001.*Finished/,
  ]);
});

test("a playlist downloaded whole is one row saying its five videos finished, and Finished and All count five downloads, the list's row being no download of its own", async () => {
  const { page } = await journey(browser, "done-list");
  await done(page);
  await counts(page, 5, 5, 0);
  await expect(page.getByRole("grid", { name: "Done" }).getByRole("row")).toHaveText([
    /^(Today|Yesterday)/,
    /Fixture playlist.*5 videos · Finished/,
  ]);
});

test("more downloads ended than Done reads at a page are all counted, and the rest is read as the end of the list comes into view", async () => {
  const { page } = await journey(browser, "done-many");
  const grid = await done(page);
  await counts(page, 105, 0, 105);
  // Cancelled before they started, a download's row says its link.
  const ended = grid.getByRole("row").filter({ hasText: "fixture.test/item/b" });
  // The first page holds 100; scrolled to the end of what is read, the other five come.
  await expect(ended).toHaveCount(100);
  await grid.evaluate((g) => {
    const scroller = [g, ...g.querySelectorAll("*")].find((e) => e.scrollHeight > e.clientHeight);
    scroller?.scrollTo(0, scroller.scrollHeight);
  });
  await expect(ended).toHaveCount(105);
});

test("a playlist whose third video was cancelled while the other four finished counts four finished and one cancelled, its own row among the downloads it started", async () => {
  const { page } = await journey(browser, "done-list-cancelled");
  await done(page);
  await counts(page, 5, 4, 1);
  await expect(rows(page).filter({ hasText: "Fixture playlist" })).toHaveCount(1);
});

test("Browse by site lists the sites that hold downloads with their counts under the status switch, the search finds one, a site opens its downloads under the path Sites › site, whose parts and ✕ and Escape go back up, and the sites last opened lead the list", async () => {
  const { page } = await journey(browser, "ended-downloads");
  const grid = await done(page);
  const filter = (name: string) =>
    page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true });
  const path = page.getByRole("navigation", { name: "Browsing" });
  const sites = page.getByRole("list", { name: "Sites" });
  const search = (name: string) => page.getByRole("textbox", { name });

  await page.getByRole("button", { name: "Browse by site" }).click();
  await expect(path).toHaveText("Sites");
  await expect(page.getByText("1 site, most downloads first")).toBeVisible();
  await expect(sites.getByRole("listitem")).toHaveText([
    /^Fixture site3 downloads · latest (Today|Yesterday), /,
  ]);
  // The list follows the status switch: two finished, one cancelled.
  await filter("Finished 2 downloads").click();
  await expect(sites.getByRole("listitem")).toHaveText([/^Fixture site2 downloads · /]);
  await filter("Cancelled 1 download").click();
  await expect(sites.getByRole("listitem")).toHaveText([/^Fixture site1 download · /]);
  await filter("All 3 downloads").click();

  // The search finds a site by its name, and says when none matches.
  await search("Search sites by name").fill("zzz");
  await expect(page.getByText("No site matches “zzz”.")).toBeVisible();
  await search("Search sites by name").fill("fixt");
  await expect(page.getByText("1 of 1 site")).toBeVisible();
  await sites.getByRole("button", { name: /^Fixture site/ }).click();

  // Its downloads leave out the site the path names; the search is of its downloads.
  await expect(path).toHaveText("SitesFixture site");
  await expect(rows(page)).toHaveText([
    /^Fixture q003.*Cancelled[^·]*$/,
    /^Fixture q002.*Finished[^·]*· 262 kB$/,
    /^Fixture q001.*Finished[^·]*· 262 kB$/,
  ]);
  await expect(search("Search downloads from Fixture site")).toHaveValue("");
  await filter("Cancelled 1 download").click();
  await expect(rows(page)).toHaveCount(1);
  await filter("All 3 downloads").click();

  // Escape steps up one level at a time; Sites in the path goes up too.
  await page.keyboard.press("Escape");
  await expect(path).toHaveText("Sites");
  await expect(sites).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(path).toHaveCount(0);
  await expect(grid).toBeVisible();
  await expect(rows(page)).toHaveCount(3);

  // Opened again, the site is among the places last opened, which show only without a search.
  await page.getByRole("button", { name: "Browse by site" }).click();
  await expect(page.getByRole("region", { name: "Recent" }).getByRole("button")).toHaveText([
    "Fixture site",
  ]);
  await page.getByRole("region", { name: "Recent" }).getByRole("button").click();
  await expect(path).toHaveText("SitesFixture site");
  await path.getByRole("button", { name: "Sites" }).click();
  await expect(sites).toBeVisible();
  await search("Search sites by name").fill("fixt");
  await expect(page.getByRole("region", { name: "Recent" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to all downloads" }).click();
  await expect(path).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);
});

test("inside a site few downloads on nearly as many days drop their day headings and say their own day and time, while the whole of Done keeps them", async () => {
  const { page } = await journey(browser, "done-days");
  const grid = await done(page);
  await expect(grid.getByText("Yesterday")).toBeVisible();
  await page.getByRole("button", { name: "Browse by site" }).click();
  await page.getByRole("list", { name: "Sites" }).getByRole("button").click();
  await expect(rows(page)).toHaveText([/Fixture q002.*, 20\d\d/, /Fixture q001.*, 20\d\d/]);
  await expect(grid.getByText("Yesterday")).toHaveCount(0);
  await expect(grid.getByText("Today")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to all downloads" }).click();
  await expect(grid.getByText("Yesterday")).toBeVisible();
});

test("each day's heading counts that day's downloads, and Done ends with how many it holds in all, saying older ones load as the list is scrolled until they are all read", async () => {
  const { page } = await journey(browser, "done-days");
  const grid = await done(page);
  await expect(grid.getByRole("row")).toHaveText([
    /^Today1$/,
    /Fixture q002/,
    /^Yesterday1$/,
    /Fixture q001/,
  ]);
  await expect(page.getByText("2 in all", { exact: true })).toBeVisible();

  // A day read in part is counted whole by the core.
  const many = await journey(browser, "done-many");
  const big = await done(many.page);
  await expect(big.getByRole("row").first()).toHaveText(/^(Today|Yesterday)105$/);
  await expect(
    many.page.getByText("Older downloads load as you scroll · 105 in all", { exact: true }),
  ).toBeVisible();
  await big.evaluate((g) => {
    const scroller = [g, ...g.querySelectorAll("*")].find((e) => e.scrollHeight > e.clientHeight);
    scroller?.scrollTo(0, scroller.scrollHeight);
  });
  await expect(many.page.getByText("105 in all", { exact: true })).toBeVisible();
});

test("a side pane opened before Done was shown takes the first Escape, and the next steps up a level of browsing by site", async () => {
  const { page } = await journey(browser, "ended-downloads", { shell: true });
  await answer(page, { menu: "feedback" });
  const pane = page.getByRole("complementary", { name: "Send feedback" });
  await expect(pane).toBeVisible();
  await done(page);
  await page.getByRole("button", { name: "Browse by site" }).click();
  await page.getByRole("list", { name: "Sites" }).getByRole("button").click();
  const path = page.getByRole("navigation", { name: "Browsing" });
  await expect(path).toHaveText("SitesFixture site");
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await expect(path).toHaveText("SitesFixture site");
  await page.keyboard.press("Escape");
  await expect(path).toHaveText("Sites");
});

test("a finished download's ⋯ menu and its details' footer lead with Open, which the core carries out and the window answers without a word, before Show in folder, in the desktop app and in a window with none", async () => {
  const { page } = await journey(browser, "ended-downloads", { shell: true });
  const core = await routeCore(page);
  await done(page);
  const row = rows(page).filter({ hasText: "Fixture q002" });
  await row.getByRole("button", { name: "More for Fixture q002" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Open",
    "Show in folder",
    "Download again",
    "Remove from list",
    "Copy link",
    "Open at the site",
  ]);
  // The window sends the core the open edit: a core that refuses it is heard.
  const refusal = core.refuse((sent) => /"open":true/.test(sent), {
    _tag: "stale",
    message: "Changed since it was read",
    changed: [],
  });
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  await expect(page.getByText("Changed since it was read")).toBeVisible();
  refusal.lift();
  // The core starts nothing in a test core, and the window says nothing of it.
  await row.getByRole("button", { name: "More for Fixture q002" }).click();
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  expect(await revealed(page)).toEqual([]);
  await expect(page.getByText(/isn't there anymore\.$/)).toHaveCount(0);
  await expect(page.getByText("Not opened")).toHaveCount(0);

  await row.click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await expect(
    details.locator("footer").getByRole("button", { name: "Open", exact: true }),
  ).toBeVisible();

  const browserOnly = await journey(browser, "ended-downloads");
  await done(browserOnly.page);
  await rows(browserOnly.page)
    .filter({ hasText: "Fixture q002" })
    .getByRole("button", { name: "More for Fixture q002" })
    .click();
  await browserOnly.page.getByRole("menuitem", { name: "Open", exact: true }).click();
  // Open is the core's, so a window with no desktop app opens a file on the core's computer too.
  await expect(browserOnly.page.getByText(/open from the desktop app/)).toHaveCount(0);
  await expect(browserOnly.page.getByText("Not opened")).toHaveCount(0);
});

test("a button the core refuses as stale says why, though its call has no slot to pick", async () => {
  const { page, scenario } = await journey(browser, "ended-downloads");
  const core = await routeCore(page);
  await done(page);
  const row = rows(page).filter({ hasText: "Fixture q002" });
  await expect(row).toBeVisible();
  // The window keeps the record it read while another client changes it.
  const held = core.holdEvents((frame) => frame.includes('"record":{"_tag":"task"'));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const found = (yield* c.call("find", {
          of: { _tag: "task", where: {} },
        } as never)) as {
          readonly records: ReadonlyArray<{
            readonly ref: unknown;
            readonly revision: string;
            readonly summary?: { readonly title?: string };
          }>;
        };
        const task = found.records.find((r) => r.summary?.title === "Fixture q002")!;
        yield* c.call("edit", {
          batch: [
            {
              ref: task.ref,
              patch: { choices: { "quality.height": 480 } },
              revision: task.revision,
            },
          ],
        } as never);
      }),
    ),
  );
  await row.getByRole("button", { name: "More for Fixture q002" }).click();
  await page.getByRole("menuitem", { name: "Download again", exact: true }).click();
  await expect(page.getByText("Changed since it was read")).toBeVisible();
  held.release();
});

test("selecting several downloads in Done offers Copy links, which puts their links on the clipboard one to a line, and a narrow bar keeps it under More", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await done(page);
  const pick = (name: string) =>
    rows(page)
      .filter({ hasText: name })
      .getByRole("checkbox", { name: `Select ${name}` })
      .click();
  await pick("Fixture q001");
  await pick("Fixture q002");
  const bar = page.getByRole("toolbar");
  await expect(bar.getByText("2 selected")).toBeVisible();
  await bar.getByRole("button", { name: "Copy links" }).click();
  await expect(page.getByText("Copied 2 links.")).toBeVisible();
  // The rows' own order, the last to end first.
  await expect
    .poll(async () =>
      (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"),
    )
    .toBe("http://fixture.test/item/q002\nhttp://fixture.test/item/q001");

  const narrow = await journey(browser, "ended-downloads", { width: 520 });
  await narrow.page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await done(narrow.page);
  for (const name of ["Fixture q001", "Fixture q002"])
    await rows(narrow.page)
      .filter({ hasText: name })
      .getByRole("checkbox", { name: `Select ${name}` })
      .click();
  const little = narrow.page.getByRole("toolbar");
  await expect(little.getByRole("button", { name: "Copy links" })).toHaveCount(0);
  await little.getByRole("button", { name: "More" }).click();
  await narrow.page.getByRole("menuitem", { name: "Copy links" }).click();
  await expect(narrow.page.getByText("Copied 2 links.")).toBeVisible();
});

test("Copy links copies each selected download's link once, those of an opened list's entries too, and those a search hides after they were picked", async () => {
  const { page } = await journey(browser, "done-list");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const grid = await done(page);
  const list = grid.getByRole("row").filter({ hasText: "Fixture playlist" });
  await list.getByRole("button", { name: "Show its downloads" }).click();
  await list.getByRole("checkbox").click();
  await page.getByRole("toolbar").getByRole("button", { name: "Copy links" }).click();
  await expect(page.getByText("Copied 5 links.")).toBeVisible();
  const links = await page.evaluate(() => navigator.clipboard.readText());
  // The clipboard may hold Windows line ends.
  expect(links.split(/\r?\n/)).toHaveLength(5);
  expect(new Set(links.split(/\r?\n/)).size).toBe(5);

  // A search that hides some of the picks leaves them picked, and copied with the rest.
  await page.getByRole("textbox", { name: "Search Done by title or link" }).fill("item/p001");
  await expect(page.getByText(/hidden by the filter/)).toBeVisible();
  await page.getByRole("toolbar").getByRole("button", { name: "Copy links" }).click();
  await expect(page.getByText("Copied 5 links.").last()).toBeVisible();
});

test("browsing Done by site keeps focus in the path as the level changes: on where it says the person is, and on Browse by site once they leave", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  const path = page.getByRole("navigation", { name: "Browsing" });
  await page.getByRole("button", { name: "Browse by site" }).click();
  await expect(path.locator("[aria-current]")).toBeFocused();
  await page.getByRole("list", { name: "Sites" }).getByRole("button").click();
  await expect(path.locator("[aria-current]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(path.locator("[aria-current]")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Browse by site" })).toBeFocused();
});

test("a download that is started again leaves Done's list at once, though Done's own watch has not said it left", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  await done(page);
  const act = (when: "finish" | "again") =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* connect(scenario.data, "cli");
          if (when === "finish") {
            const added: any = yield* s.call("add", {
              inputs: [{ _tag: "link", url: "http://fixture.test/item/q001" }],
            });
            yield* s.call("wait", { ref: added.tasks[0].ref });
            return;
          }
          const found: any = yield* s.call("find", { of: { _tag: "task", where: {} } });
          const ref = found.records.find((t: any) => t.state._tag === "done").ref;
          const task: any = yield* s.call("get", { ref });
          const { _tag, ...payload } = task.actions.find(
            (a: any) => a.code === "download_again",
          ).call;
          yield* s.call(_tag, payload);
        }),
      ),
    );
  // Done has read its first page, empty, so it finishes while Done's own watch is live and sends it.
  await expect(
    page.getByText("Downloads show here once they finish or you cancel them."),
  ).toBeVisible();
  await act("finish");
  await expect(rows(page)).toHaveText([/Fixture q001/]);
  // Its second run is held in its fetch, and Done's watch is held from saying it left.
  await scenario.pull("stall", "q001");
  const left = core.holdWatch((p) => p.includes('"section":["done"]'));
  await act("again");
  await expect.poll(() => left.asked, { message: left.describe() }).toBeGreaterThan(0);
  await expect(rows(page)).toHaveCount(0);
  left.release();
});

test("on a finished download the editor's note says a change to Video codec that converts nothing is fixed as delivered, and no longer that it remakes the file", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  await rows(page).filter({ hasText: "Fixture q002" }).click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await details.getByRole("tab", { name: "Choices" }).click();
  await details.getByRole("button", { name: "Change for this download…" }).click();
  await details.getByRole("button", { name: /^Show all options/ }).click();
  await details.locator("[data-found='Video codec']").getByRole("button", { name: "AV1" }).click();
  await expect(details.locator("footer")).toContainText("1 change");
  await expect(details.locator("footer")).toContainText("Fixed: it's delivered");
  await expect(details.locator("footer")).not.toContainText("Remakes the delivered file");
});

test("in a phone-wide window Done's search is a circle that opens while focused, Escape clearing its text and then closing it with focus kept, Ctrl or Cmd+F opening it again, and closed holding text it shows a dot and is named for its text while the list stays filtered", async () => {
  const { page } = await journey(browser, "ended-downloads");
  await done(page);
  await expect(rows(page)).toHaveCount(3);
  await page.setViewportSize({ width: 360, height: 640 });
  const search = page.getByRole("textbox", { name: "Search Done by title or link" });
  const box = page.locator("[data-slot=find-box]");
  const mark = box.locator("[data-slot=find-mark]");
  await search.focus();
  await expect(box).toHaveAttribute("data-open");
  await search.pressSequentially("q001");
  await expect(rows(page)).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(box).toHaveAttribute("data-open");
  await search.press("Escape");
  await expect(box).not.toHaveAttribute("data-open");
  await expect(search).toBeFocused();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(box).toHaveAttribute("data-open");
  await search.pressSequentially("q002");
  await expect(box).toHaveAttribute("data-open");
  await search.blur();
  await expect(box).not.toHaveAttribute("data-open");
  await expect(mark).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Filtered: “q002”" })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
});

test("a list that kept nothing says why on a line of its own under its state in Done, and its state still reads Finished; narrow, it is cut at the row's edge and whole in its hover", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  // An album of songs under a video profile: every entry is turned away for having no video part.
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const added: any = yield* s.call("add", {
          profile: "builtin.1080p",
          inputs: [{ _tag: "link", url: "http://fixture.test/list/album" }],
        });
        yield* s.call("wait", { ref: added.tasks[0].ref });
      }),
    ),
  );
  await done(page);
  const row = rows(page).filter({ hasText: "Fixture album" });
  await expect(row).toContainText(/Finished/);
  const notice = row.getByText("8 tracks have no video part, so they weren't downloaded");
  await expect(notice).toBeVisible();
  const status = row.getByText(/^Finished/);
  const above = (await status.boundingBox())!;
  const below = (await notice.boundingBox())!;
  expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
  // Narrow, the notice is cut at the row's edge, never dropped or spilled out of it.
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(notice).toBeVisible();
  const edge = (await row.boundingBox())!;
  // Whole under the pointer where it is cut.
  await expect(row.locator("span.truncate[title]")).toHaveAttribute(
    "title",
    "8 tracks have no video part, so they weren't downloaded",
  );
  // The cut box, not its words' own, which run on past it.
  const narrow = (await row
    .locator("span.truncate", { hasText: "8 tracks have no video part" })
    .boundingBox())!;
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(edge.x + edge.width);
});

test("with a pane open beside Done at the default window width, a row shows its uploader and its site whole or not at all, never as a dot and an ellipsis", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const added: any = yield* s.call("add", {
          profile: "builtin.1080p",
          inputs: [{ _tag: "link", url: "http://fixture.test/list/album" }],
        });
        yield* s.call("wait", { ref: added.tasks[0].ref });
      }),
    ),
  );
  const grid = await done(page);
  const row = grid.getByRole("row").filter({ hasText: "Fixture album" });
  // Whether a field is shown whole, dropped (wrapped out of the line it sits in, or not drawn), or cut short.
  const shown = (text: string) =>
    row
      .locator("span", { hasText: new RegExp(`^· ${text}$`) })
      .last()
      .evaluate((el) => {
        const line = el.parentElement!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        if (box.width === 0 || box.top >= line.bottom - 1) return "dropped";
        return box.right <= line.right + 0.5 && el.scrollWidth <= el.clientWidth ? "whole" : "cut";
      });
  // Wide, with nothing beside it, both fields read in full.
  await expect.poll(() => shown("Fixture Artist")).toBe("whole");
  await expect.poll(() => shown("Fixture site")).toBe("whole");
  await openDetails(page, row);
  // Beside the pane the site drops first, and at no width is a field cut.
  await expect.poll(() => shown("Fixture site")).toBe("dropped");
  await expect.poll(() => shown("Fixture Artist")).toBe("whole");
  for (const width of [1000, 980]) {
    await page.setViewportSize({ width, height: 760 });
    for (const field of ["Fixture Artist", "Fixture site"])
      await expect.poll(() => shown(field), { message: `${field} at ${width}` }).not.toBe("cut");
  }
});
