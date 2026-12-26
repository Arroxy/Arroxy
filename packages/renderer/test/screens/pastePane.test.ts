// A paste of several links in the side pane on a real core: its rows, ticks
// and doors, the links not added, the totals the core counts, what its
// Download starts, and what the window asks the core of a long one.
// Shows: details, queue.
import type { Browser } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, pasteRow, routeCore, pasteLinks } from "./journey.ts";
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
test("while the links of a long paste arrive and are looked up, the window has one plan of them on its way at a time", async () => {
  const { page } = await journey(browser, "fresh");
  const open = new Set<string>();
  let asked = 0;
  let most = 0;
  page.on("websocket", (ws) => {
    ws.on("framesent", ({ payload }) => {
      const sent = String(payload);
      // The bar's plan of the paste; the look-up's own first question is a light one.
      if (!sent.includes('"method":"plan"') || sent.includes('"light":true')) return;
      if ((sent.match(/"_tag":"link"/g) ?? []).length < 2) return;
      const id = /"id":"?(\d+)/.exec(sent)?.[1];
      if (id === undefined) throw new Error("a request without an id");
      open.add(id);
      asked++;
      most = Math.max(most, open.size);
    });
    ws.on("framereceived", ({ payload }) => {
      for (const [, id] of String(payload).matchAll(/"_tag":"Exit","requestId":"?(\d+)/g))
        open.delete(id!);
    });
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Links to download" })).toBeVisible();
  await pasteLinks(
    page,
    Array.from({ length: 120 }, (_, i) => `http://fixture.test/item/many-${i}`).join("\n"),
  );
  await expect(page.getByText(/· 120 of 120 looked up/)).toBeVisible();
  await expect.poll(() => open.size).toBe(0);
  expect(asked).toBeGreaterThan(0);
  expect(most).toBe(1);
});
