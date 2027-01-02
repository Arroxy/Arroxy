import { describe, expect, it } from "vitest";
import { DEADLINE_MS, NO_RUN_MS, NO_RUNNER_MS } from "../ci-wait.ts";
import { HEADROOM_FAILED, UNREADABLE } from "../headroom.ts";
import {
  type Action,
  ahead,
  type Blame,
  blame,
  decide,
  failureHeadlines,
  go,
  lostPush,
  failingFiles,
  idleQueue,
  join,
  renew,
  PARK_MS,
  outcomeLine,
  record,
  rerunSpent,
  searchOf,
  endSearch,
  foundBy,
  noteRed,
  type Prefix,
  type Red,
  settle,
  type StackVerdict,
  stackOf,
  stackOrder,
  type View,
  withdraw,
  withdrawUnstaked,
  hold,
  openGroup,
  probed,
  probeRound,
  suspectsOf,
  takes,
  toolsVerdict,
  ungrouped,
} from "./decide.ts";
import type { Replayed } from "./replay.ts";
import { type Entry, emptyState, type Outcome, type Stack, type State } from "./store.ts";

// Shas here are names: a prefix's tip is the names of its entries joined, on
// the `next` they were replayed onto, which is how replay keeps them.
const MINUTE = 60_000;
const NOW = 1_000 * MINUTE;

const view = (
  prefixes: ReadonlyArray<string>,
  verdicts: Readonly<Record<string, StackVerdict>>,
  more: Partial<View> = {},
): View => ({
  prefixes,
  verdictOf: (sha) => verdicts[sha] ?? "none",
  runOf: () => undefined,
  runningOf: () => true,
  queueTip: undefined,
  stackAt: () => undefined,
  brokenOnNext: () => undefined,
  parkable: () => false,
  culprit: () => undefined,
  probe: () => undefined,
  hung: () => undefined,
  reds: [],
  parkedEntries: [],
  now: NOW,
  ...more,
});

/** `brokenOnNext` for a view where only prefix `sha` failed in tests on `next` itself. */
const brokenAt = (sha: string) => (x: string) =>
  x === sha ? "x.test.ts (last changed on next by fix/x)" : undefined;

const stackAt =
  (st: ReadonlyArray<Stack>) =>
  (sha: string): Stack | undefined =>
    st.find((s) => s.sha === sha);

const four = ["a", "a+b", "a+b+c", "a+b+c+d"];

describe("decide", () => {
  it.each<[string, View, Action]>([
    ["no entry waits: nothing to do", view([], {}), { kind: "idle" }],
    ["nothing tested yet: the whole stack is pushed", view(four, {}), { kind: "push", count: 4 }],
    [
      "the largest prefix whose run passed lands, even when a larger one is red",
      view(four, { a: "passed", "a+b": "passed", "a+b+c+d": "red" }),
      { kind: "advance", count: 2 },
    ],
    ["a red first entry is ejected", view(four, { a: "red" }), { kind: "eject" }],
    [
      "a red larger stack whose failing tests one entry changed ejects that entry at once, with no halving",
      view(
        four,
        { "a+b+c+d": "red" },
        { culprit: (sha) => (sha === "a+b+c+d" ? { id: 3, files: ["c.test.ts"] } : undefined) },
      ),
      { kind: "eject", count: 4, id: 3, blame: ["c.test.ts"] },
    ],
    [
      "a red stack the queue's order has since left still ejects the entry its failing tests blame, rather than stack that entry again at the commit that failed",
      view(
        four,
        {},
        {
          reds: ["a+x+b+c"],
          culprit: (sha) => (sha === "a+x+b+c" ? { id: 2, files: ["b.test.ts"] } : undefined),
        },
      ),
      { kind: "eject", sha: "a+x+b+c", id: 2, blame: ["b.test.ts"] },
    ],
    [
      "a red stack the queue's order has since left, in tests that fail on next itself, ejects no one for them, though one entry changed them: its stop was what a fix landed --front ended",
      view(
        four,
        {},
        {
          reds: ["a+x+b+c"],
          brokenOnNext: brokenAt("a+x+b+c"),
          culprit: () => ({ id: 2, files: ["x.test.ts"] }),
        },
      ),
      { kind: "push", count: 4 },
    ],
    [
      "a red larger stack no one entry explains is searched by halving",
      view(four, { "a+b+c+d": "red" }),
      { kind: "push", count: 2 },
    ],
    [
      "a red larger stack no one entry explains starts its failing test alone on every tip before any halving",
      view(
        four,
        { "a+b+c+d": "red" },
        { probe: () => ({ kind: "start", file: "x.test.ts", runner: "docker" }) },
      ),
      { kind: "probe", count: 4, counts: [1, 2, 3, 4], file: "x.test.ts" },
    ],
    [
      "a failing test alone is started on the runner kind the red job was",
      view(
        four,
        { "a+b+c+d": "red" },
        { probe: () => ({ kind: "start", file: "x.test.ts", runner: "windows-suite" }) },
      ),
      { kind: "probe", count: 4, counts: [1, 2, 3, 4], file: "x.test.ts", runner: "windows-suite" },
    ],
    [
      "the test's runs alone going are waited for, with nothing pushed to queue",
      view(four, { "a+b+c+d": "red" }, { probe: () => ({ kind: "going" }) }),
      { kind: "wait", sha: "a+b+c+d", probing: true },
    ],
    [
      "the entry the runs alone name is ejected on blame at once, with no halving",
      view(
        four,
        { "a+b+c+d": "red" },
        { probe: () => ({ kind: "found", id: 2, file: "x.test.ts" }) },
      ),
      { kind: "eject", count: 4, id: 2, blame: ["x.test.ts"], alone: true },
    ],
    [
      "an entry whose files explain the failure is ejected on that, without running anything",
      view(
        four,
        { "a+b+c+d": "red" },
        {
          culprit: () => ({ id: 3, files: ["c.test.ts"] }),
          probe: () => ({ kind: "start", file: "c.test.ts", runner: "docker" }),
        },
      ),
      { kind: "eject", count: 4, id: 3, blame: ["c.test.ts"] },
    ],
    [
      "an entry whose failing tests run alone first starts them alone rather than being ejected",
      view(
        four,
        { "a+b+c+d": "red" },
        {
          culprit: () => ({ id: 3, files: ["x.test.ts"], through: true, aloneFirst: true }),
          probe: () => ({ kind: "start", file: "x.test.ts", runner: "windows-suite" }),
        },
      ),
      { kind: "probe", count: 4, counts: [1, 2, 3, 4], file: "x.test.ts", runner: "windows-suite" },
    ],
    [
      "an entry whose failing tests run alone first is ejected on blame when they can't run alone",
      view(
        four,
        { "a+b+c+d": "red" },
        { culprit: () => ({ id: 3, files: ["x.test.ts"], through: true, aloneFirst: true }) },
      ),
      { kind: "eject", count: 4, id: 3, blame: ["x.test.ts"], through: true },
    ],
    [
      "an entry whose failing tests run alone first isn't blamed when those runs can't tell whose break it is: the stack is halved",
      view(
        four,
        { "a+b+c+d": "red" },
        {
          culprit: () => ({ id: 3, files: ["x.test.ts"], through: true, aloneFirst: true }),
          probe: () => ({ kind: "unclear" }),
        },
      ),
      { kind: "push", count: 2 },
    ],
    [
      "tests that fail on next itself stop the queue before any blame",
      view(
        four,
        { "a+b+c+d": "red" },
        { brokenOnNext: brokenAt("a+b+c+d"), culprit: () => ({ id: 3, files: ["c.test.ts"] }) },
      ),
      {
        kind: "stop",
        sha: "a+b+c+d",
        ids: [],
        why: expect.stringContaining("fail on next itself"),
      },
    ],
    [
      "a red first entry that nothing points at is parked, not ejected",
      view(four, { a: "red" }, { parkable: (sha) => sha === "a" }),
      { kind: "park" },
    ],
    [
      "a stack of the other entries is pushed while one waits parked on its red commit",
      view(["n+a+c"], {}, { parkedEntries: [{ id: 2, sha: "n+a+b", at: NOW, why: "w" }] }),
      { kind: "push", count: 1 },
    ],
    [
      "entries that are all parked, with next unmoved, are waited on for 30 minutes",
      view([], {}, { parkedEntries: [{ id: 3, sha: "n+d", at: NOW - 29 * MINUTE, why: "w" }] }),
      { kind: "parked" },
    ],
    [
      "parked entries still waiting after 30 minutes stop the queue, saying why, for their callers",
      view(
        [],
        {},
        {
          parkedEntries: [
            { id: 3, sha: "n+d", at: NOW - PARK_MS, why: "d: quarantine it" },
            { id: 4, sha: "n+e", at: NOW - 40 * MINUTE, why: "e: quarantine it" },
          ],
        },
      ),
      { kind: "stop", sha: "n+e", ids: [3, 4], why: "e: quarantine it" },
    ],
    [
      "the smallest red prefix decides: tests on next itself in a larger red one don't stop the search",
      view(
        four,
        { "a+b": "red", "a+b+c+d": "red" },
        { queueTip: "a+b", brokenOnNext: brokenAt("a+b+c+d") },
      ),
      { kind: "push", count: 1 },
    ],
    [
      "a red stack of 4 is halved: the first 2 are pushed",
      view(four, { "a+b+c+d": "red" }, { queueTip: "a+b+c+d" }),
      { kind: "push", count: 2 },
    ],
    [
      "a red prefix of 2 is halved to the first entry",
      view(four, { "a+b": "red", "a+b+c+d": "red" }, { queueTip: "a+b" }),
      { kind: "push", count: 1 },
    ],
    [
      "a red prefix of 3 is halved to the first entry",
      view(["a", "a+b", "a+b+c"], { "a+b+c": "red" }, { queueTip: "a+b+c" }),
      { kind: "push", count: 1 },
    ],
    [
      "nothing is pushed while a run on queue is going: a push would cancel it",
      view(four, { old: "going" }, { queueTip: "old" }),
      { kind: "wait", sha: "old" },
    ],
    [
      "a run going on queue of a commit this queue never pushed holds the queue rather than wait on it or push over it: something else pushes queue",
      view(four, { theirs: "going" }, { queueTip: "theirs", foreignTip: true }),
      {
        kind: "held",
        why: "queue holds theirs, which this queue never pushed, and its run is going: another land queue, or a person, pushes queue. Stop it; once no run on queue is going, pnpm land --go moves this queue again",
      },
    ],
    [
      "a commit this queue never pushed whose run ended is pushed over: no run is cancelled",
      view(four, { theirs: "passed" }, { queueTip: "theirs", foreignTip: true }),
      { kind: "push", count: 4 },
    ],
    [
      "a held queue moves nothing, though a stack passed: whoever held it lets it go",
      view(
        four,
        { "a+b+c+d": "passed" },
        { queueTip: "a+b+c+d", held: "by hand: next is replaced" },
      ),
      { kind: "held", why: "by hand: next is replaced" },
    ],
    [
      "a newcomer behind a stack whose run hasn't shown within 3 minutes of its push waits for that run: a stack closes when its run starts",
      view(
        ["a", "a+b"],
        {},
        {
          queueTip: "a",
          stackAt: stackAt([{ sha: "a", ids: [], tips: [], pushed: NOW - 5_000 }]),
        },
      ),
      { kind: "wait", sha: "a" },
    ],
    [
      "a newcomer behind a dispatched stack whose run hasn't shown within 3 minutes of the dispatch waits for that run",
      view(
        ["a", "a+b"],
        {},
        {
          queueTip: "a",
          stackAt: stackAt([
            { sha: "a", ids: [], tips: [], pushed: NOW - 20 * MINUTE, dispatched: NOW - 5_000 },
          ]),
        },
      ),
      { kind: "wait", sha: "a" },
    ],
    [
      "a pushed stack whose run hasn't shown within 3 minutes is waited for",
      view(
        four,
        {},
        {
          queueTip: "a+b+c+d",
          stackAt: stackAt([{ sha: "a+b+c+d", ids: [], tips: [], pushed: NOW - NO_RUN_MS + 1 }]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d" },
    ],
    [
      "a pushed stack with no run after 3 minutes gets a dispatch, not a second push",
      view(
        four,
        {},
        {
          queueTip: "a+b+c+d",
          stackAt: stackAt([{ sha: "a+b+c+d", ids: [], tips: [], pushed: NOW - NO_RUN_MS - 1 }]),
        },
      ),
      { kind: "dispatch", count: 4 },
    ],
    [
      "a run cancelled with no failure gets a dispatch",
      view(
        four,
        { "a+b+c+d": "cancelled" },
        {
          queueTip: "a+b+c+d",
          stackAt: stackAt([{ sha: "a+b+c+d", ids: [], tips: [], pushed: NOW - 10 * MINUTE }]),
        },
      ),
      { kind: "dispatch", count: 4 },
    ],
    [
      "a run started by hand long after the dispatch, as a stop says to, is waited for: the deadline counts only while a job runs",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - 3 * DEADLINE_MS,
              dispatched: NOW - 2 * DEADLINE_MS,
              going: { run: 7, seen: NOW - 2 * DEADLINE_MS },
            },
          ]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d", run: 9, running: true },
    ],
    [
      "a run that has waited for a runner for hours is waited for: the deadline counts only while a job runs",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          runningOf: () => false,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - 5 * 60 * MINUTE,
              going: { run: 9, seen: NOW - 5 * 60 * MINUTE },
            },
          ]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d", run: 9, running: false },
    ],
    [
      "a run that waited over 6 hours for a runner but started 30 minutes ago is waited for",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          runningOf: () => true,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - NO_RUNNER_MS - 2,
              going: { run: 9, seen: NOW - NO_RUNNER_MS - 1, started: NOW - 30 * MINUTE },
            },
          ]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d", run: 9, running: true },
    ],
    [
      "a run started by hand long after the push, as a stop says to, is waited for",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          stackAt: stackAt([{ sha: "a+b+c+d", ids: [], tips: [], pushed: NOW - 2 * DEADLINE_MS }]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d", run: 9, running: true },
    ],
    [
      "a run first seen 7 hours ago, waiting for a runner between jobs for 30 minutes, is waited for: the 6 hours count from when it began waiting",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          runningOf: () => false,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - 7 * 60 * MINUTE,
              going: { run: 9, seen: NOW - 7 * 60 * MINUTE, waiting: NOW - 30 * MINUTE },
            },
          ]),
        },
      ),
      { kind: "wait", sha: "a+b+c+d", run: 9, running: false },
    ],
  ])("%s", (_n, v, action) => {
    expect(decide(v)).toEqual(action);
  });

  it.each<[string, View, RegExp]>([
    [
      "no run after a push and a dispatch",
      view(
        four,
        {},
        {
          queueTip: "a+b+c+d",
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - 20 * MINUTE,
              dispatched: NOW - 10 * MINUTE,
            },
          ]),
        },
      ),
      /no run .* after a push and a dispatch/,
    ],
    [
      "a run cancelled again after its dispatch",
      view(
        four,
        { "a+b+c+d": "cancelled" },
        {
          queueTip: "a+b+c+d",
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - 20 * MINUTE,
              dispatched: NOW - 10 * MINUTE,
            },
          ]),
        },
      ),
      /ended with no verdict again after a dispatch/,
    ],
    [
      "a cancelled stack that queue has moved on from, which is never pushed again",
      view(four, { "a+b+c+d": "cancelled" }, { queueTip: "other" }),
      /ended with no verdict, and queue has moved on/,
    ],
    [
      "a run with a job running past its deadline without a break",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - DEADLINE_MS - 2,
              going: { run: 9, seen: NOW - DEADLINE_MS - 1, started: NOW - DEADLINE_MS - 1 },
            },
          ]),
        },
      ),
      /had a job running for 80 minutes without a break/,
    ],
    [
      "a run no runner picked up in 6 hours between jobs",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          runningOf: () => false,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - NO_RUNNER_MS - DEADLINE_MS,
              going: {
                run: 9,
                seen: NOW - NO_RUNNER_MS - DEADLINE_MS,
                waiting: NOW - NO_RUNNER_MS - 1,
              },
            },
          ]),
        },
      ),
      /no runner picked up the run .* in 6 hours/,
    ],
    [
      "a run no runner picked up in 6 hours",
      view(
        four,
        { "a+b+c+d": "going" },
        {
          queueTip: "a+b+c+d",
          runOf: () => 9,
          runningOf: () => false,
          stackAt: stackAt([
            {
              sha: "a+b+c+d",
              ids: [],
              tips: [],
              pushed: NOW - NO_RUNNER_MS - 2,
              going: { run: 9, seen: NOW - NO_RUNNER_MS - 1 },
            },
          ]),
        },
      ),
      /no runner picked up the run .* in 6 hours/,
    ],
  ])("the queue stops on %s, saying what a person must do before pnpm land", (_n, v, why) => {
    const a = decide(v);
    expect(a.kind).toBe("stop");
    expect(a.kind === "stop" ? a.why : "").toMatch(why);
    expect(a.kind === "stop" ? a.why : "").toMatch(/then run pnpm land$/);
  });

  describe("a red stack whose failing test passed alone on every tip", () => {
    const tip = "a+b+c+d";
    const green = (probe: Partial<NonNullable<Stack["probe"]>> = {}, more: Partial<Stack> = {}) =>
      stackAt([
        {
          sha: tip,
          ids: [],
          tips: [],
          pushed: NOW - 30 * MINUTE,
          probe: { file: "x.test.ts", at: NOW - 10 * MINUTE, tips: four, ...probe },
          ...more,
        },
      ]);
    const decided = (more: Partial<View>) =>
      decide(view(four, { [tip]: "red" }, { probe: () => ({ kind: "green" }), ...more }));

    it.each<[string, Partial<View>, Action["kind"], Partial<Action>?]>([
      [
        "gets one more run of its own, dispatched on queue, naming the red run it replaces",
        { queueTip: tip, runOf: () => 7, stackAt: green() },
        "rerun",
        { count: 4, run: 7 },
      ],
      [
        "is halved as any red when queue holds another stack, which a dispatch would run instead",
        { queueTip: "a+b+c", stackAt: green() },
        "push",
        { count: 2 },
      ],
      [
        "waits for the new run to show for 3 minutes while the red one is still the newest",
        {
          queueTip: tip,
          runOf: () => 7,
          stackAt: green({ rerun: { at: NOW - 1_000, run: 7 } }),
        },
        "wait",
      ],
      [
        "stops when the new run never showed",
        {
          queueTip: tip,
          runOf: () => 7,
          stackAt: green({ rerun: { at: NOW - 2 * NO_RUN_MS, run: 7 } }),
        },
        "stop",
      ],
      [
        "is halved as before when the new run is red in the test too, with no third run",
        {
          queueTip: tip,
          runOf: () => 8,
          stackAt: green({ rerun: { at: NOW - 20 * MINUTE, run: 7 } }),
        },
        "push",
        { count: 2 },
      ],
    ])("%s", (_n, more, kind, expected) => {
      const a = decided(more);
      expect(a.kind).toBe(kind);
      if (expected !== undefined) expect(a).toMatchObject(expected);
    });
  });

  describe("a red stack whose record names no failing test", () => {
    const tip = "a+b+c+d";
    const queueTest = "packages/renderer/test/screens/queue.test.ts";
    // Modeled on ci-gate.ts's `cutShort` line for a Windows suite stopped at
    // its step's limit with no summary, the files it was still running last.
    const cut = (running: string, job = "windows suite"): ReadonlyArray<string> => [
      `${job} failed:`,
      `  cut short: check stopped at 14:31:07Z, 29.8 min after its first file started, with no summary: its step's limit, or a kill such as exit 137 (out of memory); still running: ${running}`,
    ];
    const hang = cut(
      `${queueTest} (21.4 min), packages/renderer/test/screens/settings.test.ts (9.0 min)`,
    );
    // An outage: the jobs lost their runners before their report step, so none recorded a failure.
    const outage: ReadonlyArray<string> = [];
    // Hand-written on the model of ci-gate.ts's `failureSummary`: a log's last lines.
    const typecheck = [
      "checks and suite failed:",
      "  scripts/land.ts(12,3): error TS2305: Module './git.ts' has no exported member 'gitOld'.",
      "   ELIFECYCLE  Command failed with exit code 2.",
    ];
    const unreadable = ["linux suite failed:", `  ${HEADROOM_FAILED}`, `  ${UNREADABLE}`];
    const mixed = [
      "linux suite failed:",
      "  FAIL  |in process| scripts/a.test.ts > adds",
      ...cut(`${queueTest} (21.4 min)`),
    ];
    // ci-gate.ts cuts a record past its status's size with "…", mid-list.
    const truncated = cut(`${queueTest} (21.4 min), packages/renderer/test/scr…`);
    const at = (
      sha: string,
      failures: ReadonlyArray<string>,
      first?: ReadonlyArray<string>,
    ): View["stackAt"] =>
      stackAt([
        {
          sha,
          ids: sha === tip ? [1, 2, 3, 4] : [1],
          tips: [],
          pushed: NOW - 30 * MINUTE,
          failed: { link: "https://run/8", failures, run: first === undefined ? 7 : 8 },
          ...(first === undefined
            ? {}
            : {
                probe: {
                  file: "",
                  at: NOW - 20 * MINUTE,
                  tips: [],
                  rerun: { at: NOW - 20 * MINUTE, run: 7 },
                  noVerdict: { failures: first },
                },
              }),
        },
      ]);
    const red = (
      sha: string,
      failures: ReadonlyArray<string>,
      first?: ReadonlyArray<string>,
      more: Partial<View> = {},
    ) =>
      decide(
        view(
          four,
          { [sha]: "red" },
          {
            queueTip: sha,
            runOf: () => (first === undefined ? 7 : 8),
            stackAt: at(sha, failures, first),
            ...more,
          },
        ),
      );

    it.each<[string, ReadonlyArray<string>, Partial<Action>]>([
      [
        "cut short gets one more run of its own, naming the red run it replaces",
        hang,
        { kind: "rerun", count: 4, run: 7, unnamed: true },
      ],
      [
        "an outage's, no job's record at all, gets one more run of its own",
        outage,
        { kind: "rerun", count: 4, run: 7, unnamed: true },
      ],
      [
        "cut short with its list cut to fit gets one more run of its own",
        truncated,
        { kind: "rerun", count: 4, run: 7, unnamed: true },
      ],
      ["a typecheck's tail is searched as before", typecheck, { kind: "push", count: 2 }],
      [
        "a log the headroom rule couldn't read is searched as before",
        unreadable,
        { kind: "push", count: 2 },
      ],
      [
        "one job naming a failing test, another cut short, is searched as before",
        mixed,
        { kind: "push", count: 2 },
      ],
    ])("%s", (_n, failures, expected) => {
      expect(red(tip, failures)).toMatchObject(expected);
    });

    it("of one entry alone gets one more run of its own before it is ejected", () => {
      expect(red("a", hang)).toMatchObject({ kind: "rerun", count: 1, run: 7, unnamed: true });
    });

    it("lands when that run passes", () => {
      expect(
        decide(
          view(
            four,
            { [tip]: "passed" },
            { queueTip: tip, runOf: () => 8, stackAt: at(tip, hang, hang) },
          ),
        ),
      ).toEqual({ kind: "advance", count: 4 });
    });

    it.each<
      [string, string, ReadonlyArray<string>, ReadonlyArray<string>, Partial<View>, Partial<Action>]
    >([
      [
        "is searched as any red when that run is red in a named test",
        tip,
        mixed,
        hang,
        {},
        { kind: "push", count: 2 },
      ],
      [
        "is searched as any red when that run is cut short alike, the same job with the same files still running: a breakage that repeats",
        tip,
        hang,
        hang,
        {},
        { kind: "push", count: 2 },
      ],
      [
        "ejects the one entry a file still running both times points at, changed or imported directly",
        tip,
        cut(`${queueTest} (20.0 min)`),
        hang,
        { hung: (_sha, files) => (files.join() === queueTest ? { id: 2 } : undefined) },
        { kind: "eject", count: 4, id: 2, blame: [queueTest] },
      ],
      [
        "is held, blaming no one, when that run is an outage too",
        tip,
        outage,
        outage,
        {},
        { kind: "held", sha: tip },
      ],
      [
        "is held, blaming no one, when that run was cut short with other files running",
        tip,
        cut("packages/renderer/test/screens/addList.test.ts (21.4 min)"),
        hang,
        {},
        { kind: "held", sha: tip },
      ],
      [
        "is held, blaming no one, when both lists were cut to fit, which name no file for certain",
        tip,
        truncated,
        truncated,
        { hung: () => ({ id: 2 }) },
        { kind: "held", sha: tip },
      ],
      [
        "of one entry alone, cut short alike again, is ejected as any red of one entry",
        "a",
        hang,
        hang,
        {},
        { kind: "eject" },
      ],
      [
        "of one entry alone is held, ejecting no one, when that run is an outage",
        "a",
        outage,
        hang,
        {},
        { kind: "held", sha: "a" },
      ],
    ])("%s", (_n, sha, failures, first, more, expected) => {
      const a = red(sha, failures, first, more);
      expect(a).toMatchObject(expected);
      if (a.kind === "held") expect(a.why).toContain("pnpm land --go runs the stack again");
    });
  });
});

const entry = (id: number, branch: string, more: Partial<Entry> = {}): Entry => ({
  id,
  branch,
  base: "base",
  vetted: `${branch}-1`,
  caller: { pid: 100 + id, start: "Fri Nov 13 09:00:00 2026" },
  joined: NOW - MINUTE,
  ...more,
});

const state = (entries: ReadonlyArray<Entry>, stacks: ReadonlyArray<Stack> = []): State => ({
  ...emptyState,
  seq: entries.length,
  entries,
  stacks,
});

describe("stackOf with an entry whose parent left the queue", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });
  const caller = { pid: 7, start: null };

  it.each<[string, Outcome]>([
    [
      "ejected",
      { kind: "ejected", at: NOW, sha: "n+p", link: "https://run/4", failures: [], flake: false },
    ],
    ["in conflict with next", { kind: "conflict", at: NOW, files: ["x.ts"] }],
    ["withdrawn", { kind: "withdrawn", at: NOW, by: "request" }],
  ])(
    "holds the entry out of every stack while the parent's newest entry is out of the queue, %s, and stacks it right behind the parent once the parent joins again",
    (_n, outcome) => {
      const left = entry(1, "p", { outcome });
      const s = state([left, entry(2, "c", { after: "p" }), entry(3, "o")]);
      expect(stackOf("n", s.entries, replayed, none).map((p) => p.ids)).toEqual([[3]]);
      // In the order the queue makes stacks from, which must keep the parent that left.
      expect(stackOf("n", stackOrder(s), replayed, none).map((p) => p.ids)).toEqual([[3]]);

      const again = join(s, { branch: "p", base: "base", vetted: "p-2", caller, now: NOW });
      expect(stackOf("n", again.state.entries, replayed, none).map((p) => p.ids)).toEqual([
        [3],
        [3, 4],
        [3, 4, 2],
      ]);
    },
  );
});

describe("toolsVerdict", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });
  const caller = { pid: 7, start: null };
  const red = { failed: "https://run/4" };
  const waiting = state([entry(1, "p", { vetted: "p-1", caller }), entry(2, "c", { after: "p" })]);
  const inStack = state(waiting.entries, [{ sha: "n+p", ids: [1], tips: ["n+p"] }]);

  it("takes a waiting branch whose tests failed out of the queue, naming the run, and holds the branches behind it until it joins again", () => {
    const r = toolsVerdict(waiting, "p", "p-1", caller, NOW, red);

    expect(r.at).toBe("refused");
    expect(r.state.entries[0]?.outcome).toEqual({
      kind: "withdrawn",
      at: NOW,
      by: "check",
      why: "https://run/4",
    });
    expect(r.lines.join("\n")).toContain("https://run/4");
    expect(stackOf("n", r.state.entries, replayed, none)).toEqual([]);
    const again = join(r.state, { branch: "p", base: "base", vetted: "p-2", caller, now: NOW });
    expect(stackOf("n", again.state.entries, replayed, none).map((x) => x.ids)).toEqual([
      [3],
      [3, 2],
    ]);
  });

  it.each<[string, State, string, number, string]>([
    ["a stack that may land the branch holds it", inStack, "p-1", 7, "stacked"],
    ["a newer commit has taken its place", waiting, "p-0", 7, "gone"],
    ["another landing has taken its entry over", waiting, "p-1", 8, "gone"],
  ])("changes nothing for a red once %s", (_n, s, vetted, pid, at) => {
    const r = toolsVerdict(s, "p", vetted, { pid, start: null }, NOW, red);
    expect(r).toMatchObject({ at, lines: [] });
    expect(r.state).toBe(s);
  });

  it("gives up a red newer commit that waits to take a stacked one's place, and leaves the stacked one", () => {
    const newer = join(inStack, {
      branch: "p",
      base: "base",
      vetted: "p-2",
      caller,
      now: NOW,
    }).state;

    const r = toolsVerdict(newer, "p", "p-2", caller, NOW, red);

    expect(r.at).toBe("refused");
    expect(r.state.entries[0]).toMatchObject({ vetted: "p-1" });
    expect(r.state.entries[0]?.outcome).toBeUndefined();
    expect(r.state.entries[0]?.newer).toBeUndefined();
  });
});

describe("stackOf while a red stack is searched", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });

  // a and b are the search's suspects, c was cleared from it, e joined after the red stack.
  it.each<[string, ReadonlyArray<string>]>([
    ["ahead of the suspects", ["c", "a", "b", "e"]],
    ["between the suspects", ["a", "c", "b", "e"]],
    ["behind the suspects", ["a", "b", "c", "e"]],
  ])(
    "makes its prefixes of the search's suspects alone, in their order, ending in the red stack, with a cleared entry %s left waiting, as is every entry behind them",
    (_, lineup) => {
      const waiting = lineup.map((b, i) => entry(i + 1, b));
      const id = (b: string) => waiting.find((e) => e.branch === b)?.id ?? 0;
      const ids = lineup.slice(0, 3).map(id);
      const red = { sha: "red", ids, tips: ["red1", "red2", "red"] };
      expect(
        stackOf("n", waiting, replayed, none, { search: { red, suspects: [id("a"), id("b")] } }),
      ).toEqual([{ sha: "n+a", ids: [id("a")], tips: ["n+a"] }, red]);
    },
  );

  it("makes its prefixes as with no search when a suspect won't replay without a cleared entry", () => {
    const waiting = ["c", "a", "b"].map((b, i) => entry(i + 1, b));
    const needsC = (onto: string, e: Entry): Replayed =>
      e.branch === "b" && !onto.includes("c")
        ? { kind: "conflict", files: ["f"] }
        : { kind: "tip", sha: `${onto}+${e.branch}` };
    const red = { sha: "n+c+a+b", ids: [1, 2, 3], tips: ["n+c", "n+c+a", "n+c+a+b"] };
    expect(stackOf("n", waiting, needsC, none, { search: { red, suspects: [2, 3] } })).toEqual(
      stackOf("n", waiting, needsC, none),
    );
  });
});

describe("searchOf", () => {
  const cleared: Stack = {
    sha: "n+c+a+b",
    ids: [1, 2, 3],
    tips: ["n+c", "n+c+a", "n+c+a+b"],
    failed: { link: "https://run/5", failures: ["linux suite failed:", "  FAIL  x.test.ts > x"] },
    cleared: [1],
  };
  const red = { sha: cleared.sha, ids: cleared.ids, tips: cleared.tips };
  const left = {
    kind: "ejected",
    at: NOW,
    sha: "n+a",
    link: "",
    failures: [],
    flake: false,
  } as const;

  it.each<[string, ReadonlyArray<Entry>, boolean, ReturnType<typeof searchOf>]>([
    [
      "holds while every suspect waits on the next it was red on",
      [entry(1, "c"), entry(2, "a"), entry(3, "b")],
      true,
      { red, suspects: [2, 3] },
    ],
    [
      "ends once a suspect leaves the queue",
      [entry(1, "c"), entry(2, "a", { outcome: left }), entry(3, "b")],
      true,
      undefined,
    ],
    ["ends once next has moved", [entry(1, "c"), entry(2, "a"), entry(3, "b")], false, undefined],
  ])("a red stack's search %s", (_, entries, current, expected) => {
    expect(searchOf(state(entries, [cleared]), () => current)).toEqual(expected);
  });
});

describe("a search's end and the entry a run alone names in it", () => {
  const red = { sha: "n+a+c+b", ids: [1, 2, 3], tips: ["n+a", "n+a+c", "n+a+c+b"] };
  // a and b, with c cleared behind them.
  const behind = { sha: "n+a+b+c", ids: [1, 3, 2], tips: ["n+a", "n+a+b", "n+a+b+c"] };

  it("a stop ends the search: the cleared entry takes its place in the stacks again, and the queue's order is its own", () => {
    const s = state(
      [entry(1, "a"), entry(2, "c"), entry(3, "b")],
      [{ ...red, failed: { link: "https://run/5", failures: [] }, cleared: [2] }],
    );
    const ended = endSearch(s, red.sha);
    expect(searchOf(ended.state, () => true)).toBeUndefined();
    expect(ended.lines).toEqual([
      "the search of n+a+c+b ends as the queue stops: c takes its place in the stacks again",
    ]);
  });

  it.each<[string, ReadonlyArray<Prefix>, number, number]>([
    [
      "the red stack's tip names its last suspect, not the cleared entry its tip ends in",
      [{ sha: "n+a", ids: [1], tips: ["n+a"] }, behind],
      2,
      3,
    ],
    [
      "a suspect's own prefix names that suspect",
      [{ sha: "n+a", ids: [1], tips: ["n+a"] }, red],
      1,
      1,
    ],
    [
      "in prefixes made as with no search, since a suspect won't stack without a cleared entry, the tip names the entry it adds, a cleared one too",
      [
        { sha: "n+a", ids: [1], tips: ["n+a"] },
        { sha: "n+a+c", ids: [1, 2], tips: ["n+a", "n+a+c"] },
        red,
      ],
      2,
      2,
    ],
  ])("%s", (_, prefixes, count, expected) => {
    // The search's red stack is the last prefix; c, entry 2, was cleared from it.
    const red = prefixes.at(-1) ?? behind;
    expect(foundBy(prefixes, count, { red, suspects: [1, 3] })).toBe(expected);
  });
});

/** `stackOf`'s `queueCode` when no entry changes queue code. */
const none = (): boolean => false;

describe("stackOf", () => {
  const onto = (onto: string, e: Entry): Replayed => ({ kind: "tip", sha: `${onto}+${e.branch}` });
  it("stacks up to 20 entries with no queue code in join order, each on the one before, skipping one that conflicts with those ahead of it or repeats their changes", () => {
    const waiting = ["a", "b", "x", "c", "y", ...Array.from({ length: 20 }, (_, i) => `d${i}`)].map(
      (b, i) => entry(i + 1, b),
    );
    const replayed = (at: string, e: Entry): Replayed =>
      e.branch === "x"
        ? { kind: "conflict", files: ["f"] }
        : e.branch === "y"
          ? { kind: "empty" }
          : onto(at, e);
    const prefixes = stackOf("n", waiting, replayed, none);
    // 20 of the 23 that stack: entries 3 and 5 don't.
    expect(prefixes.at(-1)?.ids).toEqual([1, 2, 4, ...Array.from({ length: 17 }, (_, i) => i + 6)]);
    expect(prefixes.map((p) => p.ids.length)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(prefixes[3]).toEqual({
      sha: "n+a+b+c+d0",
      ids: [1, 2, 4, 6],
      tips: ["n+a", "n+a+b", "n+a+b+c", "n+a+b+c+d0"],
    });
  });

  it("a stack holding an entry that changes queue code takes 4 entries, and one that would be its 5th ends the stack before it", () => {
    const waiting = ["a", "b", "c", "d", "e", "f", "g", "h"].map((b, i) => entry(i + 1, b));
    const changes = (q: string) => (e: Entry) => e.branch === q;
    expect(stackOf("n", waiting, onto, changes("b")).map((p) => p.ids.length)).toEqual([
      1, 2, 3, 4,
    ]);
    // The queue-code entry would be the 5th: the stack ends at the 4 before it, and it waits.
    expect(stackOf("n", waiting, onto, changes("e")).map((p) => p.ids)).toEqual([
      [1],
      [1, 2],
      [1, 2, 3],
      [1, 2, 3, 4],
    ]);
  });
});

describe("stackOf with an entry an older land.ts marked as in its check on Windows", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });

  it("stacks it at once, with an entry joined --after it, and settle says nothing of the mark", () => {
    const w = { ...entry(1, "w"), checking: { until: NOW + 10 * MINUTE } };
    const child = entry(2, "c", { after: "w" });
    const e = entry(3, "e");
    expect(stackOf("n", [w, child, e], replayed, none).map((p) => p.ids)).toEqual([
      [1],
      [1, 2],
      [1, 2, 3],
    ]);
    const settled = settle(state([w, child, e]), {
      now: NOW + 10 * MINUTE,
      alive: () => true,
      onNext: () => false,
      alone: (x: Entry): Replayed => ({ kind: "tip", sha: `n+${x.branch}` }),
      holds: () => true,
    });
    expect(settled.lines).toEqual([]);
  });
});

describe("settle", () => {
  const facts = (more: Partial<Parameters<typeof settle>[1]> = {}) => ({
    now: NOW,
    alive: () => true,
    onNext: () => false,
    alone: (e: Entry): Replayed => ({ kind: "tip", sha: `n+${e.branch}` }),
    holds: () => true,
    ...more,
  });

  it("an entry held for a parent that joins again at a rewritten commit, one that doesn't hold the commit it was built on, is ejected with 8 and told to rebase on the parent; one that joins again fast-forward keeps it", () => {
    const left = entry(1, "p", { outcome: { kind: "withdrawn", at: NOW, by: "request" } });
    const child = entry(2, "c", { after: "p", on: "p-1" });
    const caller = { pid: 7, start: null };
    const again = (vetted: string) =>
      join(state([left, child]), { branch: "p", base: "base", vetted, caller, now: NOW }).state;
    const holds = (a: string, sha: string) => a === "p-1" && sha === "p-ff";

    const rewritten = settle(again("p-new"), facts({ holds }));
    expect(rewritten.state.entries.find((e) => e.id === 2)?.outcome).toMatchObject({
      kind: "ejected",
    });
    expect(rewritten.lines).toEqual([
      "ejected c (8): its parent p joined the queue again at p-new, which doesn't hold p-1, the commit of p c was built on: rebase c on p, push it and land it again with --after p",
    ]);

    const ff = settle(again("p-ff"), facts({ holds }));
    expect(ff.state.entries.find((e) => e.id === 2)?.outcome).toBeUndefined();
    expect(ff.lines).toEqual([]);
  });

  it("an entry landed after a parent whose landed entry holds the commit it was built on goes on alone from that commit, whatever the parent joins with later, as after a --keep landing, and so does a newer commit of it built on that commit, also when the parent lands in that very move; one whose parent still waits at that commit stays behind it, and one built on a later commit of the parent is still ejected when the parent joins again rewritten", () => {
    const landed = (vetted: string) =>
      entry(1, "p", {
        vetted,
        outcome: { kind: "landed", at: NOW, next: "n-1", tip: "n-1", link: "" },
      });
    const caller = { pid: 7, start: null };
    // As git's ancestry: each commit holds itself; p-2 holds p-1, nothing else.
    const holds = (a: string, sha: string) => a === sha || (a === "p-1" && sha === "p-2");
    const kept = (child: Entry) =>
      settle(
        join(state([landed("p-1"), child]), {
          branch: "p",
          base: "n-1",
          vetted: "p-kept",
          caller,
          now: NOW,
        }).state,
        facts({ holds }),
      );

    const alone = kept(entry(2, "c", { base: "n-0", after: "p", on: "p-1" }));
    const c = alone.state.entries.find((e) => e.id === 2);
    expect(c?.outcome).toBeUndefined();
    expect([c?.base, c?.after, c?.on]).toEqual(["p-1", undefined, undefined]);
    expect(alone.lines).toEqual(["c goes on alone from p-1, which p landed"]);

    const waiting = settle(
      state([entry(1, "p", { vetted: "p-1" }), entry(2, "c", { after: "p", on: "p-1" })]),
      facts({ holds }),
    );
    expect(waiting.state.entries.find((e) => e.id === 2)?.after).toBe("p");

    // A newer commit of it built on that commit too takes the same start.
    const renewed = kept(
      entry(2, "c", { base: "n-0", after: "p", on: "p-1", newer: { vetted: "c-2", base: "n-0" } }),
    );
    const holdsNewer = (a: string, sha: string) => holds(a, sha) || (a === "p-1" && sha === "c-2");
    expect(
      settle(
        join(
          state([
            landed("p-1"),
            entry(2, "c", {
              base: "n-0",
              after: "p",
              on: "p-1",
              newer: { vetted: "c-2", base: "n-0" },
            }),
          ]),
          { branch: "p", base: "n-1", vetted: "p-kept", caller, now: NOW },
        ).state,
        facts({ holds: holdsNewer }),
      ).state.entries.find((e) => e.id === 2)?.newer,
    ).toEqual({ vetted: "c-2", base: "p-1" });
    expect(renewed.state.entries.find((e) => e.id === 2)?.newer).toEqual({
      vetted: "c-2",
      base: "n-0",
    });

    // The parent landing in this very move: its stack is on next, the child waits outside it.
    const landingNow = settle(
      state(
        [entry(1, "p", { vetted: "p-1" }), entry(2, "c", { base: "n-0", after: "p", on: "p-1" })],
        [{ sha: "n+p", ids: [1], tips: ["n+p"] }],
      ),
      facts({ holds, onNext: (sha: string) => sha === "n+p" }),
    );
    expect(landingNow.state.entries.find((e) => e.id === 2)?.base).toBe("p-1");

    const later = kept(entry(2, "c", { base: "n-0", after: "p", on: "p-2" }));
    expect(later.state.entries.find((e) => e.id === 2)?.outcome).toMatchObject({
      kind: "ejected",
    });
  });
});

describe("idleQueue", () => {
  it("is idle while the only waiting entries are held for a parent out of the queue, and not once the parent joins again", () => {
    const left = entry(1, "p", { outcome: { kind: "withdrawn", at: NOW, by: "request" } });
    const s = state([left, entry(2, "c", { after: "p" })]);
    expect(idleQueue(s)).toBe(true);
    expect(idleQueue(state([...s.entries, entry(3, "p")]))).toBe(false);
  });
});

describe("withdraw", () => {
  const s = state([entry(1, "a"), entry(2, "b")], [{ sha: "n+b", ids: [2], tips: ["n+b"] }]);
  const starting = {
    ...s,
    starting: [{ branch: "c", commit: "c-1", caller: { pid: 5, start: null }, since: NOW }],
  };

  it("withdraws both a record and an entry no stack holds, and only the record when a stack holds the entry", () => {
    const both = withdraw(
      { ...starting, starting: [{ ...starting.starting[0]!, branch: "a" }] },
      "a",
      NOW,
    );
    expect(both).toMatchObject({ refused: false, what: expect.stringContaining("entry") });
    expect(both.state.starting).toEqual([]);
    expect(both.state.entries[0]?.outcome?.kind).toBe("withdrawn");

    const stacked = withdraw(
      { ...starting, starting: [{ ...starting.starting[0]!, branch: "b" }] },
      "b",
      NOW,
    );
    expect(stacked.refused).toBe(false);
    expect(stacked.what).toContain("in a stack under test");
    expect(stacked.state.starting).toEqual([]);
    expect(stacked.state.entries[1]?.outcome).toBeUndefined();
  });

  it("withdraws an entry only red stacks hold while the queue moves, the others tested without it, but not one whose red stack may still land: its failing test's run alone may yet clear it, or its own run after the red is still to show", () => {
    const failed = { link: "run/1", failures: [], run: 1 };
    const red = state(
      [entry(1, "a"), entry(2, "b")],
      [{ sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"], failed }],
    );
    const r = withdraw(red, "b", NOW);
    expect(r.refused).toBe(false);
    expect(r.state.entries[1]?.outcome).toEqual({ kind: "withdrawn", at: NOW, by: "request" });
    expect(r.what).toBe(
      "withdrew b's entry from the queue: the red stacks that held it land nothing, and the others are tested without it in new stacks",
    );
    expect(withdrawUnstaked(red, 2, NOW, "broken").state.entries[1]?.outcome?.kind).toBe(
      "withdrawn",
    );

    const probe = { file: "x.test.ts", at: NOW, tips: ["n+a", "n+a+b"] };
    const may = (more: Partial<Stack>, entries = red.entries) =>
      state(entries, [{ ...red.stacks[0]!, ...more }]);
    // Its run alone, a confirmation or a search, still going, or passed with
    // queue still holding the stack's tip for its run of its own.
    const going = may({ probe, pushed: NOW - 60 * MINUTE });
    expect(withdraw(going, "b", NOW)).toMatchObject({ refused: true, state: going });
    const confirming = may({ probe: { ...probe, confirm: true, tips: ["n+a+b"] } });
    expect(withdraw(confirming, "b", NOW)).toMatchObject({ refused: true, state: confirming });
    // Its run alone ended, and queue holds a stack pushed since, so no run of
    // its own follows: a branch went first, or the search stopped and a half
    // of it went on.
    const after = (st: Stack, entries = red.entries) =>
      state(entries, [going.stacks[0]!, { ...st, pushed: NOW - MINUTE }]);
    const front = after({ sha: "n+f", ids: [3], tips: ["n+f"] }, [
      entry(3, "f", { front: true }),
      ...red.entries,
    ]);
    expect(withdraw(front, "b", NOW).refused).toBe(false);
    const half = after({ sha: "n+a", ids: [1], tips: ["n+a"] });
    expect(withdraw(half, "b", NOW).refused).toBe(false);
    // Run again after the red, and that run not shown yet.
    const rerun = may({ probe: { ...probe, rerun: { at: NOW, run: 1 } } });
    expect(withdraw(rerun, "b", NOW)).toMatchObject({ refused: true, state: rerun });
    // The run alone named an entry, which left: the stack lands nothing.
    const named = may({ probe }, [
      { ...red.entries[0]!, outcome: { kind: "withdrawn", at: NOW, by: "request" } },
      red.entries[1]!,
    ]);
    expect(withdraw(named, "b", NOW).refused).toBe(false);
    // Its run of its own failed too.
    const again = may({
      failed: { ...failed, run: 2 },
      probe: { ...probe, rerun: { at: NOW, run: 1 } },
    });
    expect(withdraw(again, "b", NOW).refused).toBe(false);
  });
});

describe("join", () => {
  const caller = { pid: 7, start: "Fri Nov 13 10:00:00 2026" };
  const j = (branch: string, vetted: string) => ({
    branch,
    base: "base",
    vetted,
    caller,
    now: NOW,
  });

  it("a mark of not public yet stays when the branch joins again, from its newest entry wherever the list has it, and --public for a newer commit leaves it on the one under test", () => {
    const outcome = { kind: "withdrawn", at: NOW, by: "request" } as const;
    const left = [entry(3, "b", { outcome, notPublic: "a hole" }), entry(1, "b", { outcome })];
    const again = join({ ...state(left), seq: 3 }, j("b", "b-3"));
    expect(again.state.entries.find((e) => e.id === again.id)?.notPublic).toBe("a hole");

    const tested = { sha: "s", ids: [1], tips: ["b-1"], pushed: NOW };
    const marked = state([entry(1, "b", { notPublic: "a hole" })], [tested]);
    const cleared = join(marked, { ...j("b", "b-2"), notPublic: null }).state;
    expect(cleared.entries[0]).toMatchObject({ vetted: "b-1", notPublic: "a hole" });
    const renewed = renew(cleared, []).state.entries[0];
    expect(renewed?.vetted).toBe("b-2");
    expect(renewed?.notPublic).toBeUndefined();
  });

  it("--closes items ride with the entry: a new entry takes them, joining again adds to them and says so, and its landing's log line names them", () => {
    const first = join(state([entry(1, "a")]), { ...j("b", "b-1"), closes: ["item-7"] });
    expect(first.state.entries.map((e) => [e.branch, e.closes])).toEqual([
      ["a", undefined],
      ["b", ["item-7"]],
    ]);
    const more = join(first.state, {
      ...j("b", "b-1"),
      caller: { ...caller },
      closes: ["item-7", "item-9"],
    });
    expect(more.state.entries.find((e) => e.branch === "b")?.closes).toEqual(["item-7", "item-9"]);
    expect(more.lines).toEqual(["b closes item-7, item-9 when it lands"]);
    const newer = join(more.state, j("b", "b-2"));
    expect(newer.state.entries.find((e) => e.branch === "b")?.closes).toEqual(["item-7", "item-9"]);
    const landed = {
      kind: "landed",
      at: NOW,
      next: "n+b",
      tip: "n+b",
      link: "https://run/9",
    } as const;
    expect(
      outcomeLine(
        newer.state.entries.find((e) => e.branch === "b")!,
        landed,
      ),
    ).toBe("landed b as n+b on next n+b: https://run/9; closes item-7, item-9");
    expect(outcomeLine(entry(1, "a"), landed)).toBe("landed a as n+b on next n+b: https://run/9");
  });
});

describe("record", () => {
  const s = state([entry(1, "a"), entry(2, "b")]);
  const prefixes: readonly [Stack, Stack] = [
    { sha: "n+a", ids: [1], tips: ["n+a"] },
    { sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"] },
  ];

  it("a push lost to a commit another driver put on queue is taken back, so the stack is pushed again and nothing waits on its run", () => {
    const pushed = record(s, { kind: "push", count: 2 }, prefixes, NOW, {}).state;
    const lost = lostPush(pushed, "n+a+b", "theirs");
    expect(lost.state.stacks.find((x) => x.sha === "n+a+b")?.pushed).toBeUndefined();
    expect(lost.lines).toEqual([
      "push of n+a+b to queue lost: queue holds theirs, which this queue didn't push",
    ]);
    expect(lostPush(lost.state, "n+a+b", "theirs").lines).toEqual([]);
  });
});

describe("record: held for runs that said nothing of their code", () => {
  it("holds the queue as --stop does, and --go runs the stack again fresh", () => {
    const base: State = {
      ...emptyState,
      entries: [entry(1, "a")],
      stacks: [
        {
          sha: "a",
          ids: [1],
          tips: ["a"],
          pushed: NOW - 30 * MINUTE,
          failed: { link: "run 8", failures: [], run: 8 },
          probe: {
            file: "",
            at: NOW - 20 * MINUTE,
            tips: [],
            rerun: { at: NOW - 20 * MINUTE, run: 7 },
            noVerdict: { failures: [] },
          },
        },
      ],
    };
    const prefixes: ReadonlyArray<Prefix> = [{ sha: "a", ids: [1], tips: ["a"] }];
    const held = record(
      base,
      { kind: "held", sha: "a", why: "no verdict twice" },
      prefixes,
      NOW,
      {},
    );
    expect(held.state.stopped).toEqual({ at: NOW, sha: "a", why: "no verdict twice", held: true });
    const going = go(held.state).state;
    expect(going.stopped).toBeUndefined();
    expect(going.stacks[0]?.probe).toBeUndefined();
    const v = view(
      ["a"],
      { a: "red" },
      { queueTip: "a", runOf: () => 8, stackAt: stackAt(going.stacks) },
    );
    expect(decide(v)).toMatchObject({ kind: "rerun", count: 1, run: 8, unnamed: true });
  });
});

describe("record: rerun of a red that named no test", () => {
  it("dispatches the stack again once, saying its run named no failing test, though no test ran alone on it", () => {
    const base: State = {
      ...emptyState,
      entries: [entry(1, "a")],
      stacks: [
        {
          sha: "a",
          ids: [1],
          tips: ["a"],
          pushed: NOW - 30 * MINUTE,
          failed: { link: "run 7", failures: [], run: 7 },
        },
      ],
    };
    const prefixes: ReadonlyArray<Prefix> = [{ sha: "a", ids: [1], tips: ["a"] }];
    const r = record(base, { kind: "rerun", count: 1, run: 7, unnamed: true }, prefixes, NOW, {});
    expect(r.state.stacks[0]).toMatchObject({
      pushed: NOW,
      probe: { at: NOW, tips: [], rerun: { at: NOW, run: 7 }, noVerdict: { failures: [] } },
    });
    expect(r.lines.join("\n")).toMatch(/^run a .*again: .*no failing test/);
    expect(
      record(
        r.state,
        { kind: "rerun", count: 1, run: 8, unnamed: true },
        prefixes,
        NOW + MINUTE,
        {},
      ).lines,
    ).toEqual([]);
  });
});

describe("blame", () => {
  // Entry 1 changes x.test.ts; no other entry changes a test.  Entries 2
  // and 5 are one branch, landed again with a newer commit.
  const touches = (id: number, file: string) => id === 1 && file === "x.test.ts";
  const branchOf = (id: number) => (id === 5 ? "b2" : `b${id}`);
  // Hand-written, as failingFiles reads them (its own test is in "flakes").
  const red = (sha: string, ids: ReadonlyArray<number>, file: string): Red => ({
    sha,
    ids,
    failures: ["windows suite failed:", `  FAIL  ${file} > breaks`],
  });

  it.each<[string, Red, ReadonlyArray<Red>, ReadonlyArray<Blame>]>([
    [
      "a failing test a branch in the stack changes points at that branch",
      red("s1", [1, 2], "x.test.ts"),
      [],
      [{ kind: "suspects", file: "x.test.ts", ids: [1] }],
    ],
    [
      "one no branch in the stack changes points at next itself or a flake",
      red("s1", [2, 3], "y.test.ts"),
      [],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
    [
      "one that also failed, changed by no branch, in a stack with none of its branches fails on next itself",
      red("s2", [3, 4], "y.test.ts"),
      [red("s1", [2], "y.test.ts")],
      [{ kind: "on-next", file: "y.test.ts", also: "s1" }],
    ],
    [
      "a red stack that shares a branch with it, as a search's halves do, says nothing of next",
      red("s2", [2, 3], "y.test.ts"),
      [red("s1", [2, 3, 4], "y.test.ts")],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
    [
      "one that failed in red stacks of different makeup that all hold one branch, a stack where it didn't fail aside, points at that branch",
      red("s3", [2, 3], "y.test.ts"),
      [red("s1", [4, 2], "y.test.ts"), red("s2", [3, 4], "x.test.ts")],
      [{ kind: "held", file: "y.test.ts", branches: ["b2"], also: ["s1"] }],
    ],
    [
      "one that failed only in a search's halves, which all hold its first branches, points at no one: the search decides",
      red("s3", [2], "y.test.ts"),
      [red("s1", [2, 3, 4], "y.test.ts"), red("s2", [2, 3], "y.test.ts")],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
    [
      "red stacks it failed in with no one branch in all of them point at no one",
      red("s3", [2, 4], "y.test.ts"),
      [red("s1", [2, 3], "y.test.ts"), red("s2", [3, 4], "y.test.ts")],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
    [
      "nor does one where a branch of that other stack changes the test",
      red("s2", [3], "x.test.ts"),
      [red("s1", [1, 3], "x.test.ts")],
      [{ kind: "untouched", file: "x.test.ts" }],
    ],
    [
      "a failing test a branch in the stack changes, which also failed in a stack without that branch where no branch changes it, fails on next itself: no ejection on blame",
      red("s2", [1, 2], "x.test.ts"),
      [red("s1", [3], "x.test.ts")],
      [{ kind: "on-next", file: "x.test.ts", also: "s1" }],
    ],
    [
      "but one that failed only in stacks that hold that branch still points at it",
      red("s2", [1, 2], "x.test.ts"),
      [red("s1", [1, 3], "x.test.ts")],
      [{ kind: "suspects", file: "x.test.ts", ids: [1] }],
    ],
    [
      "nor one with the same branch landed again with a newer commit",
      red("s2", [5, 3], "y.test.ts"),
      [red("s1", [2], "y.test.ts")],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
  ])("%s", (_n, r, others, blamed) => {
    expect(blame(r, others, touches, branchOf)).toEqual(blamed);
  });
});

describe("ahead", () => {
  it("an entry asked to go first goes behind those asked to go first that joined before it, which keep their place, and the log names only that move", () => {
    const s = state([
      entry(3, "q", { front: true }),
      entry(5, "r", { front: true }),
      entry(2, "a"),
      entry(4, "b"),
      entry(6, "s", { front: true }),
    ]);
    const r = ahead(s);
    expect(r.state.entries.map((e) => [e.branch, e.front])).toEqual([
      ["q", true],
      ["r", true],
      ["s", true],
      ["a", undefined],
      ["b", undefined],
    ]);
    expect(r.lines).toEqual(["front s: ahead of a, b"]);
    expect(ahead(r.state)).toEqual({ state: r.state, lines: [] });
  });
});

describe("noteRed", () => {
  // a and b change code x.test.ts imports; no other branch reaches it.
  const failing = ["linux suite failed:", "  FAIL  x.test.ts > breaks"];
  const noted = (lineup: ReadonlyArray<string>, failures: ReadonlyArray<string>, front = "") => {
    const s = state(lineup.map((b, i) => entry(i + 1, b, b === front ? { front: true } : {})));
    const ids = s.entries.map((e) => e.id);
    const p = {
      sha: lineup.join("+"),
      ids,
      tips: ids.map((_, i) => lineup.slice(0, i + 1).join("+")),
    };
    const reaches = (id: number, file: string) =>
      file === "x.test.ts" && ["a", "b"].includes(s.entries.find((e) => e.id === id)?.branch ?? "");
    return { s, r: noteRed(s, p, { link: "https://run/5", failures }, [], reaches) };
  };
  const branchesOf = (s: State, ids: ReadonlyArray<number> = []) =>
    ids.map((id) => s.entries.find((e) => e.id === id)?.branch);

  it.each<[string, ReadonlyArray<string>, ReadonlyArray<string>, ReadonlyArray<string>]>([
    ["one ahead of the suspects", ["c", "a", "b"], failing, ["c"]],
    ["one between the suspects", ["a", "c", "b"], failing, ["c"]],
    ["one behind the suspects", ["a", "b", "c"], failing, ["c"]],
    ["two, wherever they stand", ["c", "a", "d", "b"], failing, ["c", "d"]],
    ["none when the failures name no test file", ["a", "c", "b"], ["linux suite failed:"], []],
    [
      "none when only one suspect would be left, whom blame or a run alone names",
      ["c", "a", "d"],
      failing,
      [],
    ],
  ])(
    "a red stack clears from its search each entry that neither changed nor reaches a failing test file, and says so in one line: %s",
    (_, lineup, failures, cleared) => {
      const { s, r } = noted(lineup, failures);
      expect(branchesOf(s, r.state.stacks[0]?.cleared)).toEqual(cleared);
      const said = r.lines.filter((l) => l.startsWith("  cleared "));
      expect(said).toEqual(
        cleared.length === 0
          ? []
          : cleared.length === 1
            ? [
                `  cleared ${cleared[0]} from the search: no failing test file (x.test.ts) is among its changes or reaches them, so it waits outside the search until it ends`,
              ]
            : [
                `  cleared ${cleared.join(", ")} from the search: no failing test file (x.test.ts) is among their changes or reaches them, so they wait outside the search until it ends`,
              ],
      );
    },
  );

  it("a red stack clears from its search an entry asked to go first that reaches no failing test file, and the entry keeps its mark", () => {
    const { s, r } = noted(["c", "a", "b"], failing, "c");
    expect(branchesOf(s, r.state.stacks[0]?.cleared)).toEqual(["c"]);
    expect(r.state.entries).toEqual(s.entries);
    expect(r.state.entries[0]?.front).toBe(true);
  });
});

describe("rerunSpent", () => {
  const spent: Stack = {
    sha: "n+a+b+c",
    ids: [1, 2, 3],
    tips: ["n+a", "n+a+b", "n+a+b+c"],
    probe: {
      file: "x.test.ts",
      at: NOW - 10 * MINUTE,
      tips: ["n+a", "n+a+b", "n+a+b+c"],
      rerun: { at: NOW - 5 * MINUTE, run: 7 },
    },
  };

  it.each<[string, ReadonlyArray<Stack>, string, string, boolean]>([
    ["a half of a stack that was run again for the file", [spent], "n+a+b", "x.test.ts", true],
    ["the stack itself", [spent], "n+a+b+c", "x.test.ts", false],
    ["another file", [spent], "n+a+b", "y.test.ts", false],
    [
      "a stack that was not run again",
      [{ ...spent, probe: { file: "x.test.ts", at: NOW - 10 * MINUTE, tips: spent.probe!.tips } }],
      "n+a+b",
      "x.test.ts",
      false,
    ],
    [
      "a headroom-only stack's own run again",
      [{ ...spent, probe: { ...spent.probe!, confirm: true } }],
      "n+a+b",
      "x.test.ts",
      false,
    ],
    ["a tip of no stack run again", [spent], "n+d", "x.test.ts", false],
  ])(
    "a run alone is skipped only for a half of a stack run again for the file: %s",
    (_n, stacks, sha, file, expected) => {
      expect(rerunSpent(stacks, sha, file)).toBe(expected);
    },
  );
});

describe("failureHeadlines", () => {
  it("names a test run cut short with when it stopped and the files still running, and no failing file", () => {
    // Hand-written: the line ci-gate.ts's failureSummary writes for a killed run (ci-wait.test.ts).
    const cut =
      "cut short: check stopped at 06:41:07Z, 29.4 min after its first file started, with no summary: its step's limit, or a kill such as exit 137 (out of memory); still running: scripts/dev.test.ts (21.0 min)";
    const record = ["linux suite failed:", `  ${cut}`];
    expect(failureHeadlines(record)).toEqual([`linux suite: ${cut}`]);
    expect(failingFiles(record)).toEqual([]);
  });
});

describe("stackOrder", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });

  it("makes the stack last pushed the first prefix while its run hasn't failed, whatever ended its check, joined or moved ahead of its entries since; once it failed, the state's order", () => {
    // Pushed while x and its follower y checked; their checks ended, and they sit ahead of c and d.
    const x = entry(3, "x");
    const y = entry(4, "y", { after: "x" });
    const pushed = { sha: "n+a+b+c+d", ids: [1, 2, 5, 6], tips: [], pushed: NOW };
    const entries = [entry(1, "a"), entry(2, "b"), x, y, entry(5, "c"), entry(6, "d")];
    const ids = (s: State) => stackOf("n", stackOrder(s), replayed, none).map((p) => p.ids);
    expect(ids(state(entries, [pushed]))).toEqual([
      [1],
      [1, 2],
      [1, 2, 5],
      [1, 2, 5, 6],
      [1, 2, 5, 6, 3],
      [1, 2, 5, 6, 3, 4],
    ]);
    expect(ids(state(entries, [{ ...pushed, failed: { link: "red", failures: [] } }]))).toEqual([
      [1],
      [1, 2],
      [1, 2, 3],
      [1, 2, 3, 4],
      [1, 2, 3, 4, 5],
      [1, 2, 3, 4, 5, 6],
    ]);
  });

  it("holds the last pushed of several stacks, in its own order, a parked entry aside, and after a red while its run can still land it: its failing test's run alone still going, no entry of it gone, or its run of its own after the red until that run fails too", () => {
    const entries = [entry(1, "a"), entry(2, "b"), entry(3, "c"), entry(4, "d")];
    const older = { sha: "n+a+b", ids: [1, 2], tips: [], pushed: NOW - MINUTE };
    const last = { sha: "n+d+c", ids: [4, 3], tips: [], pushed: NOW };
    const order = (s: State) =>
      stackOrder(s)
        .filter((e) => e.outcome === undefined)
        .map((e) => e.branch);
    expect(order(state(entries, [older, last]))).toEqual(["d", "c", "a", "b"]);
    const parked = entries.map((e) =>
      e.id === 4 ? { ...e, parked: { sha: "n+d", at: NOW, files: ["x.test.ts"] } } : e,
    );
    expect(order(state(parked, [older, last]))).toEqual(["c", "a", "b", "d"]);
    const red = { link: "red", failures: [], run: 7 };
    const alone = { file: "x.test.ts", runner: "docker" as const, tips: [last.sha], at: NOW };
    expect(order(state(entries, [older, { ...last, failed: red, probe: alone }]))).toEqual([
      "d",
      "c",
      "a",
      "b",
    ]);
    const gone = entries.map((e) =>
      e.id === 3
        ? { ...e, outcome: { kind: "withdrawn" as const, at: NOW, by: "request" as const } }
        : e,
    );
    expect(order(state(gone, [older, { ...last, failed: red, probe: alone }]))).toEqual([
      "a",
      "b",
      "d",
    ]);
    const probe = { ...alone, rerun: { at: NOW, run: 7 } };
    expect(order(state(entries, [older, { ...last, failed: red, probe }]))).toEqual([
      "d",
      "c",
      "a",
      "b",
    ]);
    expect(order(state(entries, [older, { ...last, failed: { ...red, run: 8 }, probe }]))).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });
});

describe("a red stack's failing test run alone, in rounds", () => {
  // A stack of `size` whose entry `breaks` is the first to fail the test; each
  // round's runs have ended by the time it is read.
  const search = (size: number, breaks: number) => {
    const tips = Array.from({ length: size }, (_, i) => `t${i + 1}`);
    const runs = (tip: string) =>
      tip !== "next" && Number(tip.slice(1)) >= breaks ? ("failed" as const) : ("passed" as const);
    let asked = probeRound(0, size, true);
    const rounds = [asked.length];
    for (;;) {
      const said = probed(
        { file: "x.test.ts", at: NOW, tips, base: "next", asked },
        runs,
        NOW + MINUTE,
      );
      if (said?.kind !== "more") return { said, rounds };
      asked = [...asked, ...said.counts];
      rounds.push(said.counts.length);
    }
  };

  it("names the entry that breaks it, wherever it stands in a stack of any size to 20, in at most two rounds of five runs", () => {
    for (let size = 2; size <= 20; size++)
      for (let breaks = 1; breaks <= size; breaks++) {
        const { said, rounds } = search(size, breaks);
        expect(said, `${breaks} of ${size}`).toEqual({ kind: "found", count: breaks });
        expect(rounds.length).toBeLessThanOrEqual(2);
        expect(Math.max(...rounds)).toBeLessThanOrEqual(5);
      }
  });
});

describe("a red stack's failing test run alone, beside other tests of its file", () => {
  // Three entries, the stack failing T; each run's failing tests by tip, none when it passed.
  const search = (failed: Readonly<Record<string, ReadonlyArray<string>>>) =>
    probed(
      { file: "x.test.ts", at: NOW, tips: ["t1", "t2", "t3"], base: "next" },
      (tip) => (failed[tip] === undefined ? "passed" : "failed"),
      NOW + MINUTE,
      [T],
      (tip) => failed[tip],
    );
  const T = "x.test.ts > group > T";
  const U = "x.test.ts > U";

  it("blames the first entry to fail the stack's test, whatever else fails on next's tip and on every other", () => {
    expect(search({ next: [U], t1: [U], t2: [U, T], t3: [T] })).toEqual({
      kind: "found",
      count: 2,
    });
  });
  it("blames no one when the tip before failed in a test next passes, which may be the same break under another name", () => {
    expect(search({ t2: [U], t3: [T] })).toEqual({ kind: "unclear" });
  });
  it("blames next, not an entry, when a hook of the test's own group fails on next's tip", () => {
    expect(search({ next: ["x.test.ts > group"], t2: [T], t3: [T] })).toEqual({ kind: "next" });
  });
  it("says a flake when the whole stack's tip fails only in another test", () => {
    expect(search({ t3: [U] })).toEqual({ kind: "green" });
  });
});

describe("suspectsOf", () => {
  const on = (file: string, ...ids: ReadonlyArray<number>): Blame => ({
    kind: "suspects",
    file,
    ids,
  });
  it("names each entry a failing test file points at, with its files, and no one once a file points at several or none", () => {
    expect(suspectsOf([on("a.test.ts", 3), on("b.test.ts", 1), on("c.test.ts", 3)])).toEqual([
      { id: 3, files: ["a.test.ts", "c.test.ts"] },
      { id: 1, files: ["b.test.ts"] },
    ]);
    expect(suspectsOf([on("a.test.ts", 3), on("b.test.ts", 1, 2)])).toEqual([]);
    expect(suspectsOf([on("a.test.ts", 3), { kind: "untouched", file: "b.test.ts" }])).toEqual([]);
    expect(suspectsOf([])).toEqual([]);
  });

  it("names no one of several when one's changes reach another's file, through imports or by its own blame, as that one alone may have broken both", () => {
    const own = [on("a.test.ts", 1), on("b.test.ts", 2)];
    const through: Blame = { kind: "suspects", file: "b.test.ts", ids: [2], through: true };
    expect(suspectsOf([on("a.test.ts", 1), through])).toEqual([]);
    expect(suspectsOf(own, (id, file) => id === 2 && file === "a.test.ts")).toEqual([]);
    expect(suspectsOf(own, () => false).map((s) => s.id)).toEqual([1, 2]);
    expect(suspectsOf([through]).map((s) => s.id)).toEqual([2]);
  });
});

describe("openGroup", () => {
  const heldState = (entries: ReadonlyArray<Entry>) =>
    hold(state(entries), "by hand: groups", NOW).state;

  it("with a branch, opens the queue for it and what it joined --after alone, the rest waiting", () => {
    const s = heldState([entry(1, "a"), entry(2, "p"), entry(3, "c", { after: "p" })]);
    const opened = openGroup(s, "c").state;
    expect(opened.stopped).toBeUndefined();
    expect(opened.entries.filter((e) => takes(opened, e)).map((e) => e.branch)).toEqual(["p", "c"]);
  });

  it("takes a branch asked to go first that joins meanwhile, as it fixes what stops the group", () => {
    const opened = openGroup(heldState([entry(1, "a")]), undefined).state;
    expect(takes(opened, entry(2, "late"))).toBe(false);
    expect(takes(opened, entry(3, "fix", { front: true }))).toBe(true);
  });

  it("goes on after a hold the queue made itself, but not after a new --stop", () => {
    const opened = openGroup(heldState([entry(1, "a")]), undefined).state;
    expect(go(hold(opened, "its runs said nothing", NOW, "sha").state).state.group).toEqual(
      opened.group,
    );
    expect(go(hold(ungrouped(opened), "by hand: x", NOW).state).state.group).toBeUndefined();
  });

  it("is refused when the queue isn't held, or the branch doesn't wait", () => {
    expect(openGroup(state([entry(1, "a")]), undefined).refused).toContain("isn't held");
    expect(openGroup(heldState([entry(1, "a")]), "b").refused).toBe("b doesn't wait in the queue");
  });
});
