// Folded rows that hold still, at scale: with about 150 downloads mixed in
// state and site, the downloads one trouble holds stay folded under its
// row whenever Downloads shows them, never showing as rows of their own
// for a moment before they fold, which moves every row below them.
// Shows: queue, done.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  retryFailed,
  skipAtScale,
  troubleIds,
  troubleRow,
  troubleRows,
  untilEach,
} from "./atScale.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/**
 * Notes, from now on, each row of a download of its own the Needs you
 * section ever draws, but those whose words say `but`: in the scenario every
 * download in Needs you is one of 2 or more one trouble holds, so each row
 * of its own is one that didn't fold.  The page's own observer sees each
 * change to the list as it is made, before it is drawn.
 */
const watchUnfolded = (page: Page, but?: string) =>
  page.evaluate((but) => {
    const seen = new Set<string>();
    (window as unknown as { __unfolded: Set<string> }).__unfolded = seen;
    const check = () => {
      for (const g of document.querySelectorAll("[role=rowgroup][aria-labelledby]")) {
        const heading = document.getElementById(g.getAttribute("aria-labelledby")!);
        if (heading?.textContent !== "Needs you") continue;
        for (const r of g.querySelectorAll("[role=row][data-key]")) {
          const text = r.textContent ?? "";
          if (r.getAttribute("data-key")!.startsWith("trouble:")) continue;
          if (but === undefined || !text.includes(but)) seen.add(text.slice(0, 120));
        }
      }
    };
    new MutationObserver(check).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, but);
const unfolded = (page: Page) =>
  page.evaluate(() => [...(window as unknown as { __unfolded: Set<string> }).__unfolded]);

test.skipIf(skipAtScale)(
  "with about 150 downloads, the downloads each trouble holds show folded under its row from the first moment Downloads is shown again",
  async () => {
    const { page } = await journey(browser, "queue-at-scale");
    const nav = page.getByRole("navigation");
    await expect(troubleRows(page)).toHaveCount(8);
    await nav.getByRole("button", { name: /^Done/ }).click();
    await expect(page.getByRole("heading", { name: "Done" })).toBeVisible();
    await watchUnfolded(page);
    await nav.getByRole("button", { name: /^Downloads/ }).click();
    await expect(troubleRows(page)).toHaveCount(8);
    expect(await unfolded(page)).toEqual([]);
  },
);

test.skipIf(skipAtScale)(
  "with about 150 downloads, the downloads each trouble holds stay folded while Retry all failed starts some of them again",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    await expect(troubleRows(page)).toHaveCount(8);
    // Retry starts the 5 too deep for their file names again, each in a
    // row of its own while it runs, until they fail and fold again; the
    // others' rows hold still meanwhile.
    const ids = await troubleIds(scenario.data, "path_too_long");
    const epoch = new Map(
      (await untilEach(scenario.data, ids, () => true, "read")).map((t) => [t.ref.id, t.epoch]),
    );
    await watchUnfolded(page, "can't fit");
    await retryFailed(page).click();
    await untilEach(
      scenario.data,
      ids,
      (t) => t.epoch > epoch.get(t.ref.id)! && t.state._tag === "failed",
      "failed again",
    );
    await expect(troubleRow(page, /can't fit/)).toContainText("5 downloads");
    await expect(troubleRows(page)).toHaveCount(8);
    expect(await unfolded(page)).toEqual([]);
  },
);
