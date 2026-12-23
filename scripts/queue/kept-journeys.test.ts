import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { KEPT, keptLine } from "./kept-journeys.ts";

const source = (file: string) =>
  readFileSync(new URL(`../../packages/renderer/test/screens/${file}`, import.meta.url), "utf8");

// The walks' scenarios and how many files share them, read from their source:
// importing it would bring the renderer's types into the scripts'.
const walks = source("pseudo.ts");
const SCENARIOS = [
  ...(/SCENARIOS = \[([^\]]+)\]/.exec(walks)?.[1] ?? "").matchAll(/"([^"]+)"/g),
].map((m) => m[1]);
const SHARDS = Number(/SHARDS = (\d+)/.exec(walks)?.[1]);

const test = (file: string, name: string) =>
  ` FAIL  |screens| packages/renderer/test/screens/${file}.test.ts > ${name}`;

it("each kept journey names exactly one window test there is", () => {
  const wrong = Object.entries(KEPT).flatMap(([file, starts]) => {
    const walk = /^pseudoX([AB])(\d)$/.exec(file);
    const text = source(`${file}.test.ts`);
    return starts.flatMap((start) => {
      if (walk !== null) {
        // A walk's tests are made from its scenarios, split over its files.
        const m =
          /^(.+)'s window in (en-XA|ar-XB) keeps its text in its boxes on (its first|every other)$/;
        const [, scenario, locale] = m.exec(start) ?? [];
        const at = SCENARIOS.findIndex((s) => s === scenario);
        const here =
          at >= 0 &&
          at % SHARDS === Number(walk[2]) - 1 &&
          locale === (walk[1] === "A" ? "en-XA" : "ar-XB");
        return here ? [] : [`${file}: ${start}`];
      }
      const found = ['"', "'", "`"].reduce((n, q) => n + text.split(q + start).length - 1, 0);
      return found === 1 ? [] : [`${file}: ${start} (${found})`];
    });
  });
  expect(wrong).toEqual([]);
});

it("a red run's report counts its failing window journeys and names those the kept ones leave out, and says nothing of other tests", () => {
  const kept = test("crash", "a screen that fails while drawing says so in its place, focused");
  const left = test("fonts", "every face loads");
  expect(keptLine([kept, left, left].join("\n"))).toBe(
    "window journeys: 2 failed, 1 of them outside the kept ones: fonts > every face loads",
  );
  expect(keptLine(kept)).toBe("window journeys: 1 failed, 0 of them outside the kept ones");
  expect(keptLine(" FAIL  |in process| scripts/land.test.ts > lands")).toBeUndefined();
});
