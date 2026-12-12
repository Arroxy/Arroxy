// Carry on after a fix, at scale: with about 150 downloads mixed in state
// and site, once what one trouble waits on is fixed, every download it
// held moves on with no action of the person's on any of them.
// Shows: queue.
import path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { countActions, withinBudget } from "./actions.ts";
import { holdOf, skipAtScale, troubleIds, troubleRow, untilEach } from "./atScale.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test.skipIf(skipAtScale)(
  "with about 150 downloads, a sign-in that arrives for one site carries on all 15 downloads that waited for it, with no action in the window",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const waiting = troubleRow(page, "Waiting for a sign-in to Dunmoor Films");
    await expect(waiting).toContainText("15 downloads");
    const ids = await troubleIds(scenario.data, "sign_in");
    expect(ids).toHaveLength(15);

    const user = countActions(page);
    // As Explore hands the core the session of a person who signed in there.
    await scenario.pull("sign-in", "alice", "--host", "d.fixture.test");
    await untilEach(
      scenario.data,
      ids,
      (t) => t.state._tag !== "failed" && holdOf(t)?.code !== "sign_in",
      "carried on",
    );
    await expect(waiting).toHaveCount(0);
    withinBudget(user, 0, "Carrying on after a sign-in");
  },
);

test.skipIf(skipAtScale)(
  "with about 150 downloads, Pick a folder on the row of those whose file names can't fit in their folder retries every one of them in the folder typed, in three actions: Pick a folder, the path, Enter",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const words = /^Failed: The file names can't fit in /;
    await expect(troubleRow(page, words)).toContainText("5 downloads");
    const ids = await troubleIds(scenario.data, "path_too_long");
    expect(ids).toHaveLength(5);
    const epoch = new Map(
      (await untilEach(scenario.data, ids, () => true, "read")).map((t) => [t.ref.id, t.epoch]),
    );
    const picked = path.join(path.dirname(scenario.data), "picked");

    const user = countActions(page);
    await troubleRow(user.page, words).getByRole("button", { name: "Pick a folder" }).click();
    // A browser can't open the computer's own folder chooser, so the path is typed.
    const typed = user.page
      .getByRole("dialog", { name: "Pick a folder" })
      .getByRole("textbox", { name: "Folder path" });
    await typed.fill(picked);
    await typed.press("Enter");
    await untilEach(
      scenario.data,
      ids,
      (t) =>
        t.epoch > epoch.get(t.ref.id) &&
        t.state._tag !== "failed" &&
        t.spec.choices?.folder === picked,
      `retried in ${picked}`,
    );
    await expect(troubleRow(page, words)).toHaveCount(0);
    withinBudget(user, 3, "Pick a folder for one folder's downloads");
  },
);
