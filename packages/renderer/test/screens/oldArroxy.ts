// The first start after old Arroxy, answered as a person does: What's new's
// Choose opens the question with every box ticked, and Bring over sends it.
import type { Locator, Page } from "playwright";
import { expect } from "./window.ts";

export const bringEverythingOver = async (p: Page): Promise<void> => {
  const notice = p
    .getByText(/^You now have Arroxy .+(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await pane.getByRole("button", { name: "Bring over", exact: true }).click();
  await expect(pane).toHaveCount(0);
};

/** Shows what a row of the import's question holds behind its arrow. */
export const openRow = (of: Page | Locator, title: string | RegExp): Promise<void> =>
  of.getByRole("button", { name: typeof title === "string" ? `Details: ${title}` : title }).click();

/** The notice of what came over, once the import is answered, with the whole account shown. */
export const openAccount = async (p: Page): Promise<Locator> => {
  await p.getByRole("button", { name: "Details", exact: true }).click();
  return p
    .getByText(/^You now have Arroxy \S+$/)
    .locator("xpath=ancestor::*[.//button[starts-with(., 'Details')]][1]");
};
