// A notice that an extra wasn't made, in a download's details: its words, and under them
// the reason it carries, in the catalog's words, as the command line says it.
// Shows: details.
import * as fs from "node:fs";
import * as path from "node:path";
import type { Browser } from "playwright";
import { afterAll, beforeAll, test } from "vitest";
import { journey, openDetails, routeCore } from "./journey.ts";
import { expect, launch } from "./window.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await launch();
});
afterAll(() => browser?.close());

// Hand-written, modeled on the notices the core gives a finished task
// (`extra_not_made`, codes.ts): no scenario fails an extra on a real core, so the core's
// answers carry them on the task a scenario has.
const notice = (n: number, output: string, reason: unknown, cause: string) => ({
  id: `n_extra_${n}`,
  code: "extra_not_made",
  message: `${output} wasn't made`,
  params: { output, reason },
  cause,
  at: "2026-12-07T10:00:00Z",
  actions: [],
});
const notices = [
  notice(1, "subtitles", { code: "dropped" }, "want"),
  notice(2, "thumbnail", { code: "had" }, "library"),
  notice(3, "description", { code: "deleted" }, "library"),
  notice(4, "transcript", { code: "cooldown", params: { site: "fixture" } }, "site"),
];

// The task records a frame carries, given the notices.
const withNotices = (frame: string) => {
  if (!frame.includes('"_tag":"task"')) return frame;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v === null || typeof v !== "object") return v;
    const o = v as Record<string, unknown>;
    const next = Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    return o["_tag"] === "task" && Array.isArray(o["notices"])
      ? { ...next, notices: [...(o["notices"] as ReadonlyArray<unknown>), ...notices] }
      : next;
  };
  // A frame is one line of the core's NDJSON, its newline kept.
  return `${JSON.stringify(walk(JSON.parse(frame)))}${frame.endsWith("\n") ? "\n" : ""}`;
};

test("a notice that an extra wasn't made says under its words why: the person turned it off, the file it goes with was had or deleted, or its site's hold", async () => {
  const { page, a11y } = await journey(browser, "failed-download", { everything: true });
  await routeCore(page, undefined, withNotices);
  const details = await openDetails(page);
  const lines = [
    ["The subtitles weren't made", "You turned it off before it finished"],
    ["The thumbnail wasn't made", "The main file was already downloaded"],
    ["The description wasn't made", "The main file was deleted"],
    ["The transcript wasn't made", "Fixture site asked Arroxy to slow down"],
  ] as const;
  // The captures of the window, when asked for: `CAPTURES=<folder>`, named by `CAPTURE_AS`.
  const capture = async (name: string) => {
    const folder = process.env["CAPTURES"];
    if (folder === undefined) return;
    fs.mkdirSync(folder, { recursive: true });
    const as = process.env["CAPTURE_AS"] ?? "after";
    await page.screenshot({ path: path.join(folder, `${as}-${name}.png`) });
  };
  await expect(details.getByText(lines[0][0])).toBeVisible();
  await capture("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await capture("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 420, height: 760 });
  await capture("narrow");
  await page.setViewportSize({ width: 1100, height: 760 });
  for (const [words, why] of lines) {
    const said = details.getByText(words);
    const reason = details.getByText(why, { exact: true });
    await expect(said).toBeVisible();
    await expect(reason).toBeVisible();
    // In its own notice's block, under its words.
    await expect(said.locator("xpath=ancestor::div[contains(@class,'bg-muted')][1]")).toContainText(
      why,
    );
    const [a, b] = await Promise.all([said.boundingBox(), reason.boundingBox()]);
    expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
    expect(b!.x).toBeGreaterThanOrEqual(a!.x);
  }
  await a11y("a download's notices that an extra wasn't made, each with its reason");
});
