import { describe, expect, it } from "vitest";
import { reportContext } from "../ci-gate.ts";
import {
  DEADLINE_MS,
  failuresOf,
  NO_RUN_MS,
  NO_RUNNER_MS,
  type Run,
  type Verdict,
} from "../ci-wait.ts";
import { HEADROOM_FAILED, UNREADABLE } from "../headroom.ts";
import {
  type Action,
  ahead,
  type Blame,
  type Confirm,
  blame,
  broughtBy,
  concerns,
  confirmed,
  decide,
  failedAlone,
  failureHeadlines,
  failingFiles,
  failingTests,
  headroomRed,
  isOutcomeLine,
  join,
  PARK_MS,
  probed,
  probeRunner,
  aloneFirst,
  probeWaitMs,
  runsAlone,
  PROBE_MS,
  soleSuspect,
  joinTakingOver,
  lineup,
  mayBeFlake,
  mayGoAhead,
  noteRed,
  outcomeLine,
  record,
  rerunSpent,
  searchStart,
  renew,
  type Prefix,
  type Red,
  settle,
  type StackVerdict,
  stackOf,
  staked,
  type View,
  withdraw,
  withdrawUnstaked,
} from "./decide.ts";
import type { Replayed } from "./replay.ts";
import { type Entry, emptyState, type Stack, type State } from "./store.ts";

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
  confirm: () => undefined,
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
      { kind: "probe", count: 4, file: "x.test.ts" },
    ],
    [
      "a failing test alone is started on the runner kind the red job was",
      view(
        four,
        { "a+b+c+d": "red" },
        { probe: () => ({ kind: "start", file: "x.test.ts", runner: "windows-suite" }) },
      ),
      { kind: "probe", count: 4, file: "x.test.ts", runner: "windows-suite" },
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
      { kind: "probe", count: 4, file: "x.test.ts", runner: "windows-suite" },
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
      "a run started by hand more than an hour after the dispatch, as a stop says to, is waited for: the hour counts only while a job runs",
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
      "a run that has waited for a runner for hours is waited for: the hour counts only while a job runs",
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
      "a run started by hand more than an hour after the push, as a stop says to, is waited for",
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
      "a run still going an hour after a runner last took it up",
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
      /still going 60 minutes after a runner last took it up/,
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

  it.each<[string, View, string]>([
    [
      "rather than halving it",
      view(
        four,
        { "a+b": "red", "a+b+c+d": "red" },
        { queueTip: "a+b", brokenOnNext: brokenAt("a+b") },
      ),
      "a+b",
    ],
    [
      "rather than ejecting its first entry",
      view(four, { a: "red" }, { brokenOnNext: brokenAt("a") }),
      "a",
    ],
  ])(
    "a red prefix that failed in tests on next itself stops the queue, %s, naming them and how their fix goes first",
    (_n, v, sha) => {
      const a = decide(v);
      expect(a).toMatchObject({ kind: "stop", sha });
      const why = a.kind === "stop" ? a.why : "";
      expect(why).toContain("x.test.ts (last changed on next by fix/x)");
      expect(why).toContain("pnpm land <branch> --front");
    },
  );

  describe("a red prefix that failed only on the headroom rule", () => {
    const confirm = (kind: Confirm["kind"]): Pick<View, "confirm"> => ({
      confirm: () =>
        kind === "start"
          ? {
              kind,
              file: "x.test.ts",
              tests: ["x.test.ts > is slow"],
              runner: "windows",
              runtime: "electron",
            }
          : { kind },
    });

    it.each([
      ["a stack", view(four, { "a+b+c+d": "red" }, confirm("start")), 4],
      ["one entry", view(four, { a: "red" }, confirm("start")), 1],
    ])(
      "%s has its slow test run alone, on the runner it was slow on, on that red tip only, before anyone is ejected",
      (_n, v, count) => {
        expect(decide(v)).toEqual({
          kind: "probe",
          count,
          file: "x.test.ts",
          confirm: { runner: "windows", runtime: "electron", tests: ["x.test.ts > is slow"] },
        });
      },
    );

    it("waits while that run goes", () => {
      expect(decide(view(four, { "a+b+c+d": "red" }, confirm("going")))).toEqual({
        kind: "wait",
        sha: "a+b+c+d",
        probing: true,
      });
    });

    it("blames as any red once the run alone confirmed the test slow: the first entry alone is ejected", () => {
      expect(decide(view(four, { a: "red" }, confirm("confirmed")))).toEqual({ kind: "eject" });
    });

    const quiet = (probe: Partial<NonNullable<Stack["probe"]>>, more: Partial<Stack> = {}) =>
      stackAt([
        {
          sha: "a",
          ids: [],
          tips: [],
          pushed: NOW,
          probe: { file: "x.test.ts", at: NOW - 10 * MINUTE, tips: ["a"], confirm: true, ...probe },
          ...more,
        },
      ]);

    it.each<[string, Partial<View>, Action["kind"], Partial<Action>?]>([
      [
        "gets one more run of its own, dispatched on queue, when the test was not slow alone, naming the red run it replaces",
        { queueTip: "a", runOf: () => 7, stackAt: quiet({}) },
        "rerun",
        { count: 1, run: 7 },
      ],
      [
        "gets it though an earlier dispatch, of a run that never showed, used the stack's own once-only dispatch",
        {
          queueTip: "a",
          runOf: () => 7,
          stackAt: quiet({}, { dispatched: NOW - 2 * NO_RUN_MS }),
        },
        "rerun",
        { count: 1, run: 7 },
      ],
      [
        "stops, rather than eject, when queue holds another stack, which a dispatch would run instead",
        { queueTip: "a+b", stackAt: quiet({}) },
        "stop",
      ],
      [
        "waits for the new run to show for 3 minutes while the red one is still the newest",
        {
          queueTip: "a",
          runOf: () => 7,
          stackAt: quiet({ rerun: { at: NOW - 1_000, run: 7 } }),
        },
        "wait",
      ],
      [
        "stops, rather than eject, when the new run never showed",
        {
          queueTip: "a",
          runOf: () => 7,
          stackAt: quiet({ rerun: { at: NOW - 2 * NO_RUN_MS, run: 7 } }),
        },
        "stop",
      ],
      [
        "is blamed as any red when the new run is red too",
        {
          queueTip: "a",
          runOf: () => 8,
          stackAt: quiet({ rerun: { at: NOW - 20 * MINUTE, run: 7 } }),
        },
        "eject",
      ],
    ])("%s", (_n, more, kind, expected) => {
      const a = decide(view(four, { a: "red" }, { ...confirm("cleared"), ...more }));
      expect(a.kind).toBe(kind);
      if (expected !== undefined) expect(a).toMatchObject(expected);
    });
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
        { count: 4, run: 7, alone: true },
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

  it("a stop tells the callers of the stack it stopped on, and every caller when no stack is recorded for it", () => {
    const hung = (st: ReadonlyArray<Stack>) =>
      decide(
        view(
          four,
          { "a+b+c+d": "going" },
          {
            queueTip: "a+b+c+d",
            runOf: () => 9,
            stackAt: stackAt(st),
            now: NOW + DEADLINE_MS + MINUTE,
          },
        ),
      );
    const recorded = hung([
      {
        sha: "a+b+c+d",
        ids: [1, 2, 3, 4],
        tips: [],
        pushed: NOW,
        going: { run: 9, seen: NOW, started: NOW },
      },
    ]);
    expect([1, 4, 5].map((id) => concerns(recorded, id))).toEqual([true, true, false]);
    const unrecorded = decide(view(four, { "a+b+c+d": "cancelled" }, { queueTip: "other" }));
    expect(unrecorded.kind).toBe("stop");
    expect(concerns(unrecorded, 5)).toBe(true);
    expect(concerns(decide(view(four, {})), 1)).toBe(false);
  });

  // The search as it runs: each push gets a run whose verdict is red when
  // the stack holds the culprit; a passing prefix lands, so the next stack is
  // built on it from the entries left, keeping their tips' names.
  const search = (entries: ReadonlyArray<string>, culprit: string | undefined) => {
    let next = "";
    let waiting = [...entries];
    const verdicts: Record<string, StackVerdict> = {};
    let queueTip: string | undefined;
    const runs: Array<string> = [];
    // Restacking after an ejection is a new stack, with runs of its own.
    let search = 0;
    const ejected: Array<string> = [];
    const landed: Array<string> = [];
    for (let step = 0; waiting.length > 0 && step < 50; step++) {
      const prefixes = waiting
        .slice(0, 4)
        .map((_, j) => [next, ...waiting.slice(0, j + 1)].filter((x) => x !== "").join("+"));
      const a = decide(view(prefixes, verdicts, { queueTip }));
      if (a.kind === "push") {
        const tip = prefixes[a.count - 1] ?? "";
        expect(runs).not.toContain(tip);
        runs.push(tip);
        queueTip = tip;
        verdicts[tip] =
          culprit !== undefined && tip.split("+").includes(culprit) ? "red" : "passed";
      } else if (a.kind === "advance") {
        landed.push(...waiting.slice(0, a.count));
        next = prefixes[a.count - 1] ?? "";
        waiting = waiting.slice(a.count);
      } else if (a.kind === "eject") {
        ejected.push(waiting[0] ?? "");
        waiting = waiting.slice(1);
        search = runs.length;
      } else throw new Error(`unexpected ${a.kind}`);
    }
    return { runs: runs.length, search, ejected, landed };
  };

  it.each(["a", "b", "c", "d"])(
    "a stack of 4 with %s breaking it ejects that one, in at most 2 runs beyond the stack's, and lands the rest",
    (culprit) => {
      const r = search(["a", "b", "c", "d"], culprit);
      expect(r.ejected).toEqual([culprit]);
      expect(r.landed).toEqual(["a", "b", "c", "d"].filter((x) => x !== culprit));
      expect(r.search).toBeLessThanOrEqual(3);
    },
  );

  it("a stack of 4 that passes lands in one run", () => {
    expect(search(["a", "b", "c", "d"], undefined)).toEqual({
      runs: 1,
      search: 0,
      ejected: [],
      landed: ["a", "b", "c", "d"],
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

describe("stackOf", () => {
  it("stacks up to 4 entries in join order, each on the one before, skipping one that conflicts with those ahead of it or repeats their changes", () => {
    const waiting = ["a", "b", "x", "c", "y", "d", "e"].map((b, i) => entry(i + 1, b));
    const replayed = (onto: string, e: Entry): Replayed =>
      e.branch === "x"
        ? { kind: "conflict", files: ["f"] }
        : e.branch === "y"
          ? { kind: "empty" }
          : { kind: "tip", sha: `${onto}+${e.branch}` };
    expect(stackOf("n", waiting, replayed)).toEqual([
      { sha: "n+a", ids: [1], tips: ["n+a"] },
      { sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"] },
      { sha: "n+a+b+c", ids: [1, 2, 4], tips: ["n+a", "n+a+b", "n+a+b+c"] },
      { sha: "n+a+b+c+d", ids: [1, 2, 4, 6], tips: ["n+a", "n+a+b", "n+a+b+c", "n+a+b+c+d"] },
    ]);
  });
});

describe("stackOf with an entry joined --after another", () => {
  const replayed = (onto: string, e: Entry): Replayed =>
    e.branch === "p" && onto.includes("+x")
      ? { kind: "conflict", files: ["f"] }
      : { kind: "tip", sha: `${onto}+${e.branch}` };

  it("goes into a stack only behind its parent, and with it once the parent's entry is gone", () => {
    const parent = entry(1, "p");
    const child = entry(2, "c", { after: "p" });
    const other = entry(3, "o");
    expect(stackOf("n", [parent, child, other], replayed).map((p) => p.ids)).toEqual([
      [1],
      [1, 2],
      [1, 2, 3],
    ]);
    // The parent can't join this stack, so its child stays out and the others go on.
    expect(stackOf("n+x", [parent, child, other], replayed).map((p) => p.ids)).toEqual([[3]]);
    // The parent landed: the child is an entry like any other.
    expect(stackOf("n+p", [child, other], replayed).map((p) => p.ids)).toEqual([[2], [2, 3]]);
  });
});

describe("stackOf with a parked entry", () => {
  const replayed = (onto: string, e: Entry): Replayed => ({
    kind: "tip",
    sha: `${onto}+${e.branch}`,
  });

  it("skips an entry that would replay to the commit it was parked on, stacks the entries behind it, and takes it up again once it replays to another commit", () => {
    const d = { ...entry(1, "d"), parked: { sha: "n+d", at: NOW, files: ["x.test.ts"] } };
    const e = entry(2, "e");
    const skipped: Array<Entry> = [];
    expect(stackOf("n", [d, e], replayed, { skipped })).toEqual([
      { sha: "n+e", ids: [2], tips: ["n+e"] },
    ]);
    expect(skipped).toEqual([d]);

    // e landed: next is where d would be replayed to a new commit.
    expect(stackOf("n+e", [d], replayed)).toEqual([{ sha: "n+e+d", ids: [1], tips: ["n+e+d"] }]);
  });
});

describe("settle", () => {
  const facts = (more: Partial<Parameters<typeof settle>[1]> = {}) => ({
    now: NOW,
    alive: () => true,
    onNext: () => false,
    alone: (e: Entry): Replayed => ({ kind: "tip", sha: `n+${e.branch}` }),
    ...more,
  });

  it("an entry in a stack that is on next has landed, with its own commit and the stack's run", () => {
    const s = state(
      [entry(1, "a"), entry(2, "b")],
      [{ sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"], link: "https://run/9" }],
    );
    const r = settle(s, facts({ onNext: (sha) => sha === "n+a+b" }));
    expect(r.state.entries.map((e) => e.outcome)).toEqual([
      { kind: "landed", at: NOW, next: "n+a+b", tip: "n+a", link: "https://run/9" },
      { kind: "landed", at: NOW, next: "n+a+b", tip: "n+a+b", link: "https://run/9" },
    ]);
    expect(r.lines).toEqual([
      "landed a as n+a on next n+a+b: https://run/9",
      "landed b as n+a+b on next n+a+b: https://run/9",
    ]);
  });

  it.each<[string, Replayed, Entry["outcome"]]>([
    [
      "conflicts with next is ejected with its files",
      { kind: "conflict", files: ["x.ts"] },
      { kind: "conflict", at: NOW, files: ["x.ts"] },
    ],
    [
      "replays empty on next has its changes there",
      { kind: "empty" },
      { kind: "on-next", at: NOW },
    ],
    ["replays onto next waits", { kind: "tip", sha: "n+a" }, undefined],
  ])("an entry that %s", (_n, alone, outcome) => {
    const r = settle(state([entry(1, "a")]), facts({ alone: () => alone }));
    expect(r.state.entries[0]?.outcome).toEqual(outcome);
  });

  it.each<[string, Entry["outcome"], Entry["outcome"]]>([
    [
      "ejected",
      { kind: "ejected", at: NOW, sha: "n+p", link: "https://run/4", failures: [], flake: false },
      {
        kind: "ejected",
        at: NOW,
        sha: "n+p",
        link: "https://run/4",
        failures: [],
        flake: false,
        parent: "p",
      },
    ],
    [
      "withdrawn",
      { kind: "withdrawn", at: NOW, by: "request" },
      { kind: "ejected", at: NOW, sha: "", link: "", failures: [], flake: false, parent: "p" },
    ],
    [
      "landed",
      { kind: "landed", at: NOW, next: "n+p", tip: "n+p", link: "https://run/4" },
      undefined,
    ],
  ])("an entry joined after a parent whose entry was %s", (_n, parentOutcome, outcome) => {
    const parent = entry(1, "p", parentOutcome === undefined ? {} : { outcome: parentOutcome });
    const r = settle(state([parent, entry(2, "c", { after: "p" })]), facts());
    expect(r.state.entries[1]?.outcome).toEqual(outcome);
    if (outcome?.kind === "ejected")
      expect(r.lines).toEqual([
        "ejected c (8): its parent p, which it was joined after, left the queue without landing",
      ]);
  });

  it("a gone caller's entry stays waiting, in a stack or not, and a gone driver is forgotten", () => {
    const s = {
      ...state([entry(1, "a"), entry(2, "b")], [{ sha: "n+b", ids: [2], tips: ["n+b"] }]),
      drivers: [{ pid: 9, start: null }],
    };
    const r = settle(s, facts({ alive: () => false }));
    expect(r.state.entries.map((e) => e.outcome?.kind)).toEqual([undefined, undefined]);
    expect(r.state.drivers).toEqual([]);
    expect(r.lines).toEqual(["forgot a gone driver"]);
  });
});

describe("withdraw", () => {
  const s = state([entry(1, "a"), entry(2, "b")], [{ sha: "n+b", ids: [2], tips: ["n+b"] }]);
  const starting = {
    ...s,
    starting: [{ branch: "c", commit: "c-1", caller: { pid: 5, start: null }, since: NOW }],
  };

  it("takes a branch's record of waiting for its own run (legacy) away", () => {
    const r = withdraw(starting, "c", NOW);
    expect(r.refused).toBe(false);
    expect(r.state.starting).toEqual([]);
    expect(r.lines).toEqual(["withdrew c before it joined"]);
  });

  it("withdraws a waiting entry no stack holds, as an outcome its log line names", () => {
    const r = withdraw(s, "a", NOW);
    expect(r.state.entries[0]?.outcome).toEqual({ kind: "withdrawn", at: NOW, by: "request" });
    expect(r.lines).toEqual(["withdrawn a by land --withdraw"]);
    expect(isOutcomeLine(r.lines[0] ?? "")).toBe(true);
  });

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

  it("withdraws an entry a stack holds while the queue is stopped, saying the others are tested without it", () => {
    const stopped = { ...s, stopped: { at: NOW, sha: "n+b", why: "w" } };
    const r = withdraw(stopped, "b", NOW);
    expect(r.refused).toBe(false);
    expect(r.state.entries[1]?.outcome).toEqual({ kind: "withdrawn", at: NOW, by: "request" });
    expect(r.lines).toEqual(["withdrawn b by land --withdraw"]);
    expect(r.what).toContain("the others are tested without it once the queue moves again");
  });

  it("withdrawUnstaked by a broken caller records why, in the outcome and its log line", () => {
    const r = withdrawUnstaked(s, 1, NOW, "broken");
    expect(r.state.entries[0]?.outcome).toEqual({ kind: "withdrawn", at: NOW, by: "broken" });
    expect(r.lines).toEqual(["withdrawn a: its moves kept breaking"]);
    expect(isOutcomeLine(r.lines[0] ?? "")).toBe(true);
    expect(withdrawUnstaked(s, 2, NOW, "broken")).toEqual({ state: s, lines: [] });
  });

  it("a landing joins at once, whatever record of waiting for its own run an older pnpm land left for the branch: the record goes, and another branch's stays", () => {
    const caller = { pid: 5, start: null };
    const records = [
      { branch: "c", commit: "c-1", caller, since: NOW },
      { branch: "d", commit: "d-1", caller, since: NOW },
    ];
    const r = joinTakingOver(
      { ...s, starting: records },
      { branch: "c", base: "n", vetted: "c-2", caller, now: NOW },
    );
    expect(r.state.starting).toEqual([records[1]]);
    expect(r.state.entries.at(-1)).toMatchObject({ branch: "c", vetted: "c-2" });
    expect(r.lines).toEqual(["join c at c-2", "c's wait for its own run ended: it joined at once"]);
  });

  it.each([
    [
      "an entry in a stack",
      "b",
      "b's entry is in a stack under test: it lands or is ejected with it",
    ],
    ["a branch nothing waits for", "x", "no landing of x waits"],
  ])("refuses %s and changes nothing", (_n, branch, what) => {
    const r = withdraw(s, branch, NOW);
    expect(r).toMatchObject({ refused: true, what, lines: [], state: s });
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

  it("a new branch joins at the end with the next id", () => {
    const r = join(state([entry(1, "a")]), j("b", "b-1"));
    expect(r.id).toBe(2);
    expect(r.state.entries.map((e) => [e.id, e.branch, e.vetted])).toEqual([
      [1, "a", "a-1"],
      [2, "b", "b-1"],
    ]);
    expect(r.state.seq).toBe(2);
  });

  it("a branch joined --after another waits right behind it and the branches already behind it, and says so on a takeover", () => {
    const s = state([entry(1, "p"), entry(2, "c1", { after: "p" }), entry(3, "o")]);
    const r = join(s, { ...j("c2", "c2-1"), after: "p" });
    expect(r.state.entries.map((e) => [e.id, e.branch, e.after])).toEqual([
      [1, "p", undefined],
      [2, "c1", "p"],
      [4, "c2", "p"],
      [3, "o", undefined],
    ]);
    const again = join(r.state, { ...j("o", "o-1"), after: "c2" });
    expect(again.state.entries.map((e) => [e.id, e.after])).toEqual([
      [1, undefined],
      [2, "p"],
      [4, "p"],
      [3, "c2"],
    ]);
  });

  it("joining again with the same commit takes the entry over, with its id and place", () => {
    const r = join(state([entry(1, "a"), entry(2, "b")]), j("a", "a-1"));
    expect(r.id).toBe(1);
    expect(r.state.entries.map((e) => [e.id, e.caller.pid])).toEqual([
      [1, 7],
      [2, 102],
    ]);
  });

  it("--keep is the newest caller's: a new entry joins with it, a takeover and a newer commit carry it, and a caller without it clears it", () => {
    const kept = join(state([entry(1, "a")]), { ...j("b", "b-1"), keep: true });
    expect(kept.state.entries.map((e) => [e.branch, e.keep])).toEqual([
      ["a", undefined],
      ["b", true],
    ]);
    const taken = join(kept.state, { ...j("b", "b-1"), keep: true, caller: { ...caller, pid: 8 } });
    expect(taken.state.entries.find((e) => e.branch === "b")?.keep).toBe(true);
    const newer = join(kept.state, { ...j("b", "b-2"), keep: true });
    expect(newer.state.entries.find((e) => e.branch === "b")?.keep).toBe(true);
    const cleared = join(kept.state, j("b", "b-1"));
    expect(cleared.state.entries.find((e) => e.branch === "b")?.keep).toBeUndefined();
    expect(cleared.lines).toEqual([]);
    // The same caller and commit, differing in --keep alone, still changes the entry.
    const again = join(state([{ ...entry(1, "a"), caller }]), { ...j("a", "a-1"), keep: true });
    expect(again.state.entries[0]?.keep).toBe(true);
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

  it("a newer commit replaces a waiting entry's in its place, as a new entry", () => {
    const r = join(state([entry(1, "a"), entry(2, "b")]), j("a", "a-2"));
    expect(r).toMatchObject({ id: 3, followed: false });
    expect(r.state.entries.map((e) => [e.id, e.branch, e.vetted, e.joined])).toEqual([
      [3, "a", "a-2", NOW - MINUTE],
      [2, "b", "b-1", NOW - MINUTE],
    ]);
  });

  it("a newer commit of an entry in a stack waits on the entry, which keeps its commit and is followed", () => {
    const r = join(
      state([entry(1, "a")], [{ sha: "n+a", ids: [1], tips: ["n+a"] }]),
      j("a", "a-2"),
    );
    expect(r).toMatchObject({ id: 1, followed: true });
    expect(r.state.entries[0]).toMatchObject({
      vetted: "a-1",
      caller,
      newer: { vetted: "a-2", base: "base" },
    });
  });

  it("a still newer commit takes the place of the one waiting on an entry in a stack", () => {
    const waiting = entry(1, "a", { newer: { vetted: "a-2", base: "base" } });
    const r = join(state([waiting], [{ sha: "n+a", ids: [1], tips: ["n+a"] }]), j("a", "a-3"));
    expect(r.state.entries[0]).toMatchObject({ vetted: "a-1", newer: { vetted: "a-3" } });
  });

  it("joining to go first marks the entry and logs who asked, unless the entry is in a stack already", () => {
    const front = { ...j("q", "q-1"), front: "7 in /w/q" };
    const joined = join(state([entry(1, "a")]), front);
    expect(joined.state.entries[1]).toMatchObject({ branch: "q", front: true });
    expect(joined.lines).toEqual(["join q at q-1 to go first, asked by 7 in /w/q"]);
    const over = join(state([entry(1, "a"), entry(2, "q")]), front);
    expect(over.state.entries[1]).toMatchObject({ id: 2, front: true });
    expect(over.lines).toEqual(["q is waited on by 7", "q waits to go first, asked by 7 in /w/q"]);
    const inStack = join(state([entry(1, "q")], [{ sha: "n+q", ids: [1], tips: ["n+q"] }]), front);
    expect(inStack.state.entries[0]?.front).toBeUndefined();
  });

  it("a branch whose earlier entry left the queue joins anew", () => {
    const left = entry(1, "a", { outcome: { kind: "withdrawn", at: NOW - MINUTE, by: "request" } });
    const r = join(state([left]), j("a", "a-1"));
    expect(r.id).toBe(2);
    expect(r.state.entries).toHaveLength(2);
  });
});

describe("renew", () => {
  const newer = { vetted: "a-2", base: "base-2" };
  const failed = { link: "run/1", failures: [] };
  const stack = (sha: string, more: Partial<Stack> = {}): Stack => ({
    sha,
    ids: [2, 1],
    tips: ["n+b", sha],
    ...more,
  });

  it.each([
    ["the one stack holding it failed", [stack("n+b+a", { failed })]],
    [
      "the stack holding it on this next was never pushed, and the one that may pass is on an older next",
      [stack("old+b+a")],
    ],
  ])(
    "a newer commit takes its entry's place as a new entry in no stack, which the entry's callers follow, once no stack holding it can land: %s",
    (_n, stacks) => {
      const s = state([entry(2, "b"), entry(1, "a", { newer }), entry(3, "c")], stacks);
      const r = renew(s, [
        { sha: "n+b", ids: [2], tips: ["n+b"] },
        { sha: "n+b+a", ids: [2, 1], tips: ["n+b", "n+b+a"] },
      ]);
      expect(
        r.state.entries.map((e) => [e.id, e.branch, e.vetted, e.base, e.newer, e.took]),
      ).toEqual([
        [2, "b", "b-1", "base", undefined, undefined],
        [4, "a", "a-2", "base-2", undefined, 1],
        [3, "c", "c-1", "base", undefined, undefined],
      ]);
      expect(staked(r.state, 4)).toBe(false);
      expect(r.lines).toHaveLength(1);
    },
  );

  it("a newer commit waits while a stack holding its entry may still pass", () => {
    const s = state([entry(2, "b"), entry(1, "a", { newer })], [stack("n+b+a")]);
    const r = renew(s, [
      { sha: "n+b", ids: [2], tips: ["n+b"] },
      { sha: "n+b+a", ids: [2, 1], tips: ["n+b", "n+b+a"] },
    ]);
    expect(r).toEqual({ state: s, lines: [] });
  });
});

describe("probeRunner", () => {
  const job = (name: string, file = "x.test.ts") => [
    `${name} failed:`,
    `  FAIL   suite  ${file} > breaks`,
  ];

  it.each<[string, ReadonlyArray<string>, string, string?]>([
    [
      "a test only the Windows suite failed runs alone on its runner kind",
      job("windows suite"),
      "windows-suite",
    ],
    ["one only the Windows journeys failed, on theirs", job("windows journeys"), "windows"],
    [
      "one a Linux job failed, on Linux, where it fails alone as it did",
      job("linux suite"),
      "docker",
    ],
    [
      "one that failed on Linux and on Windows, on Linux, the cheaper place to find it",
      [...job("windows suite"), ...job("linux suite")],
      "docker",
    ],
    [
      "one a Linux job didn't fail, whatever else that job failed, on Windows",
      [
        ...job("windows suite"),
        ...job("linux suite", "other.test.ts"),
        "linux journeys failed:",
        "  lint",
      ],
      "windows-suite",
    ],
    [
      "one a Linux job only found slow, on the headroom rule, which finds no test failing there, on Windows",
      [
        ...job("windows suite"),
        "linux suite failed:",
        `  ${HEADROOM_FAILED}`,
        "  2.1 s of 5 s: x.test.ts > breaks",
      ],
      "windows-suite",
    ],
    [
      "a shell journey that failed on Linux and on Windows, where Linux can't run it alone, on Windows",
      [
        ...job("linux journeys", "packages/shell/test/app.journey.test.ts"),
        ...job("windows journeys", "packages/shell/test/app.journey.test.ts"),
      ],
      "windows",
      "packages/shell/test/app.journey.test.ts",
    ],
    ["a red whose jobs aren't named, on Linux", ["FAIL  x.test.ts > breaks"], "docker"],
  ])("%s", (_, failures, expected, file) => {
    expect(probeRunner(failures, file ?? "x.test.ts")).toBe(expected);
  });
});

describe("aloneFirst", () => {
  const job = (name: string, file = "x.test.ts") => [
    `${name} failed:`,
    `  FAIL   suite  ${file} > breaks`,
  ];
  const through = (file = "x.test.ts"): Blame => ({
    kind: "suspects",
    file,
    ids: [3],
    through: true,
  });
  const changed = (file: string): Blame => ({ kind: "suspects", file, ids: [3] });

  it.each<[string, ReadonlyArray<Blame>, ReadonlyArray<string>, boolean]>([
    [
      "a test that only imports the entry's changes, failed only on Windows",
      [through()],
      job("windows suite"),
      true,
    ],
    ["the same, failed by the Windows journeys", [through()], job("windows journeys"), true],
    ["the same, failed on Linux", [through()], job("linux suite"), false],
    [
      "the same, failed on Linux and on Windows, though Linux can't run it alone",
      [through("packages/shell/test/app.journey.test.ts")],
      [
        ...job("linux journeys", "packages/shell/test/app.journey.test.ts"),
        ...job("windows journeys", "packages/shell/test/app.journey.test.ts"),
      ],
      false,
    ],
    [
      "one that only imports and one the entry changed itself, both only on Windows",
      [through(), changed("c.test.ts")],
      [...job("windows suite"), ...job("windows suite", "c.test.ts")],
      false,
    ],
    [
      "a test the entry changed itself, only on Windows",
      [changed("x.test.ts")],
      job("windows suite"),
      false,
    ],
    ["no failing file", [], job("windows suite"), false],
  ])("%s", (_, blames, failures, expected) => {
    expect(aloneFirst(blames, failures)).toBe(expected);
  });
});

describe("runsAlone", () => {
  it.each<[string, string, "docker" | "windows" | "windows-suite", boolean]>([
    ["a test of the suite", "packages/core/test/x.test.ts", "docker", true],
    ["a screens test", "packages/renderer/test/screens/done.test.ts", "docker", true],
    ["a real-tool test", "packages/core/test/media.tools.test.ts", "docker", true],
    [
      "a packaged journey, which needs the built package, on Linux",
      "packages/shell/test/packaged.package.test.ts",
      "docker",
      false,
    ],
    [
      "a packaged journey, on Windows as well",
      "packages/shell/test/packaged.package.test.ts",
      "windows",
      false,
    ],
    [
      "a shell journey, which needs a display manual.yml doesn't give, on Linux",
      "packages/shell/test/app.journey.test.ts",
      "docker",
      false,
    ],
    [
      "the journeys' own test, which no display wraps",
      "packages/journey/test/journey.test.ts",
      "docker",
      true,
    ],
    [
      "a shell journey, on Windows, where it needs none",
      "packages/shell/test/app.journey.test.ts",
      "windows",
      true,
    ],
  ])("%s runs alone: %s", (_what, file, runner, expected) => {
    expect(runsAlone(file, runner)).toBe(expected);
  });
});

describe("decide with the failing test run alone on next's tip", () => {
  const start = (more: object) => ({
    kind: "start" as const,
    file: "x.test.ts",
    runner: "docker" as const,
    base: "n",
    ...more,
  });

  it("a lone entry red in tests it didn't change gets them run alone on next's tip, nothing else, before it is ejected", () => {
    expect(
      decide(view(["a"], { a: "red" }, { probe: () => start({ controlOnly: true }) })),
    ).toEqual({ kind: "probe", count: 1, file: "x.test.ts", base: "n", controlOnly: true });
  });

  it("the control's run going is waited for, and the lone entry is not ejected meanwhile", () => {
    expect(decide(view(["a"], { a: "red" }, { probe: () => ({ kind: "going" }) }))).toEqual({
      kind: "wait",
      sha: "a",
      probing: true,
    });
  });

  it("a lone entry whose control passed alone is ejected, or parked, as it was", () => {
    expect(decide(view(["a"], { a: "red" }))).toEqual({ kind: "eject" });
    expect(decide(view(["a"], { a: "red" }, { parkable: () => true }))).toEqual({ kind: "park" });
  });

  it.each([
    ["a lone entry", ["a"], "a"],
    ["a stack of four", four, "a+b+c+d"],
  ])(
    "%s whose failing tests fail alone on next's tip stops the queue, naming who last changed them, and ejects no one",
    (_, prefixes, red) => {
      const a = decide(
        view(
          prefixes,
          { [red]: "red" },
          {
            probe: () => ({
              kind: "next",
              file: "x.test.ts",
              who: "last changed on next by fix/z",
            }),
          },
        ),
      );
      expect(a).toMatchObject({ kind: "stop", sha: red });
      expect(a.kind === "stop" ? a.why : "").toContain("next itself is red");
      expect(a.kind === "stop" ? a.why : "").toContain("x.test.ts");
      expect(a.kind === "stop" ? a.why : "").toContain("last changed on next by fix/z");
      expect(a.kind === "stop" ? a.why : "").toContain("pnpm land <branch> --front");
    },
  );

  it("a stack of several entries runs the control beside its tips", () => {
    expect(decide(view(four, { "a+b+c+d": "red" }, { probe: () => start({}) }))).toEqual({
      kind: "probe",
      count: 4,
      file: "x.test.ts",
      base: "n",
    });
  });
});

describe("probed", () => {
  const tips = ["n+a", "n+a+b", "n+a+b+c"];
  const at = NOW - 5 * MINUTE;
  const probe = { file: "x.test.ts", at, tips };
  const runs =
    (v: Readonly<Record<string, Verdict | "none">>) =>
    (tip: string): Verdict | "none" =>
      v[tip] ?? "none";

  it.each<[string, Readonly<Record<string, Verdict | "none">>, number, unknown]>([
    [
      "the first prefix to fail alone names its last entry, when every tip before it passed and the whole stack failed too",
      { "n+a": "passed", "n+a+b": "failed", "n+a+b+c": "failed" },
      NOW,
      { kind: "found", count: 2 },
    ],
    [
      "the whole stack failing alone with the others passing names the last entry",
      { "n+a": "passed", "n+a+b": "passed", "n+a+b+c": "failed" },
      NOW,
      { kind: "found", count: 3 },
    ],
    [
      "a run still going is waited for",
      { "n+a": "passed", "n+a+b": "running", "n+a+b+c": "failed" },
      NOW,
      { kind: "going" },
    ],
    [
      "a run that hasn't shown yet is waited for while it may still show",
      { "n+a": "passed", "n+a+b": "passed" },
      at + NO_RUN_MS - 1,
      { kind: "going" },
    ],
    [
      "a run that never showed is no verdict once it may no longer show: the search halves",
      { "n+a": "passed", "n+a+b": "passed" },
      at + NO_RUN_MS,
      undefined,
    ],
    [
      "every tip passing alone is a flake, or a failure of the full run only: green, which no entry breaks",
      { "n+a": "passed", "n+a+b": "passed", "n+a+b+c": "passed" },
      NOW,
      { kind: "green" },
    ],
    [
      "a tip before the first failure that ended with no verdict leaves it unnamed: the search halves",
      { "n+a": "cancelled", "n+a+b": "failed", "n+a+b+c": "failed" },
      NOW,
      undefined,
    ],
    [
      "runs still going after their time are given up on",
      { "n+a": "passed", "n+a+b": "running", "n+a+b+c": "failed" },
      at + PROBE_MS,
      undefined,
    ],
  ])("%s", (_, verdicts, now, expected) => {
    expect(probed(probe, runs(verdicts), now)).toEqual(expected);
  });

  it("waits longer for runs on a Windows runner kind, whose one runner takes the tips one after the other, and gives up when that is over", () => {
    const going = { "n+a": "passed", "n+a+b": "running", "n+a+b+c": "failed" } as const;
    const windows = { ...probe, runner: "windows-suite" } as const;
    const late = at + PROBE_MS + MINUTE;
    expect(probed(probe, runs(going), late)).toBeUndefined();
    expect(probed(windows, runs(going), late)).toEqual({ kind: "going" });
    expect(probed(windows, runs(going), at + probeWaitMs("windows-suite", 3))).toBeUndefined();
    expect(probeWaitMs("docker", 3)).toBe(PROBE_MS);
    expect(probeWaitMs("windows-suite", 3)).toBeGreaterThan(PROBE_MS);
  });

  it("is green when the whole stack passed alone though an earlier tip failed alone: what lands is the whole tip, which passes", () => {
    expect(
      probed(probe, runs({ "n+a": "passed", "n+a+b": "failed", "n+a+b+c": "passed" }), at + MINUTE),
    ).toEqual({ kind: "green" });
  });

  it("is green at once when the whole stack passed alone, whatever the other tips are still running, since no tip is then the first to fail", () => {
    expect(
      probed(probe, runs({ "n+a": "running", "n+a+b": "none", "n+a+b+c": "passed" }), at + MINUTE),
    ).toEqual({ kind: "green" });
  });

  // The control: the same file alone on next's own tip, `base`.  Queue runs 6066 and
  // 6074 (2026-12-02): scripts/suite.test.ts failed alone on every tip of the stack,
  // next's too (manual.yml listed `*.cards.ts` files, which the gate's runs don't), so
  // the first entry was "the first to fail alone" and was ejected, innocent.
  describe("with the control on next's tip", () => {
    const withBase = { ...probe, base: "n" };
    it.each<[string, Readonly<Record<string, Verdict | "none">>, number, unknown]>([
      [
        "every tip failing alone, next's too: the file fails alone on next itself, which names no entry",
        { n: "failed", "n+a": "failed", "n+a+b": "failed", "n+a+b+c": "failed" },
        NOW,
        { kind: "next" },
      ],
      [
        "next failing alone while the tips are still going: next is red already",
        { n: "failed", "n+a": "running" },
        NOW,
        { kind: "next" },
      ],
      [
        "next passing alone, the first prefix to fail alone names its last entry as before",
        { n: "passed", "n+a": "passed", "n+a+b": "failed", "n+a+b+c": "failed" },
        NOW,
        { kind: "found", count: 2 },
      ],
      [
        "next passing alone, the first tip failing alone names the first entry",
        { n: "passed", "n+a": "failed", "n+a+b": "failed", "n+a+b+c": "failed" },
        NOW,
        { kind: "found", count: 1 },
      ],
      [
        "next's run still going is waited for, whatever the tips say",
        { n: "running", "n+a": "failed", "n+a+b": "failed", "n+a+b+c": "failed" },
        NOW,
        { kind: "going" },
      ],
      [
        "next's run that ended with no verdict leaves the failing tip unnamed: the search halves",
        { n: "cancelled", "n+a": "failed", "n+a+b": "failed", "n+a+b+c": "failed" },
        NOW,
        undefined,
      ],
      [
        "next's run that never showed, once it may no longer show, leaves it unnamed too",
        { "n+a": "failed", "n+a+b": "failed", "n+a+b+c": "failed" },
        at + NO_RUN_MS,
        undefined,
      ],
      [
        "the whole stack passing alone is green, though the control is still going or ended with no verdict",
        { n: "running", "n+a": "running", "n+a+b": "none", "n+a+b+c": "passed" },
        NOW,
        { kind: "green" },
      ],
      [
        "the whole stack passing alone is green, next passing too",
        { n: "passed", "n+a": "passed", "n+a+b": "passed", "n+a+b+c": "passed" },
        NOW,
        { kind: "green" },
      ],
    ])("%s", (_, verdicts, now, expected) => {
      expect(probed(withBase, runs(verdicts), now)).toEqual(expected);
    });

    it("waits one run longer on a Windows runner kind for the control, which takes its turn too", () => {
      const windows = { ...withBase, runner: "windows-suite" } as const;
      const going = {
        n: "passed",
        "n+a": "running",
        "n+a+b": "failed",
        "n+a+b+c": "failed",
      } as const;
      const late = at + probeWaitMs("windows-suite", 3) + MINUTE;
      expect(probed(windows, runs(going), late)).toEqual({ kind: "going" });
      expect(probed(windows, runs(going), at + probeWaitMs("windows-suite", 4))).toBeUndefined();
    });

    // A lone entry's stack has no tip to run: next's run alone says all there is.
    it.each<[string, Verdict | "none", number, unknown]>([
      ["next failing alone: next is red", "failed", NOW, { kind: "next" }],
      [
        "next passing alone: nothing found, the entry is judged as it was",
        "passed",
        NOW,
        undefined,
      ],
      ["next's run going", "running", NOW, { kind: "going" }],
      ["next's run not shown yet", "none", at + MINUTE, { kind: "going" }],
      ["next's run never shown", "none", at + NO_RUN_MS, undefined],
    ])("for a lone entry, with %s", (_, state, now, expected) => {
      expect(probed({ ...withBase, tips: [] }, runs({ n: state }), now)).toEqual(expected);
    });
  });
});

describe("record", () => {
  const s = state([entry(1, "a"), entry(2, "b")]);
  const prefixes: readonly [Stack, Stack] = [
    { sha: "n+a", ids: [1], tips: ["n+a"] },
    { sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"] },
  ];

  it("parking records the entry's red commit, when and the files that failed, leaves it waiting, and says why", () => {
    const r = record(s, { kind: "park" }, prefixes, NOW, {
      ejection: {
        link: "https://run/5",
        failures: ["FAIL  |in process| x.test.ts > breaks"],
        flake: true,
      },
    });
    expect(r.state.entries[0]?.outcome).toBeUndefined();
    expect(r.state.entries[0]?.parked).toEqual({ sha: "n+a", at: NOW, files: ["x.test.ts"] });
    expect(r.lines).toEqual([
      "park a: n+a failed in x.test.ts, which no branch of its stack changed, so it waits for next to move and gets a run of its own: https://run/5",
    ]);
  });

  it("a probe records the file and each prefix's tip on the red stack, once, and says why", () => {
    const red = state(s.entries, [
      { ...prefixes[1], failed: { link: "https://run/5", failures: [] } },
    ]);
    const probe = { kind: "probe", count: 2, file: "x.test.ts" } as const;
    const r = record(red, probe, prefixes, NOW, {});
    expect(r.state.stacks.find((x) => x.sha === "n+a+b")).toEqual({
      ...prefixes[1],
      failed: { link: "https://run/5", failures: [] },
      probe: { file: "x.test.ts", at: NOW, tips: ["n+a", "n+a+b"] },
    });
    expect(r.lines).toEqual([
      "run x.test.ts alone on each of the 2 tips of n+a+b's stack (a, b), to find the entry that breaks it",
    ]);
    expect(record(r.state, probe, prefixes, NOW + MINUTE, {})).toEqual({
      state: r.state,
      lines: [],
    });
  });

  it("a probe with a control records next's tip, with the tips beside it or, for a lone entry, alone, and says which", () => {
    const red = state(s.entries, [
      { ...prefixes[1], failed: { link: "https://run/5", failures: [] } },
      { ...prefixes[0], failed: { link: "https://run/6", failures: [] } },
    ]);
    const both = record(
      red,
      { kind: "probe", count: 2, file: "x.test.ts\ny.test.ts", base: "n" },
      prefixes,
      NOW,
      {},
    );
    expect(both.state.stacks.find((x) => x.sha === "n+a+b")?.probe).toEqual({
      file: "x.test.ts\ny.test.ts",
      at: NOW,
      tips: ["n+a", "n+a+b"],
      base: "n",
    });
    expect(both.lines).toEqual([
      "run x.test.ts, y.test.ts alone on each of the 2 tips of n+a+b's stack (a, b) and on next's tip n, to find the entry that breaks it",
    ]);

    const lone = record(
      red,
      { kind: "probe", count: 1, file: "x.test.ts", base: "n", controlOnly: true },
      prefixes,
      NOW,
      {},
    );
    expect(lone.state.stacks.find((x) => x.sha === "n+a")?.probe).toEqual({
      file: "x.test.ts",
      at: NOW,
      tips: [],
      base: "n",
    });
    expect(lone.lines).toEqual([
      "run x.test.ts alone on next's tip n, to tell whether next itself is red, as no entry of n+a's stack (a) changed it",
    ]);
  });

  it("a probe on a Windows runner kind records which, and one on Linux records nothing more", () => {
    const red = state(s.entries, [
      { ...prefixes[1], failed: { link: "https://run/5", failures: [] } },
    ]);
    const windows = record(
      red,
      { kind: "probe", count: 2, file: "x.test.ts", runner: "windows-suite" },
      prefixes,
      NOW,
      {},
    );
    expect(windows.state.stacks.find((x) => x.sha === "n+a+b")?.probe).toEqual({
      file: "x.test.ts",
      at: NOW,
      tips: ["n+a", "n+a+b"],
      runner: "windows-suite",
    });
    const linux = record(red, { kind: "probe", count: 2, file: "x.test.ts" }, prefixes, NOW, {});
    expect(linux.state.stacks.find((x) => x.sha === "n+a+b")?.probe).toEqual({
      file: "x.test.ts",
      at: NOW,
      tips: ["n+a", "n+a+b"],
    });
    expect(windows.lines[0]).toContain("x.test.ts alone on windows-suite on each of the 2 tips");
  });

  it("a search of the tips takes the place of a confirmation of a slow test on the stack", () => {
    const confirmation = {
      file: "slow.test.ts",
      at: NOW,
      tips: ["n+a+b"],
      confirm: true,
      runner: "windows",
      rerun: { at: NOW, run: 7 },
    } as const;
    const red = state(s.entries, [
      { ...prefixes[1], failed: { link: "https://run/5", failures: [] }, probe: confirmation },
    ]);

    const search = record(
      red,
      { kind: "probe", count: 2, file: "x.test.ts" },
      prefixes,
      NOW + MINUTE,
      {},
    );
    expect(search.state.stacks.find((x) => x.sha === "n+a+b")?.probe).toEqual({
      file: "x.test.ts",
      at: NOW + MINUTE,
      tips: ["n+a", "n+a+b"],
    });
    expect(search.lines).toHaveLength(1);
  });

  it("an ejection found by running the test alone says so, and the entry's outcome keeps it", () => {
    const r = record(
      s,
      { kind: "eject", count: 2, id: 2, blame: ["x.test.ts"], alone: true },
      prefixes,
      NOW,
      {
        ejection: { link: "https://run/5", failures: [], flake: false },
      },
    );
    expect(r.state.entries[1]?.outcome).toMatchObject({
      kind: "ejected",
      alone: true,
      flake: false,
    });
    expect(r.lines).toEqual([
      "ejected b (8): stack n+a+b failed in x.test.ts, which fails alone on b's tip and passes alone on the tip before it, so b is ejected on blame without a search: https://run/5",
    ]);
  });

  it("a push records the stack and when, and starts its dispatch allowance anew", () => {
    const before = state(s.entries, [
      {
        sha: "n+a+b",
        ids: [1, 2],
        tips: [],
        pushed: NOW - 30 * MINUTE,
        dispatched: NOW - 20 * MINUTE,
      },
    ]);
    const r = record(before, { kind: "push", count: 2 }, prefixes, NOW, {});
    expect(r.state.stacks).toEqual([{ ...prefixes[1], pushed: NOW }]);
    expect(r.lines).toEqual(["push n+a+b to queue (a, b)"]);
  });

  it("moving next records the stack with its run once; deciding it again writes nothing", () => {
    const r = record(s, { kind: "advance", count: 1 }, prefixes, NOW, { link: "https://run/3" });
    expect(r.state.stacks).toEqual([{ ...prefixes[0], link: "https://run/3" }]);
    expect(
      record(r.state, { kind: "advance", count: 1 }, prefixes, NOW, { link: "https://run/3" })
        .lines,
    ).toEqual([]);
  });

  it("an ejection records the red stack's run, its failures and whether it may be a flake", () => {
    const r = record(s, { kind: "eject" }, prefixes, NOW, {
      ejection: { link: "https://run/4", failures: ["docker failed:"], flake: true },
    });
    expect(r.state.entries[0]?.outcome).toEqual({
      kind: "ejected",
      at: NOW,
      sha: "n+a",
      link: "https://run/4",
      failures: ["docker failed:"],
      flake: true,
    });
    expect(r.lines).toEqual(["ejected a (8): stack n+a failed, maybe a flake: https://run/4"]);
  });

  it("an ejection on blame takes the culprit out of a larger stack, whichever place it holds, records the failing files and leaves the others waiting", () => {
    const r = record(s, { kind: "eject", count: 2, id: 2, blame: ["b.test.ts"] }, prefixes, NOW, {
      ejection: { link: "https://run/5", failures: ["docker failed:"], flake: false },
    });
    expect(r.state.entries.map((e) => [e.id, e.outcome?.kind])).toEqual([
      [1, undefined],
      [2, "ejected"],
      ...r.state.entries.slice(2).map((e): [number, undefined] => [e.id, undefined]),
    ]);
    expect(r.state.entries[1]?.outcome).toMatchObject({ sha: "n+a+b", blame: ["b.test.ts"] });
    expect(r.lines).toEqual([
      "ejected b (8): stack n+a+b failed in b.test.ts, which only b changed of its entries, so b is ejected on blame without a search: https://run/5",
    ]);
    // An id outside the prefix is no ejection.
    expect(
      record(s, { kind: "eject", count: 1, id: 2, blame: ["b.test.ts"] }, prefixes, NOW, {}).lines,
    ).toEqual([]);
  });

  it("a wait records the run going on its stack and when it was first seen, once per run, naming the run by its link", () => {
    const pushed = state(s.entries, [{ ...prefixes[1], pushed: NOW - 2 * DEADLINE_MS }]);
    const wait = (run: number) => ({ kind: "wait", sha: "n+a+b", run }) as const;
    const seen = record(pushed, wait(7), prefixes, NOW, {});
    expect(seen.state.stacks).toEqual([
      { ...prefixes[1], pushed: NOW - 2 * DEADLINE_MS, going: { run: 7, seen: NOW } },
    ]);
    expect(seen.lines).toEqual(["the run of n+a+b on queue is going (run id 7)"]);
    // Named by its link where the caller has it: Forgejo's pages number runs apart from their ids.
    expect(record(pushed, wait(7), prefixes, NOW, { link: "https://run/5" }).lines).toEqual([
      "the run of n+a+b on queue is going: https://run/5",
    ]);
    expect(record(seen.state, wait(7), prefixes, NOW + MINUTE, {}).lines).toEqual([]);
    const byHand = record(
      { ...seen.state, stacks: [{ ...prefixes[1], going: { run: 7, seen: NOW, started: NOW } }] },
      wait(9),
      prefixes,
      NOW + DEADLINE_MS,
      {},
    );
    expect(byHand.state.stacks[0]?.going).toEqual({ run: 9, seen: NOW + DEADLINE_MS });
  });

  it("a wait records when a runner took the run up and when it began waiting for one again, once each, keeping when the run was first seen, between jobs or in a rerun, naming the run by its link", () => {
    const pushed = state(s.entries, [{ ...prefixes[1], pushed: NOW }]);
    const wait = (running: boolean) => ({ kind: "wait", sha: "n+a+b", run: 7, running }) as const;
    const queued = record(pushed, wait(false), prefixes, NOW, {});
    expect(queued.state.stacks[0]?.going).toEqual({ run: 7, seen: NOW });
    const linked = { link: "https://run/5" };
    const later = record(queued.state, wait(true), prefixes, NOW + 5 * MINUTE, linked);
    expect(later.state.stacks[0]?.going).toEqual({ run: 7, seen: NOW, started: NOW + 5 * MINUTE });
    expect(later.lines).toEqual(["a runner took up the run of n+a+b on queue: https://run/5"]);
    expect(record(later.state, wait(true), prefixes, NOW + 9 * MINUTE, {}).state).toBe(later.state);
    const between = record(later.state, wait(false), prefixes, NOW + 10 * MINUTE, linked);
    expect(between.lines).toEqual(["the run of n+a+b on queue waits for a runner: https://run/5"]);
    expect(between.state.stacks[0]?.going).toEqual({
      run: 7,
      seen: NOW,
      waiting: NOW + 10 * MINUTE,
    });
    expect(record(between.state, wait(false), prefixes, NOW + 99 * MINUTE, {}).state).toBe(
      between.state,
    );
    const again = record(between.state, wait(true), prefixes, NOW + 100 * MINUTE, {});
    expect(again.state.stacks[0]?.going).toEqual({
      run: 7,
      seen: NOW,
      started: NOW + 100 * MINUTE,
    });
  });

  it("a stop is recorded once, and the next move clears it", () => {
    const stop = { kind: "stop", sha: "n+a", ids: [1], why: "no run" } as const;
    const stopped = record(s, stop, prefixes, NOW, {});
    expect(stopped.state.stopped).toEqual({ at: NOW, sha: "n+a", why: "no run" });
    expect(record(stopped.state, stop, prefixes, NOW + MINUTE, {}).lines).toEqual([]);
    const moved = record(stopped.state, { kind: "wait", sha: "n+a" }, prefixes, NOW, {});
    expect(moved.state.stopped).toBeUndefined();
    expect(moved.lines).toEqual(["the queue moves again"]);
  });
});

describe("soleSuspect", () => {
  const suspects = (file: string, ...ids: Array<number>): Blame => ({
    kind: "suspects",
    file,
    ids,
  });
  it.each<[string, ReadonlyArray<Blame>, ReturnType<typeof soleSuspect>]>([
    [
      "one entry changed the one failing file",
      [suspects("a.test.ts", 3)],
      { id: 3, files: ["a.test.ts"] },
    ],
    [
      "the same one entry changed every failing file",
      [suspects("a.test.ts", 3), suspects("b.test.ts", 3)],
      { id: 3, files: ["a.test.ts", "b.test.ts"] },
    ],
    [
      "two entries changed a failing file: halving decides",
      [suspects("a.test.ts", 2, 3)],
      undefined,
    ],
    [
      "different entries changed different failing files: halving decides",
      [suspects("a.test.ts", 2), suspects("b.test.ts", 3)],
      undefined,
    ],
    [
      "a failing file no entry changed: it may be a flake or a break through other code, so halving decides",
      [suspects("a.test.ts", 3), { kind: "untouched", file: "b.test.ts" }],
      undefined,
    ],
    [
      "a failing file that fails on next itself keeps the rule that stops the queue",
      [{ kind: "on-next", file: "a.test.ts", also: "s0" }],
      undefined,
    ],
    ["no test file failed: halving decides", [], undefined],
  ])("%s", (_, blames, expected) => {
    expect(soleSuspect(blames)).toEqual(expected);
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

describe("blame through imports", () => {
  // No entry changes y.test.ts; entry 2 changes code it imports, entry 3 too in the last row.
  const touches = () => false;
  const branchOf = (id: number) => `b${id}`;
  const red = (sha: string, ids: ReadonlyArray<number>, file: string): Red => ({
    sha,
    ids,
    failures: ["windows suite failed:", `  FAIL  ${file} > breaks`],
  });

  it.each<[string, Red, ReadonlyArray<Red>, ReadonlyArray<number>, ReadonlyArray<Blame>]>([
    [
      "a failing test no branch changed, which imports code exactly one entry changed, points at that entry",
      red("s1", [1, 2, 3], "y.test.ts"),
      [],
      [2],
      [{ kind: "suspects", file: "y.test.ts", ids: [2], through: true }],
    ],
    [
      "one that imports code two entries changed points at neither: the search decides",
      red("s1", [1, 2, 3], "y.test.ts"),
      [],
      [2, 3],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
    [
      "one that also failed in a red stack without that entry's branch points at next, not at it",
      red("s2", [2, 3], "y.test.ts"),
      [red("s1", [1], "y.test.ts")],
      [2],
      [{ kind: "on-next", file: "y.test.ts", also: "s1" }],
    ],
    [
      "one that also failed in the red stacks of a search, which all hold that entry's branch, still points at it",
      red("s2", [2, 3], "y.test.ts"),
      [red("s1", [2, 3, 4], "y.test.ts")],
      [2],
      [{ kind: "suspects", file: "y.test.ts", ids: [2], through: true }],
    ],
    [
      "one that also failed in a red stack sharing no branch with it, whose own entry changed code it imports, fails on next itself",
      red("s2", [2, 3], "y.test.ts"),
      [red("s1", [4], "y.test.ts")],
      [2, 4],
      [{ kind: "on-next", file: "y.test.ts", also: "s1" }],
    ],
    [
      "one whose imports no entry changed points at no one",
      red("s1", [1, 2], "y.test.ts"),
      [],
      [],
      [{ kind: "untouched", file: "y.test.ts" }],
    ],
  ])("%s", (_n, r, others, reaching, blamed) => {
    expect(blame(r, others, touches, branchOf, (id) => reaching.includes(id))).toEqual(blamed);
  });

  it("an entry that only imports what the test fails on is ejected on blame like one that changed the test, and says through", () => {
    expect(soleSuspect([{ kind: "suspects", file: "y.test.ts", ids: [2], through: true }])).toEqual(
      { id: 2, files: ["y.test.ts"], through: true },
    );
    expect(
      soleSuspect([
        { kind: "suspects", file: "y.test.ts", ids: [2], through: true },
        { kind: "suspects", file: "x.test.ts", ids: [2] },
      ]),
    ).toEqual({ id: 2, files: ["y.test.ts", "x.test.ts"], through: true });
    expect(
      soleSuspect([
        { kind: "suspects", file: "y.test.ts", ids: [2], through: true },
        { kind: "suspects", file: "x.test.ts", ids: [3] },
      ]),
    ).toBeUndefined();
  });
});

describe("noteRed", () => {
  it("records a red stack's run once, saying who its failing tests point at", () => {
    const p = { sha: "n+a", ids: [1], tips: ["n+a"] };
    const failed = { link: "https://run/5", failures: ["docker failed:"] };
    const r = noteRed(state([entry(1, "a")]), p, failed, ["  x.test.ts: changed by a"]);
    expect(r.state.stacks).toEqual([{ ...p, failed }]);
    expect(r.lines).toEqual(["red n+a (a): https://run/5", "  x.test.ts: changed by a"]);
    expect(noteRed(r.state, p, failed, []).lines).toEqual([]);
  });
});

describe("ahead", () => {
  it("entries asked to go first move ahead of the other waiting entries, in their join order, and are then like any other", () => {
    const s = state([
      entry(1, "old", { outcome: { kind: "withdrawn", at: NOW, by: "request" } }),
      entry(2, "a"),
      entry(3, "q", { front: true }),
      entry(4, "b"),
      entry(5, "r", { front: true }),
    ]);
    const r = ahead(s);
    expect(r.state.entries.map((e) => [e.branch, e.front])).toEqual([
      ["old", undefined],
      ["q", undefined],
      ["r", undefined],
      ["a", undefined],
      ["b", undefined],
    ]);
    expect(r.lines).toEqual(["front q: ahead of a", "front r: ahead of a, b"]);
    expect(ahead(r.state).lines).toEqual([]);
  });
});

describe("lineup", () => {
  it("lists the waiting entries in the order stacks take them: those of the stack last pushed, then those asked to go first, then the rest, each in join order", () => {
    const s = state(
      [
        entry(1, "old", { outcome: { kind: "withdrawn", at: NOW, by: "request" } }),
        entry(2, "a"),
        entry(3, "q", { front: true }),
        entry(4, "b"),
        entry(5, "c"),
        entry(6, "d"),
        entry(7, "r", { front: true }),
      ],
      [
        // A red stack whose search pushed its first half: q goes ahead of c
        // and d, not of the half under test.
        { sha: "n+a+b+c+d", ids: [2, 4, 5, 6], tips: [], pushed: NOW - 2 * MINUTE },
        { sha: "n+a+b", ids: [2, 4], tips: [], pushed: NOW - MINUTE },
      ],
    );
    expect(lineup(s).map((e) => e.branch)).toEqual(["a", "b", "q", "r", "c", "d"]);
  });

  it("puts a parked entry of the last pushed stack with the rest: every stack skips it until next moves", () => {
    const s = state(
      [
        entry(1, "a", { parked: { sha: "n+a", at: NOW, files: ["x.test.ts"] } }),
        entry(2, "q", { front: true }),
      ],
      [{ sha: "n+a", ids: [1], tips: [], pushed: NOW }],
    );
    expect(lineup(s).map((e) => e.branch)).toEqual(["q", "a"]);
  });
});

describe("mayGoAhead", () => {
  it.each<[string, Action, boolean, boolean]>([
    ["go ahead at a push with no prefix red", { kind: "push", count: 2 }, false, true],
    ["go ahead at a dispatch with no prefix red", { kind: "dispatch", count: 1 }, false, true],
    ["wait at a push while a prefix is red", { kind: "push", count: 1 }, true, false],
    ["wait at a dispatch while a prefix is red", { kind: "dispatch", count: 1 }, true, false],
    [
      "go ahead at a stop with no prefix red",
      { kind: "stop", sha: "a", ids: [], why: "x" },
      false,
      true,
    ],
    [
      "go ahead at a stop while a prefix is red",
      { kind: "stop", sha: "a", ids: [], why: "x" },
      true,
      true,
    ],
    ["wait at a wait with no prefix red", { kind: "wait", sha: "a" }, false, false],
    ["wait at a wait while a prefix is red", { kind: "wait", sha: "a" }, true, false],
    ["wait at an ejection", { kind: "eject" }, true, false],
    ["wait at an advance", { kind: "advance", count: 1 }, false, false],
  ])("entries asked to go first %s", (_name, action, red, expected) => {
    expect(mayGoAhead(action, red)).toBe(expected);
  });
});

describe("broughtBy", () => {
  // y's landing is the log's oldest; z's came after it.
  const landings = [
    { branch: "y", tip: "y" },
    { branch: "z", tip: "z" },
  ];
  const holding = (tips: ReadonlyArray<string>) => (tip: string) => tips.includes(tip);

  it("is the branch whose landing first holds the commit, when an earlier landing is in the log", () => {
    expect(broughtBy(landings, holding(["z", "later"]))).toBe("z");
  });

  it("is none when the first landing that holds the commit is the log's oldest, which may not be the one that brought it", () => {
    expect(broughtBy(landings, holding(["y", "z"]))).toBeUndefined();
  });

  it("is none when no landing holds the commit", () => {
    expect(broughtBy(landings, holding(["by hand"]))).toBeUndefined();
  });
});

describe("headroom in a red run's record", () => {
  // A job's report as ci-gate.ts posts it, read back as land reads a red
  // run (`failuresOf`).  The headroom report is copied from a red queue run
  // the queue's state recorded on 2026-11-28, with nothing but it failing.
  const run = { html_url: "https://forgejo.example/run/1" } as Run;
  const record = (reports: ReadonlyArray<readonly [string, string]>) =>
    failuresOf(
      run,
      reports.map(([job, description]) => ({
        context: reportContext(job),
        status: "failure",
        target_url: run.html_url,
        description,
      })),
    );
  const slow =
    "12.8 s of 30 s: packages/blackbox/test/upgrade.test.ts > an answer brings what it ticks once, What's new tells it until dismissed, and diagnostics keeps the report's codes";
  const headroom = (...lines: ReadonlyArray<string>) => [HEADROOM_FAILED, ...lines].join("\n");
  const upgrade = "packages/blackbox/test/upgrade.test.ts";

  it.each<[string, ReadonlyArray<readonly [string, string]>, ReadonlyArray<string>]>([
    [
      "a test the gate's headroom report names, as a failing test",
      [["linux journeys", headroom(slow)]],
      [upgrade],
    ],
    [
      "each job's headroom tests, and a failing test beside them, once each",
      [
        ["linux journeys", headroom(slow)],
        ["windows", headroom(slow, "13.0 s of 30 s: scripts/land.test.ts > joins")],
        ["windows suite", "FAIL  |in process| scripts/x.test.ts > breaks\n  AssertionError: red"],
      ],
      [upgrade, "scripts/land.test.ts", "scripts/x.test.ts"],
    ],
    [
      "none for a report that names no test, as a log the gate couldn't read",
      [["linux journeys", headroom(UNREADABLE)]],
      [],
    ],
    [
      "the tests before the cut of a report cut short inside a line",
      [["linux journeys", `${headroom(slow, "13.0 s of 3")}\n…`]],
      [upgrade],
    ],
  ])("the failing files of a red run's record: %s", (_n, reports, files) => {
    expect(failingFiles(record(reports))).toEqual(files);
  });

  it("the failing tests of a red run's record include the test a headroom report names, with its groups", () => {
    expect(failingTests(record([["linux journeys", headroom(slow)]]))).toEqual([
      `${upgrade} > ${slow.split(" > ").slice(1).join(" > ")}`,
    ]);
  });

  const rowOf = (name: string) => `12.8 s of 30 s: ${upgrade} > ${name}`;
  const red = (...reports: ReadonlyArray<readonly [string, string]>) =>
    headroomRed(record(reports));

  it.each<
    [
      string,
      ReadonlyArray<readonly [string, string]>,
      (
        | {
            file: string;
            runner: "docker" | "windows" | "windows-suite";
            runtime: "node" | "electron";
          }
        | undefined
      ),
    ]
  >([
    [
      "one Linux job: its file, run on Linux",
      [["linux suite", headroom(slow)]],
      { file: upgrade, runner: "docker", runtime: "node" },
    ],
    [
      "a Windows job beside a Linux one: Windows, where it is slowest",
      [
        ["linux suite", headroom(rowOf("one"))],
        ["windows journeys", headroom(rowOf("two"))],
      ],
      { file: upgrade, runner: "windows", runtime: "electron" },
    ],
    [
      "the Windows suite beside its journeys: the suite's own runner",
      [
        ["windows journeys", headroom(rowOf("one"))],
        ["windows suite", headroom(rowOf("two"))],
      ],
      { file: upgrade, runner: "windows-suite", runtime: "electron" },
    ],
    [
      "the Linux journeys' Electron pass: Linux, the daemon on Electron as that pass ran it",
      [["linux journeys", headroom(rowOf("one").replace(" s: ", " s on Electron: "))]],
      { file: upgrade, runner: "docker", runtime: "electron" },
    ],
    [
      "the Linux journeys' Electron pass beside its Node pass: Electron, where a slow test was seen on it",
      [
        [
          "linux journeys",
          headroom(rowOf("one"), rowOf("two").replace(" s: ", " s on Electron: ")),
        ],
      ],
      { file: upgrade, runner: "docker", runtime: "electron" },
    ],
    [
      "slow tests in two files: none, one run alone can't ask about both",
      [["linux suite", headroom(slow, "13.0 s of 30 s: scripts/land.test.ts > joins")]],
      undefined,
    ],
    [
      "another job failed a test: none, headroom alone didn't fail the run",
      [
        ["linux suite", headroom(slow)],
        ["windows suite", "FAIL  |in process| scripts/x.test.ts > breaks\n  AssertionError: red"],
      ],
      undefined,
    ],
    [
      "a log the rule couldn't read: none, which a branch can cause",
      [["linux suite", headroom(UNREADABLE)]],
      undefined,
    ],
    [
      "a report cut inside a line: the file of the lines before the cut",
      [["linux suite", `${headroom(slow, "13.0 s of 3")}\n…`]],
      { file: upgrade, runner: "docker", runtime: "node" },
    ],
    [
      "lines that aren't slow tests: none",
      [["linux suite", headroom("something else went wrong")]],
      undefined,
    ],
    ["no job recorded anything: none", [], undefined],
  ])("the slow test file of a red run that only headroom failed: %s", (_n, reports, expected) => {
    const got = red(...reports);
    expect(
      got === undefined ? undefined : { file: got.file, runner: got.runner, runtime: got.runtime },
    ).toEqual(expected);
  });

  it("the slow test file's tests of a red run that only headroom failed are named in full, once each, across its jobs", () => {
    const got = red(
      ["linux suite", headroom(rowOf("one"), rowOf("two"))],
      ["windows journeys", headroom(rowOf("two"))],
    );
    expect(got?.tests).toEqual([`${upgrade} > one`, `${upgrade} > two`]);
  });
});

describe("confirmed", () => {
  const probe = { file: "x.test.ts", at: NOW - 10 * MINUTE, tips: ["a"], confirm: true as const };
  it.each<[string, Verdict | "none", number, string]>([
    ["failed alone: the test is slow", "failed", 10 * MINUTE, "slow"],
    ["passed alone: quiet", "passed", 10 * MINUTE, "quiet"],
    [
      "still running well past the 15 minutes of a search: going, a Windows run takes longer",
      "running",
      20 * MINUTE,
      "going",
    ],
    [
      "still running after manual.yml's limit and the wait for a runner: nothing measured",
      "running",
      50 * MINUTE,
      "unknown",
    ],
    ["no run yet within 3 minutes: going", "none", MINUTE, "going"],
    [
      "no run after 3 minutes, as when manual.yml refused the dispatch: nothing measured",
      "none",
      10 * MINUTE,
      "unknown",
    ],
    ["cancelled: nothing measured", "cancelled", 10 * MINUTE, "unknown"],
  ])("%s", (_n, state, age, expected) => {
    expect(confirmed({ ...probe, at: NOW - age }, () => state, NOW)).toBe(expected);
  });
});

describe("record: rerun", () => {
  it("dispatches the stack again once: the red run's record stays until the new run shows red on its own account, and the confirmation stays", () => {
    const base: State = {
      ...emptyState,
      entries: [entry(1, "a")],
      stacks: [
        {
          sha: "a",
          ids: [1],
          tips: ["a"],
          pushed: NOW - 30 * MINUTE,
          failed: { link: "run 7", failures: ["x"], run: 7 },
          probe: { file: "x.test.ts", at: NOW - 10 * MINUTE, tips: ["a"], confirm: true },
        },
      ],
    };
    const prefixes: ReadonlyArray<Prefix> = [{ sha: "a", ids: [1], tips: ["a"] }];
    const r = record(base, { kind: "rerun", count: 1, run: 7 }, prefixes, NOW, {});
    expect(r.state.stacks[0]).toEqual({
      sha: "a",
      ids: [1],
      tips: ["a"],
      pushed: NOW,
      failed: { link: "run 7", failures: ["x"], run: 7 },
      probe: {
        file: "x.test.ts",
        at: NOW - 10 * MINUTE,
        tips: ["a"],
        confirm: true,
        rerun: { at: NOW, run: 7 },
      },
    });
    expect(r.lines.join("\n")).toMatch(/^run check\.yml on queue again for a/);
    // The new run's red is noted over it, once; the same run again is not.
    const second = noteRed(r.state, prefixes[0]!, { link: "run 8", failures: ["y"], run: 8 }, []);
    expect(second.state.stacks[0]?.failed).toEqual({ link: "run 8", failures: ["y"], run: 8 });
    expect(
      noteRed(second.state, prefixes[0]!, { link: "run 8", failures: ["y"], run: 8 }, []).lines,
    ).toEqual([]);
    // A red an older land noted has no run: with a rerun recorded, the new run's red replaces it too.
    const { run: _run, ...older } = r.state.stacks[0]?.failed ?? { link: "", failures: [] };
    const old = { ...r.state, stacks: [{ ...r.state.stacks[0]!, failed: older }] };
    expect(
      noteRed(old, prefixes[0]!, { link: "run 8", failures: ["y"], run: 8 }, []).state.stacks[0]
        ?.failed?.run,
    ).toBe(8);
    // Once: a second one changes nothing.
    expect(
      record(r.state, { kind: "rerun", count: 1, run: 8 }, prefixes, NOW + MINUTE, {}).lines,
    ).toEqual([]);
  });
});

describe("record: a stack that passed alone on every tip and then passed its second run", () => {
  const failed = {
    link: "run 7",
    failures: [
      "docker failed:",
      "  FAIL  |in process| scripts/zz-fail.test.ts > probe > adds",
      "  FAIL  |in process| scripts/zz-fail.test.ts > probe > subtracts",
      "windows suite failed:",
      "  FAIL   in process  scripts/zz-fail.test.ts > probe > adds",
      "lint failed:",
      "  src/a.ts: unused",
    ],
    run: 7,
  };
  const base = (probe: NonNullable<Stack["probe"]>): State => ({
    ...emptyState,
    entries: [entry(1, "a"), entry(2, "b")],
    stacks: [
      {
        sha: "n+a+b",
        ids: [1, 2],
        tips: ["n+a", "n+a+b"],
        pushed: NOW - 30 * MINUTE,
        failed,
        probe,
      },
    ],
  });
  const prefixes: ReadonlyArray<Prefix> = [
    { sha: "n+a", ids: [1], tips: ["n+a"] },
    { sha: "n+a+b", ids: [1, 2], tips: ["n+a", "n+a+b"] },
  ];
  const search = { file: "scripts/zz-fail.test.ts", at: NOW - 10 * MINUTE, tips: ["n+a", "n+a+b"] };

  it("says the run again with its reason, once", () => {
    const r = record(
      base(search),
      { kind: "rerun", count: 2, run: 7, alone: true },
      prefixes,
      NOW,
      {},
    );
    expect(r.lines.join("\n")).toMatch(
      /^run check\.yml on queue again for n\+a\+b \(a, b\): scripts\/zz-fail\.test\.ts passed alone on its stack's own tip, so no entry breaks it and its red run may have been a flake$/,
    );
    expect(r.state.stacks[0]?.probe?.rerun).toEqual({ at: NOW, run: 7 });
  });

  it("files each failing test as a flake in a log line naming the jobs that failed it, the red run and the green one", () => {
    const rerun = { at: NOW - MINUTE, run: 7 };
    const r = record(base({ ...search, rerun }), { kind: "advance", count: 2 }, prefixes, NOW, {
      link: "run 9",
    });
    expect(r.lines).toEqual([
      "advance next to n+a+b (a, b): run 9",
      "flake in docker, windows suite: scripts/zz-fail.test.ts > probe > adds: red run 7; green run 9",
      "flake in docker: scripts/zz-fail.test.ts > probe > subtracts: red run 7; green run 9",
    ]);
  });

  it.each<[string, NonNullable<Stack["probe"]>]>([
    ["a red stack advanced with no second run recorded", search],
    [
      "a headroom-only red that ran quiet alone and passed its second run",
      { ...search, confirm: true, rerun: { at: NOW, run: 7 } },
    ],
  ])("files nothing for %s", (_n, probe) => {
    const r = record(base(probe), { kind: "advance", count: 2 }, prefixes, NOW, { link: "run 9" });
    expect(r.lines).toEqual(["advance next to n+a+b (a, b): run 9"]);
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

describe("searchStart", () => {
  const failing = (...files: ReadonlyArray<string>) => [
    "docker failed:",
    ...files.map((f) => `  FAIL  |in process| ${f} > breaks`),
  ];
  const spent: Stack = {
    sha: "n+a+b+c",
    ids: [],
    tips: [],
    probe: {
      file: "x.test.ts",
      at: NOW - 10 * MINUTE,
      tips: ["n+a+b", "n+a+b+c"],
      rerun: { at: NOW - 5 * MINUTE, run: 7 },
    },
  };

  it.each<[string, ReadonlyArray<string>, ReadonlyArray<Stack>, unknown]>([
    [
      "the one failing file, run alone on the runner kind of the job that failed it",
      failing("x.test.ts"),
      [],
      { kind: "start", file: "x.test.ts", runner: "docker" },
    ],
    ["no file to run", ["docker failed:", "  something crashed"], [], undefined],
    [
      "several files, one run of all of them alone, whose file filters are one a line",
      failing("x.test.ts", "y.test.ts"),
      [],
      { kind: "start", file: "x.test.ts\ny.test.ts", runner: "docker" },
    ],
    [
      "several files of which one is a packaged journey, which can't run alone",
      failing("x.test.ts", "y.package.test.ts"),
      [],
      undefined,
    ],
    [
      "several files that failed on different runner kinds, which one run can't be on",
      [
        "docker failed:",
        "  FAIL  |in process| x.test.ts > breaks",
        "windows suite failed:",
        "  FAIL  |in process| y.test.ts > breaks",
      ],
      [],
      undefined,
    ],
    ["a half of a stack that was run again for the file", failing("x.test.ts"), [spent], undefined],
    ["a packaged journey, which can't run alone", failing("y.package.test.ts"), [], undefined],
    [
      "a half of a stack that was run again for another file",
      failing("y.test.ts"),
      [spent],
      { kind: "start", file: "y.test.ts", runner: "docker" },
    ],
  ])("starts %s", (_n, failures, stacks, expected) => {
    expect(searchStart(failures, stacks, "n+a+b")).toEqual(expected);
  });
});

describe("failureHeadlines", () => {
  // Hand-written, modeled on the record `failuresOf` builds from queue run 5608's
  // windows-suite status (2026-11-30): each job's line, then its report indented
  // by two, so the failing tests are at two spaces and their errors at four.
  it("names each failing test with its job and the first line of its error", () => {
    expect(
      failureHeadlines([
        "docker failed:",
        "  FAIL  |in process| scripts/zz.test.ts > adds",
        "    AssertionError: expected 2 to be 3 // Object.is equality",
        "    at scripts/zz.test.ts:9:3",
        "  FAIL  |in process| scripts/zz.test.ts > subtracts",
        "windows suite failed:",
        "  FAIL   screens  packages/renderer/test/screens/profiles.test.ts > Profiles shows on a core that sends no profiles, listing none and saying so",
        "    Error: expect(locator).toBeVisible() failed",
        "    at packages/renderer/test/screens/profiles.test.ts:68:49",
      ]),
    ).toEqual([
      "docker: scripts/zz.test.ts > adds: AssertionError: expected 2 to be 3 // Object.is equality",
      "docker: scripts/zz.test.ts > subtracts",
      "windows suite: packages/renderer/test/screens/profiles.test.ts > Profiles shows on a core that sends no profiles, listing none and saying so: Error: expect(locator).toBeVisible() failed",
    ]);
  });

  it("names a file that failed to load as the file, with its error", () => {
    expect(
      failureHeadlines([
        "docker failed:",
        "  FAIL  |in process| b.test.ts [ b.test.ts ]",
        "    Error: Cannot find module './gone.ts'",
        "  FAIL  |in process| c.test.ts > works",
      ]),
    ).toEqual([
      "docker: b.test.ts: Error: Cannot find module './gone.ts'",
      "docker: c.test.ts > works",
    ]);
  });

  it("names a test once, with the error of the block that has one, when tests sharing an error are printed one after the other", () => {
    expect(
      failureHeadlines([
        "docker failed:",
        "  FAIL  |in process| a.test.ts > one",
        "  FAIL  |in process| a.test.ts > two",
        "    AssertionError: shared",
        "  FAIL  |in process| a.test.ts > two",
        "    AssertionError: shared",
      ]),
    ).toEqual(["docker: a.test.ts > one", "docker: a.test.ts > two: AssertionError: shared"]);
  });

  it("gives the times of a test past 40% of its limit, in a job that reported only the headroom rule", () => {
    expect(
      failureHeadlines([
        "windows suite failed:",
        `  ${HEADROOM_FAILED}`,
        "  15.3 s of 30 s: scripts/land-queue.test.ts > the queue > is slow",
        "  4.1 s of 5 s on Electron: packages/shell/test/x.test.ts > starts",
      ]),
    ).toEqual([
      "windows suite: scripts/land-queue.test.ts > the queue > is slow: 15.3 s of 30 s, past 40% of its limit",
      "windows suite: packages/shell/test/x.test.ts > starts: 4.1 s of 5 s on Electron, past 40% of its limit",
    ]);
  });

  it("names nothing for a record with no test in it", () => {
    expect(failureHeadlines(["lint failed:", "  src/a.ts: unused"])).toEqual([]);
    expect(failureHeadlines([])).toEqual([]);
  });
});

describe("flakes", () => {
  // The record's lines as ci-gate.ts's failureSummary writes them, on the
  // model of the captured fixtures/vitest-failures.log; the last two copied,
  // test names shortened, from ejections the queue's state recorded on
  // 2026-11-18 (core-window-browsers, feat/flatpak), where Vitest printed
  // each project as a coloured badge, whose colour the record drops.
  const failures = [
    "docker failed:",
    "  FAIL  |in process| scripts/zz-fail.test.ts > probe > adds",
    "    AssertionError: expected 2 to be 3 // Object.is equality",
    "windows failed:",
    "  FAIL  packages/core/test/queue.test.ts > keeps order",
    "windows suite failed:",
    "  FAIL   screens  packages/renderer/test/screens/chooser.test.ts > Only the first 120 you don't have lists as far as it needs",
    "    Error: expect(received).toEqual(expected) // deep equality",
    "  FAIL   in process  scripts/release-build.test.ts > the release build > puts each linux package",
  ];

  it("reads the failing tests' files from what the jobs recorded", () => {
    expect(failingFiles(failures)).toEqual([
      "scripts/zz-fail.test.ts",
      "packages/core/test/queue.test.ts",
      "packages/renderer/test/screens/chooser.test.ts",
      "scripts/release-build.test.ts",
    ]);
  });

  it("reads each failing test as its file and name, from every form the record takes, once each", () => {
    expect(
      failingTests([...failures, "  FAIL  |in process| scripts/zz-fail.test.ts > probe > adds"]),
    ).toEqual([
      "scripts/zz-fail.test.ts > probe > adds",
      "packages/core/test/queue.test.ts > keeps order",
      "packages/renderer/test/screens/chooser.test.ts > Only the first 120 you don't have lists as far as it needs",
      "scripts/release-build.test.ts > the release build > puts each linux package",
    ]);
  });

  it.each<[string, ReadonlyArray<string>, ReadonlyArray<string>, boolean]>([
    [
      "a branch that changes none of the failing tests' files may have met a flake",
      failures,
      ["src/a.ts"],
      true,
    ],
    [
      "a branch that changes one of them did not",
      failures,
      ["src/a.ts", "scripts/zz-fail.test.ts"],
      false,
    ],
    [
      "a test that scans the renderer's source is no flake for a branch that changed that source",
      [
        "docker failed:",
        "  FAIL  |in process| packages/renderer/test/controls.test.ts > no screen draws a raw button",
      ],
      ["packages/renderer/src/screens/signins/SignInsScreen.tsx"],
      false,
    ],
    [
      "but one that changed none of it may have met one",
      [
        "docker failed:",
        "  FAIL  |in process| packages/renderer/test/controls.test.ts > no screen draws a raw button",
      ],
      ["packages/core/src/sites.ts"],
      true,
    ],
    [
      "a failure no test names, such as typecheck, is no flake",
      ["docker failed:", "  a.ts(3,1): error TS2304"],
      ["src/a.ts"],
      false,
    ],
  ])("%s", (_n, f, changed, flake) => {
    expect(mayBeFlake(f, changed)).toBe(flake);
  });

  // Hand-written, on the model of queue runs 4227 and 4229 (2026-11-26): a
  // stack of three branches and then the first of them alone, both red on
  // the one screens test, which none of the branches had edited.
  const deleted = [
    "linux suite failed:",
    "  FAIL   screens  packages/renderer/test/screens/profiles.test.ts > a deleted profile stays in the list marked Deleted",
    "    TimeoutError: locator.click: Timeout 10000ms exceeded.",
  ];
  const tooltip = [
    "linux suite failed:",
    "  FAIL   screens  packages/renderer/test/screens/profiles.test.ts > a profile card's tooltip lists what picking it sets",
  ];
  const alone = (id: number): Red => ({ sha: "alone", ids: [id], failures: deleted });
  const three: Red = { sha: "three", ids: [930, 931, 932], failures: deleted };

  it.each<[string, Red, ReadonlyArray<Red>, boolean]>([
    [
      "one entry alone that failed the test a larger red stack holding it failed too is the entry's, not a flake's",
      alone(930),
      [three],
      true,
    ],
    [
      "one entry alone that fails a test no other red stack failed may still be a flake: nothing repeated",
      alone(930),
      [],
      false,
    ],
    [
      "another test of the same file, failed by the larger stack, repeats nothing",
      alone(930),
      [{ ...three, failures: tooltip }],
      false,
    ],
    [
      "a red stack that doesn't hold the entry is no repeat of it",
      alone(930),
      [{ ...three, ids: [931, 932] }],
      false,
    ],
    [
      "a stack of two entries is not one entry alone, so its red is no verdict on either",
      { sha: "two", ids: [930, 931], failures: deleted },
      [{ ...three, sha: "other" }],
      false,
    ],
    [
      "the run itself, which the reds on a next may hold, is no repeat of it",
      alone(930),
      [alone(930), { ...three, ids: [931, 932] }],
      false,
    ],
  ])("%s", (_n, red, others, repeated) => {
    expect(failedAlone(red, others)).toBe(repeated);
  });
});
