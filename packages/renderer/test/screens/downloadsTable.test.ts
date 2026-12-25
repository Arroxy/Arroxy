// Downloads as a table on a real core: what its headings do, and that the
// list keeps its place while a pane beside it turns the table into cards.
// And, in both forms, that rows moving under a resting pointer take no press.
// Shows: details, queue.
import type { Browser, Locator, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { withCore } from "./atScale.ts";
import { journey, routeCore } from "./journey.ts";
import { doubleClickAt, expect, launch, middleOf } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const grid = (page: Page) => page.getByRole("grid", { name: "Downloads" });
const heads = (page: Page) => grid(page).getByRole("columnheader");
const head = (page: Page, name: string) => heads(page).filter({ hasText: name });
const asTable = async (page: Page) => {
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(heads(page).first()).toBeVisible();
};
const details = (page: Page) => page.getByRole("complementary", { name: /^Download details/ });

test("in the table a heading sorts and turns the order around, focus staying on it, and its edge dragged makes the column as wide as it was drawn, a restart later too; a double-click on a row opens its file though its details turn the table into cards, and a row opened far down stays in view with focus as the pane comes and goes", async () => {
  const { page } = await journey(browser, "ended-downloads", { shell: true });
  const core = await routeCore(page);
  await asTable(page);
  const rows = grid(page)
    .getByRole("row")
    .filter({ hasText: /Fixture q00[123]/ });
  const name = head(page, "Name").getByRole("button");
  await name.focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveText([/q001/, /q002/, /q003/]);
  await expect(name).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveText([/q003/, /q002/, /q001/]);
  await expect(head(page, "Name")).toHaveAttribute("aria-sort", "descending");

  // By its start edge, away from it, in steps, as a hand drags it.
  const width = async () => Math.round((await head(page, "Status").boundingBox())!.width);
  const status = (await head(page, "Status").boundingBox())!;
  await page.mouse.move(status.x, status.y + status.height / 2);
  await page.mouse.down();
  await page.mouse.move(status.x - 40, status.y + status.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(width).toBe(Math.round(status.width) + 40);
  await page.reload();
  await expect(heads(page).first()).toBeVisible();
  expect(await width()).toBe(Math.round(status.width) + 40);

  // The core opens the file, which a test core carries out silently: refused, it is seen to be asked.
  const row = rows.filter({ hasText: "q002" });
  const task = (await row.getAttribute("data-key"))!;
  const opened = core.refuse((sent) => /"open":true/.test(sent) && sent.includes(task), {
    _tag: "stale",
    message: "Changed since you last saw it; look again",
    changed: [],
  });
  await doubleClickAt(page, await middleOf(row), () => expect(details(page)).toBeVisible());
  await opened.refused;
  await expect(heads(page)).toHaveCount(0);

  const many = (await journey(browser, "done-many")).page;
  await asTable(many);
  const far = grid(many).getByRole("row").filter({ hasText: "fixture.test/item/b" }).nth(60);
  const key = await far.getAttribute("data-key");
  const it = grid(many).locator(`[data-key="${key}"]`);
  await it.focus();
  await many.keyboard.press("Enter");
  await expect(details(many)).toBeVisible();
  await expect(heads(many)).toHaveCount(0);
  await expect(it).toBeInViewport();
  await many.getByRole("button", { name: "Close details" }).click();
  await expect(heads(many).first()).toBeVisible();
  await expect(it).toBeInViewport();
});

// Bug: a download above that went on again moved every row down one, and a press just then paused
// a download the person had not aimed at, or opened its menu.
test("a press just as another download comes under a resting pointer does nothing, on its button or on the row, as cards and as a table; the next one works, as does one just after the wheel brought it there", async () => {
  const { page, scenario } = await journey(browser, "paused-add");
  const remove = (id: string) =>
    withCore(scenario.data, (c) => c.call("remove", { batch: [{ ref: { _tag: "task", id } }] }));
  await withCore(scenario.data, (c) =>
    c.call("add", {
      profile: "builtin.everything",
      inputs: Array.from({ length: 40 }, (_, i) => ({
        _tag: "link",
        url: `http://fixture.test/item/more-${i}`,
      })),
      want: "paused",
    }),
  );
  // Every event has the same time until `later`, so each press comes a moment after the rows
  // moved, however slow the computer. A turn of the wheel is taken late, as by a busy window.
  await page.addInitScript(() => {
    const w = window as unknown as { now: number; reached: string[] };
    w.now = 1000;
    performance.now = () => w.now;
    Object.defineProperty(Event.prototype, "timeStamp", {
      get(this: Event) {
        return this.type === "wheel" ? w.now - 300 : w.now;
      },
    });
    // The presses that reach a row, by the browser's name for each part of one.
    w.reached = [];
    for (const type of ["mousedown", "click", "contextmenu"])
      document.addEventListener(
        type,
        (e) => (e.target as Element).closest("[data-key]") && w.reached.push(type),
        { capture: true },
      );
  });
  const reached = () =>
    page.evaluate(() => (window as unknown as { reached: string[] }).reached.splice(0));
  const later = () =>
    page.evaluate(() => void ((window as unknown as { now: number }).now += 1000));
  await page.reload();
  const rows = grid(page).locator("[role=row][data-key]");
  await expect(rows).toHaveCount(43);
  const menu = page.getByRole("menu");
  const under = (at: { readonly x: number; readonly y: number }) =>
    page.evaluate(
      ({ x, y }) =>
        document.elementFromPoint(x, y)?.closest("[data-key]")?.getAttribute("data-key"),
      at,
    );
  /** Presses where `on` of the second row was, twice, as the first row's going puts the third there. */
  const pressed = async (on: (row: Locator) => Locator, shows: Locator, how: "left" | "right") => {
    const [first, second, third] = await rows.evaluateAll((all) =>
      all.map((el) => el.getAttribute("data-key")!),
    );
    const at = await middleOf(on(rows.nth(1)));
    await page.mouse.move(at.x, at.y);
    await expect.poll(() => under(at)).toBe(second);
    await later();
    await remove(first!);
    await expect.poll(() => under(at)).toBe(third);
    await reached();
    // Let go a little further on, as a hand does.
    await page.mouse.down({ button: how });
    await page.mouse.move(at.x + 6, at.y);
    await page.mouse.up({ button: how });
    expect(await reached()).toEqual([]);
    await page.mouse.move(at.x, at.y);
    await page.mouse.click(at.x, at.y, { button: how });
    await expect(shows).toBeVisible();
  };
  for (const table of [false, true]) {
    if (table) await asTable(page);
    await pressed((row) => row.getByRole("button", { name: "More" }), menu, "left");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await pressed((row) => row, menu, "right");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await pressed((row) => row, details(page), "left");
    await page.getByRole("button", { name: "Close details" }).click();
    await expect(details(page)).toHaveCount(0);

    const at = await middleOf(rows.nth(1).getByRole("button", { name: "More" }));
    await page.mouse.move(at.x, at.y);
    const was = await under(at);
    await later();
    await page.mouse.wheel(0, (await rows.nth(1).boundingBox())!.height * 3);
    await expect.poll(async () => [undefined, was].includes(await under(at))).toBe(false);
    // Until it stands still: where the scroll is smooth, a frame passes with no move only at its end.
    await grid(page).evaluate(async (el) => {
      for (let last = -1; last !== el.scrollTop;) {
        last = el.scrollTop;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }
    });
    await page.mouse.click(at.x, at.y);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.mouse.wheel(0, -1000);
    await expect.poll(() => grid(page).evaluate((el) => el.scrollTop)).toBe(0);
  }
});
