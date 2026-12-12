// The contact sheet's snapshot is taken on the screen where a scenario's
// difference shows: each kind of place a scenario names, reached on a real
// core, shows what sets the scenario apart.
// Shows: choices, details, done, settings.
import type { Browser, Locator, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { scenarios } from "@arroxy/dev/scenarios";
import { show } from "../../dev/catalog/sheet.ts";
import { journey } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test.each<[string, (p: Page) => Locator]>([
  ["update-offer", (p) => p.getByText(/^Version 99\.0\.0 is out/).first()],
  ["ended-post", (p) => p.getByRole("grid", { name: "Done" }).getByText("Post post")],
  ["done-no-match", (p) => p.getByText("Nothing in Done matches.")],
  ["done-files", (p) => p.getByRole("tab", { name: "Files", selected: true })],
  ["item-question", (p) => p.getByRole("heading", { name: "Choose the quality" })],
  ["channel-how-many", (p) => p.getByRole("heading", { name: "Fixture channel" })],
  ["feedback-intake", (p) => p.getByRole("textbox", { name: "Your message" })],
])("the sheet's snapshot of %s is taken on the screen its difference is on", async (name, seen) => {
  const { page: p } = await journey(browser, name);
  await show(p, scenarios[name]?.shows);
  await expect(seen(p)).toBeVisible();
});

test("the snapshot of a pane is taken once its answer is in, not while it shows placeholders", async () => {
  const { page: p } = await journey(browser, "profile-filter-question");
  await show(p, scenarios["profile-filter-question"]?.shows);
  // Counted at once, which a wait in the test itself would hide.
  expect(await p.locator("[data-slot=skeleton]").count()).toBe(0);
  await expect(p.getByRole("button", { name: "A different profile for some" })).toBeVisible();
});
