// Act on one site's or one cause's downloads, at scale: with about 150
// downloads mixed in state and site, the downloads one trouble holds fold
// into one row, whose fix, or an action on its whole selection, reaches
// all of them in a few actions, however many they are.
// Shows: queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { countActions, withinBudget } from "./actions.ts";
import { holdOf, skipAtScale, troubleIds, troubleRow, untilEach } from "./atScale.ts";
import { journey, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test.skipIf(skipAtScale)(
  "with about 150 downloads, Try now on the row of one site's 20 downloads held in its cooldown lets all 20 go in one action, once the site answers again",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const held = troubleRow(page, "Bramble Clips asked Arroxy to slow down");
    await expect(held).toContainText("20 downloads");
    const ids = await troubleIds(scenario.data, "cooldown");
    expect(ids).toHaveLength(20);
    await scenario.pull("rate-limit", "off", "--host", "b.fixture.test");

    const user = countActions(page);
    await troubleRow(user.page, "Bramble Clips asked Arroxy to slow down")
      .getByRole("button", { name: "Try now" })
      .click();
    // Past the cooldown and past a trial's wait for another, each one.
    await untilEach(
      scenario.data,
      ids,
      (t) => !["cooldown", "after_trial"].includes(holdOf(t)?.code),
      "let go",
    );
    await expect(held).toHaveCount(0);
    withinBudget(user, 1, "Try now on one site's downloads");
  },
);

test.skipIf(skipAtScale)(
  "with about 150 downloads, the 20 one site's silence holds are paused in two actions: select their row, then Pause on the selection's bar, which says it has all 20",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const words = /^No answer from Ember Quay/;
    await expect(troubleRow(page, words)).toContainText("20 downloads");
    const ids = await troubleIds(scenario.data, "no_answer");
    expect(ids).toHaveLength(20);

    const user = countActions(page);
    await troubleRow(user.page, words).getByRole("checkbox").click();
    const bar = user.page.getByRole("toolbar", { name: "Selected downloads" });
    await expect(bar).toContainText("20 selected");
    await bar.getByRole("button", { name: /^Pause/ }).click();
    await untilEach(scenario.data, ids, (t) => t.state.wait?._tag === "paused", "paused");
    await expect(troubleRow(page, words)).toHaveCount(0);
    withinBudget(user, 2, "Pause on one site's downloads");
  },
);

test.skipIf(skipAtScale)(
  "with about 150 downloads, one site's 20 downloads paused from its trouble row resume in two actions: Find its name, then Resume on Find's line, which says it reaches all 20",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const words = /^Cinder Trail's allowance/;
    await expect(troubleRow(page, words)).toContainText("20 downloads");
    const ids = await troubleIds(scenario.data, "quota");
    expect(ids).toHaveLength(20);
    await troubleRow(page, words).getByRole("button", { name: "More for these downloads" }).click();
    await page.getByRole("menuitem", { name: "Pause 20" }).click();
    await untilEach(scenario.data, ids, (t) => t.want === "paused", "paused");
    await expect(troubleRow(page, words)).toHaveCount(0);

    const user = countActions(page);
    await user.page.getByRole("textbox", { name: "Find a download" }).fill("Cinder Trail");
    await user.page.getByRole("button", { name: "Resume 20" }).click();
    await untilEach(scenario.data, ids, (t) => t.want === "go", "resumed");
    withinBudget(user, 2, "Resume one site's paused downloads");
  },
);

test.skipIf(skipAtScale)(
  "with about 150 downloads, Find's line offers only what the rows the filter and Find show hold, saying how many: with Needs you on, Find fixture offers Pause 25, not what all sections hold, Fixture h offers Retry 5, which retries those 5 and nothing else, and new words offer nothing until the core answers for them",
  async () => {
    const { page, scenario } = await journey(browser, "queue-at-scale");
    const core = await routeCore(page);
    // Needs you holds the scenario's 38 downloads its troubles hold for the
    // user; of them only the 5 whose folder is too deep are read, so only
    // their titles say "Fixture h", as those of 36 in In progress do.
    const [signIn, full, gone, tooDeep] = await Promise.all(
      ["sign_in", "folder_full", "gone", "path_too_long"].map((c) => troubleIds(scenario.data, c)),
    );
    const needYou = [...signIn!, ...full!, ...gone!, ...tooDeep!];
    expect(needYou).toHaveLength(38);
    const epochs = async () =>
      new Map(
        (await untilEach(scenario.data, needYou, () => true, "read")).map((t) => [
          String(t.ref.id),
          Number(t.epoch),
        ]),
      );
    const before = await epochs();

    await page
      .getByRole("group", { name: "Show" })
      .getByRole("button", { name: "Needs you" })
      .click();
    const findBox = page.getByRole("textbox", { name: "Find a download" });
    const offers = page.locator("div:has(> [data-slot=find-box]) > button");
    // The 15 waiting for a sign-in and the 10 waiting for room can pause.
    await findBox.fill("fixture");
    await expect(offers.first()).toHaveText("Pause 25");

    // New words: until the core answers for them, the line offers nothing,
    // not the last words' 25.
    const reading = core.hold((p) => p.includes('"text":"Fixture h"'));
    await findBox.fill("Fixture h");
    await expect.poll(() => reading.asked).toBeGreaterThan(0);
    await expect(offers).toHaveCount(0);
    reading.release();

    await expect(offers).toHaveText(["Retry 5"]);
    await offers.click();
    await untilEach(scenario.data, tooDeep!, (t) => t.epoch > before.get(t.ref.id)!, "retried");
    const after = await epochs();
    expect(needYou.filter((id) => after.get(id) !== before.get(id)).toSorted()).toEqual(
      tooDeep!.toSorted(),
    );
  },
);
