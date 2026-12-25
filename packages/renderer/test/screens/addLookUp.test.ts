// Adding on a real core before a link's look-up is in: a choice changed
// while it runs.
// Shows: choices, details, queue.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { allChoices, journey, openDetails, pasteRow, routeCore, pasteLinks } from "./journey.ts";
import { rowOf } from "./rows.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Bug: a looked-up link's options dropped a value the core refuses, so a file name pattern lost
// each letter that made no whole one yet.
test("an option changed while the links are being looked up reaches the downloads the look-up adds; a file name pattern Arroxy can't use, typed once they are, stays in its field and Download starts nothing, saying why, until it is mended", async () => {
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
  const download = page.getByRole("button", { name: "Download", exact: true, disabled: false });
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
  await expect(pasteRow(page, "subtitled")).toContainText("Looked up, ready to download");
  await row.click();
  await pattern.fill("mine {title}");
  await expect(pattern).not.toHaveAttribute("aria-invalid");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await download.click();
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
  await expect(
    details.getByRole("tabpanel").locator("div", { hasText: /^File name pattern/ }),
  ).toHaveText(/mine.*Set for this download/);
});
