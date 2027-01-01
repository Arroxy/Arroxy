// Adding on a real core before a link's look-up is in: a choice changed
// while it runs.
// Shows: choices, details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { allChoices, journey, openDetails, routeCore, pasteLinks } from "./journey.ts";
import { rowOf } from "./rows.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The highest quality each download the core holds takes. */
const qualities = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records.map((t: any) => t.resolved["quality.height"]?.value);
      }),
    ),
  );

// Bug: a looked-up link's options dropped a value the core refuses, so a file name pattern lost
// each letter that made no whole one yet.
test("an option changed while the links are being looked up reaches the downloads the look-up adds; a file name pattern Arroxy can't use, typed once they are, stays in its field and Download starts nothing, saying why, until it is mended, and then doesn't wait for the window to show the links as changed", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  // The look-up stays on its way until the option is changed: the core's
  // answer to what it plans, with the options as they were, is held.
  const held = core.hold((p) => p.includes('"method":"plan"') && p.includes('"light":true'));
  await pasteLinks(page, "http://fixture.test/item/subtitled\nhttp://fixture.test/item/q001");
  await allChoices(page);
  await page.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: "720p" }).click();
  expect(held.asked).toBeGreaterThan(0);
  held.release();
  await expect(page.getByText("2 links you pasted").first()).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
  const download = page.getByRole("button", { name: "Download 2", disabled: false });
  await page.getByRole("searchbox", { name: "Search choices" }).fill("File name pattern");
  const row = rowOf(page, "File name pattern").locator("[data-control]");
  await row.click();
  const pattern = page.getByRole("textbox", { name: "File name pattern" });
  await pattern.pressSequentially("mine");
  await expect(pattern).toHaveValue("mine");
  await expect(pattern).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await download.click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Not saved" })).toContainText(
    "The file name names neither",
  );
  await expect(page.getByText("2 links you pasted").first()).toBeVisible();
  await row.click();
  // Bug: with 1,000 links Download waited until each showed anew, 6 s after the change.
  const links = core.holdWatch(
    () => true,
    (frame) => frame.includes('"projected"') && frame.includes('"type":"task"'),
  );
  await pattern.fill("mine {title}");
  await expect(pattern).not.toHaveAttribute("aria-invalid");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await download.click();
  await expect.poll(() => core.requests().some((r) => r.includes('"accept"'))).toBe(true);
  // Download may go out before the first of those frames is there to hold.
  await expect.poll(() => links.asked).toBeGreaterThan(0);
  links.release();
  // Each download it started holds the option as its own.
  await page.getByText("Downloading 2").waitFor();
  await page.getByRole("button", { name: "Dismiss" }).click();
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "subtitled" }),
  );
  await details.getByRole("tab", { name: "Choices" }).click();
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^Highest quality/ }),
  ).toHaveText(/720p.*Your choice/);
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^File name pattern/ }),
  ).toHaveText(/mine.*Your choice/);
  expect(await qualities(scenario.data)).toEqual([720, 720]);
});
