// Lands branches on `next` through the landing queue: the one way batches
// move `next`, so `next` only ever holds a commit whose run on `queue`
// passed on Linux and Windows.
//
//   node scripts/land.ts <branch> [--keep] [--front|--after <parent>] [--closes <item>]... [--unreviewed "<why>"]   land a branch
//   node scripts/land.ts                    move the queue until no entry waits; 3 with the usage when none waits at the start
//   node scripts/land.ts --status           show the queue; changes nothing
//   node scripts/land.ts --withdraw <branch>  withdraw a landing that waits
//   node scripts/land.ts --wait <branch>    follow a landing, not owning it
//   node scripts/land.ts --resume-gone      land the entries whose callers are gone
//   pnpm land …                             the same
//
// Run `land <branch>` once, in the background, as the whole command, as
// `ci-wait`: its exit code is the verdict, and a pipe or a command chained
// after it replaces it.  Run it from the branch's own worktree or from any
// other folder of the repo.  Don't rebase the branch because `next` moved:
// the queue replays it onto `next`.
//
// The landing runs in the process that was started, and needs no other to
// live: killing it, or its shell, pauses the landing.  Its entry stays in the
// queue; `pnpm land <branch>` resumes it, and `--status` names each whose
// caller is gone.  `pnpm land --resume-gone`, which the watch job runs when
// `--status` names one, takes over every entry whose caller is gone and
// follows each, in join order, to its landing or ejection in one process,
// finishing each as its caller would (step 4, or --keep's reset: an entry
// remembers `--keep`); it exits 0 when all landed, else with the first other
// code, and 0 when no entry's caller is gone.  `pnpm land --wait <branch>`
// follows the branch's entry, or reports how its entry left, without
// joining, checking or withdrawing, so a caller that must end can reattach
// to it later; it finishes the landing as above and exits as `land` would
// (2 when the queue's records hold no landing of the branch).  The records
// and logs are in the clone's `land-queue` folder of its git folder.
//
// `land <branch>`, in order:
//  1. Refuses unless the branch is held by a worktree other than the main
//     checkout, that worktree has nothing uncommitted, the branch is pushed to
//     `forgejo` with nothing local beyond it, has commits beyond `next`, and
//     none of them is a merge.  A checkout that lacks a change `next` made to
//     `pnpm land`'s own files (`landFiles`) follows rules the queue and CI no
//     longer do, so `land` runs next's `scripts/` in its place, unpacked into
//     the clone's `land-queue/next-<sha>`, with the same arguments, and ends
//     with its exit code; only when that can't be set up does it refuse, saying
//     to fast-forward that checkout, or rebase the branch, first.
//     Refuses (3), before anything is run, a branch none of whose commits
//     beyond `next` carries a `Reviewed: <the review>` trailer, unless it
//     changes only docs and tests (`docsOrTest`): a fresh reviewer read the
//     whole change, and the trailer names where.  `--unreviewed "<why>"`
//     lands it anyway and writes `unreviewed <branch> at <commit>: <why>` to
//     the queue's log, which `--status` lists for the last day and the flow's
//     digest counts; `--front` is no exception.
//     Runs the removed-test guard (`pnpm
//     tests-removed`) on the branch, as the gate's first step does, and stops
//     with 7 when it fails, before joining.  On a Mac, check:static and the
//     related tests below each wait for a slot of its heavy-work limit
//     (heavy.ts) first.  Then `pnpm check:static` there,
//     which refuses (3) with its output when it fails: a typecheck, lint or
//     format error found in the queue would cost every branch in the stack
//     its run; and then `vitest related` for the files the branch changed, in
//     the in-process project (no journeys, no tests that start processes),
//     on the branch merged onto next as it is now when next has moved past
//     the branch's base, so a test next gained since is run too, which
//     refuses (3) with the failures for the same reason (the join's record
//     in the queue's log names the tree they passed on; a branch that deletes
//     or renames a test file also runs the tests of vitest.config.ts's lists,
//     which a missing file breaks, and one that changes the renderer's source
//     also runs the tests that scan it from disk, which no import names:
//     queue/imports.ts, `RENDERER_SOURCE_SCANS`); and then, for a branch that lifts a
//     quarantine (removes a `// quarantine:` comment and its skip from a test
//     file), that test ten times in a row on the runner kind it was skipped on,
//     through manual.yml (queue/quarantine-lift.ts), which refuses (3) when one
//     fails or the ten can't be run, the queue idle or not; and then the
//     real-tool tests
//     (`*.tools.test.ts`) that reach the branch's changes, which only the
//     gate's runners can run: through manual.yml on the tree the related
//     tests ran on (the branch merged onto next when it merges), one check
//     of all those files on a Linux runner and, only for a branch whose
//     change touches what Windows does differently (the rule is
//     queue/windows-matters.ts's; any other branch says "its change touches
//     nothing Windows does differently"), one on the Windows runner of the
//     queue's journeys, once Linux's passes (queue/tools-check.ts); it
//     refuses (3) with the failures when a test failed on either (on Windows
//     a test past its limit is one: the queue's run holds the tests to it
//     there), except for the tests `next` fails too: the failing files run
//     again on next's tree on that runner, and a test that fails there as
//     well is next's, named with who last changed its file; a rerun with no
//     verdict leaves every failing test the branch's; the Linux check also
//     runs the screens tests the branch changed and those that show a screen
//     folder it changes or reached through imports, when they are few
//     (queue/join-tests.ts, `screensTests`: the others are counted and left
//     to the queue's run), and joins the branch without a check that has no
//     verdict in 25 minutes or can't run, saying why; not for a branch landed
//     with --front, nor while the queue is idle, where a red ejects only the
//     branch (a join that finds the queue busy after all runs them first);
//     behind a waiting parent (`--after`) the related tests take only the
//     branch's own diff from the parent's vetted commit.  A passed Windows
//     run that recorded a test of the branch's own files past 40% of its
//     limit, which the queue's run ejects a branch for, refuses (3) with the
//     time (queue/slow-own.ts); Linux's run is not judged.
//     Before it joins it names each waiting entry its changes conflict with
//     (not for --front), and says to base the branch on that entry and land
//     it with `--after`: the later of two that conflict is ejected with 4
//     once the other lands.  The queue itself never puts two that conflict in
//     one stack.
//  2. Joins the queue at once with that commit: one entry per branch, in join
//     order, whose range runs from where the branch left `next` to that
//     commit.  Only the run on `queue` gates a landing: the branch's
//     own run, if any, is not waited for.
//  3. Waits in the queue until its entry lands or leaves it, printing its
//     place, its stack, the stack's run link and each step of a search.
//  4. Landed, without --keep: deletes the branch, locally and on `forgejo`,
//     and removes its worktree unless a process other than the landing, its
//     caller, their parents and an idle shell runs from it (`lsof +D`); then it says so,
//     and the caller removes it later with `git worktree remove <folder>`
//     from outside it.  A worktree that stays is detached, since git can't
//     delete a checked-out branch.  A caller running from a removed worktree
//     must `cd` out of it: its folder is gone.
//
// The queue.  Up to 4 waiting entries, in join order, are replayed onto
// `next` one after another (scripts/queue/replay.ts): a commit whose parent
// is unchanged is kept, so a lone branch on the `next` it left is its own
// commit; the others become new commits with the same author, committer,
// dates and message, the same whoever builds them.  Each prefix of that
// stack has a tip.  A tip is pushed to the branch `queue` on `forgejo`,
// whose run covers Linux and Windows, and `next` fast-forwards (never
// forced) to the largest prefix whose `queue` run passed.  The whole stack
// is tried first; when it fails, the prefix that halves the smallest failed
// one is tried, one run each, until the first entry alone fails: that entry
// is ejected (8) and the rest stay queued.  A tip's verdict is its newest
// `check.yml` run on `queue`: success passes, failure (a timeout included)
// is red, and a cancelled one is red only if a job recorded a failure.
// `queue` is pushed only while no run on it is going, nor one of its last
// push or dispatch may still show (3 minutes), since a push cancels that
// run: a stack closes when its run starts.  It is never pushed with a
// commit that had a `queue` run: a red commit stays red.  A pushed tip whose
// run doesn't show within 3 minutes, or ended with nothing tested (cancelled
// with no failure, or skipped), gets one dispatch of `check.yml` on `queue`;
// if that gives no verdict either, or a run is still going an hour after a
// runner last took it up (a run waiting for a runner, before its first job or
// between jobs, is waited for, up to 6 hours), the queue stops, saying what a person must do to move it again.  An entry that conflicts with `next` is
// ejected (4); one that conflicts only with an entry ahead of it waits for
// that one to land.  An entry none of whose changes is left once replayed has its
// changes on `next` already (0).
//
// A red run.  The first move that sees a stack red records its run and what
// its jobs recorded, and says, in the state's log, to the callers of its
// entries and to drivers, who each failing test file points at: the
// stack's branches whose changes touch it; or none, so it fails on `next`
// itself or flaked, with who last changed it on `next` (the branch whose
// landing brought that commit, or the commit); or, when it also failed in
// other red stacks since `next` last moved and all of them hold some of the
// same branches, those branches, one of which breaks it through code the
// test's file doesn't name.  A test file that failed,
// touched by no branch, in two red stacks with no branch in common since
// `next` last moved fails on `next` itself, or flakes that often: when the
// smallest red stack failed in such a test, the queue stops rather than
// eject every branch in turn, naming the test and who last changed it.
// Its fix or quarantine lands with --front.
//
// A test slower than 40% of its limit in a stack's run fails the run when a
// branch of the stack added or retitled it (its title is in the lines the branch
// added, or its file is new) and none of the
// job's latest 5 queue runs saw it that slow (scripts/ci-gate.ts): the report
// names it as a failing test, so the branch that wrote it is blamed as for any
// other, at once when the test is in a file one entry of the stack changed:
// a run alone on a quiet runner is not the load of a queue run, so it clears
// nothing.  Before anyone is ejected for it, when every failing line of the
// red stack is a headroom line in one test file that points at no one entry
// (several entries changed it, or none), that file runs alone (manual.yml,
// `headroom: alone`) on the tip of the red stack, on the kind of runner it was
// slow on (the Windows suite's own, the Windows journeys' or Linux's) with the
// daemon on what the gate ran it on, bar the Linux journeys' second pass on
// Electron, which it runs on Node: still past 40% there, the search halves
// as for any red; under it, the run was loaded, nobody is ejected, and
// the stack gets one more run of its own (a dispatch of check.yml on `queue`),
// whose red is blamed as any red.  A stack whose slow tests are in several
// files, or in one that can't run alone (`runsAlone`), is blamed with no such
// run.
//
// Each red stack's report, in the callers' lines and in `--status`, also names each
// failing test with the job that failed it and the first line of its error
// (`failureHeadlines`), so a person reads that before any log.
//
// Blame.  A red stack of two entries or more whose failing test files are
// all changed by one and the same entry of it, and by no other, ejects that
// entry at once (8) with no halving: the others stay and are tested again
// without it.  The state's log and the entry's caller say it was ejected on
// blame and in which files, so the owner of a branch that is innocent (a flake
// the file's changer happened to be in, or a break through other code) lands
// it again with `pnpm land <branch>`.  When the failing test files are
// changed by several entries or none, the queue runs them alone, on Linux or on
// the Windows runner kind of the job that failed them (`manual.yml`, on a branch
// `probe/<tip>-<time>` each, about a minute on Linux) on the tip of
// each prefix of the stack, and, when no entry changed or reaches them, on `next`'s own tip as the control, before any
// stack takes the time of a full run: when the whole stack's tip fails them
// alone, and `next`'s does not, the first prefix to fail them
// ejects its last entry on blame (8), the state's log saying it fails alone
// on that entry's tip and passes alone on the one before.  A control that
// fails them too says that no entry's changes break them: next itself is red,
// so the queue stops, no one is ejected, and the stop says who last changed
// the files and what landed last on `next`, to fix or quarantine them on a
// branch landed with `--front`.  A lone entry whose failing test files no
// entry changed (nor reaches) gets the control alone before it is ejected: the
// same stop when it fails, and the entry judged as before when it passes.
// Runs under a check.yml step's environment (a queue run's ARROXY_SCREENS)
// are not reproduced alone, so a failure that comes of one is not found this
// way.  The runs are
// waited for 15 minutes; a tip with no run, a control with no verdict and a
// failure that ends with no verdict keep the halving, as do failing files that
// failed on different runner kinds, a stack with no failing test
// file and a file
// that can't run alone (`runsAlone`: a packaged journey, a shell journey on
// Linux), which every tip would fail; a lone entry whose file can't run alone
// is ejected as before.  A file that passes alone on the whole stack's tip is a
// flake or a failure of the full run, which no entry breaks: the stack gets
// one more run of its own (a
// dispatch of check.yml on `queue`), once, unless `queue` holds another stack,
// which halves.  When that passes, the stack lands, and the state's log files
// each failing test as a flake (`flake in <jobs>: <test>: red <link>; green
// <link>`, for whoever tracks flakes to read); when it fails again, the search
// halves as for any red, with no third run, and no half of it is searched or
// run again for that file.  A failing test file no entry changed counts as
// changed by the entry whose changes it imports, directly or through other
// files (read from the source text at the stack's commit, scripts/queue/
// imports.ts), or, for a screens test, whose changes draw screens, when that
// is one entry, and every other red stack the file failed in holds that
// entry's branch; the report says it imports the code or shows the screens.
// A changed file that nearly every test beside the failing one imports, such
// as the folder's harness, names no one: any failure there would.
//
// Nothing drives the queue and nothing locks it: every `land` moves it the
// same way, deciding from the state, `next`, `queue` and their runs (one
// pure function, scripts/queue/decide.ts), recording the decision by
// compare-and-swap and then carrying it out.  Each effect is safe to repeat,
// so the queue moves while any caller waits, and a caller that dies midway
// leaves nothing the next can't finish.  `pnpm land` with no branch moves it
// until no entry waits, for a queue whose callers are gone ("stalled" in
// `--status`), and exits 0.  An entry whose caller is gone (by PID and start
// time) stays and lands or is ejected without it, its branch and worktree
// staying for later; `pnpm land <branch>` takes it over.  Only
// `--withdraw` ends an entry that no stack holds.
//
// The state is a commit at `refs/land-queue/state` in this clone, with a
// version: a `land.ts` of another version refuses (3), except that version 2
// reads version 1, and that `--wait` and `--status` of a checkout older than
// next's run next's `land.ts` in its place, which reads it.  Its log, `git log
// -p refs/land-queue/state`, records every join, push, `next` move, landing
// and ejection (scripts/queue/store.ts).
//
// `land <branch>` again (after a kill, say): a branch whose commit landed exits 0 with its link,
// doing step 5 (one that landed as its own commit is found in the state's
// log once its entry has left the state); one whose entry waits takes the
// entry over; one with a newer commit than its waiting entry's puts it in
// place of the entry's, keeping its place, and the caller following the old
// commit gives up (2); unless the entry is in a stack: then it follows the
// stack, and the newer commit waits on the entry.  A stack holding the older
// commit that passes lands it, and the newer commits stay, on the branch and
// on `forgejo`, for the next landing; once every stack holding it has
// failed, the newer commit takes its place, keeping its place, and is tried
// rather than the older one's ejection repeated.
//
// --keep: after landing, leaves the worktree and resets the branch in it to
// its landed commit (`git reset --keep`) when the branch is still at the
// commit that passed, else prints the rebase that puts its newer commits on
// the landed one; and deletes `forgejo/<branch>`, so its next push starts a
// new run.  For a batch that lands a part and keeps working on the branch.
// Without --keep, a branch that moved past the commit that passed lands
// that commit, and the branch and its worktree stay.
//
// --withdraw <branch>: ends a landing that waits, and kills no process: the
// branch's waiting entry, if no stack holds it, is withdrawn (its caller, if
// running, says so and exits 2); so is a `starting` record that an older
// `land` left, from when a landing waited for its branch's own run, which
// nothing writes now.
// An entry in a stack under test is refused (3): it lands or is ejected with
// the stack; but while the queue is stopped, which lands no stack until it
// moves again, the entry is withdrawn from its stack too, so a branch known
// to cause the stop leaves without a quarantine, and once the queue moves
// again the others are tested without it.  Nothing waiting for the branch is refused
// (3).  Exits 0 when it withdrew.
//
// --front: the entry goes first, for the fix or quarantine of a test that
// fails whoever is in a stack (CONTRIBUTING.md, Tests): once no stack's run
// is under way and no red stack is being searched, it moves ahead of every
// other waiting entry, so a stack in flight that passes still lands first,
// and a search ends with its ejection rather than starting over with the
// entry in every stack.  The state's log says who asked.  An entry already
// in a stack can't be moved: --front then refuses (3) and changes nothing, so
// the caller never mistakes a landing that follows the old entry for one that
// goes first.  `--status` marks an entry asked to go first with "front".
//
// --after <parent>: for a branch that carries another's commits and lands
// behind it.  Its entry joins now, right behind the parent's entry, and goes
// into a stack only after the parent's: it never lands the parent's commits
// by itself.  When the parent lands, the queue rebases the entry onto the new
// `next` as it does any waiting entry; when the parent's entry leaves the
// queue without landing (ejected, conflict, withdrawn), the entry is ejected
// with it (8), saying so.  Nothing waiting for the parent: it joins as
// usual.  Not with --front.
//
// --closes <item>, once per item: the tracker items the landing finishes,
// each one word as the tracker writes it.  Commits name no item; the state's
// log line for the landing ends `; closes <item>, …`, and whoever keeps the
// tracker closes them from there.  Landing again adds to them.
//
// --status prints, one item a line:
//   next <sha>, queue <sha>|none
//   (a checkout whose land lacks a change next made to land's own files runs next's copy of --status in its place, or refuses with the command to update)
//   waiting:  (or "no entry waits"), in about the order stacks take them (queue/decide.ts, `lineup`): the stack last pushed, then those asked to go first, then the rest
//     <place>. <branch> <commit> [(then <newer commit>)], joined <time>[, front, asked by <who>: goes ahead of ... once ...][, after <parent>][, parked since <time> until next moves: <stack> failed in <files>, which no branch of its stack changed], caller <pid> running|gone: pnpm land <branch> resumes it
//   starting:                               an older `land` waiting for its branch's own run (none now)
//     <branch> <commit>, waiting for its own run since <time>, caller <pid> running|gone: pnpm land <branch> resumes it
//   in flight: <tip> (<branches>) on queue: <no run yet|going|passed|red|cancelled> [<link>]
//   red: <tip> (<branches>): <link>          each failed prefix still queued
//     <file>: <who it points at>            each failing test of a red one
//   stopped: <why>                          the queue can't move on its own, and what to do
//   stalled: no live caller: run `pnpm land` to drive it
//   last day:
//     <time> <how an entry left the queue>  from the state's log
//   unreviewed landings, last day:          each branch that joined with --unreviewed, and why
//     <time> unreviewed <branch> at <commit>: <why>
//   join refusals, last day:                each test that refused a join, whose branches were never queued
//     [triage today: ]<file> > <test>: <n> branches (<names>)   "triage today" when two or more branches' joins it refused
//   headroom: tests past 40% of their limit, and slow files that start late, in next's runs
//     <time> of <limit>: <test> (<job>); <who last changed its file>
//     <time>, not on vitest.config.ts's slowestFirst: <file> (<job>); <who last changed it>
//     <job>: unreadable: <why>               its logs' tests couldn't be read
//     <job>: <n> more not shown, as its status is cut short; the whole list is in its job's log: <link>
//   slow for good: tests past 40% in 3 or more of their job's last 5 queue runs, which fail no run; each is an item for its owner, due in 3 days
//     <test> (<job>): past 40% in <n> of its job's last <m> queue runs; <who last changed its file>
//   exempt list (scripts/headroom-exempt.ts): each entry whose test was under 40% in 3 of its job's last 5 queue runs
//     <test> (<job>): can leave the exempt list: under 40% in <n> of its job's last <m> queue runs
// Times are UTC.
//
// Forgejo out of reach (git can't connect, or its API fails), and in step 1
// another fetch holding a ref's lock, is ridden out for 30 minutes in a row
// (`ci-wait`'s `OUTAGE_MS`) before a landing gives up; any other failure
// stops it at once.
//
// Exit 0: landed, or its changes were on `next` already; the landed commit
// and its run's link are printed last.
// Exit 2: no verdict.  Its message says whether the entry stays in the
// queue: yes for Forgejo out of reach or refusing the token after
// joining, and for a stopped queue, which tells only the callers of the stack
// it stopped on (the others wait on, as it moves again once a person has done
// what it says).  An entry that stays lands with whoever moves the queue
// next; land it again, or run `pnpm land`, to follow it.  Anything else that
// goes wrong after joining, such as git failing, says so, and the caller
// withdraws its entry unless it is in a stack, so one entry that breaks every
// move can't hold the queue up.  Also a landing withdrawn (`--withdraw`), or
// taken over by a newer `land` of the branch with a newer commit.
// Exit 3: refused before anything changed: step 1, a usage error, a state
// of another version, `--withdraw` with nothing to withdraw, or anything
// going wrong before joining.
// Exit 4: the branch conflicts with `next`: rebase it on `forgejo/next`,
// push it and land it again.  The branch is as it was.
// Exit 5: Forgejo refused a push of `next` or `queue` for a reason other
// than its having moved; the entry stays.
// Exit 6: still waiting: `land <branch>` and `--wait <branch>` stop
// following after 110 minutes (`FOLLOW_MS`), before an agent's 2-hour
// background limit ends them.  The entry stays and lands without the
// caller, which a watch's `--resume-gone` takes over; follow it with
// `pnpm land --wait <branch>`, which may exit 6 again.
// Exit 7: the removed-test guard failed or couldn't run, before any wait;
// what it printed says which, and its findings are what the branch's
// commit messages must name.
// A red stack whose failing tests no branch of it changed doesn't eject the
// branch it reaches by elimination, the last entry left once the others'
// prefixes passed and landed: that stack's tip is its commit on the `next`
// they made, whose run is never repeated, so the old red would stand for a
// flake.  The entry is parked (`parked` on it): every stack that would replay
// it to that same commit skips it, and the first that replays it to another,
// after any landing moves `next`, tests it for the first time.  Red again, it
// is ejected as any.  With nothing else to move `next`, the queue stops after
// 30 minutes with the tests' names and "quarantine them", whose landing with
// --front moves `next`.  A stack of the entry alone is ejected, as observed.
// Exit 8: ejected: its stack's run failed with the branch first in it.  It
// prints the run's link and failing tests, and that it may be a flake when
// the branch changes none of their files and no failing test points at it,
// through the red stacks it was in.
// Landing the same tree again on an unmoved `next` makes the same commit, whose run is never repeated, so
// it is ejected at once: land again once `next` has moved, or once the
// failing test is fixed or quarantined (CONTRIBUTING.md, Tests), or after
// amending the branch.  It prints the command for a Windows run on request
// (manual.yml).
// Trouble in step 4 is printed and never changes exit 0.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  isRunning,
  OUTAGE_MS,
  outageClock,
  POLL_MS,
  Refused,
  type Run,
  type Status,
} from "./ci-wait.ts";
import { exempt } from "./headroom-exempt.ts";
import { recentSeen, type Seen } from "./headroom-history.ts";
import { jobOfVerdict } from "./screens-run.ts";
import { diffNames, git, gitOk } from "./git.ts";
import { pnpmSync } from "./launch.ts";
import { realWorld, take } from "./heavy.ts";
import {
  FAILING_RUNS,
  jobOfHeadroom,
  decodeSeen,
  readCut,
  readFlagged,
  readUnlisted,
  RECENT_RUNS,
  seenContext,
  seenCut,
  seenKey,
  SHARE,
  UNREADABLE,
} from "./headroom.ts";
import {
  type Action,
  ahead,
  mayGoAhead,
  blame,
  broughtBy,
  concerns,
  decide,
  type Ejection,
  PARK_MS,
  type Probe,
  confirmed,
  probed,
  searchStart,
  failedAlone,
  fileList,
  failureHeadlines,
  failingFiles,
  failingTests,
  headroomRed,
  isOutcomeLine,
  runsAlone,
  idleQueue,
  joinTakingOver,
  lineup,
  mayBeFlake,
  noteRed,
  type Confirm,
  type Prefix,
  record,
  type Red,
  refusalsOf,
  refusedLines,
  type RefusedWhere,
  renew,
  settle,
  soleSuspect,
  aloneFirst,
  type StackVerdict,
  stackOf,
  staked,
  withdraw,
  withdrawUnstaked,
} from "./queue/decide.ts";
import {
  failuresOf,
  type Forgejo,
  forgejoApi,
  forgejoGit,
  haveCommit,
  OutOfReach,
  PROBE_WORKFLOW,
  isProbeBranch,
  probeBranch,
  probeVerdict,
  push,
  QUEUE,
  queueRun,
  REMOTE,
  remoteHeads,
  stackVerdict,
  windowsRunCommand,
  WORKFLOW,
} from "./queue/forgejo.ts";
import {
  importClosure,
  RENDERER_SOURCE_SCANS,
  runsRenderer,
  screensTest,
  sharedBeside,
} from "./queue/imports.ts";
import { replay } from "./queue/replay.ts";
import { NOT_RELEVANT, touchesWindows } from "./queue/windows-matters.ts";
import {
  CHECK_ABANDONED_MS,
  checkBranchAt,
  type ToolsCheck,
  toolsCheck,
  type ToolsRunner,
} from "./queue/tools-check.ts";
import { asPattern, type Lift, LIFT_PASSES, liftedQuarantines } from "./queue/quarantine-lift.ts";
import { judgeSlow } from "./queue/slow-own.ts";
import { authoredTests } from "./ci-gate.ts";
import {
  SCREENS_REACHED_MAX,
  type ScreensSet,
  screensTests,
  readingTests,
  toolsTests,
} from "./queue/join-tests.ts";
import {
  type Caller,
  callerOf,
  type Entry,
  history,
  isAlive,
  psLocalStart,
  psStart,
  readState,
  STATE_REF,
  type State,
  transact,
  VersionMismatch,
} from "./queue/store.ts";

export { outOfReach } from "./queue/forgejo.ts";

/**
 * The files `pnpm land` runs in the checkout at `root`, as repo paths:
 * `scripts/land.ts`, the modules it loads, directly or through each other,
 * and the scripts beside them it starts (by `import.meta.dirname`).
 * Read from the checkout's own sources, so a module a branch adds is among
 * them through the file that loads it, with no list to keep.
 */
export const landFiles = (root: string): ReadonlyArray<string> => {
  const found = new Set<string>();
  const visit = (file: string): void => {
    if (found.has(file)) return;
    // A file an import names is land's even where this checkout lacks it.
    found.add(file);
    let source: string;
    try {
      source = readFileSync(join(root, file), "utf8");
    } catch {
      return;
    }
    const specs = [
      ...source.matchAll(/^(?:import|export)\b[^;]*?\bfrom "(\.{1,2}\/[^"]+)"/gms),
      ...source.matchAll(/join\(import\.meta\.dirname, "([^"]+\.ts)"\)/g),
    ];
    // Repo paths as git writes them, `/` on every system.
    for (const [, spec] of specs) visit(posix.join(posix.dirname(file), spec ?? ""));
  };
  visit("scripts/land.ts");
  return [...found];
};

/**
 * The newest commit on `next` that changes the files `pnpm land` runs in
 * the checkout at `dir`, any folder of it (`landFiles`, their tests aside)
 * and that the checkout at `dir`, any folder of it, lacks, as its short hash
 * and title; a copy of the same change, as the queue's replay makes, counts
 * as had.  Undefined when it lacks none, or when git can't tell, which never
 * stops a landing.
 */
export const staleBy = (dir: string, next: string): string | undefined => {
  try {
    const line = git(
      [
        "log",
        "-1",
        "--format=%h %s",
        "--cherry-pick",
        "--right-only",
        `HEAD...${next}`,
        "--",
        ...landFiles(git(["rev-parse", "--show-toplevel"], dir).trim()).map((f) => `:(top)${f}`),
        ":(top,exclude)*.test.ts",
      ],
      dir,
    ).trim();
    return line === "" ? undefined : line;
  } catch {
    return undefined;
  }
};

/**
 * Runs `next`'s own `pnpm land` with `argv` from `cwd`, for a checkout whose
 * land is older than next's (`staleBy`): its `scripts/` folder, which
 * `landFiles` reads from, is unpacked from `next` into the clone's
 * `land-queue/next-<sha>` once, and `node` runs `scripts/land.ts` there, so
 * the landing follows the rules the queue and CI follow.  Says so on `out`.
 * Returns that run's exit code; undefined when next's can't be set up, or
 * when this already is next's (`LAND_FROM_NEXT`), so a copy never starts
 * another.
 */
export const rerunFromNext = (
  cwd: string,
  next: string,
  stale: string,
  argv: ReadonlyArray<string>,
  out: (line: string) => void,
  /** When this landing stops following (`LandDeps.until`), which next's keeps. */
  until: number,
): number | undefined => {
  if (process.env["LAND_FROM_NEXT"] !== undefined) return undefined;
  try {
    const folder = join(
      resolve(cwd, git(["rev-parse", "--git-common-dir"], cwd).trim()),
      "land-queue",
    );
    const sha = git(["rev-parse", `${next}^{commit}`], cwd).trim();
    const dir = join(folder, `next-${sha.slice(0, 12)}`);
    if (!existsSync(join(dir, "scripts", "land.ts"))) {
      mkdirSync(folder, { recursive: true });
      const part = `${dir}.${process.pid}`;
      rmSync(part, { recursive: true, force: true });
      // Git writes the files itself, from a throwaway index: no tar, whose
      // `C:` a Windows path starts with reads as a host.
      const index = `${part}.index`;
      const env = { ...process.env, GIT_INDEX_FILE: index };
      try {
        git(["read-tree", "--prefix=scripts/", `${sha}:scripts`], cwd, env);
        git(["checkout-index", "-a", `--prefix=${part.replaceAll("\\", "/")}/`], cwd, env);
      } finally {
        rmSync(index, { force: true });
      }
      renameSync(part, dir);
      for (const old of readdirSync(folder))
        if (old.startsWith("next-") && join(folder, old) !== dir)
          rmSync(join(folder, old), { recursive: true, force: true });
    }
    out(
      `this checkout's pnpm land is older than next's (${stale}): running next's, ${sha.slice(0, 10)}, in its place`,
    );
    const run = spawnSync(
      process.execPath,
      [...process.execArgv, join(dir, "scripts", "land.ts"), ...argv],
      {
        cwd,
        stdio: "inherit",
        env: { ...process.env, LAND_FROM_NEXT: sha, LAND_UNTIL: String(until) },
      },
    );
    return run.status ?? undefined;
  } catch {
    return undefined;
  }
};

export const LANDED = 0;
export const NO_VERDICT = 2;
export const REFUSED = 3;
export const CONFLICT = 4;
export const PUSH_REFUSED = 5;
export const STILL_WAITING = 6;
export const TESTS_REMOVED = 7;
export const EJECTED = 8;

/**
 * How long one `land <branch>` or `--wait <branch>` follows its entry
 * before it exits STILL_WAITING, the entry staying: an agent's background
 * command is ended at 2 hours, and a caller ended there costs a wake and a
 * reattach, where one that exits says how to follow on.
 */
export const FOLLOW_MS = 110 * 60_000;

/** What a landing reads and writes beyond git: Forgejo's API, the process table, the terminal. */
export interface LandDeps {
  readonly forgejo: Forgejo;
  /** Whether a process other than this one, its parents and an idle shell runs from `folder`. */
  readonly busy: (folder: string) => boolean;
  /** The removed-test guard's verdict on `branch`, checked out in `folder`, and what it printed. */
  readonly testsRemoved: (folder: string, branch: string) => { ok: boolean; text: string };
  /** The `Reviewed:` trailers of the commits `base..tip`, in the checkout `folder`: what each names. */
  readonly reviews: (folder: string, base: string, tip: string) => ReadonlyArray<string>;
  /** `pnpm check:static` in `folder`, the branch's worktree: whether it passed, and what it printed. */
  readonly staticCheck: (folder: string) => { ok: boolean; text: string };
  /**
   * Waits for a slot of the Mac's limit on heavy local work (heavy.ts) and
   * returns how to free it; the checks run in it start no slot of their own.
   */
  readonly heavySlot: (label: string) => Promise<() => void>;
  /**
   * The in-process tests related to `files`, the branch's changes, run in
   * `folder`, the branch's worktree: whether they passed.  Never called
   * with none.
   */
  readonly relatedTests: (
    folder: string,
    files: ReadonlyArray<string>,
  ) => { ok: boolean; text: string; failures?: ReadonlyArray<string> };
  /**
   * A checkout of `local` merged onto `next`, the tree the queue's run
   * tests, made from `main`'s objects for the related tests: its folder,
   * set up to run them, and how to remove it.  Undefined where the two
   * conflict or it can't be set up: the related tests then run on the
   * branch alone.
   */
  readonly onNext: (
    main: string,
    local: string,
    next: string,
  ) => { readonly folder: string; readonly commit?: string; readonly done: () => void } | undefined;
  /**
   * The real-tool test files (`*.tools.test.ts`) that reach `files`, the
   * branch's changes, in `folder` (queue/join-tests.ts); undefined when that
   * can't be told, which skips the check.
   */
  readonly toolsTests: (
    folder: string,
    files: ReadonlyArray<string>,
  ) => ReadonlyArray<string> | undefined;
  /**
   * The quarantines the branch lifts: those whose comment its test files at
   * `local` no longer have, against `from` (queue/quarantine-lift.ts).
   * Throws when that can't be told, which refuses.
   */
  readonly lifts: (main: string, from: string, local: string) => ReadonlyArray<Lift>;
  /**
   * The screens test files the Linux pre-check runs for `files` in `folder`,
   * and how many it leaves to the queue's run (queue/join-tests.ts).
   */
  readonly screensTests: (folder: string, files: ReadonlyArray<string>) => ScreensSet;
  /**
   * The tests that read `files` from disk, such as those that scan the renderer's
   * source or hold README.md to the app, in `folder` (queue/join-tests.ts):
   * `vitest related` never names them, so they run with the related tests.
   */
  readonly readingTests: (folder: string, files: ReadonlyArray<string>) => ReadonlyArray<string>;
  /**
   * Runs the real-tool test files `files` on a runner of kind `runner` at
   * commit `sha`, which `main` holds (queue/tools-check.ts); never refuses a
   * branch for anything but a failed test.
   */
  readonly toolsCheck: (a: {
    readonly sha: string;
    readonly files: ReadonlyArray<string>;
    readonly runner: ToolsRunner;
    /** The rounds a quarantine's lift needs. */
    readonly repeat?: number;
    /** Only the tests whose name matches (vitest's `-t`). */
    readonly name?: string;
  }) => Promise<ToolsCheck>;
  /** `staleBy` for the checkout this `land.ts` runs from. */
  readonly staleBy: (next: string) => string | undefined;
  /**
   * What a stale checkout runs instead: `next`'s own `pnpm land`, with this
   * one's arguments, ending with its exit code; undefined when it can't be
   * set up, which refuses.  `stale` is `staleBy`'s answer.
   */
  readonly rerun: (next: string, stale: string, until: number) => number | undefined;
  /**
   * When a landing an older checkout's `pnpm land` handed over stops
   * following (`LAND_UNTIL`), so the time it spent counts; undefined:
   * FOLLOW_MS from its start.
   */
  readonly until?: number;
  /** This process, as the queue's state names the callers waiting on it. */
  readonly self: Caller;
  /** Whether a caller still runs; a probe that can't tell answers yes. */
  readonly alive: (caller: Caller) => boolean;
  /**
   * Told of each change a landing makes: just after it writes the queue's
   * state, and just before and after it pushes `next` or `queue`, dispatches
   * a run or cleans up after landing.  Points that start with `between: `
   * change nothing: they mark a window another caller's write can fall in
   * (the state read and the probe listing, the idle check and the join), for
   * a test to hold open.
   */
  readonly trace?: (point: string) => void;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** How long a landing waits between two looks at Forgejo. */
  readonly pollMs: number;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

interface Worktree {
  readonly path: string;
  readonly branch: string | undefined;
  readonly head: string | undefined;
}

const worktrees = (cwd: string): ReadonlyArray<Worktree> =>
  git(["worktree", "list", "--porcelain"], cwd)
    .split("\n\n")
    .filter((b) => b.trim() !== "")
    .map((b) => ({
      path: /^worktree (.*)$/m.exec(b)?.[1] ?? "",
      branch: /^branch refs\/heads\/(.*)$/m.exec(b)?.[1],
      head: /^HEAD (.*)$/m.exec(b)?.[1],
    }));

/** The main checkout, where the queue's git commands run: never a caller's worktree. */
const mainOf = (cwd: string): string => worktrees(cwd)[0]?.path ?? cwd;

const short = (sha: string | undefined): string => (sha ?? "").slice(0, 10);

const clock = (ms: number): string =>
  `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The commit `ref` names in `cwd`, if any. */
const revOf = (ref: string, cwd: string): string | undefined => {
  try {
    return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd).trim();
  } catch {
    return undefined;
  }
};

/**
 * `branch`'s landing as its own commit `sha`, read back from the state's log
 * (decide.ts, `outcomeLine`) for an entry that has since left the state.
 */
const landedAs = (main: string, branch: string, sha: string): Entry | undefined => {
  const said = `landed ${branch} as ${short(sha)} on next `;
  let log: string;
  try {
    log = git(["log", "-n", "1", "-F", `--grep=${said}`, "--format=%ct%n%B", STATE_REF], main);
  } catch {
    return undefined;
  }
  const [time = "0", ...lines] = log.split("\n");
  const m = /^(\S+): (.*)$/.exec(lines.find((l) => l.startsWith(said))?.slice(said.length) ?? "");
  if (m === null) return undefined;
  const at = Number(time) * 1000;
  return {
    id: 0,
    branch,
    base: sha,
    vetted: sha,
    caller: { pid: 0, start: null },
    joined: at,
    outcome: {
      kind: "landed",
      at,
      next: m[1] ?? "",
      tip: sha,
      link: (m[2] ?? "").split("; closes ")[0] ?? "",
    },
  };
};

type Reached<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/**
 * Runs a call that talks to Forgejo, again and again while Forgejo is out of
 * reach or another fetch holds a ref's lock, for up to `OUTAGE_MS`.
 */
const reaching = async <T>(what: string, call: () => T, d: LandDeps): Promise<Reached<T>> => {
  const outage = outageClock(d.now);
  for (;;) {
    try {
      const value = call();
      if (outage.down()) d.out("Forgejo answers again");
      return { ok: true, value };
    } catch (e) {
      const message = (e as Error).message.trim();
      if (
        !(e instanceof OutOfReach) &&
        !/cannot lock ref|Unable to create '.*\.lock'/.test(message)
      )
        return { ok: false, message };
      const first = !outage.down();
      if (outage.failed()) {
        d.err(`${what} still failing after ${OUTAGE_MS / 60_000} minutes`);
        return { ok: false, message };
      }
      if (first)
        d.err(`${what} failed; trying again for ${OUTAGE_MS / 60_000} minutes: ${message}`);
      await d.sleep(d.pollMs);
    }
  }
};

/**
 * Records in the queue's log that `branch`'s join at `sha` was refused for
 * `failures`, the failing tests found `where`, so a test that refuses joins
 * shows in `--status` though no entry was ever made.  A log that can't be
 * written doesn't change the refusal.
 */
const refused = async (
  main: string,
  d: LandDeps,
  branch: string,
  sha: string,
  where: RefusedWhere,
  failures: ReadonlyArray<string>,
): Promise<void> => {
  try {
    await transact(main, d.now, d.sleep, (s) => ({
      state: s,
      lines: refusedLines(branch, sha, where, failures),
      result: undefined,
    }));
  } catch (e) {
    d.err(`the refusal is not in the queue's log: ${(e as Error).message}`);
  }
};

/**
 * Whether `path` is a doc or a test, which a branch may change with no review
 * recorded: markdown and `docs/`, test and spec files, the helpers and
 * fixtures that sit with them (`.fake.ts`, a `test/` or `fixtures/` folder).
 */
export const docsOrTest = (path: string): boolean =>
  /\.mdx?$/i.test(path) ||
  path.startsWith("docs/") ||
  /\.(?:test|spec|fake)\.[cm]?[jt]sx?$/.test(path) ||
  /(?:^|\/)(?:test|tests|fixtures|__snapshots__)\//.test(path);

/**
 * The review gate: undefined when `branch` carries a `Reviewed:` trailer in a
 * commit of `base..local` or changes only docs and tests; the reason it was
 * asked to land unreviewed anyway, one line; else the refusal's code.
 */
const reviewGap = (
  branch: string,
  base: string,
  local: string,
  main: string,
  folder: string,
  why: string | undefined,
  d: LandDeps,
): string | number | undefined => {
  const needed = (): boolean => {
    if (d.reviews(folder, base, local).length > 0) return false;
    return !diffNames([base, local], main)
      .flatMap((n) => (n.from === undefined ? [n.path] : [n.from, n.path]))
      .every(docsOrTest);
  };
  if (!needed()) {
    if (why !== undefined)
      d.out(`--unreviewed isn't needed: ${branch} is reviewed, or changes only docs and tests`);
    return undefined;
  }
  if (why === undefined) {
    d.err(
      `refused: no commit of ${branch} has a "Reviewed: <the review>" trailer, and it changes more than docs and tests: have a fresh reviewer read the whole change, put its line in the last paragraph of a commit message, as a trailer, push and land again; or, to land it without, pnpm land ${branch} --unreviewed "<why>", which the queue's log and flow's digest count`,
    );
    return REFUSED;
  }
  const line = why.replace(/\s+/g, " ").trim();
  d.out(`landing ${branch} unreviewed: ${line}`);
  return line;
};

/** Lands `branch` as the header says; resolves to the exit code. */
export const land = async (
  branch: string,
  opts: {
    readonly keep: boolean;
    readonly front?: boolean;
    readonly after?: string;
    readonly closes?: ReadonlyArray<string>;
    /** Lands a branch no review is recorded for, saying why; it is logged. */
    readonly unreviewed?: string;
  },
  cwd: string,
  d: LandDeps,
): Promise<number> => {
  const until = d.until ?? d.now() + FOLLOW_MS;
  const refuse = (why: string): number => {
    d.err(`refused: ${why}`);
    return REFUSED;
  };

  if (branch === "next" || branch === "main" || branch === QUEUE)
    return refuse(`${branch} is not a branch to land`);
  const local = revOf(`refs/heads/${branch}`, cwd);
  if (local === undefined) return refuse(`no local branch ${branch}`);
  const all = worktrees(cwd);
  const main = all[0]?.path ?? cwd;
  const holder = all.find((w) => w.branch === branch);
  if (holder === undefined || holder.path === main)
    return refuse(`${branch} must be checked out in a worktree of its own, not the main checkout`);
  if (git(["status", "--porcelain"], holder.path).trim() !== "")
    return refuse(`${holder.path} has uncommitted changes`);
  // The removed-test guard reads where the branch left `forgejo/next`.
  const fetched = await reaching(
    "git fetch forgejo",
    () => forgejoGit(["fetch", "--prune", REMOTE], main),
    d,
  );
  if (!fetched.ok) return refuse(`git fetch forgejo failed: ${fetched.message}`);
  const looked = await reaching(
    "git ls-remote forgejo",
    () => {
      const heads = remoteHeads(main, [branch, "next"]);
      const next = heads.get("next");
      if (next !== undefined) haveCommit(main, next);
      return heads;
    },
    d,
  );
  if (!looked.ok) return refuse(`git ls-remote forgejo failed: ${looked.message}`);
  const remote = looked.value.get(branch);
  if (remote === undefined) return refuse(`${branch} is not pushed to forgejo: push it first`);
  if (local !== remote)
    return refuse(`${branch} and forgejo/${branch} differ: push or reset until they match`);
  const next = looked.value.get("next");
  if (next === undefined) return refuse("forgejo has no next");
  const stale = d.staleBy(next);
  if (stale !== undefined) {
    const code = d.rerun(next, stale, until);
    if (code !== undefined) return code;
    return refuse(
      `this checkout's pnpm land is older than next's (${stale}), and next's couldn't be set up: run git merge --ff-only forgejo/next in a checkout of next, or rebase ${branch} on forgejo/next and push it, then land again`,
    );
  }
  let state: State;
  try {
    state = readState(main).state;
  } catch (e) {
    if (e instanceof VersionMismatch) return refuse(e.message);
    throw e;
  }
  const finishing = { branch, folder: holder.path, main, keep: opts.keep };
  const landed = state.entries.findLast(
    (e) => e.branch === branch && e.vetted === local && e.outcome?.kind === "landed",
  );
  if (landed !== undefined) {
    d.out(`${branch} at ${short(local)} has landed already`);
    return finish(landed, finishing, d);
  }
  let base: string;
  try {
    base = git(["merge-base", local, next], main).trim();
  } catch {
    return refuse(`${branch} shares no history with forgejo/next`);
  }
  if (base === local) {
    // Landed as its own commit, with its entry gone from the state a day later.
    const before = landedAs(main, branch, local);
    if (before === undefined) return refuse(`${branch} has nothing beyond forgejo/next`);
    d.out(`${branch} at ${short(local)} has landed already`);
    return finish(before, finishing, d);
  }
  const merges = git(["rev-list", "--merges", `${base}..${local}`], main).trim();
  if (merges !== "")
    return refuse(
      `${branch} has a merge commit (${short(merges.split("\n")[0])}): rebase it on forgejo/next so its commits are a line`,
    );
  // Behind a waiting parent (`--after`), only its own commits and diff from
  // the parent's vetted commit: the parent's are the parent's to review and
  // to check.
  const above =
    opts.after === undefined
      ? undefined
      : state.entries.find((e) => e.branch === opts.after && e.outcome === undefined);
  const from =
    [above?.newer?.vetted, above?.vetted].find(
      (c) => c !== undefined && gitOk(["merge-base", "--is-ancestor", c, local], main),
    ) ?? base;
  // An entry already waiting at this commit joined past the gate.
  const already = state.entries.find((e) => e.branch === branch && e.outcome === undefined);
  const waits = already?.vetted === local || already?.newer?.vetted === local;
  if (waits && opts.unreviewed !== undefined)
    d.out(`--unreviewed isn't needed: ${branch} already waits in the queue at ${short(local)}`);
  const unreviewed = waits
    ? undefined
    : reviewGap(branch, from, local, main, holder.path, opts.unreviewed, d);
  if (typeof unreviewed === "number") return unreviewed;
  const guard = d.testsRemoved(holder.path, branch);
  if (!guard.ok) {
    d.err(guard.text.trim());
    return TESTS_REMOVED;
  }
  // A typecheck, lint or format error found in the queue would cost every
  // branch in the stack its run, so it is found here.
  const checked = await (async () => {
    const free = await d.heavySlot(`pnpm land ${branch}: check:static`);
    try {
      return d.staticCheck(holder.path);
    } finally {
      free();
    }
  })();
  if (!checked.ok)
    return refuse(
      `${branch} fails pnpm check:static, which a landing needs to pass: fix it, push it and land again\n${checked.text.trim()}`,
    );
  // The tests its changes reach in process, which the queue's run would
  // otherwise find, costing every branch in its stack the run.
  const touched = git(["diff", "--name-only", "--diff-filter=d", from, local], main)
    .split("\n")
    .filter((f) => f !== "");
  // A test file the branch deletes or renames may be one vitest.config.ts
  // still lists, which only these tests find, and no test is related to a
  // deleted file.
  const dropsTests = diffNames([from, local], main).some(
    (n) => (n.status === "D" || n.status === "R") && (n.from ?? n.path).endsWith(".test.ts"),
  );
  const asked = dropsTests ? [...new Set([...touched, ...CONFIG_TESTS])] : touched;
  // The tree the related tests passed on, for the queue's log.
  let relatedOn: string | undefined;
  // What the real-tool tests took on Linux and Windows, for the same log.
  const toolsLines: { docker?: string; windows?: string } = {};
  const toolsLine = (): string | undefined =>
    [toolsLines.docker, toolsLines.windows].filter((l) => l !== undefined).join("; ") || undefined;
  // The real-tool tests the branch's changes reach, and the commit they run
  // at; whether the queue was idle, so that they didn't.
  let toolsPlan:
    | {
        readonly sha: string;
        readonly files: ReadonlyArray<string>;
        /** The screens tests the branch's changes call for, run on Linux only. */
        readonly screens: ReadonlyArray<string>;
        /** Whether the branch's change touches what Windows does differently, so they run there too. */
        readonly windows: boolean;
      }
    | undefined;
  let toolsIdle = false;
  /**
   * Runs the real-tool tests on a runner of kind `runner`, as the queue's run
   * would, and the screens tests on Linux too: the refusal's code, or
   * undefined when the branch goes on.
   */
  const toolsChecked = async (runner: ToolsRunner): Promise<number | undefined> => {
    if (toolsPlan === undefined) return undefined;
    const plan = toolsPlan;
    /** What a runner's check holds, as its lines call it. */
    const what = (runner: ToolsRunner) =>
      runner === "docker" && plan.screens.length > 0
        ? plan.files.length > 0
          ? "real-tool and screens"
          : "screens"
        : "real-tool";
    const count = (files: ReadonlyArray<string>) =>
      `${files.length} file${files.length === 1 ? "" : "s"}`;
    const files = runner === "docker" ? [...plan.files, ...plan.screens] : plan.files;
    if (files.length === 0 || (runner === "windows" && !plan.windows)) return undefined;
    const where: RefusedWhere =
      runner === "docker" ? "real tools on Linux" : "real tools on Windows";
    const place = runner === "docker" ? "on Linux" : "on Windows";
    /** A runner's red whose failing tests `next` fails too: they are named, not the branch's. */
    type OnNext = { readonly kind: "on next"; readonly said: string };
    /** A runner's red with tests the branch brings, and the ones `next` has too. */
    type Brought = {
      readonly kind: "brought";
      readonly t: Extract<ToolsCheck, { kind: "failed" }>;
      readonly mine: ReadonlyArray<string>;
      readonly said: string;
      readonly shared: number;
    };
    /**
     * What of a red the branch brings: its failing tests run again on a
     * commit of `next`'s tree, and a test that fails there too is `next`'s.  A
     * rerun that gives no verdict leaves every failing test the branch's.  The
     * commit is a child of `next`, so its statuses stay off `next`'s own.
     */
    const judge = async (t: Extract<ToolsCheck, { kind: "failed" }>): Promise<Brought | OnNext> => {
      const lines = t.text.split("\n");
      const failed = failingTests(lines);
      // Whatever goes wrong setting the rerun up leaves it with no verdict.
      const rerun = await (async () => {
        if (failed.length === 0) return undefined;
        try {
          return await d.toolsCheck({
            sha: git(
              ["commit-tree", `${next}^{tree}`, "-p", next, "-m", "real-tool tests of next"],
              main,
            ).trim(),
            files: failingFiles(lines),
            runner,
          });
        } catch {
          return undefined;
        }
      })();
      const theirs = new Set(rerun?.kind === "failed" ? failingTests(rerun.text.split("\n")) : []);
      const shared = failed.filter((x) => theirs.has(x));
      const owner = (x: string) => {
        try {
          return lastChanged(main, next, x.split(" > ")[0] ?? x, d.now());
        } catch {
          return "who last changed it is unknown";
        }
      };
      const said = shared.map((x) => `${x} (${owner(x)})`).join("; ");
      return failed.length > 0 && shared.length === failed.length
        ? { kind: "on next", said }
        : {
            kind: "brought",
            t,
            mine: failed.filter((x) => !theirs.has(x)),
            said,
            shared: shared.length,
          };
    };
    const t = await d.toolsCheck({ sha: plan.sha, files, runner });
    const v = t.kind === "failed" ? await judge(t) : t;
    if (v.kind === "brought") {
      await refused(
        main,
        d,
        branch,
        local,
        where,
        v.mine.length === 0 ? v.t.text.split("\n") : v.mine.map((x) => `FAIL  ${x}`),
      );
      return refuse(
        `${branch} fails the ${what(runner)} tests its changes reach (${count(files)}) ${place}, ${v.t.link}, which would fail its stack's run: fix them, push and land again\n${v.t.text.trim()}${v.shared > 0 ? `\n${v.shared} of them fail on next itself, not the branch's: ${v.said}` : ""}`,
      );
    }
    // A test it wrote that took past 40% of its limit on Windows, which the queue's run would
    // eject it for: the run on the queue's journeys runner judges it.
    if (runner === "windows" && v.kind === "passed") {
      const refusal = slowJudged(where, v);
      if (refusal !== undefined) return refusal;
    }
    toolsLines[runner] =
      v.kind === "passed"
        ? `passed ${place}, ${count(files)} in ${(v.ms / 60_000).toFixed(1)} min`
        : v.kind === "on next"
          ? `failing on next itself ${place}, ${v.said}`
          : `skipped ${place}, ${v.reason}`;
    d.out(
      v.kind === "passed"
        ? `its ${what(runner)} tests passed ${place} (${v.link})`
        : v.kind === "on next"
          ? `its ${what(runner)} tests that fail ${place} fail on next itself, so they are not the branch's: ${v.said}: joining`
          : `joining without the ${what(runner)} tests ${place}: ${v.reason}`,
    );
    return undefined;
  };
  /**
   * The refusal's code for tests the branch wrote, in the files it changed,
   * that a passed check `where` recorded past 40% of their limit.  Never
   * refuses when what the branch wrote can't be told.
   */
  const slowJudged = (
    where: string,
    c: { readonly link: string; readonly slow?: ReadonlyArray<string> },
  ): number | undefined => {
    const own = judgeSlow(
      c.slow ?? [],
      new Set(touched),
      (tests) => {
        try {
          return authoredTests(tests, from, main, local);
        } catch {
          return new Set();
        }
      },
      exempt.map((e) => e.test),
    );
    return own.length === 0
      ? undefined
      : refuse(
          `${branch} wrote tests past 40% of their limit in ${where} (${c.link}), which the queue's run ejects a branch for: make them faster or split them, and never raise a limit, then push and land again\n${own.join("\n")}`,
        );
  };
  /**
   * Runs the tests of the lifted quarantines `LIFT_PASSES` times each on their
   * runner kinds, a file at a time (two checks of one runner would share its
   * one slot and its branch): the refusal's code when one fails or can't be
   * run, else undefined.
   */
  const liftsProven = async (
    lifted: ReadonlyArray<Lift>,
    sha: string,
  ): Promise<number | undefined> => {
    const byFile = new Map<string, Array<Lift>>();
    for (const l of lifted)
      byFile.set(`${l.runner} ${l.file}`, [...(byFile.get(`${l.runner} ${l.file}`) ?? []), l]);
    for (const group of byFile.values()) {
      const { file, runner } = group[0]!;
      const names = group.map((l) => l.name);
      const named = names.every((n) => n !== undefined)
        ? names.map((n) => `${file} > ${n}`).join(", ")
        : file;
      if (runner === "macos") {
        d.out(
          `${named}: its quarantine was on macOS, which the join doesn't run: lift it only after passes on a Mac`,
        );
        continue;
      }
      if (!names.every((n) => n !== undefined))
        return refuse(
          `${branch} lifts a quarantine in ${file} and the test it was on can't be named (it is renamed in the lift, or its name isn't a plain string), so ten passes of it can't be asked for: lift it under its own name, and rename it in a branch after`,
        );
      if (runner === "unknown")
        return refuse(
          `${branch} lifts a quarantine in ${file} whose skip isn't on one platform (process.platform === "win32", "darwin" or "linux") or none, so the runner it needs can't be told: lift it with a skip that says which, or keep the quarantine`,
        );
      const where = runner === "windows" ? "Windows" : "Linux";
      const v = await d.toolsCheck({
        sha,
        files: [file],
        runner,
        repeat: LIFT_PASSES,
        // Every test of the file when a quarantine's own name can't be told.
        ...(names.every((n) => n !== undefined)
          ? { name: asPattern(names as ReadonlyArray<string>) }
          : {}),
      });
      if (v.kind === "passed") {
        d.out(`${named} passed ${LIFT_PASSES} times in a row on ${where} (${v.link}): lifting it`);
        continue;
      }
      const says = `${branch} lifts the quarantine of ${named} on ${where}, which needs ${LIFT_PASSES} passes in a row there first`;
      if (v.kind === "skipped")
        return refuse(`${says}, and they couldn't be run: ${v.reason}: land it again`);
      await refused(main, d, branch, local, `quarantine lift on ${where}`, v.text.split("\n"));
      return refuse(`${says}, and one failed: ${v.link}\n${v.text.trim()}`);
    }
    return undefined;
  };
  /**
   * The real-tool tests on Linux and then, for a change that touches what
   * Windows does differently, on Windows: the refusal's code, or undefined
   * when the branch goes on.  A red on Linux refuses before Windows' runner
   * is asked.
   */
  const toolsRun = async (): Promise<number | undefined> =>
    (await toolsChecked("docker")) ?? (await toolsChecked("windows"));
  if (asked.length > 0) {
    // On next as it is now, which may hold tests the branch's base didn't,
    // such as one a change of the branch's breaks.
    const free = await d.heavySlot(`pnpm land ${branch}: related tests`);
    const merged = base === next ? undefined : d.onNext(main, local, next);
    const { related, toolsFiles, screens } = (() => {
      try {
        const folder = merged?.folder ?? holder.path;
        const r = d.relatedTests(folder, [
          ...new Set([...asked, ...d.readingTests(folder, touched)]),
        ]);
        return {
          related: r,
          // Not for a branch asked to go first: the check would hold it back.
          toolsFiles: r.ok && opts.front !== true ? d.toolsTests(folder, touched) : undefined,
          screens: r.ok && opts.front !== true ? d.screensTests(folder, touched) : undefined,
        };
      } finally {
        merged?.done();
        free();
      }
    })();
    const on =
      base === next
        ? `its own tree, which starts at next ${short(next)}`
        : merged === undefined
          ? `its own tree, as it doesn't merge onto next ${short(next)} or that checkout couldn't be set up`
          : `${branch} merged onto next ${short(next)}`;
    if (!related.ok) {
      await refused(
        main,
        d,
        branch,
        local,
        "in process",
        related.failures ?? related.text.split("\n"),
      );
      return refuse(
        `${branch} fails tests related to its changes (vitest related, the in-process project) on ${on}, which would fail its stack's run: fix them, push and land again\n${related.text.trim()}`,
      );
    }
    relatedOn = on;
    // The real-tool tests its changes reach, which only gate runners run: a red in
    // them would eject it from a stack, costing every branch in the stack the
    // run.  Unless the queue is idle, where a red ejects only it, until a
    // branch joins beside it (`NotIdle`).
    // A quarantine it lifts: the test must pass LIFT_PASSES times on the runner
    // kind it was skipped on, as a pass or two doesn't tell a flake gone.
    let lifted: ReadonlyArray<Lift>;
    try {
      lifted = d.lifts(main, from, local);
    } catch (e) {
      return refuse(
        `${branch}'s test files can't be read to tell whether it lifts a quarantine: ${(e as Error).message}`,
      );
    }
    if (lifted.length > 0) {
      const refusal = await liftsProven(lifted, merged?.commit ?? local);
      if (refusal !== undefined) return refusal;
    }
    if (screens !== undefined && screens.left > 0)
      d.out(
        `${screens.left} screens tests its changes reach (more than ${SCREENS_REACHED_MAX}) are left to the queue's run`,
      );
    if ((toolsFiles?.length ?? 0) > 0 || (screens?.run.length ?? 0) > 0) {
      // Whether they run on Windows too.
      const matters = (toolsFiles?.length ?? 0) > 0 && windowsMatters(main, from, local);
      toolsPlan = {
        sha: merged?.commit ?? local,
        files: toolsFiles ?? [],
        screens: screens?.run ?? [],
        windows: matters,
      };
      if (toolsPlan.files.length > 0 && !matters) {
        toolsLines.windows = `skipped on Windows, ${NOT_RELEVANT}`;
        d.out(`joining without the real-tool tests on Windows: ${NOT_RELEVANT}`);
      }
      if (idleQueue(readState(main).state)) {
        toolsIdle = true;
        const places = matters ? "Linux and Windows" : "Linux";
        toolsLines.docker = `skipped on ${places}, ${IDLE}`;
        const held =
          toolsPlan.files.length === 0
            ? "screens"
            : toolsPlan.screens.length > 0
              ? "real-tool and screens"
              : "real-tool";
        d.out(`joining without the ${held} tests on ${places}: ${IDLE}`);
      } else {
        const refusal = await toolsRun();
        if (refusal !== undefined) return refusal;
      }
    }
  }

  const waiting = state.entries.find((e) => e.branch === branch && e.outcome === undefined);
  const parent =
    opts.after === undefined
      ? undefined
      : state.entries.find((e) => e.branch === opts.after && e.outcome === undefined);
  if (opts.after !== undefined && opts.after === branch)
    return refuse(`${branch} can't be landed after itself`);
  if (opts.after !== undefined && parent === undefined)
    d.out(
      `nothing waits for ${opts.after}, so ${branch} joins as any branch does: put it behind a parent only while the parent's landing waits`,
    );
  // A waiting entry this branch's changes conflict with: the one that goes second is ejected
  // with 4 when the other lands, and must be pushed and landed again.  Not for a branch asked to
  // go first, nor for an entry the branch already carries or that carries it.
  if (opts.front !== true)
    for (const e of readState(main).state.entries) {
      if (e.outcome !== undefined || e.branch === branch || e.after === branch) continue;
      if (e.branch === opts.after || isAncestor(main, e.vetted, local)) continue;
      let r: ReturnType<typeof replay> | undefined;
      try {
        r = replay(e.newer?.vetted ?? e.vetted, { base: from, vetted: local }, main);
      } catch {
        // Its commits can't be read here: nothing to say of it.
      }
      if (r?.kind === "conflict")
        d.out(
          `${branch} conflicts with ${e.branch}, which waits in the queue, in ${r.files.slice(0, 3).join(", ")}${r.files.length > 3 ? ` and ${r.files.length - 3} more` : ""}: the one that goes second is ejected with 4 when the other lands and must be pushed and landed again; to land ${branch} behind it, base ${branch} on ${e.branch} and land it with --after ${e.branch}`,
        );
    }
  const joining = {
    branch,
    base,
    vetted: local,
    caller: d.self,
    ...(opts.front === true ? { front: `${d.self.pid} in ${cwd}` } : {}),
    ...(opts.keep ? { keep: true } : {}),
    ...(parent === undefined || opts.after === undefined ? {} : { after: opts.after }),
    ...(opts.closes === undefined || opts.closes.length === 0 ? {} : { closes: opts.closes }),
  };
  let joined: { readonly id: number; readonly followed: boolean };
  try {
    // Checks skipped for an idle queue hold only while the join finds it
    // idle, in the same compare-and-swap, so two lands racing never stack
    // together unchecked: one that finds another branch there checks first.
    const joinNow = () =>
      transact(main, d.now, d.sleep, (s) => {
        if (opts.front === true) {
          const w = s.entries.find((e) => e.branch === branch && e.outcome === undefined);
          if (w !== undefined && staked(s, w.id)) throw new FrontStaked();
        }
        if (toolsIdle && !idleQueue(s)) throw new NotIdle();
        return joinOnce(s);
      });
    const joinOnce = (s: State) => {
      const r = joinTakingOver(s, { ...joining, now: d.now() });
      // Which checks ran, and which were skipped, for the flow's digest.
      return {
        ...r,
        lines: [
          ...r.lines,
          ...(relatedOn === undefined
            ? []
            : [`related tests ${branch} at ${short(local)}: passed on ${relatedOn}`]),
          ...(toolsLine() === undefined
            ? []
            : [`real-tool tests ${branch} at ${short(local)}: ${toolsLine()}`]),
          ...(unreviewed === undefined
            ? []
            : [`unreviewed ${branch} at ${short(local)}: ${unreviewed}`]),
        ],
        result: r,
      };
    };
    let j: Awaited<ReturnType<typeof joinNow>>;
    try {
      d.trace?.("between: the idle check and the join");
      j = await joinNow();
    } catch (e) {
      if (!(e instanceof NotIdle)) throw e;
      toolsIdle = false;
      const refusal = await toolsRun();
      if (refusal !== undefined) return refusal;
      j = await joinNow();
    }
    if (j.written) d.trace?.("wrote the state: joined");
    joined = j.result;
  } catch (e) {
    if (e instanceof VersionMismatch) return refuse(e.message);
    if (e instanceof FrontStaked)
      return refuse(
        `${branch}'s entry is in a stack already, so --front can't move it, and the stack lands it: pnpm land --wait ${branch} follows it; to land a fix ahead of that stack, put it on a branch of its own and land that with --front`,
      );
    throw e;
  }
  if (joined.followed)
    d.out(
      `${branch}'s entry is in a stack: it follows the stack with ${short(waiting?.vetted)}, which lands it if it passes; ${short(local)} takes its place once every stack holding it has failed`,
    );
  const r = await follow(main, d, joined.id, branch, { until, branch });
  return "entry" in r ? finish(r.entry, finishing, d) : r.code;
};

/** Moves the queue until no entry waits (`pnpm land` with no branch); resolves to the exit code. */
export const drive = async (cwd: string, d: LandDeps): Promise<number> => {
  const main = mainOf(cwd);
  const same = (c: Caller) => c.pid === d.self.pid && c.start === d.self.start;
  const drivers = (change: (s: State) => State) =>
    transact(main, d.now, d.sleep, (s) => {
      const n = change(s);
      return {
        state: n,
        lines: n.drivers.length === s.drivers.length ? [] : [`driver ${d.self.pid}`],
        result: undefined,
      };
    });
  try {
    // Nothing waits: no branch was given, not a queue to move.
    const { state } = readState(main);
    if (state.entries.every((e) => e.outcome !== undefined) && state.starting.length === 0) {
      d.err(`no entry waits in the queue, so there is nothing to move. ${USAGE}`);
      return REFUSED;
    }
    await drivers((s) => (s.drivers.some(same) ? s : { ...s, drivers: [...s.drivers, d.self] }));
  } catch (e) {
    if (e instanceof VersionMismatch) {
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
  try {
    const r = await follow(main, d, undefined, undefined);
    return "code" in r ? r.code : LANDED;
  } finally {
    await drivers((s) => ({ ...s, drivers: s.drivers.filter((c) => !same(c)) })).catch(() => {});
  }
};

/** The entry the state holds for `branch`: the one waiting, else the newest that left. */
const entryOf = (s: State, branch: string): Entry | undefined =>
  s.entries.findLast((e) => e.branch === branch && e.outcome === undefined) ??
  s.entries.findLast((e) => e.branch === branch);

/**
 * What finishing `e`'s landing needs, from where its branch and worktree are
 * now.  A follower that finds the branch gone already (another one finished
 * the landing first) also names `cwd`'s worktree when it was left detached at
 * the commit that joined, which that follower's own cleaning-up kept because
 * a process ran from it.
 */
const finishingOf = (main: string, e: Entry, cwd?: string): Finishing => {
  const holder = worktrees(main).find((w) => w.branch === e.branch);
  const gone = revOf(`refs/heads/${e.branch}`, main) === undefined;
  let left: string | undefined;
  if (gone && cwd !== undefined) {
    try {
      const top = git(["rev-parse", "--show-toplevel"], cwd).trim();
      // Never the land watch's worktree, which stays detached at next.
      left = worktrees(main).find(
        (w) =>
          w.path === top &&
          w.path !== main &&
          w.branch === undefined &&
          w.head === e.vetted &&
          basename(w.path) !== "arroxy-land-watch",
      )?.path;
    } catch {
      // Not in a worktree.
    }
  }
  return {
    branch: e.branch,
    folder: holder?.path === undefined || holder.path === main ? "" : holder.path,
    main,
    keep: e.keep === true,
    ...(gone ? { clean: false as const } : {}),
    ...(left === undefined ? {} : { left }),
  };
};

/**
 * `pnpm land --wait <branch>`: follows the branch's landing to its end,
 * moving the queue as any `land` does, and ends with the exit code of
 * landing it, step 5 included, for a landing whose caller ended or never
 * stays: joins nothing, checks nothing, withdraws nothing, whoever's it is.
 */
export const waitFor = async (branch: string, cwd: string, d: LandDeps): Promise<number> => {
  const until = d.until ?? d.now() + FOLLOW_MS;
  const main = mainOf(cwd);
  let state: State;
  try {
    state = readState(main).state;
  } catch (e) {
    if (e instanceof VersionMismatch) {
      const code = olderThanNext(main, d, until, `pnpm land --wait ${branch}`);
      if (code !== undefined) return code;
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
  const e = entryOf(state, branch);
  if (e === undefined) {
    d.err(`no landing of ${branch} is in the queue's records: land it with pnpm land ${branch}`);
    return NO_VERDICT;
  }
  if (e.outcome !== undefined) return finish(e, finishingOf(main, e, cwd), d);
  d.out(`waiting for ${branch}'s entry at ${short(e.vetted)}, not its caller`);
  const r = await follow(main, d, e.id, undefined, { until, branch });
  if (!("entry" in r)) return r.code;
  return finish(r.entry, finishingOf(main, r.entry, cwd), d);
};

/**
 * What `--wait` and `--status` do when the queue's state is of a version this
 * checkout can't read: that is what a checkout older than next's meets once
 * next's `pnpm land` has moved the state on, so next's runs in its place
 * (`rerunFromNext`) and its exit code is the answer.  Refuses (3) when this
 * checkout is older but next's can't be set up, naming `again` to run from a
 * checkout of next; undefined when this checkout isn't older than next's, or
 * next isn't known (Forgejo failing too), and the mismatch is the refusal.
 */
const olderThanNext = (
  main: string,
  d: LandDeps,
  until: number,
  again: string,
): number | undefined => {
  let next: string | undefined;
  try {
    next = remoteHeads(main, ["next"]).get("next");
  } catch {
    return undefined;
  }
  if (next === undefined) return undefined;
  try {
    haveCommit(main, next);
  } catch {
    // Not fetched: `staleBy` then can't tell, and says nothing.
  }
  const stale = d.staleBy(next);
  if (stale === undefined) return undefined;
  const code = d.rerun(next, stale, until);
  if (code !== undefined) return code;
  d.err(
    `refused: this checkout's pnpm land is older than next's (${stale}), and next's couldn't be set up: run git merge --ff-only forgejo/next in a checkout of next, or ${again} from one`,
  );
  return REFUSED;
};

/**
 * `pnpm land --resume-gone`: takes over every waiting entry whose caller is
 * gone and follows them in join order, which moves the queue until each has
 * landed or left it, finishing each as its caller would (step 5, or --keep's
 * reset).  Exits 0 when every one landed, else with the first other code.
 * Nothing to take over: says so, exits 0.
 */
export const resumeGoneEntries = async (cwd: string, d: LandDeps): Promise<number> => {
  const main = mainOf(cwd);
  let taken: ReadonlyArray<Entry> = [];
  try {
    await transact(main, d.now, d.sleep, (s) => {
      const gone = s.entries.filter((e) => e.outcome === undefined && !d.alive(e.caller));
      taken = gone;
      return {
        state: {
          ...s,
          entries: s.entries.map((e) =>
            gone.some((g) => g.id === e.id) ? { ...e, caller: d.self } : e,
          ),
        },
        lines: gone.map((e) => `${e.branch} is waited on by ${d.self.pid}`),
        result: undefined,
      };
    });
  } catch (e) {
    if (e instanceof VersionMismatch) {
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
  if (taken.length === 0) {
    d.out("no waiting entry's caller is gone");
    return LANDED;
  }
  d.out(`resuming ${taken.map((e) => e.branch).join(", ")}: their callers are gone`);
  let code = LANDED;
  for (const e of taken) {
    const r = await follow(main, d, e.id, undefined);
    const c = "entry" in r ? finish(r.entry, finishingOf(main, r.entry), d) : r.code;
    if (code === LANDED) code = c;
  }
  return code;
};

// Ancestry never changes: asked once per process.
const ancestry = new Map<string, boolean>();
const isAncestor = (cwd: string, older: string, newer: string): boolean => {
  const key = `${cwd}\0${older}\0${newer}`;
  let known = ancestry.get(key);
  if (known === undefined) {
    known = gitOk(["merge-base", "--is-ancestor", older, newer], cwd);
    ancestry.set(key, known);
  }
  return known;
};

// A range's files never change: asked once per process.
const changes = new Map<string, ReadonlyArray<string>>();
/** The files entry `e`'s changes touch. */
const changedFiles = (main: string, e: Entry): ReadonlyArray<string> => {
  const key = `${main}\0${e.base}\0${e.vetted}`;
  let files = changes.get(key);
  if (files === undefined) {
    files = git(["diff", "--name-only", e.base, e.vetted], main)
      .split("\n")
      .filter((f) => f !== "");
    changes.set(key, files);
  }
  return files;
};

/** The TypeScript sources of a commit, path to text, read with one `git cat-file --batch`. */
const sourcesAt = (main: string, sha: string): ReadonlyMap<string, string> => {
  const paths = git(["ls-tree", "-r", "--name-only", "-z", sha], main)
    .split("\0")
    .filter((p) => /\.tsx?$/.test(p));
  const raw = execFileSync("git", ["cat-file", "--batch"], {
    cwd: main,
    input: `${paths.map((p) => `${sha}:${p}`).join("\n")}\n`,
    maxBuffer: 1024 * 1024 * 1024,
  });
  const out = new Map<string, string>();
  let at = 0;
  for (const path of paths) {
    const eol = raw.indexOf(10, at);
    const [, type = "", size = "0"] = raw.toString("utf8", at, eol).split(" ");
    at = eol + 1;
    if (type === "blob") out.set(path, raw.toString("utf8", at, at + Number(size)));
    at += Number(size) + 1;
  }
  return out;
};

interface Sources {
  readonly texts: ReadonlyMap<string, string>;
  readonly closures: Map<string, ReadonlySet<string>>;
}
const sources = new Map<string, Sources>();
const sourcesOf = (main: string, sha: string): Sources => {
  const key = `${main}\0${sha}`;
  let known = sources.get(key);
  if (known === undefined) {
    known = { texts: sourcesAt(main, sha), closures: new Map() };
    sources.set(key, known);
  }
  return known;
};

/**
 * Whether a change to `changed` can be what fails test file `file` at commit
 * `sha`: `file` imports it, directly or through other files, and it isn't a
 * harness that nearly every test beside `file` imports as well (`sharedBeside`):
 * any failure there would name whoever changed it.
 */
const reachesAt = (main: string, sha: string, file: string, changed: string): boolean => {
  const src = sourcesOf(main, sha);
  const closureOf = (test: string): ReadonlySet<string> => {
    let reached = src.closures.get(test);
    if (reached === undefined) {
      reached = importClosure(test, (path) => src.texts.get(path));
      src.closures.set(test, reached);
    }
    return reached;
  };
  return closureOf(file).has(changed) && !sharedBeside(file, changed, src.texts.keys(), closureOf);
};

/** The red `queue` runs since `next` last moved: recorded on their stacks, or on the entries ejected from them. */
const redsOn = (main: string, s: State, next: string): ReadonlyArray<Red> => {
  const since = (sha: string) => sha !== next && isAncestor(main, next, sha);
  const out: Array<Red> = [];
  for (const st of s.stacks)
    if (st.failed !== undefined && since(st.sha))
      out.push({ sha: st.sha, ids: st.ids, failures: st.failed.failures });
  for (const e of s.entries) {
    const o = e.outcome;
    // An older land.ts's ejection for Windows tests run in the wait names no `queue` run.
    if (
      o?.kind === "ejected" &&
      o.windows !== true &&
      !out.some((r) => r.sha === o.sha) &&
      since(o.sha)
    )
      out.push({ sha: o.sha, ids: [e.id], failures: o.failures });
  }
  return out;
};

const owners = new Map<string, string>();
/**
 * Who last changed `file` on `next`: the branch whose landing brought its
 * last commit, from the state's log (`broughtBy`), or else the commit and
 * its subject.
 */
const lastChanged = (main: string, next: string, file: string, now: number): string => {
  const key = `${main}\0${next}\0${file}`;
  const known = owners.get(key);
  if (known !== undefined) return known;
  const [c = "", subject = ""] = git(["log", "-1", "--format=%H%x00%s", next, "--", file], main)
    .trim()
    .split("\0");
  let said = "no commit on next changes it";
  if (c !== "") {
    // `next` is a line, so the landings that hold `c` are `c` and those after it.
    const holding = new Set(
      [c, ...git(["rev-list", `${c}..${next}`], main).split("\n")].map((x) => short(x)),
    );
    const landings = history(main, now, Number.POSITIVE_INFINITY)
      .toReversed()
      .flatMap((h) => h.lines)
      .flatMap((l) => {
        const m = /^landed (\S+) as ([0-9a-f]+) on next /.exec(l);
        return m === null ? [] : [{ branch: m[1] ?? "", tip: short(m[2]) }];
      });
    const by = broughtBy(landings, (tip) => holding.has(tip));
    said =
      by === undefined
        ? `last changed on next in ${short(c)} "${subject}"`
        : `last changed on next by ${by} (${short(c)})`;
  }
  owners.set(key, said);
  return said;
};

/**
 * Who each failing test of `red` points at, a line each, and the ones that
 * fail on `next` itself, for `decide`'s `brokenOnNext`.  Best effort: git
 * failing here leaves the lines saying so and the queue searching as
 * before, never a move that breaks.
 */
const explain = (
  main: string,
  s: State,
  next: string,
  red: Red,
  now: number,
): {
  readonly lines: ReadonlyArray<string>;
  readonly broken: string | undefined;
  /** The branches a failing test points at through the red stacks it failed in (`held`). */
  readonly held: ReadonlyArray<string>;
  /** Whether `red` is one entry alone that failed a test another red stack holding it failed (`failedAlone`). */
  readonly alone: boolean;
  /** The one entry every failing test file points at (`soleSuspect`). */
  readonly sole: ReturnType<typeof soleSuspect>;
  /** Every failing test file is changed by no entry of the stack, nor reached by what one changed, and no other red stack explains it: a lone entry's red then may be next's. */
  readonly unexplained: boolean;
  /** `sole`'s files run alone on each tip and on next's before it is ejected (`aloneFirst`). */
  readonly aloneFirst: boolean;
} => {
  const branchOf = (id: number) => s.entries.find((e) => e.id === id)?.branch ?? `#${id}`;
  const touches = (id: number, file: string) => {
    const e = s.entries.find((x) => x.id === id);
    return e !== undefined && changedFiles(main, e).includes(file);
  };
  const reaches = (id: number, file: string) => {
    const e = s.entries.find((x) => x.id === id);
    if (e === undefined) return false;
    return changedFiles(main, e).some(
      (f) => runsRenderer(file, f) || reachesAt(main, red.sha, file, f),
    );
  };
  try {
    const reds = redsOn(main, s, next);
    const blames = blame(red, reds, touches, branchOf, reaches);
    const owner = (file: string) => lastChanged(main, next, file, now);
    const lines = blames.map((b) => {
      switch (b.kind) {
        case "suspects":
          return b.through === true
            ? `  ${b.file}: ${screensTest(b.file) ? "shows screens that" : RENDERER_SOURCE_SCANS.includes(b.file) ? "scans renderer source that" : "imports code that"} ${b.ids.map(branchOf).join(", ")} changed, which no other branch of the stack did`
            : `  ${b.file}: changed by ${b.ids.map(branchOf).join(", ")}`;
        case "untouched":
          return `  ${b.file}: changed by no branch in the stack: it fails on next itself, flaked, or broke through code a branch changed; ${owner(b.file)}`;
        case "on-next": {
          const also = reds
            .find((r) => r.sha === b.also)
            ?.ids.map(branchOf)
            .join(", ");
          return `  ${b.file}: fails on next itself, or flakes that often: it failed too in a stack of ${also}, which shares no branch with this one, and no branch in either changes it; ${owner(b.file)}`;
        }
        case "held":
          return `  ${b.file}: fails in every red stack holding ${b.branches.join(", ")}, ${b.also.length + 1} of them, and next passed without ${b.branches.length === 1 ? "it" : "them"}: ${b.branches.length === 1 ? "it breaks" : "one of them breaks"} it through code the test's file doesn't name`;
      }
    });
    const broken = blames
      .filter((b) => b.kind === "on-next")
      .map((b) => `${b.file} (${owner(b.file)})`);
    return {
      lines: [
        ...(lines.length > 0 ? lines : ["  no failing test named: read the run's log"]),
        ...failureHeadlines(red.failures).map((h) => `  failed in ${h}`),
      ],
      broken: broken.length > 0 ? broken.join("; ") : undefined,
      held: blames.flatMap((b) => (b.kind === "held" ? b.branches : [])),
      alone: failedAlone(red, reds),
      sole: soleSuspect(blames),
      unexplained: blames.length > 0 && blames.every((b) => b.kind === "untouched"),
      aloneFirst: aloneFirst(blames, red.failures),
    };
  } catch (e) {
    return {
      lines: [`  who its failing tests point at is unknown: ${(e as Error).message.trim()}`],
      broken: undefined,
      held: [],
      alone: false,
      sole: undefined,
      unexplained: false,
      aloneFirst: false,
    };
  }
};

/** A tip's verdict and the run it comes from. */
interface Judged {
  readonly verdict: StackVerdict;
  readonly run: Run | undefined;
}

/** One move of the queue: the state written, the decision and what it read. */
interface Moved {
  readonly state: State;
  readonly action: Action;
  readonly prefixes: ReadonlyArray<Prefix>;
  readonly judged: ReadonlyMap<string, Judged>;
  /** What Forgejo answered when it refused the decision's push. */
  readonly refused?: string;
  /** The smallest red prefix: its entries, and its run's link and who each failing test points at, to print. */
  readonly red?: {
    readonly sha: string;
    readonly ids: ReadonlyArray<number>;
    readonly lines: ReadonlyArray<string>;
  };
}

/** The branches a probe's runs go on: next's tip's, the control (`Stack.probe.base`), and each tip's. */
const probeBranches = (probe: NonNullable<State["stacks"][number]["probe"]>): Array<string> =>
  [...(probe.base === undefined ? [] : [probe.base]), ...probe.tips].map((tip) =>
    probeBranch(tip, probe.at),
  );

/** Whether a probe's runs have ended or given up, by the wait its kind has (`probed`, `confirmed`). */
const probeOver = (
  probe: NonNullable<State["stacks"][number]["probe"]>,
  runs: (tip: string) => ReturnType<typeof probeVerdict>,
  now: number,
): boolean =>
  probe.confirm === true
    ? confirmed(probe, runs, now) !== "going"
    : probed(probe, runs, now)?.kind !== "going";

/** A tip's `queue` run and verdict, asking for the jobs' records only for a cancelled run. */
const judge = async (forgejo: Forgejo, sha: string): Promise<Judged> => {
  const run = queueRun(await forgejo.runs(sha));
  const statuses = run?.status === "cancelled" ? await forgejo.statuses(sha) : [];
  return { verdict: stackVerdict(run, statuses), run };
};

/** Anything else that went wrong moving the queue, such as git failing: no one can tell whether trying again helps. */
class Broken extends Error {}

/** `call`, its unexpected errors made `Broken`. */
const surely = async <T>(call: () => Promise<T> | T): Promise<T> => {
  try {
    return await call();
  } catch (e) {
    if (e instanceof OutOfReach || e instanceof Refused || e instanceof VersionMismatch) throw e;
    throw new Broken((e as Error).message.trim());
  }
};

/**
 * Reads the queue, decides and records its next move, then carries it out.
 * Throws `OutOfReach`, `Refused`, `VersionMismatch` or `Broken` with nothing
 * carried out beyond what the state already records.
 */
const moveOnce = async (main: string, d: LandDeps): Promise<Moved> => {
  const t = await surely(() =>
    transact(main, d.now, d.sleep, async (s) => {
      d.trace?.("between: the state read and the probe listing");
      // Looked up after this state was read, as `settle` relies on: a move
      // decided again on a newer state looks again.
      // The probe branches ride on the same ls-remote: those no state names
      // are swept after the write (a deletion that failed, a stack dropped by a
      // write that was no move), and so are the branches of a real-tool check
      // whose caller died, hours old (queue/tools-check.ts).
      const heads = remoteHeads(main, ["next", QUEUE, "probe/*", "check/*"]);
      const next = heads.get("next");
      if (next === undefined) throw new Error("forgejo has no next");
      const queueTip = heads.get(QUEUE);
      haveCommit(main, next);
      const now = d.now();
      const settled = settle(s, {
        now,
        alive: d.alive,
        onNext: (sha) => isAncestor(main, sha, next),
        alone: (e) => replay(next, e, main),
      });
      let state = settled.state;
      const lines = [...settled.lines];
      const judged = new Map<string, Judged>();
      const failedOf = (sha: string) => state.stacks.find((st) => st.sha === sha)?.failed;
      const probeRunsOf = new Map<string, ReturnType<typeof probeVerdict>>();
      /** Who last changed the files a probe found failing alone on next, and what landed last on it. */
      const whoNext = (file: string): string =>
        `${file
          .split("\n")
          .map((f) => `${f} (${lastChanged(main, next, f, now)})`)
          .join("; ")}; next's tip: ${lastChanged(main, next, ".", now)}`;
      const plan = async () => {
        const waiting = state.entries.filter((e) => e.outcome === undefined);
        const skipped: Array<Entry> = [];
        const prefixes = stackOf(next, waiting, (onto, e) => replay(onto, e, main), {
          skipped,
        });
        for (const sha of [
          ...prefixes.map((p) => p.sha),
          ...(queueTip === undefined ? [] : [queueTip]),
        ])
          if (!judged.has(sha)) judged.set(sha, await judge(d.forgejo, sha));
        // Each red prefix's run is recorded once, with who its failing tests point at.
        for (const p of prefixes) {
          const run = judged.get(p.sha)?.run;
          if (judged.get(p.sha)?.verdict !== "red" || run === undefined) continue;
          // Once per stack, but for the run dispatched again after a
          // confirmation: until it shows, the newest run is the one noted.
          const here = state.stacks.find((st) => st.sha === p.sha);
          const known = here?.failed;
          // A record an older land wrote has no run: it is the one run's, unless a rerun is recorded.
          if (
            known !== undefined &&
            (known.run === run.id || (known.run === undefined && here?.probe?.rerun === undefined))
          )
            continue;
          const failures = failuresOf(run, await d.forgejo.statuses(p.sha));
          const red = { sha: p.sha, ids: p.ids, failures };
          const n = noteRed(
            state,
            p,
            { link: run.html_url, failures, run: run.id },
            explain(main, state, next, red, now).lines,
          );
          state = n.state;
          lines.push(...n.lines);
        }
        // The runs of each probed red stack's tips, which its failing test ran alone on.
        const probeRuns = probeRunsOf;
        probeRuns.clear();
        for (const p of prefixes) {
          if (judged.get(p.sha)?.verdict !== "red") continue;
          const probe = state.stacks.find((st) => st.sha === p.sha)?.probe;
          for (const tip of [
            ...(probe?.base === undefined ? [] : [probe.base]),
            ...(probe?.tips ?? []),
          ])
            if (!probeRuns.has(`${tip} ${probe?.at}`))
              probeRuns.set(
                `${tip} ${probe?.at}`,
                probeVerdict(await d.forgejo.runs(tip), tip, probe?.at ?? 0),
              );
        }
        const redOf = (p: Prefix): Red | undefined => {
          const failed = failedOf(p.sha);
          return failed === undefined
            ? undefined
            : { sha: p.sha, ids: p.ids, failures: failed.failures };
        };
        const action = decide({
          prefixes: prefixes.map((p) => p.sha),
          verdictOf: (sha) => judged.get(sha)?.verdict ?? "none",
          runOf: (sha) => judged.get(sha)?.run?.id,
          runningOf: (sha) => {
            const run = judged.get(sha)?.run;
            return run !== undefined && isRunning(run);
          },
          queueTip,
          stackAt: (sha) => state.stacks.find((st) => st.sha === sha),
          parkable: (sha) => {
            const p = prefixes.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            const entry = p === undefined ? undefined : waiting.find((e) => e.id === p.ids[0]);
            if (red === undefined || entry === undefined || entry.parked !== undefined)
              return false;
            // Every entry of the stack that failed, those that landed since too.
            const ids = state.stacks.find((x) => x.sha === sha)?.ids ?? red.ids;
            // Only a verdict the entry reaches by elimination, from a stack that held
            // others whose own prefixes passed: a stack of it alone was observed.
            if (ids.length < 2) return false;
            try {
              const changed = state.entries
                .filter((e) => ids.includes(e.id))
                .flatMap((e) => changedFiles(main, e));
              return (
                mayBeFlake(red.failures, changed) &&
                !explain(main, state, next, red, now).held.includes(entry.branch)
              );
            } catch {
              return false;
            }
          },
          parkedEntries: skipped.flatMap((e) =>
            e.parked === undefined
              ? []
              : [
                  {
                    id: e.id,
                    sha: e.parked.sha,
                    at: e.parked.at,
                    why: `${e.branch}'s stack ${short(e.parked.sha)} failed in ${e.parked.files.join(", ")}, which no branch of that stack changed, and ${e.branch} has waited ${PARK_MS / 60_000} minutes for next to move to get a run of its own: quarantine them (CONTRIBUTING.md, Tests) on a branch and land it with pnpm land <branch> --front, which moves next`,
                  },
                ],
          ),
          culprit: (sha) => {
            const p = prefixes.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            if (red === undefined || red.ids.length < 2) return undefined;
            const { sole, aloneFirst } = explain(main, state, next, red, now);
            if (sole === undefined || !red.ids.includes(sole.id)) return undefined;
            return aloneFirst ? { ...sole, aloneFirst: true as const } : sole;
          },
          probe: (sha): Probe | undefined => {
            const p = prefixes.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            if (p === undefined || red === undefined) return undefined;
            // A lone entry is probed only for tests nothing of it explains, on next's tip alone.
            const lone = p.ids.length < 2;
            // Next's tip says nothing of a file an entry changed, or reaches: the stack's
            // copy of it may be the one that fails.
            const { unexplained, aloneFirst } = explain(main, state, next, red, now);
            if (lone && !unexplained) return undefined;
            const probe = state.stacks.find((x) => x.sha === sha)?.probe;
            // A slow test passes alone, so no run of it on each tip finds an entry
            // for it; any other red is searched, whatever ran alone before it.
            if (headroomRed(red.failures) !== undefined) return undefined;
            if (probe === undefined || probe.confirm === true) {
              const start = searchStart(red.failures, state.stacks, sha);
              return start?.kind === "start"
                ? {
                    ...start,
                    // Next's tip too when a test failing there would fail every tip.
                    ...(unexplained || aloneFirst ? { base: next } : {}),
                    ...(lone ? { controlOnly: true as const } : {}),
                  }
                : start;
            }
            const said = probed(probe, (tip) => probeRuns.get(`${tip} ${probe.at}`) ?? "none", now);
            if (said === undefined || said.kind === "going" || said.kind === "green") return said;
            if (said.kind === "next")
              return { kind: "next", file: probe.file, who: whoNext(probe.file) };
            const id = prefixes[said.count - 1]?.ids.at(-1);
            return id === undefined ? undefined : { kind: "found", id, file: probe.file };
          },
          confirm: (sha): Confirm | undefined => {
            const p = prefixes.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            const slow = red === undefined ? undefined : headroomRed(red.failures);
            if (slow === undefined || red === undefined || !runsAlone(slow.file, slow.runner))
              return undefined;
            // A file one entry changed is that entry's to make fast under a
            // queue run's load, which a run alone on a quiet runner is not:
            // it is blamed at once, as any failing test is.
            if (explain(main, state, next, red, now).sole !== undefined) return undefined;
            const probe = state.stacks.find((x) => x.sha === sha)?.probe;
            if (probe === undefined) return { kind: "start", ...slow };
            // Another kind of probe ran on this stack: not this one's to read.
            if (probe.confirm !== true) return undefined;
            const said = confirmed(
              probe,
              (tip) => probeRuns.get(`${tip} ${probe.at}`) ?? "none",
              now,
            );
            if (said === "going") return { kind: "going" };
            return said === "quiet" ? { kind: "cleared" } : { kind: "confirmed" };
          },
          brokenOnNext: (sha) => {
            const p = prefixes.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            return red === undefined ? undefined : explain(main, state, next, red, now).broken;
          },
          now,
        });
        return { waiting, prefixes, action, redOf };
      };
      let planned = await plan();
      const renewed = renew(state, planned.prefixes);
      if (renewed.lines.length > 0) {
        state = renewed.state;
        lines.push(...renewed.lines);
        planned = await plan();
      }
      // An entry asked to go first goes ahead once no stack's run is under
      // way (no run going on queue, and no stack just pushed or passed) and
      // no red stack is being searched.
      if (
        mayGoAhead(
          planned.action,
          planned.prefixes.some((p) => judged.get(p.sha)?.verdict === "red"),
        ) &&
        (queueTip === undefined || judged.get(queueTip)?.verdict !== "going")
      ) {
        const a = ahead(state);
        if (a.lines.length > 0) {
          state = a.state;
          lines.push(...a.lines);
          planned = await plan();
        }
      }
      const { waiting, prefixes, action, redOf } = planned;
      let ejection: Ejection | undefined;
      if (action.kind === "eject" || action.kind === "park") {
        const first = prefixes[(action.kind === "eject" ? (action.count ?? 1) : 1) - 1];
        const run = first === undefined ? undefined : judged.get(first.sha)?.run;
        const entry = waiting.find(
          (e) => e.id === (action.kind === "eject" ? (action.id ?? first?.ids[0]) : first?.ids[0]),
        );
        if (first !== undefined && run !== undefined && entry !== undefined) {
          const failures = failedOf(first.sha)?.failures ?? [];
          ejection = {
            link: run.html_url,
            failures,
            flake:
              !(action.kind === "eject" && action.alone === true) &&
              mayBeFlake(failures, changedFiles(main, entry)) &&
              !(() => {
                const said = explain(
                  main,
                  state,
                  next,
                  { sha: first.sha, ids: first.ids, failures },
                  now,
                );
                return said.held.includes(entry.branch) || said.alone;
              })(),
          };
        }
      }
      const smallest = prefixes.find((p) => judged.get(p.sha)?.verdict === "red");
      const red = smallest === undefined ? undefined : redOf(smallest);
      const told =
        smallest === undefined || red === undefined
          ? undefined
          : {
              sha: smallest.sha,
              ids: smallest.ids,
              lines: [
                `${short(smallest.sha)} (${smallest.ids.map((id) => waiting.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ")}) failed on queue: ${failedOf(smallest.sha)?.link ?? ""}`,
                ...explain(main, state, next, red, now).lines,
              ],
            };
      const advanceTo = action.kind === "advance" ? prefixes[action.count - 1] : undefined;
      const linked = advanceTo?.sha ?? (action.kind === "wait" ? action.sha : undefined);
      const link = linked === undefined ? undefined : judged.get(linked)?.run?.html_url;
      const r = record(state, action, prefixes, now, {
        ...(link === undefined ? {} : { link }),
        ...(ejection === undefined ? {} : { ejection }),
      });
      return {
        state: r.state,
        lines: [...lines, ...r.lines],
        result: {
          action,
          prefixes,
          judged,
          next,
          queueTip,
          red: told,
          // The probes of red stacks whose runs ended: their branches go.
          ended: r.state.stacks.flatMap((st) =>
            st.probe !== undefined &&
            planned.prefixes.some((p) => p.sha === st.sha) &&
            probeOver(st.probe, (tip) => probeRunsOf.get(`${tip} ${st.probe?.at}`) ?? "none", now)
              ? probeBranches(st.probe)
              : [],
          ),
          listed: [...heads.keys()].filter(isProbeBranch),
          abandoned: [...heads.keys()].filter((b) => {
            const at = checkBranchAt(b);
            return at !== undefined && now - at > CHECK_ABANDONED_MS;
          }),
        },
      };
    }),
  );
  if (t.written) d.trace?.(`wrote the state: ${t.result.action.kind}`);
  const { action, prefixes, judged, next, queueTip, red, listed, abandoned } = t.result;
  // Besides the probes that ended, the probe branches on Forgejo that the state
  // written names no more: a search took the place of a run alone, a write
  // dropped the stack that asked (`pruned`), a withdrawal did, or a deletion
  // failed.  A probe is recorded before its branch is pushed, so a branch
  // listed is named by a state read after the listing, unless a later write
  // dropped its stack; this move's own write may be no write at all, so the
  // state it read says nothing of a probe another caller recorded since.
  const named = new Set(
    [t.state, readState(main).state].flatMap((s) =>
      s.stacks.flatMap((st) => (st.probe === undefined ? [] : probeBranches(st.probe))),
    ),
  );
  const ended = [
    ...new Set([...t.result.ended, ...listed.filter((b) => !named.has(b)), ...abandoned]),
  ];
  const moved = { state: t.state, action, prefixes, judged, ...(red === undefined ? {} : { red }) };
  const tip = (count: number): string => prefixes[count - 1]?.sha ?? "";
  if (action.kind === "advance") {
    d.trace?.("before pushing next");
    const refused = await surely(() => push(main, tip(action.count), "next"));
    d.trace?.("after pushing next");
    // A `next` that moved meanwhile, or a push that went through though its
    // answer was lost, is for the next move to see.
    if (
      refused !== undefined &&
      (await surely(() => remoteHeads(main, ["next"]).get("next"))) === next
    )
      return { ...moved, refused: `Forgejo refused the push to next: ${refused}` };
  } else if (action.kind === "push") {
    d.trace?.("before pushing queue");
    const refused = await surely(() => push(main, tip(action.count), QUEUE, queueTip ?? null));
    d.trace?.("after pushing queue");
    if (
      refused !== undefined &&
      (await surely(() => remoteHeads(main, [QUEUE]).get(QUEUE))) === queueTip
    )
      return { ...moved, refused: `Forgejo refused the push to queue: ${refused}` };
  } else if (action.kind === "dispatch" || action.kind === "rerun") {
    d.trace?.("before dispatching");
    await surely(() => d.forgejo.dispatch(WORKFLOW, QUEUE));
    d.trace?.("after dispatching");
  } else if (action.kind === "probe") {
    // Each tip on a branch of its own, the failing test dispatched on it.  A
    // tip that can't be started shows no run, which `probed` gives up on.
    const at = t.state.stacks.find((st) => st.sha === tip(action.count))?.probe?.at ?? 0;
    // A confirmation runs on the one tip that was red, the others on each.
    const tips =
      action.confirm !== undefined
        ? [tip(action.count)]
        : action.controlOnly === true
          ? []
          : prefixes.slice(0, action.count).map((p) => p.sha);
    // Next's own tip, the control, first: it names no entry, and a failure of
    // it makes the tips' runs worthless.  Then the whole stack's tip, which
    // decides, a Windows runner taking them in turn.  No run carries a
    // deadline: one that started late would fail as a test fails, and `probed`
    // would read it as the first tip to fail.
    const shas = [...(action.base === undefined ? [] : [action.base]), ...tips.toReversed()];
    for (const sha of shas) {
      try {
        const refused = push(main, sha, probeBranch(sha, at));
        if (refused === undefined)
          await d.forgejo.dispatch(PROBE_WORKFLOW, probeBranch(sha, at), {
            runner: action.confirm?.runner ?? action.runner ?? "docker",
            file: action.file,
            ...(action.confirm === undefined
              ? // The daemon on Electron, as the gate runs it on Windows.
                action.runner === undefined
                ? {}
                : { runtime: "electron" }
              : {
                  headroom: "alone",
                  tests: JSON.stringify(action.confirm.tests),
                  // What the gate's job ran the daemon on.
                  runtime: action.confirm.runtime,
                }),
          });
      } catch {
        // Nothing waits for a probe that did not start: the search halves.
      }
    }
  }
  if (ended.length > 0) endProbes(main, ended);
  return moved;
};

/** Deletes the probe `branches` of probes that ended or left the state; one that stays is swept by the next move. */
const endProbes = (main: string, branches: ReadonlyArray<string>): void => {
  let there: ReadonlyMap<string, string>;
  try {
    there = remoteHeads(main, branches);
  } catch {
    // Forgejo out of reach: the next move sweeps them.
    return;
  }
  for (const b of branches) {
    if (!there.has(b)) continue;
    try {
      forgejoGit(["push", REMOTE, "--delete", `refs/heads/${b}`], main);
    } catch {
      // One that can't be deleted doesn't keep the others.
    }
  }
};

/** What a caller prints of a move; printed when it differs from the last. */
const describe = (m: Moved, mine: number | undefined): string => {
  const waiting = m.state.entries.filter((e) => e.outcome === undefined);
  const branches = (p: Prefix | undefined) =>
    (p?.ids ?? []).map((id) => waiting.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");
  const red = m.prefixes.findIndex((p) => m.judged.get(p.sha)?.verdict === "red") + 1;
  const searching =
    red > 1 ? `; ${short(m.prefixes[red - 1]?.sha)}, the first ${red}, failed: searching` : "";
  const place =
    mine === undefined
      ? ""
      : `place ${lineup(m.state).findIndex((e) => e.id === mine) + 1} of ${waiting.length}: `;
  const a = m.action;
  const p = (count: number) => m.prefixes[count - 1];
  switch (a.kind) {
    case "idle":
      return `${place}no entry waits`;
    case "advance":
      return `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) passed on queue: next moves to it`;
    case "eject":
      if (a.alone === true && a.blame !== undefined)
        return `${place}${short(p(a.count ?? 1)?.sha)} (${branches(p(a.count ?? 1))}) failed on queue in ${a.blame.join(", ")}, which fails alone on the tip of ${waiting.find((e) => e.id === a.id)?.branch ?? "one branch"} and passes alone on the one before it: ejecting it on blame, with no search`;
      return a.blame === undefined
        ? `${place}${short(p(1)?.sha)} (${branches(p(1))}) failed on queue: ejecting its first branch`
        : `${place}${short(p(a.count ?? 1)?.sha)} (${branches(p(a.count ?? 1))}) failed on queue in ${a.blame.join(", ")}, which ${a.through === true ? "imports code that only" : "only"} ${waiting.find((e) => e.id === a.id)?.branch ?? "one branch"} changed: ejecting it on blame, with no search`;
    case "park":
      return `${place}${short(p(1)?.sha)} (${branches(p(1))}) failed on queue in tests no branch of it changed: parking its first branch until next moves`;
    case "parked":
      return `${place}waiting for next to move: ${waiting
        .filter((e) => e.parked !== undefined)
        .map((e) => e.branch)
        .join(", ")} parked after a red no branch caused`;
    case "push":
      return `${place}testing ${short(p(a.count)?.sha)} (${branches(p(a.count))}) on queue${searching}`;
    case "probe":
      if (a.controlOnly === true)
        return `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in ${fileList(a.file)}, which none of its entries changed: running it alone${a.runner === undefined ? "" : ` on ${a.runner}`} on next's tip first, to tell whether next itself is red before ejecting anyone for it`;
      return a.confirm === undefined
        ? `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in ${fileList(a.file)}: running it alone${a.runner === undefined ? "" : ` on ${a.runner}`} on each tip${a.base === undefined ? "" : " and on next's"}, to find the entry that breaks it${searching}`
        : `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed only on the headroom rule, in ${a.file}: running it alone on ${a.confirm.runner} to see whether it is still past 40% of its limit there before ejecting anyone${searching}`;
    case "rerun":
      return a.alone === true
        ? `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in a test that passed alone on its own tip: no entry breaks it, so ejecting no one and dispatching check.yml on queue for it again, once`
        : `${place}${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed only on the headroom rule, and its slow test ran quiet alone: it was a loaded run, so ejecting no one and dispatching check.yml on queue for it again`;
    case "dispatch":
      return `${place}no run of ${short(p(a.count)?.sha)} showed: dispatching check.yml on queue`;
    case "wait": {
      const run = m.judged.get(a.sha)?.run;
      const pr = m.prefixes.find((x) => x.sha === a.sha);
      const what = pr === undefined ? "" : ` (${branches(pr)})`;
      if (a.probing === true)
        return `${place}waiting for the failing test of ${short(a.sha)}${what}, run alone on each tip and on next's${searching}`;
      return `${place}waiting for the run of ${short(a.sha)}${what} on queue${run === undefined ? "" : `: ${run.html_url}`}${searching}`;
    }
    case "stop":
      return `${place}the queue stopped: ${a.why}`;
  }
};

/**
 * Moves the queue again and again: until entry `mine` leaves it (the entry
 * is the result), or, with no entry of its own, until no entry waits (exit
 * 0); or until it can't go on (the exit code).  A caller that gives up
 * while its entry waits leaves the entry in the queue, as it says.
 */
const follow = async (
  main: string,
  d: LandDeps,
  mine: number | undefined,
  branch: string | undefined,
  /** When a caller following `branch`'s entry gives up, STILL_WAITING, the entry staying. */
  limit?: { readonly until: number; readonly branch: string },
): Promise<{ readonly entry: Entry } | { readonly code: number }> => {
  const stays =
    branch === undefined
      ? "the waiting entries stay in the queue: run pnpm land to move it again"
      : `${branch}'s entry stays in the queue and lands with whoever moves it next: run pnpm land ${branch} again to follow it`;
  /** Gives up with `code`, the entry staying in the queue. */
  const leave = (code: number, why: string) => {
    d.err(`${why}: ${stays}`);
    return { code };
  };
  /**
   * Sleeps until the next look, or gives up with STILL_WAITING once `limit`
   * has passed.  Asked only before a sleep: a move that skips it, such as
   * an advance that the next move's settle records as the landing, is
   * never cut off before that.
   */
  const pause = async (): Promise<{ readonly code: number } | undefined> => {
    if (limit === undefined || d.now() < limit.until) {
      await d.sleep(d.pollMs);
      return undefined;
    }
    d.err(
      `still waiting in the queue: follow it with pnpm land --wait ${limit.branch}.  ${limit.branch}'s entry stays and lands without this caller; this caller stops after ${FOLLOW_MS / 60_000} minutes, before an agent's 2-hour background limit would end it`,
    );
    return { code: STILL_WAITING };
  };
  const outage = outageClock(d.now);
  let said = "";
  let last = "";
  const told = new Set<string>();
  for (;;) {
    let m: Moved;
    try {
      m = await moveOnce(main, d);
      if (outage.down()) d.out("Forgejo answers again");
      outage.answered();
    } catch (e) {
      if (e instanceof OutOfReach) {
        const first = !outage.down();
        if (outage.failed())
          return leave(
            NO_VERDICT,
            `Forgejo still out of reach after ${OUTAGE_MS / 60_000} minutes`,
          );
        if (first)
          d.err(
            `Forgejo is out of reach; trying again for ${OUTAGE_MS / 60_000} minutes: ${e.message}`,
          );
        const gaveUp = await pause();
        if (gaveUp !== undefined) return gaveUp;
        continue;
      }
      if (e instanceof Refused) return leave(NO_VERDICT, `no verdict: ${e.message}`);
      if (e instanceof VersionMismatch) {
        d.err(`refused: ${e.message}`);
        return { code: REFUSED };
      }
      if (e instanceof Broken) {
        // An entry that breaks every move must not hold up the queue for good:
        // its caller withdraws it unless a stack holds it.
        if (branch === undefined) {
          d.err(
            `no verdict: ${e.message}: the waiting entries stay in the queue: run pnpm land again once that is fixed`,
          );
          return { code: NO_VERDICT };
        }
        // Only an entry this process is still the caller of: a newer land
        // that took it over, or an end it already reached, is none of its business.
        type Fate = "withdrawn" | "in a stack" | "not its entry" | "write failed";
        let fate: Fate = "not its entry";
        if (mine !== undefined) {
          const id = mine;
          try {
            const t = await transact<Fate>(main, d.now, d.sleep, (s) => {
              const x = s.entries.find((y) => y.id === id && y.outcome === undefined);
              if (x === undefined || x.caller.pid !== d.self.pid || x.caller.start !== d.self.start)
                return { state: s, lines: [], result: "not its entry" };
              if (staked(s, id)) return { state: s, lines: [], result: "in a stack" };
              return { ...withdrawUnstaked(s, id, d.now(), "broken"), result: "withdrawn" };
            });
            fate = t.result;
            if (t.written) d.trace?.("wrote the state: withdrawn");
          } catch (w) {
            fate = "write failed";
            d.err(`withdrawing the entry failed: ${(w as Error).message.trim()}`);
          }
        }
        const says: Record<Fate, string> = {
          withdrawn: `${branch}'s entry is withdrawn, so it can't hold up the queue: land it again once that is fixed`,
          "in a stack": `${branch}'s entry is in a stack, so it stays in the queue: land it again once that is fixed`,
          "not its entry": `${branch}'s entry is no longer this landing's (taken over or ended): this one leaves it alone`,
          "write failed": `${branch}'s entry stays in the queue: pnpm land --withdraw ${branch} withdraws it`,
        };
        d.err(`no verdict: ${e.message}: ${says[fate]}`);
        return { code: NO_VERDICT };
      }
      throw e;
    }
    if (m.refused !== undefined) return leave(PUSH_REFUSED, m.refused);
    // A red run is told, once, to the callers of its stack and to drivers.
    if (
      m.red !== undefined &&
      !told.has(m.red.sha) &&
      (mine === undefined || m.red.ids.includes(mine))
    ) {
      told.add(m.red.sha);
      for (const l of m.red.lines) d.out(l);
    }
    if (mine !== undefined) {
      const took = m.state.entries.find((x) => x.took === mine);
      if (took !== undefined) mine = took.id;
      const e = m.state.entries.find((x) => x.id === mine);
      if (e === undefined) {
        d.err(
          `a newer pnpm land ${branch} put the branch's newer commit in this entry's place, and follows it now`,
        );
        return { code: NO_VERDICT };
      }
      if (e.outcome !== undefined) return { entry: e };
    } else if (m.action.kind === "idle") {
      d.out("no entry waits in the queue");
      return { code: LANDED };
    }
    if (m.action.kind === "stop" && (mine === undefined || concerns(m.action, mine))) {
      d.err(
        `the queue stopped: ${m.action.why}: ${stays}; pnpm land --status shows it, and while it is stopped pnpm land --withdraw <branch> takes a branch known to cause it out of its stack`,
      );
      return { code: NO_VERDICT };
    }
    const line = describe(m, mine);
    if (line !== said) d.out(line);
    said = line;
    // A `next` move or an ejection changes what the next move sees at once;
    // the same one again means it didn't take, and waits like the rest.
    const key = `${m.action.kind} ${m.action.kind === "advance" ? (m.prefixes[m.action.count - 1]?.sha ?? "") : (m.prefixes[0]?.sha ?? "")}`;
    if (
      (m.action.kind !== "advance" && m.action.kind !== "eject" && m.action.kind !== "park") ||
      key === last
    ) {
      const gaveUp = await pause();
      if (gaveUp !== undefined) return gaveUp;
    }
    last = key;
  }
};

/** What finishing a landing needs to know of the branch. */
interface Finishing {
  readonly branch: string;
  /** The branch's worktree; "" when it has none. */
  readonly folder: string;
  readonly main: string;
  readonly keep: boolean;
  /** False when the branch is gone already: step 5 has nothing to do. */
  readonly clean?: false;
  /** With `clean: false`, a worktree another follower left detached at the commit that joined. */
  readonly left?: string;
}

/**
 * The exit code for how `e` left the queue, after step 5 for a landed one,
 * whose branch is judged against the commit that joined (`e.vetted`), not
 * against a newer one the caller may hold.
 */
const finish = (e: Entry, f: Finishing, d: LandDeps): number => {
  const o = e.outcome;
  switch (o?.kind) {
    case "landed":
      d.out(`next has ${f.branch} in ${short(o.next)}`);
      if (f.clean !== false) cleanUp(f, e.vetted, o.tip, d);
      else if (f.left !== undefined) removeWorktree(f.left, f.main, d);
      d.out(`landed ${o.tip}: ${o.link}`);
      return LANDED;
    case "on-next":
      d.out(`${f.branch}'s changes were already on next: nothing to land`);
      if (f.clean !== false) cleanUp(f, e.vetted, undefined, d);
      else if (f.left !== undefined) removeWorktree(f.left, f.main, d);
      return LANDED;
    case "conflict":
      d.err(
        `${f.branch} conflicts with next in ${o.files.join(", ")}: rebase it on forgejo/next, push it and land it again; it is as it was`,
      );
      return CONFLICT;
    case "ejected":
      if (o.parent !== undefined) {
        d.err(
          `ejected: ${f.branch} was landed after ${o.parent}, whose entry left the queue without landing (ejected, in conflict or withdrawn): once ${o.parent} lands, land ${f.branch} again, rebased on next if it carries ${o.parent}'s commits`,
        );
        return EJECTED;
      }
      d.err(
        o.blame === undefined
          ? `ejected: the stack ${short(o.sha)}, with ${f.branch} first, failed: ${o.link}`
          : o.alone === true
            ? `ejected: the stack ${short(o.sha)} failed in ${o.blame.join(", ")}, which fails alone on ${f.branch}'s tip and passes alone on the tip before it: ${o.link}`
            : `ejected on blame, with no search: the stack ${short(o.sha)} failed in ${o.blame.join(", ")}, and ${f.branch} is the only branch of that stack whose changes ${o.through === true ? `${o.blame.length === 1 ? "it imports" : "they import"}, directly or through other files` : `touch ${o.blame.length === 1 ? "it" : "them"}`}: ${o.link}`,
      );
      for (const line of o.failures.length > 0
        ? o.failures
        : ["no job recorded its failures: read the run's log"])
        d.err(line);
      {
        // Whether the branch touched each failing file tells a flake from a
        // break, so no one reruns a stack to find out.
        const touched = new Set(changedFiles(f.main, e));
        for (const file of failingFiles(o.failures))
          d.err(
            `  ${file}: ${touched.has(file) ? `${f.branch} changes it` : `${f.branch} changes none of it`}`,
          );
      }
      if (o.flake && o.through === undefined)
        d.err(`${f.branch} changes none of the failing tests' files: the failure may be a flake`);
      if (o.blame !== undefined)
        d.err(
          `If ${f.branch} is innocent (a flake, or a break through code the test's file doesn't name), land it again with pnpm land ${f.branch}: the queue tests it with whatever waits then`,
        );
      d.err(
        `Landing the same tree again on an unmoved next makes the same commit, whose run is never repeated, so it would be ejected at once.  Land it again once next has moved, or once the failing test is fixed or quarantined (CONTRIBUTING.md, Tests), or after amending ${f.branch}.`,
      );
      d.err(`A Windows run of ${f.branch} on request: ${windowsRunCommand(f.branch, f.main)}`);
      return EJECTED;
    case "withdrawn":
      d.err(
        o.by === "broken"
          ? `${f.branch}'s entry was withdrawn because its moves of the queue kept breaking: land it again to rejoin`
          : `${f.branch}'s entry was withdrawn (land --withdraw): land it again to rejoin`,
      );
      return NO_VERDICT;
    case undefined:
      return NO_VERDICT;
  }
};

/**
 * Removes the worktree `folder` unless a process runs from it, as step 5
 * does, and says what happened; whether it is gone.
 */
const removeWorktree = (folder: string, main: string, d: LandDeps): boolean => {
  if (d.busy(folder)) {
    d.out(
      `${folder} still has a running process: it stays; from outside it, run git worktree remove ${folder}`,
    );
    return false;
  }
  try {
    git(["worktree", "remove", folder], main);
  } catch (e) {
    d.err(`removing the worktree failed: ${(e as Error).message.trim()}`);
    return false;
  }
  d.out(`removed ${folder}: cd out of it before the next command`);
  return true;
};

/**
 * Step 5, or --keep's reset; `vetted` is the commit that joined the queue,
 * `tip` the branch's landed commit, undefined when its changes were on `next`
 * already.  Trouble here is printed, since the commit is already on `next`.
 * A branch that moved past `vetted` stays, here and on `forgejo`.
 */
const cleanUp = (f: Finishing, vetted: string, tip: string | undefined, d: LandDeps): void => {
  const { branch, folder, main } = f;
  const attempt = (what: string, run: () => void): boolean => {
    try {
      run();
      return true;
    } catch (e) {
      d.err(`${what} failed: ${(e as Error).message.trim()}`);
      return false;
    }
  };
  // Only while it holds `vetted`: a newer commit pushed there is for the next landing.
  const deleteRemote = () => {
    try {
      forgejoGit(
        ["push", `--force-with-lease=refs/heads/${branch}:${vetted}`, REMOTE, "--delete", branch],
        main,
      );
    } catch (e) {
      const message = (e as Error).message.trim();
      if (/\(stale info\)/.test(message))
        d.out(`forgejo/${branch} has moved on since ${short(vetted)}: it stays`);
      else d.err(`deleting forgejo/${branch} failed: ${message}`);
    }
  };
  d.trace?.("before cleaning up");
  const local = revOf(`refs/heads/${branch}`, main);
  if (f.keep) {
    if (local !== vetted) {
      if (tip !== undefined)
        d.out(
          `${branch} has moved on since ${short(vetted)}: to put its newer commits on what landed, run git -C ${folder} rebase --onto ${tip} ${vetted} ${branch}`,
        );
    } else if (tip === undefined) {
      d.out(`${branch}'s changes are on next in other commits: rebase it on forgejo/next`);
    } else if (tip !== vetted) {
      const reset = () => {
        const holder = worktrees(main).find((w) => w.branch === branch);
        if (holder === undefined) git(["update-ref", `refs/heads/${branch}`, tip, vetted], main);
        else git(["reset", "--quiet", "--keep", tip], holder.path);
      };
      if (attempt(`resetting ${branch} to ${short(tip)}`, reset))
        d.out(`reset ${branch} to its landed commit ${short(tip)}`);
    }
    deleteRemote();
    d.out(`kept ${branch} and ${folder}`);
    d.trace?.("after cleaning up");
    return;
  }
  if (local !== vetted) {
    d.out(`${branch} has moved on since ${short(vetted)}: it and ${folder} stay`);
    d.trace?.("after cleaning up");
    return;
  }
  let removed = folder === "";
  if (folder === "") {
    // No worktree holds the branch: only the branch is left.
  } else {
    removed = removeWorktree(folder, main, d);
  }
  if (!removed)
    attempt("detaching the worktree", () => {
      if (worktrees(main).some((w) => w.branch === branch)) git(["checkout", "--detach"], folder);
    });
  attempt(`deleting ${branch}`, () => git(["branch", "-D", branch], main));
  deleteRemote();
  d.trace?.("after cleaning up");
};

/** Prints the queue as the header's --status describes; changes nothing. */
export const status = async (cwd: string, d: LandDeps): Promise<number> => {
  const main = mainOf(cwd);
  let state: State;
  try {
    state = readState(main).state;
  } catch (e) {
    if (e instanceof VersionMismatch) {
      const code = olderThanNext(main, d, d.now() + FOLLOW_MS, "pnpm land --status");
      if (code !== undefined) return code;
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
  let heads: ReadonlyMap<string, string> | undefined;
  try {
    heads = remoteHeads(main, ["next", QUEUE]);
  } catch (e) {
    if (!(e instanceof OutOfReach)) throw e;
    d.err(`Forgejo is out of reach: next, queue and the runs are unknown: ${e.message}`);
  }
  const judged = async (sha: string): Promise<Judged | undefined> => {
    try {
      return await judge(d.forgejo, sha);
    } catch {
      return undefined;
    }
  };
  const head = (b: string) =>
    heads === undefined ? "unknown" : heads.has(b) ? short(heads.get(b)) : "none";
  const staleNext = heads?.get("next");
  if (staleNext !== undefined) {
    try {
      haveCommit(main, staleNext);
    } catch {
      // Not fetched: `staleBy` then can't tell, and says nothing.
    }
    const stale = d.staleBy(staleNext);
    if (stale !== undefined) {
      const code = d.rerun(staleNext, stale, d.now() + FOLLOW_MS);
      if (code !== undefined) return code;
      d.err(
        `refused: this checkout's pnpm land is older than next's (${stale}), so this status may lack what next's shows, and next's couldn't be set up: run git merge --ff-only forgejo/next in this checkout, or pnpm land --status from a checkout of next`,
      );
      return REFUSED;
    }
  }
  d.out(`next ${head("next")}, queue ${head(QUEUE)}`);
  const waiting = lineup(state);
  const ids = new Set(waiting.map((e) => e.id));
  const branches = (list: ReadonlyArray<number>) =>
    list.map((id) => state.entries.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");
  const asked = askedFirst(main, d.now(), waiting);
  if (waiting.length === 0) d.out("no entry waits");
  else {
    d.out("waiting:");
    waiting.forEach((e, i) =>
      d.out(
        `  ${i + 1}. ${e.branch} ${short(e.vetted)}${e.newer === undefined ? "" : ` (then ${short(e.newer.vetted)})`}, joined ${clock(e.joined)}${e.front === true ? `, front, asked by ${asked.get(e.branch) ?? "an earlier land"}: goes ahead of the branches that joined before it once no stack's run is under way and no red stack is being searched` : ""}${e.after === undefined ? "" : `, after ${e.after}`}${e.parked === undefined ? "" : `, parked since ${clock(e.parked.at)} until next moves: ${short(e.parked.sha)} failed in ${e.parked.files.join(", ")}, which no branch of its stack changed`}, caller ${e.caller.pid} ${d.alive(e.caller) ? "running" : `gone: pnpm land ${e.branch} resumes it`}`,
      ),
    );
  }
  if (state.starting.length > 0) {
    d.out("starting:");
    for (const x of state.starting)
      d.out(
        `  ${x.branch} ${short(x.commit)}, waiting for its own run since ${clock(x.since)}, caller ${x.caller.pid} ${d.alive(x.caller) ? "running" : `gone: pnpm land ${x.branch} resumes it`}`,
      );
  }
  const next = heads?.get("next");
  /** Who each failing test of red stack `st` points at, a line each, when `next` is known. */
  const pointed = async (st: (typeof state.stacks)[number], j: Judged | undefined) => {
    if (next === undefined) return;
    const run = j?.run;
    let failures = st.failed?.failures;
    if (failures === undefined && run !== undefined)
      failures = await d.forgejo.statuses(st.sha).then(
        (x) => failuresOf(run, x),
        () => undefined,
      );
    if (failures === undefined) return;
    for (const l of explain(main, state, next, { sha: st.sha, ids: st.ids, failures }, d.now())
      .lines)
      d.out(l);
  };
  const queued = state.stacks.filter((st) => st.ids.some((id) => ids.has(id)));
  let inFlight: (typeof queued)[number] | undefined;
  for (const st of queued)
    if (st.pushed !== undefined && (inFlight?.pushed ?? -1) <= st.pushed) inFlight = st;
  if (inFlight !== undefined) {
    const j = await judged(inFlight.sha);
    const word = j === undefined ? "unknown" : j.verdict === "none" ? "no run yet" : j.verdict;
    d.out(
      `in flight: ${short(inFlight.sha)} (${branches(inFlight.ids)}) on queue: ${word}${j?.run === undefined ? "" : ` ${j.run.html_url}`}`,
    );
    if (j?.verdict === "red") await pointed(inFlight, j);
  }
  for (const st of queued) {
    if (st === inFlight) continue;
    const j = await judged(st.sha);
    if (j?.verdict === "red") {
      d.out(`red: ${short(st.sha)} (${branches(st.ids)}): ${j.run?.html_url ?? ""}`);
      await pointed(st, j);
    }
  }
  if (state.stopped !== undefined) d.out(`stopped: ${state.stopped.why}`);
  if (
    waiting.length > 0 &&
    !waiting.some((e) => d.alive(e.caller)) &&
    !state.drivers.some((c) => d.alive(c))
  )
    d.out("stalled: no live caller: run `pnpm land` to drive it");
  const left = history(main, d.now(), 24 * 60 * 60_000).flatMap((c) =>
    c.lines.filter(isOutcomeLine).map((l) => `  ${clock(c.at)} ${l}`),
  );
  if (left.length > 0) {
    d.out("last day:");
    for (const l of left) d.out(l);
  }
  const unreviewed = history(main, d.now(), 24 * 60 * 60_000).flatMap((c) =>
    c.lines.filter((l) => /^unreviewed \S+ at \w+: /.test(l)).map((l) => `  ${clock(c.at)} ${l}`),
  );
  if (unreviewed.length > 0) {
    d.out("unreviewed landings, last day:");
    for (const l of unreviewed) d.out(l);
  }
  const refusals = refusalsOf(history(main, d.now(), 24 * 60 * 60_000).flatMap((c) => c.lines));
  if (refusals.length > 0) {
    d.out("join refusals, last day:");
    for (const r of refusals)
      d.out(
        `  ${r.branches.length >= 2 ? "triage today: " : ""}${r.test}: ${r.branches.length} branch${r.branches.length === 1 ? "" : "es"} (${r.branches.join(", ")})`,
      );
  }
  if (next !== undefined) for (const l of await headroomOn(main, next, d)) d.out(l);
  const timer = await timerVerdicts(d);
  for (const l of screensOnNext(timer)) d.out(l);
  if (next !== undefined) for (const l of await slowForGood(main, next, d, timer)) d.out(l);
  const leaving = await canLeaveExempt(d);
  if (leaving.length > 0) {
    d.out("exempt list (scripts/headroom-exempt.ts), entries that can leave it:");
    for (const l of leaving) d.out(l);
  }
  return 0;
};

/**
 * Who asked each of `waiting`'s entries asked to go first to do so, by
 * branch, from the state's log since the oldest of them joined: the newest
 * `asked by` its branch's lines name.
 */
const askedFirst = (
  main: string,
  now: number,
  waiting: ReadonlyArray<Entry>,
): ReadonlyMap<string, string> => {
  const front = waiting.filter((e) => e.front === true);
  const by = new Map<string, string>();
  if (front.length === 0) return by;
  const since = Math.min(...front.map((e) => e.joined));
  for (const c of history(main, now, now - since + 60_000))
    for (const l of c.lines) {
      const m =
        /^(?:join (\S+) at \w+|replace (\S+)'s \w+ with \w+|(\S+) waits) to go first, asked by (.+)$/.exec(
          l,
        );
      const branch = m?.[1] ?? m?.[2] ?? m?.[3];
      if (branch !== undefined && m?.[4] !== undefined && !by.has(branch)) by.set(branch, m[4]);
    }
  return by;
};

/**
 * Each entry of the headroom exempt list whose test was under `SHARE` of its
 * limit in at least `FAILING_RUNS` of its job's latest `RECENT_RUNS` queue
 * runs (the runs' records, `recentSeen`), which is when its line can go; a
 * run whose record was cut short says nothing of a test.  None when Forgejo
 * can't say.
 */
const canLeaveExempt = async (d: LandDeps): Promise<ReadonlyArray<string>> => {
  const statuses = new Map<string, ReturnType<typeof d.forgejo.statuses>>();
  const source = {
    pushRuns: (page: number) => d.forgejo.pushRuns(page),
    statuses: (sha: string) => {
      const known = statuses.get(sha) ?? d.forgejo.statuses(sha);
      statuses.set(sha, known);
      return known;
    },
  };
  const lines: Array<string> = [];
  try {
    for (const job of new Set(exempt.map((e) => e.job))) {
      const recent = await recentSeen(job, source, {
        count: RECENT_RUNS,
        skip: new Set(),
        failed: () => {},
      });
      for (const e of exempt.filter((x) => x.job === job)) {
        const key = seenKey(e.test);
        const under = recent.filter((r) => !r.cut && !r.keys.has(key)).length;
        if (under >= FAILING_RUNS)
          lines.push(
            `  ${e.test} (${job}): can leave the exempt list: under ${SHARE * 100}% in ${under} of its job's last ${recent.length} queue runs`,
          );
      }
    }
  } catch {
    return [];
  }
  return lines;
};

/**
 * The tests past `SHARE` of their limit in `FAILING_RUNS` or more of their
 * job's latest `RECENT_RUNS` queue runs, for each job `next`'s run recorded
 * headroom for, the exempt list's aside: no one branch made them slow, so
 * they fail no run, and each is an item for whoever last changed its file.
 * Each is named from those runs' headroom statuses, the most often slow
 * first, with that person; none when Forgejo can't say.
 */
const slowForGood = async (
  main: string,
  next: string,
  d: LandDeps,
  timer: TimerVerdicts,
): Promise<ReadonlyArray<string>> => {
  const read = cachedStatuses(d);
  const slow: Array<{ line: string; times: number }> = [];
  const count = async (job: string, recent: ReadonlyArray<Seen>, runs: string) => {
    const named = new Map<string, string>();
    for (const r of recent)
      for (const s of await read(r.commit))
        if (jobOfHeadroom(s.context) === job)
          for (const l of s.description.split("\n")) {
            const f = readFlagged(l);
            if (f !== undefined) named.set(f.test, f.file);
          }
    for (const [test, file] of named) {
      if (exempt.some((e) => e.job === job && e.test === test)) continue;
      // A branch's own slow test, ejected with it, leaves no file on next.
      if (!gitOk(["cat-file", "-e", `${next}:${file}`], main)) continue;
      const times = recent.filter((r) => r.keys.has(seenKey(test))).length;
      if (times >= FAILING_RUNS)
        slow.push({
          times,
          line: `  ${test} (${job}): past ${SHARE * 100}% in ${times} of its job's last ${recent.length} ${runs}; ${lastChanged(main, next, file, d.now())}`,
        });
    }
  };
  try {
    const jobs = new Set(
      (await read(next)).flatMap((s) => {
        const job = jobOfHeadroom(s.context);
        return job === undefined || timer.has(job) ? [] : [job];
      }),
    );
    for (const job of jobs)
      await count(
        job,
        await recentSeen(
          job,
          { pushRuns: (page) => d.forgejo.pushRuns(page), statuses: read },
          { count: RECENT_RUNS, skip: new Set(), failed: () => {} },
        ),
        "queue runs",
      );
    // The screens tests a queue run may not run: counted over the full runs on next.
    for (const [job, verdicts] of timer)
      await count(
        job,
        verdicts.flatMap((v) => v.seen ?? []).slice(0, RECENT_RUNS),
        "full runs on next",
      );
  } catch {
    return [];
  }
  if (slow.length === 0) return [];
  return [
    `slow for good: tests past ${SHARE * 100}% of their limit in ${FAILING_RUNS} or more of their job's last ${RECENT_RUNS} queue runs, which fails no run; each is an item for its owner, due in 3 days (CONTRIBUTING.md, Tests):`,
    ...slow
      .toSorted((a, b) => b.times - a.times || a.line.localeCompare(b.line))
      .map((n) => n.line),
  ];
};

/** `d.forgejo.statuses`, each commit's asked once per status. */
const cachedStatuses = (d: LandDeps) => {
  const statuses = new Map<string, ReturnType<typeof d.forgejo.statuses>>();
  return (sha: string) => {
    const known = statuses.get(sha) ?? d.forgejo.statuses(sha);
    statuses.set(sha, known);
    return known;
  };
};

/** A verdict of the full screens run on next (screens-run.ts), with what it saw past 40%. */
interface TimerVerdict {
  readonly sha: string;
  readonly status: Status;
  readonly seen?: Seen;
}

/** Each job of the full screens run on next, with its verdicts, the newest first. */
type TimerVerdicts = ReadonlyMap<string, ReadonlyArray<TimerVerdict>>;

/**
 * The verdicts of the full screens runs on `next` among its latest runs
 * (screens.yml, the timer's and any dispatch there), by job, the newest first; a commit whose
 * run is still going says nothing.  None when Forgejo can't say.
 */
const timerVerdicts = async (d: LandDeps): Promise<TimerVerdicts> => {
  const read = cachedStatuses(d);
  const byJob = new Map<string, Array<TimerVerdict>>();
  try {
    const shas = [
      ...new Set(
        (await d.forgejo.workflowRuns("screens.yml"))
          .filter((r) => r.prettyref === "next")
          .map((r) => r.commit_sha),
      ),
    ];
    for (const sha of shas) {
      const all = await read(sha);
      for (const status of all) {
        const job = jobOfVerdict(status.context);
        if (job === undefined || status.status === "pending") continue;
        const record = all.find((s) => s.context === seenContext(job));
        const keys = record === undefined ? undefined : decodeSeen(record.description);
        const list = byJob.get(job) ?? [];
        list.push({
          sha,
          status,
          ...(record === undefined || keys === undefined
            ? {}
            : { seen: { keys, cut: seenCut(record.description), commit: sha } }),
        });
        byJob.set(job, list);
      }
    }
  } catch {
    return new Map();
  }
  return byJob;
};

/**
 * The newest verdict of each job of the full screens run on next: green as
 * a line, red whole, with what failed, the first red of its streak and the
 * landings since the last green run, for an item to be filed.
 */
const screensOnNext = (timer: TimerVerdicts): ReadonlyArray<string> => {
  if (timer.size === 0) return [];
  const lines = [
    "screens on next: every screens test, hourly on Linux and nightly on Windows (screens.yml), which fails no run; each red is an item for the landings it names (CONTRIBUTING.md, Tests):",
  ];
  for (const [job, verdicts] of [...timer].toSorted(([a], [b]) => a.localeCompare(b))) {
    // A newer run that ended before its tests ran gave no verdict: said, beside the newest that did.
    const none = verdicts[0]?.status.status === "error" ? verdicts[0] : undefined;
    if (none !== undefined)
      lines.push(`  ${job}: no verdict at ${short(none.sha)} ${none.status.target_url}`);
    const v = verdicts.find((x) => x.status.status !== "error");
    if (v === undefined) continue;
    const red = v.status.status !== "success";
    lines.push(`  ${job}: ${red ? "red" : "green"} at ${short(v.sha)} ${v.status.target_url}`);
    if (red) for (const l of v.status.description.split("\n")) lines.push(`    ${l}`);
  }
  return lines;
};

/**
 * The tests past `SHARE` of their limit in `next`'s runs, the worst
 * job's time for each, then the files past `SLOW_FILE_MS` that
 * vitest.config.ts doesn't start first, the slowest first, each with
 * whoever last changed its file, each job whose logs couldn't be read for
 * it, and each job whose status was cut short of its list; none when no
 * job flagged one, or Forgejo can't say.
 */
const headroomOn = async (
  main: string,
  next: string,
  d: LandDeps,
): Promise<ReadonlyArray<string>> => {
  const statuses = await d.forgejo.statuses(next).catch(() => []);
  const worst = new Map<string, { line: string; job: string; share: number; file: string }>();
  const late = new Map<string, { line: string; job: string; ms: number }>();
  const unread: Array<string> = [];
  for (const s of statuses) {
    const job = jobOfHeadroom(s.context);
    if (job === undefined) continue;
    const lines = s.description.split("\n");
    if (lines.includes(UNREADABLE)) unread.push(`  ${job}: ${UNREADABLE}`);
    // `headroomStatus` cuts a list too long for one status: a last line that
    // counts what it left out, or `…` at the end of the first line when even
    // that doesn't fit.
    const left = readCut(s.description);
    if (left !== undefined)
      unread.push(
        `  ${job}: ${left} more not shown, as its status is cut short; the whole list is in its job's log: ${s.target_url}`,
      );
    else if (lines.length === 1 && s.description.endsWith("…"))
      unread.push(
        `  ${job}: its status is cut short, in its first line; the whole list is in its job's log: ${s.target_url}`,
      );
    for (const line of lines) {
      const u = readUnlisted(line);
      if (u !== undefined && u.ms > (late.get(u.file)?.ms ?? 0))
        late.set(u.file, { line: line.trim(), job, ms: u.ms });
      const f = readFlagged(line);
      if (f === undefined) continue;
      const share = f.ms / f.limit;
      const was = worst.get(f.test);
      if (was === undefined || share > was.share)
        worst.set(f.test, { line: line.trim(), job, share, file: f.file });
    }
  }
  if (worst.size === 0 && late.size === 0 && unread.length === 0) return [];
  return [
    `headroom: tests past ${SHARE * 100}% of their limit, and slow files that start late, in next's runs:`,
    ...[...worst.values()]
      .toSorted((a, b) => b.share - a.share)
      .map((w) => `  ${w.line} (${w.job}); ${lastChanged(main, next, w.file, d.now())}`),
    ...[...late]
      .toSorted(([, a], [, b]) => b.ms - a.ms)
      .map(([file, l]) => `  ${l.line} (${l.job}); ${lastChanged(main, next, file, d.now())}`),
    ...unread,
  ];
};

/**
 * `pnpm land --withdraw <branch>`: ends the branch's landing as the header
 * says, killing no process; resolves to the exit code.
 */
export const withdrawLanding = async (
  cwd: string,
  branch: string,
  d: LandDeps,
): Promise<number> => {
  try {
    const t = await transact(mainOf(cwd), d.now, d.sleep, (s) => {
      const r = withdraw(s, branch, d.now());
      return { ...r, result: r };
    });
    if (t.result.refused) {
      d.err(`refused: ${t.result.what}`);
      return REFUSED;
    }
    if (t.written) d.trace?.("wrote the state: withdrawn");
    d.out(t.result.what);
    return LANDED;
  } catch (e) {
    if (e instanceof VersionMismatch) {
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
};

/**
 * Whether a process runs from inside `folder` (`lsof +D`), not counting this
 * process, its parents and idle shells.
 */
export const busyFolder = (folder: string): boolean => {
  let out = "";
  try {
    out = execFileSync("lsof", ["+D", folder, "-Fp"], { encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    // lsof exits 1 with no pids when nothing has the folder open, and may
    // warn on stderr (containers: unreadable /proc entries).  Any other
    // failure, such as no lsof at all, must not read as "nobody".
    const x = e as { status?: number; stdout?: string };
    if (x.status !== 1) return true;
    out = String(x.stdout ?? "");
  }
  const mine = new Set<number>();
  for (let p = process.pid; p > 1 && !mine.has(p);) {
    mine.add(p);
    try {
      p = Number(execFileSync("ps", ["-o", "ppid=", "-p", String(p)], { encoding: "utf8" }).trim());
    } catch {
      break;
    }
  }
  // A shell with nothing running under it that stands in the folder is
  // someone's terminal left there: removing the folder only leaves it in a
  // deleted directory.  A shell with a child, or any other
  // program, counts.
  const isIdleShell = (pid: number): boolean => {
    try {
      const comm = execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" });
      if (!/^(sh|bash|zsh|fish|dash|ksh)$/.test(comm.trim().replace(/^-/, "").split("/").pop()!))
        return false;
    } catch {
      return false;
    }
    try {
      execFileSync("pgrep", ["-P", String(pid)], { stdio: "pipe" });
      return false;
    } catch (e) {
      return (e as { status?: number }).status === 1;
    }
  };
  return out
    .split("\n")
    .filter((l) => l.startsWith("p"))
    .map((l) => Number(l.slice(1)))
    .some((pid) => !mine.has(pid) && !isIdleShell(pid));
};

/** Runs `pnpm check:static` in `folder`; a failure keeps the end of what it printed, where its errors are. */
export const staticCheck = (folder: string): { ok: boolean; text: string } => {
  const r = pnpmSync(["check:static"], folder);
  if (r.status === 0) return { ok: true, text: "" };
  const text = r.error?.message ?? `${r.stdout ?? ""}${r.stderr ?? ""}`;
  return { ok: false, text: text.split("\n").slice(-60).join("\n") };
};

/**
 * `vitest related` for `files` in `folder`: the in-process tests that import
 * them, directly or through other files.  The journeys, the tests that start
 * processes and the real tools are the queue's.  A branch with no such test
 * passes.
 */
export const relatedTests = (
  folder: string,
  files: ReadonlyArray<string>,
): { ok: boolean; text: string; failures?: ReadonlyArray<string> } => {
  const r = pnpmSync(
    [
      "exec",
      "vitest",
      "related",
      "--run",
      "--passWithNoTests",
      "--project",
      "in process",
      ...files,
    ],
    folder,
    { timeout: 15 * 60_000 },
  );
  if (r.status === 0) return { ok: true, text: "" };
  const text = r.error?.message ?? `${r.stdout ?? ""}${r.stderr ?? ""}`;
  // The tail may cut the list of failures short, so they are read from the whole.
  // eslint-disable-next-line no-control-regex -- the escape is what it strips
  const plain = text.replace(/\u001b\[[0-9;]*m/g, "");
  return {
    ok: false,
    text: text.split("\n").slice(-80).join("\n"),
    failures: plain.split("\n"),
  };
};

/**
 * `local` merged onto `next` in a detached worktree under the clone's
 * `land-queue`, with its dependencies installed where it is a pnpm
 * workspace (`LandDeps.onNext`).
 */
export const onNextCheckout = (
  main: string,
  local: string,
  next: string,
): { readonly folder: string; readonly commit: string; readonly done: () => void } | undefined => {
  let tree: string;
  try {
    tree = git(["merge-tree", "--write-tree", next, local], main).trim().split("\n")[0]!;
  } catch {
    return undefined;
  }
  const commit = git(
    ["commit-tree", tree, "-p", next, "-p", local, "-m", "land: the branch on next"],
    main,
  ).trim();
  const folder = join(
    resolve(main, git(["rev-parse", "--git-common-dir"], main).trim()),
    "land-queue",
    `check-${commit.slice(0, 12)}-${process.pid}`,
  );
  try {
    git(["worktree", "add", "-q", "--detach", folder, commit], main);
  } catch {
    return undefined;
  }
  const done = () => {
    try {
      git(["worktree", "remove", "--force", folder], main);
    } catch {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  if (existsSync(join(folder, "pnpm-lock.yaml"))) {
    const r = pnpmSync(["install", "--frozen-lockfile", "--prefer-offline"], folder, {
      timeout: 10 * 60_000,
    });
    if (r.status !== 0) {
      done();
      return undefined;
    }
  }
  return { folder, commit, done };
};

/** Whether the change from `from` to `to` touches what Windows does differently (queue/windows-matters.ts). */
const windowsMatters = (main: string, from: string, to: string): boolean => {
  const names = diffNames([from, to], main);
  const show = (rev: string, path: string): string | undefined => {
    try {
      return git(["show", `${rev}:${path}`], main);
    } catch {
      return undefined;
    }
  };
  return touchesWindows(
    names.flatMap((n) => (n.from === undefined ? [n.path] : [n.from, n.path])),
    (path, side) => show(side === "before" ? from : to, path),
  );
};

// The tests of vitest.config.ts's own lists, which a deleted or renamed test file breaks.
const CONFIG_TESTS = ["scripts/slowest-first.test.ts", "scripts/headroom.test.ts"];

// Why a check was skipped for a branch the join puts into a stack alone.
const IDLE = "the queue was idle";
// The queue stopped being idle between the look that skipped the real-tool
// tests and the join.
class NotIdle extends Error {}

/** `--front` on an entry already in a stack, which it can't move. */
class FrontStaked extends Error {}

/** The `Reviewed:` trailers of the commits `base..tip` of the checkout `folder`. */
export const reviewTrailers = (folder: string, base: string, tip: string): ReadonlyArray<string> =>
  git(["log", "--format=%(trailers:key=Reviewed,valueonly,unfold)", `${base}..${tip}`], folder)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

/** Runs this checkout's removed-test guard on `branch` from `folder`, as `pnpm tests-removed` does. */
export const removedTestGuard = (folder: string, branch: string): { ok: boolean; text: string } => {
  const r = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "tests-removed.ts"), "--branch", branch],
    { cwd: folder, encoding: "utf8" },
  );
  const text = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.status === 0) return { ok: true, text };
  // Findings end with the paragraph's format; anything else is a crash.
  return {
    ok: false,
    text: /Tests removed:/.test(r.stdout ?? "")
      ? text
      : `the removed-test guard couldn't run: ${r.error?.message ?? text}`,
  };
};

const USAGE =
  "usage: pnpm land <branch> [--keep] [--front | --after <parent>] [--closes <item>]... [--unreviewed <why>] | pnpm land | pnpm land --status | pnpm land --wait <branch> | pnpm land --resume-gone | pnpm land --withdraw <branch>";

const main = async (): Promise<number> => {
  const { values, positionals } = parseArgs({
    options: {
      keep: { type: "boolean", default: false },
      front: { type: "boolean", default: false },
      after: { type: "string" },
      closes: { type: "string", multiple: true },
      unreviewed: { type: "string" },
      status: { type: "boolean", default: false },
      withdraw: { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
      "resume-gone": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const [branch] = positionals;
  const resumeGone = values["resume-gone"];
  const alone = [values.status, values.withdraw, values.wait, resumeGone].filter(Boolean).length;
  const closes = values.closes ?? [];
  if (
    closes.some((c) => !/^[^\s,;]+$/.test(c)) ||
    ((branch === undefined || alone > 0) && closes.length > 0)
  )
    throw new Error(
      `--closes takes one item a time, with no space, comma or semicolon, and only with a branch to land\n${USAGE}`,
    );
  if (
    values.unreviewed !== undefined &&
    (values.unreviewed.trim() === "" || branch === undefined || alone > 0)
  )
    throw new Error(
      `--unreviewed takes the reason the branch lands without a review, and only with a branch to land\n${USAGE}`,
    );
  if (
    positionals.length > 1 ||
    alone > 1 ||
    (values.front && values.after !== undefined) ||
    ((values.status || resumeGone) &&
      (branch !== undefined || values.keep || values.front || values.after !== undefined)) ||
    ((values.withdraw || values.wait) &&
      (branch === undefined || values.keep || values.front || values.after !== undefined)) ||
    (branch === undefined && (values.keep || values.front || values.after !== undefined))
  )
    throw new Error(USAGE);
  const cwd = resolve(git(["rev-parse", "--show-toplevel"]).trim());
  const forgejo = forgejoApi(cwd);
  const deps: LandDeps = {
    forgejo,
    busy: busyFolder,
    testsRemoved: removedTestGuard,
    reviews: reviewTrailers,
    staticCheck,
    heavySlot: async (label) => {
      const slot = await take(realWorld(), label);
      return () => slot?.release();
    },
    relatedTests,
    onNext: onNextCheckout,
    toolsTests,
    screensTests,
    readingTests,
    lifts: (main, from, local) => {
      // Renames included: a file renamed in the lift is read at its old path.
      const changed = git(["diff", "--name-status", "-M", from, local, "--", "*.test.ts"], main)
        .split("\n")
        .flatMap((l) => {
          const [status, before, after] = l.split("\t");
          return status === undefined ||
            status.startsWith("D") ||
            status.startsWith("A") ||
            before === undefined
            ? []
            : [{ before, after: after ?? before }];
        });
      return changed.flatMap((c) =>
        liftedQuarantines(
          c.after,
          git(["show", `${from}:${c.before}`], main),
          git(["show", `${local}:${c.after}`], main),
        ),
      );
    },
    toolsCheck: (a) =>
      toolsCheck(
        {
          push: (sha, branch) => push(mainOf(cwd), sha, branch),
          remove: (branch) => {
            try {
              forgejoGit(["push", REMOTE, "--delete", `refs/heads/${branch}`], mainOf(cwd));
            } catch {
              // Out of reach, or already gone: a branch left behind is swept by a later move.
            }
          },
          forgejo,
        },
        { now: Date.now, sleep: (ms) => sleep(ms) },
        a,
      ),
    staleBy: (next) => staleBy(dirname(fileURLToPath(import.meta.url)), next),
    rerun: (next, stale, until) =>
      rerunFromNext(cwd, next, stale, process.argv.slice(2), console.log, until),
    ...(Number(process.env["LAND_UNTIL"]) > 0 ? { until: Number(process.env["LAND_UNTIL"]) } : {}),
    self: callerOf(process.pid, psStart),
    alive: (c) => isAlive(c, psStart, psLocalStart),
    now: Date.now,
    sleep: (ms) => sleep(ms),
    pollMs: POLL_MS,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
  if (values.status) return status(cwd, deps);
  if (resumeGone) return resumeGoneEntries(cwd, deps);
  if (values.wait) return waitFor(branch ?? "", cwd, deps);
  if (branch === undefined) return drive(cwd, deps);
  if (values.withdraw) return withdrawLanding(cwd, branch, deps);
  return land(
    branch,
    {
      keep: values.keep,
      front: values.front,
      ...(values.after === undefined ? {} : { after: values.after }),
      ...(closes.length === 0 ? {} : { closes }),
      ...(values.unreviewed === undefined ? {} : { unreviewed: values.unreviewed }),
    },
    cwd,
    deps,
  );
};

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error((e as Error).message);
      // A usage error or an unexpected throw.
      process.exit(REFUSED);
    },
  );
}
