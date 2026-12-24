// Downloads as a table on a real core: what its headings do, and that the
// list keeps its place while a pane beside it turns the table into cards.
// Shows: details, queue.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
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
