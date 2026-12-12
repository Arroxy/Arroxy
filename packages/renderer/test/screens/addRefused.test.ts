// The clipboard watch's links, and what the core refuses of a paste's
// choices or Download, said in the window's words.
// Shows: queue, settings.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { allChoices, journey, pasteRow, routeCore, usePlainProfile } from "./journey.ts";
import { answer } from "./shell.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("in the app, links the clipboard watch offers go into the link box after what is typed, the ones it already holds left out, a copy made while Settings shows waiting there, and the toast's Undo puts the box back, the toast going once its text changes; nothing is looked up", async () => {
  const { page, a11y } = await journey(browser, "fresh", { shell: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  const file = "http://fixture.test/item/file";
  const playlist = "http://fixture.test/list/playlist";
  await box.fill(file);
  await answer(page, { copy: [file, playlist] });
  await expect(box).toHaveValue(`${file}\n${playlist}`);
  await expect(page.getByText("Link added from clipboard")).toBeVisible();
  await a11y("a copied link added to the link box, with Undo");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(box).toHaveValue(file);
  // A copy that is only what the box holds changes nothing and says nothing.
  await answer(page, { copy: [file] });
  await expect(box).toHaveValue(file);
  await expect(page.getByText("Link added from clipboard")).toHaveCount(0);
  // Offered while another screen shows, it waits, the latest only.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await answer(page, { copy: ["http://fixture.test/item/a"] });
  await answer(page, { copy: ["http://fixture.test/item/b", "http://fixture.test/item/c"] });
  await page.getByRole("button", { name: "Downloads" }).first().click();
  await expect(box).toHaveValue(`${file}\nhttp://fixture.test/item/b\nhttp://fixture.test/item/c`);
  await expect(page.getByText("2 links added from clipboard")).toBeVisible();
  // Typing leaves the toast's Undo with nothing to undo, so the toast goes.
  await box.fill(`${await box.inputValue()}x`);
  await expect(page.getByText("2 links added from clipboard")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  // Leaving and coming back doesn't fill the box again.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("button", { name: "Downloads" }).first().click();
  await expect(box).toHaveValue(`${file}\nhttp://fixture.test/item/b\nhttp://fixture.test/item/cx`);
  // None of it was looked up.
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
});

test("a paste's choice the core refuses goes back, the toast saying why in the window's words, never the core's values for a choice its menu offers", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  await box.press("Enter");
  await expect(pasteRow(page, /subtitled/)).toContainText("Looked up, ready to download");
  const core = await routeCore(page);
  await allChoices(page);
  const height = page.getByRole("combobox", { name: "Highest quality" });
  await expect(height).toHaveText(/Automatic/);
  // Hand-written around the problem the contract's strict decode
  // (`decodeRequest`) gives for a non-number `quality.height` (2026-11-18).
  core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["batch", 0, "patch", "choices", "quality.height"],
        code: "invalid",
        message: "Not a value this core accepts",
        allowed: ["any", "ask", "accepted"],
        expected: [
          { code: "number", message: "?" },
          { code: "null", message: "?" },
        ],
      },
    ],
  });
  await height.click();
  await page.getByRole("option", { name: "720p" }).click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    /^Not saved\s*Not a value this core accepts$/,
  );
  await expect(height).toHaveText(/Automatic/);
});

test("The paste's choices whose Automatic values the core refuses to work out say why, and Ask again asks the core again", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const core = await routeCore(page);
  // The paste's look-up is an add; the plan its choices show is asked after it.
  let added = false;
  // Hand-written, its problem the contract's strict decode's for a
  // non-number `quality.height` (2026-11-18).
  core.refuse(
    (sent) => {
      if (sent.startsWith('{"method":"add"')) added = true;
      return added && sent.startsWith('{"method":"plan"') && sent.includes("subtitled");
    },
    {
      _tag: "invalid",
      message: "Some values aren't ones this core accepts",
      problems: [
        {
          path: ["choices", "quality.height"],
          code: "invalid",
          message: "Not a value this core accepts",
          allowed: ["any", "ask", "accepted"],
          expected: [
            { code: "number", message: "?" },
            { code: "null", message: "?" },
          ],
        },
      ],
    },
  );
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  await box.press("Enter");
  await expect(pasteRow(page, /subtitled/)).toContainText("Looked up, ready to download");
  await allChoices(page);
  const alert = page.getByRole("alert").filter({ hasText: "unset choices" });
  await expect(alert).toHaveText(
    /^Arroxy couldn't work out what your unset choices give, so they read Automatic for now\.\s*Not a value this core accepts\s*Ask again$/,
  );
  await alert.getByRole("button", { name: "Ask again" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Highest quality" })).toHaveText(/Automatic/);
});

test("a paste's Download the core refuses keeps its links, the toast saying why in the window's words with what the choice takes", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/subtitled");
  await box.press("Enter");
  const row = pasteRow(page, /subtitled/);
  await expect(row).toContainText("Looked up, ready to download");
  const core = await routeCore(page);
  await expect(row).toContainText("Looked up, ready to download");
  // Download writes the paste's add. Hand-written, modeled on the core's
  // `invalid` for a folder it doesn't take.
  core.refuse((sent) => sent.startsWith('{"method":"edit"'), {
    _tag: "invalid",
    message: "Some values aren't ones this core accepts",
    problems: [
      {
        path: ["choices", "folder"],
        code: "invalid",
        message: "Not a value this core accepts",
        expected: [{ code: "path", message: "?" }],
      },
    ],
  });
  await row
    .getByRole("button", { name: "Download this video", exact: true, disabled: false })
    .click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    /^Not saved\s*Not a value this core accepts \(takes an absolute path, or one under ~\/\)$/,
  );
  await expect(row).toContainText("Looked up, ready to download");
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
});
