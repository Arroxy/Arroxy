import { describe, expect, it } from "vitest";
import { STRAY } from "../ci-gate.ts";
import { CUT_SHORT } from "../vitest-progress.ts";
import { passesFor, showed } from "./race.ts";

// Hand-written, modeled on a commit's job reports (`failuresOf`) and on the
// job names Forgejo lists for check.yml and screens.yml.
const CORE = "packages/core/test/tasks.test.ts";
const CLI = "packages/cli/test/add.tools.test.ts";
const FAIL = (file: string) => [
  `  FAIL  |core| ${file} > a > b`,
  "    AssertionError: expected 1 to be 2",
  "    at tasks.test.ts:10:3",
];
const job = (values: string, status = "failure") => ({
  name: `check (${values})`,
  run_number: 1,
  status,
});
const LINUX = job("2, linux suite, checks, suite, docker, 50, 40");

describe("passesFor", () => {
  it("each failed file runs three times by itself on each system it failed on, set up as the jobs that failed it there, on the queue's own Windows runner only when that one failed it", () => {
    const failures = [
      "linux suite failed:",
      ...FAIL(CORE),
      "windows suite failed:",
      ...FAIL(CORE),
      "windows journeys failed:",
      ...FAIL(CLI),
      "macos failed:",
      ...FAIL(CORE),
    ];
    const passes = (suiteOn: string) => {
      const out = passesFor(failures, [
        LINUX,
        job(`1, windows suite, suite, ${suiteOn}, 40, 30`),
        job("2, windows journeys, tools, app, windows-hunt, 30, 20"),
        job("5, macos, suite, tools, macos, 55, 45"),
        job("2, linux journeys, tools, docker, 40, 30", "success"),
      ]);
      return "refused" in out ? out.refused : out.passes;
    };
    const run = (runner: string, file: string, runtime: string, like: string) => ({
      runner,
      file,
      repeat: "3",
      runtime,
      like,
    });
    expect(passes("windows-hunt")).toEqual([
      run("docker", CORE, "node", "suite"),
      run("windows", CORE, "electron", "suite"),
      run("macos", CORE, "electron", "suite"),
      run("windows", CLI, "electron", "journeys"),
    ]);
    expect(passes("windows-suite")).toContainEqual(run("windows-suite", CORE, "electron", "suite"));
  });

  it.each([
    ["a source check failed beside the test", [...FAIL(CORE), "  error TS2322: no"], [LINUX]],
    ["a job was cut off at its limit", [...FAIL(CORE), `  ${CUT_SHORT}suite stopped`], [LINUX]],
    ["an error came outside every test", [...FAIL(CORE), `  ${STRAY}`], [LINUX]],
    ["the job's record was too long to keep whole", [...FAIL(CORE), "  …"], [LINUX]],
    ["another job failed and has no report", FAIL(CORE), [LINUX, job("1, windows suite, suite")]],
    ["another job was cancelled", FAIL(CORE), [LINUX, job("1, windows suite, suite", "cancelled")]],
    ["a job was run again by hand", FAIL(CORE), [LINUX, { ...LINUX, status: "success" }]],
    [
      "four files failed",
      ["a", "b", "c", "d"].flatMap((x) => FAIL(`packages/core/test/${x}.test.ts`)),
      [LINUX],
    ],
    ["the file needs the built package", FAIL("packages/shell/test/app.package.test.ts"), [LINUX]],
  ])("no pass alone is offered when %s", (_, lines, tasks) => {
    expect(passesFor(["linux suite failed:", ...lines], tasks)).toHaveProperty("refused");
  });
});

describe("showed", () => {
  const ALONE = job("docker");
  const once = [{ ...ALONE, status: "success" }];
  const REPORT = "manual docker failed:";

  it("a run alone passes only by its first attempt", () => {
    expect(showed("success", [], once)).toBe("passed");
    expect(showed("success", [], [ALONE, ...once])).toBe("failed");
    expect(showed("success", [], [{ ...ALONE, status: "cancelled" }, ...once])).toBe("none");
  });

  it.each([
    ["a test failed", "failure", FAIL(CORE)],
    ["a test failed before it was cancelled", "cancelled", FAIL(CORE)],
    ["its tests hung until the limit", "failure", [`  ${CUT_SHORT}test stopped`]],
    ["its tests passed and one crashed", "failure", ["  Tests  7 passed (7)", `  ${STRAY}`]],
  ])("a run alone in which %s is a failure at once", (_, status, lines) => {
    expect(showed(status, [REPORT, ...lines], [ALONE])).toBe("failed");
  });

  it.each([
    ["was cancelled", "cancelled", []],
    ["failed before its tests", "failure", [REPORT, "  npm error network"]],
    ["left no report", "failure", []],
  ])("a run alone that %s says nothing", (_, status, report) => {
    expect(showed(status, report, [ALONE])).toBe("none");
  });

  it("a failed run alone whose report another run replaced is a failure, since nothing says it tested nothing", () => {
    expect(showed("failure", [], [ALONE], true)).toBe("failed");
  });
});
