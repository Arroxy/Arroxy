import { expect, it } from "vitest";
import { failingFiles, namesNoTest } from "./decide.ts";
import { type HostedJob, judgeRun } from "./hosted-run.ts";

// Hand-written, after the jobs GitHub's REST API lists for a run of check.yml
// and the logs that workflow keeps.
const job = (name: string, conclusion: string, failed: Readonly<Record<string, string>>) =>
  ({
    id: 1,
    name,
    conclusion,
    steps: [
      { name: "checkout", conclusion: "success" },
      ...Object.entries(failed).map(([step, how]) => ({
        name: step,
        conclusion: how,
        completed_at: "2026-12-24T01:44:32Z",
      })),
      { name: "keep", conclusion: "success" },
    ],
  }) satisfies HostedJob;
const FAIL = (file: string) =>
  ` FAIL  |in process| ${file} > adds\nAssertionError: 1 is not 2\n\n ❯ ${file}:3:1\n\n Tests  1 failed (1)\n`;
const CUT = "▷ started 2026-12-24T01:35:00.000Z packages/core/test/hang.test.ts\n";

const judge = (
  jobs: ReadonlyArray<HostedJob>,
  logs: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
) =>
  judgeRun("failure", jobs, async (j) =>
    logs[j.name] === undefined ? undefined : new Map(Object.entries(logs[j.name]!)),
  );

it("names every failing test of every red job under home's name for the job, whatever became of the others", async () => {
  const verdict = await judge(
    [
      job("windows suite 1", "failure", { check: "failure" }),
      job("windows suite 2", "failure", { check: "failure" }),
      // Its first check's red must not hide its second's.
      job("windows journeys", "failure", { "real tools": "failure", "shell journeys": "failure" }),
      job("linux suite", "cancelled", { check: "cancelled" }),
      job("linux static", "success", {}),
    ],
    {
      "windows suite 1": { check: FAIL("a.test.ts") },
      "windows suite 2": { check: FAIL("b.test.ts") },
      "windows journeys": { tools: FAIL("c.tools.test.ts"), shell: FAIL("d.journey.test.ts") },
    },
  );
  if (verdict.answer !== "red") throw new Error(verdict.answer);
  expect(failingFiles(verdict.failures)).toEqual([
    "a.test.ts",
    "b.test.ts",
    "c.tools.test.ts",
    "d.journey.test.ts",
  ]);
  expect(verdict.failures.filter((l) => /^\S/.test(l))).toEqual([
    "windows suite failed:",
    "windows journeys failed:",
  ]);
});

it("reads a check cut off at its limit as red with the queue's word for that, and not as a test that failed", async () => {
  const verdict = await judge([job("linux suite", "failure", { check: "failure" })], {
    "linux suite": { check: CUT },
  });
  if (verdict.answer !== "red") throw new Error(verdict.answer);
  expect(namesNoTest(verdict.failures)).toBe(true);
  expect(verdict.failures.join("\n")).toContain("hang.test.ts (9.5 min)");
});

it.each<[string, HostedJob, Readonly<Record<string, Readonly<Record<string, string>>>>?]>([
  ["whose machine was lost in a check", job("linux suite", "cancelled", { check: "cancelled" })],
  [
    "whose install failed",
    job("linux suite", "failure", { "install and tools cache": "failure", check: "skipped" }),
  ],
  [
    "whose check failed before its first test",
    job("linux journeys", "failure", { "shell journeys": "failure" }),
    { "linux journeys": { shell: "xvfb-run: error: Xvfb failed to start\n" } },
  ],
  [
    "whose check kept no log",
    job("linux journeys", "failure", { "shell journeys": "failure" }),
    { "linux journeys": {} },
  ],
])("judges nothing by a run %s", async (_, broken, logs = {}) => {
  expect(await judge([broken], logs)).toMatchObject({ answer: "unjudged", why: "broken" });
});
