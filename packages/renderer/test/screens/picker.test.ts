// "Pick formats and files…" on a real core, for the fixture's many-dubbed
// video: seven sound languages in the site's order Korean (AI-dubbed),
// English (the original), German, Spanish, French, Hindi and Japanese, each
// in Opus 251/250/249, AAC 140 and 139 (at 22.05 kHz, English's mono) and a
// streamed copy with no codec; English and German with Stable volume twins
// of 251 and 140, English with a 5.1 AAC at 384 kbit/s; twelve subtitle
// tracks by people, automatic English and a machine-translated French. What
// the picker shows is what the question's answer sends, as the core plans
// it; "recorded" is the task's own layer after Download.
// Shows: choices, details, done.
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, pasteLinks, pasteRow, routeCore } from "./journey.ts";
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
/**
 * A journey whose one download is the many-dubbed video's question, added
 * as the user's agent adds it under a new profile of theirs that sets
 * `choices`.
 */
async function dubbedUnder(
  name: string,
  choices: Readonly<Record<string, unknown>>,
  asks: Readonly<Record<string, unknown>> = { "*": "ask" },
) {
  const j = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(j.scenario.data, "cli");
        const made = (yield* s.call("edit", {
          batch: [{ ref: { _tag: "profile" }, patch: { name, choices } }],
        } as never)) as {
          readonly results: ReadonlyArray<{ readonly created?: { readonly key?: string } }>;
        };
        const added = (yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/dubbed-many" }],
          choices: asks,
          profile: made.results[0]!.created!.key,
        } as never)) as { readonly tasks: ReadonlyArray<{ readonly ref: unknown }> };
        yield* s.call("wait", { ref: added.tasks[0]!.ref } as never);
      }),
    ),
  );
  return j;
}
/** The core's picks as `part=format`, in its order. */
const picksText = (picks: ReadonlyArray<Pick>) =>
  picks.flatMap((p) => (p.format === undefined ? [] : [`${p.part}=${p.format}`])).join(" ");
/** The choices the task's own layer recorded, those an interactive add accepted left out. */
const recorded = (choices: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(choices).filter(([k, v]) => k !== "*" && v !== "accepted" && v !== "ask"),
  );
/** Exact formats as the format ids they name. */
const formatIds = (v: unknown) =>
  ((v ?? []) as ReadonlyArray<{ readonly format: string }>).map((f) => f.format);

// A section of the picker: a part's formats are a group named by the part,
// the subtitle tracks a region of their own.
const regionOf = (details: Locator, name: string) =>
  details.getByRole(name === "Subtitle tracks" ? "region" : "group", { name, exact: true });
/** The Sound section's grid: one radio group, a tile per format, named by its main words. */
const tile = (details: Locator, main: string) =>
  regionOf(details, "Sound")
    .getByRole("radiogroup", { name: "Sound" })
    .getByRole("radio")
    .filter({ hasText: new RegExp(`^${main.replaceAll("/", "\\/")}`) });
const trigger = (details: Locator) =>
  regionOf(details, "Sound").getByRole("button", { name: /^Sound languages: / });
/** Ticks or unticks sound languages in the menu, which closes after. */
async function tickSound(page: Page, details: Locator, ...names: ReadonlyArray<string>) {
  await trigger(details).click();
  const menu = page.getByRole("group", { name: "Sound languages" });
  for (const n of names) await menu.getByRole("checkbox", { name: new RegExp(`^${n}\\b`) }).click();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}
const subtitleBox = (details: Locator, name: string) =>
  regionOf(details, "Subtitle tracks").getByRole("checkbox", { name, exact: true });
// What Download makes, as the footer says it beside Download.
const picked = (details: Locator) => details.locator("footer [aria-live=polite]");
const failedPlanNote = "Arroxy couldn't check this answer, so it can't offer to save it yet.";
const editorOf = (details: Locator) =>
  details.getByRole("region", { name: /^This download's choices/ });
/** The labels of the ticked boxes among `boxes`' labels, each its words. */
const tickedLabels = (within: Locator) =>
  within.locator("label:has([role=checkbox][aria-checked=true])");
async function download(details: Locator) {
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
}

test("the picker opens on the original sound track in its own codec grid, the streamed copy and the machine translation left out, with nothing changed", async () => {
  const { page, scenario, a11y } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  const sound = regionOf(details, "Sound");
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original");
  await expect(sound.getByText("7 languages", { exact: true })).toBeVisible();
  // Opus, then AAC, each best bitrate first; unusual channels and rates in words.
  await expect(sound.getByRole("radio")).toHaveText([
    /^130 kbit\/s8\.2 kB$/,
    /^66 kbit\/s4\.1 kB$/,
    /^50 kbit\/s3\.1 kB$/,
    /^384 kbit\/s5\.1 · 25 kB$/,
    /^129 kbit\/s8\.2 kB$/,
    /^49 kbit\/smono · 22\.05 kHz · 3\.1 kB$/,
  ]);
  await expect(sound).not.toContainText("Streamed");
  const best = tile(details, "384 kbit/s");
  await expect(best).toBeChecked();
  await expect(best.getByRole("img", { name: "Suggested by your profile" })).toBeVisible();
  const subtitles = regionOf(details, "Subtitle tracks");
  await expect(subtitles.getByRole("heading")).toHaveText("Subtitles · Off");
  await expect(subtitles.getByText("By people (12)")).toBeVisible();
  await expect(subtitles.getByText("Automatic (1)")).toBeVisible();
  await expect(subtitles.getByRole("checkbox")).toHaveCount(13);
  await expect(subtitles.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(picked(details)).toHaveText("1080p VP9, 1 sound track (AAC) · 74 kB");
  await a11y("the picker open on a dubbed video");
  const { task, picks } = await read(scenario.data);
  expect(recorded(task.spec.choices)).toEqual({});
  expect(picksText(picks)).toBe("picture=1080-vp9 sound:en=380-en");
});

test("Video codec opens the Picture section as buttons, AV1 offers its Convert box and says what the file will be, the grid then shows the AV1 file at each height, converted where the site has none, the choices list holds neither, and a converted card's source downloads", async () => {
  const { page, scenario, a11y } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  const picture = regionOf(details, "Picture");
  const codec = picture.getByRole("group", { name: "Video codec" });
  await expect(codec.getByRole("button")).toHaveText(["Best", "AV1", "VP9", "H.264", "H.265"]);
  await expect(codec.getByRole("button", { name: "Best", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(picture).toContainText("Nothing is converted.");
  const box = picture.getByRole("checkbox", {
    name: "Convert to AV1 when the site doesn't have it",
  });
  await expect(box).toHaveCount(0);
  await codec.getByRole("button", { name: "AV1", exact: true }).click();
  await box.click();
  await expect(box).toBeChecked();
  await expect(picture).toContainText("Every file ends up in AV1");
  // The file the user gets: AV1 at every height, converted from H.264 where the site has no AV1.
  await expect(picture.getByRole("columnheader")).toHaveText(["SDR"]);
  const converted = picture.getByRole("radio").filter({ hasText: "from H.264, converted" });
  await expect(converted).toHaveCount(2);
  await expect(converted.first()).toContainText(/^AV1 · ~/);
  await expect(
    picture
      .getByRole("radio")
      .filter({ hasText: /^AV1 · \d/ })
      .first(),
  ).toBeVisible();
  // VP9 is no codec Convert makes: no box.
  await codec.getByRole("button", { name: "VP9", exact: true }).click();
  await expect(picture.getByRole("checkbox", { name: /^Convert to VP9/ })).toHaveCount(0);
  await codec.getByRole("button", { name: "AV1", exact: true }).click();
  await expect(box).toBeChecked();
  const editor = editorOf(details);
  await openAll(editor);
  await expect(rowOf(editor, "Video codec")).toHaveCount(0);
  await expect(rowOf(editor, "Convert when the site doesn't have it")).toHaveCount(0);
  await a11y("the picker's video codec with Convert ticked");
  // A converted card picked: its source, the H.264 stream, is what downloads.
  await picture.getByRole("radio").filter({ hasText: "from H.264, converted" }).first().click();
  await download(details);
  const { task } = await read(scenario.data);
  expect(task.spec.choices).toMatchObject({ "quality.codec": "av1", "convert.missing": true });
  expect(formatIds(task.spec.choices["quality.formats"])).toHaveLength(1);
});

/** The banner that speaks for every change the answer makes. */
const banner = (details: Locator) =>
  details
    .getByRole("status")
    .filter({ hasText: /^\d+ changes?, only for this download:/ })
    .locator("span")
    .first();

test("German and Spanish ticked with Opus 130 and Stable volume picked give each its levelled copy where it has one, the same codec at the nearest bitrate, and the side pane says the formats set the sound tracks; the download records those formats and their languages as its sound tracks", async () => {
  const { page, scenario } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  await tickSound(page, details, "German", "Spanish");
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original + 2");
  await tile(details, "130 kbit/s").click();
  await expect(tile(details, "130 kbit/s")).toBeChecked();
  await expect(regionOf(details, "Sound")).toContainText(
    "Shown: English. The others get the same codec at the nearest bitrate: German 127, Spanish 129.",
  );
  await regionOf(details, "Sound")
    .getByRole("switch", { name: /^Stable volume/ })
    .click();
  await expect(regionOf(details, "Sound")).toContainText("German 125");
  await expect(picked(details)).toHaveText(
    "1080p VP9, 3 sound tracks (Opus, stable volume) · 74 kB",
  );
  const editor = editorOf(details);
  await openAll(editor);
  await expect(rowOf(editor, "Highest quality")).toContainText(
    "Overridden by the formats you picked",
  );
  await expect(editor.getByRole("combobox", { name: "Sound tracks" })).toHaveText(
    /^English, German, and Spanish/,
  );
  await expect(rowOf(editor, "Sound tracks")).toContainText("Picked in the formats above");
  await expect(banner(details)).toHaveText("1 change, only for this download: Sound tracks");
  await download(details);
  const { task, picks } = await read(scenario.data);
  expect(formatIds(task.spec.choices["quality.formats"])).toEqual([
    "1080-vp9",
    "251-drc-en",
    "251-drc-de",
    "251-es",
  ]);
  // Its choices say which tracks it takes, not the language rule.
  expect(recorded(task.spec.choices)["soundTracks"]).toEqual({
    _tag: "selected",
    languages: ["en", "de", "es"],
  });
  expect(picksText(picks)).toBe(
    "picture=1080-vp9 sound:en=251-drc-en sound:de=251-drc-de sound:es=251-es",
  );
});

test("a failed plan leaves no row the formats picked set to the value or the note of the answer before", async () => {
  const { page } = await journey(browser, "dubbed-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  await tickSound(page, details, "German", "Spanish");
  await tile(details, "130 kbit/s").click();
  const editor = editorOf(details);
  await openAll(editor);
  const soundRow = editor.getByRole("combobox", { name: "Sound tracks" });
  await expect(soundRow).toHaveText(/^English, German, and Spanish/);
  await expect(rowOf(editor, "Sound tracks")).toContainText("Picked in the formats above");
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await tickSound(page, details, "Hindi");
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  // The row reads the layer, as it does with no plan, and claims nothing of the picks.
  await expect(soundRow).toHaveText(/^Your language, else the original/);
  await expect(rowOf(editor, "Sound tracks")).not.toContainText("Picked in the formats above");
  // The next pick's plan is on its way: the plan before the failure doesn't come back, with its
  // offers to save an answer that isn't this one.
  refusal.lift();
  const plans = core.hold((sent) => sent.startsWith('{"method":"plan"'));
  await tickSound(page, details, "French");
  await expect.poll(() => plans.asked).toBeGreaterThan(0);
  await expect(soundRow).toHaveText(/^Your language, else the original/);
  await expect(banner(details)).toHaveCount(0);
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  plans.release();
  await expect(details.getByText(failedPlanNote)).toHaveCount(0);
  await expect(soundRow).not.toHaveText(/^Your language, else the original/);
});

test("unticking the original for German takes German alone, the codec it was given kept, and the last language left can't be unticked", async () => {
  const { page, scenario } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  await tickSound(page, details, "German", "English");
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: German");
  await expect(picked(details)).toHaveText("1080p VP9, 1 sound track (AAC) · 57 kB");
  await trigger(details).click();
  await expect(
    page.getByRole("group", { name: "Sound languages" }).getByRole("checkbox", { name: "German" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await download(details);
  const { task, picks } = await read(scenario.data);
  expect(formatIds(task.spec.choices["quality.formats"])).toEqual(["1080-vp9", "140-de"]);
  expect(picksText(picks)).toBe("picture=1080-vp9 sound:de=140-de");
});

test("under a profile taking German and French, the picker opens on them, and ticks changed for this download leave the profile as it was", async () => {
  const { page, scenario } = await dubbedUnder("German and French", {
    soundTracks: { _tag: "selected", languages: ["de", "fr"] },
  });
  const details = await openDetails(page);
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: German + 1");
  await expect(picked(details)).toHaveText("1080p VP9, 2 sound tracks (AAC) · 66 kB");
  await tickSound(page, details, "Spanish", "French");
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: German + 1");
  await download(details);
  const { task, picks, profiles } = await read(scenario.data);
  expect(formatIds(task.spec.choices["quality.formats"])).toEqual(["1080-vp9", "140-de", "140-es"]);
  expect(picksText(picks)).toBe("picture=1080-vp9 sound:de=140-de sound:es=140-es");
  expect(profiles.find((r) => r.spec.name === "German and French")!.layer).toMatchObject({
    soundTracks: { value: { _tag: "selected", languages: ["de", "fr"] } },
  });
});

test("under a profile taking every sound track, the picker opens on all seven, and unticking the AI dub takes the other six", async () => {
  const { page, scenario } = await dubbedUnder("Every language", { soundTracks: { _tag: "all" } });
  const details = await openDetails(page);
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original + 6");
  await expect(picked(details)).toHaveText(/^1080p VP9, 7 sound tracks \(AAC\) · /);
  await trigger(details).click();
  await expect(page.getByRole("group", { name: "Sound languages" }).locator("label")).toHaveText([
    /^English\s*Original$/,
    "German",
    "Spanish",
    "French",
    "Hindi",
    "Japanese",
    /^Korean\s*AI-dubbed$/,
  ]);
  await page.keyboard.press("Escape");
  await tickSound(page, details, "Korean");
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original + 5");
  await download(details);
  const { picks } = await read(scenario.data);
  const sounds = picks.filter((p) => p.part.startsWith("sound:")).map((p) => p.part);
  expect(sounds.toSorted()).toEqual([
    "sound:de",
    "sound:en",
    "sound:es",
    "sound:fr",
    "sound:hi",
    "sound:ja",
  ]);
});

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

/** Adds the many-dubbed video as the user's agent does, with `choices`, and waits for it to end. */
const addDubbed = (data: string, choices: Readonly<Record<string, unknown>>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const added = (yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/dubbed-many" }],
          choices,
        } as never)) as { readonly tasks: ReadonlyArray<{ readonly ref: unknown }> };
        yield* s.call("wait", { ref: added.tasks[0]!.ref } as never);
      }),
    ),
  );

// Bug: the editor stopped, taking the pane with it, as its Subtitles row worded the tracks as
// languages.
test("a download with exact subtitle tracks picked opens its choices to change, its Subtitles row saying that tracks are picked", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  // A track the site doesn't have, so the download stays in Downloads, failed.
  await addDubbed(scenario.data, { kind: "subtitles", "subtitles.tracks": ["subtitle:nl"] });
  const details = await openDetails(page);
  await details.getByRole("tab", { name: "Choices" }).click();
  await details.getByRole("button", { name: "Change for this download…" }).click();
  await expect(rowOf(details, "Subtitles").locator("[data-control]")).toHaveText(
    /^The tracks picked/,
  );
});

test("a download's Choices name its exact subtitle tracks by language and who made them, where the language rule's row was", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await addDubbed(scenario.data, {
    kind: "subtitles",
    "subtitles.tracks": ["subtitle:en-x-auto", "subtitle:de"],
  });
  // Finished, it is in Done.
  await page.getByRole("navigation").getByRole("button", { name: /^Done/ }).click();
  await page
    .getByRole("grid", { name: "Done" })
    .getByRole("row")
    .filter({ hasText: /dubbed/i })
    .click();
  const details = page.getByRole("complementary", { name: /^Download details/ });
  await details.getByRole("tab", { name: "Choices" }).click();
  const row = details.getByRole("tabpanel").locator("dl > div", { hasText: /^Subtitle tracks/ });
  await expect(row).toContainText("English made automatically and German by people");
  await expect(
    details.getByRole("tabpanel").locator("dl > div", { hasText: /^Subtitles(?! )/ }),
  ).toHaveCount(0);
});

test("a download whose picked subtitle tracks are all gone fails naming them, and Pick the subtitles again asks them in the Subtitles picker, people's and automatic ones by their languages, the ones ticked its answer", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await addDubbed(scenario.data, { kind: "subtitles", "subtitles.tracks": ["subtitle:nl"] });
  const details = await openDetails(page);
  await expect(details).toContainText(
    "The subtitle tracks you picked are gone at the site: Dutch by people",
  );
  await details.getByRole("button", { name: "Pick the subtitles again" }).click();
  const subtitles = regionOf(details, "Subtitle tracks");
  await expect(subtitles.getByRole("group", { name: /^By people/ })).toContainText("German");
  await expect(subtitles.getByRole("group", { name: /^Automatic/ })).toContainText("English");
  await expect(details.getByRole("radio")).toHaveCount(0);
  // Subtitles only go nowhere but files, so the track the core's plan takes by the languages
  // starts ticked, as under a subtitles only profile.
  await expect(tickedLabels(subtitles.getByRole("group", { name: /^By people/ }))).toHaveText([
    "English",
  ]);
  await subtitleBox(details, "German").click();
  await download(details);
  const { task } = await read(scenario.data);
  expect(recorded(task.spec.choices)).toMatchObject({
    "subtitles.tracks": ["subtitle:en", "subtitle:de"],
  });
});

test("under a profile taking English and German subtitles inside and as files, those are ticked with both places on, and tracks changed for this download leave the profile as it was", async () => {
  const { page, scenario } = await dubbedUnder("English and German subtitles", {
    "subtitles.languages": ["en", "de"],
    "subtitles.sources": "uploaded_first",
    "embed.subtitles": true,
    "extras.subtitles": true,
  });
  const details = await openDetails(page);
  const subtitles = regionOf(details, "Subtitle tracks");
  // In the offer's order.
  await expect(tickedLabels(subtitles.getByRole("group", { name: /^By people/ }))).toHaveText([
    "German",
    "English",
  ]);
  const put = subtitles.getByRole("group", { name: "Put them" });
  await expect(put.getByRole("checkbox", { name: "Inside the video" })).toBeChecked();
  await expect(put.getByRole("checkbox", { name: "As files" })).toBeChecked();
  await subtitleBox(details, "French").click();
  await subtitleBox(details, "German").click();
  await put.getByRole("checkbox", { name: "Inside the video" }).click();
  await expect(picked(details)).toHaveText(/, 2 subtitles as SRT · /);
  await download(details);
  const { task, picks, profiles } = await read(scenario.data);
  expect(recorded(task.spec.choices)).toMatchObject({
    "embed.subtitles": false,
    "subtitles.tracks": ["subtitle:en", "subtitle:fr"],
  });
  expect(picks.filter((p) => p.part.startsWith("subtitle:")).map((p) => p.part)).toEqual([
    "subtitle:en",
    "subtitle:fr",
  ]);
  expect(profiles.find((r) => r.spec.name === "English and German subtitles")!.layer).toMatchObject(
    {
      "subtitles.languages": { value: ["en", "de"] },
      "embed.subtitles": { value: true },
    },
  );
});

test("under an audio only profile the picker shows the sound alone", async () => {
  const { page, scenario } = await dubbedUnder("Sound", { kind: "audio" });
  const details = await openDetails(page);
  await expect(regionOf(details, "Sound")).toBeVisible();
  await expect(regionOf(details, "Picture")).toHaveCount(0);
  await expect(regionOf(details, "Subtitle tracks")).toHaveCount(0);
  await expect(picked(details)).toHaveText("1 sound track (AAC) · 25 kB");
  const { picks } = await read(scenario.data);
  expect(picksText(picks)).toBe("sound:en=380-en");
});

/** A journey whose one download is the muxed-only video's question, added with `choices`. */
async function muxedWith(choices: Readonly<Record<string, unknown>>) {
  const j = await journey(browser, "fresh");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(j.scenario.data, "cli");
        const added = (yield* s.call("add", {
          inputs: [{ _tag: "link", url: "http://fixture.test/item/muxed-only" }],
          choices: { "*": "ask", ...choices },
        } as never)) as { readonly tasks: ReadonlyArray<{ readonly ref: unknown }> };
        yield* s.call("wait", { ref: added.tasks[0]!.ref } as never);
      }),
    ),
  );
  return j;
}

test("on a site that serves picture and sound only together, the Sound section says the sound comes with the picture, not that there is none", async () => {
  const details = await openDetails((await muxedWith({})).page);
  const sound = regionOf(details, "Sound");
  await expect(sound).toContainText("The sound comes with the picture.");
  await expect(sound).not.toContainText("No sound");
});

test("on a site that serves picture and sound only together, under audio only the Sound section says neither that the sound comes with a picture nor that there is none", async () => {
  const details = await openDetails((await muxedWith({ kind: "audio" })).page);
  await expect(picked(details)).toContainText("1 sound track");
  const sound = regionOf(details, "Sound");
  await expect(sound).toBeVisible();
  await expect(sound).not.toContainText("comes with the picture");
  await expect(sound).not.toContainText("No sound");
});

test("under a subtitles only profile the picker shows the subtitles alone, with only their format to choose and no None, and takes exactly the tracks ticked", async () => {
  const { page, scenario } = await dubbedUnder("Subtitles", { kind: "subtitles" });
  const details = await openDetails(page);
  const subtitles = regionOf(details, "Subtitle tracks");
  await expect(regionOf(details, "Sound")).toHaveCount(0);
  await expect(regionOf(details, "Picture")).toHaveCount(0);
  await expect(tickedLabels(subtitles.getByRole("group", { name: /^By people/ }))).toHaveText([
    "English",
  ]);
  await subtitleBox(details, "Japanese").click();
  await subtitles.getByRole("checkbox", { name: "English Automatic" }).click();
  await expect(subtitles.getByRole("group", { name: "As" })).toBeVisible();
  await expect(subtitles.getByRole("group", { name: "Put them" })).toHaveCount(0);
  await expect(subtitles.getByRole("group", { name: "Where" })).toHaveCount(0);
  await expect(subtitles.getByRole("button", { name: "None" })).toHaveCount(0);
  await expect(picked(details)).toHaveText(/^3 subtitles as SRT · /);
  await download(details);
  const { task, picks } = await read(scenario.data);
  expect(recorded(task.spec.choices)["subtitles.tracks"]).toEqual([
    "subtitle:en",
    "subtitle:ja",
    "subtitle:en-x-auto",
  ]);
  expect(picks.map((p) => p.part).toSorted()).toEqual([
    "subtitle:en",
    "subtitle:en-x-auto",
    "subtitle:ja",
  ]);
});

test("a pasted link's Highest quality, reading the format picked for it, keeps the quality picked over that, the format going", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/dubbed-many\nhttp://fixture.test/item/q001");
  await pasteRow(page, "Fixture dubbed video")
    .getByRole("button", { name: /^Choose what to download from / })
    .click();
  const details = page.getByRole("complementary", { name: "Download this video" });
  const picture = regionOf(details, "Picture").getByRole("radio");
  await picture.last().click();
  await expect(picture.last()).toBeChecked();
  const editor = editorOf(details);
  await editor.getByRole("button", { name: /^This download's choices/ }).click();
  const quality = editor.getByRole("combobox", { name: "Highest quality" });
  await expect(quality).toHaveText(/^144p/);
  await quality.click();
  await page.getByRole("option", { name: /^720p/ }).click();
  await expect(
    editor.getByText("Quality changed to 720p, so the formats were picked again"),
  ).toBeVisible();
  await expect(quality).toHaveText(/^720p/);
  await expect(picture.last()).not.toBeChecked();
});

test("720p set in the side pane after ticks picks the picture again but keeps the sound codec, languages and subtitle tracks; Audio only then drops the picture and the subtitles", async () => {
  const { page, scenario } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  await tickSound(page, details, "German");
  await tile(details, "66 kbit/s").click();
  await subtitleBox(details, "English").click();
  await expect(picked(details)).toHaveText(
    /^1080p VP9, 2 sound tracks \(Opus\), 1 subtitle as SRT · /,
  );
  const editor = editorOf(details);
  await openAll(editor);
  await editor.getByRole("combobox", { name: "Highest quality" }).click();
  await page.getByRole("option", { name: /^720p/ }).click();
  await expect(
    editor.getByText("Quality changed to 720p, so the formats were picked again"),
  ).toBeVisible();
  await expect(picked(details)).toHaveText(
    /^720p VP9, 2 sound tracks \(Opus\), 1 subtitle as SRT · /,
  );
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original + 1");
  await expect(tile(details, "66 kbit/s")).toBeChecked();
  await expect(editor.getByRole("combobox", { name: "Sound tracks" })).toHaveText(
    /^English and German/,
  );
  await expect(rowOf(editor, "Subtitles").locator("[data-control]")).toHaveText(/^English/);
  await expect(banner(details)).toHaveText(
    /^\d+ changes, only for this download: (?=.*Highest quality)(?=.*Sound tracks)(?=.*Subtitles as separate files)(?=.*Subtitles(,| and|$))/,
  );
  await rowOf(editor, "What to download").getByRole("combobox").click();
  await page.getByRole("option", { name: /^Audio only/ }).click();
  await expect(regionOf(details, "Picture")).toHaveCount(0);
  await expect(regionOf(details, "Subtitle tracks")).toHaveCount(0);
  await expect(picked(details)).toHaveText(/^2 sound tracks \(Opus\) · /);
  await download(details);
  const { task, picks } = await read(scenario.data);
  const choices = recorded(task.spec.choices);
  expect(choices).toMatchObject({ kind: "audio", "quality.height": 720 });
  expect(formatIds(choices["quality.formats"])).toEqual(["250-en", "250-de"]);
  for (const k of ["subtitles.tracks", "embed.subtitles", "extras.subtitles"])
    expect(choices[k]).toBeUndefined();
  expect(picksText(picks)).toBe("sound:en=250-en sound:de=250-de");
});

test("the footer's line of what Download makes has the core's size for what will be fetched, the subtitle files included, and none while the last pick is planned", async () => {
  const { page, scenario } = await journey(browser, "dubbed-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  await tickSound(page, details, "German", "Hindi");
  await subtitleBox(details, "English").click();
  await expect(picked(details)).toHaveText(/ 1 subtitle as SRT · \d+ kB$/);
  // While the core plans the last pick the line has its words and no size, never the size of
  // the pick before beside them.
  const plans = core.hold((p) => p.includes('"method":"plan"'));
  await subtitleBox(details, "Korean").click();
  await expect(picked(details)).toHaveText(
    /^1080p VP9, 3 sound tracks \(AAC\), 2 subtitles as SRT$/,
  );
  plans.release();
  await expect(picked(details)).toHaveText(
    /^1080p VP9, 3 sound tracks \(AAC\), 2 subtitles as SRT · \d+ kB$/,
  );
  const shown = (await picked(details).innerText()).replace(/^.* · /, "");
  await download(details);
  const size = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(scenario.data, "cli");
        const { task } = yield* Effect.promise(() => read(scenario.data));
        const planned = (yield* s.call("plan", {
          of: { _tag: "edit", batch: [{ ref: { _tag: "task", id: task.ref.id }, patch: {} }] },
        } as never)) as {
          readonly planned: ReadonlyArray<{ readonly size?: { readonly bytes: number } }>;
        };
        return planned.planned[0]!.size!.bytes;
      }),
    ),
  );
  // The picture, three sound tracks and two subtitle files.
  expect(size).toBeGreaterThan(49_152 + 24_576 + 8_192 * 2);
  expect(shown).toBe(`${Math.round(size / 1000)} kB`);
});

test("a change to your defaults leaves the footer's line of what Download makes without a size until the core has planned the answer again", async () => {
  const { page, scenario } = await journey(browser, "dubbed-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  await expect(picked(details)).toHaveText(/^1080p VP9, 1 sound track \(AAC\) · \d+ kB$/);
  const plans = core.hold((p) => p.includes('"method":"plan"'));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        yield* c.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 360 } } }],
        } as never);
      }),
    ),
  );
  await expect(picked(details)).toHaveText(/^1080p VP9, 1 sound track \(AAC\)$/);
  plans.release();
  await expect(picked(details)).toHaveText(/^1080p VP9, 1 sound track \(AAC\) · \d+ kB$/);
});

test("a failed plan leaves no save offer of the answer before, which a press would send, and no count of its changes, with Undo, the footer saying why under what Download makes, and Ask again planning the answer as it stands", async () => {
  const { page } = await journey(browser, "dubbed-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  await tickSound(page, details, "German");
  await expect(banner(details)).toHaveText("1 change, only for this download: Sound tracks");
  await expect(details.getByRole("button", { name: "Make it your default" })).toBeVisible();
  // Hand-written around the refusal's shape (`invalid` with no problems, the contract's own
  // test line): a core that refuses every plan from here on.
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await tickSound(page, details, "Hindi");
  // The offers of the answer before stand in while the next plan is on its way, so none are
  // left only once the failure is drawn.
  await expect(banner(details)).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Make it your default" })).toHaveCount(0);
  await expect(details.getByRole("button", { name: /^Save as new profile/ })).toHaveCount(0);
  // The way back to the profile's own choices doesn't need a plan.
  await expect(details.getByRole("button", { name: "Undo changes" })).toBeVisible();
  // The footer says why there is no offer, under what Download makes, which has no size without a
  // plan; and no count of changes is read from the answer before.
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  await expect(picked(details)).toHaveText(/^1080p VP9, \d sound tracks \(.+\)$/);
  await expect(details.getByText("1 choice changed", { exact: true })).toHaveCount(0);
  await expect(details.getByText("1 changed", { exact: true })).toHaveCount(0);
  // Ask again plans the answer as it stands, and the offers come back with the note gone.
  refusal.lift();
  await details.locator("footer").getByRole("button", { name: "Ask again" }).click();
  await expect(banner(details)).toHaveText("1 change, only for this download: Sound tracks");
  await expect(details.getByText(failedPlanNote)).toHaveCount(0);
});

test("a first change whose plan fails still has Undo changes, which puts the picks back and, the core planning again, takes the footer's note away", async () => {
  const { page } = await journey(browser, "dubbed-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  const sound = trigger(details);
  const before = await sound.innerText();
  await expect(details.getByRole("button", { name: "Undo changes" })).toHaveCount(0);
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await tickSound(page, details, "German");
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  await expect(sound).not.toHaveText(before);
  refusal.lift();
  await details.getByRole("button", { name: "Undo changes" }).click();
  await expect(sound).toHaveText(before);
  await expect(details.getByText(failedPlanNote)).toHaveCount(0);
  await expect(details.getByRole("button", { name: "Undo changes" })).toHaveCount(0);
});

test("Video picked after Audio only hid the Picture section, its plan failing, shows the Picture section again", async () => {
  // The question asks what to download but not the height, so the Picture section isn't a row
  // of the question: what hid it was the plan of the answer before.
  const { page } = await dubbedUnder(
    "Plain",
    { "quality.height": 720 },
    {
      kind: "ask",
      "quality.formats": "ask",
    },
  );
  const core = await routeCore(page);
  const details = await openDetails(page);
  const what = rowOf(editorOf(details), "What to download").getByRole("combobox");
  await what.click();
  await page.getByRole("option", { name: "Audio only", exact: true }).click();
  await expect(regionOf(details, "Picture")).toHaveCount(0);
  core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await what.click();
  await page.getByRole("option", { name: "Video", exact: true }).click();
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  await expect(regionOf(details, "Picture")).toBeVisible();
});

test("under an audio only profile asking only the formats, a failed plan leaves the Picture section out", async () => {
  const { page } = await dubbedUnder(
    "Sound",
    { kind: "audio", "quality.height": 720 },
    { "quality.formats": "ask" },
  );
  const core = await routeCore(page);
  const details = await openDetails(page);
  await expect(regionOf(details, "Sound")).toBeVisible();
  await expect(regionOf(details, "Picture")).toHaveCount(0);
  core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  await tickSound(page, details, "German");
  await expect(details.getByText(failedPlanNote)).toBeVisible();
  await expect(regionOf(details, "Picture")).toHaveCount(0);
});

test("Audio only picked where no layer sets the height leaves the Picture section out, the core picking the sound alone", async () => {
  const { page } = await dubbedUnder("Plain", {}, { kind: "ask", "quality.formats": "ask" });
  const details = await openDetails(page);
  await expect(regionOf(details, "Picture")).toBeVisible();
  await rowOf(editorOf(details), "What to download").getByRole("combobox").click();
  await page.getByRole("option", { name: "Audio only", exact: true }).click();
  await expect(picked(details)).toHaveText("1 sound track (AAC) · 25 kB");
  await expect(regionOf(details, "Picture")).toHaveCount(0);
});

test("under a profile's H.264, a question that asks only for the formats offers Convert to H.264", async () => {
  const { page } = await dubbedUnder(
    "TV",
    { "quality.codec": "h264" },
    { "quality.formats": "ask" },
  );
  const details = await openDetails(page);
  await expect(details.getByRole("checkbox", { name: /^Convert to H\.264/ })).toBeVisible();
});

test("the sound grid is one Tab stop and the arrow keys move the pick between its tiles", async () => {
  const { page } = await journey(browser, "dubbed-question");
  const details = await openDetails(page);
  const grid = regionOf(details, "Sound").getByRole("radiogroup", { name: "Sound" });
  await expect(grid.locator('[role=radio][tabindex="0"]')).toHaveCount(1);
  await grid.getByRole("radio", { checked: true }).focus();
  await page.keyboard.press("ArrowDown");
  const now = grid.getByRole("radio", { checked: true });
  await expect(now).toBeFocused();
  await expect(now).toHaveText(/^129 kbit\/s/);
  await expect(picked(details)).toHaveText(/^1080p VP9, 1 sound track \(AAC\) · 57 kB$/);
});

test("at a phone's width the picker's sections fit the pane, with no sideways scroll", async () => {
  const { page } = await journey(browser, "dubbed-question");
  await subtitleBox(await openDetails(page), "English").click();
  // So narrow, the details cover the queue as a page.
  await page.setViewportSize({ width: 320, height: 720 });
  for (const name of ["Sound", "Subtitle tracks"]) {
    const region = regionOf(page.locator("body"), name);
    await region.scrollIntoViewIfNeeded();
    const over = await region.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over, name).toBeLessThanOrEqual(0);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("a question that asks only for the formats still shows the sound, by what the core plans, and no Convert box where Convert doesn't act", async () => {
  const { page } = await dubbedUnder("Plain", {}, { "quality.formats": "ask" });
  const details = await openDetails(page);
  // The codec is Best, which Convert never makes.
  await expect(regionOf(details, "Picture")).toBeVisible();
  await expect(details.getByRole("checkbox", { name: /^Convert to/ })).toHaveCount(0);
  await expect(trigger(details)).toHaveAccessibleName("Sound languages: English · Original");
  await expect(tile(details, "384 kbit/s")).toBeChecked();
  await expect(regionOf(details, "Subtitle tracks")).toHaveCount(0);
  await tickSound(page, details, "German");
  await expect(picked(details)).toHaveText(/^1080p VP9, 2 sound tracks \(AAC\) · /);
});
