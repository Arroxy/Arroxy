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
// A red stack is searched by halving over its prefixes, unless blame or a
// run of its failing test alone names the entry that broke it.  An entry
// that can't fail any of its failing test files, neither changing one nor
// reached by one, is cleared from the search as the red run is noted
// (`noteRed`): until the search ends, the prefixes are made of the other
// entries, its suspects, ending in the red stack (`searchOf`, `stackOf`),
// and every other entry waits; a stop ends it (`endSearch`).
// Otherwise the search is not stored: a stack's commits are deterministic
// (replay.ts), so each prefix of the queue keeps its sha while its entries
// and `next` stay, and its verdict is read again from Forgejo by that sha.
//
// A red run is judged by the test files its jobs' records name (`failingFiles`),
// but for two shapes of record that say nothing of the code (`namesNoTest`): a
// run cut short at its limit, and an outage that left no record.  A stack whose
// run is one of them gets one more run of its own before any search
// (`Stack.probe.rerun`): it lands if that passes, and is searched as any red if
// that names a failing test.  With no verdict again, a file still running in
// both runs that one entry changed, or that imports one entry's change directly,
// blames that entry (`View.hung`); two records that agree (`stillRunning`) are
// a breakage that repeats, searched as any red; any others hold the queue,
// blaming no one, until `land --go` runs the stack again.

import { CUT_SHORT, STILL_RUNNING } from "../vitest-progress.ts";
import { DEADLINE_MS, NO_RUN_MS, NO_RUNNER_MS, type Verdict } from "../ci-wait.ts";
import { HEADROOM_FAILED } from "../headroom.ts";
import { scansChange } from "./imports.ts";
import type { Replayed } from "./replay.ts";
import type { Caller, Entry, Outcome, Runner, Stack, Starting, State } from "./store.ts";

/**
 * How many waiting entries one stack takes when none of them changes queue
 * code (`isQueueCode`): a day's finished branches, so they share one run.
 */
const STACK_SIZE = 20;

/**
 * How many of a red stack's tips one round runs its failing test alone on
 * (`probeRound`): enough that two rounds name one entry of `STACK_SIZE`, few
 * enough that a round ends in minutes on the Linux runners that take
 * them, or on the one Windows runner.
 */
const ROUND_TIPS = 5;

/** How many waiting entries one stack takes when any of them changes queue code. */
const QUEUE_CODE_STACK_SIZE = 4;

/** The queue's CI workflows: the gate its stacks run (check.yml) and the runs alone it dispatches (manual.yml). */
const QUEUE_WORKFLOWS = [".forgejo/workflows/check.yml", ".forgejo/workflows/manual.yml"];

/**
 * Whether a branch whose changes touch `files` (its range's paths) changes
 * queue code: one of `land`, the files `pnpm land` runs (land.ts,
 * `landFiles`: land.ts and the modules it loads, which hold no tests; less
 * the kept journeys' list, `landCode`), or a workflow the queue runs and
 * reads.  Such a change can break the queue that is testing it, so its stack
 * is kept small (`stackOf`); `land --status` marks its entry.
 */
export const isQueueCode = (files: ReadonlyArray<string>, land: ReadonlySet<string>): boolean =>
  files.some((f) => land.has(f) || QUEUE_WORKFLOWS.includes(f));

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
   * entries changed (`suspectsOf`): eject entry `id`, whose changes touch
   * `blame`'s files, with no search; the others stay.  With `sha`, the same
   * blame by a red stack that is no longer a prefix (`View.reds`).
   */
  | {
      readonly kind: "eject";
      readonly count?: number;
      /** The recorded red stack whose run blames entry `id`, in place of prefix `count`. */
      readonly sha?: string;
      readonly id?: number;
      readonly blame?: ReadonlyArray<string>;
      /** `blame`'s files reach the entry's changes through imports (`Blame`'s `through`). */
      readonly through?: true;
      /** The entry was found by running `blame`'s file alone on the stack's tips (`probed`). */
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
   * The queue moves nothing until `land --go`, for `why`: a person held it
   * (`land --stop`), or `queue` holds a run this state never pushed, which
   * means a second queue, or a person, pushes `queue` (`View.foreignTip`).
   * Unlike a stop it ends no caller: they wait for the queue to move again.
   */
  | {
      readonly kind: "held";
      readonly why: string;
      /** The stack whose runs said nothing of its code, which `go` runs again; absent for any other hold. */
      readonly sha?: string;
    }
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
   * explain: start `file` alone on the tips of its prefixes `counts`
   * (`probeRound`, `Stack.probe`), on `runner`'s kind (the failed job's, `probeRunner`; Linux's
   * when absent), before another stack takes the time of a full run.
   */
  | {
      readonly kind: "probe";
      readonly count: number;
      /** The prefixes whose tips it runs on, the smallest first; none with `controlOnly`. */
      readonly counts: ReadonlyArray<number>;
      /** One file, or several, one a line. */
      readonly file: string;
      readonly runner?: Runner;
      /** Also run `file` alone on `next`'s tip, this one (`Stack.probe.base`). */
      readonly base?: string;
      /** Run it on `base` alone, not on the stack's tips: the stack is one entry, whose tip is the stack's own. */
      readonly controlOnly?: true;
      /** The environment the failing job ran it in, which each run alone takes (`probeEnv`). */
      readonly runtime?: "electron";
      readonly suite?: true;
    }
  /** Push prefix `count` to `queue` for its run. */
  | { readonly kind: "push"; readonly count: number }
  /** `queue` holds prefix `count` but it has no run: dispatch `check.yml` on `queue`, once. */
  | { readonly kind: "dispatch"; readonly count: number }
  /**
   * Prefix `count`'s failing test passed alone on the stack's own tip
   * (`Probe`'s `green`); or, with `unnamed`, its record says nothing of its
   * code (`namesNoTest`): dispatch `check.yml` on `queue` for it again, once,
   * `run` being the red run's id, which stays the newest until the new one shows.
   */
  | {
      readonly kind: "rerun";
      readonly count: number;
      readonly run?: number;
      readonly unnamed?: true;
    }
  /**
   * The queue can't move on its own; `why` says what a person must look at
   * and do.  `ids` are the entries of the stack `sha`; empty when no stack
   * is recorded for it.
   */
  | {
      readonly kind: "stop";
      readonly sha: string;
      readonly ids: ReadonlyArray<number>;
      readonly why: string;
    };

/** What `decide` reads. */
export interface View {
  /** t1…tk, each on the one before, t1 on `next` (`stackOf`). */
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
   * For a red prefix of two entries or more: the first entry still waiting
   * of those its failing test files point at, and the files that point at it,
   * when each file points at exactly one entry (`suspectsOf`); undefined
   * otherwise.  `aloneFirst` when those files run alone on its tips before it
   * is ejected (`aloneFirst`).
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
   * on its tips and on next's, once (`start`); the runs going; the entry
   * whose tip is the first to fail them alone (`found`); or that they fail
   * alone on next's tip too (`next`), pass on the whole stack's (`green`),
   * or failed otherwise on a tip before (`unclear`).  Undefined when there
   * are no files to run or the runs gave no verdict: an entry the files
   * blame (`aloneFirst`) is then ejected, else the search halves, and the
   * one entry is judged as before.
   */
  readonly probe: (sha: string) => Probe | undefined;
  /**
   * For a red prefix: the one entry whose changes are every one of `files`,
   * or that each of `files` imports directly, when exactly one entry is;
   * undefined otherwise.  `through` when a file imports it rather than being it.
   */
  readonly hung: (
    sha: string,
    files: ReadonlyArray<string>,
  ) => { readonly id: number; readonly through?: true } | undefined;
  /**
   * The red stacks judged besides the prefixes (`leftReds`): recorded on
   * this `next`, none of `prefixes`, as when an entry joined `--after` one
   * of theirs, went first or left since their run.  Their waiting entries
   * are at the commits that failed, so `brokenOnNext` and `culprit` answer
   * for them as for a prefix (`leftRed`).
   */
  readonly reds: ReadonlyArray<string>;
  /** The waiting entries `stackOf` skipped as parked, with what `stop` says of them. */
  readonly parkedEntries: ReadonlyArray<{
    readonly id: number;
    readonly sha: string;
    readonly at: number;
    readonly why: string;
  }>;
  /** Why the queue is held (`State.stopped`'s `held`), if it is. */
  readonly held?: string;
  /** `queueTip` is a commit this state never recorded a stack at, nor a prefix's. */
  readonly foreignTip?: true;
  readonly now: number;
}

/** What the failing test run alone says of a red prefix (`View.probe`). */
export type Probe =
  | ({
      readonly kind: "start";
      readonly file: string;
      readonly runner: Runner;
      /** A later round of a search under way: the prefixes left to tell apart (`probed`). */
      readonly counts?: ReadonlyArray<number>;
      readonly base?: string;
      readonly controlOnly?: true;
    } & ProbeEnv)
  | { readonly kind: "going" }
  /**
   * The file fails alone on `next`'s own tip: no entry's changes break it, so
   * the queue stops rather than eject one.  `who` says who last changed it
   * and what landed last on `next`.
   */
  | { readonly kind: "next"; readonly file: string; readonly who: string }
  /** The failing test passed alone on the whole stack's tip: no entry breaks it, so a flake or the full run's own. */
  | { readonly kind: "green" }
  /** A tip before the first to fail failed in other tests: no one is blamed, and the stack is halved. */
  | { readonly kind: "unclear" }
  | { readonly kind: "found"; readonly id: number; readonly file: string };

/** How long the runs of a stack's failing test alone are waited for. */
export const PROBE_MS = 15 * 60_000;

/**
 * What each tip beyond the first adds to that wait on a Windows runner kind,
 * whose one runner takes them one after the other: a run of one file took
 * about two minutes on the Windows suite's runner (measured), more on a cold
 * cache, and the journeys' kind shares its runner with work branches' runs.
 */
const PROBE_WINDOWS_MS = 4 * 60_000;

/** How long the runs of `probe` alone are waited for, from the time they started. */
export const probeWaitMs = (runner: Runner | undefined, tips: number): number =>
  runner === undefined || runner === "docker"
    ? PROBE_MS
    : PROBE_MS + Math.max(0, tips - 1) * PROBE_WINDOWS_MS;

/**
 * The prefixes a round of a search runs the failing test alone on, to find
 * the first to fail among those past `passed`, up to `failed`, which is the
 * whole stack in the first round and fails already in a later one: all of
 * them when they are `ROUND_TIPS` or fewer, else as many spread evenly, the
 * whole stack's among them in the first round.
 */
export const probeRound = (
  passed: number,
  failed: number,
  first: boolean,
): ReadonlyArray<number> => {
  // A later round knows `failed` fails: only those before it are left to run.
  const last = first ? failed : failed - 1;
  const left = last - passed;
  if (left <= ROUND_TIPS) return Array.from({ length: left }, (_, i) => passed + 1 + i);
  const parts = first ? ROUND_TIPS : ROUND_TIPS + 1;
  return Array.from(
    { length: ROUND_TIPS },
    (_, i) => passed + Math.round(((i + 1) * (failed - passed)) / parts),
  );
};

/**
 * What the runs of `probe`'s file on its tips say, given each tip's run
 * (`none` when no run showed): the runs going, while they may still show or
 * end; the first prefix to fail alone, which names its last entry, when the
 * whole stack failed alone too and the tip right before it passed; the next
 * round's prefixes (`more`) when tips not yet run lie between those two;
 * `green` when the whole stack's tip passed alone, whatever the other tips
 * are still running (the failure came of the full run, or a flake); else
 * nothing.
 * With a control (`Stack.probe.base`), `next`: when the file failed alone
 * there, whatever the tips say, since an entry's tip failing it proves
 * nothing against it (queue runs 6066 and 6074 ejected the first entry of a
 * stack for a file that failed alone on every tip, next's too); and no tip is
 * the first to fail unless the control passed, so a control that ended with
 * no verdict or never showed leaves the failure unnamed.
 * What each failed run failed in (`failedIn`, as `failingTests` names it)
 * counts too, beside the stack's own failing tests (`wanted`): the control,
 * and the whole stack's tip, that failed only in other tests of the file
 * passed for this; so did another tip whose failures the control has as
 * well, as they come of next.  One that failed in others still, before the
 * first to fail, is `unclear`: they may be the same break under another
 * name, or a record cut short, and calling that tip clean would blame the
 * entry after it.
 */
export const probed = (
  probe: NonNullable<Stack["probe"]>,
  ran: (tip: string) => Verdict | "none",
  now: number,
  wanted: ReadonlyArray<string> = [],
  failedIn: (tip: string) => ReadonlyArray<string> | undefined = () => undefined,
):
  | { readonly kind: "going" }
  | { readonly kind: "green" }
  | { readonly kind: "next" }
  | { readonly kind: "unclear" }
  | { readonly kind: "more"; readonly counts: ReadonlyArray<number> }
  | { readonly kind: "found"; readonly count: number }
  | undefined => {
  const ofNext = new Set(probe.base === undefined ? [] : (failedIn(probe.base) ?? []));
  const runs = (tip: string): Verdict | "none" | "unclear" => {
    const v = ran(tip);
    const named = failedIn(tip);
    if (v !== "failed" || failsIn(named, wanted)) return v;
    if (tip === probe.base || tip === probe.tips.at(-1)) return "passed";
    return named?.every((n) => ofNext.has(n)) === true ? "passed" : "unclear";
  };
  const control = probe.base === undefined ? undefined : runs(probe.base);
  if (control === "failed") return { kind: "next" };
  // An older land.ts ran every tip at once and says none of `asked`.
  const asked = probe.asked ?? probe.tips.map((_, i) => i + 1);
  const states = new Map(asked.map((n) => [n, runs(probe.tips[n - 1] ?? "")]));
  // The whole stack's tip decides, whatever the other tips are still saying:
  // passed alone, no tip is the first to fail, and a Windows runner takes the
  // runs one after the other, the whole stack's first, so the others may be
  // still going.  Without its failure no tip is the first to fail either.
  const whole = states.get(probe.tips.length);
  if (whole === "passed") return { kind: "green" };
  // The control is one more run for the runner to take, in the first round.
  const round = probe.round ?? { at: probe.at, runs: asked.length };
  const slots = round.runs + (control === undefined || probe.round !== undefined ? 0 : 1);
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
  const said = [...states.values()];
  const going = said.includes("running") || (said.includes("none") && now - round.at < NO_RUN_MS);
  if (whole !== undefined && whole !== "failed" && whole !== "running" && whole !== "none")
    return undefined;
  if (going && now - round.at < probeWaitMs(probe.runner, slots)) return { kind: "going" };
  if (whole !== "failed") return undefined;
  const ordered = [...states].toSorted(([a], [b]) => a - b);
  const at = ordered.findIndex(([, st]) => st === "failed");
  const before = ordered.slice(0, at).map(([, st]) => st);
  if (before.includes("unclear")) return { kind: "unclear" };
  if (!before.every((st) => st === "passed")) return undefined;
  const failed = ordered[at]?.[0] ?? 0;
  const passed = ordered[at - 1]?.[0] ?? 0;
  return failed - passed === 1
    ? { kind: "found", count: failed }
    : { kind: "more", counts: probeRound(passed, failed, false) };
};

/**
 * Whether a run whose record names `named` (`failingTests`) failed in any of
 * `wanted`: yes when either names no test, and when one names the file or a
 * group of tests, as a failed hook does, which stands for every test in it.
 */
const failsIn = (
  named: ReadonlyArray<string> | undefined,
  wanted: ReadonlyArray<string>,
): boolean => {
  if (named === undefined || named.length === 0 || wanted.length === 0) return true;
  const holds = (outer: string, n: string) => n === outer || n.startsWith(`${outer} > `);
  return named.some((n) => wanted.some((w) => holds(n, w) || holds(w, n)));
};

const since = (st: Stack | undefined): number | undefined => st?.dispatched ?? st?.pushed;

/**
 * The one move the queue makes next.  A prefix whose `queue` run passed
 * lands, the largest first; a red first entry is ejected, and so is the
 * only entry of a larger red prefix that changed its failing tests' files,
 * without a search (`suspectsOf`), unless they run alone on its tips and
 * on next's first (`aloneFirst`); while `queue` has
 * a run going, or a push or dispatch of it whose run may still show (3
 * minutes), nothing is pushed: a push would cancel that run, and a stack
 * closes when its run starts.  Otherwise the prefix that halves the smallest
 * red one is pushed, or the whole stack when none is red.  A commit that has
 * had a `queue` run is never pushed again: a pushed one whose run never
 * shows, or ended with no verdict, gets one dispatch, then the queue stops,
 * as it does for a run with a job running for `DEADLINE_MS` without a break,
 * or one that waited for a runner `NO_RUNNER_MS` with no job running.
 * When the smallest red prefix failed in tests that fail on `next` itself,
 * the queue stops rather than search: every branch would be ejected in turn,
 * and a stop lets an entry asked to go first go ahead at once (`mayGoAhead`).
 * A red prefix whose record says nothing of its code (`namesNoTest`) is run
 * again first, once (`noVerdictRed`).  A red stack that is no longer a
 * prefix is judged on its record as one is (`leftRed`).
 */
export const decide = (v: View): Action => {
  if (v.held !== undefined) return { kind: "held", why: v.held };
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
  for (const sha of v.reds) {
    const moved = leftRed(v, sha);
    if (moved !== undefined) return moved;
  }
  let red: number | undefined;
  for (let j = 1; j <= k && red === undefined; j++) if (v.verdictOf(t(j)) === "red") red = j;
  const unjudged = red === undefined ? undefined : noVerdictRed(v, red);
  if (unjudged !== undefined) return unjudged;
  const broken = red === undefined ? undefined : v.brokenOnNext(t(red));
  if (red !== undefined && broken !== undefined) return brokenStop(v, t(red), broken);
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
      // Passing alone on the whole stack's tip, the failure is no entry's to
      // blame: a second red is searched as any red, by halving, and so is
      // this one when queue holds another stack, which a dispatch would run instead.
      const again = runAgain(v, red, {}, undefined);
      if (again !== undefined) return again;
    }
  }
  if (v.queueTip !== undefined) {
    const tip = v.queueTip;
    const st = v.stackAt(tip);
    const verdict = v.verdictOf(tip);
    // Waiting on it would leave this queue's stacks to whoever pushed it, and
    // pushing over it would race them: a person must stop the other driver.
    if (verdict === "going" && v.foreignTip === true)
      return {
        kind: "held",
        why: `queue holds ${short(tip)}, which this queue never pushed, and its run is going: another land queue, or a person, pushes queue. Stop it; once no run on queue is going, pnpm land --go moves this queue again`,
      };
    if (verdict === "going") {
      // Timed from the run itself, not the push or dispatch: a person may
      // start one by hand long after, as a stop tells them to.  The deadline
      // counts while a job runs, from when the run last went from no job
      // running to one, so a busy pool is waited for, before the first job and between
      // jobs alike; a run no runner takes up has its own, longer bound.
      const run = v.runOf(tip);
      const running = v.runningOf(tip);
      const g = run !== undefined && st?.going?.run === run ? st.going : undefined;
      if (running && g?.started !== undefined && v.now - g.started > DEADLINE_MS)
        return stop(
          v,
          tip,
          `the run of ${short(tip)} on queue has had a job running for ${DEADLINE_MS / 60_000} minutes without a break: cancel it in Forgejo, then run pnpm land`,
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
      `the run of ${short(sha)} ended with no verdict, and queue has moved on from it: once no run on queue is going, push it there by hand (git push --force forgejo ${sha}:refs/heads/queue), which starts no run, then ${BY_HAND}`,
    );
  return { kind: "push", count: m };
};

/**
 * One more run of red prefix `count`'s own, once (`Stack.probe.rerun`): its
 * dispatch, `how` saying why; then the wait for the new run to show, and a
 * stop when it never does.  Undefined once the new run has shown, whatever it
 * says, and while it was never dispatched because `queue` holds another
 * stack, which a dispatch would run instead, unless `elsewhere` says why the
 * queue stops for that.
 */
const runAgain = (
  v: View,
  count: number,
  how: { readonly unnamed?: true },
  elsewhere: string | undefined,
): Action | undefined => {
  const tip = v.prefixes[count - 1] ?? "";
  const rerun = v.stackAt(tip)?.probe?.rerun;
  if (rerun === undefined) {
    if (v.queueTip === tip) {
      const run = v.runOf(tip);
      return { kind: "rerun", count, ...how, ...(run === undefined ? {} : { run }) };
    }
    return elsewhere === undefined ? undefined : stop(v, tip, elsewhere);
  }
  // The new run hasn't shown while the red one is still the newest.
  if (v.runOf(tip) !== rerun.run) return undefined;
  if (v.now - rerun.at < NO_RUN_MS) return { kind: "wait", sha: tip };
  return stop(
    v,
    tip,
    `no new run of ${short(tip)} showed on queue after it was dispatched again (or the dispatch never reached Forgejo): ${BY_HAND}`,
  );
};

/**
 * The move for red prefix `count` when its record says nothing of its code
 * (`namesNoTest`): one more run of its own; then, with no verdict again,
 * the entry a file still running in both runs points at (`View.hung`), else,
 * when the two records differ, a hold that `go` lifts by running it again.
 * Undefined for any other red, and for two records that agree: a breakage
 * that repeats, which the search finds as any red's.
 */
const noVerdictRed = (v: View, count: number): Action | undefined => {
  const tip = v.prefixes[count - 1] ?? "";
  const st = v.stackAt(tip);
  const failures = st?.failed?.failures;
  if (failures === undefined || !namesNoTest(failures)) return undefined;
  const again = runAgain(
    v,
    count,
    { unnamed: true },
    `the run of ${short(tip)} said nothing of its code (cut short, or its runners lost), but queue holds another stack, so this one can't be run again: ${BY_HAND}`,
  );
  if (again !== undefined) return again;
  const first = st?.probe?.noVerdict?.failures;
  const before = first === undefined ? undefined : stillRunning(first);
  const after = stillRunning(failures);
  const files = [
    ...new Set(
      (after ?? [])
        .filter((x) => x.file !== "" && before?.some((y) => y.file === x.file) === true)
        .map((x) => x.file),
    ),
  ];
  const who = files.length === 0 ? undefined : v.hung(tip, files);
  if (who !== undefined)
    return {
      kind: "eject",
      count,
      id: who.id,
      blame: files,
      ...(who.through === true ? { through: true as const } : {}),
    };
  const key = (r: ReadonlyArray<{ job: string; file: string }> | undefined) =>
    r
      ?.map((x) => `${x.job}\0${x.file}`)
      .sort()
      .join("\n");
  if (before !== undefined && after !== undefined && key(before) === key(after)) return undefined;
  return {
    kind: "held",
    sha: tip,
    why: `${short(tip)} failed twice naming no failing test, cut short or its runners lost in different ways, so no branch is blamed (${st?.failed?.link ?? "its run on queue"}): see to CI, then pnpm land --go runs the stack again`,
  };
};

/**
 * The stop for red stack `sha`, whose failing tests fail on `next` itself, or
 * flake that often (`brokenOnNext`): every branch in turn would be ejected.
 */
const brokenStop = (v: View, sha: string, broken: string): Action =>
  stop(
    v,
    sha,
    `${short(sha)} failed in tests that fail on next itself, or flake that often, so every branch in turn would be ejected for them: ${broken}: fix or quarantine them (CONTRIBUTING.md, Tests) on a branch and land it with pnpm land <branch> --front, which tests it ahead of the waiting branches; or, if a branch of the stack breaks them after all, its owner takes it out with pnpm land --withdraw <branch>`,
  );

/**
 * The move for red stack `sha` that is none of the prefixes (`View.reds`),
 * judged as a red prefix is on what its record says: the one entry blame
 * names (`culprit`) is ejected, as its commit is the one that failed.
 * Undefined otherwise, and when its tests fail on `next` itself
 * (`brokenOnNext`): as a prefix it stopped the queue rather than blame
 * anyone, and a fix landed `--front` or a withdrawal, which ends that stop,
 * is what took it out of the prefixes.  What else a prefix's red does needs
 * the stack itself on `queue` or as prefixes (a run again, its tests run
 * alone on its tips, a halving), so its entries go into the stacks the
 * order makes now.
 */
const leftRed = (v: View, sha: string): Action | undefined => {
  if (v.brokenOnNext(sha) !== undefined) return undefined;
  const c = v.culprit(sha);
  if (c === undefined || c.aloneFirst === true) return undefined;
  return {
    kind: "eject",
    sha,
    id: c.id,
    blame: c.files,
    ...(c.through === true ? { through: true as const } : {}),
  };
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
  counts: p.controlOnly === true ? [] : (p.counts ?? probeRound(0, count, true)),
  file: p.file,
  ...(p.runner === "docker" ? {} : { runner: p.runner }),
  ...(p.base === undefined ? {} : { base: p.base }),
  ...(p.controlOnly === true ? { controlOnly: true as const } : {}),
  ...(p.runtime === undefined ? {} : { runtime: p.runtime }),
  ...(p.suite === undefined ? {} : { suite: p.suite }),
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
 * The prefixes the waiting entries of `entries` (the state's, in its order)
 * make on `next`, skipping each that won't replay on the ones before it and
 * each whose parent left the queue unlanded (`leftParent`); a skipped entry
 * waits for a later stack.
 * A stack takes up to `STACK_SIZE` entries, or `QUEUE_CODE_STACK_SIZE` once
 * it holds one that changes queue code (`queueCode`, `isQueueCode`): a
 * queue-code entry that would come after the fourth ends the stack before
 * it, and it and the entries behind it wait for a later stack.  So a stack
 * holding queue code has at most `QUEUE_CODE_STACK_SIZE` entries, and no
 * entry passes one ahead of it in `entries`.  An entry that makes the stack
 * too long for GitHub (`fits`) ends it the same way.  While a red stack is searched
 * with entries cleared from it (`searchOf`), they are made of its suspects
 * alone, in their order, the last being the red stack itself, whose red run
 * stands for theirs: what was cleared can't fail its tests.  When a suspect
 * won't stack without a cleared entry, they are made as with no search.
 */
export const stackOf = (
  next: string,
  entries: ReadonlyArray<Entry>,
  replay: (onto: string, e: Entry) => Replayed,
  queueCode: (e: Entry) => boolean,
  opts: {
    /** The entries this opening of the queue takes (`takes`); absent, every one. */
    readonly takes?: (e: Entry) => boolean;
    /** Whether GitHub tests a stack as long as the one ending at `tip`; one entry goes alone though it is longer. */
    readonly fits?: (tip: string) => boolean;
    /** Receives each parked entry that would replay to the commit it was parked on, which is skipped. */
    readonly skipped?: Array<Entry>;
    /** The search under way (`searchOf`): its red stack, and its suspects, the only entries taken. */
    readonly search?: {
      readonly red: Prefix;
      readonly suspects: ReadonlyArray<number>;
    };
  } = {},
): ReadonlyArray<Prefix> => {
  const search = opts.search;
  if (search !== undefined) {
    const { search: _, ...plain } = opts;
    const skipped: Array<Entry> = [];
    // Entries that left stay in, for `leftParent`; of the waiting, only suspects.
    const only = stackOf(
      next,
      entries.filter((e) => e.outcome !== undefined || search.suspects.includes(e.id)),
      replay,
      queueCode,
      { skipped },
    );
    if (only.length !== search.suspects.length)
      return stackOf(next, entries, replay, queueCode, plain);
    plain.skipped?.push(...skipped);
    return [...only.slice(0, -1), search.red];
  }
  const out: Array<Prefix> = [];
  let tip = next;
  const ids: Array<number> = [];
  const tips: Array<string> = [];
  const waiting = entries.filter((e) => e.outcome === undefined);
  let small = false;
  for (const e of waiting) {
    if (out.length === (small ? QUEUE_CODE_STACK_SIZE : STACK_SIZE)) break;
    if (opts.takes?.(e) === false) continue;
    // A branch joined `--after` another goes into a stack only behind the
    // parent's waiting entry, or once the parent has landed: it carries the
    // parent's commits, which it must not land by itself.
    if (e.after !== undefined) {
      const parent = waiting.find((w) => w.branch === e.after);
      if (parent !== undefined && !ids.includes(parent.id)) continue;
      if (leftParent(entries, e) !== undefined) continue;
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
    if (out.length > 0 && opts.fits?.(r.sha) === false) break;
    if (!small && queueCode(e)) {
      if (out.length >= QUEUE_CODE_STACK_SIZE) break;
      small = true;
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
  /** Whether commit `sha` holds commit `ancestor`. */
  readonly holds: (ancestor: string, sha: string) => boolean;
}

/** A state change: the new state and the lines of its commit message. */
export interface Changed {
  readonly state: State;
  readonly lines: ReadonlyArray<string>;
}

const short = (sha: string): string => sha.slice(0, 10);

/**
 * The newest of `entries` that `which` holds for: the one last given an id.
 * Not the last in the list, which keeps waiting entries ahead of those that
 * left (`behind`), so a branch's older entry may come after its newer one.
 */
export const newest = (
  entries: ReadonlyArray<Entry>,
  which: (e: Entry) => boolean,
): Entry | undefined =>
  entries.reduce<Entry | undefined>(
    (n, e) => (which(e) && (n === undefined || e.id > n.id) ? e : n),
    undefined,
  );

/**
 * The one test of whether entry `e` is held for its parent: the newest entry
 * of the branch `e` joined `--after`, when it left the queue without landing
 * (ejected, in conflict with `next` or withdrawn).  A held entry waits in no
 * stack and gets no check of its own against `next`, as its range carries
 * the parent's commits, until that branch joins again; then it goes right
 * behind the parent's new entry (`join`), unless that entry no longer holds
 * the commit it was built on (`settle`).  Undefined for an entry joined after
 * no branch, or after one whose newest entry waits, landed, or found its
 * changes on `next`.  The state keeps that entry while `e` waits (store.ts,
 * `pruned`).
 */
export const leftParent = (entries: ReadonlyArray<Entry>, e: Entry): Entry | undefined => {
  if (e.after === undefined) return undefined;
  const p = newest(entries, (x) => x.branch === e.after);
  const kind = p?.outcome?.kind;
  return kind === "ejected" || kind === "conflict" || kind === "withdrawn" ? p : undefined;
};

/**
 * Whether stack `st`'s run can still land its entries: it hasn't failed; or
 * it has, and its run of its own after the red (`Stack.probe.rerun`) hasn't
 * shown yet; or the search that runs its failing test alone on its tips
 * (`Stack.probe`) may still lead to that run.  `decide` dispatches it only
 * on the tip `queue` holds, and never pushes a red tip again, so the search
 * may lead to it while every entry of the stack still waits (the one it
 * names leaves) and no stack was pushed after it: the queue pushes another
 * once the search has ended with no run of the stack's own to come (it
 * stopped, or the waiting entries make other prefixes).  Until the queue's
 * next move reads its runs, one that has ended counts as going.  A lone
 * entry's probe runs on next's tip alone, with no tips: it tells whether
 * next is red and leads to no run of its own.  A red stack past that lands
 * nothing, and needs none of its entries
 * kept: the search that follows it isn't stored, but made again from the
 * prefixes the waiting entries make, so one taken out just makes new ones.
 */
const canLand = (s: State, st: Stack): boolean => {
  if (st.failed === undefined) return true;
  if (st.probe === undefined) return false;
  if (st.probe.rerun !== undefined) return st.failed.run === st.probe.rerun.run;
  if (st.probe.tips.length === 0) return false;
  const pushed = st.pushed ?? -1;
  return (
    st.ids.every((id) => s.entries.some((e) => e.id === id && e.outcome === undefined)) &&
    !s.stacks.some((x) => x.pushed !== undefined && x.pushed > pushed)
  );
};

/**
 * Whether entry `id` is pinned: in a stack whose run can still land it
 * (`canLand`).  It then lands or is ejected with that stack, whoever waits
 * on it, so it can't be moved to go first or withdrawn (unless the queue is
 * stopped, `withdraw`), and a red real-tool check doesn't withdraw it
 * (`toolsVerdict`); an entry only red stacks hold can be.
 */
export const pinned = (s: State, id: number): boolean =>
  s.stacks.some((st) => canLand(s, st) && st.ids.includes(id));

/**
 * Whether entry `id` is in any stack the state keeps, a red one included,
 * pinned or not: a stack's record names its entries by id, so such an entry
 * takes a newer commit only under a new id (`renew`), and a queue run has
 * tested its commit, on Windows too.
 */
export const staked = (s: State, id: number): boolean => s.stacks.some((st) => st.ids.includes(id));

/**
 * `e`, or, when it was landed `--after` a parent one of whose landed entries
 * holds the commit it was built on, `e` with its range starting at that
 * commit and no parent left (`settle`), logged in `lines`.
 */
const freed = (
  entries: ReadonlyArray<Entry>,
  e: Entry,
  landed: (x: Entry) => boolean,
  f: Pick<Facts, "holds">,
  lines: Array<string>,
): Entry => {
  const { after, on } = e;
  if (after === undefined || on === undefined) return e;
  if (!entries.some((x) => x.branch === after && landed(x) && f.holds(on, x.vetted))) return e;
  const { after: _after, on: _on, newer, ...rest } = e;
  lines.push(`${e.branch} goes on alone from ${short(on)}, which ${after} landed`);
  return {
    ...rest,
    base: on,
    ...(newer === undefined
      ? {}
      : {
          newer:
            f.holds(on, newer.vetted) && !f.holds(on, newer.base) ? { ...newer, base: on } : newer,
        }),
  };
};

/**
 * Records how each waiting entry left the queue, as `next` and the process
 * table now show it.  In a stack that is on `next`: landed.  Conflicting with
 * `next` alone: ejected with 4.  Empty on `next`: its changes were there.
 * An entry held for its parent stays, unchecked (`leftParent`); one whose
 * parent's waiting entry holds neither at its commit nor at its newer one
 * the parent commit the entry was built on (`Entry.on`), as after the parent
 * was rewritten and joined again, is ejected with 8: it carries the parent's
 * old commits, so it is to be rebased on the parent and landed again.
 * Once an entry of the parent that holds that commit has landed, now or
 * before, a waiting entry that isn't landing now is the parent's no more
 * (`Entry.after`): its range
 * starts at that commit, so it carries only its own commits, whatever
 * commits the parent joins with later, as after a `--keep` landing.
 * A gone driver is forgotten; an entry whose caller is gone stays, for
 * `pnpm land <branch>` or whoever moves the queue to land.
 */
export const settle = (s: State, f: Facts): Changed => {
  const lines: Array<string> = [];
  const landedNow = new Set(s.stacks.filter((st) => f.onNext(st.sha)).flatMap((st) => st.ids));
  const landed = (x: Entry) => x.outcome?.kind === "landed" || landedNow.has(x.id);
  const entries = s.entries.map((waiting): Entry => {
    if (waiting.outcome !== undefined) return waiting;
    const e = landedNow.has(waiting.id) ? waiting : freed(s.entries, waiting, landed, f, lines);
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
      if (leftParent(s.entries, e) !== undefined) return undefined;
      const parent =
        e.after === undefined ? undefined : newest(s.entries, (x) => x.branch === e.after);
      const on = e.on;
      if (
        on !== undefined &&
        parent !== undefined &&
        parent.outcome === undefined &&
        !f.holds(on, parent.vetted) &&
        (parent.newer === undefined || !f.holds(on, parent.newer.vetted))
      )
        return {
          kind: "ejected",
          at: f.now,
          sha: "",
          link: "",
          failures: [],
          flake: false,
          rewritten: { parent: parent.branch, at: parent.newer?.vetted ?? parent.vetted, on },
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
 * entry waits or is tested, but those held for their parent, which no stack
 * takes (`leftParent`), and nothing stops the queue.  A red of such a
 * stack ejects only that branch.  Any stack the state still keeps, such as
 * the last one pushed, then holds only entries that left the queue, each
 * once its stack's run ended or before any run, so no stack's run holds the
 * branch back.
 */
export const idleQueue = (s: State): boolean =>
  s.entries.every((e) => e.outcome !== undefined || leftParent(s.entries, e) !== undefined) &&
  s.starting.length === 0 &&
  s.stopped === undefined &&
  s.group === undefined;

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
 * Waiting entry `id` withdrawn, with its cause, unless it is pinned
 * (`pinned`) or not waiting: the rule of a driver whose moves keep breaking
 * with the entry first in line, and of `land --withdraw` while the queue
 * isn't stopped (`withdraw`).  Nothing changes otherwise.
 */
export const withdrawUnstaked = (
  s: State,
  id: number,
  now: number,
  by: "request" | "broken",
  /** For "broken", the error its moves kept hitting (`Outcome`'s `why`). */
  why?: string,
): Changed => {
  const e = s.entries.find((y) => y.id === id && y.outcome === undefined);
  if (e === undefined || pinned(s, id)) return { state: s, lines: [] };
  return withdrawn(s, e, now, by, why);
};

/** Whether two records name one process. */
const sameCaller = (a: Caller, b: Caller): boolean =>
  a.host === b.host && a.pid === b.pid && a.start === b.start;

/** What a real-tool check found: a verdict its entry notes, or a red, by its run's link. */
export type ToolsFound =
  | { readonly tools: NonNullable<Entry["tools"]> }
  | { readonly failed: string };

/** Where a commit whose real-tool check runs is (`checkedAt`). */
export type CheckedAt =
  /** It waits, and no stack that can still land it holds it: the check judges it. */
  | { readonly at: "waits"; readonly entry: Entry }
  /** A stack that can still land it holds it: that stack's run judges it. */
  | { readonly at: "stacked"; readonly entry: Entry }
  /** Out of the queue, for a red of its own check. */
  | { readonly at: "refused" }
  /** Landed, withdrawn, ejected, replaced by a newer commit, or another landing's now, which checks it as it was told to. */
  | { readonly at: "gone" };

/**
 * Where `branch`'s commit `vetted`, whose check the landing `caller` runs, is.
 * A commit that waits to take the place of one in a stack (`Entry.newer`)
 * waits, whatever holds the older one.
 */
export const checkedAt = (s: State, branch: string, vetted: string, caller: Caller): CheckedAt => {
  const e = s.entries.find(
    (x) =>
      x.branch === branch &&
      x.outcome === undefined &&
      (x.vetted === vetted || x.newer?.vetted === vetted),
  );
  if (e !== undefined)
    return !sameCaller(e.caller, caller)
      ? { at: "gone" }
      : e.vetted === vetted && pinned(s, e.id)
        ? { at: "stacked", entry: e }
        : { at: "waits", entry: e };
  const left = newest(s.entries, (x) => x.branch === branch);
  return left?.vetted === vetted &&
    left.outcome?.kind === "withdrawn" &&
    left.outcome.by === "check"
    ? { at: "refused" }
    : { at: "gone" };
};

/**
 * What the real-tool check of `branch`'s commit `vetted`, which its landing
 * `caller` ran beside the queue, does to its entry.  A verdict that isn't a red
 * is noted on it (`Entry.tools`).  A red (`failed`, its run's link) withdraws
 * an entry that waits, as its stack's run would fail in the same tests, so the
 * entries behind it (`leftParent`) go once the branch joins again; of a commit
 * that waits to take a stacked one's place, only that commit is given up.
 * Anywhere else a red changes nothing.  `at` says where the commit was, or
 * `refused` when a red took it out, now or before.
 */
export const toolsVerdict = (
  s: State,
  branch: string,
  vetted: string,
  caller: Caller,
  now: number,
  v: ToolsFound,
): Changed & { readonly at: CheckedAt["at"] } => {
  const place = checkedAt(s, branch, vetted, caller);
  const same = { state: s, lines: [], at: place.at };
  if (place.at === "refused" || place.at === "gone") return same;
  const e = place.entry;
  const put = (to: Entry): State => ({
    ...s,
    entries: s.entries.map((x) => (x === e ? to : x)),
  });
  if ("tools" in v)
    return e.vetted === vetted ? { ...same, state: put({ ...e, tools: v.tools }) } : same;
  if (place.at === "stacked") return same;
  if (e.vetted === vetted) return { ...withdrawn(s, e, now, "check", v.failed), at: "refused" };
  const { newer: _newer, ...rest } = e;
  return {
    state: put(rest),
    lines: [
      `${branch}'s ${short(vetted)} takes no one's place: its real-tool tests failed: ${v.failed}`,
    ],
    at: "refused",
  };
};

const withdrawn = (
  s: State,
  e: Entry,
  now: number,
  by: "request" | "broken" | "check",
  why?: string,
): Changed => {
  const outcome: Outcome = {
    kind: "withdrawn",
    at: now,
    by,
    ...(why === undefined ? {} : { why }),
  };
  return {
    state: { ...s, entries: s.entries.map((y) => (y === e ? { ...y, outcome } : y)) },
    lines: [outcomeLine(e, outcome)],
  };
};

/**
 * `land --withdraw <branch>`: the record of a landing waiting for its own
 * run (legacy) is removed, and the waiting entry too unless it is pinned
 * (`pinned`), as its stack lands or ejects it.  An entry only red stacks
 * hold is withdrawn too, and so is a pinned one while the queue is stopped,
 * which lands no stack until it moves again: a branch its owner knows causes
 * the stop leaves without a quarantine.  Either way the stacks the others
 * make next are new, as `stackOf` takes only waiting entries; the stacks
 * that held it keep its id, which `blame` reads to tell who their failing
 * tests point at.  `what` says what happened; `refused` when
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
  const inStack = e !== undefined && pinned(s, e.id) && !stopped;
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
            : staked(s, e.id)
              ? `withdrew ${branch}'s entry from the queue: the red stacks that held it land nothing, and the others are tested without it in new stacks`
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

/** What an entry ejected for its parent's rewrite (`Outcome`'s `rewritten`) is told to do. */
export const rebaseOn = (
  branch: string,
  r: { readonly parent: string; readonly at: string; readonly on: string },
): string =>
  `its parent ${r.parent} joined the queue again at ${short(r.at)}, which doesn't hold ${short(r.on)}, the commit of ${r.parent} ${branch} was built on: rebase ${branch} on ${r.parent}, push it and land it again with --after ${r.parent}`;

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
      if (o.rewritten !== undefined)
        return `ejected ${e.branch} (8): ${rebaseOn(e.branch, o.rewritten)}`;
      if (o.alone === true && o.blame !== undefined)
        return `ejected ${e.branch} (8): stack ${short(o.sha)} failed in ${o.blame.join(", ")}, whose failing test fails alone on ${e.branch}'s tip and passes alone on the tip before it, so ${e.branch} is ejected on blame without a search: ${o.link}`;
      return o.blame === undefined
        ? `ejected ${e.branch} (8): stack ${short(o.sha)} failed${o.flake ? ", maybe a flake" : ""}: ${o.link}`
        : `ejected ${e.branch} (8): stack ${short(o.sha)} ${redIn(o.failures, o.blame)}, which ${o.through === true ? `only ${e.branch}'s changes reach, through what they import, of its entries` : `only ${e.branch} changed of its entries`}, so ${e.branch} is ejected on blame without a search: ${o.link}`;
    case "withdrawn":
      return o.by === "broken"
        ? `withdrawn ${e.branch}: its moves kept breaking${o.why === undefined ? "" : `: ${o.why}`}`
        : o.by === "check"
          ? `withdrawn ${e.branch}: its real-tool tests failed${o.why === undefined ? "" : `: ${o.why}`}`
          : `withdrawn ${e.branch} by land --withdraw`;
  }
};

/** Whether a line of the state's log says how an entry left the queue. */
export const isOutcomeLine = (line: string): boolean =>
  /^(landed|on next|conflict|ejected|withdrawn) /.test(line);

/**
 * Test files a failed job's record names (`FAIL [project] <file> > <test>`,
 * as Vitest prints it: the project as `|name|`, or, in colour, as a badge
 * whose colour the record drops, which leaves the bare name, spaces and all).
 */
export const failingFiles = (failures: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    failures.flatMap((l) => {
      const m = /^\s*FAIL\s.*?(\S+\.test\.[cm]?[jt]sx?)(?=\s|$)/.exec(l);
      return m?.[1] === undefined ? [] : [m[1]];
    }),
  ),
];

/**
 * Whether a red run's record (`failingFiles`' `failures`) is one of the two
 * shapes that say nothing of the code it ran: no job recorded a failure (an
 * outage: its jobs failed or ended with their runners lost, before
 * ci-gate.ts's `report` step), or every line it holds is a cut-short line
 * (ci-gate.ts, `cutShort`: a test run stopped at its step's limit, or
 * killed).  Any other red, a typecheck, lint or unreadable log's included,
 * is judged by what it names.  The one place that tells the two apart.
 */
export const namesNoTest = (failures: ReadonlyArray<string>): boolean => {
  if (failures.length === 0) return true;
  const lines = failures
    .filter((l) => /^\s/.test(l))
    .map((l) => l.trim())
    .filter((l) => l !== "");
  return lines.length > 0 && lines.every((l) => l.startsWith(CUT_SHORT));
};

const RUNNING = /^\S+ \([\d.]+ min\)$/;

/**
 * The files a record that names no test (`namesNoTest`) says each job was
 * still running when cut short, a hang among them; a job that was running
 * none has one with `file` empty.  Undefined for an outage's record, and for
 * one whose list doesn't end whole, as ci-gate.ts cuts a long one to fit its
 * status (`…`): it names no file for certain.
 */
const stillRunning = (
  failures: ReadonlyArray<string>,
): ReadonlyArray<{ readonly job: string; readonly file: string }> | undefined => {
  if (!namesNoTest(failures)) return undefined;
  const out: Array<{ job: string; file: string }> = [];
  let job = "";
  for (const l of failures) {
    if (!/^\s/.test(l)) {
      job = l.replace(/ failed:?\s*$/, "").trim();
      continue;
    }
    const t = l.trim();
    if (!t.startsWith(CUT_SHORT)) continue;
    const at = t.indexOf(STILL_RUNNING);
    if (at < 0) {
      if (!t.endsWith("no file was running")) return undefined;
      out.push({ job, file: "" });
      continue;
    }
    const items = t.slice(at + STILL_RUNNING.length).split(", ");
    if (!items.every((x) => RUNNING.test(x))) return undefined;
    for (const x of items) out.push({ job, file: x.slice(0, x.indexOf(" (")) });
  }
  return out.length === 0 ? undefined : out;
};

/** How a red stack failed in `files`, for a line that blames them: failing them, or cut short twice while running them (`View.hung`). */
export const redIn = (failures: ReadonlyArray<string>, files: ReadonlyArray<string>): string =>
  stillRunning(failures) !== undefined
    ? `was cut short twice, naming no failing test, with ${files.join(", ")} still running both times`
    : `failed in ${files.join(", ")}`;

/**
 * What a failed job's record says of each failing test, for a person to read
 * before any log: `<job>: <file> > <test>: <first line of its error>`; for a
 * test run cut short (killed or crashed), the record's own line, which says
 * when and which files were still running.  The error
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
    if (l.trimStart().startsWith(CUT_SHORT)) {
      open = undefined;
      found.set(`${job}\0${l.trim()}`, { head: `${job}: ${l.trim()}` });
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

/** Whether a red run's record was cut to its status's size, so it may lack a failing test. */
export const truncated = (failures: ReadonlyArray<string>): boolean =>
  failures.some((l) => l.trimEnd().endsWith("…"));

/**
 * Each failing test a failed job's record names, as `<file> > <test>` (a line
 * that names a file and no test gives the file alone), once each.
 */
export const failingTests = (failures: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    failures.flatMap((l) => {
      const m = /^\s*FAIL\s.*?(\S+\.test\.[cm]?[jt]sx?)(\s+>\s+.*\S)?\s*$/.exec(l);
      return m?.[1] === undefined
        ? []
        : [`${m[1]}${m[2] === undefined ? "" : ` > ${m[2].replace(/^\s*>\s+/, "")}`}`];
    }),
  ),
];

/**
 * The kind of runner a test failed on, from the gate jobs that reported it:
 * the Windows suite's own when it did, else the Windows journeys' kind when
 * another Windows job did, else Linux's.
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

/** Each job of a red run's record (`probeRunner`'s `failures`) with its lines. */
const jobLines = (
  failures: ReadonlyArray<string>,
): ReadonlyArray<{ readonly name: string; readonly lines: ReadonlyArray<string> }> => {
  const jobs: Array<{ name: string; lines: Array<string> }> = [];
  for (const l of failures) {
    if (!/^\s/.test(l)) jobs.push({ name: l.replace(/ failed:?\s*$/, "").trim(), lines: [] });
    else jobs.at(-1)?.lines.push(l);
  }
  // A job that failed only for a log whose tests it couldn't read found no test failing.
  return jobs.filter((j) => j.lines[0]?.trim() !== HEADROOM_FAILED);
};

/** The gate jobs of `failures` (`probeRunner`'s record) whose failing tests include `file`. */
const jobsFailing = (failures: ReadonlyArray<string>, file: string): ReadonlyArray<string> =>
  jobLines(failures)
    .filter((j) => failingFiles(j.lines).includes(file))
    .map((j) => j.name);

/**
 * How a run alone of a red run's failing test files sets up their run, as the
 * gate's own step ran them (check.yml), so a failure only that setup makes
 * fails next's tip too and is read as next's (`probed`):
 * `runtime` Electron, as Windows runs the black-box suite's daemon; `suite`
 * when only the jobs that run the suite's step (the suites' and the `screens`
 * jobs) failed them, whose step has no real tools set up and no virtual
 * display (manual.yml's `like`).
 */
export interface ProbeEnv {
  readonly runtime?: "electron";
  readonly suite?: true;
}

const SUITE_JOBS: ReadonlyArray<string> = [
  "linux suite",
  "windows suite",
  "linux screens",
  "linux screens 2",
];

/**
 * What `files`, run alone on `runner`'s kind, are run with (`ProbeEnv`), from
 * `failures`.  One run takes one setup: files the journeys' jobs failed too
 * run with the real tools set up.
 */
export const probeEnv = (
  failures: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
  runner: Runner,
): ProbeEnv => {
  const jobs = jobLines(failures).filter((j) =>
    failingFiles(j.lines).some((f) => files.includes(f)),
  );
  return {
    ...(runner !== "docker" ? { runtime: "electron" as const } : {}),
    ...(jobs.length > 0 && jobs.every((j) => SUITE_JOBS.includes(j.name))
      ? { suite: true as const }
      : {}),
  };
};

/**
 * Whether a red blamed on one entry (`suspectsOf`) runs its failing test
 * files alone on its tips and on next's before that entry is ejected: each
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

const REFUSED_WHERE = [
  "in process",
  "real tools on Linux",
  "quarantine lift on Linux",
  "quarantine lift on Windows",
  "rejoin repeats on Linux",
  "rejoin repeats on Windows",
] as const;

/** Where a refused join's failing tests ran. */
export type RefusedWhere = (typeof REFUSED_WHERE)[number];

// A line `refusedLines` writes, of any `RefusedWhere`.
const REFUSED_LINE = new RegExp(
  `^join refused (\\S+) at \\w+: (?:${REFUSED_WHERE.map((w) =>
    w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("|")}): (.+)$`,
);

const NO_TEST = "no failing test named";

/**
 * The lines the queue's log keeps of a join `pnpm land` refused, or a branch
 * its check took out of the queue, because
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
 * What the log's lines say of joins refused for a failed check: for
 * each failing test, the branches whose join's check it failed, those with
 * two or more first (`--status` says to triage them), then by name.  A line
 * that named no test counts for none.
 */
export const refusalsOf = (
  lines: ReadonlyArray<string>,
): ReadonlyArray<{ readonly test: string; readonly branches: ReadonlyArray<string> }> => {
  const by = new Map<string, Set<string>>();
  for (const l of lines) {
    const m = REFUSED_LINE.exec(l);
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
 * The red stacks `decide` judges besides the prefixes (`View.reds`): each
 * recorded red stack of `s` that is none of `prefixes`, holds an entry
 * still waiting, and is built on the current `next` (`onNext`).  Its
 * blame stands only while `next` stays an ancestor of it: once `next`
 * moves, its entries' changes meet a new `next`, and it is judged no more.
 */
export const leftReds = (
  s: State,
  prefixes: ReadonlyArray<string>,
  onNext: (sha: string) => boolean,
): ReadonlyArray<string> => {
  const waiting = new Set(s.entries.filter((e) => e.outcome === undefined).map((e) => e.id));
  return s.stacks
    .filter(
      (st) =>
        st.failed !== undefined &&
        !prefixes.includes(st.sha) &&
        st.ids.some((id) => waiting.has(id)) &&
        onNext(st.sha),
    )
    .map((st) => st.sha);
};

/** An entry a red stack's failing test files point at, and those files. */
export interface Suspect {
  readonly id: number;
  readonly files: ReadonlyArray<string>;
  /** Some of them import its changes rather than being among them (`Blame`'s `through`). */
  readonly through?: true;
}

/**
 * The entries a red stack's failing tests point at, in the files' order:
 * every failing test file is changed or reached by exactly one entry of it
 * (`suspects`), and each such entry is ejected on blame, one move after the
 * other, so a stack of many entries with two broken ones takes one more run
 * rather than two.  None when a file points at no entry or at several, or no
 * test file failed: those keep the search.  None either when, of several
 * entries, one's changes reach a file that points at another (`reaches`, or a
 * file blamed `through` its imports): that one alone may have broken both.
 */
export const suspectsOf = (
  blames: ReadonlyArray<Blame>,
  reaches: (id: number, file: string) => boolean = () => false,
): ReadonlyArray<Suspect> => {
  const found = new Map<number, Suspect>();
  for (const b of blames) {
    const [id, ...rest] = b.kind === "suspects" ? b.ids : [];
    if (b.kind !== "suspects" || id === undefined || rest.length > 0) return [];
    const was = found.get(id);
    found.set(id, {
      id,
      files: [...(was?.files ?? []), b.file],
      ...(was?.through === true || b.through === true ? { through: true as const } : {}),
    });
  }
  const all = [...found.values()];
  const shared = all.some(
    (s) =>
      s.through === true || all.some((o) => o !== s && o.files.some((file) => reaches(s.id, file))),
  );
  return all.length > 1 && shared ? [] : all;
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
 * log.  `blame` reads it back as long as `next` stays.  Given `reaches`,
 * whether an entry's changes can fail a test file (they change it, or it
 * reaches them), it also clears from the stack's search each entry that
 * reaches none of its failing test files (`Stack.cleared`), when that
 * leaves two suspects or more: one alone is blame's or a run alone's to
 * name.  None is cleared when the failures name no test file, and an
 * entry a suspect is joined `--after` stays, since the suspect goes into no
 * stack without it.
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
  reaches?: (id: number, file: string) => boolean,
): Changed => {
  const old = s.stacks.find((st) => st.sha === p.sha);
  // Once per stack, but for the run dispatched again (`probe.rerun`).
  if (
    old?.failed !== undefined &&
    (old.failed.run === failed.run ||
      (old.failed.run === undefined && old.probe?.rerun === undefined))
  )
    return { state: s, lines: [] };
  const files = failingFiles(failed.failures);
  const cleared =
    reaches === undefined || files.length === 0
      ? []
      : p.ids.filter((id) => files.every((f) => !reaches(id, f)));
  const entryOf = (id: number) => s.entries.find((e) => e.id === id);
  for (let kept = true; kept;) {
    const parents = new Set(
      p.ids.filter((id) => !cleared.includes(id)).map((id) => entryOf(id)?.after),
    );
    const stays = cleared.filter((id) => parents.has(entryOf(id)?.branch));
    for (const id of stays) cleared.splice(cleared.indexOf(id), 1);
    kept = stays.length > 0;
  }
  const clears = cleared.length > 0 && p.ids.length - cleared.length >= 2;
  const st: Stack = { ...old, ...p, failed, ...(clears ? { cleared } : {}) };
  return {
    state: { ...s, stacks: upsert(s.stacks, st) },
    lines: [
      `red ${short(p.sha)} (${names(s, p.ids)}): ${failed.link}`,
      ...lines,
      ...clearedLines(s, st),
    ],
  };
};

/**
 * The line that says which entries red stack `st` cleared from its search
 * (`noteRed`) and why, for the state's log and `land --status`; none when it
 * cleared none.
 */
export const clearedLines = (s: State, st: Stack): ReadonlyArray<string> => {
  const cleared = st.cleared ?? [];
  if (cleared.length === 0) return [];
  const one = cleared.length === 1;
  const files = failingFiles(st.failed?.failures ?? []).join(", ");
  return [
    `  cleared ${names(s, cleared)} from the search: no failing test file (${files}) is among ${one ? "its" : "their"} changes or reaches them, so ${one ? "it waits" : "they wait"} outside the search until it ends`,
  ];
};

/**
 * The search a red stack holds while it cleared entries from it
 * (`Stack.cleared`): that stack, and its suspects, its other entries, in
 * order.  It lasts while every suspect waits and the stack is built on the
 * `next` it was red on (`current`): once one lands or leaves, the queue's
 * prefixes, and what is known of them, are new; and a stop ends it
 * (`endSearch`).  While it lasts, only suspects are stacked: cleared entries
 * and every entry that joins meanwhile, one asked to go first included,
 * wait for it to end.  The newest such stack's, when several qualify.
 */
export const searchOf = (
  s: State,
  current: (sha: string) => boolean,
): { readonly red: Prefix; readonly suspects: ReadonlyArray<number> } | undefined => {
  const waiting = new Set(s.entries.filter((e) => e.outcome === undefined).map((e) => e.id));
  for (const st of s.stacks.toReversed()) {
    const cleared = st.cleared;
    if (cleared === undefined || st.failed === undefined) continue;
    const suspects = st.ids.filter((id) => !cleared.includes(id));
    if (suspects.every((id) => waiting.has(id)) && current(st.sha))
      return { red: { sha: st.sha, ids: st.ids, tips: st.tips }, suspects };
  }
  return undefined;
};

/**
 * Ends the search of red stack `sha` (`searchOf`): its cleared entries take
 * their places in the stacks again, in the queue's own order.  For a stop,
 * whose way out, a fix landed `--front`, a search made of suspects alone
 * would never stack.
 */
export const endSearch = (s: State, sha: string): Changed => {
  const st = s.stacks.find((x) => x.sha === sha);
  if (st?.cleared === undefined) return { state: s, lines: [] };
  const { cleared, ...rest } = st;
  return {
    state: { ...s, stacks: upsert(s.stacks, rest) },
    lines: [
      `the search of ${short(sha)} ends as the queue stops: ${names(s, cleared)} ${cleared.length === 1 ? "takes its place" : "take their places"} in the stacks again`,
    ],
  };
};

/**
 * The entry a run alone names when prefix `count`'s tip is the first to
 * fail it (`probed`'s `found`): the entry that tip adds.  When the prefixes
 * are a search's (`stackOf`, their last being its red stack `search.red`),
 * that is the red stack's last suspect, never an entry cleared from it.
 */
export const foundBy = (
  prefixes: ReadonlyArray<Prefix>,
  count: number,
  search: { readonly red: Prefix; readonly suspects: ReadonlyArray<number> } | undefined,
): number | undefined => {
  const p = prefixes[count - 1];
  return search !== undefined && p?.sha === search.red.sha
    ? p.ids.filter((id) => search.suspects.includes(id)).at(-1)
    : p?.ids.at(-1);
};

/**
 * Moves the entries that joined to go first (`front`) ahead of every other
 * waiting entry, in join order (their order in the list): one that joined
 * later goes behind those that joined before it, which keep their place.
 * They keep the mark until they land or leave the queue, whatever becomes
 * of their caller, a stack they were in, or the commit they wait with.
 * The log names each entry that passes another; with nothing to pass, the
 * state is unchanged and the log says nothing.
 * The caller does so only while no stack's run is under way, so a run that
 * may still pass lands its stack first, and when `mayGoAhead`.
 */
export const ahead = (s: State): Changed => {
  const front = s.entries.filter((e) => e.outcome === undefined && e.front === true);
  const lines = front.flatMap((e) => {
    const passed = s.entries
      .slice(0, s.entries.indexOf(e))
      .filter((x) => x.outcome === undefined && x.front !== true);
    return passed.length === 0
      ? []
      : [`front ${e.branch}: ahead of ${passed.map((x) => x.branch).join(", ")}`];
  });
  if (lines.length === 0) return { state: s, lines };
  const rest = s.entries.filter((e) => !front.includes(e));
  // Some entry was passed, so one waits outside `front`.
  const at = rest.findIndex((e) => e.outcome === undefined);
  return {
    state: {
      ...s,
      entries: [...rest.slice(0, at), ...front, ...rest.slice(at)],
    },
    lines,
  };
};

/**
 * The waiting entries of the stack last pushed to `queue`, in its order,
 * while its run can still land them (`canLand`), a parked one aside: they go
 * first, so a run going or passed, or a red one whose failing test's run
 * alone or run of its own may still clear it, is always the run of a
 * prefix, and lands its stack whatever joined, went first or took a newer
 * commit ahead of them meanwhile.  None once it can't, or while the queue
 * is stopped, so the search, a stop, or entries asked to go first decide
 * the order again: while the queue is stopped no stack keeps its entries
 * first, so a fix landed `--front` goes first.
 */
const held = (s: State, waiting: ReadonlyArray<Entry>): ReadonlyArray<Entry> => {
  const last = s.stacks
    .filter((st) => st.pushed !== undefined && waiting.some((e) => st.ids.includes(e.id)))
    .reduce<Stack | undefined>(
      (n, st) => ((n?.pushed ?? -1) < (st.pushed ?? 0) ? st : n),
      undefined,
    );
  if (last === undefined || s.stopped !== undefined || !canLand(s, last)) return [];
  return last.ids.flatMap((id) => {
    const e = waiting.find((w) => w.id === id);
    return e === undefined || e.parked !== undefined ? [] : [e];
  });
};

/**
 * The state's entries in the order stacks are made of them (`stackOf`):
 * the waiting ones of the stack last pushed, while its run can still land
 * them (`held`), then the rest in the state's order.
 */
export const stackOrder = (s: State): ReadonlyArray<Entry> => {
  const first = held(
    s,
    s.entries.filter((e) => e.outcome === undefined),
  );
  return [...first, ...s.entries.filter((e) => !first.includes(e))];
};

/**
 * The waiting entries in about the order stacks take them: first those
 * `stackOrder` puts first (`held`); then those asked to go first (`front`),
 * which `ahead` moves before the rest at the next point it may; then the
 * rest, in join order.  About: an entry that conflicts with one ahead of it,
 * or one joined `--after` a parent still behind it, waits for that one
 * (`stackOf`).
 */
export const lineup = (s: State): ReadonlyArray<Entry> => {
  const waiting = s.entries.filter((e) => e.outcome === undefined);
  const inStack = held(s, waiting);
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
 * other stack, including one an older `land.ts` ran a slow test alone for
 * (`probe.confirm`) and one run again for naming no failing test (`noVerdict`).
 */
export const flakeLines = (old: Stack | undefined, link: string): ReadonlyArray<string> => {
  const probe = old?.probe;
  const failed = old?.failed;
  if (
    probe === undefined ||
    probe.rerun === undefined ||
    probe.confirm === true ||
    probe.noVerdict !== undefined
  )
    return [];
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
  return { kind: "start", file, runner, ...probeEnv(failures, files, runner) };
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
  if (action.kind !== "stop" && action.kind !== "held" && s.stopped !== undefined) {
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
      // With no verdict, no test ran alone: the probe records the rerun and the red's record alone.
      const probe =
        old?.probe ??
        (action.unnamed === true
          ? { file: "", at: now, tips: [], noVerdict: { failures: old?.failed?.failures ?? [] } }
          : undefined);
      if (pr === undefined || probe === undefined || probe.rerun !== undefined) break;
      lines.push(
        `run ${short(pr.sha)} (${names(s, pr.ids)}) again: ${
          action.unnamed === true
            ? "its red run named no failing test (cut short, or its runners lost), so it says nothing of any branch"
            : `the failing test of ${fileList(probe.file)} passed alone on its stack's own tip, so no entry breaks it and its red run may have been a flake`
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
              ...probe,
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
      if (pr === undefined) break;
      const files = fileList(action.file);
      const on = action.runner === undefined ? "" : ` on ${action.runner}`;
      // An older land.ts's run alone of a slow test (`probe.confirm`), or a
      // run again for no verdict, is over when a search starts: the search's
      // record takes its place.
      if (
        old?.probe !== undefined &&
        old.probe.confirm !== true &&
        old.probe.noVerdict === undefined
      ) {
        const search = old.probe;
        const asked = search.asked ?? search.tips.map((_, i) => i + 1);
        const more = action.counts.filter((n) => !asked.includes(n));
        if (more.length === 0) break;
        lines.push(
          `run ${files} alone${on} on ${more.length} more of the ${action.count} tips of ${short(pr.sha)}'s stack, between the last to pass it and the first to fail it`,
        );
        return {
          state: {
            ...base,
            stacks: upsert(base.stacks, {
              ...old,
              ...pr,
              probe: {
                ...search,
                asked: [...asked, ...more].toSorted((a, b) => a - b),
                round: { at: now, runs: more.length },
              },
            }),
          },
          lines,
        };
      }
      lines.push(
        action.controlOnly === true && action.base !== undefined
          ? `run ${files} alone${on} on next's tip ${short(action.base)}, to tell whether next itself is red, as no entry of ${short(pr.sha)}'s stack (${names(s, pr.ids)}) changed ${action.file.includes("\n") ? "them" : "it"}`
          : `run ${files} alone${on} on ${action.counts.length === action.count ? `each of the ${action.count}` : `${action.counts.length} of the ${action.count}`} tips of ${short(pr.sha)}'s stack (${names(s, pr.ids)})${action.base === undefined ? "" : ` and on next's tip ${short(action.base)}`}, to find the entry that breaks it`,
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
                action.controlOnly === true
                  ? []
                  : prefixes.slice(0, action.count).map((x) => x.sha),
              asked: action.counts,
              ...(action.base === undefined ? {} : { base: action.base }),
              ...(action.runner === undefined ? {} : { runner: action.runner }),
            },
          }),
        },
        lines,
      };
    }
    case "eject": {
      const pr = action.sha === undefined ? p(action.count ?? 1) : at(action.sha);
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
    case "held":
      return hold(s, action.why, now, action.sha);
    case "idle": {
      // The group the queue was opened for has landed or left it.
      if (base.group === undefined) break;
      const held = hold(ungrouped(base), base.group.why, now);
      return { state: held.state, lines: [...lines, ...held.lines] };
    }
    case "parked":
      break;
  }
  return { state: base, lines };
};

/**
 * Whether the stacks take waiting entry `e`: any, but while the queue is open
 * for a group (`openGroup`) only its entries, and one asked to go first
 * (`front`), which comes to fix what stops them.
 */
export const takes = (s: State, e: Entry): boolean =>
  s.group === undefined || e.front === true || s.group.ids.includes(e.id);

/** `s` with entry `id` in the group of the entry `was`, whose place it takes. */
const inPlaceOf = (s: State, was: number, id: number): State =>
  s.group?.ids.includes(was) === true
    ? { ...s, group: { ...s.group, ids: [...s.group.ids, id] } }
    : s;

/**
 * Opens a held queue for one group (`land --group`): the entries that wait
 * now, or `branch`'s alone, with those it joined `--after`.  They go into
 * stacks as usual; a branch that joins later waits, and once the group has
 * left the queue it is held again for the reason it was held.  Refused, with
 * why, when the queue isn't held or nothing it names waits.
 */
export const openGroup = (
  s: State,
  branch: string | undefined,
): Changed & { readonly refused?: string } => {
  const no = (refused: string) => ({ state: s, lines: [], refused });
  if (s.stopped?.held !== true)
    return no(
      s.group === undefined
        ? "the queue isn't held, so every waiting branch goes already"
        : "the queue is open for a group already: wait until it is held again, or pnpm land --stop it first",
    );
  const waiting = s.entries.filter((e) => e.outcome === undefined);
  const group: Array<Entry> = [];
  if (branch === undefined) group.push(...waiting);
  else
    for (let b: string | undefined = branch; b !== undefined; b = group.at(-1)?.after) {
      const e = waiting.find((w) => w.branch === b && !group.includes(w));
      if (e === undefined) break;
      group.push(e);
    }
  if (group.length === 0)
    return no(branch === undefined ? "no branch waits" : `${branch} doesn't wait in the queue`);
  const { why } = s.stopped;
  const opened = go(s);
  return {
    state: { ...opened.state, group: { ids: group.map((e) => e.id), why: s.group?.why ?? why } },
    lines: [
      `the queue opens for ${names(
        s,
        group.map((e) => e.id),
      )}, and is held again once ${group.length === 1 ? "it has" : "they have"} left it`,
    ],
  };
};

/**
 * Holds the queue (`land --stop`) for `why`, which says who asked and what
 * for: no stack is pushed or lands, and no caller ends, until `go`.  For
 * work that needs `queue` and `next` still on every machine, such as
 * replacing `next`; a run already going ends on its own.  `sha` names the
 * stack whose runs said nothing of its code (`noVerdictRed`), when that is why.
 */
export const hold = (s: State, why: string, now: number, sha = ""): Changed =>
  s.stopped?.held === true && s.stopped.why === why
    ? { state: s, lines: [] }
    : {
        state: { ...s, stopped: { at: now, sha, why, held: true } },
        lines: [`held: ${why}`],
      };

/** `s` open to every entry again, not to one group: what `land --stop` holds, so its `--go` opens all of it. */
export const ungrouped = (s: State): State => {
  const { group: _, ...rest } = s;
  return rest;
};

/**
 * Lets a held queue move again (`land --go`), for every entry, those that
 * join later included, or for the rest of the group it was open for when it
 * held itself; a queue not held but open for a group opens to every entry,
 * and any other is left as it is.  A stack held for runs that said nothing of
 * its code loses the record of its run again, so it gets one more of its own,
 * fresh.
 */
export const go = (s: State): Changed => {
  if (s.stopped?.held !== true)
    return s.group === undefined
      ? { state: s, lines: [] }
      : { state: ungrouped(s), lines: ["the queue opens to every branch, not one group"] };
  const { stopped, ...rest } = s;
  const stacks = s.stacks.map((st) => {
    if (st.sha !== stopped.sha || st.probe?.noVerdict === undefined) return st;
    const { probe: _, ...fresh } = st;
    return fresh;
  });
  return {
    state: { ...rest, stacks },
    lines: [`the queue moves again, held no longer: ${stopped.why}`],
  };
};

/**
 * Takes back the push of the stack `sha`, which Forgejo refused because
 * `queue` moved to `holder`, a commit this queue didn't push: the stack has
 * no run coming, so it is pushed again once `queue` is free, and `--status`
 * doesn't wait on it.
 */
export const lostPush = (s: State, sha: string, holder: string): Changed => {
  const st = s.stacks.find((x) => x.sha === sha);
  if (st?.pushed === undefined) return { state: s, lines: [] };
  const { pushed: _, ...rest } = st;
  return {
    state: { ...s, stacks: s.stacks.map((x) => (x === st ? rest : x)) },
    lines: [
      `push of ${short(sha)} to queue lost: queue holds ${short(holder)}, which this queue didn't push`,
    ],
  };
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
  const renewed: Array<readonly [was: number, id: number]> = [];
  let seq = s.seq;
  const entries = s.entries.map((e): Entry => {
    if (e.outcome !== undefined || e.newer === undefined) return e;
    const live = prefixes.some((p) => {
      const st = p.ids.includes(e.id) ? s.stacks.find((x) => x.sha === p.sha) : undefined;
      return st !== undefined && canLand(s, st);
    });
    if (live) return e;
    const { newer, tools: _tools, ...kept } = e;
    const rest = newer.public === true ? unmarked(kept) : kept;
    lines.push(
      `renew ${e.branch}: ${short(newer.vetted)} takes the place of ${short(e.vetted)}, whose stacks failed`,
    );
    seq += 1;
    renewed.push([e.id, seq]);
    return { ...rest, id: seq, vetted: newer.vetted, base: newer.base, took: e.id };
  });
  if (lines.length === 0) return { state: s, lines };
  return {
    state: renewed.reduce<State>((st, [was, id]) => inPlaceOf(st, was, id), { ...s, seq, entries }),
    lines,
  };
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

/**
 * The waiting entries a branch joining `s` as `j` (`join`) is stacked behind,
 * in the order stacks take them: those before its place, a new entry's
 * (at the end, or right behind its parent and the parent's other followers)
 * or its waiting entry's, whose newer commit keeps it; and those asked to go
 * first (`ahead`), which go before every other.  Not a parked entry, which
 * stacks pass over until `next` moves.
 */
export const stackedBehind = (s: State, j: Parameters<typeof join>[1]): ReadonlyArray<Entry> => {
  const r = join(s, j);
  const at = r.state.entries.findIndex((e) => e.id === r.id);
  const before = r.state.entries.slice(0, Math.max(at, 0));
  const first = r.state.entries.slice(at + 1).filter((e) => e.front === true);
  return (
    r.state.entries[at]?.front === true
      ? before.filter((e) => e.front === true)
      : [...before, ...first]
  ).filter((e) => e.outcome === undefined && e.parked === undefined);
};

const withoutKeep = (e: Entry): Entry => {
  const { keep: _, ...rest } = e;
  return rest;
};

const unmarked = (e: Entry): Entry => {
  const { notPublic: _, ...rest } = e;
  return rest;
};

/**
 * A branch joining the queue, or joining it again: a new entry at the end,
 * with the entries joined after it that wait for it to join again
 * (`leftParent`) right behind; its waiting entry taken over by `caller`; or,
 * when the branch has a newer commit, that commit in place of the waiting
 * one's, keeping its place, unless the entry is in any stack (`staked`), a
 * red one included, whose record names it by id: then the newer commit waits
 * on the entry for `renew`, which gives it a new id.  `id` is the entry to wait
 * on; `followed` says the entry keeps its commit for now.  With `front`,
 * who asked, an entry no stack pins is marked to go first (`ahead`), and the
 * log says who asked.  `keep` is the newest caller's: it says what finishing
 * the landing does with the branch and its worktree; so is `clone`, where it
 * is finished.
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
    /** The clone it joins from (`Entry.clone`). */
    readonly clone?: Entry["clone"];
    /** The branch it is stacked on, whose entry waits (`Entry.after`). */
    readonly after?: string;
    /** With `after`, the parent's commit it was built on (`Entry.on`). */
    readonly on?: string;
    /** The items it finishes (`Entry.closes`), added to its waiting entry's. */
    readonly closes?: ReadonlyArray<string>;
    /** The links answered for (`Entry.links`), added to those of the branch's last entry. */
    readonly links?: Entry["links"];
    /**
     * Why it may not go public yet (`Entry.notPublic`); null takes the mark
     * off.  Absent, it keeps the mark of the branch's last entry, unless that
     * one landed: a fix pushed again, or withdrawn and joined again, is as
     * secret as before.
     */
    readonly notPublic?: string | null;
  },
): Changed & { readonly id: number; readonly followed: boolean } => {
  const waiting = s.entries.find((e) => e.branch === j.branch && e.outcome === undefined);
  const closes = [...new Set([...(waiting?.closes ?? []), ...(j.closes ?? [])])];
  const closing = closes.length === 0 ? {} : { closes };
  const last = waiting ?? newest(s.entries, (e) => e.branch === j.branch);
  const kept = last?.outcome?.kind === "landed" ? undefined : last;
  const links = [
    ...new Map([...(kept?.links ?? []), ...(j.links ?? [])].map((l) => [l.link, l])).values(),
  ];
  const was =
    kept?.newer?.public === true && j.vetted !== kept.vetted ? undefined : kept?.notPublic;
  const mark = j.notPublic === undefined ? was : (j.notPublic ?? undefined);
  const publicity = {
    ...(links.length === 0 ? {} : { links }),
    ...(mark === undefined ? {} : { notPublic: mark }),
  };
  const marking =
    mark === was
      ? []
      : [
          mark === undefined
            ? `${j.branch} may go public now`
            : `${j.branch} may not go public yet: ${mark}`,
        ];
  const first = (rest: string): string =>
    j.front === undefined ? rest : `${rest} to go first, asked by ${j.front}`;
  if (waiting !== undefined && (waiting.vetted === j.vetted || staked(s, waiting.id))) {
    const followed = waiting.vetted !== j.vetted;
    const front = j.front !== undefined && waiting.front !== true && !pinned(s, waiting.id);
    const caller = !sameCaller(waiting.caller, j.caller);
    // The commit under test stays marked: only the newer one may go public.
    const cleared = followed && mark === undefined && waiting.notPublic !== undefined;
    const newer =
      followed &&
      (waiting.newer?.vetted !== j.vetted || (waiting.newer.public === true) !== cleared);
    const keeps =
      (j.keep === true) !== (waiting.keep === true) ||
      j.clone?.main !== waiting.clone?.main ||
      j.clone?.host !== waiting.clone?.host;
    const stacked =
      (j.after !== undefined && j.after !== waiting.after) ||
      (j.on !== undefined && j.on !== waiting.on);
    const more = closes.length > (waiting.closes?.length ?? 0);
    const answered = JSON.stringify(links) !== JSON.stringify(waiting.links ?? []);
    const marks = marking.length > 0;
    if (!caller && !front && !newer && !keeps && !stacked && !more && !answered && !marks)
      return { state: s, lines: [], id: waiting.id, followed };
    const updated = (e: Entry): Entry => ({
      ...unmarked(withoutKeep(e)),
      caller: j.caller,
      ...(j.after === undefined ? {} : { after: j.after }),
      ...(j.on === undefined ? {} : { on: j.on }),
      ...(j.keep === true ? { keep: true as const } : {}),
      ...(j.clone === undefined ? {} : { clone: j.clone }),
      ...(front ? { front: true as const } : {}),
      ...(newer
        ? {
            newer: {
              vetted: j.vetted,
              base: j.base,
              ...(cleared ? { public: true as const } : {}),
            },
          }
        : {}),
      ...closing,
      ...publicity,
      ...(cleared ? { notPublic: waiting.notPublic } : {}),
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
        ...(answered ? [`${j.branch} has ${links.length} links answered for`] : []),
        ...marking,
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
    ...(j.clone === undefined ? {} : { clone: j.clone }),
    ...(j.after !== undefined || waiting?.after !== undefined
      ? { after: j.after ?? waiting?.after ?? "" }
      : {}),
    ...(j.on !== undefined || waiting?.on !== undefined ? { on: j.on ?? waiting?.on ?? "" } : {}),
    ...closing,
    ...publicity,
  };
  // Right behind its parent and the parent's other followers; in the place
  // of the commit it replaces.  A branch joining again after its entry left
  // unlanded takes the entries that wait for it (`leftParent`) right behind it.
  const placed =
    waiting === undefined
      ? behind(s.entries, entry)
      : s.entries.map((e) => (e.id === waiting.id ? entry : e));
  const followers = placed.filter(
    (e) =>
      e.outcome === undefined && e.after === j.branch && leftParent(s.entries, e) !== undefined,
  );
  const rest = placed.filter((e) => !followers.includes(e));
  const at = rest.indexOf(entry) + 1;
  const entries = [...rest.slice(0, at), ...followers, ...rest.slice(at)];
  return {
    state: inPlaceOf({ ...s, seq: id, entries }, waiting?.id ?? -1, id),
    lines: [
      first(
        waiting === undefined
          ? `join ${j.branch} at ${short(j.vetted)}`
          : `replace ${j.branch}'s ${short(waiting.vetted)} with ${short(j.vetted)}`,
      ),
      ...marking,
    ],
    id,
    followed: false,
  };
};
