// "Pick formats and files…" on a real core, for the fixture's many-dubbed
// video: seven sound languages in the site's order Korean (AI-dubbed),
// English (the original), German, Spanish, French, Hindi and Japanese, each
// in Opus 251/250/249, AAC 140 and 139 (at 22.05 kHz, English's mono) and a
// streamed copy with no codec; English and German with Stable volume twins
// of 251 and 140, English with a 5.1 AAC at 384 kbit/s; twelve subtitle
// tracks by people, automatic English and a machine-translated French. What
// the picker shows is what the question's answer sends, as the core plans
// it; "recorded" is the task's own layer after Download.
// Shows: choices, details.
import type { Browser, Locator } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails } from "./journey.ts";
import { openAll, rowOf } from "./rows.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Pick = { readonly part: string; readonly format?: string };
type Found = ReadonlyArray<{
  readonly ref: { readonly id?: string };
  readonly builtIn?: string;
  readonly name?: string;
  readonly layer?: Readonly<Record<string, { readonly value?: unknown }>>;
  readonly spec: { readonly name?: string; readonly choices: Readonly<Record<string, unknown>> };
}>;
// The scenario's records of one kind, and the core's plan of the one download, as a user's agent reads them.
const read = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const find = (tag: string) =>
          s.call("find", { of: { _tag: tag, where: {} } } as never) as Effect.Effect<{
            readonly records: Found;
          }>;
        const task = (yield* find("task")).records[0]!;
        const profiles = (yield* find("profile")).records;
        const planned = (yield* s.call("plan", {
          of: { _tag: "edit", batch: [{ ref: { _tag: "task", id: task.ref.id }, patch: {} }] },
        } as never)) as {
          readonly planned: ReadonlyArray<{ readonly picks?: ReadonlyArray<Pick> }>;
        };
        return { task, profiles, picks: planned.planned[0]?.picks ?? [] };
      }),
    ),
  );
/** The choices the task's own layer recorded, those an interactive add accepted left out. */
const recorded = (choices: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(choices).filter(([k, v]) => k !== "*" && v !== "accepted" && v !== "ask"),
  );

// A section of the picker: a part's formats are a group named by the part,
// the subtitle tracks a region of their own.
const regionOf = (details: Locator, name: string) =>
  details.getByRole(name === "Subtitle tracks" ? "region" : "group", { name, exact: true });
const subtitleBox = (details: Locator, name: string) =>
  regionOf(details, "Subtitle tracks").getByRole("checkbox", { name, exact: true });
// What Download makes, as the footer says it beside Download.
const picked = (details: Locator) => details.locator("footer [aria-live=polite]");
const editorOf = (details: Locator) =>
  details.getByRole("region", { name: /^This download's choices/ });
async function download(details: Locator) {
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
}

/** The banner that speaks for every change the answer makes. */
const banner = (details: Locator) =>
  details
    .getByRole("status")
    .filter({ hasText: /^\d+ changes?, only for this download:/ })
    .locator("span")
    .first();

test("ticking automatic English and German by people takes exactly those two, the first tick putting them in files and never inside the video, both places on recorded with the format, and the side pane says the tracks set the subtitle rows", async () => {
  const { page, scenario, a11y } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  const subtitles = regionOf(details, "Subtitle tracks");
  await subtitles.getByRole("checkbox", { name: "English Automatic" }).click();
  const put = subtitles.getByRole("group", { name: "Put them" });
  await expect(put.getByRole("checkbox", { name: "As files" })).toBeChecked();
  await expect(put.getByRole("checkbox", { name: "Inside the video" })).not.toBeChecked();
  // The only place on stays on while tracks are ticked.
  await expect(put.getByRole("checkbox", { name: "As files" })).toBeDisabled();
  await subtitleBox(details, "German").click();
  await put.getByRole("checkbox", { name: "Inside the video" }).click();
  await expect(
    subtitles.getByRole("group", { name: "Where" }).getByRole("button", { name: "Beside it" }),
  ).toHaveAttribute("aria-pressed", "true");
  await subtitles.getByRole("group", { name: "As" }).getByRole("button", { name: "VTT" }).click();
  await expect(subtitles.getByRole("heading")).toHaveText("Subtitles · 2 picked");
  await expect(picked(details)).toHaveText(
    /^1080p VP9, 1 sound track \(AAC\), 2 subtitles inside and as VTT · /,
  );
  const editor = editorOf(details);
  await openAll(editor);
  await expect(rowOf(editor, "Subtitles").locator("[data-control]")).toHaveText(
    /^English and German/,
  );
  await expect(editor.getByRole("combobox", { name: "Who made the subtitles" })).toHaveText(
    /^People and automatic/,
  );
  for (const row of ["Subtitles", "Who made the subtitles"])
    await expect(rowOf(editor, row)).toContainText(
      "Exactly the subtitle tracks picked in the formats above",
    );
  for (const row of ["Subtitles inside the video file", "Subtitles as separate files"])
    await expect(rowOf(editor, row)).toContainText("Picked in the formats above");
  await expect(banner(details)).toHaveText(
    /^5 changes, only for this download: (?=.*Subtitles inside the video file)(?=.*Subtitles as separate files)(?=.*Subtitle format)(?=.*Subtitles(,| and|$))(?=.*Who made the subtitles)/,
  );
  await a11y("subtitle tracks ticked in the picker");
  await download(details);
  const { task, picks } = await read(scenario.data);
  expect(recorded(task.spec.choices)).toMatchObject({
    "embed.subtitles": true,
    "extras.subtitles": true,
    "subtitles.format": "vtt",
    "subtitles.tracks": ["subtitle:en-x-auto", "subtitle:de"],
  });
  const subs = picks.filter((p) => p.part.startsWith("subtitle:"));
  expect(subs.map((p) => p.part).toSorted()).toEqual(["subtitle:de", "subtitle:en-x-auto"]);
});
