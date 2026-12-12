// What the rows of troubles say, at scale: with about 150 downloads mixed
// in state and site, each row that stands for the downloads one trouble
// holds says in words what it is about and why, and how many it holds,
// with a path's last folder in view where the row cuts it, whole from the
// keyboard, and a phone's row still reaches what its narrow width hides
// under ⋯.
// Shows: queue.
import type { Browser, Locator, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { skipAtScale, troubleRow, troubleRows, troubles } from "./atScale.ts";
import { journey } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test.skipIf(skipAtScale)(
  "with about 150 downloads, each trouble's row names the site, folder or slot it is about and what went wrong, in words, with how many downloads it holds, and none reads as a code or a template",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    // The folders the scenario's troubles are about, as the core names them:
    // the downloads folder, which has no room for files bigger than any disk,
    // and the folder too deep for its downloads' file names.
    const folders = new Map<string, string>(
      (await troubles(scenario.data))
        .filter((t) => t.key.trouble.about.includes("/") || t.key.trouble.about.includes("\\"))
        .map((t) => [t.key.trouble.code, t.key.trouble.about]),
    );
    // What the scenario holds and why (queueAtScale.ts), each site by the name
    // its downloader gives it (engine-fixture's `fixtureSites`).
    const expected: ReadonlyArray<readonly [about: string, why: RegExp, count: number]> = [
      ["Dunmoor Films", /sign-in/, 15],
      [folders.get("folder_full")!, /[Nn]o room/, 10],
      ["Gullwing TV", /[Rr]emoved/, 8],
      [folders.get("path_too_long")!, /can't fit/, 5],
      ["download slot", /[Ww]aiting/, 33],
      ["Bramble Clips", /slow down/, 20],
      ["Ember Quay", /[Nn]o answer/, 20],
      ["Cinder Trail", /used up/, 20],
    ];
    const rows = troubleRows(page);
    await expect(rows).toHaveCount(expected.length);
    // Its text as written: a path cut in its middle lays its folders and its
    // last name out apart, which the rendered text would break between.
    const texts = await rows.allTextContents();
    const wrong = expected.flatMap(([about, why, count]) => {
      const row = texts.find((t) => why.test(t) && t.includes(`${count} downloads`));
      return row === undefined
        ? [`no row says ${why} with ${count} downloads`]
        : row.includes(about)
          ? []
          : [`"${row}" doesn't name ${about}`];
    });
    // A code, a site's key, a template's placeholder or a message key.
    const raw =
      /[{}]|\b[a-z]+_[a-z_]+\b|\bfixture-[a-z]\b|\b(undefined|null|NaN)\b|\b(status|queue|hold|failure)\.[a-z]/;
    for (const t of texts) {
      // The folders' own paths are the user's, whatever they hold.
      const words = [...folders.values()].reduce((s, f) => s.replaceAll(f, ""), t);
      if (raw.test(words)) wrong.push(`"${t}" reads as a code or a template`);
    }
    expect(wrong).toEqual([]);
  },
);

/** Focuses `row` from the keyboard: back from the row below it, with ArrowUp. */
const keyTo = async (page: Page, row: Locator) => {
  await row.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expectFocus(page, row, "the trouble's row");
};

/**
 * Whether the last `part` of `row`'s text shows whole: nothing it sits in
 * between it and the row clips any of it.
 */
const shown = (row: Locator, part: string) =>
  row.evaluate((el, part) => {
    let at: Range | undefined;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.textContent!.lastIndexOf(part);
      if (i < 0) continue;
      at = document.createRange();
      at.setStart(n, i);
      at.setEnd(n, i + part.length);
    }
    if (at === undefined) return false;
    const r = at.getBoundingClientRect();
    for (
      let a = at.startContainer.parentElement;
      a && a !== el.parentElement;
      a = a.parentElement
    ) {
      if (getComputedStyle(a).overflowX === "visible") continue;
      const b = a.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) return false;
    }
    return true;
  }, part);

test.skipIf(skipAtScale)(
  "at a phone's width, a trouble's row whose folder doesn't fit cuts the folder's middle, keeping what went wrong and its last folder in view, and shows its words whole in a hint once the keyboard reaches it",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale", {
      width: 390,
      height: 844,
    });
    // The downloads folder with no room, as the core names it: a phone's row
    // cuts it, and it is short enough for a hint to hold whole.
    const folder = (await troubles(scenario.data)).find((t) => t.key.trouble.code === "folder_full")
      .key.trouble.about;
    const last = folder.split(/[\\/]/).findLast(Boolean)!;
    const row = troubleRow(page, /[Nn]o room/);
    expect(await shown(row, folder)).toBe(false);
    expect(await shown(row, "No room in")).toBe(true);
    expect(await shown(row, last)).toBe(true);
    await keyTo(page, row);
    await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(
      `No room in ${folder}`,
    );
  },
);

test.skipIf(skipAtScale)(
  "at a phone's width, ArrowRight from a trouble's row with a fix of its own reaches its ⋯, which holds the fix, and Enter opens it",
  async () => {
    const { page } = await journey(browser, "queue-at-scale", { width: 390, height: 844 });
    const row = troubleRow(page, /can't fit/);
    // The row's actions, which come once its downloads are read; Retry, which
    // the row's width hides.
    const more = row.getByRole("button", { name: "More for these downloads" });
    await expect(more).toBeVisible();
    await expect(row.getByRole("button", { name: /^Retry/ })).toBeHidden();
    await keyTo(page, row);
    await page.keyboard.press("ArrowRight");
    await expectFocus(
      page,
      row.getByRole("button", { name: "Show these downloads" }),
      "the chevron",
    );
    await page.keyboard.press("ArrowRight");
    await expectFocus(page, more, "the row's ⋯");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu").getByRole("menuitem", { name: /^Retry/ })).toBeVisible();
  },
);
