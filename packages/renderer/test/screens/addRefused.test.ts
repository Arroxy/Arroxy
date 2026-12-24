// The clipboard watch's links, and what the core refuses of a paste's
// choices or Download, said in the window's words.
// Shows: queue, settings.
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import {
  allChoices,
  journey,
  pasteRow,
  routeCore,
  usePlainProfile,
  pasteLinks,
} from "./journey.ts";
import { openAll, pick, rowOf } from "./rows.ts";
import { answer } from "./shell.ts";
import { expect, launch, SOON_MS } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

test("in the app, a link the clipboard watch offers goes into a link box with no link of its own, after what is typed, one copied while Settings shows waiting there, and the toast's Undo puts the box back, the toast going once its text changes; nothing is looked up", async () => {
  const { page, a11y } = await journey(browser, "fresh", { shell: true });
  const box = page.getByRole("textbox", { name: "Links to download" });
  const file = "http://fixture.test/item/file";
  await box.fill("for the trip");
  await answer(page, { copy: [file] });
  await expect(box).toHaveValue(`for the trip\n${file}`);
  const toast = page.getByText("Link added from clipboard");
  await expect(toast).toBeVisible();
  await a11y("a copied link added to the link box, with Undo");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(box).toHaveValue("for the trip");
  await expect(toast).toHaveCount(0, { timeout: SOON_MS });
  // Offered while another screen shows, it waits.
  await box.fill("");
  await page.getByRole("button", { name: "Settings" }).first().click();
  await answer(page, { copy: ["http://fixture.test/item/b"] });
  await page.getByRole("button", { name: "Downloads" }).first().click();
  await expect(box).toHaveValue("http://fixture.test/item/b");
  await expect(toast).toBeVisible();
  // Typing leaves the toast's Undo with nothing to undo, so the toast goes.
  await box.fill(`${await box.inputValue()}x`);
  await expect(toast).toHaveCount(0, { timeout: SOON_MS });
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: SOON_MS });
  // Leaving and coming back doesn't fill the box again.
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("button", { name: "Downloads" }).first().click();
  await expect(box).toHaveValue("http://fixture.test/item/bx");
  // None of it was looked up.
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
});

test("a paste's choice the core refuses goes back, the toast saying why in the window's words, never the core's values for a choice its menu offers", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  await pasteLinks(page, "http://fixture.test/item/subtitled");
  await expect(pasteRow(page, /subtitled/)).toContainText("Looked up, ready to download");
  const core = await routeCore(page);
  await allChoices(page);
  // Nothing sets it, so its row reads what Arroxy picks.
  const height = page.getByRole("combobox", { name: "Highest quality" });
  await expect(height).toHaveText(/^1080p/);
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
  await expect(height).toHaveText(/^1080p/);
});

test("The paste's choices whose Automatic values the core refuses to work out say why, and Ask again asks the core again", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  await usePlainProfile(scenario.data);
  const core = await routeCore(page);
  await pasteLinks(page, "http://fixture.test/item/subtitled");
  await expect(pasteRow(page, /subtitled/)).toContainText("Looked up, ready to download");
  await allChoices(page);
  const height = page.getByRole("combobox", { name: "Highest quality" });
  // The window has the core's answer before the core refuses the next.
  await expect(height).toHaveText(/^1080p/);
  await openAll(page);
  // Hand-written, its problem the contract's strict decode's for a
  // non-number `quality.height` (2026-11-18).
  const refusal = core.refuse(
    (sent) => sent.startsWith('{"method":"plan"') && sent.includes("subtitled"),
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
    { always: true },
  );
  // Another choice changed asks the core again.
  await pick(rowOf(page, "Subtitles as separate files"), "On");
  const alert = page.getByRole("alert").filter({ hasText: "unset choices" });
  await expect(alert).toHaveText(
    /^Arroxy couldn't work out what your unset choices give, so what they show may be out of date\.\s*Not a value this core accepts\s*Ask again$/,
  );
  // Its row keeps what the core last gave.
  await expect(height).toHaveText(/^1080p/);
  refusal.lift();
  await alert.getByRole("button", { name: "Ask again" }).click();
  await expect(alert).toHaveCount(0);
  await expect(height).toHaveText(/^1080p/);
});

test("a paste's Download the core refuses keeps its links, the toast saying why in the window's words with what the choice takes", async () => {
  const { page } = await journey(browser, "fresh");
  await pasteLinks(page, "http://fixture.test/item/subtitled");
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
  await page.getByRole("button", { name: "Download", exact: true, disabled: false }).click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    /^Not saved\s*Not a value this core accepts \(takes an absolute path, or one under ~\/\)$/,
  );
  await expect(row).toContainText("Looked up, ready to download");
  await expect(page.locator("[role=row][data-key]")).toHaveCount(0);
});
