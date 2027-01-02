// Which link each video on a page gets, by its button and by a right-click
// alike, over every page of `own.pages.ts`, laid out in a browser without a
// window.  A wrong link downloads someone else's video.

import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withoutBanners } from "../../../scripts/mac-banners.ts";
import { pages } from "./own.pages.ts";
import { offers } from "./offers.pages.ts";
import type { Asks } from "./own.ask.ts";
import { openMade, scriptOf } from "./made.ts";
import { chromiumProgram } from "./rig.ts";

let browser: Browser;
let script: string;
beforeAll(async () => {
  [script, browser] = await Promise.all([
    scriptOf("own.ask.ts", "asks"),
    withoutBanners(chromium).then((args) =>
      chromium.launch({ ...chromiumProgram(), args: [...args] }),
    ),
  ]);
});
afterAll(() => browser?.close());

describe.concurrent("each video has its own link or none, by its button and by a right-click", () => {
  it.each(pages)("$name", async (made) => {
    const [width, height] = made.size ?? [1440, 900];
    const page = await browser.newPage({ viewport: { width, height } });
    await openMade(page, made);
    await page.evaluate(script);
    await made.act?.(page);
    const ids = Object.keys(made.links);
    const got = await page.evaluate(
      ([ask, stays]) => (globalThis as unknown as { asks: Asks }).asks.ask(ask, stays),
      [ids, made.stays === true] as const,
    );
    await page.close();
    const wrong = ids.flatMap((id) => {
      const right = [made.links[id]!].flat();
      return Object.entries(got[id]!)
        .filter(([, link]) => !right.includes(link))
        .map(([by, link]) => `#${id} by ${by}: ${link}, not ${right.join(" or ")}`);
    });
    expect(wrong).toEqual([]);
  });
});

describe.concurrent("what a person picks from: first what they pointed at, as far as the page says, and only the likely one ticked", () => {
  it.each(offers)("$name", async (made) => {
    const [width, height] = made.size ?? [1440, 900];
    const page = await browser.newPage({ viewport: { width, height } });
    await openMade(page, made);
    await page.evaluate(script);
    await made.act?.(page);
    const got = await page.evaluate(
      ([at, isGone]) => (globalThis as unknown as { asks: Asks }).asks.offers(at, isGone),
      [made.at, made.isGone === true] as const,
    );
    await page.close();
    expect(got).toEqual(made.offers);
  });
});
