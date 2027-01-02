// A paste of several links in the side pane on a real core: its rows, ticks
// and doors, the links not added, the totals the core counts, what its
// Download starts, and what the window asks the core of a long one.
// Shows: details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, pasteRow, routeCore, pasteLinks } from "./journey.ts";
import { countRedraws } from "./redraws.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

test("a paste of several links looked up from the window shows in the side pane: a row per link with its number, tick and facts, a list's door saying what Download takes of it, and the links not added last with why, which Copy these links copies; the foot names the total and its biggest list, and unticking a link lowers the ticked count, the total and Download at once, which a reload keeps", async () => {
  // Under a profile that takes the playlist's videos, which are plain files.
  const { page, a11y } = await journey(browser, "fresh", { everything: true });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await pasteLinks(
    page,
    [
      "http://fixture.test/item/q001",
      "http://fixture.test/list/playlist",
      "http://fixture.test/item/q001",
      magnet,
    ].join("\n"),
  );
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
    /^4magnet:.*A torrent, which shows in Torrents once it is added$/,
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

/** The links of the downloads the core holds, those of a paste still waiting for its Download left out. */
const started = (data: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records
          .filter((t: any) => t.state.wait?._tag !== "looked_up")
          .map((t: any) => t.input.url as string)
          .toSorted();
      }),
    ),
  );

test("Download of a paste with a link unticked starts the rest and removes that link, its toast saying how many it started and how many links it left out and offering Pause them, and the bar empties", async () => {
  const { page, scenario } = await journey(browser, "fresh");
  const core = await routeCore(page);
  await pasteLinks(
    page,
    "http://fixture.test/item/q001\nhttp://fixture.test/item/q002\nhttp://fixture.test/item/q003",
  );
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
  expect(await started(scenario.data)).toEqual([
    "http://fixture.test/item/q001",
    "http://fixture.test/item/q002",
  ]);
});

// The core plans every link of the paste for each, so plans that pile up run it out of memory.
// Bug: the pane made each row anew at each message, so every look-up that ended drew them all.
test("while the links of a long paste arrive and are looked up, the window has one plan of them on its way at a time; and a change to one of its links draws that row of the pane again and no other; and of 188 links not added, the pane holds only the rows near its view, each saying its place among all", async () => {
  const { page } = await journey(browser, "fresh");
  const core = await routeCore(page);
  // The bar's plans of the paste, left unanswered; the look-up's own first question is a light one.
  const plans = core.hold(
    (sent) =>
      sent.startsWith('{"method":"plan"') &&
      !sent.includes('"light":true') &&
      sent.split('"_tag":"link"').length > 2,
  );
  // The site has none of the last nine: their look-ups end as failed.
  const links = ["q001", "q002", "q003", ...Array.from({ length: 9 }, (_, i) => `many-${i}`)];
  await pasteLinks(page, links.map((id) => `http://fixture.test/item/${id}`).join("\n"));
  await expect(page.getByText(/· 12 of 12 looked up/)).toBeVisible();
  await expect.poll(() => plans.asked).toBeGreaterThan(0);
  expect(plans.asked).toBe(1);
  // Answered, it is asked again for what the bar shows by now.
  plans.release();
  await expect(page.getByRole("button", { name: "Download 3", disabled: false })).toBeVisible();

  const count = await countRedraws(page);
  await page.getByRole("button", { name: "Choose…" }).click();
  const pane = page.getByRole("complementary", { name: "Your paste" });
  const rows = pane.getByRole("list", { name: "Pasted links" }).getByRole("listitem");
  // After the reload the rows may come in pieces, each drawn as it comes.
  await expect(rows).toHaveCount(12);
  await expect(pane.getByRole("button", { name: "Download 3", disabled: false })).toBeVisible();
  const row = rows.filter({ hasText: "Fixture q002" });
  const key = (await row.locator("[data-key]").getAttribute("data-key"))!;
  // The count sees the pane's rows: this one was drawn as the pane opened.
  expect(Object.keys(await count.drawn())).toContain(key);
  await count.forget();
  await row.getByRole("checkbox").click();
  // The paste's figures and the row's own change may come one after the other.
  await expect(pane.getByRole("button", { name: "Download 2", disabled: false })).toBeVisible();
  await expect(row.getByRole("checkbox")).not.toBeChecked();
  expect(Object.keys(await count.drawn())).toEqual([key]);

  // A paste of its own, of links the core refuses at once, so a list this long takes no look-ups.
  const refused = Array.from({ length: 188 }, (_, i) => `${magnet.slice(0, -3)}${100 + i}`);
  await page.getByRole("button", { name: "Clear the pasted links" }).click();
  await expect(pane).toHaveCount(0);
  await pasteLinks(
    page,
    ["http://fixture.test/item/q001", "http://fixture.test/item/q002", ...refused].join("\n"),
  );
  const left = pane.getByRole("region", { name: "Not added · 188" }).getByRole("listitem");
  await left.first().evaluate((el) => {
    let box = el.parentElement!;
    while (getComputedStyle(box).overflowY !== "auto") box = box.parentElement!;
    box.scrollTop = box.scrollHeight;
  });
  await expect(left.filter({ hasText: refused.at(-1)! })).toBeInViewport();
  // Each row starts with its link's number in the paste, the first of these being its third.
  const places = await left.evaluateAll((all) =>
    all.map((li) => [parseInt(li.textContent) - 2 === Number(li.ariaPosInSet), li.ariaSetSize]),
  );
  expect(places.length).toBeLessThan(80);
  expect(places.every(([its, of]) => its && of === "188")).toBe(true);
});
