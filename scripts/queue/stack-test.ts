// How a stack is judged.  Two sides can test one: the home server, and GitHub
// (hosted-check.ts), which is asked about every stack.  One of them decides,
// and home's machines run only what home decides.  This is the only code that
// knows both: the driver (land.ts) and `--status` see a verdict, its run and
// its failures, and decide.ts doesn't know that there are sides.
//
// A stack keeps the side it was pushed with (`State.decides`), but for one
// change, from GitHub to home and never back, when GitHub won't or can't
// judge it: a stack that changed sides at will could land on home's green
// after GitHub found it red.

import { type Forgejo, isRunning } from "../ci-wait.ts";
import type { Answer } from "../hosted-check.ts";
import type { StackVerdict } from "./decide.ts";
import { failuresOf, QUEUE, queueRun, stackVerdict, WORKFLOW } from "./forgejo.ts";
import type { Side, Stack, StackTest } from "./store.ts";

/** GitHub's side, as hosted-check.ts gives it; it answers rather than throws when GitHub is out of reach. */
export interface Hosted {
  readonly ask: (stack: string, opts?: { readonly after?: number }) => Promise<Answer>;
  readonly look: (stack: string, opts?: { readonly after?: number }) => Promise<Answer>;
}

interface TestRun {
  readonly id: number;
  readonly link: string;
  /** Whether a job of it runs now. */
  readonly running: boolean;
}

/** A stack's verdict and the run it comes from. */
export interface Judged {
  readonly verdict: StackVerdict;
  readonly run?: TestRun;
  /** What the run's jobs recorded of their failures; none unless it is red. */
  readonly failures: () => Promise<ReadonlyArray<string>>;
  /** Which side decides and what the other says, in a few words; absent for a stack home alone tests. */
  readonly sides?: string;
  /** What the state is to keep of the test, when that changed, with the lines that say so: never none, as a write with none is dropped. */
  readonly changed?: { readonly test: StackTest; readonly lines: ReadonlyArray<string> };
  /** GitHub is to test it and has no run of it yet: `start` asks for one. */
  readonly unasked?: true;
}

/** How long GitHub may have no run of a stack, though asked, or be out of reach, before home decides it. */
const NO_HOSTED_RUN_MS = 5 * 60_000;
/** How long GitHub may stay silent on the run asked for after a red one, before home decides. */
const SILENT_AFTER_RED_MS = 60 * 60_000;

/** The test of a stack pushed while `side` decides. */
export const begun = (side: Side | undefined): StackTest => ({ by: side ?? "home" });

/** The red run of GitHub's that one more run of `st` is asked after, once one is (`Stack.probe.rerun`). */
const askedAfter = (st: Stack): { readonly after?: number } => {
  const after = st.test?.by === "github" ? st.probe?.rerun?.run : undefined;
  return after === undefined ? {} : { after };
};

/** Whether nothing more is to be heard of `st` from GitHub: it won't judge it, or was heard while home decides. */
const saidAll = ({ test }: Stack): boolean =>
  test === undefined ||
  test.unjudged !== undefined ||
  (test.by === "home" && test.told !== undefined);

/** What home's run says of the stack whose tip is `sha`. */
const homeTest = async (forgejo: Forgejo, sha: string): Promise<Judged> => {
  const run = queueRun(await forgejo.runs(sha));
  // Only the jobs' records say whether one failed in a run that was cancelled,
  // or that Forgejo calls a success (`stackVerdict`).
  const asks = run?.status === "cancelled" || run?.status === "success";
  const verdict = stackVerdict(run, asks ? await forgejo.statuses(sha) : []);
  return {
    verdict,
    ...(run === undefined
      ? {}
      : { run: { id: run.id, link: run.html_url, running: isRunning(run) } }),
    failures: async () =>
      run === undefined || verdict !== "red" ? [] : failuresOf(run, await forgejo.statuses(sha)),
  };
};

const words = (verdict: StackVerdict, link: string | undefined): string => {
  const word =
    verdict === "none" ? "no run" : verdict === "cancelled" ? "ended with no verdict" : verdict;
  return link === undefined ? word : `${word} ${link}`;
};

/** What is known of a stack besides its record, as `chosen` needs it. */
interface Now {
  /** In ms. */
  readonly now: number;
  /** Whether `queue` holds it: only then can either side be asked for a run of it. */
  readonly held: boolean;
}

/**
 * What the two sides' answers make of stack `st`: the verdict of the side
 * that decides, and what the state is to keep.  GitHub's is `none` where it
 * wasn't looked at (`saidAll`).
 *
 * While GitHub decides, its silence hands the stack to home, and home's green
 * would then stand against a red of GitHub's: so the time counts from the first answer
 * that said nothing, not from the push, and after a red it is an hour.
 */
export const chosen = (st: Stack, home: Judged, github: Answer, { now, held }: Now): Judged => {
  const was = st.test ?? begun(undefined);
  let test = was;
  const lines: Array<string> = [];
  const name = st.sha.slice(0, 10);
  const told = (j: Judged): Judged => ({
    ...j,
    sides:
      test.by === "home"
        ? `home decides${test.unjudged === undefined ? "" : ` (${test.unjudged.said})`}; GitHub: ${hostedWords(test, github)}`
        : `GitHub decides; home: ${words(home.verdict, home.run?.link)}`,
    ...(test === was ? {} : { changed: { test, lines } }),
  });
  const homeDecides = (why: string, said: string): Judged => {
    lines.push(
      test.by === "github"
        ? `home decides ${name}: ${said}`
        : `GitHub doesn't judge ${name}: ${said}`,
    );
    const { silent: _, ...rest } = test;
    test = { ...rest, by: "home", unjudged: { why, said } };
    return told(home);
  };

  const silent = github.answer === "none" || github.answer === "unknown";
  if (!silent && test.silent !== undefined) {
    const { silent: _, ...rest } = test;
    test = rest;
    lines.push(`GitHub answers for ${name} again`);
  }
  if (github.answer === "unjudged")
    return test.unjudged === undefined ? homeDecides(github.why, github.said) : told(home);
  if ((github.answer === "passed" || github.answer === "red") && test.told?.run !== github.run) {
    lines.push(
      `both ${name}: GitHub ${words(github.answer, github.link)}; home ${words(home.verdict, home.run?.link)}`,
    );
    test = { ...test, told: { run: github.run, answer: github.answer } };
  }
  if (test.by === "home") return told(home);

  if (!silent)
    return told({
      verdict: github.answer,
      run: { id: github.run, link: github.link, running: github.answer === "going" },
      failures: async () => (github.answer === "red" ? github.failures : []),
    });
  // Neither side can be asked for a run until `queue` holds it again.
  const nothing: Judged = { verdict: held ? "going" : "none", failures: async () => [] };
  if (!held) return told(nothing);
  const said =
    github.answer === "unknown"
      ? `GitHub is out of reach: ${github.said}`
      : "GitHub shows no run of it";
  if (test.silent === undefined) {
    test = { ...test, silent: now };
    lines.push(`waiting for GitHub to answer for ${name}: ${said}`);
  }
  const since = now - (test.silent ?? now);
  const over =
    since >= (askedAfter(st).after === undefined ? NO_HOSTED_RUN_MS : SILENT_AFTER_RED_MS);
  return over
    ? homeDecides(github.answer === "none" ? "no run" : "unreached", said)
    : { ...told(nothing), unasked: true };
};

/** What `--status` says of GitHub's side of a stack home decides. */
const hostedWords = (test: StackTest, github: Answer): string => {
  switch (github.answer) {
    case "passed":
    case "red":
    case "going":
      return words(github.answer, github.link);
    case "unknown":
      return `unknown (${github.said})`;
    default:
      return test.told?.answer ?? (test.unjudged === undefined ? "no run yet" : "no verdict");
  }
};

/**
 * What is known of the test of the commit `sha`, `st` being the stack
 * recorded for it, if any.  It changes nothing anywhere, so it may run any
 * number of times: what it says is `changed` is the caller's to store.
 *
 * `decides` is for a stack of the waiting entries that has no record: the
 * side that would decide it once pushed.  The record of the one `queue` holds
 * may only have been dropped, so a run GitHub has of it counts, and home's
 * alone doesn't.  Any other is simply untested, and GitHub isn't asked: there
 * is one for each waiting entry, each time the driver looks.
 */
export const judge = async (
  sides: { readonly forgejo: Forgejo; readonly github: Hosted },
  sha: string,
  st: Stack | undefined,
  at: Now & { readonly decides?: Side | undefined },
): Promise<Judged> => {
  if (st === undefined && at.decides === "github") {
    if (!at.held) return { verdict: "none", failures: async () => [] };
    const [home, github] = await Promise.all([
      homeTest(sides.forgejo, sha),
      sides.github.look(sha),
    ]);
    const { changed: _, ...j } = chosen(
      { sha, ids: [], tips: [], test: begun("github") },
      home,
      github,
      { now: at.now, held: false },
    );
    return j;
  }
  if (st?.test === undefined) return homeTest(sides.forgejo, sha);
  const { failed, test } = st;
  // A red one stands until one more run is asked for: GitHub's answer is
  // recorded, and an outage must not hide it.
  if (test.by === "github" && failed?.run !== undefined && askedAfter(st).after !== failed.run) {
    const home = await homeTest(sides.forgejo, sha);
    return {
      verdict: "red",
      run: { id: failed.run, link: failed.link, running: false },
      failures: async () => failed.failures,
      sides: `GitHub decides; home: ${words(home.verdict, home.run?.link)}`,
    };
  }
  const heard = saidAll(st);
  const [home, github] = await Promise.all([
    homeTest(sides.forgejo, sha),
    heard ? Promise.resolve<Answer>({ answer: "none" }) : sides.github.look(sha, askedAfter(st)),
  ]);
  const j = chosen(st, home, github, at);
  return test.by === "home" && github.answer === "none" && !heard && at.held
    ? { ...j, unasked: true }
    : j;
};

/**
 * Asks GitHub to test `st`, which `queue` holds, or to run it once more after
 * the red run its rerun names.  Safe to call again: it starts nothing twice.
 * What GitHub answers, `judge` reads.
 */
export const askGitHub = async (github: Hosted, st: Stack): Promise<void> => {
  if (!saidAll(st)) await github.ask(st.sha, askedAfter(st));
};

/**
 * Starts home's run of the stack `queue` holds, which ends an older stack's
 * still going there.
 */
export const startHome = (forgejo: Forgejo): Promise<void> =>
  forgejo.dispatch(WORKFLOW, QUEUE, { landing: "true" });

/**
 * Starts the test of `st`, which was just pushed to `queue`.  Home's machines
 * run it only when home decides: one GitHub decides takes none of them unless
 * it comes back to home, whose run decide.ts then asks for as for any stack
 * that has none.  Called once; a driver that dies before it leaves a stack
 * with no run, which the next one starts the same way.
 */
export const start = async (
  sides: { readonly forgejo: Forgejo; readonly github: Hosted },
  st: Stack,
): Promise<void> => {
  // Home first: what may go public is checked before GitHub is asked, which
  // can take a minute.
  if (st.test?.by !== "github") await startHome(sides.forgejo);
  await askGitHub(sides.github, st);
};

/** Runs `st`, a red stack `queue` holds, once more on the side that decides it. */
export const runAgain = async (
  sides: { readonly forgejo: Forgejo; readonly github: Hosted },
  st: Stack,
): Promise<void> =>
  st.test?.by === "github" ? askGitHub(sides.github, st) : sides.forgejo.dispatch(WORKFLOW, QUEUE);

/**
 * Why GitHub's check found that `st` may not go public, if it did: what
 * landing it is held back for.
 */
export const foundPrivate = (st: Stack): string | undefined =>
  st.test?.unjudged?.why === "private" ? st.test.unjudged.said : undefined;
