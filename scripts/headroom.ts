// Headroom: a test that takes more than `SHARE` of its group's budget
// (vitest.config.ts, `budgets`) on a runner is flagged, as it slows every
// run.  Each gate job of `next` and the queue reads its vitest logs for the
// tests' times and records the flagged ones on its commit (`headroomStatus`,
// by ci-gate.ts as `headroom / <job>`); `pnpm land --status` shows those of
// `next`'s tip, which passed on every queue runner, with whoever last changed
// each test's file.  It flags as well each file past `SLOW_FILE_MS` that
// vitest.config.ts's `slowestFirst` doesn't start first.
//
// A flagged test fails no run: only its time limit, a hang guard, fails it.
// One flagged in at least `FAILING_RUNS` of its job's latest `RECENT_RUNS`
// queue runs (`encodeSeen`) is slow for good: `land --status` names it, and
// the flow files it as an item for whoever last changed it.  A gate job
// fails only for a vitest log none of whose files it could read
// (`someUnreadable`), as a run with no verdict fails.

import { createHash } from "node:crypto";

/** The share of its budget past which a test is flagged. */
export const SHARE = 0.4;

/** A file's time past which it belongs on `slowestFirst`, or it may start late and end its group. */
export const SLOW_FILE_MS = 60_000;

const VITEST_DEFAULT_MS = 5_000;

/** What vitest.config.ts says that headroom reads. */
export interface RunConfig {
  /**
   * Each project's budget for one test, by the name its runs print: its
   * `budgets` entry, else its time limit.
   */
  readonly budgets: ReadonlyMap<string, number>;
  /** The files it starts first. */
  readonly slowestFirst: ReadonlyArray<string>;
}

/** vitest.config.ts's `RunConfig`: loaded only here, so `land` doesn't load vitest. */
export const runConfig = async (): Promise<RunConfig> => {
  const {
    default: config,
    budgets: configured,
    slowestFirst,
  } = await import("../vitest.config.ts");
  const budgets = new Map(
    ((config.test?.projects ?? []) as ReadonlyArray<unknown>).flatMap((p) => {
      const t = (p as { test?: { name?: unknown; testTimeout?: number } }).test;
      return typeof t?.name === "string"
        ? [
            [
              t.name,
              configured[t.name] ?? t.testTimeout ?? config.test?.testTimeout ?? VITEST_DEFAULT_MS,
            ] as const,
          ]
        : [];
    }),
  );
  return { budgets, slowestFirst };
};

/**
 * The first line `ci-gate.ts` puts before the text of a log its job's tests ran
 * on Electron in (the black-box suite's second pass, in Linux's journeys job),
 * so `timedTests` tells those tests from the same files' run on Node.  A red
 * job's report (`ci-gate.ts report`) puts that log's failures last, after this
 * line: every line after it ran on Electron, which a run alone of those tests
 * asks for too (queue/decide.ts, `probeEnv`).
 */
export const ON_ELECTRON = "[the tests of this log ran on Electron]";

export interface Timed {
  readonly project: string;
  /** Its file, then each group it is in and its own name, joined by ` > `, as vitest names it. */
  readonly test: string;
  readonly ms: number;
  /** Its log was an Electron pass's (`ON_ELECTRON`); absent for a run on Node, the default. */
  readonly electron?: true;
}

// eslint-disable-next-line no-control-regex -- the escape is what it strips
const ansi = /\u001b\[[0-9;]*m/g;
// Vitest pads a coloured project badge with spaces. Without colours it
// prints |project| with a single space before the path.
const fileLine = /^ (?:✓|❯|×|↓) +(\|[^|]+\||\S.*?\S ) +(\S+\.test\.ts)\b/;
// Its time, at its end.
const fileTime = / (\d+)ms\s*$/;
/** The summary Vitest ends a run with. */
export const summaryLine = /^ +Test Files +\d/m;
// A test's or group's line under it, two spaces deeper each level: a test
// ends with its time, a group with its count of tests.
const testLine = /^ {3}((?: {2})*)(?:✓|×|❯) (.+?)(?: (\d+)ms)?$/;

/**
 * Every test whose time vitest's default reporter printed in `log`: a
 * passed test only when it was slow (past 300 ms), a failed one always.
 */
export const timedTests = (log: string): ReadonlyArray<Timed> => {
  const out: Array<Timed> = [];
  const electron = log.startsWith(ON_ELECTRON) ? { electron: true as const } : {};
  let file: { project: string; path: string } | undefined;
  const groups: Array<string> = [];
  for (const raw of log.replace(ansi, "").split(/\r?\n/)) {
    const f = fileLine.exec(raw);
    if (f !== null) {
      file = { project: (f[1] ?? "").trim().replace(/^\||\|$/g, ""), path: f[2] ?? "" };
      groups.length = 0;
      continue;
    }
    const t = testLine.exec(raw);
    if (t === null || file === undefined) {
      if (!raw.startsWith("   ")) file = undefined;
      continue;
    }
    const level = (t[1] ?? "").length / 2;
    const name = t[2] ?? "";
    groups.length = level;
    if (t[3] === undefined) groups.push(name.replace(/ \(\d+\)$/, ""));
    else
      out.push({
        project: file.project,
        test: [file.path, ...groups, name].join(" > "),
        ms: Number(t[3]),
        ...electron,
      });
  }
  return out;
};

export interface Flagged extends Timed {
  readonly budget: number;
}

/**
 * The tests in `logs` past `SHARE` of their project's budget, each once at
 * its slowest (a job may run a file in two of its checks), the closest to
 * its budget first.
 */
export const flaggedTests = (
  logs: ReadonlyArray<string>,
  budgets: ReadonlyMap<string, number>,
): ReadonlyArray<Flagged> => {
  const slowest = new Map<string, Flagged>();
  for (const t of logs.flatMap(timedTests)) {
    const budget = budgets.get(t.project);
    if (budget === undefined || t.ms <= SHARE * budget) continue;
    const was = slowest.get(t.test);
    if (was === undefined || t.ms / budget > was.ms / was.budget)
      slowest.set(t.test, { ...t, budget });
  }
  return [...slowest.values()].toSorted((a, b) => b.ms / b.budget - a.ms / a.budget);
};

const seconds = (ms: number) => `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} s`;

/** One flagged test as a status records it and `land --status` reads it back. */
export const describeFlagged = (f: Flagged): string =>
  `${seconds(f.ms)} of ${seconds(f.budget)}${f.electron === true ? " on Electron" : ""}: ${f.test}`;

/** The test a `describeFlagged` line names, with its file and times; undefined for any other line. */
export const readFlagged = (
  line: string,
):
  | {
      readonly test: string;
      readonly file: string;
      readonly ms: number;
      readonly budget: number;
      readonly electron: boolean;
    }
  | undefined => {
  const m = /^([\d.]+) s of ([\d.]+) s( on Electron)?: ((\S+?\.test\.ts)\b.*)$/.exec(line.trim());
  return m === null
    ? undefined
    : {
        test: m[4] ?? "",
        file: m[5] ?? "",
        ms: Number(m[1]) * 1000,
        budget: Number(m[2]) * 1000,
        electron: m[3] !== undefined,
      };
};

export interface TimedFile {
  readonly file: string;
  readonly ms: number;
}

/** The files in `logs` past `SLOW_FILE_MS` that `listed` doesn't name, each once at its slowest, the slowest first. */
export const slowUnlisted = (
  logs: ReadonlyArray<string>,
  listed: ReadonlyArray<string>,
): ReadonlyArray<TimedFile> => {
  const slowest = new Map<string, number>();
  for (const raw of logs.flatMap((log) => log.replace(ansi, "").split(/\r?\n/))) {
    const file = fileLine.exec(raw)?.[2];
    const ms = Number(fileTime.exec(raw)?.[1] ?? 0);
    if (file === undefined || ms <= SLOW_FILE_MS || listed.includes(file)) continue;
    if (ms > (slowest.get(file) ?? 0)) slowest.set(file, ms);
  }
  return [...slowest].map(([file, ms]) => ({ file, ms })).toSorted((a, b) => b.ms - a.ms);
};

/** One `slowUnlisted` file as a status records it and `land --status` reads it back. */
export const describeUnlisted = (f: TimedFile): string =>
  `${seconds(f.ms)}, not on vitest.config.ts's slowestFirst: ${f.file}`;

/** The file a `describeUnlisted` line names, with its time; undefined for any other line. */
export const readUnlisted = (line: string): TimedFile | undefined => {
  const m = /^([\d.]+) s, not on vitest\.config\.ts's slowestFirst: (\S+\.test\.ts)$/.exec(
    line.trim(),
  );
  return m === null ? undefined : { file: m[2] ?? "", ms: Number(m[1]) * 1000 };
};

/** What a job's headroom status says when one of its logs is vitest's but none of its files could be read. */
export const UNREADABLE =
  "unreadable: a vitest log's files weren't recognised (scripts/headroom.ts)";

/** A successful Vitest step must include at least one passing test. */
export const passingVerdict = (log: string): boolean =>
  vitestRead([log]) && /^ +Tests +.*\b[1-9]\d* passed\b/m.test(log.replace(ansi, ""));

/** Whether `logs` hold vitest's files: one ends with its summary and has a file line that parsed. */
export const vitestRead = (logs: ReadonlyArray<string>): boolean =>
  logs.some((log) => {
    const plain = log.replace(ansi, "");
    return summaryLine.test(plain) && plain.split(/\r?\n/).some((l) => fileLine.test(l));
  });

/**
 * Whether one of `logs` ends with vitest's summary but none of its file lines
 * parsed, as after a reporter change, which would otherwise read as no test
 * flagged: what fails a gate job (ci-gate.ts).
 */
export const someUnreadable = (logs: ReadonlyArray<string>): boolean =>
  logs.some((log) => {
    const plain = log.replace(ansi, "");
    return summaryLine.test(plain) && !plain.split(/\r?\n/).some((l) => fileLine.test(l));
  });

/** The last line of a status that left lines out: how many, so whoever reads it knows the list is longer. */
export const cutLine = (left: number): string => `… and ${left} more`;
/** The room a status keeps for `cutLine`, with its newline. */
const CUT_ROOM = 20;
/** How many lines a status's last line says it left out; undefined when it says none, or the cut was in a first line (`…` alone). */
export const readCut = (description: string): number | undefined => {
  const m = /(?:^|\n)… and (\d+) more$/.exec(description);
  return m?.[1] === undefined ? undefined : Number(m[1]);
};

/**
 * A job's headroom status, one line each, at most `max` characters: first
 * `UNREADABLE` when `someUnreadable`, then its flagged tests, the closest to
 * their budget first, then its `slowUnlisted` files, as many whole lines as
 * fit, with `… and N more` for the rest; "none" when none of these.
 */
export const headroomStatus = (
  logs: ReadonlyArray<string>,
  { budgets, slowestFirst }: RunConfig,
  max: number,
): string => {
  const lines = [
    ...(someUnreadable(logs) ? [UNREADABLE] : []),
    ...flaggedTests(logs, budgets).map(describeFlagged),
    ...slowUnlisted(logs, slowestFirst).map(describeUnlisted),
  ];
  if (lines.length === 0) return "none";
  const kept: Array<string> = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > max - CUT_ROOM) break;
    kept.push(line);
    size += line.length + 1;
  }
  if (kept.length === lines.length) return kept.join("\n");
  // A first line longer than the whole status keeps what fits of it.
  return kept.length === 0
    ? `${lines[0]!.slice(0, max - 1)}…`
    : `${kept.join("\n")}\n${cutLine(lines.length - kept.length)}`;
};

const HEADROOM = "headroom / ";
/** The commit status context a job's headroom goes under. */
export const headroomContext = (job: string) => `${HEADROOM}${job}`;
/** The job a headroom status's context names; undefined for any other status. */
export const jobOfHeadroom = (context: string): string | undefined =>
  context.startsWith(HEADROOM) ? context.slice(HEADROOM.length) : undefined;

/** How many of a job's latest queue runs `land --status` looks at, the running one included. */
export const RECENT_RUNS = 5;
/** In how many of them a test must be past `SHARE` of its budget to be slow for good (`land --status`). */
export const FAILING_RUNS = 3;

/**
 * The first line of a job's report when a log's tests couldn't be read failed
 * it (ci-gate.ts), then `UNREADABLE`: no test failed, which the queue reads
 * as no failing test file (queue/decide.ts).
 */
export const HEADROOM_FAILED =
  "headroom: a log whose tests couldn't be read, as a run with no verdict:";

const SEEN = "headroom seen / ";
/**
 * The commit status context under which a queue run's job records which
 * tests it saw past `SHARE`, for the later runs to read (`encodeSeen`).  The
 * statuses are Forgejo's own data, never in the repository's history.
 */
export const seenContext = (job: string) => `${SEEN}${job}`;

/** The short name a queue run records a test by (`encodeSeen`). */
export const seenKey = (test: string) => createHash("sha1").update(test).digest("hex").slice(0, 10);
const SEEN_PREFIX = "seen:";

/**
 * What a queue run's job records of its flagged tests, at most `max`
 * characters: each test as a short hash of its name, the closest to its
 * budget first, as many as fit, with `…` last when some did not.  A hash is
 * enough, as `land --status` looks up only the tests the runs' headroom
 * statuses name.  A cut list says nothing of the tests it left out.
 */
export const encodeSeen = (flagged: ReadonlyArray<Flagged>, max: number): string => {
  const keys: Array<string> = [];
  let size = SEEN_PREFIX.length + CUT.length;
  for (const f of flagged) {
    const key = seenKey(f.test);
    if (size + key.length + 1 > max) break;
    keys.push(key);
    size += key.length + 1;
  }
  return `${SEEN_PREFIX}${[...keys, ...(keys.length < flagged.length ? ["…"] : [])].join(" ")}`;
};
const CUT = " …";

/** The tests `encodeSeen` recorded, as their keys; undefined for any other description. */
export const decodeSeen = (description: string): ReadonlySet<string> | undefined =>
  description.startsWith(SEEN_PREFIX)
    ? new Set(
        description
          .slice(SEEN_PREFIX.length)
          .split(" ")
          .filter((k) => k !== "" && k !== "…"),
      )
    : undefined;
