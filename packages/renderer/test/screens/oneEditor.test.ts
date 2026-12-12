// A queued download's question answered in the one choices editor, on a real
// core: each choice it asks is an amber row of "This download's choices",
// filled with the core's suggestion, whose picks wait for Download, while the
// rows it doesn't ask change the download at once.
// Shows: choices, details, profiles, settings.
import type { Browser, Locator, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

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
/** A row of the editor, by its label. */
const rowOf = (editor: Locator, label: string) => editor.locator(`[data-found="${label}"]`);
/** Picks a value in a row's menu; the suggested value's option is also tagged Suggested. */
async function pick(page: Page, editor: Locator, label: string, value: string) {
  await editor.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: new RegExp(`^${value}( Suggested)?$`) }).click();
}
/** Unfolds every folded group of the editor. */
async function unfoldAll(editor: Locator) {
  const folded = editor.locator(":is(h3, h4) button[aria-expanded=false]");
  while ((await folded.count()) > 0) await folded.first().click();
}

test("a download's question shows each choice it asks once, as an amber row of This download's choices, open, with no second Choices list and none open above it, and says how many it asks", async () => {
  const { page, a11y } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await expect(editor.getByRole("button", { name: "This download's choices" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(rowOf(editor, "What to download")).toBeVisible();
  await unfoldAll(editor);
  const labels = await details
    .locator("[data-found]")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-found")));
  expect(labels.length).toBeGreaterThan(20);
  expect(new Set(labels).size).toBe(labels.length);
  await expect(details.getByRole("button", { name: "Choices", exact: true })).toHaveCount(0);
  await expect(details.getByRole("group", { name: /^Choose: / })).toHaveCount(0);
  await expect(rowOf(editor, "Library type")).toBeVisible();
  // Every row the question asks is marked; a choice it doesn't ask, such as the library type, isn't.
  const asked = details.locator("[data-asked]");
  for (const label of [
    "What to download",
    "Highest quality",
    "Sound tracks",
    "File name",
    "Folder",
  ])
    await expect(rowOf(editor, label)).toHaveAttribute("data-asked");
  await expect(rowOf(editor, "Library type")).not.toHaveAttribute("data-asked");
  await expect(asked.first()).toContainText("Asked · suggested:");
  await expect(editor.getByText("Asked: your answer", { exact: true })).toBeVisible();
  // It counts every choice it shows: the rows, and the formats and the part to download, open
  // above. The video codec is the formats picker's own, so it is no choice of its own.
  await expect(rowOf(editor, "Video codec")).toHaveCount(0);
  const rows = await asked.count();
  await expect(details.getByText(/^This download asks \d+ choices\./)).toHaveText(
    `This download asks ${rows + 2} choices. Each is filled with its suggestion: change any, then Download.`,
  );
  await a11y("a download's question in the one editor");
});

test("a question asking several choices shows, pinned above them, how many it asks and how many are changed, and which one the person is on once they enter one, in the order the pane shows them", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  const progress = details.getByRole("progressbar", {
    name: "Where you are in this download's choices",
  });
  await expect(progress).toContainText("26 choices · none changed");
  await unfoldAll(editor);
  // The formats picker and the part to download are open above and come first, then the editor's rows in its order.
  await editor.getByRole("combobox", { name: "What to download" }).focus();
  await expect(progress).toContainText("Choice 3 of 26 · none changed");
  await editor.getByRole("combobox", { name: "Highest quality" }).focus();
  await expect(progress).toContainText("Choice 4 of 26 · none changed");
  await editor.getByRole("combobox", { name: "Highest quality" }).focus();
  await pick(page, editor, "Highest quality", "720p");
  await expect(progress).toContainText("Choice 4 of 26 · 1 changed");
  await pick(page, editor, "Highest quality", "1080p");
  await expect(progress).toContainText("Choice 4 of 26 · none changed");
  // The codec, which the formats picker holds, is no stop of its own, yet its change is counted.
  const codec = details.getByRole("group", { name: "Video codec" });
  await codec.getByRole("button", { name: "H.264", exact: true }).click();
  await expect(progress).toContainText("Choice 1 of 26 · 1 changed");
  await codec.getByRole("button", { name: "Best", exact: true }).click();
  await expect(progress).toContainText("none changed");
});

test("an asked row reads the core's suggestion and says where it comes from", async () => {
  const { page } = await journey(browser, "item-question");
  const editor = editorOf(await openDetails(page));
  await expect(editor.getByRole("combobox", { name: "What to download" })).toHaveText(/^Video/);
  await expect(rowOf(editor, "What to download")).toContainText(
    "Asked · suggested: built into 1080p video",
  );
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^1080p/);
  await expect(rowOf(editor, "Highest quality")).toContainText(
    "Asked · suggested: built into 1080p video",
  );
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
  await pick(page, editor, "Highest quality", "720p");
  await expect(rowOf(editor, "Highest quality")).toContainText(
    "Asked · changed from the suggestion: 1080p",
  );
  await pick(page, editor, "What to download", "Audio only");
  await expect(rowOf(editor, "What to download")).toContainText(
    "Asked · changed from the suggestion: Video",
  );
  // Nothing reached the core yet.
  expect((await task(scenario.data)).spec.choices["quality.height"]).toBeUndefined();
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

test("a failed plan of the answer leaves no row's 'Not used' line of the answer before, every row where it was", async () => {
  const { page } = await journey(browser, "item-question");
  const core = await routeCore(page);
  const details = await openDetails(page);
  const editor = editorOf(details);
  await pick(page, editor, "What to download", "Audio only");
  const height = rowOf(editor, "Highest quality");
  await expect(height).toContainText("Not used for audio only");
  const rows = await editor
    .locator("[data-found]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-found")));
  core.refuse(
    (sent) => sent.startsWith('{"method":"plan"'),
    { _tag: "invalid", message: "gone", problems: [] },
    { always: true },
  );
  // Video again is the suggestion: the answer is the question's own, which the line doesn't fit.
  await pick(page, editor, "What to download", "Video");
  await expect(details.getByText(/couldn't check this answer/)).toBeVisible();
  await expect(height).not.toContainText("Not used for audio only");
  await expect(height).not.toHaveAttribute("data-inactive");
  expect(
    await editor
      .locator("[data-found]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-found"))),
  ).toEqual(rows);
});

test("an asked row put back to its suggestion with Undo counts as no change and sends nothing for it", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await pick(page, editor, "Highest quality", "720p");
  await expect(editor.getByText("1 changed", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Undo the change to Highest quality" }).click();
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^1080p/);
  await expect(rowOf(editor, "Highest quality")).toContainText("Asked · suggested:");
  await expect(editor.getByText(/\d+ changed/)).toHaveCount(0);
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
  await pick(page, editor, "Highest quality", "720p");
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
  await pick(page, editor, "Highest quality", "720p");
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

test("a changed asked row brings one banner under the editor, naming the change from the core's change list with the ways the core offers to keep it, the heading counting it, and Back to the profile puts the suggestion back", async () => {
  const { page } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await pick(page, editor, "Highest quality", "720p");
  const banner = details.getByRole("status").filter({ hasText: "only for this download" });
  await expect(banner).toHaveCount(1);
  await expect(banner).toContainText("1 change, only for this download: Highest quality");
  // 1080p video sets the height itself, so the core offers no Make it your default for it.
  for (const name of ["Back to 1080p video", "Update 1080p video…", "Save as new profile…"])
    await expect(banner.getByRole("button", { name })).toBeVisible();
  await expect(editor.getByText("1 changed", { exact: true })).toBeVisible();
  await banner.getByRole("button", { name: "Back to 1080p video" }).click();
  await expect(editor.getByRole("combobox", { name: "Highest quality" })).toHaveText(/^1080p/);
  await expect(rowOf(editor, "Highest quality")).toContainText(
    "Asked · suggested: built into 1080p video",
  );
  await expect(banner).toHaveCount(0);
});

test("an asked row's change reaches the profile only through Update, confirmed, and the download still records its answer", async () => {
  const { page, scenario } = await journey(browser, "item-question");
  const details = await openDetails(page);
  const editor = editorOf(details);
  await pick(page, editor, "Highest quality", "720p");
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
  await editor.getByRole("button", { name: /^Library/ }).click();
  const row = rowOf(editor, "Library type");
  await expect(row).not.toHaveAttribute("data-asked");
  await pick(page, editor, "Library type", "Music");
  await expect
    .poll(async () => (await task(scenario.data)).spec.choices["libraryType"])
    .toBe("music");
  expect((await task(scenario.data)).state.question).toBeDefined();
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

/** Opens a folded group of the editor shown, a group that sets a choice open already. */
async function unfoldGroup(page: Page, title: string) {
  const fold = page.locator("[data-slot=collapsible-trigger]:visible", { hasText: title }).first();
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
}

// The AI-upscaled row's measures: its label's lines, its menu's width, and whether the menu cuts its value short.
const measure = (row: Locator) =>
  row.evaluate((r) => {
    const label = r.querySelector("span.font-medium")!;
    const menu = r.querySelector("[role=combobox]")!;
    const value = menu.querySelector("[data-slot=select-value]")!;
    const lines =
      label.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(label).lineHeight);
    return {
      lines: Math.round(lines),
      width: Math.round(menu.getBoundingClientRect().width),
      rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      cut: value.scrollWidth > value.clientWidth,
      below: menu.getBoundingClientRect().top >= label.getBoundingClientRect().bottom,
    };
  });

test.each([
  {
    where: "the side pane",
    open: async (page: Page) => {
      await openDetails(page);
      await unfoldGroup(page, "Picture");
    },
  },
  {
    where: "the profile editor",
    open: async (page: Page) => {
      await page.getByRole("button", { name: "Profiles" }).first().click();
      await page
        .getByRole("group", { name: "Profiles" })
        .getByRole("option", { name: /^1080p video/ })
        .click();
      await unfoldGroup(page, "Picture");
    },
  },
  {
    where: "Settings › Downloads",
    open: async (page: Page) => {
      await page.getByRole("button", { name: "Settings" }).first().click();
      await page
        .getByRole("listbox", { name: "Settings sections" })
        .getByRole("option", { name: "Downloads" })
        .click();
      await unfoldGroup(page, "Picture");
    },
  },
])(
  "in $where at 1280 px, a row's menu is 18 rem wide and cuts a long value short, so AI-upscaled pictures keeps its label on one or two lines",
  async ({ open }) => {
    const { page } = await journey(browser, "item-question", { width: 1280, height: 800 });
    await open(page);
    const row = page.locator('[data-found="AI-upscaled pictures"]:visible').first();
    await expect(row).toBeVisible();
    const m = await measure(row);
    expect(m.lines).toBeLessThanOrEqual(2);
    expect(m.width).toBe(18 * m.rem);
    expect(m.cut).toBe(true);
    expect(m.below).toBe(false);
  },
);

test("in an editor under 500 px wide, as a download's details on a narrow window, a row's menu goes under its label", async () => {
  const { page } = await journey(browser, "item-question", { width: 480, height: 800 });
  // So narrow, the details cover the queue as a page.
  await page.locator("[role=row][data-key]").first().click();
  await unfoldGroup(page, "Picture");
  const row = page.locator('[data-found="AI-upscaled pictures"]:visible').first();
  await expect(row).toBeVisible();
  expect((await measure(row)).below).toBe(true);
});
