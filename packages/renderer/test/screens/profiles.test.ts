// Profiles on a real core, as a user deletes and restores one, and changes
// a choice of one.
// Shows: choices, profiles.
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey } from "./journey.ts";
import { openAll, pick, rowOf } from "./rows.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const profiles = async (p: Page) => {
  await p.getByRole("button", { name: "Profiles" }).first().click();
  return p.getByRole("group", { name: "Profiles" });
};

test("a deleted profile stays in the list marked Deleted, since Show deleted and hidden profiles starts on, leaves it once that is turned off, and Restore brings it back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const list = await profiles(p);
  await list.getByRole("row", { name: /^1080p video/ }).click();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).click();
  // The contract's profile_copy names it "{profile} (copy)".
  const copy = list.getByRole("row", { name: /^1080p video \(copy\)/ });
  await copy.and(list.getByRole("row", { selected: true })).waitFor();
  await p.getByRole("button", { name: "More for this profile" }).click();
  await p.getByRole("menuitem", { name: "Delete" }).click();
  await copy.getByRole("img", { name: "Deleted" }).waitFor();
  const shows = p.getByRole("switch", { name: "Show deleted and hidden profiles" });
  await expect(shows).toBeChecked();
  // Another profile picked, the deleted one stays listed.
  await list
    .getByRole("row")
    .filter({ hasText: /^1080p video$/ })
    .click();
  await expect(copy.getByRole("img", { name: "Deleted" })).toBeVisible();
  await shows.click();
  await copy.waitFor({ state: "detached" });
  await shows.click();
  await copy.getByRole("img", { name: "Deleted" }).click();
  await p.getByRole("button", { name: "Restore", exact: true }).click();
  await copy.getByRole("img", { name: "Deleted" }).waitFor({ state: "detached" });
  await shows.click();
  await list
    .getByRole("row")
    .filter({ hasText: /^1080p video$/ })
    .click();
  await expect(copy).toHaveCount(1);
});

test("a yes/no choice is on, off, asked or Automatic: Off after On stays the user's own, Ask is kept over a restart, and Automatic gives the row back", async () => {
  const { page: p } = await journey(browser, "fresh");
  const open = async () => {
    await (await profiles(p)).getByRole("row", { name: /^1080p video/ }).click();
    await openAll(p);
  };
  await open();
  const row = rowOf(p, "Chapters in the file");
  await pick(row, "Off");
  await expect(row).toContainText("Your change");
  await pick(row, "On");
  await expect(row).toContainText("Replaces Automatic");
  await pick(row, "Ask every time");
  await p.reload();
  await open();
  await expect(row.getByRole("combobox")).toContainText("Ask every time");
  await row.getByRole("combobox").click();
  await p.getByRole("option", { name: /^Automatic: / }).click();
  await expect(row).not.toContainText("Your change");
});
