// A queued download's question answered in the one choices editor, on a real
// core: each choice it asks is a row filled with the core's suggestion, whose
// picks wait for Download, while the rows it doesn't ask change the download
// at once.  What a profile asks stands on top in amber; a question that asks
// everything marks nothing.
// Shows: choices, details, profiles, settings.
import type { Browser, Locator } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, pasteLinks, routeCore, setBuiltInChoices } from "./journey.ts";
import { act, openAll, pick, rowOf, sectionOf } from "./rows.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Found = ReadonlyArray<{
  readonly ref: { readonly id?: string; readonly key?: string };
  readonly spec: { readonly choices: Readonly<Record<string, unknown>> };
  readonly builtIn?: string;
  readonly layer?: Readonly<Record<string, { readonly value?: unknown }>>;
  readonly state: { readonly question?: unknown };
  readonly resolved: Readonly<Record<string, { readonly value?: unknown } | undefined>>;
}>;
// The scenario's records of one kind as the contract gives them, read as a user's agent does.
const records = (data: string, tag: "task" | "add" | "profile") =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(data, "cli");
        const found = (yield* s.call("find", { of: { _tag: tag, where: {} } } as never)) as {
          readonly records: Found;
        };
        return found.records;
      }),
    ),
  );
const task = async (data: string) => (await records(data, "task"))[0]!;
// Built-in 1080p video's values, its own and the user's changes to it.
const builtIn1080 = async (data: string) =>
  (await records(data, "profile")).find((r) => r.builtIn === "1080p")!.layer;

/** The side pane's editor of the download's choices. */
const editorOf = (details: Locator) =>
  details.getByRole("region", { name: /^(This download's|These downloads') choices/ });
/** Picks a value in a row's menu; the suggested value's option is also tagged Suggested. */
const choose = (editor: Locator, label: string, value: string) => pick(rowOf(editor, label), value);

test("a download's question that asks everything shows the pinned choices, then a closed section for each group of the others, none about playlists for one video, each choice shown once and nothing marked as asked, and one line asks to pick a quality", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await expect(rowOf(editor, "What to download")).toBeVisible();
  await expect(editor.locator("[data-choice]")).toHaveCount(4);
  await expect(editor.getByRole("heading", { level: 3 })).toHaveText([
    "Pinned",
    "Basics",
    "Subtitles",
    "Where files go",
    "Picture",
    "Sound",
    "File types",
    "Extras",
    "SponsorBlock",
    "Library",
  ]);
  await openAll(editor);
  // One video: nothing about lists, and "A video that's in a list" only where its link has one.
  for (const label of ["How many", "Title contains", "A video that's in a list", "List folder"])
    await expect(rowOf(editor, label)).toHaveCount(0);
  await expect(rowOf(editor, "Already downloaded")).toBeVisible();
  const labels = await details
    .locator("[data-found]")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-found")));
  expect(labels.length).toBeGreaterThan(20);
  expect(new Set(labels).size).toBe(labels.length);
  await expect(details.getByRole("button", { name: "Choices", exact: true })).toHaveCount(0);
  await expect(details.getByRole("group", { name: /^Choose: / })).toHaveCount(0);
  await expect(rowOf(editor, "Library type")).toBeVisible();
  // It asks all but a few, such as the library type, and no row says so: the person came to choose.
  for (const label of [
    "What to download",
    "Highest quality",
    "Sound tracks",
    "File name pattern",
    "Folder",
  ])
    await expect(rowOf(editor, label)).toHaveAttribute("data-asked");
  await expect(rowOf(editor, "Library type")).not.toHaveAttribute("data-asked");
  await expect(editor.getByText(/\basks?\b|\basked\b/i)).toHaveCount(0);
  // The video codec is the formats picker's own, so it is no row of its own.
  await expect(rowOf(editor, "Video codec")).toHaveCount(0);
  // What to do, never how many choices it holds: every one is filled already.
  await expect(details.getByText("Pick a quality, then Download.", { exact: true })).toBeVisible();
  await expect(details.getByText(/choices?\b.*\bchanged|asks \d+ choices/)).toHaveCount(0);
  await a11y("a download's question in the one editor");
});

test("the editor's search finds a choice in a closed section by another word for it, mistyped; Enter goes to its row, and Escape clears the search, the section closed as it was, and stays in the download", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const editor = editorOf(await openDetails(page));
  const search = editor.getByRole("searchbox", { name: "Search choices" });
  // Nothing the row shows says dubbing.
  await search.fill("dubbign");
  await expect(editor.getByRole("status")).toHaveText("Closest to “dubbign”:");
  await expect(editor.locator("[data-choice]")).toHaveCount(1);
  await a11y("the choices a search found");
  await search.press("Enter");
  await expectFocus(
    page,
    rowOf(editor, "Sound tracks").locator("[data-control]"),
    "Sound tracks, after Enter",
  );
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(rowOf(editor, "What to download")).toBeVisible();
  await expect(sectionOf(editor, "Basics")).toHaveAttribute("aria-expanded", "false");
});

test("an asked row reads the core's suggestion and says whose value it is, as any row does", async () => {
  const { page } = await journey(browser, "item-question");
  const editor = editorOf(await openDetails(page));
  await expect(editor.getByRole("combobox", { name: "What to download" })).toHaveText(/^Video/);
  await expect(rowOf(editor, "What to download")).toContainText("Built in");
  const height = editor.getByRole("combobox", { name: "Highest quality" });
  await expect(height).toHaveText(/^1080p/);
  await expect(height).toHaveAccessibleDescription(/built into 1080p video/i);
  // An answer gives a value: no Automatic or Ask to pick.
  await editor.getByRole("combobox", { name: "Highest quality" }).click();
  await expect(page.getByRole("option", { name: /Automatic|Ask/ })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "1080p Suggested" })).toBeVisible();
});

test("720p and Audio only picked in asked rows wait for Download, the height dimmed as not used for audio only, and land as the download's own, every other asked choice accepted and the profile unchanged; its Choices then leave out the height that does nothing", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const before = await builtIn1080(scenario.data);
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "Highest quality", "720p");
  await expect(rowOf(editor, "Highest quality")).toContainText("This download");
  await choose(editor, "What to download", "Audio only");
  await expect(rowOf(editor, "What to download")).toContainText(
    "Changed from the suggestion: Video",
  );
  // Nothing reached the core yet.
  expect((await task(scenario.data)).spec.choices["quality.height"]).toBeUndefined();
  // An answer that stops some choices from acting still marks none as asked.
  await expect(editor.getByRole("region", { name: /ask/i })).toHaveCount(0);
  // No everyday choice of an audio download: its row is in its section.
  await openAll(editor);
  const height = rowOf(editor, "Highest quality");
  await expect(height).toContainText("Not used for audio only");
  await expect(height).toHaveAttribute("data-inactive", "not_for_kind");
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^720p/);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  const choices = (await task(scenario.data)).spec.choices;
  expect(choices).toMatchObject({
    kind: "audio",
    "quality.height": 720,
    "extras.nfo": "accepted",
    folder: "accepted",
    "names.item": "accepted",
  });
  expect(await builtIn1080(scenario.data)).toEqual(before);
  const again = await openDetails(page);
  await again.getByRole("tab", { name: "Choices" }).click();
  await expect(again.locator("dl > div").filter({ hasText: /^What to download/ })).toContainText(
    "Audio only",
  );
  await expect(again.locator("dl > div").filter({ hasText: /^Highest quality/ })).toHaveCount(0);
});

test("a failed plan of the answer leaves no row's 'Not used' line of the answer before", async () => {
  const { page } = await journey(browser, "item-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "What to download", "Audio only");
  await openAll(editor);
  const height = rowOf(editor, "Highest quality");
  await expect(height).toContainText("Not used for audio only");
  core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  // Video again is the suggestion: the answer is the question's own, which the line doesn't fit.
  await choose(editor, "What to download", "Video");
  await expect(details.getByText(/couldn't check this answer/)).toBeVisible();
  await expect(height).not.toContainText("Not used for audio only");
  await expect(height).not.toHaveAttribute("data-inactive");
});

test("an asked row put back to its suggestion counts as no change and sends nothing for it", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "Highest quality", "720p");
  await expect(
    details.getByRole("status").filter({ hasText: "1 change, only for this download" }),
  ).toBeVisible();
  await act(rowOf(editor, "Highest quality"), "Back to the suggestion");
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^1080p/);
  await expect(rowOf(editor, "Highest quality")).toContainText("Built in");
  await expect(details.getByText(/only for this download/)).toHaveCount(0);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  expect((await task(scenario.data)).spec.choices["quality.height"]).toBe("accepted");
});

test("a format ticked, then another height in its asked row: the tick goes, the pane says so, and none is sent", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  const tick = details.getByRole("radio", { name: "57 kB MP4" });
  await tick.click();
  await expect(tick).toBeChecked();
  await choose(editor, "Highest quality", "720p");
  await expect(tick).not.toBeChecked();
  await expect(
    details.getByText("Quality changed to 720p, so the formats were picked again"),
  ).toBeVisible();
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  const choices = (await task(scenario.data)).spec.choices;
  expect(choices["quality.height"]).toBe(720);
  expect(choices["quality.formats"]).toBe("accepted");
});

test("a height in its asked row, then a format ticked: both stay and are sent, the height's row saying the formats override it", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "Highest quality", "720p");
  const tick = details.getByRole("radio", { name: "57 kB MP4" });
  await tick.click();
  await expect(tick).toBeChecked();
  await expect(rowOf(editor, "Highest quality")).toContainText(
    "Overridden by the formats you picked",
  );
  await expect(details.getByText(/so the formats were picked again/)).toHaveCount(0);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  const choices = (await task(scenario.data)).spec.choices;
  expect(choices["quality.height"]).toBe(720);
  expect(choices["quality.formats"]).not.toBe("accepted");
});

test("a changed asked row brings one banner over the choices, naming the change from the core's change list with the ways the core offers to keep it, and Back to the profile puts the suggestion back", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "Highest quality", "720p");
  const banner = details.getByRole("status").filter({ hasText: "only for this download" });
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText("1 change, only for this download: Highest quality");
  // 1080p video sets the height itself, so the core offers no Make it your default for it.
  for (const name of ["Back to 1080p video", "Update 1080p video…", "Save as new profile…"])
    await expect(banner.getByRole("button", { name })).toBeVisible();
  await banner.getByRole("button", { name: "Back to 1080p video" }).click();
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^1080p/);
  await expect(rowOf(editor, "Highest quality")).toContainText("Built in");
  await expect(banner).toHaveCount(0);
});

test("an asked row's change reaches the profile only through Update, confirmed, and the download still records its answer", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await choose(editor, "Highest quality", "720p");
  expect((await builtIn1080(scenario.data))?.["quality.height"]?.value).toBe(1080);
  await details.getByRole("button", { name: "Update 1080p video…" }).click();
  const dialog = page.getByRole("dialog", { name: "Update 1080p video?" });
  await dialog.getByRole("button", { name: "Update profile" }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await builtIn1080(scenario.data))?.["quality.height"]?.value)
    .toBe(720);
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  const own = (await task(scenario.data)).spec.choices;
  expect(own["kind"]).toBe("accepted");
  expect(["accepted", 720]).toContain(own["quality.height"]);
});

test("Don't download before any answer removes the download and what added it", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  await details.getByRole("button", { name: "More ways to download" }).click();
  await page.getByRole("menuitem", { name: /^Don't download/ }).click();
  await expect(details).toBeHidden();
  await expect.poll(async () => (await records(scenario.data, "task")).length).toBe(0);
  await expect.poll(async () => (await records(scenario.data, "add")).length).toBe(0);
});

test("a row the question doesn't ask changes the download at once, before Download, the question still open", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await openAll(editor);
  const row = rowOf(editor, "Library type");
  await expect(row).not.toHaveAttribute("data-asked");
  await choose(editor, "Library type", "Music");
  await expect
    .poll(async () => (await task(scenario.data)).spec.choices["libraryType"])
    .toBe("music");
  expect((await task(scenario.data)).state.question).toBeDefined();
});

test("what a profile asks stands on top under Your profile asks, over the search, and nowhere else, in the question a pasted link's Download waits on, whose other rows say nothing of being asked; a pick there is sent with its Download", async () => {
  const { page, scenario, a11y } = await journey(browser, "fresh");
  await setBuiltInChoices(scenario.data, "1080p", { "quality.hdr": "ask", folder: "ask" });
  await pasteLinks(page, "http://fixture.test/item/video");
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expect(page.getByText("Waiting for your choices")).toBeVisible();
  const details = await openDetails(page);
  const asks = details.getByRole("region", { name: "Your profile asks" });
  const names = (rows: Locator) =>
    rows
      .locator("[data-choice]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-found")));
  await expect(rowOf(asks, "HDR")).toBeVisible();
  expect(await names(asks)).toEqual(["Folder", "HDR"]);
  // Folder is pinned too, and stands once, on top.
  expect(await names(details.getByRole("region", { name: "Pinned" }))).toEqual([
    "What to download",
    "Highest quality",
    "Subtitles",
  ]);
  const top = async (l: Locator) => (await l.boundingBox())!.y;
  expect(await top(asks)).toBeLessThan(
    await top(details.getByRole("searchbox", { name: "Search choices" })),
  );
  await a11y("what a profile asks, over the choices");
  await choose(asks, "HDR", "Prefer HDR");
  await expect(rowOf(asks, "HDR")).toContainText("This download");
  await expect(rowOf(details, "Highest quality")).toContainText("Built in");
  await details.getByRole("button", { name: "Download", exact: true }).click();
  await expect(details).toBeHidden();
  expect((await task(scenario.data)).spec.choices).toMatchObject({
    "quality.hdr": "prefer",
    "quality.height": "accepted",
  });
});

test("a question with no quality grid, as a list's, says in one line to check its choices, then Download", async () => {
  const { page } = await journey(browser, "list-question");
  const details = await openDetails(page);
  await expect(details.getByRole("heading", { name: /^Which / })).toBeVisible();
  await expect(
    details.getByText("Check the choices, then Download.", { exact: true }),
  ).toBeVisible();
  await expect(details.getByText("Pick a quality, then Download.", { exact: true })).toHaveCount(0);
});

test("a list's question shows its entries open, then These downloads' choices with its asked rows offering the question's own values, and a height answered there is the list task's own, which every kept entry reads", async () => {
  const { page, scenario } = await journey(browser, "list-question");
  const details = await openDetails(page);
  await expect(details.getByRole("heading", { name: /^Which / })).toBeVisible();
  const editor = details.getByRole("region", { name: "These downloads' choices" });
  await expect(rowOf(editor, "Highest quality")).toHaveAttribute("data-asked");
  // The list's sample offers 1080p and no limit, which the question offers.
  await editor.getByRole("combobox", { name: "Highest quality" }).click();
  await expect(page.getByRole("option")).toHaveText([/^1080p\s*Suggested$/, "No limit"]);
  await page.getByRole("option", { name: "No limit" }).click();
  await details
    .getByRole("button", { name: /^Download/, disabled: false })
    .first()
    .click();
  // Answered, the pane goes on to the list's own details.
  await expect(details.getByRole("region", { name: "These downloads' choices" })).toHaveCount(0);
  const list = (await records(scenario.data, "task")).find((t) => t.spec.choices["*"] === "ask")!;
  expect(list.spec.choices["quality.height"]).toBe("any");
  await expect
    .poll(async () => {
      const entries = (await records(scenario.data, "task")).filter(
        (t) => t.ref.id !== list.ref.id,
      );
      return (
        entries.length > 0 && entries.every((t) => t.resolved["quality.height"]?.value === "any")
      );
    })
    .toBe(true);
});
