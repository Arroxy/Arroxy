// A download that reads a profile of its own, which a list's answer gave it,
// goes back to the profile it was added with, from its pane, on a real core
// and the fixture site.
// Shows: details, done.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Task = {
  readonly spec: { readonly profile?: string | null };
};
/** The profile each task with a profile of its own reads, as a user's agent reads the tasks. */
const ownProfiles = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const r = yield* s.call("find", { of: { _tag: "task", where: {} } } as never);
        return ((r as { readonly records: ReadonlyArray<Task> }).records ?? [])
          .filter((t) => t.spec.profile !== undefined)
          .map((t) => t.spec.profile);
      }),
    ),
  );

test("a download given a profile by a list's answer shows it in its pane, and Follow, which names where it goes, hands it back to the profile of its add", async () => {
  const { page, scenario } = await journey(browser, "profile-filter-question");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "A different profile for some" }).click();
  const p004 = details.getByRole("row", { name: /Fixture p004/ });
  await p004.click({ position: { x: 8, y: 8 } });
  await details.getByRole("combobox", { name: "Profile for Fixture p004" }).click();
  await page.getByRole("option", { name: "Everything" }).click();
  await details.getByRole("button", { name: "Download 5 videos" }).click();
  // The pane stays on the list's details until the user goes to Done.
  await expect(details.getByRole("tab", { name: "Choices" })).toBeVisible();

  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await page.getByRole("button", { name: "Show its downloads" }).click();
  const pane = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: "Fixture p004" }),
  );
  await pane.getByRole("tab", { name: "Choices" }).click();
  // The Profile row names the download's own profile, Everything, and says it isn't its add's.
  const own = pane.getByRole("definition").filter({ hasText: "Not the one it was added with" });
  await expect(own).toContainText("Everything");
  // Download's click returns before its answer reaches the core, so the core
  // is read once the window shows the download the answer made.
  expect(await ownProfiles(scenario.data)).toEqual(["builtin.everything"]);
  await pane.getByRole("button", { name: "Follow Not p004" }).click();
  await expect(pane.getByText("Not the one it was added with")).toHaveCount(0);
  expect(await ownProfiles(scenario.data)).toEqual([]);
});
