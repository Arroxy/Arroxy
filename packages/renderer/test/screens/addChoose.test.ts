// A pasted link's Choose first…: its file's name, typed in the side pane.
// Shows: details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { afterAll, beforeAll, test } from "vitest";
import { journey, pasteRow, pasteLinks } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Each download's own file name, as the core reads it.
const fileNames = (data: string): Promise<ReadonlyArray<unknown>> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } });
        return got.records.map((t: any) => t.resolved["fileName"]?.value);
      }),
    ),
  );

test("a pasted video's Choose first… pane has its file's name under the title, Arroxy's until one is typed: a name typed is the file's, a line saying what it is saved as where no file can be called that, and emptied it is Arroxy's again", async () => {
  const { page, a11y, scenario } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/video");
  await expect(pasteRow(page, "Fixture")).toContainText("Looked up, ready to download");
  await page.getByRole("button", { name: "Choose first…", disabled: false }).click();
  const pane = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  const name = pane.getByRole("textbox", { name: "File name", exact: true });
  await expect(name).toHaveValue("Fixture video [video]");
  await expect(name).not.toBeFocused();
  await name.fill("Grandma: 80?");
  await expect(pane).toContainText("Saves as \u2068Grandma_ 80.");
  await expect(pane).toContainText("A file name can't hold everything you typed.");
  await a11y("a typed file name");
  // Its button comes before the way out of the field.
  await name.fill("");
  await name.press("Tab");
  await expect(pane.getByRole("button", { name: "Back to Arroxy's name" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(name).toHaveValue("Fixture video [video]");
  await name.fill("Grandma's birthday");
  await expect(pane).not.toContainText("Saves as");
  await pane
    .getByRole("button", { name: /^Download/ })
    .first()
    .click();
  // Answered: the question and its field go.
  await expect(name).toHaveCount(0);
  expect(await fileNames(scenario.data)).toEqual([{ text: "Grandma's birthday" }]);
});
