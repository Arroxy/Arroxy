// The first start after old Arroxy, answered as a person does: What's new's
// Choose opens the question with every box ticked, and Bring over sends it.
import type { Page } from "playwright";
import { expect } from "./window.ts";

export const bringEverythingOver = async (p: Page): Promise<void> => {
  const notice = p
    .getByText(/^Arroxy .+ is installed(\.|$)/)
    .locator("xpath=ancestor::*[.//button][1]");
  await notice.getByRole("button", { name: "Choose what comes over…" }).click();
  const pane = p.locator("[data-pane]");
  await pane.getByRole("button", { name: "Bring over", exact: true }).click();
  await expect(pane).toHaveCount(0);
};
