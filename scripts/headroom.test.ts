import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  decodeSeen,
  encodeSeen,
  headroomStatus,
  flaggedTests,
  runConfig,
  timedTests,
  UNREADABLE,
} from "./headroom.ts";

// Captured 2026-11-19 with vitest 5.0.5: lines of the check step's log
// (check.log, colours kept) of a queue run's Windows suite job, `zstd -dc`
// of its job log with each line's timestamp cut.  Five files' lines,
// unchanged, but land-queue.test.ts's, cut after its first four tests.
const log = readFileSync(new URL("fixtures/vitest-windows-suite.log", import.meta.url), "utf8");
const sites =
  "4.2 s of 5 s: packages/core/test/sites.test.ts > a gone own probe's signed-in retry waits as pacing when the account's hourly allowance is used up";
const flagged = [
  sites,
  "17 s of 30 s: scripts/land-queue.test.ts > pnpm land: the queue > a red stack of 3 is searched: the branch that breaks it is ejected with 8, its failures and the search said, and the rest land as a stack of their own",
  "12.7 s of 30 s: scripts/land-queue.test.ts > pnpm land: the queue > branches that join while a stack's run is going are tested together in the next stack, with one run, and land together",
  "12.3 s of 30 s: scripts/land-queue.test.ts > pnpm land: the queue > two branches that break only together: the later one is ejected without a run of its own, and the earlier lands",
];

it("reads the plain project badge when Vitest prints no colours", () => {
  const plain = readFileSync(
    new URL("fixtures/vitest-failures-marked.log", import.meta.url),
    "utf8",
  );
  expect(timedTests(plain)).toEqual([
    { project: "in process", test: "scripts/zz-fail.test.ts > adds", ms: 4 },
  ]);
});

it("a job's status names each test past 40% of its project's budget once, with its groups as vitest names it, the closest to its budget first", async () => {
  // The same file run by two of the job's checks, as the journeys job runs
  // the real-tool journeys twice.
  expect(headroomStatus([log, log], await runConfig(), 3000)).toBe(flagged.join("\n"));
});

it("a job's status that can't hold every flagged test keeps whole lines, the closest to their budget, and says it left some out, cutting only a first line too long for it", async () => {
  expect(headroomStatus([log], await runConfig(), 500)).toBe(
    `${flagged.slice(0, 2).join("\n")}\n… and 2 more`,
  );
  expect(headroomStatus([log], await runConfig(), 40)).toBe(`${sites.slice(0, 39)}…`);
});

it("a job's status says a log couldn't be read where vitest ran but none of its files could be told apart, rather than none, above what its other logs flagged", async () => {
  // As a reporter whose lines changed would leave it: vitest's summary
  // (hand-written after the captured run's own), no file.
  const summary = "\n Test Files  5 passed (5)\n";
  const changed = `${log.replace(/^ \S+ .*\.test\.ts.*$/gm, "")}${summary}`;
  expect(headroomStatus([changed], await runConfig(), 3000)).toBe(UNREADABLE);
  expect(headroomStatus([changed, log], await runConfig(), 3000)).toBe(
    [UNREADABLE, ...flagged].join("\n"),
  );
  expect(headroomStatus([`${log}${summary}`], await runConfig(), 3000)).toBe(flagged.join("\n"));
});

it("a job's status names each file past 60 s that vitest.config.ts doesn't start first, once at its slowest, after its flagged tests", async () => {
  const config = await runConfig();
  // land-queue.test.ts, 188 s in the captured log, on the list.
  const listed = { ...config, slowestFirst: ["scripts/land-queue.test.ts"] };
  expect(headroomStatus([log], listed, 3000)).not.toContain("slowestFirst");
  const unlisted = { ...config, slowestFirst: [] };
  // Its time in a second log, 100 s.
  const faster = log.replace(" 188401", " 100000");
  expect(headroomStatus([faster, log], unlisted, 3000)).toBe(
    [
      ...flagged,
      "188.4 s, not on vitest.config.ts's slowestFirst: scripts/land-queue.test.ts",
    ].join("\n"),
  );
});

// What a queue run that saw only these of the log's flagged tests records.
const recorded = async (...tests: ReadonlyArray<number>) => {
  const all = flaggedTests([log], (await runConfig()).budgets);
  return decodeSeen(
    encodeSeen(
      tests.map((i) => all[i]!),
      3000,
    ),
  )!;
};

it("what a queue run records of its flagged tests keeps the closest to their budget first, as many as fit, and reads back as the tests' own set", async () => {
  const all = flaggedTests([log], (await runConfig()).budgets);
  const description = encodeSeen(all, 3000);
  expect(decodeSeen(description)?.size).toBe(all.length);
  expect(description.endsWith("…")).toBe(false);
  // "seen:" and two 10-character keys with their spaces, and the ` …` that says some were left out.
  const cut = encodeSeen(all, 5 + 22 + 2);
  expect(decodeSeen(cut)).toEqual(await recorded(0, 1));
  expect(cut.endsWith("…")).toBe(true);
  expect(decodeSeen(encodeSeen([], 3000))).toEqual(new Set());
  expect(decodeSeen("none")).toBeUndefined();
});
