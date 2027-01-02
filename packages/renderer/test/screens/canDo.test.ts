// Shows: canDo, explore, settings.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { storePages } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** Longer than any loop of the page, in ms of its clock, and the step it is played in until it comes round. */
const ROUND = 15_000;
const STEP = 200;

/** The names of a toolbar's buttons, in its order. */
const buttonsIn = (page: Page, bar: string) =>
  page
    .locator(`${bar} button`)
    .evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""));

test("every feature on What Arroxy can do plays its loop to the end with its pointer on a control the app still has, Explore's loop shows the app's own toolbar, and the browser extension's leads to the button that opens the store in the browser pressed", async () => {
  const { page, a11y } = await journey(browser, "extension", {
    shell: true,
    width: 1100,
    height: 800,
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "Explore" }).first().click();
  await page.getByRole("button", { name: "Show Downloads" }).click();
  await expect(page.getByRole("button", { name: "Hide Downloads" })).toBeVisible();
  const toolbar = await buttonsIn(page, "[role=toolbar]");
  await page.getByRole("button", { name: "What Arroxy can do" }).first().click();
  const list = page.getByRole("navigation", { name: "What Arroxy can do" }).getByRole("button");
  await expect(list.first()).toBeVisible();
  await page.clock.install();
  const lost: Array<string> = [];
  let drawn: ReadonlyArray<string> = [];
  for (const feature of await list.all()) {
    await feature.click();
    const stage = page.locator("#main [inert]");
    await expect(stage).toHaveCount(1);
    const played = () => stage.getAttribute("data-played");
    for (let at = 0; at < ROUND && (await played()) === null; at += STEP)
      await page.clock.runFor(STEP);
    await expect(stage).toHaveAttribute("data-played", "");
    const missed = await stage.getAttribute("data-lost");
    const name = await feature.textContent();
    if (missed !== null) lost.push(`${name}: ${missed}`);
    if ((await stage.locator("[data-aim=toolbar]").count()) > 0)
      drawn = await buttonsIn(page, "[data-aim=toolbar]");
  }
  expect(lost).toEqual([]);
  // Those it leaves out, such as the view's switch, which only some sites have, are no other order.
  expect(drawn.length).toBeGreaterThan(8);
  expect(toolbar.filter((b) => drawn.includes(b))).toEqual(drawn);
  await page.getByRole("button", { name: "From your own browser" }).click();
  await page.getByRole("button", { name: "Add it to your browser" }).click();
  await page.getByRole("button", { name: "Add to Chrome" }).click();
  await expect(page.getByText("Opening its page in Chrome.")).toBeVisible();
  expect(await storePages(page)).toEqual(["chrome"]);
  await a11y("Settings, Browser extension");
});
