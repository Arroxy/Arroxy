// The chooser's Find keeps room to read and type in at the app's default
// window, whatever the controls beside it: with a different profile for some,
// Show and Set profile join the row and the menus wrap under Find.
// Shows: details.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, openDetails } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("with a different profile for some, the chooser's Find stays wide enough to type a title in at the default window, its menus wrapping under it", async () => {
  const { page } = await journey(browser, "profile-filter-question");
  const details = await openDetails(page);
  const find = details.getByRole("searchbox", { name: "Find by title" });
  await details.getByRole("button", { name: "A different profile for some" }).click();
  await expect(details.getByRole("button", { name: "Set profile" })).toBeVisible();
  // A title's first words: well past the three characters a squeezed field showed.
  expect((await find.boundingBox())!.width).toBeGreaterThanOrEqual(120);
  // The menus are all in view, none clipped by the pane's edge.
  const pane = (await details.boundingBox())!;
  for (const name of ["Tick", "Set profile"]) {
    const box = (await details
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .first()
      .boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
  }
});
