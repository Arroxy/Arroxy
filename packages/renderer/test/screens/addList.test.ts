// A pasted list on the add bar on a real core: the playlist a pasted video
// names, and a quality changed for the whole list.
// Shows: choices, details, queue.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { afterAll, beforeAll, test } from "vitest";
import {
  journey,
  openPicker,
  pasteRow,
  routeCore,
  settingsLine,
  tabTo,
  pasteLinks,
} from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The add bar's tile of this title, and its ▾. */
const tile = (page: Page, title: string) => page.getByRole("button", { name: title, exact: true });
const more = (page: Page, title: string) =>
  page.getByRole("button", { name: `More ways: ${title}`, exact: true });

test("a pasted link that names a video and its list shows the video on its card, with the list it is in and that list's size, and two tiles, This video and The playlist, each ▾ holding Add without starting and The playlist's How many too; This video, by keys, downloads the video alone, focus going back to the link box, and The playlist downloads the list; a line says what of the list that takes only where it isn't all of it", async () => {
  const { page, a11y } = await journey(browser, "fresh", { everything: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  const grid = page.getByRole("grid", { name: "Downloads" });
  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  // The fixture's playlist holds 5 videos; the pasted one is its second.
  const card = pasteRow(page, "Fixture p002");
  await expect(card).toContainText("In the playlist Fixture playlist · 5 videos");
  // The playlist is taken whole, so no line says what of it.
  await expect(page.getByText(/just this one/)).toHaveCount(0);
  await a11y("a pasted link naming a video and its list");
  await more(page, "This video").click();
  await expect(page.getByRole("dialog").getByRole("button")).toHaveText([/^Add without starting/]);
  await page.keyboard.press("Escape");
  await more(page, "The playlist").click();
  const menu = page.getByRole("dialog");
  await expect(menu).toContainText("How many from this playlistIt has 5 videos.");
  await expect(menu.getByRole("button", { name: "All 5" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Add without starting/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await tabTo(page, tile(page, "This video"), "This video");
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toContainText(
    "Download only this video, not the rest of the playlist",
  );
  await page.keyboard.press("Enter");
  await expect(page.getByText("Started 1 download")).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(box).toHaveValue("");
  // The tiles stay, the box empty: focus goes back to it.
  await expect(box).toBeFocused();
  // The fixture's video is small, so it is done at once: Downloads holds it alone.
  await expect(grid.getByRole("row").filter({ hasText: "Fixture" })).toHaveText([
    /Fixture p002.*Finished/,
  ]);

  await pasteLinks(page, "http://fixture.test/item/p002?list=playlist");
  await expect(card).toContainText("5 videos");
  await tile(page, "The playlist").click();
  await expect(grid.getByText("Fixture playlist").first()).toBeVisible();
  await expect(card).toHaveCount(0);

  await pasteLinks(page, "http://fixture.test/item/p002?list=big-list");
  await expect(
    page.getByText(
      "This video: just this one · The playlist: the first 100 of 300 (All 300 in its ▾)",
      { exact: true },
    ),
  ).toBeVisible();
});

test("a pasted list's pane keeps only the list's own, its profile and choices the settings line's: a quality and a subtitle language picked there reach the videos its Download starts, which waits until the window has the list's task as that change left it", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const core = await routeCore(page);
  await pasteLinks(page, "http://fixture.test/list/playlist");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("5 videos");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", { name: /^Choose from the / });
  await expect(details.getByRole("grid", { name: "Which videos?" })).toBeVisible();
  // One for all is the line's profile: the pane has no profile, quality or folder of its own.
  await expect(details.getByRole("button", { name: "One for all of them" })).toBeVisible();
  await expect(details.getByRole("button", { name: "A different profile for some" })).toBeVisible();
  await expect(details.getByRole("button", { name: /^Profile: / })).toHaveCount(0);
  await expect(details.getByRole("button", { name: "These downloads' choices" })).toHaveCount(0);
  await expect(details.getByRole("combobox", { name: "Highest quality" })).toHaveCount(0);
  // The line stays, and its change reaches every video the pane's Download starts. The change
  // moves the list's task on, and until the window has the task as the last change left it, the
  // pane's Download waits, even once the line's own writes have landed: it would answer the
  // task the core has moved past, and be refused. Here the window has it as the first change
  // left it only once the second is written.
  const taskAt = (revision: string) =>
    core.holdRecord((r: any) => r._tag === "task" && r.revision === revision);
  const [first, second] = [taskAt("1"), taskAt("2")];
  const picker = await openPicker(page);
  await picker.getByRole("button", { name: /^Highest quality(?!:)/ }).click();
  await picker.getByRole("radio", { name: "720p", exact: true }).click();
  await expect.poll(() => first.asked).toBeGreaterThan(0);
  await picker
    .locator("button[aria-expanded]")
    .filter({ hasText: /^Subtitles/ })
    .click();
  await picker.getByRole("checkbox", { name: "German", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(
    settingsLine(page).getByRole("button", {
      name: "Highest quality: Up to 720p, changed for this download",
    }),
  ).toBeVisible();
  await expect(
    settingsLine(page).getByRole("button", { name: /^Subtitles: .*German/ }),
  ).toBeVisible();
  await expect(settingsLine(page)).toHaveAttribute("aria-busy", "false");
  const download = details.getByRole("button", { name: "Download 5 videos" });
  await expect.poll(() => second.asked).toBeGreaterThan(0);
  first.release();
  // The window draws what it was sent.
  await page.evaluate(
    () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
  );
  await expect(download).toBeDisabled();
  second.release();
  await download.and(page.getByRole("button", { disabled: false })).click();
  await expect(
    page.locator("[role=row][data-key^='list:']").filter({ hasText: "Fixture playlist" }),
  ).toContainText(/5 videos · Finished/);
  // Each video it started resolves the line's height and language.
  const picked = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records
          .filter((t: any) => t.origin.length > 0)
          .map((t: any) => [
            t.resolved["quality.height"]?.value,
            t.resolved["subtitles.languages"]?.value,
          ]);
      }),
    ),
  );
  expect(picked).toEqual(Array.from({ length: 5 }, () => [720, ["de"]]));
});
