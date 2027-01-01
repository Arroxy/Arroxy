// The finished part of Downloads on a real core: the downloads that finished
// or were cancelled, by day, as the chips, Find and Clear reach them, and
// opening a finished one.
// Shows: details, queue.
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
// run that starts at midnight can see them end either side of it, so Downloads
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

/**
 * Closes the window's toasts once the last one, which has `text`, shows: with a long path in
 * one they reach over the list's last rows and take the clicks there until they go.
 */
const closeToasts = async (page: Page, text: string) => {
  const toasts = page.locator("[data-sonner-toast]");
  await expect(toasts.filter({ hasText: text }).first()).toBeVisible();
  await toasts
    .getByRole("button", { name: "Dismiss", includeHidden: true })
    .evaluateAll((all) => all.forEach((b) => (b as HTMLElement).click()));
  await expect(toasts).toHaveCount(0);
};

/** Downloads' list, where the app opens. */
const listOf = (page: Page) => page.getByRole("grid", { name: "Downloads" });
/** The rows of the finished part, by day: none of what is still to come or needs the person. */
const rows = (page: Page) =>
  listOf(page)
    .getByRole("rowgroup", { name: /^(?!Needs you|Downloading|In line|Paused)/ })
    .getByRole("row")
    .filter({ hasText: "Fixture" });
const chip = (page: Page, name: string | RegExp) =>
  page
    .getByRole("group", { name: "Show", exact: true })
    .getByRole("button", { name, ...(typeof name === "string" ? { exact: true } : {}) });
const show = (page: Page, name: string) => chip(page, new RegExp(`^${name}`)).click();
const findBox = (page: Page) => page.getByRole("textbox", { name: "Find a download" });
/** Every chip's count, in the order they stand. */
const counts = (
  page: Page,
  of: { all: number; needsYou?: number; finished: number; cancelled: number },
) =>
  expect(page.getByRole("group", { name: "Show", exact: true }).getByRole("button")).toHaveText([
    new RegExp(`^All\\s*${of.all}\\b`),
    new RegExp(`^Needs you\\s*${of.needsYou ?? 0}\\b`),
    /^In progress\s*0\b/,
    new RegExp(`^Finished\\s*${of.finished}\\b`),
    new RegExp(`^Cancelled\\s*${of.cancelled}\\b`),
  ]);
/** Clear finished…, which asks first. */
const clearFinished = async (page: Page) => {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Clear finished…" }).click();
  return page.getByRole("dialog");
};

test("Downloads shows what needs the person first, then every download that finished or was cancelled, the last to end first under the day it ended; its chips and Find show only what they name", async () => {
  const { page } = await journeyOnOneDay(browser, "ended-downloads");
  // One day, whichever: the scenario's downloads end moments apart.
  await expect(listOf(page).getByRole("row")).toHaveText([
    /^Needs you/,
    /Fixture q004/,
    /^(Today|Yesterday)/,
    /Fixture q003/,
    /Fixture q002/,
    /Fixture q001/,
  ]);
  const every = listOf(page).getByRole("row").filter({ hasText: "Fixture" });
  await show(page, "Cancelled");
  await expect(every).toHaveText([/Fixture q003/]);
  await show(page, "Finished");
  await expect(every).toHaveText([/Fixture q002/, /Fixture q001/]);
  await show(page, "Needs you");
  await expect(every).toHaveText([/Fixture q004/]);
  await show(page, "All");
  // Only q001's link holds this, not its title.
  await findBox(page).fill("item/q001");
  await expect(every).toHaveText([/Fixture q001/]);
  await findBox(page).fill("item/q004");
  await expect(every).toHaveText([/Fixture q004/]);
  await findBox(page).fill("item/nothing-like-it");
  await expect(page.getByText("No download matches.")).toBeVisible();
});

/**
 * Moves q002's file to the trash, which its drive doesn't have, and presses Delete for good twice:
 * as that question comes, as a double click's second would, which answers nothing, then once it
 * has been there to read, which does.
 */
const trashWhereNone = async (page: Page) => {
  await page.clock.install();
  const core = await routeCore(page);
  // No test computer's trash refuses a file, so the core's report is written here, as it says a
  // drive without a trash (front.ts, a result's removal).
  const none = { count: 0, of: { _tag: "task", where: { ids: [] } } };
  const file = "/drive/Fixture q002.mp4";
  const sent: Array<{ readonly ref: object; readonly forGood?: ReadonlyArray<string> }> = [];
  core.answer(
    (payload) => payload.includes(`"method":"remove"`) && payload.includes(`"_tag":"result"`),
    (payload) => {
      const { batch, dryRun = false } = JSON.parse(payload).payload;
      const [{ ref, ...more }] = batch;
      // The question asks first what would go for good, which moves nothing.
      if (!dryRun) sent.push({ ref, ...more });
      const report = { ref, changed: [], notices: [], reach: { tasks: none, adds: none } };
      const params = { path: file, why: "no_trash" };
      const skip = { code: "goes_for_good", message: file, params, count: 1, of: ref };
      const call = { _tag: "remove", batch: [{ ref, forGood: [file] }] };
      const yes = { code: "delete_for_good", message: "Delete for good", call };
      return {
        dryRun,
        notices: [],
        results: more.forGood
          ? [{ ...report, outcome: "removed", skipped: [] }]
          : [{ ...report, outcome: "refused", skipped: [skip], actions: [yes] }],
      };
    },
  );
  await rows(page).filter({ hasText: "Fixture q002" }).click({ button: "right" });
  const trash = page.getByRole("menuitem", { name: "Move to trash" });
  await expect(trash).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
  await trash.click();
  // One download's files ask first too: until its yes, nothing is moved.
  const first = page.getByRole("dialog", { name: "Move this download's files to the trash?" });
  await expect(first).toBeVisible();
  expect(sent).toHaveLength(0);
  await first.getByRole("button", { name: "Move to trash" }).click();
  const question = page.getByRole("dialog", { name: "Delete this file for good?" });
  const yes = question.getByRole("button", { name: "Delete for good" });
  await expect(question).toContainText(file);
  await yes.click({ force: true });
  await expect(yes).toBeDisabled();
  expect(sent).toHaveLength(1);
  // Once it has been there to read, a press is meant for it.
  await page.clock.resume();
  await yes.click();
  await expect(question).toHaveCount(0);
  expect(sent.map((r) => r.forGood)).toEqual([undefined, [file]]);
};

test("Clear finished…, confirmed, removes every download the finished part shows, on pages not read yet too, and no other: a failed one stays; Delete removes the row a right click picked and no other; and a file no trash takes goes for good only by a press on a question there to read, never by a double click's second", async () => {
  const { page } = await journeyOnOneDay(browser, "ended-downloads");
  await trashWhereNone(page);
  await show(page, "Finished");
  await expect(rows(page)).toHaveCount(2);
  let dialog = await clearFinished(page);
  await expect(dialog).toHaveAccessibleName("Remove 2 downloads from the list?");
  await dialog.getByRole("button", { name: /^Remove/ }).click();
  await expect(page.getByText("No downloads here.")).toBeVisible();
  // The counts follow.
  await counts(page, { all: 2, needsYou: 1, finished: 0, cancelled: 1 });
  await show(page, "All");
  await expect(rows(page)).toHaveText([/Fixture q003/]);
  await expect(listOf(page).getByRole("row").filter({ hasText: "Fixture q004" })).toHaveCount(1);

  const many = await journeyOnOneDay(browser, "done-many");
  const read = listOf(many.page).getByRole("row").filter({ hasText: "fixture.test/item/b" });
  await expect(read.first()).toBeVisible();

  // A right click lets go of the row ticked before it.
  const keyOf = async (n: number) => `[data-key="${await read.nth(n).getAttribute("data-key")}"]`;
  const [ticked, picked] = [
    listOf(many.page).locator(await keyOf(0)),
    listOf(many.page).locator(await keyOf(1)),
  ];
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

  dialog = await clearFinished(many.page);
  await expect(dialog).toHaveAccessibleName("Remove 104 downloads from the list?");
  await dialog.getByRole("button", { name: /^Remove/ }).click();
  await expect(many.page.getByText("Paste a link above to download it.")).toBeVisible();
  await counts(many.page, { all: 0, finished: 0, cancelled: 0 });
});

test("a finished download opens on a double-click and shows in its folder on Cmd/Ctrl+double-click, its row or its details' file row, and from the keys on the focused row, which its ⋯ menu names, whose Open opens it too; the clicks before pick nothing more and leave the details shown", async () => {
  const { page } = await journeyOnOneDay(browser, "ended-downloads", { shell: true });
  const core = await routeCore(page);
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
  const picked = listOf(page).getByRole("row", { selected: true });
  const details = page.getByRole("complementary", { name: /^Download details/ });

  // The first click shows its details, as a click does, and the second picks it again.
  await opened("Fixture q002", async () =>
    doubleClickAt(page, await middleOf(row("Fixture q002")), () => expect(details).toBeVisible()),
  );
  await expect(picked).toHaveText([/Fixture q002/]);
  await expect(details).toContainText("Fixture q002");
  await details.getByRole("tab", { name: "Files" }).click();
  const files = details.getByRole("tabpanel", { name: "Files" });
  // The details show it under the home folder as `~/…`; the file manager gets it whole.
  const shown = (await files.locator("bdi[dir=ltr]").first().textContent())!;
  await opened("Fixture q002", () => files.getByText(shown).dblclick());
  await files.getByText(shown).dblclick({ modifiers: ["ControlOrMeta"] });
  await expect.poll(() => revealed(page)).toHaveLength(1);
  const file = (await revealed(page))[0]!;
  expect(path.isAbsolute(file) && file.endsWith(shown.replace(/^~/, ""))).toBe(true);
  await closeToasts(page, "isn't there anymore");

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
  await expect(page.getByRole("group", { name: "Show", exact: true })).toBeVisible();

  // The keys act on the row focus is on, whatever is picked.
  await row("Fixture q001").focus();
  await opened("Fixture q001", () => page.keyboard.press("ControlOrMeta+O"));
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(() => revealed(page)).toEqual([file, other, other]);
  await closeToasts(page, "isn't there anymore");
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
