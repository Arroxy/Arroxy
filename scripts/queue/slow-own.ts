// The tests of a branch's own files that the Windows run of its real-tool
// tests before the join found past 40% of their limit.  The queue's run
// ejects a branch for such a test (scripts/headroom.ts), so one the run saw
// refuses the join, with the time, before a stack is built on the branch.
// The run's job records its slow tests on its commit as `headroom / <job>`,
// linked to its run (ci-gate.ts, manual.yml's report step).  Linux's run
// isn't judged: that runner runs the heaviest tests 1.5 times slower than
// the queue's (tools-check.ts, `timedOut`).

import type { Status } from "../ci-wait.ts";
import { jobOfHeadroom, readFlagged } from "../headroom.ts";

/** The slow-test lines the run linked to `link` recorded on its commit, as `describeFlagged` words them. */
export const slowOfRun = (statuses: ReadonlyArray<Status>, link: string): ReadonlyArray<string> =>
  statuses
    .filter((s) => jobOfHeadroom(s.context) !== undefined && s.target_url === link)
    .flatMap((s) => s.description.split("\n"))
    .filter((l) => readFlagged(l) !== undefined);

/** `slow` as a verdict carries it: no key when there is none. */
export const slowIn = (slow: ReadonlyArray<string>): { readonly slow?: ReadonlyArray<string> } =>
  slow.length === 0 ? {} : { slow };

/**
 * The branch's own among the slow-test lines `slow`, which refuse its join:
 * those tests of the files `changed` that the branch wrote (`authored` of
 * their full names, the queue's own test of it) and that headroom-exempt.ts
 * doesn't let pass (`exempt`, test names).
 */
export const judgeSlow = (
  slow: ReadonlyArray<string>,
  changed: ReadonlySet<string>,
  authored: (tests: ReadonlyArray<string>) => ReadonlySet<string>,
  exempt: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const read = slow.flatMap((line) => {
    const f = readFlagged(line);
    return f === undefined || !changed.has(f.file) ? [] : [{ line, f }];
  });
  const mine = authored(read.map((r) => r.f.test));
  return read.filter((r) => mine.has(r.f.test) && !exempt.includes(r.f.test)).map((r) => r.line);
};
