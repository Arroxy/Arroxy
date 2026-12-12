// The landing queue's rules, as pure functions of what a caller observed:
// which entries have left the queue and how (`settle`), which stack the
// waiting ones make (`stackOf`), the one thing to do next (`decide`), and
// how that decision is written down before it is carried out (`record`,
// `join`, `ahead`); who a red run's failing tests point at (`blame`), and
// which landing brought a test's last change (`broughtBy`).
// land.ts observes git, Forgejo and the process table, calls these,
// writes their result with compare-and-swap (store.ts) and then carries out
// the effect `decide` named; every effect is safe to repeat, so a caller that
// dies between the write and the effect leaves nothing another can't finish.
//
// The search is not stored: a stack's commits are deterministic (replay.ts),
// so each prefix of the queue keeps its sha while its entries and `next`
// stay, and its verdict is read again from Forgejo by that sha.

import { DEADLINE_MS, NO_RUN_MS, NO_RUNNER_MS, type Verdict } from "../ci-wait.ts";
import { HEADROOM_FAILED, readFlagged, UNREADABLE } from "../headroom.ts";
import { scansChange } from "./imports.ts";
import type { Replayed } from "./replay.ts";
import type { Caller, Entry, Outcome, Runner, Stack, Starting, State } from "./store.ts";

/** How many waiting entries one stack takes. */
export const STACK_SIZE = 4;

/** How long a parked entry waits for `next` to move before the queue stops and says what a person does. */
export const PARK_MS = 30 * 60_000;

/**
 * A stack's verdict from its `queue` runs (forgejo.ts, `stackVerdict`): no
 * run, one going, passed, red, or ended with no failure and nothing tested
 * (cancelled or skipped as a whole: no verdict).
 */
export type StackVerdict = "none" | "going" | "passed" | "red" | "cancelled";

/** One prefix of the queue: the first `ids.length` stackable entries replayed onto `next`. */
export interface Prefix {
  /** Its tip. */
  readonly sha: string;
  readonly ids: ReadonlyArray<number>;
  /** Each entry's own last commit in it. */
  readonly tips: ReadonlyArray<string>;
}

/** What the next move is.  `count` names prefix t`count` (1-based). */
export type Action =
  /** No entry waits. */
  | { readonly kind: "idle" }
  /** Fast-forward `next` to the largest prefix whose `queue` run passed. */
  | { readonly kind: "advance"; readonly count: number }
  /**
   * The first entry alone on `next` is red: eject it.  Or, on blame, a red
   * prefix `count` larger than one whose failing test files exactly one of its
   * entries changed (`soleSuspect`): eject entry `id`, whose changes touch
   * `blame`'s files, with no search; the others stay.
   */
  | {
      readonly kind: "eject";
      readonly count?: number;
      readonly id?: number;
      readonly blame?: ReadonlyArray<string>;
      /** `blame`'s files reach the entry's changes through imports (`Blame`'s `through`). */
      readonly through?: true;
      /** The entry was found by running `blame`'s file alone on each tip (`probed`). */
      readonly alone?: true;
    }
  /**
   * The first entry alone on `next` is red only by the verdict of a larger stack it
   * was the last of, in tests no branch of that stack changed: park it
   * (`Entry.parked`) rather than eject it.
   */
  | { readonly kind: "park" }
  /** Entries wait, all parked, for `next` to move: nothing to do. */
  | { readonly kind: "parked" }
  /**
   * A run on `queue` is going, or the one just pushed or dispatched hasn't
   * shown yet.  `run` is the going run's id, which `record` notes with when
   * it was first seen, and `running` says a job of it runs now, which
   * `record` notes with when that last changed.
   */
  | {
      readonly kind: "wait";
      readonly sha: string;
      readonly run?: number;
      readonly running?: boolean;
      /** What waits is the failing test run alone on the stack's tips (`Stack.probe`), not a `queue` run. */
      readonly probing?: true;
    }
  /**
   * Red prefix `count`, whose failing test `file` no single entry's changes
   * explain: start `file` alone on the tip of each of its prefixes
   * (`Stack.probe`), on `runner`'s kind (the failed job's, `probeRunner`; Linux's
   * when absent), before another stack takes the time of a full run.
   */
  | {
      readonly kind: "probe";
      readonly count: number;
      /** One file, or several, one a line. */
      readonly file: string;
      readonly runner?: Runner;
      /** Also run `file` alone on `next`'s tip, this one (`Stack.probe.base`). */
      readonly base?: string;
      /** Run it on `base` alone, not on the stack's tips: the stack is one entry, whose tip is the stack's own. */
      readonly controlOnly?: true;
      /** Run `file` alone on prefix `count`'s tip only, on `runner`, and ask whether it is still past 40% (`Stack.probe.confirm`). */
      readonly confirm?: {
        readonly runner: Runner;
        readonly runtime: Runtime;
        /** The slow tests, by full name, that the run alone judges. */
        readonly tests: ReadonlyArray<string>;
      };
    }
  /** Push prefix `count` to `queue` for its run. */
  | { readonly kind: "push"; readonly count: number }
  /** `queue` holds prefix `count` but it has no run: dispatch `check.yml` on `queue`, once. */
  | { readonly kind: "dispatch"; readonly count: number }
  /**
   * Prefix `count`'s red run was a loaded one (`Confirm`'s `cleared`), or, with
   * `alone`, its failing test passed alone on the stack's own tip
   * (`Probe`'s `green`): dispatch `check.yml` on `queue` for it again, once,
   * `run` being the red run's id, which stays the newest until the new one shows.
   */
  | {
      readonly kind: "rerun";
      readonly count: number;
      readonly run?: number;
      readonly alone?: true;
    }
  /**
   * The queue can't move on its own; `why` says what a person must look at
   * and do.  `ids` are the entries of the stack `sha`, whose callers it
   * concerns (`concerns`); empty when no stack is recorded for it.
   */
  | {
      readonly kind: "stop";
      readonly sha: string;
      readonly ids: ReadonlyArray<number>;
      readonly why: string;
    };

/** What `decide` reads. */
export interface View {
  /** t1…tk, k ≤ STACK_SIZE, each on the one before, t1 on `next`. */
  readonly prefixes: ReadonlyArray<string>;
  /** Each prefix's verdict, and `queueTip`'s. */
  readonly verdictOf: (sha: string) => StackVerdict;
  /** The id of the `queue` run `verdictOf` reads for `sha`, if any. */
  readonly runOf: (sha: string) => number | undefined;
  /** Whether a job of the run `runOf` names runs now (`isRunning`). */
  readonly runningOf: (sha: string) => boolean;
  /** What `queue` holds on `forgejo`; undefined when it doesn't exist. */
  readonly queueTip: string | undefined;
  /** The recorded stack whose tip is `sha`, for when it was pushed and dispatched and its run first seen going. */
  readonly stackAt: (sha: string) => Stack | undefined;
  /**
   * For a red prefix: its failing tests that fail on `next` itself, or
   * flake that often (`blame`'s `on-next`), each with who last changed it;
   * undefined when there are none.
   */
  readonly brokenOnNext: (sha: string) => string | undefined;
  /**
   * Whether the first entry, red alone on `next`, is to be parked rather than
   * ejected: nothing points at it, and it was not parked before.
   */
  readonly parkable: (sha: string) => boolean;
  /**
   * For a red prefix of two entries or more: the one entry whose changes
   * touch every failing test file, and those files, when exactly one entry
   * does (`soleSuspect`); undefined otherwise.  `aloneFirst` when those
   * files run alone on each tip before it is ejected (`aloneFirst`).
   */
  readonly culprit: (sha: string) =>
    | {
        readonly id: number;
        readonly files: ReadonlyArray<string>;
        readonly through?: true;
        readonly aloneFirst?: true;
      }
    | undefined;
  /**
   * For a red prefix that no entry's files explain, of two entries or more,
   * or of one entry in tests none changed: its failing test files to run alone
   * on each tip and on next's, once (`start`); the runs going; the entry
   * whose tip is the first to fail them alone (`found`); or that they fail
   * alone on next's tip too (`next`).  Undefined when there are no files to
   * run or the runs name no entry: the search then halves, and the one
   * entry is judged as before.
   */
  readonly probe: (sha: string) => Probe | undefined;
  /**
   * For a red prefix that failed only on the gate's headroom rule, in one test
   * file (`headroomRed`): whether its slow test was run alone on a quiet
   * runner yet, and what that said.  Undefined for any other red, and for one
   * in a file that can't run alone (`runsAlone`).
   */
  readonly confirm: (sha: string) => Confirm | undefined;
  /** The waiting entries `stackOf` skipped as parked, with what `stop` says of them. */
  readonly parkedEntries: ReadonlyArray<{
    readonly id: number;
    readonly sha: string;
    readonly at: number;
    readonly why: string;
  }>;
  readonly now: number;
}

/** What a run alone's daemon runs on (manual.yml's `runtime`): plain Node, or Electron's executable in Node mode, as the app runs it. */
export type Runtime = "node" | "electron";

/** What running a headroom-only red's slow test alone says of it (`View.confirm`). */
export type Confirm =
  | {
      readonly kind: "start";
      readonly file: string;
      readonly tests: ReadonlyArray<string>;
      readonly runner: Runner;
      readonly runtime: Runtime;
    }
  | { readonly kind: "going" }
  | { readonly kind: "confirmed" }
  | { readonly kind: "cleared" };

/** What the failing test run alone says of a red prefix (`View.probe`). */
export type Probe =
  | {
      readonly kind: "start";
      readonly file: string;
      readonly runner: Runner;
      readonly base?: string;
      readonly controlOnly?: true;
    }
  | { readonly kind: "going" }
  /**
   * The file fails alone on `next`'s own tip: no entry's changes break it, so
   * the queue stops rather than eject one.  `who` says who last changed it
   * and what landed last on `next`.
   */
  | { readonly kind: "next"; readonly file: string; readonly who: string }
  /** The failing test passed alone on the whole stack's tip: no entry breaks it, so a flake or the full run's own. */
  | { readonly kind: "green" }
  | { readonly kind: "found"; readonly id: number; readonly file: string };

/** How long the runs of a stack's failing test alone are waited for. */
export const PROBE_MS = 15 * 60_000;

/**
 * What each tip beyond the first adds to that wait on a Windows runner kind,
 * whose one runner takes them one after the other: a run of one file took
 * about two minutes on the Windows suite's runner (measured), more on a cold
 * cache, and the journeys' kind shares its runner with the hunts.
 */
const PROBE_WINDOWS_MS = 4 * 60_000;

/** How long the runs of `probe` alone are waited for, from the time they started. */
export const probeWaitMs = (runner: Runner | undefined, tips: number): number =>
  runner === undefined || runner === "docker"
    ? PROBE_MS
    : PROBE_MS + Math.max(0, tips - 1) * PROBE_WINDOWS_MS;

/**
 * What the runs of `probe`'s file on its tips say, given each tip's run
 * (`none` when no run showed): the runs going, while they may still show or
 * end; the first prefix to fail alone, which names its last entry, when the
 * whole stack failed alone too and every tip before it passed; `green` when
 * the whole stack's tip passed alone, whatever the other tips are still
 * running (the failure came of the full run, or a flake); else nothing.
 * With a control (`Stack.probe.base`), `next`: when the file failed alone
 * there, whatever the tips say, since an entry's tip failing it proves
 * nothing against it (queue runs 6066 and 6074 ejected the first entry of a
 * stack for a file that failed alone on every tip, next's too); and no tip is
 * the first to fail unless the control passed, so a control that ended with
 * no verdict or never showed leaves the failure unnamed.
 */
export const probed = (
  probe: NonNullable<Stack["probe"]>,
  runs: (tip: string) => Verdict | "none",
  now: number,
):
  | { readonly kind: "going" }
  | { readonly kind: "green" }
  | { readonly kind: "next" }
  | { readonly kind: "found"; readonly count: number }
  | undefined => {
  const control = probe.base === undefined ? undefined : runs(probe.base);
  if (control === "failed") return { kind: "next" };
  const states = probe.tips.map(runs);
  // The whole stack's tip decides, whatever the other tips are still saying:
  // passed alone, no tip is the first to fail, and a Windows runner takes the
  // runs one after the other, the whole stack's first, so the others may be
  // still going.  Without its failure no tip is the first to fail either.
  const whole = states.at(-1);
  if (whole === "passed") return { kind: "green" };
  // The control is one more run for the runner to take.
  const slots = probe.tips.length + (control === undefined ? 0 : 1);
  if (control !== undefined) {
    if (control !== "passed") {
      const wait = control === "running" || (control === "none" && now - probe.at < NO_RUN_MS);
      return wait && now - probe.at < probeWaitMs(probe.runner, slots)
        ? { kind: "going" }
        : undefined;
    }
    // A lone entry's probe has no tip: next passing alone says nothing against the entry.
    if (probe.tips.length === 0) return undefined;
  }
  const going =
    states.includes("running") || (states.includes("none") && now - probe.at < NO_RUN_MS);
  if (whole !== undefined && whole !== "failed" && whole !== "running" && whole !== "none")
    return undefined;
  if (going && now - probe.at < probeWaitMs(probe.runner, slots)) return { kind: "going" };
  if (states.at(-1) !== "failed") return undefined;
  const first = states.indexOf("failed");
  return states.slice(0, first).every((s) => s === "passed")
    ? { kind: "found", count: first + 1 }
    : undefined;
};

/** How long a slow test's run alone is waited for: manual.yml's job limit, 40 minutes, and a wait for its runner. */
export const CONFIRM_MS = 45 * 60_000;

/**
 * What the run alone of a headroom-only red's slow test says, given the run on
 * the red tip (`none` when no run showed): `going`, while it may still show or
 * end; `slow` when it failed, which is the test past 40% alone; `quiet` when
 * it passed; `unknown` when it never showed, was cancelled or hung, so
 * nothing was measured and the red is blamed as without the run alone.
 */
export const confirmed = (
  probe: NonNullable<Stack["probe"]>,
  runs: (tip: string) => Verdict | "none",
  now: number,
): "going" | "slow" | "quiet" | "unknown" => {
  const state = runs(probe.tips[0] ?? "");
  if (state === "failed") return "slow";
  if (state === "passed") return "quiet";
  const going = state === "running" || (state === "none" && now - probe.at < NO_RUN_MS);
  return going && now - probe.at < CONFIRM_MS ? "going" : "unknown";
};

const since = (st: Stack | undefined): number | undefined => st?.dispatched ?? st?.pushed;

/**
 * The one move the queue makes next.  A prefix whose `queue` run passed
 * lands, the largest first; a red first entry is ejected, and so is the
 * only entry of a larger red prefix that changed its failing tests' files,
 * without a search (`soleSuspect`), unless they run alone on each tip and
 * on next's first (`aloneFirst`); while `queue` has
 * a run going, or a push or dispatch of it whose run may still show (3
 * minutes), nothing is pushed: a push would cancel that run, and a stack
 * closes when its run starts.  Otherwise the prefix that halves the smallest
 * red one is pushed, or the whole stack when none is red.  A commit that has
 * had a `queue` run is never pushed again: a pushed one whose run never
 * shows, or ended with no verdict, gets one dispatch, then the queue stops,
 * as it does for a run still going an hour after a runner last took it up,
 * or one that waited for a runner `NO_RUNNER_MS` with no job running.
 * When the smallest red prefix failed in tests that fail on `next` itself,
 * the queue stops rather than search: every branch would be ejected in turn,
 * and a stop lets an entry asked to go first go ahead at once (`mayGoAhead`).
 */
export const decide = (v: View): Action => {
  const k = v.prefixes.length;
  const t = (j: number): string => v.prefixes[j - 1] ?? "";
  if (k === 0) {
    const oldest = v.parkedEntries.toSorted((a, b) => a.at - b.at)[0];
    if (oldest === undefined) return { kind: "idle" };
    if (v.now - oldest.at < PARK_MS) return { kind: "parked" };
    return {
      kind: "stop",
      sha: oldest.sha,
      ids: v.parkedEntries.map((x) => x.id),
      why: oldest.why,
    };
  }
  for (let j = k; j >= 1; j--)
    if (v.verdictOf(t(j)) === "passed") return { kind: "advance", count: j };
  let red: number | undefined;
  for (let j = 1; j <= k && red === undefined; j++) if (v.verdictOf(t(j)) === "red") red = j;
  const broken = red === undefined ? undefined : v.brokenOnNext(t(red));
  if (red !== undefined && broken !== undefined)
    return stop(
      v,
      t(red),
      `${short(t(red))} failed in tests that fail on next itself, or flake that often, so every branch in turn would be ejected for them: ${broken}: fix or quarantine them (CONTRIBUTING.md, Tests) on a branch and land it with pnpm land <branch> --front, which tests it ahead of the waiting branches; or, if a branch of the stack breaks them after all, its owner takes it out with pnpm land --withdraw <branch>`,
    );
  const confirm = red === undefined ? undefined : v.confirm(t(red));
  if (red !== undefined && confirm !== undefined) {
    if (confirm.kind === "start")
      return {
        kind: "probe",
        count: red,
        file: confirm.file,
        confirm: { runner: confirm.runner, runtime: confirm.runtime, tests: confirm.tests },
      };
    if (confirm.kind === "going") return { kind: "wait", sha: t(red), probing: true };
    if (confirm.kind === "cleared") {
      // Quiet, the test was not slow: the stack gets one more run of its own,
      // once (`Stack.probe.rerun`), and a second red is blamed as any red.
      const tip = t(red);
      const rerun = v.stackAt(tip)?.probe?.rerun;
      if (rerun === undefined) {
        if (v.queueTip === tip) {
          const run = v.runOf(tip);
          return { kind: "rerun", count: red, ...(run === undefined ? {} : { run }) };
        }
        return stop(
          v,
          tip,
          `the slow test of ${short(tip)} ran quiet alone, so its red run was a loaded one, but queue holds another stack, so this one can't be run again: ${BY_HAND}`,
        );
      }
      // The new run hasn't shown while the red one is still the newest.
      if (v.runOf(tip) === rerun.run) {
        if (v.now - rerun.at < NO_RUN_MS) return { kind: "wait", sha: tip };
        return stop(
          v,
          tip,
          `no new run of ${short(tip)} showed on queue after it was dispatched again (or the dispatch never reached Forgejo): ${BY_HAND}`,
        );
      }
    }
  }
  if (red === 1) {
    // One entry, red alone in tests no entry changed: next's tip says whether
    // it is next that fails them before the entry is ejected for it.
    const p = v.probe(t(1));
    if (p?.kind === "start") return probeAction(1, p);
    if (p?.kind === "going") return { kind: "wait", sha: t(1), probing: true };
    if (p?.kind === "next") return nextRed(v, t(1), p);
    return v.parkable(t(1)) ? { kind: "park" } : { kind: "eject" };
  }
  const c = red === undefined ? undefined : v.culprit(t(red));
  const onBlame = (count: number, who: NonNullable<ReturnType<View["culprit"]>>): Action => ({
    kind: "eject",
    count,
    id: who.id,
    blame: who.files,
    ...(who.through === true ? { through: true as const } : {}),
  });
  // A blame the runs alone are to check first stands only when they can't
  // start or name no tip.
  if (red !== undefined && c !== undefined && c.aloneFirst !== true) return onBlame(red, c);
  if (red !== undefined) {
    const p = v.probe(t(red));
    if (p === undefined && c !== undefined) return onBlame(red, c);
    if (p?.kind === "start") return probeAction(red, p);
    if (p?.kind === "going") return { kind: "wait", sha: t(red), probing: true };
    if (p?.kind === "next") return nextRed(v, t(red), p);
    if (p?.kind === "found")
      return { kind: "eject", count: red, id: p.id, blame: p.file.split("\n"), alone: true };
    if (p?.kind === "green") {
      // Passing alone on the whole stack's tip, the failure is no entry's to blame: the
      // stack gets one more run of its own, once (`Stack.probe.rerun`), and a
      // second red is searched as any red, by halving.
      const tip = t(red);
      const rerun = v.stackAt(tip)?.probe?.rerun;
      if (rerun === undefined) {
        if (v.queueTip === tip) {
          const run = v.runOf(tip);
          return { kind: "rerun", count: red, alone: true, ...(run === undefined ? {} : { run }) };
        }
        // Queue holds another stack, which a dispatch would run instead: this one halves.
      } else if (v.runOf(tip) === rerun.run) {
        // The new run hasn't shown while the red one is still the newest.
        if (v.now - rerun.at < NO_RUN_MS) return { kind: "wait", sha: tip };
        return stop(
          v,
          tip,
          `no new run of ${short(tip)} showed on queue after it was dispatched again (or the dispatch never reached Forgejo): ${BY_HAND}`,
        );
      }
    }
  }
  if (v.queueTip !== undefined) {
    const tip = v.queueTip;
    const st = v.stackAt(tip);
    const verdict = v.verdictOf(tip);
    if (verdict === "going") {
      // Timed from the run itself, not the push or dispatch: a person may
      // start one by hand long after, as a stop tells them to.  The hour
      // counts while a job runs, from when a runner last took the run up,
      // so a busy pool is waited for, before the first job and between
      // jobs alike; a run no runner takes up has its own, longer bound.
      const run = v.runOf(tip);
      const running = v.runningOf(tip);
      const g = run !== undefined && st?.going?.run === run ? st.going : undefined;
      if (running && g?.started !== undefined && v.now - g.started > DEADLINE_MS)
        return stop(
          v,
          tip,
          `the run of ${short(tip)} on queue is still going ${DEADLINE_MS / 60_000} minutes after a runner last took it up: cancel it in Forgejo, then run pnpm land`,
        );
      if (
        !running &&
        g !== undefined &&
        g.started === undefined &&
        v.now - (g.waiting ?? g.seen) > NO_RUNNER_MS
      )
        return stop(
          v,
          tip,
          `no runner picked up the run of ${short(tip)} on queue in ${NO_RUNNER_MS / 3_600_000} hours: look at the runners, cancel the run in Forgejo, then run pnpm land`,
        );
      return run === undefined
        ? { kind: "wait", sha: tip }
        : { kind: "wait", sha: tip, run, running };
    }
    const at = since(st);
    if (verdict === "none" && at !== undefined && v.now - at < NO_RUN_MS)
      return { kind: "wait", sha: tip };
  }
  const m = red === undefined ? k : Math.floor(red / 2);
  const sha = t(m);
  const verdict = v.verdictOf(sha);
  if (verdict === "going") return { kind: "wait", sha };
  if (v.queueTip === sha) {
    const st = v.stackAt(sha);
    const at = since(st);
    if (at !== undefined && v.now - at < NO_RUN_MS) return { kind: "wait", sha };
    if (st?.dispatched === undefined) return { kind: "dispatch", count: m };
    return stop(
      v,
      sha,
      verdict === "cancelled"
        ? `the run of ${short(sha)} on queue ended with no verdict again after a dispatch: ${BY_HAND}`
        : `no run of ${short(sha)} showed on queue after a push and a dispatch (or the dispatch never reached Forgejo): ${BY_HAND}`,
    );
  }
  if (verdict === "cancelled")
    return stop(
      v,
      sha,
      `the run of ${short(sha)} ended with no verdict, and queue has moved on from it: once no run on queue is going, push it there by hand (git push --force forgejo ${sha}:refs/heads/queue), then run pnpm land`,
    );
  return { kind: "push", count: m };
};

/** What a person does about a stack on `queue` with no verdict. */
const BY_HAND =
  "run check.yml on queue by hand (Forgejo's Actions > check.yml > Run workflow, on queue), then run pnpm land";

const stop = (v: View, sha: string, why: string): Action => ({
  kind: "stop",
  sha,
  ids: v.stackAt(sha)?.ids ?? [],
  why,
});

/** The probe that red prefix `count` starts: `p`'s file alone on the stack's tips and on next's, or on next's alone. */
const probeAction = (count: number, p: Extract<Probe, { kind: "start" }>): Action => ({
  kind: "probe",
  count,
  file: p.file,
  ...(p.runner === "docker" ? {} : { runner: p.runner }),
  ...(p.base === undefined ? {} : { base: p.base }),
  ...(p.controlOnly === true ? { controlOnly: true as const } : {}),
});

/** The files of a probe's `file`, one a line, as a list in words. */
export const fileList = (file: string): string => file.split("\n").join(", ");

/**
 * The stack's failing test failed alone on next's own tip: no entry broke it,
 * so none is ejected for it, and a person fixes or quarantines it on a branch
 * landed ahead of the waiting ones, as for a test that fails on next in the
 * queue's own runs (`brokenOnNext`).
 */
const nextRed = (v: View, sha: string, p: Extract<Probe, { kind: "next" }>): Action =>
  stop(
    v,
    sha,
    `${short(sha)} failed in ${fileList(p.file)}, which no entry of its stack changed and which fails alone on next's own tip too, so next itself is red and no branch is ejected for it: ${p.who}: fix or quarantine ${p.file.includes("\n") ? "them" : "it"} (CONTRIBUTING.md, Tests) on a branch and land it with pnpm land <branch> --front, which tests it ahead of the waiting branches; or, if a branch of the stack breaks it after all, its owner takes it out with pnpm land --withdraw <branch>`,
  );

/**
 * Whether a stop ends the wait of entry `id`'s caller: the stuck stack's
 * callers are told; the others wait on, as the queue moves again once a
 * person has seen to that stack.  A stop with no recorded stack concerns
 * every caller.
 */
export const concerns = (a: Action, id: number): boolean =>
  a.kind === "stop" && (a.ids.length === 0 || a.ids.includes(id));

/**
 * The prefixes the waiting entries make on `next`, skipping each that won't
 * replay on the ones before it.  A skipped entry waits for a later stack.
 */
export const stackOf = (
  next: string,
  waiting: ReadonlyArray<Entry>,
  replay: (onto: string, e: Entry) => Replayed,
  opts: {
    /** Receives each parked entry that would replay to the commit it was parked on, which is skipped. */
    readonly skipped?: Array<Entry>;
  } = {},
): ReadonlyArray<Prefix> => {
  const out: Array<Prefix> = [];
  let tip = next;
  const ids: Array<number> = [];
  const tips: Array<string> = [];
  for (const e of waiting) {
    if (out.length === STACK_SIZE) break;
    // A branch joined `--after` another that still waits goes into a stack
    // only behind it: it carries the parent's commits, which it must not land
    // by itself.
    if (e.after !== undefined) {
      const parent = waiting.find((w) => w.branch === e.after);
      if (parent !== undefined && !ids.includes(parent.id)) continue;
    }
    // One that conflicts with an entry ahead of it, or repeats its changes,
    // waits for that one to land.
    const r = replay(tip, e);
    if (r.kind !== "tip") continue;
    // Parked on this very commit: its red run is all anyone knows of it, and
    // running it again is a retry; it waits for a commit that differs.
    if (e.parked?.sha === r.sha) {
      opts.skipped?.push(e);
      continue;
    }
    tip = r.sha;
    ids.push(e.id);
    tips.push(r.sha);
    out.push({ sha: tip, ids: [...ids], tips: [...tips] });
  }
  return out;
};

/** What `settle` reads, besides the state. */
export interface Facts {
  readonly now: number;
  /** Whether the caller's process still runs (store.ts, `isAlive`). */
  readonly alive: (c: Caller) => boolean;
  /** Whether commit `sha` is on `next`. */
  readonly onNext: (sha: string) => boolean;
  /** The entry's range replayed onto `next` alone. */
  readonly alone: (e: Entry) => Replayed;
}

/** A state change: the new state and the lines of its commit message. */
export interface Changed {
  readonly state: State;
  readonly lines: ReadonlyArray<string>;
}

const short = (sha: string): string => sha.slice(0, 10);

/** Whether entry `id` is in a stack the queue recorded: such an entry lands or is ejected, whoever waits on it, unless it is withdrawn while the queue is stopped (`withdraw`). */
export const staked = (s: State, id: number): boolean => s.stacks.some((st) => st.ids.includes(id));

/**
 * Records how each waiting entry left the queue, as `next` and the process
 * table now show it.  In a stack that is on `next`: landed.  Conflicting with
 * `next` alone: ejected with 4.  Empty on `next`: its changes were there.
 * A gone driver is forgotten; an entry whose caller is gone stays, for
 * `pnpm land <branch>` or whoever moves the queue to land.
 */
export const settle = (s: State, f: Facts): Changed => {
  const lines: Array<string> = [];
  const entries = s.entries.map((e): Entry => {
    if (e.outcome !== undefined) return e;
    const outcome = ((): Outcome | undefined => {
      for (const st of s.stacks) {
        const i = st.ids.indexOf(e.id);
        if (i >= 0 && f.onNext(st.sha))
          return {
            kind: "landed",
            at: f.now,
            next: st.sha,
            tip: st.tips[i] ?? st.sha,
            link: st.link ?? "",
          };
      }
      // Behind a parent that left the queue unlanded: ejected with it.
      const parent =
        e.after === undefined ? undefined : s.entries.findLast((x) => x.branch === e.after);
      if (
        parent?.outcome !== undefined &&
        (parent.outcome.kind === "ejected" ||
          parent.outcome.kind === "conflict" ||
          parent.outcome.kind === "withdrawn")
      )
        return {
          kind: "ejected",
          at: f.now,
          sha: parent.outcome.kind === "ejected" ? parent.outcome.sha : "",
          link: parent.outcome.kind === "ejected" ? parent.outcome.link : "",
          failures: [],
          flake: false,
          parent: parent.branch,
        };
      const r = f.alone(e);
      if (r.kind === "conflict") return { kind: "conflict", at: f.now, files: r.files };
      if (r.kind === "empty") return { kind: "on-next", at: f.now };
      return undefined;
    })();
    if (outcome === undefined) return e;
    lines.push(outcomeLine(e, outcome));
    return { ...e, outcome };
  });
  const drivers = s.drivers.filter((c) => f.alive(c));
  if (drivers.length !== s.drivers.length) lines.push("forgot a gone driver");
  return { state: lines.length === 0 ? s : { ...s, entries, drivers }, lines };
};

/**
 * A `starting` record is one that an older `land` wrote while it waited
 * for its branch's own run; nothing writes one now, and a `land` of the
 * branch, at any commit, ends it.  `join` for a branch that may hold one: the
 * record goes as the entry joins, so a process still waiting on the old rule
 * finds the branch taken over, or its entry already joined, and doesn't hang.
 */
/**
 * Whether a branch joining `s` now goes into a stack alone at once: no
 * entry waits or is tested, and nothing stops the queue.  A red of such a
 * stack ejects only that branch.  Any stack the state still keeps, such as
 * the last one pushed, then holds only entries that left the queue, each
 * once its stack's run ended or before any run, so no stack's run holds the
 * branch back.
 */
export const idleQueue = (s: State): boolean =>
  s.entries.every((e) => e.outcome !== undefined) &&
  s.starting.length === 0 &&
  s.stopped === undefined;

export const joinTakingOver = (
  s: State,
  j: Parameters<typeof join>[1],
): ReturnType<typeof join> => {
  const x = startingOf(s, j.branch);
  const r = join(x === undefined ? s : { ...s, starting: s.starting.filter((y) => y !== x) }, j);
  return x === undefined
    ? r
    : { ...r, lines: [...r.lines, `${j.branch}'s wait for its own run ended: it joined at once`] };
};

/** `branch`'s record of a landing waiting for its own run, if any (legacy: see `joinTakingOver`). */
export const startingOf = (s: State, branch: string): Starting | undefined =>
  s.starting.find((x) => x.branch === branch);

/**
 * Waiting entry `id` withdrawn, with its cause, unless it is in a stack or
 * not waiting: the rule of a caller whose entry breaks every move, and of
 * `land --withdraw` while the queue isn't stopped (`withdraw`).  Nothing changes otherwise.
 */
export const withdrawUnstaked = (
  s: State,
  id: number,
  now: number,
  by: "request" | "broken",
): Changed => {
  const e = s.entries.find((y) => y.id === id && y.outcome === undefined);
  if (e === undefined || staked(s, id)) return { state: s, lines: [] };
  return withdrawn(s, e, now, by);
};

const withdrawn = (s: State, e: Entry, now: number, by: "request" | "broken"): Changed => {
  const outcome: Outcome = { kind: "withdrawn", at: now, by };
  return {
    state: { ...s, entries: s.entries.map((y) => (y === e ? { ...y, outcome } : y)) },
    lines: [outcomeLine(e, outcome)],
  };
};

/**
 * `land --withdraw <branch>`: the record of a landing waiting for its own
 * run (legacy) is removed, and the waiting entry too unless a stack holds it,
 * which lands or ejects it; while the queue is stopped, which lands no stack
 * until it moves again, it is withdrawn from its stack too, so a branch its
 * owner knows causes the stop leaves without a quarantine, and the stacks
 * the others make next are new.  `what` says what happened; `refused` when
 * nothing was withdrawn.
 */
export const withdraw = (
  s: State,
  branch: string,
  now: number,
): Changed & { readonly what: string; readonly refused: boolean } => {
  const x = startingOf(s, branch);
  const e = s.entries.find((y) => y.branch === branch && y.outcome === undefined);
  const stopped = s.stopped !== undefined;
  const inStack = e !== undefined && staked(s, e.id) && !stopped;
  const stackSays = `${branch}'s entry is in a stack under test: it lands or is ejected with it`;
  if (x === undefined && e === undefined)
    return { state: s, lines: [], what: `no landing of ${branch} waits`, refused: true };
  if (x === undefined && inStack) return { state: s, lines: [], what: stackSays, refused: true };
  const unrecorded = x === undefined ? s : { ...s, starting: s.starting.filter((y) => y !== x) };
  const w =
    e === undefined || inStack
      ? { state: unrecorded, lines: [] }
      : withdrawn(unrecorded, e, now, "request");
  const done = [
    ...(x === undefined ? [] : [`withdrew ${branch} before it joined`]),
    ...(e === undefined || inStack
      ? []
      : [
          stopped && staked(s, e.id)
            ? `withdrew ${branch}'s entry from the queue and from its stack, as the queue is stopped: the others are tested without it once the queue moves again`
            : `withdrew ${branch}'s entry from the queue`,
        ]),
  ];
  return {
    state: w.state,
    lines: [...(x === undefined ? [] : [`withdrew ${branch} before it joined`]), ...w.lines],
    what: [...done, ...(inStack ? [stackSays] : [])].join("; "),
    refused: false,
  };
};

/** How the state's log says an entry left the queue; `--status` lists these lines. */
export const outcomeLine = (e: Entry, o: Outcome): string => {
  switch (o.kind) {
    case "landed":
      return `landed ${e.branch} as ${short(o.tip)} on next ${short(o.next)}: ${o.link}${
        e.closes === undefined ? "" : `; closes ${e.closes.join(", ")}`
      }`;
    case "on-next":
      return `on next ${e.branch}: its changes were already on next`;
    case "conflict":
      return `conflict ${e.branch} with next (4): ${o.files.join(", ")}`;
    case "ejected":
      if (o.parent !== undefined)
        return `ejected ${e.branch} (8): its parent ${o.parent}, which it was joined after, left the queue without landing`;
      if (o.alone === true && o.blame !== undefined)
        return `ejected ${e.branch} (8): stack ${short(o.sha)} failed in ${o.blame.join(", ")}, which fails alone on ${e.branch}'s tip and passes alone on the tip before it, so ${e.branch} is ejected on blame without a search: ${o.link}`;
      return o.blame === undefined
        ? `ejected ${e.branch} (8): stack ${short(o.sha)} failed${o.flake ? ", maybe a flake" : ""}: ${o.link}`
        : `ejected ${e.branch} (8): stack ${short(o.sha)} failed in ${o.blame.join(", ")}, which ${o.through === true ? `only ${e.branch}'s changes reach, through what they import, of its entries` : `only ${e.branch} changed of its entries`}, so ${e.branch} is ejected on blame without a search: ${o.link}`;
    case "withdrawn":
      return o.by === "broken"
        ? `withdrawn ${e.branch}: its moves kept breaking`
        : `withdrawn ${e.branch} by land --withdraw`;
  }
};

/** Whether a line of the state's log says how an entry left the queue. */
export const isOutcomeLine = (line: string): boolean =>
  /^(landed|on next|conflict|ejected|withdrawn) /.test(line);

/**
 * A failed job's record line as vitest's own: a test the gate's headroom
 * rule names (ci-gate.ts, an indented line of the job's report) fails its
 * file as a failing test does, so it points at the branch that changed it.
 */
const asFailure = (l: string): string => {
  const f = /^\s/.test(l) ? readFlagged(l) : undefined;
  return f === undefined ? l : `FAIL  ${f.test}`;
};

/**
 * Test files a failed job's record names (`FAIL [project] <file> > <test>`,
 * as Vitest prints it: the project as `|name|`, or, in colour, as a badge
 * whose colour the record drops, which leaves the bare name, spaces and all).
 */
export const failingFiles = (failures: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    failures.map(asFailure).flatMap((l) => {
      const m = /^\s*FAIL\s.*?(\S+\.test\.[cm]?[jt]sx?)(?=\s|$)/.exec(l);
      return m?.[1] === undefined ? [] : [m[1]];
    }),
  ),
];

/**
 * What a failed job's record says of each failing test, for a person to read
 * before any log: `<job>: <file> > <test>: <first line of its error>`, or, for
 * a test past 40% of its limit, the times the headroom rule read.  The error
 * is the first indented line after the test's own that is not a stack frame
 * (`at …`, `❯ …`); a test the record gives no error for names the test alone.
 */
export const failureHeadlines = (failures: ReadonlyArray<string>): ReadonlyArray<string> => {
  const found = new Map<string, { head: string; error?: string }>();
  let job = "";
  let open: { head: string; error?: string } | undefined;
  for (const l of failures) {
    if (!/^\s/.test(l)) {
      open = undefined;
      job = l.replace(/ failed:?\s*$/, "").trim();
      continue;
    }
    const slow = readFlagged(l);
    if (slow !== undefined) {
      open = undefined;
      const head = `${job}: ${slow.test}: ${slow.ms / 1000} s of ${slow.limit / 1000} s${slow.electron ? " on Electron" : ""}, past 40% of its limit`;
      found.set(`${job}\0${slow.test}\0slow`, { head });
      continue;
    }
    if (/^\s*FAIL\s/.test(l)) {
      // A file that failed to load has no test: it is named as the file.
      const [named] = failingTests([l]);
      const [file] = failingFiles([l]);
      const name = named ?? file;
      if (name === undefined) {
        open = undefined;
        continue;
      }
      // Tests that share an error are printed one after the other: a test comes again as its own block.
      const key = `${job}\0${name}`;
      let entry = found.get(key);
      if (entry === undefined) {
        entry = { head: `${job}: ${name}` };
        found.set(key, entry);
      }
      open = entry;
    } else if (open !== undefined && open.error === undefined) {
      const t = l.trim();
      if (t !== "" && !/^(at |❯ )/.test(t)) open.error = t;
    }
  }
  return [...found.values()].map((e) => (e.error === undefined ? e.head : `${e.head}: ${e.error}`));
};

/**
 * Each failing test a failed job's record names, as `<file> > <test>` (a line
 * that names a file and no test gives the file alone), once each.
 */
export const failingTests = (failures: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    failures.map(asFailure).flatMap((l) => {
      const m = /^\s*FAIL\s.*?(\S+\.test\.[cm]?[jt]sx?)(\s+>\s+.*\S)?\s*$/.exec(l);
      return m?.[1] === undefined
        ? []
        : [`${m[1]}${m[2] === undefined ? "" : ` > ${m[2].replace(/^\s*>\s+/, "")}`}`];
    }),
  ),
];

/**
 * The kind of runner a slow test was slow on, from the gate jobs that reported
 * it: the Windows suite's own when it did, else the Windows journeys' kind
 * when a Windows job did, else Linux's.
 */
const runnerOf = (jobs: ReadonlyArray<string>): Runner =>
  jobs.includes("windows suite")
    ? "windows-suite"
    : jobs.some((j) => j.startsWith("windows"))
      ? "windows"
      : "docker";

/**
 * Whether `file` can be run by itself through `manual.yml` on `runner`'s kind,
 * which runs `vitest run <file>` on a prepared checkout and nothing else: a
 * packaged journey (`*.package.test.ts`) needs the built package the gate's
 * step makes, and a shell journey needs the virtual display that step runs
 * under on Linux, where Windows needs none.  Run alone anyway, such a
 * file fails on every tip, which no search can read as an entry's break.
 */
export const runsAlone = (file: string, runner: Runner): boolean =>
  !/\.package\.test\.[cm]?[jt]sx?$/.test(file) &&
  !(runner === "docker" && /^packages\/shell\/test\/.*\.journey\.test\.[cm]?[jt]sx?$/.test(file));

/** The gate jobs of `failures` (`probeRunner`'s record) whose failing tests include `file`. */
const jobsFailing = (failures: ReadonlyArray<string>, file: string): ReadonlyArray<string> => {
  const jobs: Array<{ name: string; lines: Array<string> }> = [];
  for (const l of failures) {
    if (!/^\s/.test(l)) jobs.push({ name: l.replace(/ failed:?\s*$/, "").trim(), lines: [] });
    else jobs.at(-1)?.lines.push(l);
  }
  // A job that failed only on the headroom rule found no test failing.
  return jobs
    .filter((j) => j.lines[0]?.trim() !== HEADROOM_FAILED && failingFiles(j.lines).includes(file))
    .map((j) => j.name);
};

/**
 * Whether a red blamed on one entry (`soleSuspect`) runs its failing test
 * files alone on each tip and on next's before that entry is ejected: each
 * reaches the entry's changes only through what it imports, and only Windows
 * jobs failed it.  Such a test never ran on the entry's tree on Windows
 * before (the related tests before a join run on Linux alone), and a race
 * elsewhere in a loaded run, or next itself, fails it as readily.
 * `failures` is the red run's record, as `probeRunner` reads it.
 */
export const aloneFirst = (
  blames: ReadonlyArray<Blame>,
  failures: ReadonlyArray<string>,
): boolean =>
  blames.length > 0 &&
  blames.every((b) => {
    if (b.kind !== "suspects" || b.through !== true) return false;
    const jobs = jobsFailing(failures, b.file);
    return jobs.length > 0 && jobs.every((j) => j.startsWith("windows"));
  });

/**
 * The runner kind that runs `file`, a red's failing test file, alone where it
 * failed: Linux's when a Linux job failed it too (it fails there, the nearer
 * place) and Linux can run it alone (`runsAlone`), else the Windows kind of the
 * jobs that failed it (`runnerOf`).
 * `failures` is the record of the failed jobs, a line naming each, `<job>
 * failed:`, then its failing tests indented; a job that failed something else
 * says nothing of where `file` fails.
 */
export const probeRunner = (failures: ReadonlyArray<string>, file: string): Runner => {
  const names = jobsFailing(failures, file);
  const windows = names.filter((n) => n.startsWith("windows"));
  // A file Linux can't run alone is run where it can, when a Windows job failed it too.
  return names.length > windows.length && (runsAlone(file, "docker") || windows.length === 0)
    ? "docker"
    : runnerOf(windows);
};

/**
 * The one test file a red run's record names when headroom alone failed it:
 * every job that reported a failure reported ci-gate.ts's `HEADROOM_FAILED`
 * and only tests past 40% of their limit (`readFlagged`), all in that file,
 * the last line perhaps cut short with the report; and the runner it ran on
 * (`runnerOf`) with the daemon on the runtime it was slow on: Electron on
 * Windows, and on Linux where a report says the black-box suite's Electron
 * pass was the slow one, one runtime for the whole file.  Undefined
 * when any job reported anything else (a failing test, a crash), when no job
 * reported, for a log the rule couldn't read, or for slow tests in more than
 * one file, which one run alone can't ask about.  Also the full names of
 * the slow tests, which the run alone judges.
 */
export const headroomRed = (
  failures: ReadonlyArray<string>,
):
  | {
      readonly file: string;
      readonly tests: ReadonlyArray<string>;
      readonly runner: Runner;
      readonly runtime: Runtime;
    }
  | undefined => {
  const jobs: Array<{ name: string; lines: Array<string> }> = [];
  for (const l of failures) {
    if (!/^\s/.test(l)) jobs.push({ name: l.replace(/ failed:?\s*$/, "").trim(), lines: [] });
    else jobs.at(-1)?.lines.push(l.trim());
  }
  if (jobs.length === 0) return undefined;
  const files = new Set<string>();
  const tests = new Set<string>();
  let electron = false;
  for (const { lines } of jobs) {
    const [first, ...rest] = lines;
    if (first !== HEADROOM_FAILED || rest.includes(UNREADABLE)) return undefined;
    const cut = rest.at(-1) === "…";
    const body = rest.filter((l) => l !== "" && l !== "…");
    // A cut may end the report inside a line: only that last one may be a piece.
    const whole = cut && readFlagged(body.at(-1) ?? "") === undefined ? body.slice(0, -1) : body;
    if (whole.length === 0) return undefined;
    for (const l of whole) {
      const f = readFlagged(l);
      if (f === undefined) return undefined;
      files.add(f.file);
      tests.add(f.test);
      electron ||= f.electron;
    }
  }
  const [file, other] = [...files];
  if (file === undefined || other !== undefined) return undefined;
  const runner = runnerOf(jobs.map((j) => j.name));
  return {
    file,
    tests: [...tests],
    runner,
    runtime: runner !== "docker" || electron ? "electron" : "node",
  };
};

/** Where a refused join's failing tests ran. */
export type RefusedWhere =
  | "in process"
  | "real tools on Linux"
  | "real tools on Windows"
  | "quarantine lift on Linux"
  | "quarantine lift on Windows";

const NO_TEST = "no failing test named";

/**
 * The lines the queue's log keeps of a join `pnpm land` refused because
 * `failures` (the failing tests' record) failed where it checked: one for
 * each failing test, which the flow collector counts, or one saying none was
 * named (a crash, a log cut short).
 */
export const refusedLines = (
  branch: string,
  sha: string,
  where: RefusedWhere,
  failures: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const tests = failingTests(failures);
  return (tests.length === 0 ? [NO_TEST] : tests).map(
    (t) => `join refused ${branch} at ${short(sha)}: ${where}: ${t}`,
  );
};

/**
 * What the log's lines say of refused joins: for each failing test, the
 * branches whose join it refused, those that refused two or more first
 * (`--status` says to triage them), then by name.  A refusal that named no
 * test counts for none.
 */
export const refusalsOf = (
  lines: ReadonlyArray<string>,
): ReadonlyArray<{ readonly test: string; readonly branches: ReadonlyArray<string> }> => {
  const by = new Map<string, Set<string>>();
  for (const l of lines) {
    // `on Windows` is an older land.ts's, whose related tests ran there too.
    const m =
      /^join refused (\S+) at \w+: (?:in process|on Windows|real tools on Linux|real tools on Windows|quarantine lift on Linux|quarantine lift on Windows): (.+)$/.exec(
        l,
      );
    if (m?.[1] === undefined || m[2] === undefined || m[2] === NO_TEST) continue;
    by.set(m[2], (by.get(m[2]) ?? new Set()).add(m[1]));
  }
  return [...by]
    .map(([test, b]) => ({ test, branches: [...b].sort() }))
    .sort(
      (a, b) =>
        Number(b.branches.length >= 2) - Number(a.branches.length >= 2) ||
        a.test.localeCompare(b.test),
    );
};

/**
 * Whether an ejection may be a flake: tests failed, and the branch changed none
 * of their files, nor, for a test that scans the renderer's source, any of that source.
 */
export const mayBeFlake = (
  failures: ReadonlyArray<string>,
  changed: ReadonlyArray<string>,
): boolean => {
  const files = failingFiles(failures);
  return (
    files.length > 0 &&
    files.every((f) => !changed.includes(f) && !changed.some((c) => scansChange(f, c)))
  );
};

/** A red `queue` run: the stack it tested, the stack's entries and what its failed jobs recorded. */
export interface Red {
  readonly sha: string;
  readonly ids: ReadonlyArray<number>;
  readonly failures: ReadonlyArray<string>;
}

/**
 * Whether `red`, the stack of one entry alone, failed a test that another
 * red run of a stack holding that entry failed too: the same code failed the
 * same test twice, once with nothing else of the stack beside it, which a
 * flake rarely does and which no change to the test's own file is needed to
 * explain.  Only the same test counts, not another one of its file.
 */
export const failedAlone = (red: Red, others: ReadonlyArray<Red>): boolean => {
  const [only, ...rest] = red.ids;
  if (only === undefined || rest.length > 0) return false;
  const failed = new Set(failingTests(red.failures));
  return others.some(
    (o) =>
      o.sha !== red.sha &&
      o.ids.includes(only) &&
      failingTests(o.failures).some((t) => failed.has(t)),
  );
};

/** Who one failing test file of a red run points at. */
export type Blame =
  /** The stack's entries whose changes touch the file. */
  | {
      readonly kind: "suspects";
      readonly file: string;
      readonly ids: ReadonlyArray<number>;
      /** No entry changed the file: `ids` is the one entry whose changes it imports, directly or through other files (`blame`'s `reaches`). */
      readonly through?: true;
    }
  /** No entry of the stack touches it: it fails on `next` itself, or flaked. */
  | { readonly kind: "untouched"; readonly file: string }
  /**
   * It also failed, touched by no entry either, in the red stack `also`,
   * which shares no branch with this one: no one branch explains both, so it
   * fails on `next` itself, or flakes that often.
   */
  | { readonly kind: "on-next"; readonly file: string; readonly also: string }
  /**
   * No entry of the stack touches it, and it also failed in the other red
   * stacks `also`, each holding every one of `branches`, and no branch of
   * them changes it either; and those stacks aren't one nested chain, as a
   * search's halves are: one of those branches breaks it through code the
   * test's file doesn't name, since `next` passed without them.
   */
  | {
      readonly kind: "held";
      readonly file: string;
      readonly branches: ReadonlyArray<string>;
      readonly also: ReadonlyArray<string>;
    };

/**
 * Who each failing test file of `red` points at, given the other red runs
 * on the same `next`, which files each entry's changes touch and each
 * entry's branch.  Stacks share a branch through any of its entries: one
 * landed again with a newer commit is a new entry of the same branch.  A
 * test that fails through code its file doesn't name points at the branches
 * every red stack it failed in holds, when those stacks aren't one search's
 * halves.  When no entry changed a file, `reaches` says whether an
 * entry's changes are among what the file imports, or, for a screens test,
 * draw screens (`runsRenderer`), and exactly one such entry, in every
 * red stack the file failed in, is its suspect.
 */
export const blame = (
  red: Red,
  others: ReadonlyArray<Red>,
  touches: (id: number, file: string) => boolean,
  branchOf: (id: number) => string,
  reaches: (id: number, file: string) => boolean = () => false,
): ReadonlyArray<Blame> =>
  failingFiles(red.failures).map((file): Blame => {
    const ids = red.ids.filter((id) => touches(id, file));
    // Another red stack that failed `file` with no entry of its own that
    // changes it: what that stack has in common with this one, or `next`,
    // broke it.
    const unexplained = others.filter(
      (o) =>
        o.sha !== red.sha &&
        failingFiles(o.failures).includes(file) &&
        o.ids.every((id) => !touches(id, file)),
    );
    if (ids.length > 0) {
      // A test that also failed in a red stack without those branches, where
      // no entry changes it, fails without them: it fails on `next` itself,
      // or flakes that often, and ejecting the branch that changed its file
      // would blame it for that.
      const suspects = new Set(ids.map(branchOf));
      const without = unexplained.find((o) => o.ids.every((id) => !suspects.has(branchOf(id))));
      return without === undefined
        ? { kind: "suspects", file, ids }
        : { kind: "on-next", file, also: without.sha };
    }
    const branches = new Set(red.ids.map(branchOf));
    const also = unexplained.find((o) => o.ids.every((id) => !branches.has(branchOf(id))));
    if (also !== undefined) return { kind: "on-next", file, also: also.sha };
    const failedToo = unexplained;
    const held = [...branches].filter((b) =>
      failedToo.every((o) => o.ids.some((id) => branchOf(id) === b)),
    );
    // A search's halves are prefixes of one stack, so they all hold its
    // first branches whoever breaks the test: only red stacks of different
    // makeup are evidence.
    const lineup = (r: Red) => r.ids.map(branchOf);
    const nested = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
      (a.length <= b.length ? a : b).every((x, i) => (a.length <= b.length ? b : a)[i] === x);
    const via = red.ids.filter((id) => reaches(id, file));
    const [only] = via;
    if (
      only !== undefined &&
      via.length === 1 &&
      failedToo.every((o) => o.ids.some((id) => branchOf(id) === branchOf(only)))
    )
      return { kind: "suspects", file, ids: [only], through: true };
    const reds = [red, ...failedToo];
    const chain = reds.every((a) => reds.every((b) => nested(lineup(a), lineup(b))));
    return held.length === 0 || chain
      ? { kind: "untouched", file }
      : { kind: "held", file, branches: held, also: failedToo.map((o) => o.sha) };
  });

/**
 * The one entry a red stack's failing tests point at: every failing test
 * file is changed by `suspects` and they are one entry in all, which is
 * ejected on blame.  Undefined when a file is changed by no entry or by
 * several, or the entries differ between files, or no test file failed:
 * those keep the search's halving.
 */
export const soleSuspect = (
  blames: ReadonlyArray<Blame>,
):
  | { readonly id: number; readonly files: ReadonlyArray<string>; readonly through?: true }
  | undefined => {
  if (blames.length === 0) return undefined;
  const ids = new Set<number>();
  for (const b of blames) {
    if (b.kind !== "suspects") return undefined;
    for (const id of b.ids) ids.add(id);
  }
  const [id] = [...ids];
  const through = blames.some((b) => b.kind === "suspects" && b.through === true);
  return ids.size === 1 && id !== undefined
    ? { id, files: blames.map((b) => b.file), ...(through ? { through: true as const } : {}) }
    : undefined;
};

/**
 * The branch whose landing brought a commit to `next`: the first of
 * `landings` (the log's, oldest first) whose tip `holds` it.  Undefined
 * when none holds it, or when the first that holds it is the log's oldest,
 * since the landing that brought it may be older than the log.
 */
export const broughtBy = (
  landings: ReadonlyArray<{ readonly branch: string; readonly tip: string }>,
  holds: (tip: string) => boolean,
): string | undefined => {
  const first = landings.findIndex((x) => holds(x.tip));
  return first > 0 ? landings[first]?.branch : undefined;
};

/**
 * Records prefix `p`'s red run, once: its `link`, what its jobs recorded,
 * and `lines`, which say who each failing test points at, for the state's
 * log.  `blame` reads it back as long as `next` stays.
 */
export const noteRed = (
  s: State,
  p: Prefix,
  failed: {
    readonly link: string;
    readonly failures: ReadonlyArray<string>;
    readonly run?: number;
  },
  lines: ReadonlyArray<string>,
): Changed => {
  const old = s.stacks.find((st) => st.sha === p.sha);
  // Once per stack, but for the run dispatched again after a confirmation.
  if (
    old?.failed !== undefined &&
    (old.failed.run === failed.run ||
      (old.failed.run === undefined && old.probe?.rerun === undefined))
  )
    return { state: s, lines: [] };
  return {
    state: { ...s, stacks: upsert(s.stacks, { ...old, ...p, failed }) },
    lines: [`red ${short(p.sha)} (${names(s, p.ids)}): ${failed.link}`, ...lines],
  };
};

/**
 * Moves the entries that joined to go first (`front`) ahead of every other
 * waiting entry, in their join order, and makes them like any other.  The
 * caller does so only while no stack's run is under way, so a run that may
 * still pass lands its stack first, and when `mayGoAhead`.
 */
export const ahead = (s: State): Changed => {
  const front = s.entries.filter((e) => e.outcome === undefined && e.front === true);
  if (front.length === 0) return { state: s, lines: [] };
  const rest = s.entries.filter((e) => !front.includes(e));
  const at = rest.findIndex((e) => e.outcome === undefined);
  const moved = front.map((e): Entry => {
    const { front: _, ...plain } = e;
    return plain;
  });
  const lines = front.map((e) => {
    const passed = s.entries
      .slice(0, s.entries.indexOf(e))
      .filter((x) => x.outcome === undefined && x.front !== true);
    return passed.length === 0
      ? `front ${e.branch}: first in the queue`
      : `front ${e.branch}: ahead of ${passed.map((x) => x.branch).join(", ")}`;
  });
  return {
    state: {
      ...s,
      entries: at < 0 ? [...rest, ...moved] : [...rest.slice(0, at), ...moved, ...rest.slice(at)],
    },
    lines,
  };
};

/**
 * The waiting entries in about the order stacks take them: first those of
 * the stack last pushed to `queue`, whose run lands it before anything moves
 * ahead of them, a parked one aside; then those asked to go first (`front`),
 * which `ahead` moves before the rest at the next point it may; then the
 * rest, in join order.  About: an entry that conflicts with one ahead of it,
 * or one joined `--after` a parent still behind it, waits for that one
 * (`stackOf`).
 */
export const lineup = (s: State): ReadonlyArray<Entry> => {
  const waiting = s.entries.filter((e) => e.outcome === undefined);
  const last = s.stacks
    .filter((st) => st.pushed !== undefined && waiting.some((e) => st.ids.includes(e.id)))
    .reduce<Stack | undefined>(
      (n, st) => ((n?.pushed ?? -1) < (st.pushed ?? 0) ? st : n),
      undefined,
    );
  const inStack = waiting.filter(
    (e) => last?.ids.includes(e.id) === true && e.parked === undefined,
  );
  const front = waiting.filter((e) => !inStack.includes(e) && e.front === true);
  return [
    ...inStack,
    ...front,
    ...waiting.filter((e) => !inStack.includes(e) && !front.includes(e)),
  ];
};

/**
 * Whether the entries asked to go first may move ahead (`ahead`) instead of
 * the move `a`: when the queue would push or dispatch with no prefix red, or
 * when it stops, which is what they come for (the fix of a test that fails
 * on `next` itself).  Not while a prefix is red: moving them makes every
 * prefix new, so the search that narrows that stack starts over and tests
 * its breaking branch again in a stack with them, and an ejection it decided
 * is lost.
 */
export const mayGoAhead = (a: Action, red: boolean): boolean =>
  a.kind === "stop" || (!red && (a.kind === "push" || a.kind === "dispatch"));

/**
 * The log lines that file a flake: a stack that went red in a test which
 * passed alone on its own tip (`Probe`'s `green`) and then passed its second run
 * (`Stack.probe.rerun`), `link` being that run's.  One line per failing test,
 * `flake in <jobs>: <test>: red <link>; green <link>`, the jobs being those
 * that failed it, for whoever tracks flakes to read from the log.  None for any
 * other stack, including a headroom-only red that ran quiet (`probe.confirm`).
 */
export const flakeLines = (old: Stack | undefined, link: string): ReadonlyArray<string> => {
  const probe = old?.probe;
  const failed = old?.failed;
  if (probe === undefined || probe.rerun === undefined || probe.confirm === true) return [];
  if (failed === undefined) return [];
  const jobs: Array<{ name: string; lines: Array<string> }> = [];
  for (const l of failed.failures) {
    if (!/^\s/.test(l)) jobs.push({ name: l.replace(/ failed:?\s*$/, "").trim(), lines: [] });
    else jobs.at(-1)?.lines.push(l);
  }
  const jobsOf = new Map<string, Array<string>>();
  for (const j of jobs)
    for (const t of failingTests(j.lines)) jobsOf.set(t, [...(jobsOf.get(t) ?? []), j.name]);
  // A record that names no test says the file the search ran, in the jobs that failed.
  if (jobsOf.size === 0)
    jobsOf.set(
      fileList(probe.file),
      jobs.map((j) => j.name),
    );
  return [...jobsOf].map(
    ([t, names]) =>
      `flake in ${names.length === 0 ? "the gate" : names.join(", ")}: ${t}: red ${failed.link}; green ${link}`,
  );
};

/**
 * Whether the red stack tip `sha`, failing in `file`, was already run again
 * for it: another stack that passed `file` alone on `sha` among its tips was run
 * again (`Stack.probe.rerun`), and this red tip is the half that went red after it.  A half of that stack that is red
 * is halved on, with no run alone and no run again of its own, which the whole
 * stack's would repeat.
 */
export const rerunSpent = (stacks: ReadonlyArray<Stack>, sha: string, file: string): boolean =>
  stacks.some(
    (st) =>
      st.sha !== sha &&
      st.probe?.rerun !== undefined &&
      st.probe.confirm !== true &&
      st.probe.file === file &&
      st.probe.tips.includes(sha),
  );

/**
 * The search a red stack starts, when its failures name test files: those
 * files run alone, in one run, one a line, on the runner kind of the jobs that
 * failed them.  None for no file, for files that failed on different runner
 * kinds, for a file that can't run alone on that runner (`runsAlone`), and for
 * a half of a stack that was run again for the files (`rerunSpent`), which
 * halves on.
 */
export const searchStart = (
  failures: ReadonlyArray<string>,
  stacks: ReadonlyArray<Stack>,
  sha: string,
): Probe | undefined => {
  const files = failingFiles(failures);
  const file = files.join("\n");
  if (files.length === 0 || rerunSpent(stacks, sha, file)) return undefined;
  const runners = new Set(files.map((f) => probeRunner(failures, f)));
  const [runner] = [...runners];
  if (runner === undefined || runners.size > 1 || !files.every((f) => runsAlone(f, runner)))
    return undefined;
  return { kind: "start", file, runner };
};

/** What an ejection records beyond the decision: the red run and its failures. */
export interface Ejection {
  readonly link: string;
  readonly failures: ReadonlyArray<string>;
  readonly flake: boolean;
}

const names = (s: State, ids: ReadonlyArray<number>): string =>
  ids.map((id) => s.entries.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");

const upsert = (stacks: ReadonlyArray<Stack>, st: Stack): ReadonlyArray<Stack> => [
  ...stacks.filter((x) => x.sha !== st.sha),
  st,
];

/**
 * Writes `action` into the state before its effect: the stack `next` moves
 * to (with its run's `link`), the stack pushed or dispatched and when, a
 * recorded stack's run first seen going and when, and when a runner last
 * took it up or it began waiting for one again, the ejected entry, or why
 * the queue stopped.  `extra.link` is the link of the run an advance lands
 * on or a wait sees.  A decision already written (the same `next` move
 * again, a wait on a run already seen) changes nothing.
 */
export const record = (
  s: State,
  action: Action,
  prefixes: ReadonlyArray<Prefix>,
  now: number,
  extra: { readonly link?: string; readonly ejection?: Ejection },
): Changed => {
  const p = (count: number): Prefix | undefined => prefixes[count - 1];
  const at = (sha: string) => s.stacks.find((st) => st.sha === sha);
  let base: State = s;
  if (action.kind !== "stop" && s.stopped !== undefined) {
    const { stopped: _, ...rest } = s;
    base = rest;
  }
  const lines: Array<string> = base === s ? [] : ["the queue moves again"];
  switch (action.kind) {
    case "advance": {
      const pr = p(action.count);
      if (pr === undefined) break;
      const old = at(pr.sha);
      const link = extra.link ?? old?.link ?? "";
      if (old?.link === link && old.ids.join() === pr.ids.join()) break;
      lines.push(`advance next to ${short(pr.sha)} (${names(s, pr.ids)}): ${link}`);
      lines.push(...flakeLines(old, link));
      return {
        state: { ...base, stacks: upsert(base.stacks, { ...old, ...pr, link }) },
        lines,
      };
    }
    case "push": {
      const pr = p(action.count);
      if (pr === undefined) break;
      // A push starts its run anew: a dispatch of an earlier push no longer counts.
      const link = at(pr.sha)?.link;
      lines.push(`push ${short(pr.sha)} to queue (${names(s, pr.ids)})`);
      return {
        state: {
          ...base,
          stacks: upsert(base.stacks, {
            ...pr,
            pushed: now,
            ...(link === undefined ? {} : { link }),
          }),
        },
        lines,
      };
    }
    case "dispatch": {
      const pr = p(action.count);
      if (pr === undefined) break;
      lines.push(`dispatch check.yml on queue for ${short(pr.sha)} (${names(s, pr.ids)})`);
      return {
        state: {
          ...base,
          stacks: upsert(base.stacks, { pushed: now, ...at(pr.sha), ...pr, dispatched: now }),
        },
        lines,
      };
    }
    case "rerun": {
      const pr = p(action.count);
      const old = pr === undefined ? undefined : at(pr.sha);
      if (pr === undefined || old?.probe === undefined || old.probe.rerun !== undefined) break;
      lines.push(
        `run check.yml on queue again for ${short(pr.sha)} (${names(s, pr.ids)}): ${
          action.alone === true
            ? `${fileList(old.probe.file)} passed alone on its stack's own tip, so no entry breaks it and its red run may have been a flake`
            : "its slow test ran under 40% of its limit alone on a quiet runner, so its red run was a loaded one"
        }`,
      );
      return {
        state: {
          ...base,
          stacks: upsert(base.stacks, {
            ...old,
            ...pr,
            pushed: now,
            probe: {
              ...old.probe,
              rerun: { at: now, ...(action.run === undefined ? {} : { run: action.run }) },
            },
          }),
        },
        lines,
      };
    }
    case "probe": {
      const pr = p(action.count);
      const old = pr === undefined ? undefined : at(pr.sha);
      // A confirmation is over when a search starts: the search's record takes its place.
      if (pr === undefined || (old?.probe !== undefined && old.probe.confirm !== true)) break;
      const files = fileList(action.file);
      const on = action.runner === undefined ? "" : ` on ${action.runner}`;
      lines.push(
        action.confirm !== undefined
          ? `run ${action.file} alone on ${action.confirm.runner} on the tip of ${short(pr.sha)}'s stack (${names(s, pr.ids)}), to see whether it is still past 40% of its limit on a quiet runner before ejecting anyone for it`
          : action.controlOnly === true && action.base !== undefined
            ? `run ${files} alone${on} on next's tip ${short(action.base)}, to tell whether next itself is red, as no entry of ${short(pr.sha)}'s stack (${names(s, pr.ids)}) changed ${action.file.includes("\n") ? "them" : "it"}`
            : `run ${files} alone${on} on each of the ${action.count} tips of ${short(pr.sha)}'s stack (${names(s, pr.ids)})${action.base === undefined ? "" : ` and on next's tip ${short(action.base)}`}, to find the entry that breaks it`,
      );
      return {
        state: {
          ...base,
          stacks: upsert(base.stacks, {
            ...old,
            ...pr,
            probe: {
              file: action.file,
              at: now,
              tips:
                action.confirm !== undefined
                  ? [pr.sha]
                  : action.controlOnly === true
                    ? []
                    : prefixes.slice(0, action.count).map((x) => x.sha),
              ...(action.base === undefined || action.confirm !== undefined
                ? {}
                : { base: action.base }),
              ...(action.confirm === undefined
                ? action.runner === undefined
                  ? {}
                  : { runner: action.runner }
                : { confirm: true as const, runner: action.confirm.runner }),
            },
          }),
        },
        lines,
      };
    }
    case "eject": {
      const pr = p(action.count ?? 1);
      const e = s.entries.find((x) => x.id === (action.id ?? pr?.ids[0]));
      if (pr === undefined || e === undefined || !pr.ids.includes(e.id)) break;
      const outcome: Outcome = {
        kind: "ejected",
        at: now,
        sha: pr.sha,
        link: extra.ejection?.link ?? "",
        failures: extra.ejection?.failures ?? [],
        flake: extra.ejection?.flake ?? false,
        ...(action.blame === undefined ? {} : { blame: action.blame }),
        ...(action.through === true ? { through: true as const } : {}),
        ...(action.alone === true ? { alone: true as const } : {}),
      };
      lines.push(outcomeLine(e, outcome));
      return {
        state: {
          ...base,
          entries: base.entries.map((x) => (x.id === e.id ? { ...x, outcome } : x)),
        },
        lines,
      };
    }
    case "stop":
      if (s.stopped?.sha === action.sha && s.stopped.why === action.why) break;
      return {
        state: { ...s, stopped: { at: now, sha: action.sha, why: action.why } },
        lines: [`stopped: ${action.why}`],
      };
    case "wait": {
      const st = at(action.sha);
      if (action.run === undefined || st === undefined) break;
      const known = st.going?.run === action.run ? st.going : undefined;
      // Each change between a job running and none starts its clock anew:
      // between jobs, or in a rerun, an earlier start no longer counts.
      if (known !== undefined && !action.running === (known.started === undefined)) break;
      const going = {
        run: action.run,
        seen: known?.seen ?? now,
        ...(action.running ? { started: now } : known === undefined ? {} : { waiting: now }),
      };
      // Each change gets its line: a move with none is never written.  The
      // run is named by its link, whose number is the one Forgejo's pages
      // show; `action.run` is its API id, a different number.
      const run = `the run of ${short(action.sha)} on queue`;
      const where = extra.link === undefined ? ` (run id ${action.run})` : `: ${extra.link}`;
      lines.push(
        known === undefined
          ? `${run} is going${where}`
          : action.running
            ? `a runner took up ${run}${where}`
            : `${run} waits for a runner${where}`,
      );
      return {
        state: {
          ...base,
          stacks: base.stacks.map((x) => (x.sha === action.sha ? { ...x, going } : x)),
        },
        lines,
      };
    }
    case "park": {
      const pr = p(1);
      const e = s.entries.find((x) => x.id === pr?.ids[0]);
      if (pr === undefined || e === undefined) break;
      const files = failingFiles(extra.ejection?.failures ?? []);
      lines.push(
        `park ${e.branch}: ${short(pr.sha)} failed in ${files.join(", ")}, which no branch of its stack changed, so it waits for next to move and gets a run of its own: ${extra.ejection?.link ?? ""}`,
      );
      return {
        state: {
          ...base,
          entries: base.entries.map((x) =>
            x.id === e.id ? { ...x, parked: { sha: pr.sha, at: now, files } } : x,
          ),
        },
        lines,
      };
    }
    case "idle":
    case "parked":
      break;
  }
  return { state: base, lines };
};

/**
 * Puts each waiting entry's newer commit (`join`) in its place, as a new
 * entry that `took` its id, once no stack holding the entry can still land:
 * each of `prefixes` (the stacks the waiting entries make on `next`) that
 * holds it and was recorded has failed.  A new id, since the old one's
 * stacks never held the newer commit (`staked`).  So a commit that replaced a red one gets
 * its own run rather than the red one's ejection, and one that came while
 * a stack holding the older commit may still pass waits for that stack.
 */
export const renew = (s: State, prefixes: ReadonlyArray<Prefix>): Changed => {
  const lines: Array<string> = [];
  let seq = s.seq;
  const entries = s.entries.map((e): Entry => {
    if (e.outcome !== undefined || e.newer === undefined) return e;
    const live = prefixes.some((p) => {
      const st = p.ids.includes(e.id) ? s.stacks.find((x) => x.sha === p.sha) : undefined;
      return st !== undefined && st.failed === undefined;
    });
    if (live) return e;
    const { newer, ...rest } = e;
    lines.push(
      `renew ${e.branch}: ${short(newer.vetted)} takes the place of ${short(e.vetted)}, whose stacks failed`,
    );
    seq += 1;
    return { ...rest, id: seq, vetted: newer.vetted, base: newer.base, took: e.id };
  });
  return lines.length === 0 ? { state: s, lines } : { state: { ...s, seq, entries }, lines };
};

/** `entry` placed in `entries`: at the end, or right behind its parent's waiting entry and the entries already behind that. */
const behind = (entries: ReadonlyArray<Entry>, entry: Entry): ReadonlyArray<Entry> => {
  const parent =
    entry.after === undefined
      ? -1
      : entries.findIndex((e) => e.branch === entry.after && e.outcome === undefined);
  if (parent < 0) return [...entries, entry];
  let at = parent + 1;
  while (entries[at]?.after === entry.after && entries[at]?.outcome === undefined) at += 1;
  return [...entries.slice(0, at), entry, ...entries.slice(at)];
};

const withoutKeep = (e: Entry): Entry => {
  const { keep: _, ...rest } = e;
  return rest;
};

/**
 * A branch joining the queue, or joining it again: a new entry at the end;
 * its waiting entry taken over by `caller`; or, when the branch has a newer
 * commit, that commit in place of the waiting one's, keeping its place,
 * unless the entry is in a stack: then the newer commit waits on the entry
 * for `renew`.  `id` is the entry to wait on; `followed` says the entry
 * keeps its commit for now.  With `front`,
 * who asked, an entry in no stack is marked to go first (`ahead`), and the
 * log says who asked.  `keep` is the newest caller's: it says what finishing
 * the landing does with the branch and its worktree.
 */
export const join = (
  s: State,
  j: {
    readonly branch: string;
    readonly base: string;
    readonly vetted: string;
    readonly caller: Caller;
    readonly now: number;
    readonly front?: string;
    readonly keep?: boolean;
    /** The branch it is stacked on, whose entry waits (`Entry.after`). */
    readonly after?: string;
    /** The items it finishes (`Entry.closes`), added to its waiting entry's. */
    readonly closes?: ReadonlyArray<string>;
  },
): Changed & { readonly id: number; readonly followed: boolean } => {
  const waiting = s.entries.find((e) => e.branch === j.branch && e.outcome === undefined);
  const closes = [...new Set([...(waiting?.closes ?? []), ...(j.closes ?? [])])];
  const closing = closes.length === 0 ? {} : { closes };
  const same = (a: Caller, b: Caller) => a.pid === b.pid && a.start === b.start;
  const first = (rest: string): string =>
    j.front === undefined ? rest : `${rest} to go first, asked by ${j.front}`;
  if (waiting !== undefined && (waiting.vetted === j.vetted || staked(s, waiting.id))) {
    const followed = waiting.vetted !== j.vetted;
    const front = j.front !== undefined && waiting.front !== true && !staked(s, waiting.id);
    const caller = !same(waiting.caller, j.caller);
    const newer = followed && waiting.newer?.vetted !== j.vetted;
    const keeps = (j.keep === true) !== (waiting.keep === true);
    const stacked = j.after !== undefined && j.after !== waiting.after;
    const more = closes.length > (waiting.closes?.length ?? 0);
    if (!caller && !front && !newer && !keeps && !stacked && !more)
      return { state: s, lines: [], id: waiting.id, followed };
    const updated = (e: Entry): Entry => ({
      ...withoutKeep(e),
      caller: j.caller,
      ...(j.after === undefined ? {} : { after: j.after }),
      ...(j.keep === true ? { keep: true as const } : {}),
      ...(front ? { front: true as const } : {}),
      ...(newer ? { newer: { vetted: j.vetted, base: j.base } } : {}),
      ...closing,
    });
    return {
      state: {
        ...s,
        entries: s.entries.map((e) => (e.id === waiting.id ? updated(e) : e)),
      },
      lines: [
        ...(caller ? [`${j.branch} is waited on by ${j.caller.pid}`] : []),
        ...(front ? [first(`${j.branch} waits`)] : []),
        ...(more ? [`${j.branch} closes ${closes.join(", ")} when it lands`] : []),
        ...(newer
          ? [
              `${j.branch}'s ${short(j.vetted)} waits to take the place of ${short(waiting.vetted)}, which is in a stack`,
            ]
          : []),
      ],
      id: waiting.id,
      followed,
    };
  }
  const id = s.seq + 1;
  const entry: Entry = {
    id,
    branch: j.branch,
    base: j.base,
    vetted: j.vetted,
    caller: j.caller,
    joined: waiting?.joined ?? j.now,
    ...(j.front !== undefined || waiting?.front === true ? { front: true as const } : {}),
    ...(j.keep === true ? { keep: true as const } : {}),
    ...(j.after !== undefined || waiting?.after !== undefined
      ? { after: j.after ?? waiting?.after ?? "" }
      : {}),
    ...closing,
  };
  // Right behind its parent and the parent's other followers; in the place
  // of the commit it replaces.
  const entries =
    waiting === undefined
      ? behind(s.entries, entry)
      : s.entries.map((e) => (e.id === waiting.id ? entry : e));
  return {
    state: {
      ...s,
      seq: id,
      entries,
    },
    lines: [
      first(
        waiting === undefined
          ? `join ${j.branch} at ${short(j.vetted)}`
          : `replace ${j.branch}'s ${short(waiting.vetted)} with ${short(j.vetted)}`,
      ),
    ],
    id,
    followed: false,
  };
};
