// A paste of several links in the side pane on a real core: its rows, ticks
// and doors, the links not added, the totals the core counts, and its one
// row in the bar while the pane is closed.
// Shows: details, queue.
import { Effect } from "effect";
import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, pasteRow, routeCore, pasteLinks } from "./journey.ts";
import { expect, expectFocus, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

test("a paste of several links looked up from the window shows in the side pane: a row per link with its number, tick and facts, a list's door saying what Download takes of it, and the links not added last with why, which Copy these links copies; the foot names the total and its biggest list, and unticking a link lowers the ticked count, the total and Download at once, which a reload keeps", async () => {
  const { page, a11y } = await journey(browser, "fresh");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(
    [
      "http://fixture.test/item/q001",
      "http://fixture.test/list/playlist",
      "http://fixture.test/item/q001",
      magnet,
    ].join("\n"),
  );
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pane.getByRole("heading", { name: "4 links you pasted" })).toBeVisible();
  await expect(pane.locator("header")).toContainText(/Pasted at .+ · 2 of 2 looked up/);
  const rows = pane.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(rows).toHaveText([/^1Fixture q001/, /^25?Fixture playlist.*All 5$/]);
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await expect(pane.getByText("2 of 2 links ticked")).toBeVisible();
  const notAdded = pane.getByRole("region", { name: "Not added · 2" });
  await expect(notAdded.getByRole("listitem")).toHaveText([
    /^3http:\/\/fixture\.test\/item\/q001Same as link 1$/,
    /^4magnet:.*Arroxy doesn't open magnet links$/,
  ]);
  await expect(pane.locator("footer")).toContainText(
    "6 downloads, 5 of them from Fixture playlist",
  );
  const download = pane.getByRole("button", { name: "Download 6", disabled: false });
  await expect(download).toBeVisible();
  await a11y("a paste of several links in the side pane");

  await notAdded.getByRole("button", { name: "Copy these links" }).click();
  // A line each; Windows' clipboard ends them with \r\n.
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()).then((t) => t.split(/\r?\n/)))
    .toEqual(["http://fixture.test/item/q001", magnet]);
  // The filter shows only the links not added.
  await pane
    .getByRole("group", { name: "Show" })
    .getByRole("button", { name: "Not added 2" })
    .click();
  await expect(rows).toHaveCount(0);
  await pane.getByRole("group", { name: "Show" }).getByRole("button", { name: "All 4" }).click();

  await rows.first().getByRole("checkbox", { name: "Untick Fixture q001" }).click();
  await expect(pane.getByText("1 of 2 links ticked")).toBeVisible();
  await expect(pane.locator("footer")).toContainText("5 videos, 5 of them from Fixture playlist");
  await expect(pane.getByRole("button", { name: "Download 5", disabled: false })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(rows.first().getByRole("checkbox", { name: "Tick Fixture q001" })).not.toBeChecked();
  await expect(pane.getByText("1 of 2 links ticked")).toBeVisible();
});

test("closing the paste's pane leaves one row in the bar saying how many links and what Download takes, with Choose… and Download; Choose… opens the pane again as it was left, and Edit links opens Several links with the paste's links", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q002")
    .getByRole("checkbox", { name: "Untick Fixture q002" })
    .click();
  await expect(pane.getByText("1 of 2 links ticked")).toBeVisible();
  await pane.getByRole("button", { name: "Close the paste" }).click();
  await expect(pane).toHaveCount(0);
  await expect(page.getByText("2 links you pasted")).toBeVisible();
  await expect(page.getByText("1 download", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(
    pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }),
  ).not.toBeChecked();

  await pane.getByRole("button", { name: "Edit links" }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Add several links" })
      .getByRole("textbox", { name: "Links, or any text with links in it" }),
  ).toHaveValue("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
});

test("Untick every link over links the core refuses as stale says so once, with how many, not once for each", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(
    "http://fixture.test/item/q001\nhttp://fixture.test/item/q002\nhttp://fixture.test/item/q003",
  );
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q003")).toContainText("Looked up, ready to download");
  // The window keeps the records it read while another client changes each.
  const held = core.holdEvents((frame) => frame.includes('"record":{"_tag":"task"'));
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(scenario.data, "cli");
        const found = (yield* c.call("find", {
          of: { _tag: "task", where: {} },
        } as never)) as {
          readonly records: ReadonlyArray<{ readonly ref: unknown; readonly revision: string }>;
        };
        for (const t of found.records)
          yield* c.call("edit", {
            batch: [
              { ref: t.ref, patch: { choices: { "quality.height": 480 } }, revision: t.revision },
            ],
          } as never);
      }),
    ),
  );
  await page.getByRole("checkbox", { name: "Untick every link" }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Not saved" });
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText("Not saved for 3 downloads");
  await expect(toast.getByText("Changed since it was read")).toHaveCount(1);
  held.release();
});

test("a new paste over a paste with a link unticked replaces it, its toast offering Undo, which puts the changed paste back with its ticks; Clear of a changed paste offers Undo too; over an unchanged paste a new one comes with no Undo", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  const toast = (text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q002")
    .getByRole("checkbox", { name: "Untick Fixture q002" })
    .click();
  await expect(page.getByText("1 of 2 links ticked")).toBeVisible();

  await box.fill("http://fixture.test/item/q003\nhttp://fixture.test/item/q004");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q003")).toBeVisible();
  const replaced = toast("Replaced the 2 links you pasted, with your picks");
  await replaced.getByRole("button", { name: "Undo" }).click();
  await expect(pasteRow(page, "Fixture q002")).toBeVisible();
  await expect(pasteRow(page, "Fixture q003")).toHaveCount(0);
  await expect(
    pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }),
  ).not.toBeChecked();

  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await expect(page.getByRole("list", { name: "Pasted links" })).toHaveCount(0);
  await toast("Cleared the 2 links you pasted, with your picks")
    .getByRole("button", { name: "Undo" })
    .click();
  // Back as its row in the bar, as it was.
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(
    pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }),
  ).not.toBeChecked();

  // Ticked again, the paste is as looked up: the next one replaces it with no Undo.
  await pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }).click();
  await expect(page.getByText("2 of 2 links ticked")).toBeVisible();
  await box.fill("http://fixture.test/item/q003\nhttp://fixture.test/item/q004");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q004")).toContainText("Looked up, ready to download");
  await expect(toast("Replaced")).toHaveCount(0);
});

/** Looks up a paste of two links and unticks the second: a paste the person changed. */
async function changedPaste(page: Page) {
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q002")
    .getByRole("checkbox", { name: "Untick Fixture q002" })
    .click();
  await expect(page.getByText("1 of 2 links ticked")).toBeVisible();
}
/**
 * Holds the next look-up's answer and its paste, so its add goes out, setting the changed paste
 * aside, while what the window hears of it comes only on `release`.
 */
function holdLookUp(core: Awaited<ReturnType<typeof routeCore>>) {
  const answer = core.hold((sent) => sent.startsWith('{"method":"add"'));
  const shown = core.holdWatch((r) => r.includes('"offersDownload":true'));
  return {
    sent: () => expect.poll(() => answer.asked).toBe(1),
    release: () => {
      answer.release();
      shown.release();
    },
  };
}
const replacedToast = (page: Page) =>
  page.locator("[data-sonner-toast]").filter({ hasText: "Replaced" });

test("Clear, pressed while a link pasted over a paste with a link unticked is looked up, puts that paste back with its ticks, as if the link had never been pasted", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await changedPaste(page);
  const held = holdLookUp(core);
  await pasteLinks(page, "http://fixture.test/item/q003");
  await held.sent();
  await page.getByRole("button", { name: "Clear the box" }).click();
  held.release();
  // Back in its pane, as it was, and the link is gone, with nothing said.
  await expect(page.getByRole("complementary", { name: "Your paste" })).toBeVisible();
  await expect(
    pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }),
  ).not.toBeChecked();
  await expect(pasteRow(page, "Fixture q003")).toHaveCount(0);
  await expect(replacedToast(page)).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Links to download" })).toHaveValue("");
});

test("Clear, pressed while a link pasted over a paste with a link unticked is looked up, still clears the link when the changed paste can't come back, as once its time is up", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await changedPaste(page);
  core.refuse((sent) => sent.includes('"restore":true'), {
    _tag: "invalid",
    message: "Its time is up",
    problems: [],
  });
  const held = holdLookUp(core);
  await pasteLinks(page, "http://fixture.test/item/q003");
  await held.sent();
  await page.getByRole("button", { name: "Clear the box" }).click();
  held.release();
  const cleared = (r: string) => r.startsWith('{"method":"edit"') && r.includes('"clear":true');
  await expect.poll(() => core.requests().filter(cleared).length).toBe(1);
  await expect(pasteRow(page, "Fixture q003")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Links to download" })).toHaveValue("");
});

test("Clear the pasted links, pressed while links pasted outside the box over a paste with a link unticked are looked up, clears that paste too, its toast offering the Undo that puts it back", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await changedPaste(page);
  const held = holdLookUp(core);
  await page
    .getByRole("button", { name: /^Profile: / })
    .first()
    .focus();
  await page.evaluate((t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, "http://fixture.test/item/q003 http://fixture.test/item/q004");
  await held.sent();
  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  held.release();
  const toast = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Cleared the 2 links you pasted, with your picks" });
  await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect(pasteRow(page, "Fixture q002")).toHaveCount(0);
  await expect(pasteRow(page, "Fixture q003")).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  // Back as its row in the bar, as it was.
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(
    pasteRow(page, "Fixture q002").getByRole("checkbox", { name: "Tick Fixture q002" }),
  ).not.toBeChecked();
});

test("Download of a paste with a link unticked starts the rest and removes that link, its toast saying how many it started and how many links it left out and offering Pause them, and the bar empties", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(
    "http://fixture.test/item/q001\nhttp://fixture.test/item/q002\nhttp://fixture.test/item/q003",
  );
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q003")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q003")
    .getByRole("checkbox", { name: "Untick Fixture q003" })
    .click();
  const download = page.getByRole("button", { name: "Download 2", disabled: false });
  await download.waitFor();
  // Held from the click, so the toast keeps the Pause the core gave while its downloads can still be paused.
  const events = core.holdEvents();
  await download.click();
  const toast = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Downloading 2 · 1 link left out" });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Pause them" })).toBeVisible();
  events.release();
  await expect(page.getByText("3 links you pasted")).toHaveCount(0);
});

// Bug: a second window's Download of a paste the first had already started
// closed its paste and said it was downloading, though the core started
// nothing for it and said no question was open.
test("a paste's Download sent from a second window after the first window's started nothing new: that window says it wasn't saved and why, never that it is downloading", async () => {
  const { page } = await journey(browser, "fresh");
  await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  // A second window on the same core, which hears nothing of the first's Download.
  const other = await page.context().newPage();
  const otherCore = await routeCore(other);
  await other.goto(page.url());
  const otherDownload = other.getByRole("button", { name: "Download 2", disabled: false });
  await otherDownload.waitFor();
  const events = otherCore.holdEvents();
  await page.getByRole("button", { name: "Download 2", disabled: false }).click();
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Downloading 2" }),
  ).toBeVisible();
  await otherDownload.click();
  const toasts = other.locator("[data-sonner-toast]");
  await expect(toasts.filter({ hasText: "Not saved" })).toContainText("No question is open");
  await expect(toasts.filter({ hasText: "Downloading" })).toHaveCount(0);
  // Once it hears the core, its paste closes too: the downloads started.
  events.release();
  await expect(other.getByText(/links you pasted/)).toHaveCount(0);
});

// What a paste's own set (the watch of its adds' tasks, ended ones too) holds is held back at the
// route, so the paste shows what the window already holds of its links.
const ownSet = (payload: string) => payload.includes('"add":["');
const reading = (page: Page) => page.getByRole("status").filter({ hasText: "Reading the links…" });
const notAdded = (page: Page) => page.getByRole("region", { name: /^Not added/ });

test("a paste's rows and the links its add left out show at once, before its own set answers, and the rows stay as they were once it does", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const own = core.hold(ownSet);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(`http://fixture.test/item/q001\nhttp://fixture.test/item/q002\n${magnet}`);
  await box.press("Enter");
  await expect.poll(() => own.asked, { message: own.describe() }).toBeGreaterThan(0);
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  // The core says which links its add left out, so the rows are no reason to wait.
  await expect(notAdded(page)).toContainText(magnet);
  await expect(reading(page)).toHaveCount(0);
  own.release();
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
});

test("a paste of one link shows its card and its tiles at once, before its own set answers, and the empty queue names those buttons", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const own = core.hold(ownSet);
  await pasteLinks(page, "http://fixture.test/item/q001");
  await expect.poll(() => own.asked, { message: own.describe() }).toBeGreaterThan(0);
  const row = pasteRow(page, "Fixture q001");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await expect(page.getByText("Press Download to start what you pasted.")).toBeVisible();
  await expect(reading(page)).toHaveCount(0);
  own.release();
  await expect(row).toContainText("Looked up, ready to download");
});

test("a paste the core held before the window opened shows all its links at once, the one that failed included, before its own set answers", async () => {
  const { page } = await journey(browser, "pasted");
  const core = await routeCore(page);
  const own = core.hold(ownSet);
  await page.reload();
  await page.getByRole("button", { name: "Choose…" }).click();
  const rows = page.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(rows).toHaveText([/Fixture video/, /Fixture playlist/, /item\/missing/]);
  await expect(pasteRow(page, "item/missing")).toContainText("Removed at Fixture site");
  await expect.poll(() => own.asked, { message: own.describe() }).toBeGreaterThan(0);
  await expect(reading(page)).toHaveCount(0);
  await expect(notAdded(page)).toHaveCount(0);
  own.release();
  await expect(rows).toHaveText([/Fixture video/, /Fixture playlist/, /item\/missing/]);
});

test("a new paste over a paste shows its rows before the paste's own set answers, and the Undo of that puts the old paste's rows back at once, with no look at the links being read", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const own = core.hold(ownSet);
  const box = page.getByRole("textbox", { name: "Links to download" });
  const toast = (text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
  await page.evaluate(() => {
    const w = window as unknown as { __read: boolean };
    w.__read = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes("Reading the links")) w.__read = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  await pasteRow(page, "Fixture q002")
    .getByRole("checkbox", { name: "Untick Fixture q002" })
    .click();
  await expect(page.getByText("1 of 2 links ticked")).toBeVisible();
  await box.fill("http://fixture.test/item/q003\nhttp://fixture.test/item/q004");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q004")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture q001")).toHaveCount(0);
  // Reading the new links may have been said; from here on only the Undo's rows count.
  await page.evaluate(() => {
    (window as unknown as { __read: boolean }).__read = false;
  });
  await toast("Replaced").getByRole("button", { name: "Undo" }).click();
  await expect(pasteRow(page, "Fixture q002")).toBeVisible();
  await expect(pasteRow(page, "Fixture q004")).toHaveCount(0);
  expect(own.asked).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __read: boolean }).__read)).toBe(false);
});

test("a row's More menu that is open while the paste's own set answers stays open, and the row never leaves ready to download", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const own = core.hold(ownSet);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(
    `http://fixture.test/item/p004?list=playlist\nhttp://fixture.test/item/q001\n${magnet}`,
  );
  await box.press("Enter");
  await expect.poll(() => own.asked, { message: own.describe() }).toBeGreaterThan(0);
  const row = pasteRow(page, "Fixture playlist");
  await expect(row).toContainText("Looked up, ready to download");
  await expect(row.getByRole("button", { name: /: All 5$/ })).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __left: boolean };
    w.__left = false;
    new MutationObserver(() => {
      const t = [...document.querySelectorAll("ul[aria-label] > li")]
        .filter((e) => e.textContent?.includes("Fixture playlist"))
        .map((e) => e.textContent ?? "");
      if (t.length === 0 || t.some((x) => !x.includes("Looked up, ready to download")))
        w.__left = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await row.getByRole("button", { name: "More for Fixture playlist" }).click();
  const item = page.getByRole("menuitem", { name: "Just this video" });
  await expect(item).toBeVisible();
  own.release();
  // The links the window didn't know are said once the own set has answered.
  await expect(notAdded(page)).toContainText(magnet);
  await expect(item).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __left: boolean }).__left)).toBe(false);
});

test("a paste over a paste that had a link not added shows its rows, though the pane was set to the links not added, and a paste whose own watch the core refuses keeps the rows the window holds and the links its add left out", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill(`http://fixture.test/item/q001\nhttp://fixture.test/item/q002\n${magnet}`);
  await box.press("Enter");
  await expect(notAdded(page)).toContainText(magnet);
  await page.getByRole("button", { name: "Not added 1" }).click();
  await expect(pasteRow(page, /./)).toHaveCount(0);
  // The next paste has none not added, so no filter is left to choose them with.
  await box.fill("http://fixture.test/item/q003\nhttp://fixture.test/item/q004");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q004")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture q003")).toContainText("Looked up, ready to download");
  // A core that refuses the paste's own watch never answers it: the rows stay, and the add still says what it left out.
  core.refuse(ownSet, { _tag: "not_built", message: "this watch is not built" }, { always: true });
  await box.fill(`http://fixture.test/item/q001\nhttp://fixture.test/item/q002\n${magnet}`);
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  await expect(pasteRow(page, "Fixture q001")).toContainText("Looked up, ready to download");
  await expect(notAdded(page)).toContainText(magnet);
});

test("in the paste's pane Find by title narrows the rows, and Tick ▾ ticks the playlists only, the videos only, or all of them", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/list/playlist");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  const rows = pane.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await pane.getByRole("textbox", { name: "Find by title" }).fill("PLAYLIST");
  await expect(rows).toHaveText([/Fixture playlist/]);
  await pane.getByRole("textbox", { name: "Find by title" }).fill("");
  await expect(rows).toHaveCount(2);
  const tick = async (item: string) => {
    await pane.getByRole("button", { name: "Tick", exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  const video = pasteRow(page, "Fixture q001").getByRole("checkbox");
  const list = pasteRow(page, "Fixture playlist").getByRole("checkbox");
  await tick("Playlists only");
  await expect(video).not.toBeChecked();
  await expect(list).toBeChecked();
  await tick("Videos only");
  await expect(video).toBeChecked();
  await expect(list).not.toBeChecked();
  await tick("Tick every link");
  await expect(video).toBeChecked();
  await expect(list).toBeChecked();
});

test("A different profile for some gives each row a profile picker whose pick is that link's own and stays after a reload; One for all of them gives every link the paste's again; the foot's Download names the profile every ticked link reads, and says each goes with its own while they differ", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pasteRow(page, "Fixture q002")).toContainText("Looked up, ready to download");
  const own = pane.getByRole("combobox", { name: "Profile for Fixture q001" });
  await expect(own).toHaveCount(0);
  // The foot's Download's hint, shown as the pointer rests on it.
  const hint = async () => {
    await pane
      .locator("footer")
      .getByRole("button", { name: /^Download/ })
      .first()
      .hover();
    const tip = page.locator("[data-slot=tooltip-content][data-open]");
    const said = await tip.innerText();
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    return said;
  };
  expect(await hint()).toMatch(
    /^Download with 1080p video\. Asks only what the profile says to ask\./,
  );
  await pane.getByRole("button", { name: "A different profile for some" }).click();
  await own.click();
  await page.getByRole("option", { name: "Audio only" }).click();
  await expect(own).toHaveText(/Audio only/);
  await expect.poll(hint).toMatch(/^Download each link with its own profile\./);
  await expect(pane.getByRole("combobox", { name: "Profile for Fixture q002" })).not.toHaveText(
    /Audio only/,
  );
  // The foot counts the ticked links by profile; an unticked link drops out of its count.
  await expect(pane.locator("footer")).toContainText("1 with Audio only and 1 with 1080p video");
  await pane.getByRole("checkbox", { name: "Untick Fixture q001" }).click();
  await expect(pane.locator("footer")).toContainText("1 with 1080p video");
  await expect(pane.locator("footer")).not.toContainText("Audio only");
  // The links it downloads all read one profile again, so the hint names it.
  await expect.poll(hint).toMatch(/^Download with 1080p video\./);
  await pane.getByRole("checkbox", { name: "Tick Fixture q001" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(own).toHaveText(/Audio only/);
  await pane.getByRole("button", { name: "One for all of them" }).click();
  await expect(own).toHaveCount(0);
  await expect(pane.locator("footer")).not.toContainText(" with ");
  await page.reload();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(pasteRow(page, "Fixture q002")).toBeVisible();
  await expect(own).toHaveCount(0);
});

test("a link whose look-up waits for a sign-in says so on its row with the hold's own Sign in, and the paste's closed row says one needs a sign-in", async () => {
  const { page } = await journey(browser, "sign-in-wall");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/members\nhttp://fixture.test/item/q001");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pasteRow(page, "members")).toContainText("Waiting for a sign-in to Fixture site");
  await pane.getByRole("button", { name: "Close the paste" }).click();
  await expect(page.getByText("1 needs a sign-in")).toBeVisible();
  await page.getByRole("button", { name: "Choose…" }).click();
  // The hold's own fix, which signs in in the desktop app's Explore; a browser says so.
  await pasteRow(page, "members").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Signing in to a site happens in the desktop app's Explore." }),
  ).toBeVisible();
});

test("a link naming a video in a playlist shows as the playlist in a paste of several, and its row's Just this video makes it the video alone", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p004?list=playlist\nhttp://fixture.test/item/q001");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  await expect(
    pasteRow(page, "Fixture playlist").getByRole("button", { name: /: All 5$/ }),
  ).toBeVisible();
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: "More for Fixture playlist" })
    .click();
  await page.getByRole("menuitem", { name: "Just this video" }).click();
  await expect(pasteRow(page, "Fixture p004")).toBeVisible();
  await expect(pasteRow(page, "Fixture playlist")).toHaveCount(0);
});

test("a pasted playlist's door opens its chooser with no Download of its own, naming which link of the paste it is while the bar's paste row stays closed up with no Choose… or Download: a video another link downloads starts unticked there, saying which link, the picks are saved as they are made and wait for the paste's Download, Back to the paste shows the door counting them and the tick line counting the playlist picked, and a reload keeps them", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002\nhttp://fixture.test/list/playlist");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  // The video's own link downloads it, so the playlist's Download takes the other four.
  const door = pasteRow(page, "Fixture playlist").getByRole("button", { name: /: 4 of 5$/ });
  await door.click();
  const chooser = page.getByRole("complementary", { name: /^Choose from the / });
  const grid = chooser.getByRole("grid", { name: "Which videos?" });
  const row = (title: string) => grid.getByRole("row", { name: new RegExp(title) });
  await expect(row("Fixture p002")).toHaveAttribute("aria-selected", "false");
  await expect(row("Fixture p002")).toContainText("Link 1 downloads it");
  await expect(chooser.locator("footer")).toContainText("Your picks wait for the paste's Download");
  await expect(chooser.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(chooser.locator("header")).toContainText(
    "Playlist · 5 videos · link 2 of your paste",
  );
  // The paste's row in the bar keeps its open form: nothing to press there while a part of it is in the pane.
  await expect(page.getByRole("button", { name: "Choose…" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Download \d/ })).toHaveCount(0);
  await row("Fixture p003").click();
  await expect(row("Fixture p003")).toHaveAttribute("aria-selected", "false");
  // Saved as made: the paste's door counts it once the core has it.
  await chooser.getByRole("button", { name: "Back to the paste" }).click();
  await expect(
    pasteRow(page, "Fixture playlist").getByRole("button", { name: /: 3 of 5$/ }),
  ).toBeVisible();
  await expect(pane.getByRole("button", { name: "Download 4", disabled: false })).toBeVisible();
  await expect(pane).toContainText("2 of 2 links ticked · 1 playlist picked");

  await page.reload();
  await page.getByRole("button", { name: "Choose…" }).click();
  await pasteRow(page, "Fixture playlist")
    .getByRole("button", { name: /: 3 of 5$/ })
    .click();
  await expect(row("Fixture p003")).toHaveAttribute("aria-selected", "false");
  await expect(row("Fixture p004")).toHaveAttribute("aria-selected", "true");
});

test("a playlist's chooser opened from a paste has ← N links you pasted at its header's start, which returns to the paste, and its ✕ closes the pane for good with the picks kept, leaving the paste's one row in the bar with Choose… and Download", async () => {
  const { page } = await journey(browser, "fresh");
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002\nhttp://fixture.test/list/playlist");
  await box.press("Enter");
  const pane = page.getByRole("complementary", { name: "Your paste" });
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  const door = pasteRow(page, "Fixture playlist").getByRole("button", { name: /: \d of 5$/ });
  await door.click();
  const chooser = page.getByRole("complementary", { name: /^Choose from the / });
  const row = (title: string) =>
    chooser
      .getByRole("grid", { name: "Which videos?" })
      .getByRole("row", { name: new RegExp(title) });
  // The bar narrows beside the chooser as beside the paste.
  await expect(box).toHaveAttribute("placeholder", "Paste links");
  await row("Fixture p003").click();
  await expect(row("Fixture p003")).toHaveAttribute("aria-selected", "false");

  await chooser.getByRole("button", { name: "2 links you pasted" }).click();
  await expect(chooser).toHaveCount(0);
  await expect(pane.getByRole("heading", { name: "2 links you pasted" })).toBeVisible();
  await door.click();
  await expect(row("Fixture p003")).toHaveAttribute("aria-selected", "false");

  await chooser.getByRole("button", { name: "Close", exact: true }).click();
  await expect(chooser).toHaveCount(0);
  await expect(pane).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose…" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Download( \d+)?$/ })).toBeVisible();
  await page.getByRole("button", { name: "Choose…" }).click();
  await expect(pane).toBeVisible();
  await expect(
    pasteRow(page, "Fixture playlist").getByRole("button", { name: /: 3 of 5$/ }),
  ).toBeVisible();
});

test("a playlist's chooser reopened from a paste and closed before its list has arrived keeps the picks it was reopened with, the door still counting them", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002\nhttp://fixture.test/list/playlist");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  const door = pasteRow(page, "Fixture playlist").getByRole("button", { name: /: \d of 5$/ });
  await door.click();
  const chooser = page.getByRole("complementary", { name: /^Choose from the / });
  const row = chooser
    .getByRole("grid", { name: "Which videos?" })
    .getByRole("row", { name: /Fixture p003/ });
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "false");
  const back = chooser.getByRole("button", { name: /links you pasted/ });
  await back.click();
  await expect(door).toContainText("3 of 5");
  // Reopened while the core's listing is held back, and closed before it comes.
  const listing = core.holdEvents();
  await door.click();
  await back.click();
  await expect(door).toContainText("3 of 5");
  listing.release();
  await expect(door).toContainText("3 of 5");
  await door.click();
  await expect(row).toHaveAttribute("aria-selected", "false");
  expect(core.requests().filter((r) => r.includes('"keep":"none"'))).toEqual([]);
});

test("a playlist's chooser reopened from a paste offers One for all of them and A different profile for some only once its list has arrived, so a change is never made where it would be lost, and one made after is kept when the chooser is closed and reopened", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  const box = page.getByRole("textbox", { name: "Links to download" });
  await box.fill("http://fixture.test/item/p002\nhttp://fixture.test/list/playlist");
  await box.press("Enter");
  await expect(pasteRow(page, "Fixture playlist")).toContainText("Looked up, ready to download");
  const door = pasteRow(page, "Fixture playlist").getByRole("button", { name: /: \d of 5$/ });
  await door.click();
  const chooser = page.getByRole("complementary", { name: /^Choose from the / });
  const some = chooser.getByRole("button", { name: "A different profile for some" });
  const back = chooser.getByRole("button", { name: /links you pasted/ });
  await expect(some).toBeEnabled();
  await back.click();
  // Reopened while the core's listing is held back: nothing to give a profile to yet.
  const listing = core.holdEvents();
  await door.click();
  await expect(some).toBeDisabled();
  await expect(chooser.getByRole("button", { name: "One for all of them" })).toBeDisabled();
  listing.release();
  await expect(some).toBeEnabled();
  await some.click();
  await expect(some).toHaveAttribute("aria-pressed", "true");
  await back.click();
  await door.click();
  await expect(some).toHaveAttribute("aria-pressed", "true");
});

test("a pasted link whose look-up waits for a sign-in opens its details on the hold's own notice and Sign in, with no Looking it up… spinner under it, since that look-up isn't running", async () => {
  const { page } = await journey(browser, "sign-in-wall");
  await pasteLinks(page, "http://fixture.test/item/members");
  const row = pasteRow(page, "members");
  await expect(row).toContainText("Waiting for a sign-in to Fixture site");
  await page.getByRole("button", { name: "Choose first…" }).click();
  const details = page.getByRole("complementary", {
    name: /^(Download details|Choose from the |Download this video)/,
  });
  await expect(details).toContainText(
    /Sign in to Fixture site, and the download goes on by itself/,
  );
  await expect(details.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(details.getByText("Looking it up…")).toHaveCount(0);
});

// Bug: an ended live stream whose recording the site was still making
// failed as one no downloader could read; it now waits, and its card offers
// Try now, since a look-up has no row in Downloads to offer it.
test.each([
  ["alone", "http://fixture.test/item/ended-live"],
  ["among several links", "http://fixture.test/item/ended-live\nhttp://fixture.test/item/q001"],
])(
  "a pasted live stream whose recording the site is still making, %s, says so on its row, whose Try now looks it up again",
  async (_, links) => {
    const { page, scenario } = await journey(browser, "fresh");
    await pasteLinks(page, links);
    const row = pasteRow(page, "ended-live");
    await expect(row).toContainText(
      "Fixture site hasn't made this live stream's recording available yet",
    );
    const lookUps = async () =>
      ((await scenario.pull("requests")) as ReadonlyArray<string>).filter(
        (r) => r === "GET /item/ended-live",
      ).length;
    const before = await lookUps();
    await row.getByRole("button", { name: "Try now" }).click();
    await expect.poll(lookUps).toBeGreaterThan(before);
    await expect(row).toContainText(
      "Fixture site hasn't made this live stream's recording available yet",
    );
  },
);

test("on a phone, a menu in the paste's page gives focus back to its button as it closes", async () => {
  const { page } = await journey(browser, "fresh", { width: 390, height: 800 });
  await pasteLinks(page, "http://fixture.test/item/q001\nhttp://fixture.test/item/q002");
  const paste = page.locator("section[data-page]");
  await expect(paste).toContainText("2 links you pasted");
  const tick = paste.getByRole("button", { name: "Tick", exact: true });
  await tick.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectFocus(page, tick, "Tick");
});
