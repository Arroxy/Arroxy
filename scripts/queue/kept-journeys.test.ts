import { expect, it } from "vitest";
import { keptLine } from "./kept-journeys.ts";

const test = (file: string, name: string) =>
  ` FAIL  |screens| packages/renderer/test/screens/${file}.test.ts > ${name}`;

it("a red run's report counts its failing window journeys and names those the kept ones leave out, and says nothing of other tests", () => {
  const kept = test("crash", "a screen that fails while drawing says so in its place, focused");
  const left = test("fonts", "every face loads");
  expect(keptLine([kept, left, left].join("\n"))).toBe(
    "window journeys: 2 failed, 1 of them outside the kept ones: fonts > every face loads",
  );
  expect(keptLine(kept)).toBe("window journeys: 1 failed, 0 of them outside the kept ones");
  expect(keptLine(" FAIL  |in process| scripts/land.test.ts > lands")).toBeUndefined();
});
