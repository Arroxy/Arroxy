import { expect, it } from "vitest";
import { encodeSeen, type Flagged } from "./headroom.ts";
import { type PushedRun, recentSeen, type SeenSource } from "./headroom-history.ts";

// Hand-written stand-ins for what Forgejo answers: runs newest first, and
// each commit's `headroom seen / <job>` status as `encodeSeen` writes it.
const job = "linux suite";
const slow = (test: string): Flagged => ({
  test,
  project: "in process",
  ms: 13_000,
  limit: 30_000,
});
const seenOf = (...tests: ReadonlyArray<string>) => encodeSeen(tests.map(slow), 3000);

const run = (sha: string, more: Partial<PushedRun> = {}): PushedRun => ({
  index_in_repo: 1,
  prettyref: "queue",
  workflow_id: "check.yml",
  commit_sha: sha,
  ...more,
});

const source = (
  pages: ReadonlyArray<ReadonlyArray<PushedRun> | Error>,
  statuses: Readonly<Record<string, string | Error | undefined>>,
): SeenSource => ({
  pushRuns: async (page) => {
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

const shas = async (
  s: SeenSource,
  count = 5,
  skip: ReadonlySet<string> = new Set(),
  failed: (what: string) => void = () => {},
) => (await recentSeen(job, s, { count, skip, failed })).map((r) => r.commit);

it("a job's recent runs are the queue runs of check.yml, one per commit, newest first, at most the count, and none of the commits to skip", async () => {
  const s = source(
    [
      [
        run("a"),
        run("a-again"),
        run("manual", { workflow_id: "manual.yml" }),
        run("on-next", { prettyref: "next" }),
        run("skipped"),
        run("b"),
        run("c"),
      ],
    ],
    {
      a: seenOf("x.test.ts > one"),
      "a-again": seenOf("x.test.ts > one"),
      manual: seenOf("x.test.ts > one"),
      "on-next": seenOf("x.test.ts > one"),
      skipped: seenOf("x.test.ts > one"),
      b: seenOf(),
      c: seenOf(),
    },
  );
  expect(await shas(s, 5, new Set(["skipped"]))).toEqual(["a", "a-again", "b", "c"]);
  expect(await shas(s, 2, new Set(["skipped"]))).toEqual(["a", "a-again"]);
});

it("a run that recorded nothing, or whose statuses can't be read, is passed over and takes no place among the runs", async () => {
  const failed: Array<string> = [];
  const s = source([[run("none"), run("gone"), run("a"), run("b")]], {
    none: undefined,
    gone: new Error("Forgejo answered 404"),
    a: seenOf(),
    b: seenOf(),
  });
  expect(await shas(s, 2, new Set(), (what) => failed.push(what))).toEqual(["a", "b"]);
  expect(failed).toEqual([expect.stringContaining("can't be read: Forgejo answered 404")]);
});

it("a page of runs that can't be listed ends the search with the runs already read, saying so, so that a failure to read hides nothing", async () => {
  const failed: Array<string> = [];
  const s = source([[run("a")], new Error("Forgejo answered 500")], { a: seenOf() });
  expect(await shas(s, 5, new Set(), (what) => failed.push(what))).toEqual(["a"]);
  expect(failed).toEqual([expect.stringContaining("can't be listed past page 1")]);
});

it("a run's record says which tests it saw and whether it was cut short of the list", async () => {
  const s = source([[run("a"), run("b")]], {
    a: seenOf("x.test.ts > one"),
    b: encodeSeen(
      ["one", "two", "three"].map((n) => slow(`x.test.ts > ${n}`)),
      5 + 22 + 2,
    ),
  });
  const [a, b] = await recentSeen(job, s, { count: 2, skip: new Set(), failed: () => {} });
  expect(a?.cut).toBe(false);
  expect(a?.keys.size).toBe(1);
  expect(b?.cut).toBe(true);
});

it("a job's recent runs leave out the runs numbered the asked one or later, which are not earlier ones", async () => {
  const s = source(
    [
      [
        run("newer", { index_in_repo: 12 }),
        run("this", { index_in_repo: 11 }),
        run("older", { index_in_repo: 10 }),
      ],
    ],
    { newer: seenOf(), this: seenOf(), older: seenOf() },
  );
  const found = await recentSeen(job, s, {
    count: 5,
    skip: new Set(),
    before: 11,
    failed: () => {},
  });
  expect(found.map((r) => r.commit)).toEqual(["older"]);
});

it("a job's recent runs count the latest 5 that `accept` takes, not the latest 5 of which some it refuses", async () => {
  const s = source([[run("no1"), run("a"), run("no2"), run("b"), run("c")]], {
    no1: seenOf(),
    a: seenOf(),
    no2: seenOf(),
    b: seenOf(),
    c: seenOf(),
  });
  const found = await recentSeen(job, s, {
    count: 2,
    skip: new Set(),
    accept: (sha) => !sha.startsWith("no"),
    failed: () => {},
  });
  expect(found.map((r) => r.commit)).toEqual(["a", "b"]);
});
