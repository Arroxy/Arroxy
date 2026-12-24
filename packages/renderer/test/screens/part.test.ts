// "Part to download" in a download's question, on a real core, for the
// `part-picker` scenario's four videos: the course, 3:22:50 in 19
// chapters, the first "Introduction" and the rest numbered 01 to 18 in
// their titles (02 "Levels & Sub Levels" from 37:19, 04 from 1:02:01 to
// 1:25:53, 05 "Nanite" from 1:25:53 to 1:30:54), pasted with `?t=232`;
// the talk, 42:17 with no chapters; a video whose site gives no length;
// and a clip, whose link names 1:30 to 1:45 of a 12:00 stream.
// "Recorded" is the task's own layer after Download.
// Shows: details.
import type { Browser, Locator, Page } from "playwright";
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

const titles = {
  course: "Unreal Engine 5 for Beginners: full course",
  talk: "A talk with no chapters",
  nolength: "A video whose length its site doesn't say",
  clip: "A clip of a stream",
} as const;
type Which = keyof typeof titles;

/** The task's own layer for one of the scenario's videos, as a user's agent reads it, those an interactive add accepted left in. */
const recorded = (data: string, which: Which) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const found = (yield* s.call("find", { of: { _tag: "task", where: {} } } as never)) as {
          readonly records: ReadonlyArray<{
            readonly input: { readonly url?: string };
            readonly spec: { readonly choices: Readonly<Record<string, unknown>> };
          }>;
        };
        return found.records.find((t) => t.input.url?.includes(`/item/${which}`))!.spec.choices;
      }),
    ),
  );

/** Opens the question of one of the scenario's videos in the side pane, and its part picker. */
async function partOf(page: Page, which: Which) {
  const details = await openDetails(
    page,
    page.locator("[role=row][data-key]").filter({ hasText: titles[which] }),
  );
  const part = details.getByRole("region", { name: /^Part to download/ });
  await expect(part).toBeVisible();
  return { details, part };
}
const summaryOf = (part: Locator) => part.getByRole("status");
const optionOf = (part: Locator, n: string) =>
  part.getByRole("option").filter({ has: part.page().locator(`span:text-is("${n}")`) });
const tickOf = (part: Locator, n: string) => optionOf(part, n).locator("[data-tick]");
const startField = (part: Locator) => part.getByRole("textbox", { name: "Start" });
const endField = (part: Locator) => part.getByRole("textbox", { name: "End" });
const downloadOf = (details: Locator) =>
  details.getByRole("button", { name: "Download", exact: true });
async function download(details: Locator) {
  await downloadOf(details).click();
  await expect(details).toBeHidden();
}

test("ticking a chapter and then one further away takes every chapter between, which the summary names and Download records, the cut left as the layers give it", async () => {
  const { page, scenario, a11y } = await journey(browser, "part-picker");
  const { details, part } = await partOf(page, "course");
  await expect(part).toContainText("Whole video · 3:22:50 · 19 chapters");
  await part.getByRole("button", { name: "Pick a part…" }).click();
  await expect(summaryOf(part)).toHaveText("Whole video · 3:22:50");
  // The timeline says how to use it, and the chapters' own hint is its own.
  await expect(part).toContainText(
    "Click a chapter, drag across chapters for several, or drag the part's edges to any second (they stick to chapter edges).",
  );
  await expect(part).not.toContainText("Drag across the bar to mark a part");
  await tickOf(part, "02").click();
  await expect(summaryOf(part)).toHaveText(
    /^Chapter “Levels & Sub Levels” · 37:19 to 48:07 · 10:48 of 3:22:50/,
  );
  await tickOf(part, "04").click();
  await expect(summaryOf(part)).toHaveText(
    /^Chapters 02 to 04 · 37:19 to 1:25:53 · 48:34 of 3:22:50 · about \S+ [kMG]B$/,
  );
  await expect(part.getByRole("option", { selected: true })).toHaveCount(3);
  await expect(startField(part)).toHaveValue("37:19");
  await expect(endField(part)).toHaveValue("1:25:53");
  await a11y("a run of chapters picked");
  // Ticking the run's last chapter again shrinks the run to end before it.
  await tickOf(part, "04").click();
  await expect(summaryOf(part)).toHaveText(/^Chapters 02 to 03 · 37:19 to 1:02:01 /);
  await tickOf(part, "04").click();
  await download(details);
  const choices = await recorded(scenario.data, "course");
  expect(choices["section.range"]).toEqual({ from: 2_239_000, to: 5_153_000 });
  expect(choices["cut"]).toBe("accepted");
});
