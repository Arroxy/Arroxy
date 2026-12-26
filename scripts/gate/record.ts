// A release candidate's record: one note per candidate in the
// maintainer's notes, `<version> candidate <n>.md` or `<version> dry run
// <n>.md`, to which the gate runner only ever appends rows.  This module is
// the note's format and every rule about its rows, with no IO; `vault.ts`
// reads and appends the note.
//
// The note is a frontmatter header (version, commit, parent, number, dry
// run, what it asks for beyond every record's checks, the runner's own
// commit, when it opened) and one table of rows, each
// `key | phase | where | run | start | end | verdict | note`.  A row is
// keyed by what it judges:
//
//   dispatch/<label>             a run the gate started, named so it
//                                attaches to that run, never another's
//   ci/<workflow>-<run number>   a CI run on the candidate (check.yml's,
//                                screens.yml's, the release build), or the
//                                gate's release build of its parent, judged by
//                                `judge.ts`, or `github.ts` for a release's
//                                build, whose number is GitHub's run id;
//                                `where` names its systems, and
//                                `screens <system>` where a run of the full
//                                suite had every screens test too;
//                                `…/rerun` if it is judged red after a
//                                row said otherwise (a job re-run later)
//   ci/github-check-<run id>     a run of the full suite on GitHub's machines,
//                                that tested the release's own tree,
//                                judged by `hosted.ts`; a red one is set
//                                aside as a CI run the gate didn't start,
//                                once our own runners repeated it
//   build/candidate, build/parent  the release build's files downloaded
//                                and checked against its sums
//   build/mac                    `skipped`: a dry run built without the
//                                Mac's packages (`--without-mac`)
//   2/<file>, 8/<file>, uninstall/<file>   a package on a clean machine:
//                                its journey, using it cold, its uninstall
//   defender/<file>              a Windows package, and what it installs,
//                                scanned by Microsoft Defender on a machine of
//                                its own; its note names what was flagged,
//                                or says that Defender couldn't be asked
//   3/<file>/from-parent, 3/<file>/from-0.7.4, 4/<file>   updates, import
//   5/<file>/from-<version>      an older release's saved database opened by
//                                the candidate's package; 5/none-older when
//                                the candidate's commit holds none
//   6/<label>, 6/<label>/call
//   7/mutants                    in older records only: the report of the full
//                                mutation run, which no step asks for now
//   round/<system>               the round with the real app there
//                                (`round.ts`), when the header asks for it
//   repeat/<n>/<cause>           a red result set aside, so its check runs
//                                again: `where` lists the keys whose rows
//                                above it no longer count, the note says
//                                why the failure wasn't Arroxy's, on what
//                                evidence, and what was fixed.  For a CI run
//                                the gate didn't start, the gate's own green
//                                run of the same workflow stands in for it
//   unsteady/<n>/<ci key>        a red CI run that counts as passed, as each
//                                test file that failed it then passed three
//                                times in a row alone (race.ts): `where` names
//                                the systems it covers, `run` the runs that
//                                passed, the note what the test read too early
//   read/<n>                     what reading that failure showed: `read` for
//                                a fault of the test's, or one of Arroxy's that
//                                can ship; `red` for one that can't
//   race/<run>/files             the files that failed CI run `<run>`, each
//                                with the system and setup it runs alone with
//   race/<run>/broke             one of them failed once more alone, so that
//                                red stands until a fix to the test or the
//                                gate lands
//   race/<run>/unjudged          three runs alone of one of them ended with
//                                no verdict and none failed, so what stopped
//                                them is a cause of its own
//   gate/<commit>                a newer gate went on with the candidate
//                                (gate.ts, `goOn`); the rows below it
//                                are its own
//   publish/draft                a release's draft checked by `publish-check`
//                                against what the gate tested, by `close`
//                                before its final row
//   final                        the candidate's verdict; nothing follows
//
// A journey's row (steps 2 to 6) is `started` before it runs and
// `ended` with its verdict after; one that never ends (the runner crashed
// or was stopped) is red, unless its runner still runs.  A row `skipped`
// is red in its step.  A key takes each phase once, so nothing is rerun to
// green, unless a `repeat/` or `unsteady/` row sets its red result aside: then
// its rows stay in the note and no longer count.  Rows after the first red or
// skipped one that counts are information: they can't turn the candidate
// green.

import { isReleaseVersion } from "../release-build.ts";
import type { GateRun } from "./forgejo.ts";
import { HOSTED_CHECK } from "./hosted.ts";
import type { Judged, System } from "./judge.ts";

export type Phase = "started" | "ended" | "final";

/**
 * A row's verdict: `green` or `red`; `passed_over` for a run that
 * gives no verdict (`judge.ts`, `github.ts`), and for a `repeat/`, `unsteady/` or `race/` row; `read` for what is
 * only noted, such as an unsteady failure that needn't hold the release; `none_older` where nothing older exists to test;
 * `known_issue` for a real-site failure, or a file Defender flags, the
 * maintainer ships with;
 * `not_provable` for what a dry run can't test and release day does (the
 * Flatpak's update, since a keyless dry run's bundle names no origin
 * repository, and a Mac bundle's update from the app, since a keyless dry
 * run's is unsigned); `dispatched` for a run the gate started, judged in
 * its own `ci/` row; `skipped` for what a dry run left out, which
 * never passes.  A started row has none (`-`).
 */
export type Verdict =
  | "green"
  | "red"
  | "passed_over"
  | "read"
  | "none_older"
  | "known_issue"
  | "dispatched"
  | "not_provable"
  | "skipped";

export interface Row {
  readonly key: string;
  readonly phase: Phase;
  /** Where it ran: a machine, a system, or the CI systems a run covered. */
  readonly where: string;
  /** The CI run number or the journey's log, `-` when none. */
  readonly run: string;
  readonly start: string;
  readonly end: string;
  readonly verdict: Verdict | "-";
  readonly note: string;
}

/**
 * The public cut a release's candidate is: GitHub's one parentless commit
 * made from the candidate, which the tag names and `release.yml` builds.
 * `tree` is both commits' tree hash; `leavesOut` is the folder the cut
 * lacks, when the maintainer left it out (`proveCut`).
 */
export interface Cut {
  readonly commit: string;
  readonly tree: string;
  readonly leavesOut?: string;
}

export interface Header {
  readonly version: string;
  /** The candidate: the commit every Forgejo run and journey judges, on `next`, still landing or on a release's branch. */
  readonly commit: string;
  /** The commit whose build the update step starts from; GitHub builds it on a release's record. */
  readonly parent: string;
  /** A release's cut; none on a dry run, which builds on Forgejo. */
  readonly cut?: Cut;
  /** The release's branch the candidate was opened on (`--branch`), which needn't land on `next`. */
  readonly branch?: string;
  /** The tree of a release's parent cut, proved the cut's way against the candidate's parent. */
  readonly parentTree?: string;
  /** What a release ships behind (`behind.ts`), and the reason `gate open` was given for it. */
  readonly behind?: { readonly said: string; readonly despite: string };
  readonly number: number;
  readonly dryRun: boolean;
  /**
   * The checks asked of this candidate beyond those of every record: a gate
   * that learns a new one asks it of the records it opens, so one opened
   * before never waits for a row it never knew.
   */
  readonly asks?: ReadonlyArray<string>;
  /** The gate runner's own commit, so the rules that judged it are known. */
  readonly runner: string;
  readonly opened: string;
}

export interface Record {
  readonly header: Header;
  /** The rows that count: every one but those a later `repeat/` or `unsteady/` row set aside. */
  readonly rows: ReadonlyArray<Row>;
  /** The rows set aside, each still in the note. */
  readonly setAside: ReadonlyArray<Row>;
}

const COLUMNS = ["key", "phase", "where", "run", "start", "end", "verdict", "note"] as const;
const PHASES: ReadonlySet<string> = new Set(["started", "ended", "final"]);
const VERDICTS: ReadonlySet<string> = new Set([
  "green",
  "red",
  "passed_over",
  "read",
  "none_older",
  "known_issue",
  "not_provable",
  "dispatched",
  "skipped",
  "-",
]);

/** The note's file name, without its folder. */
export const fileName = (h: Pick<Header, "version" | "number" | "dryRun">) =>
  `${h.version} ${h.dryRun ? "dry run" : "candidate"} ${h.number}.md`;

/** The record's name: its file's, less `.md`. */
export const title = (h: Pick<Header, "version" | "number" | "dryRun">) =>
  fileName(h).slice(0, -".md".length);

/** The commit the release builds run on: the cut of a release's record, else the candidate. */
export const builtAt = (h: Pick<Header, "commit" | "cut">): string => h.cut?.commit ?? h.commit;

/**
 * Why `cut` isn't the candidate's tree, or undefined when it is: the trees
 * are equal, or `leavesOut` is a folder (`.forgejo/`) and `changes`, the
 * candidate's diff against the cut as `git diff --name-status` lists it,
 * are deletions inside it alone, and `kept`, the cut's files under it, is
 * empty: leaving a folder out means all of it.  Naming a folder the cut
 * doesn't leave out (equal trees) is refused too, since the record would say
 * otherwise.  `name` is what the message calls the cut (the parent's too)
 * and `base` the commit it is proved against.
 */
export const proveCut = (
  trees: { readonly candidate: string; readonly cut: string },
  changes: ReadonlyArray<{ readonly status: string; readonly path: string }>,
  leavesOut?: string,
  kept: ReadonlyArray<string> = [],
  name = "cut",
  base = "candidate",
): string | undefined => {
  if (leavesOut !== undefined && kept.length > 0)
    return `the ${name} still holds ${kept.length} file${kept.length === 1 ? "" : "s"} of ${leavesOut} (${kept.slice(0, 3).join(", ")}): leaving a folder out means the whole folder`;
  // Equal trees leave nothing out, so a folder said to be left out must be one the cut lacks.
  if (trees.candidate === trees.cut)
    return leavesOut === undefined
      ? undefined
      : `the ${name}'s tree is the ${base}'s, so it still holds ${leavesOut}: don't say it leaves it out`;
  const outside =
    leavesOut === undefined
      ? changes
      : changes.filter((x) => !(x.status === "D" && x.path.startsWith(leavesOut)));
  if (leavesOut !== undefined && changes.length > 0 && outside.length === 0) return undefined;
  const named = (outside.length > 0 ? outside : changes)
    .slice(0, 5)
    .map((x) => x.path)
    .join(", ");
  return `the ${name}'s tree ${trees.cut} isn't the ${base}'s ${trees.candidate}${leavesOut === undefined ? "" : ` less ${leavesOut}`}${named === "" ? "" : `: they differ at ${named}`}`;
};

/** The new note's whole text: header, title and the table's head. */
export const newRecord = (h: Header): string =>
  [
    "---",
    "type: release-candidate",
    `version: ${h.version}`,
    `commit: ${h.commit}`,
    `parent: ${h.parent}`,
    ...(h.cut === undefined
      ? []
      : [
          `cut: ${h.cut.commit}`,
          `tree: ${h.cut.tree}`,
          ...(h.cut.leavesOut === undefined ? [] : [`cut_leaves_out: ${h.cut.leavesOut}`]),
          ...(h.parentTree === undefined ? [] : [`parent_tree: ${h.parentTree}`]),
        ]),
    `number: ${h.number}`,
    `dry_run: ${h.dryRun}`,
    ...(h.asks === undefined ? [] : [`asks: ${h.asks.join(", ")}`]),
    ...(h.branch === undefined ? [] : [`branch: ${h.branch}`]),
    ...(h.behind === undefined ? [] : [`behind: ${h.behind.said}`, `despite: ${h.behind.despite}`]),
    `runner: ${h.runner}`,
    `opened: ${h.opened}`,
    "---",
    "",
    `# ${title(h)}`,
    "",
    `| ${COLUMNS.join(" | ")} |`,
    `|${COLUMNS.map(() => "---").join("|")}|`,
    "",
  ].join("\n");

const cell = (s: string) => s.replace(/[|\n\r\u2028\u2029]/g, " ").trim() || "-";

/** A row as the table's line. */
const rowLine = (r: Row): string =>
  `| ${[r.key, r.phase, r.where, r.run, r.start, r.end, r.verdict, r.note].map(cell).join(" | ")} |`;

/** The note's text as a record; throws, naming the line, on any text the runner didn't write. */
export const parseRecord = (text: string): Record => {
  const lines = text.split("\n");
  const fail = (n: number, why: string): never => {
    throw new Error(`the record's line ${n + 1} ${why}: ${lines[n] ?? ""}`);
  };
  if (lines[0] !== "---") fail(0, "isn't the header's start");
  const fields = new Map<string, string>();
  let i = 1;
  for (; i < lines.length && lines[i] !== "---"; i++) {
    const m = /^([a-z_]+): (.*)$/.exec(lines[i] ?? "");
    if (m === null) fail(i, "isn't a header field");
    fields.set(m?.[1] ?? "", m?.[2] ?? "");
  }
  const field = (name: string): string => {
    const v = fields.get(name);
    if (v === undefined) throw new Error(`the record's header has no ${name}`);
    return v;
  };
  const header: Header = {
    version: field("version"),
    commit: field("commit"),
    parent: field("parent"),
    ...(fields.has("cut")
      ? {
          cut: {
            commit: field("cut"),
            tree: field("tree"),
            ...(fields.has("cut_leaves_out") ? { leavesOut: field("cut_leaves_out") } : {}),
          },
        }
      : {}),
    ...(fields.has("parent_tree") ? { parentTree: field("parent_tree") } : {}),
    ...(fields.has("branch") ? { branch: field("branch") } : {}),
    ...(fields.has("behind")
      ? { behind: { said: field("behind"), despite: field("despite") } }
      : {}),
    number: Number(field("number")),
    dryRun: field("dry_run") === "true",
    ...(fields.has("asks") ? { asks: field("asks").split(", ") } : {}),
    runner: field("runner"),
    opened: field("opened"),
  };
  const head = newRecord(header).split("\n");
  for (let h = 0; h < head.length - 1; h++)
    if (lines[h] !== head[h]) fail(h, `differs from the header the runner writes (${head[h]})`);
  const rows: Array<Row> = [];
  for (let n = head.length - 1; n < lines.length; n++) {
    const line = lines[n] ?? "";
    if (line === "" && n === lines.length - 1) break;
    const cells = /^\| (.*) \|$/.exec(line)?.[1]?.split(" | ");
    if (cells?.length !== COLUMNS.length) fail(n, "isn't a row");
    const [key, phase, where, run, start, end, verdict, note] = cells as Array<string>;
    if (!PHASES.has(phase ?? "")) fail(n, "has no phase the runner writes");
    if (!VERDICTS.has(verdict ?? "")) fail(n, "has no verdict the runner writes");
    const row = {
      key: key ?? "",
      phase: phase as Phase,
      where: where ?? "",
      run: run ?? "",
      start: start ?? "",
      end: end ?? "",
      verdict: verdict as Verdict | "-",
      note: note ?? "",
    };
    if (rowLine(row) !== line) fail(n, "isn't as the runner writes rows");
    rows.push(row);
  }
  const counts = (r: Row, i: number) =>
    !rows
      .slice(i + 1)
      .some(
        (x) =>
          (x.key.startsWith(REPEAT) && x.where.split(", ").includes(r.key)) ||
          unsteadyOf(x)?.red === r.key,
      );
  return {
    header,
    rows: rows.filter(counts),
    setAside: rows.filter((r, i) => !counts(r, i)),
  };
};

const REPEAT = "repeat/";

/**
 * Why a check may run again on the same candidate: what failed was outside
 * Arroxy (`github`, `network`, `machine`), or in a `test` or the `gate`.
 * A bug in Arroxy, or a failure nobody can explain, makes a new candidate.
 */
export const CAUSES = ["github", "network", "machine", "test", "gate"] as const;
export type Cause = (typeof CAUSES)[number];

/**
 * The systems of `red`, the row of a CI run the gate didn't start, on which
 * no run it did start stands in for it.  One does when it is of the same
 * workflow, on the candidate's own commit, created no earlier, and green, or
 * counted as passed (`unsteadyOf`), with no job of it re-run: a run the gate starts runs every suite of its systems,
 * so none the red one ran is missing.  For a run on GitHub's machines that is
 * `check.yml` on our own.  A red screens run counts as both
 * systems whatever its row says, since a later run's verdicts hide its own.
 */
const uncovered = (record: Record, red: Row): ReadonlyArray<string> => {
  const said = red.key.slice(0, red.key.lastIndexOf("-") + 1);
  const workflow = said === `ci/${HOSTED_CHECK}-` ? "ci/check-" : said;
  const asPassed = new Set(record.rows.map((r) => unsteadyOf(r)?.red));
  const covered = new Set(
    [
      ...record.rows.filter((r) => r.verdict === "green"),
      ...record.setAside.filter((r) => asPassed.has(r.key)),
    ]
      .filter(
        (r) =>
          r.key.startsWith(workflow) &&
          r.start >= red.start &&
          record.rows.some(
            (d) =>
              d.key.startsWith("dispatch/") && d.run === r.run && d.where === record.header.commit,
          ) &&
          !record.rows.some((x) => x.run === r.run && x.verdict === "red"),
      )
      .flatMap((r) => r.where.split(", ")),
  );
  const systems: ReadonlyArray<string> =
    workflow === "ci/screens-" ? SCREENS_SYSTEMS : red.where.split(", ");
  return systems.filter((s) => s === "-" || !covered.has(s));
};

/**
 * The row that sets red result `key` aside, or why it can't be: only a
 * counting row that ended red, or a journey that started and never ended
 * (one still running then has no row to end), is set aside, and only for a
 * cause with its evidence and what was done about it.  With it go the rows that mean
 * nothing without it: a package's steps 2 and 8 and its uninstall are one
 * install, and a CI run goes with the row that dispatched it, so the gate
 * starts another.  One the gate didn't start, such as `next`'s own of the
 * same commit, it can't start again: that one is set aside only when a run it
 * did start stands in for it (`uncovered`).  A build
 * takes with it every result of a package it made: those are the results of
 * other bytes than the next build's.
 */
export const setAside = (
  record: Record,
  key: string,
  said: { readonly cause: string; readonly evidence: string; readonly fixed: string },
  now: string,
): { readonly row: Row } | { readonly refused: string } => {
  const cause = CAUSES.find((x) => x === said.cause);
  if (cause === undefined)
    return {
      refused: `"${said.cause}" isn't a cause a check runs again for (${CAUSES.join(", ")}): a bug in Arroxy, or a failure nobody can explain, makes a new candidate`,
    };
  if (said.evidence.trim() === "" || said.fixed.trim() === "")
    return { refused: "a check runs again only with the evidence of its cause and what was fixed" };
  const of = (k: string) => record.rows.filter((r) => r.key === k);
  const ended = of(key).find((r) => r.phase === "ended");
  if (of(key).length === 0) return { refused: `${key} has no row that counts` };
  if (ended !== undefined && ended.verdict !== "red")
    return { refused: `${key} is ${ended.verdict}, and only a red result is set aside` };
  if (/^(dispatch|repeat|gate|publish|unsteady|race|read)\/|\/call$/.test(key))
    return { refused: `${key} isn't a check` };
  const race = (what: "files" | "unjudged") => of(raceKey(ended?.run ?? "", what)).length > 0;
  if (cause !== "test" && cause !== "gate" && race("files") && !race("unjudged"))
    return { refused: "its failed files run alone (repeat --cause race), and only that says why" };
  if (key.startsWith(DEFENDER) && ended !== undefined && flaggedBy(ended) !== undefined)
    return {
      refused: `${key} is red for a file Defender flags, which no second run changes: that is the maintainer's call (pnpm gate call)`,
    };
  const file = /^(?:2|8|uninstall)\/(.*)$/.exec(key)?.[1];
  const label = /^build\/(.*)$/.exec(key)?.[1];
  // The run a CI row judged, or the one a build came from.
  const run = key.startsWith("ci/") || label !== undefined ? ended?.run : undefined;
  const ofRun = record.rows.filter(
    (r) => run !== undefined && r.run === run && /^(dispatch|ci|build)\//.test(r.key),
  );
  if (key.startsWith("ci/") && !ofRun.some((r) => r.key.startsWith("dispatch/"))) {
    const left = ended === undefined ? ["-"] : uncovered(record, ended);
    if (left.length > 0)
      return {
        refused: `the gate didn't start run ${run}, so it can't start it again, and no run it started on the candidate's commit since then is green on all it covered (missing: ${left.join(", ")})`,
      };
  }
  const built = (name: string) =>
    ofRun.some((r) => r.key === `build/${name}` || r.key.startsWith(`dispatch/release-${name}`));
  const keys = new Set(
    record.rows
      .filter(
        (r) =>
          r.key === key ||
          ofRun.includes(r) ||
          (built("candidate") && /^(2|3|4|5|8|uninstall|round|defender)\//.test(r.key)) ||
          (built("parent") && /^3\/.*\/from-parent$/.test(r.key)) ||
          (file !== undefined && [`2/${file}`, `8/${file}`, `uninstall/${file}`].includes(r.key)) ||
          (key.startsWith("6/") && r.key === `${key}/call`),
      )
      .map((r) => r.key),
  );
  const tries = [...record.rows, ...record.setAside].filter((r) => r.key.startsWith(REPEAT));
  return {
    row: {
      key: `${REPEAT}${tries.length + 1}/${cause}`,
      phase: "ended",
      where: [...keys].join(", "),
      run: ended?.run ?? "-",
      start: ended?.end ?? of(key)[0]?.start ?? now,
      end: now,
      // One the gates before `repeat` read too: to them the red still counts.
      verdict: "passed_over",
      note: `${key} failed for a cause that isn't Arroxy's (${cause}): ${said.evidence.trim()}; fixed: ${said.fixed.trim()}`,
    },
  };
};

const UNSTEADY = "unsteady/";

/** What an `unsteady/` row says: its number and the red run it counts as passed; none for any other row. */
export const unsteadyOf = (r: Row): { readonly n: number; readonly red: string } | undefined => {
  const m = /^unsteady\/(\d+)\/(ci\/.*)$/.exec(r.key);
  return m === null ? undefined : { n: Number(m[1]), red: m[2] ?? "" };
};

/** The key of CI run `run`'s row for the files it failed, or for how their runs alone ended without passing. */
export const raceKey = (run: string, what: "files" | "broke" | "unjudged") => `race/${run}/${what}`;

/** The red run whose failed files still run alone: one that still counts and is not yet `unsteady/`, `broke` or `unjudged`. */
export const racing = (record: Record): string | undefined =>
  record.rows
    .map((r) => /^race\/(.*)\/files$/.exec(r.key)?.[1])
    .find(
      (run) =>
        run !== undefined &&
        record.rows.some((r) => r.key.startsWith("ci/") && r.key.endsWith(`-${run}`)) &&
        !record.rows.some(
          (r) =>
            r.key === raceKey(run, "broke") ||
            r.key === raceKey(run, "unjudged") ||
            unsteadyOf(r)?.red.endsWith(`-${run}`),
        ),
    );

/** The red run `key` as one whose failed files may run alone, or why not. */
export const mayRace = (
  record: Record,
  key: string,
): { readonly red: Row } | { readonly refused: string } => {
  const red = record.rows.find((r) => r.key === key && r.phase === "ended");
  if (red === undefined) return { refused: `${key} has no row that counts` };
  if (red.verdict !== "red")
    return { refused: `${key} is ${red.verdict}, and only a red result is set aside` };
  if (!/^ci\/(check|screens)-\d+$/.test(key))
    return {
      refused: `${key} isn't a run of the tests on our own runners, where its failed files would run again`,
    };
  if (record.rows.some((r) => r.key === raceKey(red.run, "broke")))
    return { refused: "a file of it failed once more alone, so it is a break" };
  if (record.rows.some((r) => r.key === raceKey(red.run, "unjudged")))
    return {
      refused:
        "its files' runs alone ended with no verdict: set it aside for what stopped them (--cause machine, network or github)",
    };
  const other = racing(record);
  if (other !== undefined && other !== red.run)
    return {
      refused: `the failed files of run ${other} run alone now, and one report replaces the other's`,
    };
  return { red };
};

/** The row that counts red run `red` as passed, once the runs `passes` passed `files` alone. */
export const unsteadyRow = (
  record: Record,
  red: Row,
  passes: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
  evidence: string,
  now: string,
): Row => ({
  key: `${UNSTEADY}${[...record.rows, ...record.setAside].filter((r) => unsteadyOf(r) !== undefined).length + 1}/${red.key}`,
  phase: "ended",
  where: red.where,
  run: passes.join(", "),
  start: red.end,
  end: now,
  // One the gates before this row's read too: to them the red still counts.
  verdict: "passed_over",
  note: `${files.join(", ")} passed three times in a row, each alone: ${evidence.trim()}`,
});

/** The key of what reading unsteady failure `n` showed. */
export const readKey = (n: number) => `read/${n}`;

/** Step 5's key on a candidate whose commit holds no older release's database. */
export const NONE_OLDER = "5/none-older";

/** The check Microsoft Defender's scans are, as a header asks for it; its rows are `DEFENDER` and a Windows package. */
export const SCAN = "defender";
export const DEFENDER = `${SCAN}/`;
const FLAGGED = "Defender flags ";

/** The note of a red row whose files Defender flags, as it `said`; `sha256` is the package's. */
export const flaggedNote = (sha256: string, said: string): string =>
  `${FLAGGED}the package with sha256 ${sha256}: ${said}`;

/** What Defender flagged, by a red `defender/` row's note, or undefined when it flagged nothing. */
export const flaggedBy = (row: Row): string | undefined =>
  row.verdict === "red" && row.note.startsWith(FLAGGED) ? row.note : undefined;

/** Keys of journeys, which are `started` before they run. */
const journey = (key: string) =>
  /^(2|3|4|5|6|defender)\//.test(key) && key !== NONE_OLDER && !key.endsWith("/call");

/**
 * The line that appends `row` to `record`, or why it can't: the record has
 * its final row; the key has that phase already; a journey's `ended` row
 * with no `started` one, or a `started` row for anything else; a final row
 * keyed other than `final`.
 */
export const append = (
  record: Record,
  row: Row,
): { readonly line: string } | { readonly refused: string } => {
  if (record.rows.some((r) => r.phase === "final"))
    return { refused: "the record has its final verdict" };
  if (record.rows.some((r) => r.key === row.key && r.phase === row.phase))
    return { refused: `${row.key} has a ${row.phase} row already` };
  if ((row.phase === "final") !== (row.key === "final"))
    return { refused: "only the key final takes the final phase" };
  if (row.phase === "started" && !journey(row.key))
    return { refused: `${row.key} isn't a journey, so it has no started row` };
  if (
    row.phase === "ended" &&
    journey(row.key) &&
    !record.rows.some((r) => r.key === row.key && r.phase === "started")
  )
    return { refused: `${row.key} ended with no started row` };
  if ((row.phase === "started") !== (row.verdict === "-"))
    return {
      refused: `${row.key} ${row.phase} ${row.phase === "started" ? "with" : "with no"} verdict`,
    };
  return { line: rowLine(row) };
};

const VERSION_0_7_4 = [0, 7, 4];
const GATE_ROW = "gate/";

/** The row that says gate `commit` goes on with a candidate another gate opened. */
export const gateRow = (commit: string, now: string): Row => ({
  key: `${GATE_ROW}${commit}`,
  phase: "ended",
  where: "-",
  run: "-",
  start: now,
  end: now,
  verdict: "read",
  note: "a newer gate goes on with the candidate",
});

/** The commit of the gate that wrote `record`'s last row, or, given `key`, the one that judged it. */
export const gateOf = (record: Record, key?: string): string => {
  const until = key === undefined ? -1 : record.rows.findIndex((r) => r.key === key);
  const rows = until < 0 ? record.rows : record.rows.slice(0, until);
  const last = rows.findLast((r) => r.key.startsWith(GATE_ROW));
  // `open` adds that a dry run's checkout had changes.
  return last?.key.slice(GATE_ROW.length) ?? record.header.runner.replace(/ with changes$/, "");
};

/**
 * The commit a fixed test comes from, which the candidate's checks run at
 * once a result was set aside for its test, or undefined: the candidate's
 * own.  The packages stay the candidate's.
 */
export const testsAt = (record: Record): string | undefined => {
  const last = record.rows.findLast((r) => /^repeat\/\d+\/test$/.test(r.key));
  return last === undefined ? undefined : gateOf(record, last.key);
};

/** The commit whose tests gave result `key`: where its run was dispatched, or what `testsAt` said then. */
export const testedAt = (record: Record, key: string): string => {
  const row = record.rows.find((r) => r.key === key);
  const dispatched = record.rows.find(
    (r) => key.startsWith("ci/") && r.key.startsWith("dispatch/") && r.run === row?.run,
  );
  const before = record.rows.slice(0, row === undefined ? 0 : record.rows.indexOf(row));
  return dispatched?.where ?? testsAt({ ...record, rows: before }) ?? record.header.commit;
};

/** What no package holds: the gate, the landing queue, tests, the journeys, CI and docs. */
const NOT_SHIPPED = [
  /^scripts\/(gate|queue)\//,
  /^scripts\/defender\.ps1$/,
  /\.test\.tsx?$/,
  /^packages\/[^/]+\/test\//,
  /^packages\/(journey|blackbox)\//,
  /^\.forgejo\//,
  /^vitest\.config\.ts$/,
  /^(docs\/.*|[A-Z]+)\.md$/,
];

/** Which of `files` a package may hold, or be made by. */
export const shipped = (files: ReadonlyArray<string>): ReadonlyArray<string> =>
  files.filter((f) => !NOT_SHIPPED.some((p) => p.test(f)));

const parts = (v: string) => v.split(".").map(Number);
const above = (a: string, b: ReadonlyArray<number>) => {
  const x = parts(a);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (b[i] ?? 0)) return (x[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/**
 * Whether `commit` may open a record at `version`, and its number: a
 * release version above 0.7.4 and every other release in `released`, which
 * may list the version itself, saved before its tag; no record
 * names the commit, dry runs included; no record is still open.  Numbers
 * count per version, candidates and dry runs apart.
 */
export const admit = (
  commit: string,
  version: string,
  dryRun: boolean,
  records: ReadonlyArray<Record>,
  released: ReadonlyArray<string>,
): { readonly number: number } | { readonly refused: string } => {
  if (!isReleaseVersion(version)) return { refused: `${version} isn't a release version (x.y.z)` };
  const last = [...released]
    .filter((r) => isReleaseVersion(r) && r !== version)
    .find((r) => !above(version, parts(r)));
  if (!above(version, VERSION_0_7_4) || last !== undefined)
    return { refused: `${version} isn't above ${last ?? "0.7.4"}, the last release` };
  const named = records.find((r) => r.header.commit === commit);
  if (named !== undefined) return { refused: `${commit} was already ${title(named.header)}` };
  const open = records.find((r) => !r.rows.some((row) => row.phase === "final"));
  if (open !== undefined) return { refused: `${title(open.header)} is still open: close it first` };
  const same = records.filter((r) => r.header.version === version && r.header.dryRun === dryRun);
  return { number: 1 + Math.max(0, ...same.map((r) => r.header.number)) };
};

/** The key of CI run `number` of `workflow` (`check.yml`, `release.yml`). */
export const ciKey = (workflow: string, number: number) =>
  `ci/${workflow.replace(/\.yml$/, "")}-${number}`;

/** The key of the gate's own dispatch `label`, whose row names the run it started. */
export const dispatchKey = (label: string) => `dispatch/${label}`;
const PARENT = "parent: ";
/** How a CI row's `where` says its run of the full suite had every screens test on `system`. */
const screensOn = (system: System) => `screens ${system}`;

/**
 * The rows a sweep of the candidate's runs appends, and the keys of the
 * runs still going.  `judged` are the counted runs of the candidate and the
 * gate's release builds of its parent (`judge.ts`); each run that ended
 * gets one row, and one more, `…/rerun`, when it is judged red after its
 * row said otherwise: a job re-run after the gate read it.  Until that
 * re-run ends, its run is going again.
 */
export const sweepRows = (
  record: Record,
  judged: ReadonlyArray<Judged<GateRun>>,
  now: string,
): { readonly rows: ReadonlyArray<Row>; readonly going: ReadonlyArray<string> } => {
  // A run set aside stays judged: only another run replaces it.
  const has = new Map([...record.setAside, ...record.rows].map((r) => [r.key, r]));
  const rows: Array<Row> = [];
  const going: Array<string> = [];
  for (const j of judged) {
    const key = ciKey(j.run.workflow_id, j.run.index_in_repo);
    const was = has.get(key);
    if (j.verdict === "going") {
      if (was?.verdict !== "red" && !has.has(`${key}/rerun`)) going.push(key);
      continue;
    }
    const verdict: Verdict = j.verdict;
    const row = (k: string): Row => ({
      key: k,
      phase: "ended",
      where: `${j.run.commit_sha === record.header.parent ? PARENT : ""}${[...j.systems, ...(j.screens ?? []).map(screensOn)].join(", ") || "-"}`,
      run: String(j.run.index_in_repo),
      start: j.run.created,
      end: now,
      verdict,
      note: `${j.rule} rule: ${j.why}`,
    });
    if (was === undefined) rows.push(row(key));
    else if (was.verdict !== "red" && verdict === "red" && !has.has(`${key}/rerun`))
      rows.push(row(`${key}/rerun`));
  }
  return { rows, going };
};

/** What the record needs of a package, as the candidate's own `packages.json` lists it. */
export interface PackageRow {
  readonly name: string;
  readonly file: string;
  readonly os: string;
  readonly arch?: string;
  readonly install: { readonly by: string };
}

/** Packages old Arroxy 0.7.4 updates from its own updater, so step 3 updates them from it. */
export const FROM_0_7_4: ReadonlySet<string> = new Set(["installer", "appimage", "flatpak"]);

/**
 * Whether `p` is an Intel Mac's package, which the gate's Apple silicon Mac
 * runs translated, slowly.  Steps 4 and 5 don't ask for it.  They test the
 * import from old Arroxy and the opening of older databases, whose code is
 * the same in the Apple silicon package, which still takes both.  The Intel
 * package's own Electron, SQLite and tools aren't tried on old data; steps 2,
 * 3 and 8 and the uninstall still run it.
 */
export const forIntelMac = (p: { readonly os: string; readonly arch?: string }): boolean =>
  p.os === "mac" && p.arch === "x64";

/** New Arroxy's first release: every later candidate has an older database to open. */
export const FIRST_RELEASE = "1.0.0";

/** The packages step 5 opens older releases' databases with: one for each OS and architecture but the Intel Mac's (`forIntelMac`). */
export const OPENS_SAVED: ReadonlySet<string> = new Set(["installer", "dmg", "appimage"]);

/** Of the releases `saved`, those older than `version`, whose databases its users may hold. */
export const olderThan = (version: string, saved: ReadonlyArray<string>): ReadonlyArray<string> =>
  saved.filter((v) => isReleaseVersion(v) && above(version, parts(v)));

/** The CI systems step 1 covers. */
export const SYSTEMS = ["linux", "windows", "macos"] as const;

/**
 * The systems step 1 needs every screens test run on too: in a green run of
 * the full suite that says so, such as the landing's on Linux, or in a green
 * `screens.yml` run (`screensToStart`).
 */
export const SCREENS_SYSTEMS = ["linux", "windows"] as const;

/** The CI workflows whose runs step 1 reads the full suite from: Forgejo's and GitHub's. */
const SUITES = ["check", HOSTED_CHECK];

const ciRows = (record: Record, workflow: string): ReadonlyArray<Row> =>
  record.rows.filter((r) => r.key.startsWith(`ci/${workflow}-`));

/** Whether a green run of one of `workflows`, or one that counts as passed (`unsteadyOf`), covers `what`: a system, or `screensOn` one. */
const covers = (record: Record, workflows: ReadonlyArray<string>, what: string): boolean =>
  workflows.some((w) =>
    [
      ...ciRows(record, w).filter((r) => r.verdict === "green"),
      ...record.rows.filter((r) => unsteadyOf(r)?.red.startsWith(`ci/${w}-`)),
    ].some((r) => r.where.split(", ").includes(what)),
  );

/** The gate's dispatch of `screens.yml` with `system`, one of them or `both`. */
export const screensLabel = (system: (typeof SCREENS_SYSTEMS)[number] | "both") =>
  `screens-${system}`;

/**
 * The systems `pnpm gate step1` still starts `screens.yml` on: those neither
 * the gate's own run nor a green run of the full suite has every screens test
 * on.  While a red `screens.yml` run counts, only the gate's own will do,
 * since that is what sets the red one aside (`uncovered`).
 */
export const screensToStart = (record: Record): ReadonlyArray<(typeof SCREENS_SYSTEMS)[number]> => {
  const red = ciRows(record, "screens").some((r) => r.verdict === "red");
  return SCREENS_SYSTEMS.filter(
    (sys) =>
      !record.rows.some((r) =>
        [dispatchKey(screensLabel(sys)), dispatchKey(screensLabel("both"))].includes(r.key),
      ) &&
      (red || !covers(record, SUITES, screensOn(sys))),
  );
};

/** The dispatch label of try `n` of a run the gate may start more than once, from 1. */
export const tryLabel = (label: string, n: number) => (n === 1 ? label : `${label}-${n}`);

const SUITE_REPEAT = "check-linux-windows";

/**
 * The label `pnpm gate step1` starts our own runners' full suite on Linux and
 * Windows under, with its `system`, or undefined when none is due.  One is due
 * while a red run of it the gate didn't start counts, on GitHub's machines or
 * on our own, such as the landing's, that is newer than each the gate
 * started, since only a run no older sets the red one aside (`uncovered`).
 * One the gate started on `queue` that was cancelled with no failure judged
 * nothing, so it leaves the repeat due.  One on our own is repeated by the
 * queue's jobs, on the queue's runners.
 */
export const suiteRepeat = (
  record: Record,
): { readonly label: string; readonly system: "linux and windows" | "as on queue" } | undefined => {
  const onOurs = ciRows(record, "check").filter(
    (r) =>
      /\b(linux|windows)\b/.test(r.where) &&
      !record.rows.some((d) => d.key.startsWith(dispatchKey("")) && d.run === r.run),
  );
  const red = (rows: ReadonlyArray<Row>) => rows.filter((r) => r.verdict === "red");
  const newest = [...red(ciRows(record, HOSTED_CHECK)), ...red(onOurs)]
    .map((r) => r.start)
    .sort()
    .at(-1);
  if (newest === undefined) return undefined;
  const runOf = (dispatch: Row) =>
    record.rows.find((r) => r.key === ciKey("check.yml", Number(dispatch.run)));
  // A run's start is when Forgejo made it, as `uncovered` reads it, once its row is there.
  const repeats = (d: Row) =>
    d.key.startsWith(dispatchKey(SUITE_REPEAT)) &&
    runOf(d)?.verdict !== "passed_over" &&
    (runOf(d)?.start ?? d.start) >= newest;
  if (record.rows.some(repeats)) return undefined;
  const taken = new Set(record.rows.map((r) => r.key));
  let n = 1;
  while (taken.has(dispatchKey(tryLabel(SUITE_REPEAT, n)))) n++;
  return {
    label: tryLabel(SUITE_REPEAT, n),
    system: red(onOurs).length > 0 ? "as on queue" : "linux and windows",
  };
};

export type State = "green" | "red" | "pending" | "going";

/** One thing a step needs, and where it stands. */
export interface Item {
  readonly key: string;
  readonly state: State;
}

export interface Standing {
  readonly steps: ReadonlyArray<{ readonly step: string; readonly items: ReadonlyArray<Item> }>;
  /** Green only when every item is; red once any row is. */
  readonly verdict: "green" | "red" | "pending";
  /** Keys whose rows ended after the first red row: they can't turn the candidate green. */
  readonly information: ReadonlySet<string>;
}

const PASSING: ReadonlySet<string> = new Set([
  "green",
  "none_older",
  "read",
  "known_issue",
  "not_provable",
]);

/**
 * Where `record` stands: each step's items, from the candidate's
 * `packages` (every package a user installs; the updater's own file is
 * none; `undefined` until the build brings the candidate's table, when
 * steps 2, 3, 4, 5 and 8 and Defender's scans each wait on it), with `running` the keys whose
 * journey's runner still runs and of CI runs still going (`sweepRows`),
 * and `older` the older releases whose databases step 5 opens (`olderThan`).
 * Step 1 waits for the candidate's landing too while it hasn't `landed`.
 */
export const standing = (
  record: Record,
  packages: ReadonlyArray<PackageRow> | undefined,
  running: ReadonlySet<string>,
  older: ReadonlyArray<string>,
  landed = true,
): Standing => {
  const ended = new Map<string, Row>();
  const started = new Set<string>();
  for (const r of record.rows)
    if (r.phase === "ended") ended.set(r.key, r);
    else if (r.phase === "started") started.add(r.key);
  const stateOf = (key: string): State => {
    const r = ended.get(key);
    if (r !== undefined) return PASSING.has(r.verdict) ? "green" : "red";
    if (started.has(key)) return running.has(key) ? "going" : "red";
    return "pending";
  };
  const item = (key: string): Item => ({ key, state: stateOf(key) });
  const redRuns = (workflow: string): ReadonlyArray<Item> =>
    ciRows(record, workflow)
      .filter((r) => r.verdict === "red")
      .map((r) => ({ key: r.key, state: "red" }));
  const goingRuns = (workflow: string): ReadonlyArray<Item> =>
    [...running]
      .filter((k) => k.startsWith(`ci/${workflow}-`))
      .map((key) => ({ key, state: "going" }));
  const installed = (packages ?? []).filter((p) => p.install.by !== "updater");
  const perPackage = (
    step: string,
    items: (p: PackageRow) => ReadonlyArray<Item>,
    asked = installed,
  ) =>
    packages === undefined || asked.length === 0
      ? [{ key: `${step}/the build's packages`, state: "pending" as const }]
      : asked.flatMap(items);
  // Steps 4 and 5 don't ask for the Intel Mac's package, so a row of it there counts for nothing.
  const withoutIntel = installed.filter((p) => !forIntelMac(p));
  const unasked = (key: string) =>
    /^[45]\//.test(key) && installed.some((p) => forIntelMac(p) && p.file === key.split("/")[1]);
  const real = (label: string): Item => {
    const run = item(`6/${label}`);
    if (run.state !== "red" || !ended.has(run.key)) return run;
    return { key: run.key, state: stateOf(`6/${label}/call`) };
  };
  // An unsteady failure is read before the candidate closes.
  const unread = record.rows.flatMap((r) => {
    const of = unsteadyOf(r);
    return of === undefined ? [] : [item(readKey(of.n))];
  });
  // Red until the maintainer's call ships what Defender flags.
  const defender = (key: string): Item =>
    stateOf(`${key}/call`) === "green" ? { key, state: "green" } : item(key);
  const asked = (record.header.asks ?? []).flatMap((name) =>
    name === SCAN
      ? perPackage(
          SCAN,
          (p) => [defender(`${DEFENDER}${p.file}`)],
          installed.filter((p) => p.os === "win"),
        )
      : [item(name)],
  );
  const listed = [
    {
      step: "1",
      items: [
        ...SYSTEMS.map((s): Item => ({
          key: `1/${s}`,
          state: covers(record, SUITES, s) ? "green" : "pending",
        })),
        ...SCREENS_SYSTEMS.map((sys): Item => ({
          key: `1/screens ${sys}`,
          state:
            covers(record, ["screens"], sys) || covers(record, SUITES, screensOn(sys))
              ? "green"
              : "pending",
        })),
        ...unread,
        ...[...SUITES, "screens"].flatMap((w) => [...redRuns(w), ...goingRuns(w)]),
        ...(landed ? [] : [{ key: "1/landing", state: "pending" as const }]),
      ],
    },
    {
      step: "build",
      items: [
        item("build/candidate"),
        item("build/parent"),
        ...redRuns("release"),
        ...goingRuns("release"),
      ],
    },
    {
      step: "2",
      items: perPackage("2", (p) => [item(`2/${p.file}`), item(`uninstall/${p.file}`)]),
    },
    {
      step: "3",
      items: perPackage("3", (p) => [
        item(`3/${p.file}/from-parent`),
        ...(FROM_0_7_4.has(p.name) ? [item(`3/${p.file}/from-0.7.4`)] : []),
      ]),
    },
    { step: "4", items: perPackage("4", (p) => [item(`4/${p.file}`)], withoutIntel) },
    {
      step: "5",
      items:
        older.length === 0
          ? // After the first release none older is a database lost, not a pass.
            olderThan(record.header.version, [FIRST_RELEASE]).length === 0
            ? [item(NONE_OLDER)]
            : [{ key: `5/${FIRST_RELEASE}'s database`, state: "pending" as const }]
          : perPackage(
              "5",
              (p) =>
                OPENS_SAVED.has(p.name) ? older.map((v) => item(`5/${p.file}/from-${v}`)) : [],
              withoutIntel,
            ),
    },
    { step: "6", items: [real("signed-in"), real("anonymous")] },
    { step: "8", items: perPackage("8", (p) => [item(`8/${p.file}`)]) },
    ...(asked.length === 0 ? [] : [{ step: "asked", items: asked }]),
  ];
  // What a dry run left out is red in its step, so nothing it skipped passes.
  const steps = listed.map((s) => ({
    ...s,
    items: [
      ...s.items,
      ...[...ended.values()]
        .filter((r) => r.verdict === "skipped" && r.key.startsWith(`${s.step}/`))
        .map((r): Item => ({ key: r.key, state: "red" })),
    ],
  }));
  // What the maintainer ships as a known issue isn't red.
  const shipped = (r: Row) => stateOf(`${r.key}/call`) === "green";
  const firstRed = record.rows.findIndex(
    (r) =>
      !unasked(r.key) &&
      ((r.verdict === "red" && !shipped(r)) ||
        r.verdict === "skipped" ||
        (r.phase === "started" && !ended.has(r.key) && stateOf(r.key) === "red")),
  );
  const information = new Set(
    firstRed < 0
      ? []
      : record.rows
          .slice(firstRed + 1)
          .filter((r) => r.phase === "ended")
          .map((r) => r.key),
  );
  const all = steps.flatMap((s) => s.items);
  const verdict = all.some((i) => i.state === "red")
    ? "red"
    : all.every((i) => i.state === "green")
      ? "green"
      : "pending";
  return { steps, verdict, information };
};
