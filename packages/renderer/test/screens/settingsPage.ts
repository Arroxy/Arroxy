import type { Page } from "playwright";

/** Opens Settings on one of its sections, by the name its list shows. */
export async function openSettings(page: Page, section: string) {
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page
    .getByRole("listbox", { name: "Settings sections" })
    .getByRole("option", { name: section })
    .click();
}
