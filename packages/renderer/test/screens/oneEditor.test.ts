// A queued download's question answered in the one choices editor, on a real
// core: each choice it asks is a row filled with the core's suggestion, whose
// picks wait for Download, while the rows it doesn't ask change the download
// at once.  What a profile asks stands on top in amber; a question that asks
// everything marks nothing.
// Shows: choices, details.
import type { Browser, Locator } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, openDetails } from "./journey.ts";
import { openAll, pick, rowOf } from "./rows.ts";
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
/** Picks a value in a row's menu; the suggested value's option is also tagged Suggested. */
const choose = (editor: Locator, label: string, value: string) => pick(rowOf(editor, label), value);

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
