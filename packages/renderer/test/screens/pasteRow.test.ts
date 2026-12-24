// A pasted link of a video you have, on the add bar on a real core and the
// fixture site.
// Shows: queue.
import type { Browser, Page } from "playwright";
import { Effect } from "effect";
import { afterAll, beforeAll, test } from "vitest";
import { connect } from "@arroxy/client/node/connect";
import { journey, pasteRow, pasteLinks } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

/** The add bar's tile of this title, and its ▾. */
const tile = (page: Page, title: string) => page.getByRole("button", { name: title, exact: true });

// How many downloads of `url` the core holds, with or without a list named after it, a
// look-up waiting for its Download and one that ended as a duplicate left out.
const copiesOf = (data: string, url: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const c = yield* connect(data, "cli");
        const got: any = yield* c.call("find", { of: { _tag: "task", where: {} } } as never);
        return got.records.filter(
          (t: any) =>
            (t.input?.url === url || t.input?.url?.startsWith(`${url}?`)) &&
            t.origin.length === 0 &&
            t.state?.wait?._tag !== "looked_up" &&
            !t.notices.some((n: any) => n.code === "duplicate"),
        ).length as number;
      }),
    ),
  );

test("a pasted video you have already downloaded makes another copy from its Download again tile", async () => {
  const { page, scenario } = await journey(browser, "fresh", { everything: true });
  const link = "http://fixture.test/item/p001";
  const copies = () => copiesOf(scenario.data, link);
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("Looked up, ready to download");
  await tile(page, "Download").click();
  await expect(page.getByRole("button", { name: /^Finished\s*1\b/ })).toBeVisible();
  await pasteLinks(page, link);
  await expect(pasteRow(page, "Fixture p001")).toContainText("You have it");
  await expect(
    page.getByText("You have it: Download again makes another copy", { exact: true }),
  ).toBeVisible();
  await tile(page, "Download again").click();
  await expect(page.getByRole("button", { name: /^Finished\s*2\b/ })).toBeVisible();
  await expect.poll(copies).toBe(2);
});
