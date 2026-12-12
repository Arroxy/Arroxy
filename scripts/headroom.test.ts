import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { type Exempt, exempt } from "./headroom-exempt.ts";
import {
  aloneFailures,
  decodeSeen,
  encodeSeen,
  headroomFailures,
  headroomStatus,
  overLimit,
  runConfig,
  seenCut,
  seenKey,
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

it("a job's status names each test past 40% of its project's limit once, with its groups as vitest names it, the closest to its limit first", async () => {
  // The same file run by two of the job's checks, as the journeys job runs
  // the real-tool journeys twice.
  expect(headroomStatus([log, log], await runConfig(), 3000)).toBe(flagged.join("\n"));
});

it("a job's status that can't hold every flagged test keeps whole lines, the closest to their limit, and says it left some out, cutting only a first line too long for it", async () => {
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

const nameOf = (line: string) => line.replace(/^[\d.]+ s of \d+ s: /, "");
const names = flagged.map(nameOf);
const failures = (
  logs: ReadonlyArray<string>,
  config: Awaited<ReturnType<typeof runConfig>>,
  authored: ReadonlyArray<string>,
  job = "windows suite",
  allowed: ReadonlyArray<Exempt> = [],
  slowBefore: ReadonlySet<string> = new Set(),
) => headroomFailures(logs, config, new Set(authored), slowBefore, job, allowed);
// What a queue run that saw only these of the log's flagged tests records.
const recorded = async (...tests: ReadonlyArray<number>) => {
  const all = overLimit([log], (await runConfig()).limits);
  return decodeSeen(
    encodeSeen(
      tests.map((i) => all[i]!),
      3000,
    ),
  )!;
};

it("a job's failures are the tests past 40% of their limit that the stack authored, the closest to their limit first, on the first run that sees them", async () => {
  const config = await runConfig();
  expect(failures([log], config, [names[0]!])).toEqual([flagged[0]]);
  expect(failures([log], config, [names[1]!, names[0]!])).toEqual([flagged[0], flagged[1]]);
  expect(failures([log], config, names)).toEqual(flagged);
});

it("a job's failures leave out a slow test the stack didn't author, whatever file it changed and however slow its job's runs were, since no branch made it slow", async () => {
  const config = await runConfig();
  expect(failures([log], config, [])).toEqual([]);
  expect(failures([log], config, ["packages/core/test/other.test.ts > another"])).toEqual([]);
});

it("a job's failures leave out a test one of the latest queue runs already flagged: it was slow before the stack", async () => {
  const config = await runConfig();
  const before = new Set([seenKey(names[0]!), seenKey(names[2]!)]);
  expect(failures([log], config, names, "windows suite", [], before)).toEqual([
    flagged[1],
    flagged[3],
  ]);
});

it("a job's failures include a log whose files couldn't be told apart, whatever the stack authored", async () => {
  const summary = "\n Test Files  5 passed (5)\n";
  const changed = `${log.replace(/^ \S+ .*\.test\.ts.*$/gm, "")}${summary}`;
  expect(failures([changed], await runConfig(), [])).toEqual([UNREADABLE]);
});

it("a run of test files alone fails for each test past 40% of its limit, whoever wrote it, and for a log it couldn't read", async () => {
  const config = await runConfig();
  expect(aloneFailures([log], config)).toEqual(flagged);
  expect(aloneFailures([], config)).toEqual([]);
  // Only the tests asked about, and never one the exempt list names for any job.
  expect(aloneFailures([log], config, new Set([names[1]!]))).toEqual([flagged[1]]);
  const allowed = [{ job: "linux suite", test: names[0]!, fix: "a faster fake" }];
  expect(aloneFailures([log], config, undefined, allowed)).toEqual(flagged.slice(1));
  const summary = "\n Test Files  5 passed (5)\n";
  const unread = `${log.replace(/^ \S+ .*\.test\.ts.*$/gm, "")}${summary}`;
  expect(aloneFailures([unread], config)).toEqual([UNREADABLE]);
});

it("what a queue run records of its flagged tests keeps the closest to their limit first, as many as fit, and reads back as the tests' own set", async () => {
  const all = overLimit([log], (await runConfig()).limits);
  const description = encodeSeen(all, 3000);
  expect(decodeSeen(description)?.size).toBe(all.length);
  expect(seenCut(description)).toBe(false);
  // "seen:" and two 10-character keys with their spaces, and the ` …` that says some were left out.
  const cut = encodeSeen(all, 5 + 22 + 2);
  expect(decodeSeen(cut)).toEqual(await recorded(0, 1));
  expect(seenCut(cut)).toBe(true);
  expect(decodeSeen(encodeSeen([], 3000))).toEqual(new Set());
  expect(decodeSeen("none")).toBeUndefined();
});

it("a job's failures leave out the tests its exempt list names for that job, by their full names, and no test of another job", async () => {
  const config = await runConfig();
  const allowed = [{ job: "windows suite", test: names[0]!, fix: "a faster fake" }];
  expect(failures([log], config, names, "windows suite", allowed)).toEqual(flagged.slice(1));
  expect(failures([log], config, names, "linux suite", allowed)).toEqual(flagged);
  const cut = [{ job: "windows suite", test: names[0]!.slice(0, 40), fix: "a faster fake" }];
  expect(failures([log], config, names, "windows suite", cut)).toHaveLength(4);
});

it("the exempt list names each test once per job, with what will make it fast and a test file the repository has", () => {
  const jobs = new Set(["windows suite", "linux suite", "windows journeys", "linux journeys"]);
  const keys = exempt.map((e) => `${e.job} ${e.test}`);
  expect(new Set(keys).size).toBe(keys.length);
  for (const e of exempt) {
    expect(jobs.has(e.job), e.test).toBe(true);
    expect(e.fix, e.test).toMatch(/^[a-z].* .*[a-z]$/);
    expect(e.fix, e.test).not.toMatch(/\b[OD]\d+\b/);
    const file = e.test.split(" > ")[0] ?? "";
    expect(existsSync(new URL(`../${file}`, import.meta.url)), file).toBe(true);
  }
});

it("a job's failures take the exempt list by default: a test it names for the job passes there and fails in another job", async () => {
  const config = await runConfig();
  const listed = exempt.find(
    (e) =>
      e.job === "windows journeys" &&
      e.test.startsWith("packages/shell/test/packaged.package.test.ts > "),
  );
  const [file, ...names] = (listed?.test ?? "").split(" > ");
  // Hand-written in vitest's plain reporter lines, modeled on the captured log's: one test, 60 s of its 120 s.
  const synthetic = [
    " ✓  packages  packages/shell/test/packaged.package.test.ts (1 tests) 60000ms",
    ...names.slice(0, -1).map((group, i) => `${"  ".repeat(i)}   ✓ ${group} (1)`),
    `${"  ".repeat(names.length - 1)}   ✓ ${names.at(-1)} 60000ms`,
    "",
    " Test Files  1 passed (1)",
  ].join("\n");
  expect(file).toBe("packages/shell/test/packaged.package.test.ts");
  const all = overLimit([synthetic], config.limits);
  expect(all.map((f) => f.test)).toEqual([listed?.test]);
  const authored = new Set([listed?.test ?? ""]);
  expect(headroomFailures([synthetic], config, authored, new Set(), "windows journeys")).toEqual(
    [],
  );
  expect(headroomFailures([synthetic], config, authored, new Set(), "linux journeys")).toHaveLength(
    1,
  );
});
