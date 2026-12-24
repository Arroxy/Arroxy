// Adding on a real core before a link's look-up is in: a choice changed
// while it runs, and a link typed, which starts none.
// Shows: choices, details, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { allChoices, journey, openDetails, pasteRow, routeCore, pasteLinks } from "./journey.ts";
import { expect, launch } from "./window.ts";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";

/** How many adds the core holds. */
const adds = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "add", where: {} } });
        return got.records.length as number;
      }),
    ),
  );

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("an option changed while the links are being looked up reaches the downloads the look-up adds", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  // The look-up stays on its way until the option is changed: the core's
  // answer to what it plans, with the options as they were, is held.
  const held = core.hold((p) => p.includes('"method":"plan"') && p.includes('"light":true'));
  await pasteLinks(page, "http://fixture.test/item/subtitled");
  await allChoices(page);
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  expect(held.asked).toBeGreaterThan(0);
  held.release();
  await expect(pasteRow(page, "subtitled")).toContainText("Looked up, ready to download");
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  // The download it started holds the option as its own.
  await page.getByText("Started 1 download").waitFor();
  await page.getByRole("button", { name: "Dismiss" }).click();
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "subtitled" }),
  );
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Set for this download/);
});

test("a link typed into the box starts nothing, not even a look-up, until a tile: its Download then looks it up and starts it", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001");
  // Read without asking its site: its tiles work, and no card waits on a look-up.
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await expect
    .poll(() => core.requests().some((r) => r.startsWith('{"method":"plan"') && r.includes("q001")))
    .toBe(true);
  await expect(pasteRow(page, "q001")).toHaveCount(0);
  expect(await adds(scenario.data)).toBe(0);
  await page.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(box).toHaveValue("");
});
