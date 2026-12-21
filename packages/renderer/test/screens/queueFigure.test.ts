// The sidebar's queue figure: its words what it counts and the downloads'
// sizes, its bar how far the work is, short of full while merges run, as the
// core says it.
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
// bytes all in and their merges running, on the queue the scenario has.
const merging = (frame: string) => {
  if (!frame.includes('"needsPerson"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    const p = o["progress"] as Figure | undefined;
    return "sections" in o && "needsPerson" in o && p?.total !== undefined
      ? { ...next, progress: { ...p, done: p.total, share: 0.99 } }
      : next;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

test("the queue's figure says Downloading and the downloads' sizes, and its bar how far the work is while their merges run", async () => {
  const { page, a11y } = await journey(browser, "full-queue");
  await routeCore(page, undefined, merging);
  const bar = page.getByRole("progressbar", { name: "All downloads" }).first();
  // Their bytes are all in, so the words say the whole size twice; the bar
  // stops short of full while the merges still have work to do.
  await expect(bar).toHaveAttribute("aria-valuenow", "99");
  // The figure's own words, beside its bar, say what it counts first.
  const words = await bar.locator("xpath=..").getByText(/ of /).innerText();
  const [, done, total] = /^Downloading · (.+) of (.+)$/.exec(words) ?? [];
  expect(done).toBeDefined();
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

test("while the downloads are paused, the queue's figure says Paused before their sizes", async () => {
  const { page } = await journey(browser, "full-queue");
  const figure = page
    .locator("[data-slot=sidebar]")
    .first()
    .getByText(/^(Downloading|Paused) · .+ of /);
  await expect(figure).toHaveText(/^Downloading · /);
  await page.getByRole("button", { name: "Pause downloads" }).click();
  await expect(figure).toHaveText(/^Paused · .+ of /);
});

// Hand-written: the core's queue records with `waiting` forged on, as the
// core says why nothing goes on (progress.ts).  The core itself never sends it
// beside downloads that run, as this scenario's do; the window reads only the
// field, which is what this checks.
const waitingFor = (why: "paused" | "you") => (frame: string) => {
  if (!frame.includes('"needsPerson"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    return "sections" in o && "needsPerson" in o ? { ...next, waiting: why } : next;
  };
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

// Bug: with the queue running and every download left paused by its own
// button, the figure said Downloading.
test.each([
  ["all that is left is paused by its own button", "paused", /^Paused · .+ of /],
  ["all that is left waits, some of it on you", "you", /^(?!Downloading|Paused).+ of /],
] as const)(
  "with the queue running and %s, as the core says, the queue's figure says so, not Downloading",
  async (_, why, words) => {
    const { page } = await journey(browser, "full-queue");
    await routeCore(page, undefined, waitingFor(why));
    const figure = page.locator("[data-slot=sidebar]").first().getByText(/ of /);
    await expect(figure).toHaveText(words);
  },
);

// Hand-written: the core's queue records with `unsized` forged on beside
// their figure, as the core counts downloads it leaves out for their sizes
// (progress.ts); the window reads only the field, which is what this checks.
const unsized = (frame: string) => {
  if (!frame.includes('"needsPerson"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    const p = o["progress"] as Figure | undefined;
    return "sections" in o && "needsPerson" in o && p?.total !== undefined
      ? { ...next, unsized: 2 }
      : next;
  };
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

// Bug: held downloads whose size couldn't be known hid the figure of the
// ones running behind "Finding out the sizes…".
test("with downloads left out of the queue's figure for their sizes, as the core counts them, the figure says how many after the sizes", async () => {
  const { page } = await journey(browser, "full-queue");
  await routeCore(page, undefined, unsized);
  const figure = page.locator("[data-slot=sidebar]").first().getByText(/ of /);
  await expect(figure).toHaveText(/^Downloading · .+ of .+ · 2 more, sizes not known yet$/);
});
