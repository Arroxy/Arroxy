import { expect, it } from "vitest";
import { KEPT } from "./kept-journeys-list.ts";
import { keptLine, missingKept } from "./kept-journeys.ts";

const test = (file: string, name: string) =>
  ` FAIL  |screens| packages/renderer/test/screens/${file}.test.ts > ${name}`;

it("a red run's report counts its failing window journeys and names those the kept ones leave out, and says nothing of other tests", () => {
  const none = () => [];
  const kept = test("crash", "a screen that fails while drawing says so in its place, focused");
  const left = test("fonts", "every face loads");
  expect(keptLine([kept, left, left].join("\n"), none)).toBe(
    "window journeys: 2 failed, 1 of them outside the kept ones: fonts > every face loads",
  );
  expect(keptLine(kept, none)).toBe("window journeys: 1 failed, 0 of them outside the kept ones");
  expect(keptLine(" FAIL  |in process| scripts/land.test.ts > lands")).toBeUndefined();
});

it("a red run's report names the kept journeys a branch renamed, moved or left out of the walks", () => {
  // Hand-written files that hold every kept journey, not this checkout's: a
  // branch that renames one must not fail this test over the trial's list.
  const files = new Map(
    Object.entries(KEPT).map(([file, starts]) => [
      `${file}.test.ts`,
      starts.map((s) => `test("${s} and more", async () => {`).join("\n"),
    ]),
  );
  const walked = ["fresh", "busy-queue", "ended-downloads", "a", "b", "item-question"];
  const walks = (names: ReadonlyArray<string>) =>
    files.set("pseudo.ts", `const SCENARIOS = ["${names.join('", "')}"];\nconst SHARDS = 6;`);
  const read = (file: string) => files.get(file) ?? "";
  walks(walked);
  expect(missingKept(read)).toEqual([]);

  files.set("crash.test.ts", 'test("a screen that breaks says so", async () => {');
  files.delete("addSeveral.test.ts");
  walks(walked.with(5, "another-question"));
  const starts = missingKept(read).map((k) => k.slice(0, 30));
  expect(starts).toEqual([
    "addSeveral > the Several links",
    "crash > a screen that fails wh",
    "pseudoXA6 > item-question's wi",
    "pseudoXB6 > item-question's wi",
  ]);
  expect(keptLine(test("fonts", "every face loads"), () => ["crash > a screen"])).toBe(
    "window journeys: 1 failed, 1 of them outside the kept ones: fonts > every face loads; 1 kept no longer there: crash > a screen",
  );
});
