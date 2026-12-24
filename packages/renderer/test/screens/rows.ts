// The choices editor as a person works it, for every journey that changes a
// choice: a row by its name, its menu or panel, its "…", and the sections.
import type { Locator, Page } from "playwright";
import { expect } from "./window.ts";

/** A choice's row, by its name. */
export const rowOf = (within: Page | Locator, name: string) =>
  within.locator(`[data-choice][data-found="${name}"]`);

const pageOf = (l: Locator) => l.page();

/** A section's heading button, by the section's name. */
export const sectionOf = (within: Page | Locator, name: string) =>
  within.locator("[data-choices-section]").filter({ hasText: name });

/** Opens every section that is closed. */
export async function openAll(within: Page | Locator) {
  const all = within.locator("[data-choices-section]");
  await expect(all.first()).toBeVisible();
  for (const section of await all.all())
    if ((await section.getAttribute("aria-expanded")) === "false") await section.click();
  await expect(within.locator("[data-choices-section][aria-expanded=false]")).toHaveCount(0);
}

/** Picks a value in a row's menu by its words, the suggested one's mark aside. */
export async function pick(row: Locator, value: string | RegExp) {
  await row.getByRole("combobox").click();
  const items = pageOf(row).locator("[data-slot=select-content]").getByRole("option");
  await (
    typeof value === "string"
      ? items.filter({
          has: pageOf(row).getByText(value, { exact: true }),
        })
      : items.filter({ hasText: value })
  )
    .last()
    .click();
  await expect(items).toHaveCount(0);
}

/** Opens the panel of a row whose value takes more than a menu, and gives it. */
export async function panelOf(row: Locator) {
  await row.locator("[data-control]").click();
  const panel = pageOf(row).getByRole("dialog", {
    name: (await row.getAttribute("data-found"))!,
    exact: true,
  });
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes the open panel as a person does, the focus back on its row. */
export async function closePanel(panel: Locator) {
  await pageOf(panel).keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
}

const menuOf = (row: Locator) => pageOf(row).locator("[data-slot=dropdown-menu-content]");
/** What a row's "…" offers, none where it has no "…". */
export async function offersOf(row: Locator): Promise<ReadonlyArray<string>> {
  const more = row.getByRole("button", { name: /^More for / });
  if ((await more.count()) === 0) return [];
  await more.click();
  const menu = menuOf(row);
  await expect(menu).toBeVisible();
  const offers = await menu.getByRole("menuitem").allInnerTexts();
  await pageOf(row).keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  return offers;
}

/** Does what a row's "…" offers by that name. */
export async function act(row: Locator, name: string) {
  await row.getByRole("button", { name: /^More for / }).click();
  await menuOf(row).getByRole("menuitem", { name, exact: true }).click();
  await expect(menuOf(row)).toHaveCount(0);
}
