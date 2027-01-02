import { expect, it } from "vitest";
import { encodeSeen, type Flagged } from "./headroom.ts";
import { type ListedRun, recentSeen, type SeenSource } from "./headroom-history.ts";

// Hand-written stand-ins for what Forgejo answers: runs newest first, and
// each commit's `headroom seen / <job>` status as `encodeSeen` writes it.
const job = "linux suite";
const slow = (test: string): Flagged => ({
  test,
  project: "in process",
  ms: 13_000,
  budget: 30_000,
});
const seenOf = (...tests: ReadonlyArray<string>) => encodeSeen(tests.map(slow), 3000);

const run = (sha: string, more: Partial<ListedRun> = {}): ListedRun => ({
  index_in_repo: 1,
  prettyref: "queue",
  workflow_id: "check.yml",
  commit_sha: sha,
  ...more,
});

const source = (
  pages: ReadonlyArray<ReadonlyArray<ListedRun> | Error>,
  statuses: Readonly<Record<string, string | Error | undefined>>,
): SeenSource => ({
  queueRuns: async (page) => {
    const p = pages[page - 1] ?? [];
    if (p instanceof Error) throw p;
    return p;
  },
  statuses: async (sha) => {
    const s = statuses[sha];
    if (s instanceof Error) throw s;
    return s === undefined ? [] : [{ context: `headroom seen / ${job}`, description: s }];
  },
});

const shas = async (s: SeenSource, count = 5, failed: (what: string) => void = () => {}) =>
  (await recentSeen(job, s, { count, failed })).map((r) => r.commit);

it("a page of runs that can't be listed ends the search with the runs already read, saying so, so that a failure to read hides nothing", async () => {
  const failed: Array<string> = [];
  const s = source([[run("a")], new Error("Forgejo answered 500")], { a: seenOf() });
  expect(await shas(s, 5, (what) => failed.push(what))).toEqual(["a"]);
  expect(failed).toEqual([expect.stringContaining("can't be listed past page 1")]);
});
