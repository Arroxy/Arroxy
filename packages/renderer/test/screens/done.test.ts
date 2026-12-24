// Done on a real core: the downloads done with, as its filters, search and
// Clear reach them, and opening a finished one.
// Shows: details, done.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore } from "./journey.ts";
import { revealed } from "./shell.ts";
import { doubleClickAt, expect, launch, middleOf } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// A scenario's downloads end moments apart, today by the core's clock. A
// run that starts at midnight can see them end either side of it, so Done
// would show them under two days, a list's entries under both: such
// moments are moved back to just before that midnight, all on one day.
// Scenarios whose downloads end days apart are left as they are.
const journeyOnOneDay = async (b: Browser, name: string, o?: Parameters<typeof journey>[2]) => {
  const j = await journey(b, name, o);
  const db = new DatabaseSync(path.join(j.scenario.data, "arroxy.db"));
  try {
    const { lo, hi } = db
      .prepare("SELECT min(ended) AS lo, max(ended) AS hi FROM tasks_tasks WHERE ended IS NOT NULL")
      .get() as { lo: number | null; hi: number | null };
    if (lo !== null && hi !== null && hi - lo < 60_000_000) {
      const midnight = new Date(hi / 1000);
      midnight.setHours(0, 0, 0, 0);
      const by = hi - midnight.getTime() * 1000 + 1_000_000;
      if (lo / 1000 < midnight.getTime())
        db.exec(`UPDATE tasks_tasks SET ended = ended - ${by} WHERE ended IS NOT NULL`);
    }
  } finally {
    db.close();
  }
  return j;
};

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
  const { page } = await journeyOnOneDay(browser, "ended-downloads");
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

test("Clear… in Done, confirmed, removes every download its filter shows and no other, and Delete the row a right click picked and no other", async () => {
  const { page } = await journeyOnOneDay(browser, "ended-downloads");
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

  // Every one it shows, those on pages not read yet too.
  const many = await journeyOnOneDay(browser, "done-many");
  const big = await done(many.page);
  const read = big.getByRole("row").filter({ hasText: "fixture.test/item/b" });
  await expect(read).toHaveCount(100);

  // A right click lets go of the row ticked before it.
  const keyOf = async (n: number) => `[data-key="${await read.nth(n).getAttribute("data-key")}"]`;
  const [ticked, picked] = [big.locator(await keyOf(0)), big.locator(await keyOf(1))];
  await ticked.getByRole("checkbox").click();
  await picked.click({ button: "right" });
  await expect(many.page.getByRole("menu")).toBeVisible();
  await many.page.keyboard.press("Escape");
  await expect(many.page.getByRole("menu")).toHaveCount(0);
  await many.page.keyboard.press(process.platform === "darwin" ? "Backspace" : "Delete");
  const one = many.page.getByRole("dialog", { name: "Remove 1 download from the list?" });
  await expect(one.getByRole("button", { name: /^Remove/ })).toBeFocused();
  await many.page.keyboard.press("Enter");
  await expect(picked).toHaveCount(0);
  await expect(ticked).toBeVisible();

  await many.page.getByRole("button", { name: "Clear…" }).click();
  await many.page
    .getByRole("dialog", { name: "Remove 104 downloads from the list?" })
    .getByRole("button", { name: /Remove/ })
    .click();
  await expect(many.page.getByText("Finished and cancelled downloads show here.")).toBeVisible();
  await counts(many.page, 0, 0, 0);
});

test("a finished download opens on a double-click and shows in its folder on Cmd/Ctrl+double-click, its row or its details' file row, and from the keys on the focused row, which its ⋯ menu names, whose Open opens it too; the clicks before pick nothing more and leave the details shown", async () => {
  const { page } = await journeyOnOneDay(browser, "ended-downloads", { shell: true });
  const core = await routeCore(page);
  await done(page);
  const row = (name: string) => rows(page).filter({ hasText: name });
  const id = async (name: string) => (await row(name).getAttribute("data-key"))!;
  // The core opens a file by the task's open edit, which a test core carries
  // out silently: refused, it is seen to have been sent for that download.
  const opened = async (name: string, act: () => Promise<void>) => {
    const task = await id(name);
    const r = core.refuse((sent) => /"open":true/.test(sent) && sent.includes(task), {
      _tag: "stale",
      message: "Changed since you last saw it; look again",
      changed: [],
    });
    await act();
    await r.refused;
    r.lift();
  };
  const picked = page.getByRole("grid", { name: "Done" }).getByRole("row", { selected: true });
  const details = page.getByRole("complementary", { name: /^Download details/ });

  // The first click shows its details, as a click does, and the second picks it again.
  await opened("Fixture q002", async () =>
    doubleClickAt(page, await middleOf(row("Fixture q002")), () => expect(details).toBeVisible()),
  );
  await expect(picked).toHaveText([/Fixture q002/]);
  await expect(details).toContainText("Fixture q002");
  await details.getByRole("tab", { name: "Files" }).click();
  const files = details.getByRole("tabpanel", { name: "Files" });
  const file = (await files.locator("bdi[dir=ltr]").first().textContent())!;
  await opened("Fixture q002", () => files.getByText(file).dblclick());
  await files.getByText(file).dblclick({ modifiers: ["ControlOrMeta"] });
  await expect.poll(() => revealed(page)).toEqual([file]);

  // Another row's: its two Cmd/Ctrl-clicks add it and take it back.
  await page.keyboard.down("ControlOrMeta");
  await doubleClickAt(page, await middleOf(row("Fixture q001")), () =>
    expect(picked).toHaveCount(2),
  );
  await page.keyboard.up("ControlOrMeta");
  await expect.poll(() => revealed(page)).toHaveLength(2);
  const other = (await revealed(page))[1]!;
  expect(other).not.toBe(file);
  await expect(picked).toHaveText([/Fixture q002/]);
  await expect(details).toContainText("Fixture q002");
  await expect(page.getByRole("group", { name: "Show" })).toBeVisible();

  // The keys act on the row focus is on, whatever is picked.
  await row("Fixture q001").focus();
  await opened("Fixture q001", () => page.keyboard.press("ControlOrMeta+O"));
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => revealed(page)).toEqual([file, other, other]);
  await expect(picked).toHaveText([/Fixture q002/]);
  const mac = process.platform === "darwin";
  await row("Fixture q001").getByRole("button", { name: "More for Fixture q001" }).click();
  const open = page.getByRole("menuitem", { name: "Open", exact: true });
  const show = page.getByRole("menuitem", { name: "Show in folder", exact: true });
  await expect(open).toContainText(mac ? "⌘O" : "Ctrl+O");
  await expect(open).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+O" : "Control+O");
  await expect(show).toContainText(mac ? "⌘↵" : "Ctrl+↵");
  await expect(show).toHaveAttribute("aria-keyshortcuts", mac ? "Meta+Enter" : "Control+Enter");
  await page.keyboard.press("Escape");
  await opened("Fixture q001", async () => {
    await row("Fixture q001").getByRole("button", { name: "More for Fixture q001" }).click();
    await open.click();
  });

  // A double-click on the row's own button is that button's two clicks, and a
  // double-tap on a touch screen, as on a phone, shows nothing: the keys'
  // Show in folder after them is the only one more.
  const before = await revealed(page);
  await row("Fixture q001")
    .getByRole("button", { name: "Show in folder", exact: true })
    .dblclick({ modifiers: ["ControlOrMeta"] });
  await row("Fixture q001").dispatchEvent("pointerdown", { pointerType: "touch" });
  await row("Fixture q001").dispatchEvent("pointerup", { pointerType: "touch" });
  await row("Fixture q001").dispatchEvent("dblclick", { ctrlKey: true, metaKey: true });
  await row("Fixture q001").focus();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => revealed(page)).toEqual([...before, other, other, other]);
});

/** Checks how many downloads each of Done's filters says it holds. */
const counts = (page: Page, all: number, finished: number, cancelled: number) =>
  expect(page.getByRole("group", { name: "Show" }).getByRole("button")).toHaveText([
    new RegExp(`^All\\s*${all}\\b`),
    new RegExp(`^Finished\\s*${finished}\\b`),
    new RegExp(`^Cancelled\\s*${cancelled}\\b`),
  ]);
