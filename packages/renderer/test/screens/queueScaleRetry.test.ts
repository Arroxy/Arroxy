// Retry what failed, at scale: with about 150 downloads mixed in state and
// site, the Needs you heading's Retry reaches every failed download in one
// action, however many failed.
// Shows: queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { countActions, withinBudget } from "./actions.ts";
import { retryFailed, troubleIds, troubles, untilEach } from "./atScale.ts";
import { journey, tabTo } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** How often each of these downloads was started, by its id. */
const epochs = async (data: string, ids: ReadonlyArray<string>) =>
  new Map(
    (await untilEach(data, ids, () => true, "read")).map((t) => [
      String(t.ref.id),
      Number(t.epoch),
    ]),
  );
/** The scenario's failures that Retry tries again: those whose folder is too deep. */
const retriable = async (data: string) => {
  const ids = await troubleIds(data, "path_too_long");
  const epoch = await epochs(data, ids);
  return {
    ids,
    retried: () => untilEach(data, ids, (t) => t.epoch > epoch.get(t.ref.id)!, "retried"),
  };
};

test("with about 150 downloads, Retry all failed on the Needs you heading, saying how many, retries every failed download but those removed at their site, which its hint and description say with their fix, in one action from All", async () => {
  const { page, scenario } = await journey(browser, "queue-at-scale");
  // The scenario's failures: 8 removed at their site, which no retry
  // brings back (ARCHITECTURE.md, Failures), and 5 whose folder
  // is too deep for their file names, which a retry tries again.
  const failures = (await troubles(scenario.data)).filter((t) => t.key.trouble.of === "failure");
  expect(failures.map((t) => [t.key.trouble.code, t.count]).sort()).toEqual([
    ["gone", 8],
    ["path_too_long", 5],
  ]);
  const { ids, retried } = await retriable(scenario.data);
  const gone = await troubleIds(scenario.data, "gone");
  const before = await epochs(scenario.data, gone);
  await expect(retryFailed(page)).toHaveText(new RegExp(`\\b${ids.length}\\b`));
  // Why it leaves 8 out, in their row's words and with its fix, as its
  // description and in its hint, which keyboard focus opens.
  const why =
    "Retry leaves out 8 failed downloads. “Failed: Removed at Gullwing TV” (8): their row offers Check again.";
  await expect(retryFailed(page)).toHaveAccessibleDescription(why);
  await tabTo(page, retryFailed(page), "Retry all failed");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText(why);

  // From All, where Downloads opens: one action.
  const fromAll = countActions(page);
  await retryFailed(fromAll.page).click();
  await retried();
  withinBudget(fromAll, 1, "Retry all failed from All");
  expect(await epochs(scenario.data, gone)).toEqual(before);
});
