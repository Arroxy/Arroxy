// The sidebar's queue figure: its words the downloads' sizes, its bar how far
// the work is, merges and conversions counted, as the core says it.
// Shows: queue.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

type Figure = { readonly done?: number; readonly total?: number; readonly share?: number };

// Hand-written, modeled on the core's figure while downloads' merges run
// (progress.ts): no scenario merges on a computer without the real tools,
// so the core's answers carry the figure its downloads would have, their
// bytes all in and a quarter of each merge done, on the queue the scenario has.
const merging = (frame: string) => {
  if (!frame.includes('"needsPerson"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    const p = o["progress"] as Figure | undefined;
    return "sections" in o && "needsPerson" in o && p?.total !== undefined
      ? { ...next, progress: { ...p, done: p.total, share: 0.625 } }
      : next;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

test("the queue's figure says the downloads' sizes, and its bar how far the work is while their merges run", async () => {
  const { page, a11y } = await journey(browser, "full-queue");
  await routeCore(page, undefined, merging);
  const bar = page.getByRole("progressbar", { name: "All downloads" }).first();
  // Their bytes are all in, so the words say the whole size twice; the bar
  // says the merges still have work to do.
  await expect(bar).toHaveAttribute("aria-valuenow", "63");
  // The figure's own words, beside its bar.
  const words = await bar.locator("xpath=..").getByText(/ of /).innerText();
  const [done, total] = words.split(" of ");
  expect(done).toBe(total);
  // The captures of the window, when asked for: `CAPTURES=<folder>`, named by `CAPTURE_AS`.
  const folder = process.env["CAPTURES"];
  if (folder !== undefined) {
    fs.mkdirSync(folder, { recursive: true });
    const as = process.env["CAPTURE_AS"] ?? "after";
    await page.screenshot({ path: path.join(folder, `${as}-merging.png`) });
  }
  await a11y("the queue's figure while merges run");
});
