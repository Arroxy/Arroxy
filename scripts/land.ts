// Lands branches on `next` through the landing queue: the one way batches
// move `next`, so `next` only ever holds a commit whose run on `queue`
// passed on Linux and Windows.
//
//   node scripts/land.ts <branch> [--keep] [--front|--after <parent>] [--closes <item>]... [--unreviewed "<why>"] [--tested "<where>"] [--hold]   land a branch
//   node scripts/land.ts --verdict <branch>  how the branch's landing ended, or 6 while it waits; never waits
//   node scripts/land.ts --wait <branch>    wait for that verdict and exit with it
//   node scripts/land.ts --status           show the queue and its drivers
//   node scripts/land.ts                    make sure a driver moves the queue (--resume-gone: the same)
//   node scripts/land.ts --withdraw <branch>  withdraw a landing that waits
//   node scripts/land.ts --stop <why> | --go  hold the queue, or let it move again
//   node scripts/land.ts --decides github|home   which side's run decides the stacks pushed from now on
//   node scripts/land.ts --main hold <why> | --main go   keep GitHub's main where it is, or let it follow next
//   node scripts/land.ts --group [<branch>]   open a held queue for the branches waiting now, or one, then hold it again
//   node scripts/land.ts --drive            the driver itself, which the others start
//   node scripts/land.ts --help             print the usage
//   pnpm land …                             the same
//
// `land <branch>` checks the branch and joins it to the queue, makes sure a
// driver runs, waits for its real-tool check, which runs meanwhile, and exits
// 0, printing `joined <branch> at <sha>, place N of M; its verdict: pnpm
// land --verdict <branch>`.  The driver, a
// detached process, lands the entry or ejects it and finishes it (step 4),
// and writes its verdict; `--verdict <branch>` prints it, and `--wait
// <branch>` waits for it, run in the background as the whole command, as
// `ci-wait`: its exit code is the verdict, and a pipe or a command chained
// after it replaces it.  `--hold` is a `--wait` in the foreground with no
// time limit, for a person at a terminal: it moves nothing either.  Run
// `land` from the branch's own worktree or from any other folder of the
// repo.  Don't rebase the branch because `next` moved: the queue replays it
// onto `next`.
//
// The driver.  `land --drive` alone moves the queue, as the next paragraphs
// say, and alone finishes entries: for every entry of its machine that
// leaves the queue it does step 4, or --keep's reset (an entry remembers
// `--keep`), and writes its verdict.  Nothing else cleans up or writes a
// verdict.  One runs per machine (its pid, start and machine are the state's
// `drivers`; a second one that finds a live one there exits at once, and two
// are safe anyway).  It runs next's own copy of these files (see "The
// state"), started through a process that exits at once so it outlives its
// caller, with its output in the clone's `land-queue/driver.log`, and exits
// once no entry waits.  A move that throws past what the queue's rules
// expect is said in the log, and the driver goes on.  Moves that break
// with the same error (paths, shas and numbers aside) 3 times in a row,
// the same entry first in line each time, withdraw that entry (its verdict
// says why, 2); when a stack holds it, or the error outlasts a change of
// the entry first in line and so is no entry's, they hold the queue with
// the reason instead, withdrawing nothing more, and so do 5 moves in a row
// that break whatever their errors (`--go` lets it go).  Between moves,
// never within one, it exits once next's `pnpm land` files move past its
// copy, starting a fresh driver, which runs next's new copy.  A stopped
// queue, which needs a person, ends it (2), as do Forgejo out of reach 30
// minutes (2) and a push Forgejo refuses (5), each said in its log.  Every
// command that touches the queue, the driver aside, starts one when an
// entry waits, or one of this machine left it unfinished, and no
// live driver of this machine is recorded: a state read and a liveness
// check; `--wait` and `--hold` again every 5 minutes of their wait.  So a
// driver that died is replaced by the next command, such as a watch's
// `--status`.  When none can start, the command says so in one line, with
// `pnpm land`, which starts one.
//
// The verdict.  The driver that finishes an entry writes
// `land-queue/verdicts/<branch>.json` in the git folder of the clone the
// branch joined from (the entry records its machine and main checkout),
// when that clone is on the driver's machine and still there, else in the
// driver's own clone (queue/verdicts.ts): how it left the queue, the exit
// code below, its commit, `next`'s commit and the run's link for a landing,
// what finishing it printed, and when.  A newer join of the branch removes
// it.  `--verdict` and `--wait` read it in the clone they run in; for an
// entry whose verdict goes to another clone they read how it left the queue
// from the state.  `--wait` never moves the queue: once the state shows the
// entry, each look is one read of that file, and it gives up after 110
// minutes (6).  `LandDeps.verdictWritten` is told of each
// verdict written, the place for a hook that tells someone.  The records and
// logs are in the clone's `land-queue` folder of its git folder.
//
// Every merge the queue makes merges the words' JSON files by key
// (scripts/i18n/merge.ts), so two branches that change different strings
// never conflict there; any run of `land` also writes that merge's
// definition into the clone's git config, for the merges and rebases
// people run in its checkouts.
//
// `land <branch>`, in order:
//  1. Refuses unless the branch is held by a worktree other than the main
//     checkout, that worktree has nothing uncommitted, the branch is pushed to
//     `forgejo` with nothing local beyond it, has commits beyond `next`, and
//     none of them is a merge.  A checkout older than next's runs next's in
//     its place before any of this (see "The state" below).
//     Refuses (3), before anything is run, a branch none of whose commits
//     beyond `next` carries a `Reviewed: <the review>` trailer, unless it
//     changes only docs and tests (`docsOrTest`): the trailer says what review
//     the change had, or that it is read with the release.  While a branch holds a
//     landed parent's commits, it needs it at its own last change of code or
//     later (`lacksReview`).  `--unreviewed "<why>"`
//     lands it anyway and writes `unreviewed <branch> at <commit>: <why>` to
//     the queue's log, which `--status` lists for the last day and the flow's
//     digest counts; `--front` is no exception.
//     `--tested "<where>"`: the real-tool and screens tests passed on these very
//     files elsewhere, as on GitHub's machines, so the gate's runners don't run
//     them again while the branch waits; the log says where.
//     Refuses (3) first a branch whose commits beyond `next`, or beyond its
//     waiting parent's commit, would publish what may not go public
//     (queue/public-scan.ts, `publicScan`), and every branch while there is
//     no private pattern to check with: once landed, a commit is public as
//     written and can't be changed, so it is amended before it joins;
//     neither `--unreviewed` nor `--front` passes it, and an entry already
//     waiting at the same commit isn't checked again.
//     Runs the removed-test guard (`pnpm
//     tests-removed`) on the branch, as the gate's first step does, and stops
//     with 7 when it fails, before joining; behind a waiting parent
//     (`--after`), on the branch's own commits from the parent's, as the
//     queue's run judges them once the parent has landed.  On a Mac, or a
//     machine that opted in, check:static and the related tests below each
//     wait for a slot of its heavy-work limit (heavy.ts) first.  Then `pnpm check:static` there,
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
//     fails or the ten can't be run, the queue idle or not; and then, for a
//     branch whose newest entry, in the state's last day, the queue ejected
//     for its own changes in failing tests (not a maybe-flake, nor slow tests
//     alone), those files `REJOIN_PASSES` times in a row on the runner kind
//     that failed them, and on Linux and Windows both for a file an earlier
//     ejection of the branch named too (queue/rejoin.ts), which refuses (3)
//     when one fails and joins, saying why, when they give no verdict or a
//     file can't run alone; not for --front.
//     A branch whose changes conflict with those of a waiting entry the queue
//     would stack ahead of it is refused (9): before its checks, and at the
//     join, for an entry that joined meanwhile.
//     The queue never puts two that conflict in one stack, so it would be
//     ejected with 4 once that entry lands, its checks and its wait wasted.
//     The refusal names each entry and the files, and the ways on: base the
//     branch on that entry and land it with `--after` it, or wait for the
//     entry to land and rebase on next.  Not for --front, a branch that
//     already waits at that commit, an entry it carries, or its parent.
//  2. Joins the queue at once with that commit: one entry per branch, in join
//     order, whose range runs from where the branch left `next` to that
//     commit.  Only the run on `queue` gates a landing: the branch's
//     own run, if any, is not waited for.
//     Then, while the entry waits, runs the real-tool tests
//     (`*.tools.test.ts`) that reach the branch's changes, which only the
//     gate's runners can run: through manual.yml on the tree the related
//     tests ran on (the branch merged onto next when it merges), one check
//     of all those files on a Linux runner; on Windows only the queue's own
//     run tests them, since a check there would take a runner that run waits
//     for (queue/tools-check.ts).  The check also
//     runs the screens tests the branch changed and those that show a screen
//     folder it changes or reached through imports, when they are few
//     (queue/join-tests.ts, `screensTests`: the others are counted and left
//     to the queue's run).  A rejoin's check runs only the files that what
//     changed since the branch's last pass reaches, and says which it kept
//     (queue/tools-passed.ts).
//     A test that fails takes the entry out of the queue (3), and the branches
//     joined `--after` it wait until it joins again, except for a test
//     `next` fails too, or `next` with the parent it was landed `--after`:
//     the failing files run
//     again on that tree on that runner, and a test that fails there as
//     well isn't the branch's, and is named with who last changed its file; a rerun with no
//     verdict leaves every failing test the branch's.  Once a stack whose run
//     can still land the entry holds it, a red only is said: that run judges
//     it.  No group or stack waits for the check: an open one, one with no
//     verdict (in 25 minutes, and later only while no such stack
//     holds the entry, until 15 minutes before this landing stops following,
//     `CHECK_MARGIN_MS`; the landing stops waiting for one once the entry is
//     out of the queue), one that can't run and one whose landing died
//     hold nothing back.  Its verdict is on the entry (`Entry.tools`,
//     which `--status` shows) and in the queue's log.  None for --front, nor
//     for a branch that joins an idle queue, whose stack goes at once and
//     whose red ejects only the branch.
//  3. Makes sure a driver runs, says the entry's place, waits for the check
//     of step 2 to end, and exits 0, or 3 when it took the entry out; with
//     --hold, waits for the verdict as `--wait` does, with no limit, and
//     exits with it.
//  4. The driver, once the entry has landed, without --keep: deletes the branch, locally and on `forgejo`,
//     and removes its worktree unless a process other than the finisher, its
//     parents and an idle shell runs from it (`lsof +D`); then it says so,
//     and the branch's owner removes it later with `git worktree remove
//     <folder>` from outside it.  A worktree that stays is detached, since
//     git can't delete a checked-out branch.  A shell in a removed worktree
//     must `cd` out of it: its folder is gone.  Then it writes the verdict.
//
// The queue.  Up to 20 waiting entries, in join order, or 4 when any of them
// changes queue code (queue/decide.ts, `isQueueCode` and `stackOf`), are replayed onto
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
// `check.yml` run on `queue`: failure (a timeout included) is red, and so is
// one that ended otherwise, a success included, when a job of it recorded a
// failure; without one, success passes and a cancelled run says nothing.
// `queue` is pushed only while no run on it is going, nor one of its last
// push or dispatch may still show (3 minutes), since a new stack's run cancels that
// run: a stack closes when its run starts.  The push starts nothing by itself:
// the driver then dispatches `check.yml` on `queue`, unless GitHub decides the
// stack (queue/stack-test.ts).  It is never pushed with a
// commit that had a `queue` run: a red commit stays red.  A pushed tip whose
// run doesn't show within 3 minutes, or ended with nothing tested (cancelled
// with no failure, or skipped), gets one dispatch of `check.yml` on `queue`;
// if that gives no verdict either, or a run has had a job running for
// `DEADLINE_MS` without a break (ci-wait.ts; a run waiting for a runner, before its first job or
// between jobs, is waited for, up to 6 hours), the queue stops, saying what a person must do to move it again.  An entry that conflicts with `next` is
// ejected (4); one that conflicts only with an entry ahead of it waits for
// that one to land.  An entry none of whose changes is left once replayed has its
// changes on `next` already (0).
//
// A red run.  The first move that sees a stack red records its run and what
// its jobs recorded, and says, in the state's log and to drivers, who each
// failing test file points at: the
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
// on that entry's tip and passes alone on the one before.  A tip fails them
// only when its run's record names one of the stack's failing tests, or names
// no test.  Another test of the file failing says nothing on `next`'s tip and
// on the whole stack's, whose failure is then taken for a flake and runs
// again; on a tip between, it says nothing only when `next`'s tip fails it
// too, else the search blames no one and the stack is halved.
// A control that fails them too says that no entry's changes break them: next itself is red,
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
// Nothing locks the queue: every driver moves it the same way, deciding from the state, `next`, `queue` and their runs (one
// pure function, scripts/queue/decide.ts), recording the decision by
// compare-and-swap and then carrying it out.  Each effect is safe to repeat,
// so two drivers never undo each other, and one that dies midway leaves
// nothing the next can't finish.  An entry lands or is ejected whether its
// caller still runs or not.  Only `--withdraw` ends an
// entry that no stack pins: one in no stack whose run can still land it
// (queue/decide.ts, `canLand`).
//
// The state is a commit at `refs/land-queue/state` in this clone, with a
// version: a `land.ts` of another version refuses (3), except that version 2
// reads version 1.  A checkout that lacks a change `next` made to `pnpm
// land`'s own files (`landFiles`) would read or move the queue by rules the
// queue and CI no longer follow, such as merging the words' files without
// their driver, which ejects branches with 4, and would not know options
// added since.  So every command, a new one too, `--help` and a usage error
// included, first passes one gate (`fromNext`): from such a checkout it runs
// next's `scripts/`, unpacked into the clone's `land-queue/next-<sha>`, with
// the same arguments and the same time to stop following, and ends with its
// exit code, its refusals included, whatever the state's version.  A command
// that may move the queue reads next's head riding out Forgejo out of reach
// as below, and when that head, or how this checkout compares with it, is
// still unknown, or next's can't be set up, refuses (3) saying which, and
// nothing runs.  `--status`, `--verdict`, `--help` and a usage error, which change
// nothing, try once, and then do their own work after a line saying why this
// checkout's may be older than next's.  The follow limit (`FOLLOW_MS`)
// counts from the command's start, the gate's wait included.  A driver runs
// next's copy whether its checkout's is older or not, so it outlives any
// worktree.  The state's log, `git log -p refs/land-queue/state`, records
// every join, push, `next` move, landing and ejection, each write ending
// with its writer: `by <machine> pid <pid> land <hash of its land files>`
// (scripts/queue/store.ts).
//
// `land <branch>` again: a branch whose commit landed exits 0 with its link,
// doing step 4 (one that landed as its own commit is found in the state's
// log once its entry has left the state); one whose entry waits takes the
// entry over, keeping its place; one with a newer commit than its waiting
// entry's puts it in place of the entry's, keeping its place; unless the
// entry is in a stack: then the newer commit waits on the entry.  A stack holding the older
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
// branch's waiting entry, if no stack pins it, is withdrawn (its verdict,
// 2, says so), from any red stack that holds it too, and the others are
// tested without it; so is a `starting` record that an older
// `land` left, from when a landing waited for its branch's own run, which
// nothing writes now.
// A pinned entry is refused (3): it lands or is ejected with the stack; but
// while the queue is stopped, which lands no stack until it moves again, the
// entry is withdrawn from its stack too, so a branch known to cause the stop
// leaves without a quarantine, and once the queue moves again the others are
// tested without it.  Nothing waiting for the branch is refused (3).  Exits
// 0 when it withdrew.
//
// --stop <why>: holds the queue on every machine, for work that needs
// `queue` and `next` still, such as replacing `next`: no stack is pushed or
// lands, and every driver waits rather than ends, until --go.  A run already
// going ends on its own; --status shows when none is.  The queue holds
// itself, with the same way out, when `queue` holds a run it never pushed:
// another land queue, or a person, pushes `queue`.
// --go: lets a held queue move again, for the branches that join later too,
// until the next --stop; or, when the queue held itself while open for a group
// (--group), for the rest of that group, and once more for every branch.
// Both exit 0.
//
// --group [<branch>]: how a held queue lands a group of finished branches in
// one run.  Branches join a held queue as any other and wait.  --group opens
// it for those waiting now, one stack of them (up to 20, or 4 when one changes
// queue code, the rest behind it), and the queue holds itself again, for the
// same reason, once they have landed or left it; a branch that joins meanwhile
// waits for the next group.  With a branch, it opens for that one alone, and
// what it joined --after: a fix that can't wait for the group.  An entry asked
// to go first goes too, whenever it joined, as it comes to fix what stops the
// group.  Refused (3) when the queue isn't held or nothing it names waits.
//
// --front: the entry goes first, for the fix or quarantine of a test that
// fails whoever is in a stack (CONTRIBUTING.md, Tests): once no stack's run
// is under way and no red stack is being searched, it moves ahead, so a
// stack in flight that passes still lands first, and a search ends with its
// ejection rather than starting over with the entry in every stack; the
// order and how long it stays first are scripts/queue/decide.ts's, `ahead`.
// The state's log says who asked.  A pinned entry can't be moved: --front
// then refuses (3), before any check, and changes nothing, so the caller
// never mistakes a landing that follows the old entry for one that goes
// first; one only red stacks hold is marked at once.
// `--status` marks an entry asked to go first with "front".
//
// --after <parent>: for a branch that carries another's commits and lands
// behind it.  Its entry joins now, right behind the parent's entry, and goes
// into a stack only after the parent's: it never lands the parent's commits
// by itself.  When the parent lands, the queue rebases the entry onto the new
// `next` as it does any waiting entry; when the parent's entry leaves the
// queue without landing (ejected, conflict, withdrawn), the entry waits, in
// no stack, as `--status` says, until the parent joins again, and then goes
// right behind the parent's new entry; it stays withdrawable meanwhile.  A
// parent pushed to `forgejo`, carried by the branch and not on `next`, that
// hasn't joined yet is still in its own checks: the branch runs its checks at once, from the parent's pushed
// commit, then waits up to `PARENT_WAIT_MS` for the parent to join, and joins
// behind it; one whose parent lands first joins as usual, and one whose
// parent joins at a commit that doesn't hold the one it was checked from, or
// leaves the queue unlanded, or never joins, is refused (3).  So a
// chain's parts check side by side, started together.  A branch that
// carries an older version of an unlanded parent out of the queue (a commit
// the parent was at before, or the same patch as one of its commits) but not
// its pushed commit, as when the parent was rebased after an ejection, is
// refused (3) before any check: alone it would land the parent's old commits
// as copies, which the parent and every branch built on it would conflict with.  Nothing
// waiting for the parent and no such parent: it joins as usual.  Not with
// --front.
//
// --closes <item>, once per item: the tracker items the landing finishes,
// each one word as the tracker writes it.  Commits name no item; the state's
// log line for the landing ends `; closes <item>, …`, and whoever keeps the
// tracker closes them from there.  Landing again adds to them.
//
// Every landed commit is public in the end, on GitHub, so a join asks two things.
// --link "<url> <why>", once per link: why a link the branch's commits add
// may be public, for each whose host isn't a made-up one (queue/added-links.ts).
// One not answered for refuses the join (3), which lists them; so does one to
// somebody's own post or page, whatever is said for it.  The answers stay with
// the branch when it joins again.
// --not-public "<why>": the branch may not go public yet, such as a fix for a
// security hole before its release.  Home alone then tests its stacks, and
// nothing that lands after it goes out until a person moves GitHub's `main`
// past it.  The mark stays when the branch joins again; --public takes it off.
//
// --decides github|home: the side whose run decides the stacks pushed from now
// on (queue/stack-test.ts).  While home does, GitHub runs each stack beside it;
// while GitHub does, home runs only one that comes back to it.  The release gate
// reads home's run of its candidate, so home must decide before that is pushed.
// A stack under test keeps its side.
// --main hold "<why>" keeps GitHub's `main` where it is, whatever lands, as
// around a release; --main go lets it follow `next` again.  The queue itself
// is not held by it.
//
// --status prints, one item a line, after making sure a driver runs:
//   next <sha>, queue <sha>|none
//   (a checkout whose land lacks a change next made to land's own files runs next's copy of --status in its place, or refuses with the command to update)
//   waiting:  (or "no entry waits"), in about the order stacks take them (queue/decide.ts, `lineup`): the stack last pushed, then those asked to go first, then the rest
//     <place>. <branch> <commit> [(then <newer commit>)], joined <time>[, front, asked by <who>: goes first once ...][, real-tool tests passed|gave no verdict][, after <parent>[, out of stacks until <parent> joins again: <parent>'s entry left the queue without landing (<how>); pnpm land <parent> lands it again]][, parked since <time> until next moves: <stack> failed in <files>, which no branch of its stack changed][, queue code]
//   starting:                               an older `land` waiting for its branch's own run (none now)
//     <branch> <commit>, waiting for its own run since <time>, caller <pid> running|gone: pnpm land <branch> resumes it
//   in flight: <tip> (<branches>) on queue: <no run yet|going|passed|red|cancelled> [<link>]
//     home decides[ (<why GitHub gives no verdict>)]; GitHub: <what it says> [<link>]   or: GitHub decides; home: ...   what the link above is the run of, and the other side
//     none of home's jobs runs; waiting for a runner: <job> (<label>), ...   also of a red one: whoever waits for its last job waits for a runner
//   red: <tip> (<branches>): <link>          each failed prefix still queued
//     <file>: <who it points at>            each failing test of a red one
//   stopped: <why>                          the queue can't move on its own, and what to do
//   held: <why>; pnpm land --go moves it again   the queue moves nothing until --go (--stop, or a run it never pushed)
//   GitHub decides the stacks pushed from now on   after --decides github
//   GitHub's main is held since <time>: <why>; ...  after --main hold; or "GitHub's main: <why it doesn't follow next>"
//   open for: <branches>; the queue is held again once they have left it: <why>   the rest of a --group
//   drivers:                                (or "drivers: none recorded")
//     <machine> pid <pid>, started <time>: running|gone   each driver the state records
//     <machine>: <n> recorded, but it wrote nothing here for a day   another machine that may be off
//   started a driver for the queue; its log: <file>      or what else `ensureDriven` found
//   last day:
//     <time> <how an entry left the queue>  from the state's log
//   unreviewed landings, last day:          each branch that joined with --unreviewed, and why
//     <time> unreviewed <branch> at <commit>: <why>
//   failed join checks, last day:           each test that failed a branch's check, which refused the join or took the branch out of the queue
//     [triage today: ]<file> > <test>: <n> branches (<names>)   "triage today" when it failed two or more branches' checks
//   slow tests below: from home's runs alone, so none of a stack GitHub decides   after --decides github
//   headroom: tests past 40% of their budget, and slow files that start late, in the queue run of next's tip
//     <time> of <limit>: <test> (<job>); <who last changed its file>
//     <time>, not on vitest.config.ts's slowestFirst: <file> (<job>); <who last changed it>
//     <job>: unreadable: <why>               its logs' tests couldn't be read
//     <job>: <n> more not shown, as its status is cut short; the whole list is in its job's log: <link>
//   slow for good: tests past 40% in 3 or more of their job's last 5 queue runs, which fail no run; each is an item for its owner, due in 3 days
//     <test> (<job>): past 40% in <n> of its job's last <m> queue runs; <who last changed its file>
// Times are UTC.
//
// Forgejo out of reach (git can't connect, or its API fails), and in step 1
// another fetch holding a ref's lock, is ridden out for 30 minutes in a row
// (`ci-wait`'s `OUTAGE_MS`) before a landing gives up; any other failure
// stops it at once.
//
// `land <branch>` without --hold exits 0 once joined and checked, 3 for a
// refusal before it or a check after it whose red took the branch out, 7 for the removed-test guard.  The codes below
// are a verdict's, which `--verdict`, `--wait` and `land --hold` exit with;
// a driver's own exit is in its log.
// Exit 0: landed, or its changes were on `next` already; the landed commit
// and its run's link are printed last.
// Exit 2: withdrawn: by `--withdraw`, or by the driver because moves
// broke with it first in line, the error said.  Also a `--verdict` or
// `--wait` that finds no landing of the branch in the queue's records.
// Exit 3: refused before anything changed: the gate, step 1, a usage error, a state
// of another version, `--withdraw` with nothing to withdraw, or anything
// going wrong before joining.  Also an entry its real-tool check took out.
// Exit 4: the branch conflicts with `next`: rebase it on `forgejo/next`,
// push it and land it again.  The branch is as it was.
// Exit 6: still waiting: `--verdict` while the entry waits or its verdict
// is being written; `--wait <branch>` after 110 minutes (`FOLLOW_MS`),
// before an agent's 2-hour background limit ends it.  The entry stays and lands with the driver; run `pnpm land --wait
// <branch>` again, which may exit 6 again.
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
// Exit 9: refused before joining: the branch conflicts with a waiting
// entry (step 1).  Rebase it on that entry, push it and land it with
// `--after` the entry; or wait for the entry to land (`pnpm land --wait`),
// then rebase it on `forgejo/next`, push it and land it again.
// Trouble in step 4 is printed and never changes exit 0.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type OpenJob, OUTAGE_MS, outageClock, POLL_MS, Refused } from "./ci-wait.ts";
import { recentSeen, type Seen } from "./headroom-history.ts";
import { KEPT_MARK } from "./queue/kept-journeys.ts";
import { diffNames, git, gitOk } from "./git.ts";
import { pnpmSync } from "./launch.ts";
import { realWorld, take } from "./heavy.ts";
import {
  gitHub,
  hostedCheck,
  landingQueue,
  type MainMove,
  newLinks,
  STACK_MOST,
} from "./hosted-check.ts";
import {
  FAILING_RUNS,
  jobOfHeadroom,
  readCut,
  readFlagged,
  readUnlisted,
  RECENT_RUNS,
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
  decide,
  type Ejection,
  PARK_MS,
  type Probe,
  probed,
  searchStart,
  failedAlone,
  fileList,
  failureHeadlines,
  failingFiles,
  failingTests,
  truncated,
  isOutcomeLine,
  outcomeLine,
  idleQueue,
  joinTakingOver,
  stackedBehind,
  lineup,
  mayBeFlake,
  go,
  hold,
  lostPush,
  newest,
  noteRed,
  leftReds,
  clearedLines,
  endSearch,
  foundBy,
  searchOf,
  type Prefix,
  record,
  type Red,
  refusalsOf,
  refusedLines,
  type RefusedWhere,
  renew,
  settle,
  suspectsOf,
  type Suspect,
  openGroup,
  takes,
  toolsVerdict,
  checkedAt,
  type CheckedAt,
  type ToolsFound,
  ungrouped,
  namesNoTest,
  redIn,
  aloneFirst,
  stackOf,
  pinned,
  leftParent,
  rebaseOn,
  stackOrder,
  isQueueCode,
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
  haveCommits,
  OutOfReach,
  PROBE_WORKFLOW,
  isProbeBranch,
  probeBranch,
  probeRun,
  probeVerdict,
  push,
  QUEUE,
  REMOTE,
  remoteHeads,
  windowsRunCommand,
} from "./queue/forgejo.ts";
import { importsOf, RENDERER_SOURCE_SCANS, screensTest } from "./queue/imports.ts";
import { publicScan, type ScanResult } from "./queue/public-scan.ts";
import { landingOf } from "./queue/public-twin.ts";
import {
  begun,
  foundPrivate,
  type Hosted,
  type Judged,
  judge,
  askGitHub,
  runAgain,
  start,
  startHome,
} from "./queue/stack-test.ts";
import { replay } from "./queue/replay.ts";
import { driverArgs, ensureDriver } from "./i18n/merge.ts";
import {
  CHECK_ABANDONED_MS,
  checkBranchAt,
  TOOLS_WAIT_MS,
  type ToolsCheck,
  toolsCheck,
  type ToolsRunner,
  type Worth,
} from "./queue/tools-check.ts";
import { asPattern, type Lift, LIFT_PASSES, liftedQuarantines } from "./queue/quarantine-lift.ts";
import { REJOIN_PASSES, type Rejoin, rejoinProofs } from "./queue/rejoin.ts";
import {
  reachedBy,
  SCREENS_REACHED_MAX,
  type ScreensSet,
  screensTests,
  pointsAt,
  reaches,
  readingTests,
  toolsTests,
  type Tree,
  treeOf,
} from "./queue/join-tests.ts";
import { lastPass, recordPass, stillCovered } from "./queue/tools-passed.ts";
import { TOLD_POLL_MS, wakeable } from "./queue/wake.ts";
import {
  type Caller,
  callerOf,
  type Change,
  type Entry,
  history,
  type Outcome,
  HOST,
  isAlive,
  psLocalStart,
  psStart,
  probeLabel,
  readState,
  STATE_REF,
  type Side,
  type State,
  transact,
  VersionMismatch,
  ownEjection,
  writtenBy,
} from "./queue/store.ts";
import {
  dropVerdict,
  homeOf,
  queueFolder,
  readVerdict,
  type Verdict,
  writeVerdict,
} from "./queue/verdicts.ts";

export { outOfReach } from "./queue/forgejo.ts";

/**
 * The files `pnpm land` runs in the checkout at `root`, as repo paths:
 * `scripts/land.ts`, the modules it loads, directly or through each other,
 * and the scripts beside them it starts (by `import.meta.dirname`).
 * Read from the checkout's own sources, or what `read` gives of each, so a
 * module a branch adds is among them through the file that loads it, with no
 * list to keep.
 */
export const landFiles = (
  root: string,
  read = (file: string) => readFileSync(join(root, file), "utf8"),
): ReadonlyArray<string> => {
  const found = new Set<string>();
  const visit = (file: string): void => {
    if (found.has(file)) return;
    // A file an import names is land's even where this checkout lacks it.
    found.add(file);
    let source: string;
    try {
      source = read(file);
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
 * as had.  Undefined when it lacks none; throws git's error when git can't
 * tell, as for a commit the clone lacks, since "can't tell" is not "not older".
 * For a copy of next's scripts (`rerunFromNext`), `own` is the commit it was
 * copied from and `root` the copy's folder, in place of `dir`'s HEAD and top.
 */
export const staleBy = (
  dir: string,
  next: string,
  own = "HEAD",
  root = git(["rev-parse", "--show-toplevel"], dir).trim(),
): string | undefined => {
  const line = git(
    [
      "log",
      "-1",
      "--format=%h %s",
      "--cherry-pick",
      "--right-only",
      `${own}...${next}`,
      "--",
      ...landFiles(root).map((f) => `:(top)${f}`),
      ":(top,exclude)*.test.ts",
    ],
    dir,
  ).trim();
  return line === "" ? undefined : line;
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
  /** What next's has that this lacks (`staleBy`); undefined for a driver, which runs next's whatever this is. */
  stale: string | undefined,
  argv: ReadonlyArray<string>,
  out: (line: string) => void,
  /** When this landing stops following (`LandDeps.until`), which next's keeps. */
  until: number,
): number | undefined => {
  if (process.env["LAND_FROM_NEXT"] !== undefined) return undefined;
  try {
    const sha = git(["rev-parse", `${next}^{commit}`], cwd).trim();
    const dir = nextCopy(cwd, sha);
    out(
      `${stale === undefined ? "a driver runs next's pnpm land" : `this checkout's pnpm land is older than next's (${stale})`}: running next's, ${sha.slice(0, 10)}, in its place`,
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

/**
 * The folder, `land-queue/next-<sha>` in `cwd`'s clone, holding the
 * `scripts/` of commit `sha`, unpacked once; each use marks it, and copies
 * no use marked for `COPY_KEPT_MS` are swept.  Throws git's error.
 */
const nextCopy = (cwd: string, sha: string): string => {
  const folder = queueFolder(cwd);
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
  }
  // A copy runs from its folder for as long as it follows, its words'
  // merge driver too: each use marks the folder, and only one no copy
  // can still run from goes.
  const now = new Date();
  utimesSync(dir, now, now);
  for (const old of readdirSync(folder)) {
    const path = join(folder, old);
    if (!old.startsWith("next-") || path === dir) continue;
    try {
      if (now.getTime() - statSync(path).mtimeMs > COPY_KEPT_MS)
        rmSync(path, { recursive: true, force: true });
    } catch {
      // Gone already, or another sweep's: the next one sees to it.
    }
  }
  return dir;
};

/**
 * A short hash of the `pnpm land` files at `root` (`landFiles`), paths and
 * contents: which copy of them a process runs, as each state write names it
 * (store.ts, `writtenBy`).
 */
export const landHash = (root: string): string => {
  const h = createHash("sha1");
  for (const f of landFiles(root).toSorted()) {
    h.update(`${f}\0`);
    try {
      h.update(readFileSync(join(root, f)));
    } catch {
      // A file an import names that this copy lacks: its name alone counts.
    }
    h.update("\0");
  }
  return h.digest("hex").slice(0, 10);
};

writtenBy(landHash(dirname(dirname(fileURLToPath(import.meta.url)))));

export const LANDED = 0;
export const NO_VERDICT = 2;
export const REFUSED = 3;
export const CONFLICT = 4;
export const PUSH_REFUSED = 5;
export const STILL_WAITING = 6;
export const TESTS_REMOVED = 7;
export const EJECTED = 8;
export const CONFLICTS_WAITING = 9;

/**
 * How long one `--wait <branch>` waits for the verdict before it exits
 * STILL_WAITING, the entry staying: an agent's background
 * command is ended at 2 hours, and a caller ended there costs a wake and a
 * reattach, where one that exits says how to follow on.
 */
const FOLLOW_MS = 110 * 60_000;

/** How long a copy of next's scripts stays after its last use (`rerunFromNext`): past any run from it. */
const COPY_KEPT_MS = FOLLOW_MS + 30 * 60_000;

/**
 * How long a branch landed `--after` a parent that hasn't joined yet waits,
 * its own checks done, for the parent to join: a parent's checks before it
 * joins take up to about an hour (the repeats of a test file the queue ejected
 * it for or a quarantine it lifts, 25 minutes each).  Never past
 * `FOLLOW_MS` from the landing's start, so its caller exits before its own
 * limit.
 */
export const PARENT_WAIT_MS = 90 * 60_000;

/** A parent on its way to the queue: its branch, and its commit on `forgejo` that this branch carries. */
interface Coming {
  readonly branch: string;
  readonly sha: string;
}

/**
 * The parent `parent` when `next` holds neither its commit nor copies of all
 * its commits.  Its current commits are its waiting entry's (`waiting`: the
 * commit its stack lands, and a newer one waiting on it), or, out of the
 * queue, its branch on `forgejo` (after this landing's fetch), which is
 * `Coming` when this branch holds it: the parent's own checks still run.
 * Refused when this branch holds none of them and carries an older parent
 * instead: a commit the parent was pushed or joined at before (`former`,
 * from this clone's reflog of its branch and the queue's entries of it), a
 * commit of its branch now, or a commit with the same patch as one of it; as
 * when the parent was rebased after an ejection.  Not when every older
 * commit it carries landed (`landed`): their copies are on `next`, whatever
 * `next` did to their context.  Undefined otherwise.
 */
const parentAhead = (
  main: string,
  parent: string,
  local: string,
  next: string,
  former: ReadonlyArray<string>,
  waiting: ReadonlyArray<string> | undefined,
  landed: (carried: string) => boolean,
): Coming | { readonly refused: string } | undefined => {
  let current: ReadonlyArray<string>;
  try {
    current = waiting ?? [
      git(["rev-parse", "--verify", "--quiet", `refs/remotes/${REMOTE}/${parent}`], main).trim(),
    ];
  } catch {
    return undefined;
  }
  const sha = current.at(-1) ?? "";
  if (sha === "" || current.includes(local)) return undefined;
  const holds = (c: string) =>
    current.some((x) => gitOk(["merge-base", "--is-ancestor", x, c], main));
  if (holds(next)) return undefined;
  // Landed as copies: every commit of it has its patch on `next` (`git cherry`'s `-`).
  const marks = git(["cherry", next, sha], main)
    .split("\n")
    .filter((l) => l !== "");
  if (marks.every((l) => l.startsWith("- "))) return undefined;
  if (holds(local)) return waiting === undefined ? { branch: parent, sha } : undefined;
  const unlanded = (c: string) =>
    gitOk(["merge-base", "--is-ancestor", c, local], main) &&
    !gitOk(["merge-base", "--is-ancestor", c, next], main);
  const shared = (() => {
    try {
      return git(["merge-base", local, sha], main).trim();
    } catch {
      return "";
    }
  })();
  const carried = [...former.filter((c) => !current.includes(c)), shared].filter(
    (c) => c !== "" && unlanded(c),
  );
  if (carried.length > 0 && carried.every(landed)) return undefined;
  const older =
    carried.length > 0 ||
    git(["cherry", sha, local, next], main)
      .split("\n")
      .some((l) => l.startsWith("- "));
  if (!older) return undefined;
  return {
    refused:
      waiting === undefined
        ? `carries an older ${parent} than forgejo's ${short(sha)}, and ${parent} isn't in the queue: joined alone it would land ${parent}'s old commits as copies, and ${parent} and every branch built on it would then conflict with them (4). Rebase it on ${parent}, push it, and land it with --after ${parent}; if it doesn't build on ${parent}, rebase it on forgejo/next and land it without --after`
        : `carries an older ${parent} than the queue's ${current.map(short).join(" or ")}, which waits to land: behind it, its old copies of ${parent}'s commits would conflict with the landed ones and it would be ejected (4). Rebase it on ${parent}, push it, and land it with --after ${parent}`,
  };
};

/** A commit, and what tells other makings of it. */
interface Made {
  readonly sha: string;
  /** Its author, author date and message, which a rebase keeps too. */
  readonly work: string;
  /**
   * `work` and its committer and date, which the queue's replay keeps
   * besides, however `next` changed the commit's context first (which `git
   * cherry`'s patch ids miss).
   */
  readonly copy: string;
}

/** The commits `revs` names, newest first. */
export const commitsOf = (cwd: string, ...revs: ReadonlyArray<string>): ReadonlyArray<Made> => {
  const parts = git(
    ["log", "-z", "--format=%H%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%B", ...revs],
    cwd,
  ).split("\0");
  const out: Array<Made> = [];
  for (let i = 0; i + 8 <= parts.length; i += 8) {
    const [sha = "", an, ae, at, cn, ce, ct, message = ""] = parts.slice(i, i + 8);
    const work = [an, ae, at, message.trim()].join("\0");
    out.push({ sha: sha.trim(), work, copy: [work, cn, ce, ct].join("\0") });
  }
  return out;
};

/** Whether every commit `c` has beyond `next` has a copy on `next`. */
const copiedOnNext = (main: string, c: string, next: string): boolean => {
  try {
    const base = git(["merge-base", c, next], main).trim();
    const theirs = new Set(commitsOf(main, `${base}..${next}`).map((x) => x.copy));
    const mine = commitsOf(main, `${base}..${c}`);
    return mine.length > 0 && mine.every((x) => theirs.has(x.copy));
  } catch {
    return false;
  }
};

/** The commits `parent`'s branch on `forgejo` was at, as this clone fetched them: its reflog; none when it has none. */
const fetchedAt = (main: string, parent: string): ReadonlyArray<string> => {
  try {
    return git(["reflog", "show", "--format=%H", `refs/remotes/${REMOTE}/${parent}`], main)
      .split("\n")
      .filter((l) => l !== "");
  } catch {
    return [];
  }
};

/** A waiting entry a branch's changes conflict with, and the files they both change. */
interface Clash {
  readonly entry: Entry;
  readonly files: ReadonlyArray<string>;
}

/**
 * The entries `ahead` of a joining branch (`stackedBehind`) whose changes
 * conflict with the branch's `from`..`local`, each replayed onto `next`
 * under the branch's waiting parent `parent` (the branch's range from
 * `base` when none waits, so the commits of a parent still on its way are
 * the branch's own).  Not an entry the branch carries, nor one its parent
 * on its way (`coming`) conflicts with by itself: that parent is refused at
 * its own join.  An entry that conflicts with `next` alone is ejected
 * whatever the branch holds, and one whose commits can't be read here says
 * nothing.
 */
const clashes = (
  main: string,
  ahead: ReadonlyArray<Entry>,
  next: string,
  range: { readonly base: string; readonly from: string; readonly local: string },
  parent: Entry | undefined,
  coming: Coming | undefined,
): ReadonlyArray<Clash> =>
  ahead.flatMap((e) => {
    if (e.branch === parent?.branch) return [];
    if (
      [e.vetted, e.newer?.vetted].some((c) => c !== undefined && isAncestor(main, c, range.local))
    )
      return [];
    try {
      const onto = replay(next, e.newer ?? e, main);
      if (onto.kind !== "tip") return [];
      if (
        coming !== undefined &&
        replay(onto.sha, { base: range.base, vetted: coming.sha }, main).kind === "conflict"
      )
        return [];
      const under = parent === undefined ? onto : replay(onto.sha, parent.newer ?? parent, main);
      if (under.kind !== "tip") return [];
      const r = replay(
        under.sha,
        { base: parent === undefined ? range.base : range.from, vetted: range.local },
        main,
      );
      return r.kind === "conflict" ? [{ entry: e, files: r.files }] : [];
    } catch {
      return [];
    }
  });

/**
 * Why `branch` doesn't join ahead of `found`'s entries: the queue never
 * stacks two that conflict, so it is ejected (4) once they land, and checks
 * again.  Says the ways on: landing behind the entry (unless it already
 * lands behind a parent, `after`), or waiting for it to land.
 */
const clashSaid = (
  branch: string,
  found: ReadonlyArray<Clash>,
  after: string | undefined,
): string => {
  const files = (f: ReadonlyArray<string>) =>
    `${f.slice(0, 3).join(", ")}${f.length > 3 ? ` and ${f.length - 3} more` : ""}`;
  const each = found
    .map(
      (c) =>
        `${branch} conflicts with ${c.entry.branch}, which waits in the queue ahead of it, in ${files(c.files)}`,
    )
    .join("; ");
  const names = found.map((c) => c.entry.branch);
  const waits = names.map((n) => `pnpm land --wait ${n}`).join(", ");
  const only = names.length === 1 && after === undefined ? names[0] : undefined;
  const again = after === undefined ? "" : ` --after ${after}`;
  return `${each}. The queue never stacks two branches that conflict, so ${branch} would be ejected with 4 once ${names.length === 1 ? "it lands" : "they land"}, and check again: it doesn't join. ${
    only === undefined
      ? `Wait for ${names.join(" and ")} to land (${waits})`
      : `Either rebase ${branch} on ${only}, push it and land it with pnpm land ${branch} --after ${only}; or wait for ${only} to land (${waits})`
  }, then rebase ${branch} on forgejo/next, push it and land it again with pnpm land ${branch}${again}`;
};

/**
 * Waits, reading the queue's state every poll, for `coming` to join: the
 * entry of its branch that joined after the state's `since` (its `seq` when
 * this landing began, so an older entry of the parent, ejected or withdrawn
 * earlier, never counts).  Returns the state to join on once that entry
 * waits, or landed, or found its changes on `next`; or why the branch can't
 * join behind it: the entry doesn't hold the commit the branch was checked
 * from (the parent was rewritten), it left the queue otherwise, or none
 * joined by `deadline`.
 */
const awaitParent = async (
  main: string,
  coming: Coming,
  since: number,
  deadline: number,
  d: LandDeps,
): Promise<{ readonly state: State } | { readonly refused: string }> => {
  for (;;) {
    const state = readState(main).state;
    const p = newest(state.entries, (e) => e.branch === coming.branch && e.id > since);
    if (p !== undefined) {
      // The commit that will land: its newer one, when it has one.
      const holds = gitOk(
        ["merge-base", "--is-ancestor", coming.sha, p.newer?.vetted ?? p.vetted],
        main,
      );
      if (!holds)
        return {
          refused: `${coming.branch} joined at ${short(p.newer?.vetted ?? p.vetted)}, which doesn't hold ${short(coming.sha)}, the commit it was checked from: rebase it on ${coming.branch} and land it again`,
        };
      if (p.outcome === undefined || p.outcome.kind === "landed" || p.outcome.kind === "on-next")
        return { state };
      return {
        refused: `${coming.branch} left the queue without landing (${p.outcome.kind}): land it again once ${coming.branch} lands`,
      };
    }
    if (d.now() >= deadline)
      return {
        refused: `${coming.branch} hadn't joined the queue by the end of this landing's wait: run pnpm land again with --after ${coming.branch} once it has`,
      };
    await d.sleep(d.pollMs);
  }
};

/** What a landing reads and writes beyond git: Forgejo's API, the process table, the terminal. */
export interface LandDeps {
  readonly forgejo: Forgejo;
  /** GitHub's side of a stack's test, and of moving its `main`; none of its calls throws. */
  readonly github: Hosted & { readonly moveMain: () => Promise<MainMove> };
  /** Whether a process other than this one, its parents and an idle shell runs from `folder`. */
  readonly busy: (folder: string) => boolean;
  /** The removed-test guard's verdict on `branch`, checked out in `folder`, and what it printed. */
  /**
   * The removed-test guard on `branch` in `folder`, from where it left `next`,
   * or from `base` when given: the commit of the waiting parent it lands behind.
   */
  readonly testsRemoved: (
    folder: string,
    branch: string,
    base?: string,
  ) => { ok: boolean; text: string };
  /** The `Reviewed:` trailers of the commits `base..tip`, in the checkout `folder`: what each names. */
  readonly reviews: (folder: string, base: string, tip: string) => ReadonlyArray<string>;
  /** What the commits `base..tip`, in the checkout `folder`, would publish that may not go public (queue/public-scan.ts). */
  readonly privateHits: (folder: string, base: string, tip: string) => ScanResult;
  /** `pnpm check:static` in `folder`, the branch's worktree: whether it passed, and what it printed. */
  readonly staticCheck: (folder: string) => { ok: boolean; text: string };
  /**
   * Waits for a slot of the machine's limit on heavy local work (heavy.ts) and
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
   * The test files that changes to `files` reach in `folder`
   * (queue/join-tests.ts, `reachedBy`); undefined when that can't be told.
   */
  readonly reached: (
    folder: string,
    files: ReadonlyArray<string>,
  ) => ReadonlyArray<string> | undefined;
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
    /** As the gate's suite step runs them, not its journeys. */
    readonly suite?: true;
    /** The daemon on Electron in Node mode. */
    readonly runtime?: "electron";
    /** When it gives up for no verdict (queue/tools-check.ts, `toolsCheck`). */
    readonly until?: number;
    /** How long its verdict is worth waiting for (`toolsCheck`). */
    readonly worth?: () => Worth;
  }) => Promise<ToolsCheck>;
  /**
   * `staleBy` for the `land.ts` this process runs, a checkout's or a copy
   * of next's; throws when git can't tell.
   */
  readonly staleBy: (next: string) => string | undefined;
  /**
   * What a stale checkout runs instead: `next`'s own `pnpm land`, with this
   * one's arguments, ending with its exit code; undefined when it can't be
   * set up, which refuses.  `stale` is `staleBy`'s answer, undefined for a
   * driver, which always runs next's.
   */
  readonly rerun: (next: string, stale: string | undefined, until: number) => number | undefined;
  /**
   * Starts a driver (`land --drive`) from the main checkout `main`, detached
   * from this process, so it outlives it; returns the file it logs to.
   */
  readonly startDriver: (main: string) => string;
  /**
   * Told of each verdict just after its file is written (queue/verdicts.ts):
   * the place for a hook that tells someone a landing ended.
   */
  readonly verdictWritten?: (file: string, v: Verdict) => void;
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
   * (the state read and the probe listing), for
   * a test to hold open.
   */
  readonly trace?: (point: string) => void;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  /** How long a landing waits between two looks at Forgejo. */
  readonly pollMs: number;
  /**
   * A driver's wait of `most` ms between two moves, which ends early once this
   * machine is told that a run ended (`LAND_WAKE`, queue/wake.ts); undefined
   * where nothing tells it: it sleeps `pollMs`.
   */
  readonly rest?: (ms: number, most: number) => Promise<void>;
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
 * Whether git refused a ref update because another process holds its lock:
 * "cannot lock ref" or "Unable to create '….lock'" before git 2.53, and
 * "fetching ref … failed: reference already exists" since.
 */
export const lockedRef = (message: string): boolean =>
  /cannot lock ref|Unable to create '.*\.lock'|fetching ref \S+ failed: reference already exists/.test(
    message,
  );

/**
 * Runs a call that talks to Forgejo, again and again while Forgejo is out of
 * reach or another fetch holds a ref's lock (`lockedRef`), for up to `OUTAGE_MS`.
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
      if (!(e instanceof OutOfReach) && !lockedRef(message)) return { ok: false, message };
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
 * `failures`, the failing tests found `where`, so a test that fails joins'
 * checks shows in `--status` though no entry was ever made.  A log that can't be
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

/** Whether `path` tells users of a change that is made elsewhere: a translation or a release note. */
const tellsOfIt = (path: string): boolean =>
  /(?:^|\/)(?:locales|i18n\/state)\/(?!en\.)[\w-]+\.json$/.test(path) ||
  path.startsWith("release-notes/");

/** The files that differ between the two commits, a moved one under both its names. */
const changed = (cwd: string, from: string, to: string): ReadonlyArray<string> =>
  diffNames([from, to], cwd).flatMap((n) => [n.path, ...(n.from === undefined ? [] : [n.from])]);

/**
 * Whether a branch, the commits `base..tip`, lacks the review its change
 * needs: it changes more than docs and tests, and no commit of it has a
 * `Reviewed:` trailer (`reviews`).
 *
 * Built on another branch, it may hold that one's commits, whose review isn't
 * its own.  They come before what it added, so then its last commit that
 * changes code, or a later one, must have the trailer.  Passed over are those
 * whose change `next` holds, and those of translations or release notes
 * alone, which often follow the reviewed commit they tell of.  It holds some
 * when `next` has one of its commits too, copied or rebased; when `foreign`
 * has one's `work`, those of branches it doesn't come from; and when `mixed`
 * says so.  Not told: a branch no one names here, a reviewed commit copied
 * from elsewhere onto its end, and a branch that adds only such words.
 */
export const lacksReview = (
  cwd: string,
  { base, tip, next }: { readonly base: string; readonly tip: string; readonly next: string },
  {
    foreign = new Set(),
    mixed = false,
    reviews = reviewTrailers,
  }: {
    readonly foreign?: ReadonlySet<string>;
    readonly mixed?: boolean;
    readonly reviews?: LandDeps["reviews"];
  } = {},
): boolean => {
  const landed = new Set(commitsOf(cwd, `${base}..${next}`).map((c) => c.work));
  const mine = commitsOf(cwd, `${base}..${tip}`);
  if (!mixed && !mine.some((c) => landed.has(c.work) || foreign.has(c.work)))
    return reviews(cwd, base, tip).length === 0 && !changed(cwd, base, tip).every(docsOrTest);
  // By their content, as the replay drops them: an amend keeps a commit's
  // author, date and message, whatever code it adds.
  const dropped = new Set(
    git(["cherry", next, tip, base], cwd)
      .split("\n")
      .flatMap((l) => (l.startsWith("- ") ? [l.slice(2).trim()] : [])),
  );
  const last = mine.find(
    (c) =>
      !dropped.has(c.sha) &&
      !changed(cwd, `${c.sha}^`, c.sha).every((p) => docsOrTest(p) || tellsOfIt(p)),
  );
  return last !== undefined && reviews(cwd, `${last.sha}^`, tip).length === 0;
};

/**
 * Why `branch` can't join for the links `from..local` adds: each that nobody
 * answered for, now or when the branch joined before, or that no answer lets
 * in.  Undefined when there are none.
 */
const linkGap = (
  main: string,
  branch: string,
  from: string,
  local: string,
  state: State,
  answers: NonNullable<Entry["links"]>,
): string | undefined => {
  const known = new Set(
    [...answers, ...state.entries.flatMap((e) => (e.branch === branch ? (e.links ?? []) : []))].map(
      (l) => l.link,
    ),
  );
  const open = newLinks(main, from, local).filter((l) => l.never === true || !known.has(l.link));
  if (open.length === 0) return undefined;
  const never = open.filter((l) => l.never === true);
  const asked = open.filter((l) => l.never !== true);
  return [
    `${branch}'s commits add links, which are public for good once they land:`,
    ...never.map(
      (l) => `  ${l.link} (${l.where}): somebody's own post or page; use a made-up host instead`,
    ),
    ...asked.map((l) => `  ${l.link} (${l.where})`),
    ...(asked.length === 0
      ? []
      : [
          "say why each may be public, or use a made-up host:",
          `  pnpm land ${branch} ${asked.map((l) => `--link "${l.link} <why>"`).join(" ")}`,
        ]),
  ].join("\n");
};

/**
 * The review gate: undefined when `branch`, `base..local`, needs no review it
 * lacks (`lacksReview`); the reason it was asked to land unreviewed anyway,
 * one line; else the refusal's code.
 */
const reviewGap = (
  branch: string,
  base: string,
  local: string,
  next: string,
  folder: string,
  why: string | undefined,
  d: LandDeps,
): string | number | undefined => {
  if (!lacksReview(folder, { base, tip: local, next }, { reviews: d.reviews })) {
    if (why !== undefined)
      d.out(`--unreviewed isn't needed: ${branch} is reviewed, or changes only docs and tests`);
    return undefined;
  }
  if (why === undefined) {
    d.err(
      `refused: no commit of ${branch} has a "Reviewed: <the review>" trailer, and it changes more than docs and tests (while it holds a landed branch's commits, only a trailer at its own last change of code or later counts; a rebase on forgejo/next drops them): say what review it had, or "none of its own; read with the release", in the last paragraph of a commit message, as a trailer, push and land again; or, to land it without, pnpm land ${branch} --unreviewed "<why>", which the queue's log and flow's digest count`,
    );
    return REFUSED;
  }
  const line = why.replace(/\s+/g, " ").trim();
  d.out(`landing ${branch} unreviewed: ${line}`);
  return line;
};

/** Where `next`'s history before release 1 is kept once `next` was joined onto a new root. */
const ARCHIVE = "archive/pre-release-1";

/**
 * For a branch on `next`'s history from before it was joined onto a new root
 * (`ARCHIVE` holds it), the commands that move its own commits onto `next`;
 * nothing for any other branch.  A plain rebase onto `next` would replay the
 * whole old history.
 */
const archivedSay = (main: string, local: string, branch: string): string => {
  const archived = gitOk(
    ["rev-parse", "--verify", "--quiet", `refs/remotes/${REMOTE}/${ARCHIVE}`],
    main,
  );
  if (!archived || !gitOk(["merge-base", local, `refs/remotes/${REMOTE}/${ARCHIVE}`], main))
    return "";
  return `: it is on next's history from before release 1, now ${REMOTE}/${ARCHIVE}. In its worktree run git fetch ${REMOTE} && git rebase --onto ${REMOTE}/next ${REMOTE}/${ARCHIVE}, then git push --force-with-lease ${REMOTE} HEAD:${branch}, and land it again; never a plain git rebase ${REMOTE}/next, which replays the whole old history. A branch built on another unlanded one: move that one first, then this one with git rebase --onto ${REMOTE}/<that branch> <its tip before the move>`;
};

/** Lands `branch` as the header says; resolves to the exit code. */
export const land = async (
  branch: string,
  opts: {
    readonly keep: boolean;
    readonly front?: boolean;
    readonly after?: string;
    readonly closes?: ReadonlyArray<string>;
    /** Why each link it adds may be public (`Entry.links`). */
    readonly links?: Entry["links"];
    /** Why it may not go public yet; null takes the mark off (decide.ts, `join`). */
    readonly notPublic?: string | null;
    /** Lands a branch no review is recorded for, saying why; it is logged. */
    readonly unreviewed?: string;
    /** Where the real-tool and screens tests passed on the branch's very files (`--tested`). */
    readonly tested?: string;
    /** Follows the entry to its verdict and exits with it, rather than returning once joined. */
    readonly hold?: boolean;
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
  let state: State;
  try {
    state = readState(main).state;
  } catch (e) {
    if (e instanceof VersionMismatch) return refuse(e.message);
    throw e;
  }
  // Landed already: the driver finishes it (one that hasn't yet is started).
  const landedAlready = (e: Entry): number => {
    d.out(`${branch} at ${short(local)} has landed already`);
    if (e.outcome?.kind === "landed") d.out(`landed ${e.outcome.tip}: ${e.outcome.link}`);
    sayDriven(ensureDriven(main, d), d);
    return LANDED;
  };
  const landed = newest(
    state.entries,
    (e) => e.branch === branch && e.vetted === local && e.outcome?.kind === "landed",
  );
  if (landed !== undefined) return landedAlready(landed);
  const frontStaked = `${branch}'s entry is in a stack already, so --front can't move it, and the stack lands it: pnpm land --wait ${branch} follows it; to land a fix ahead of that stack, put it on a branch of its own and land that with --front`;
  // Refused before any check, which would only lead to the same refusal; the
  // join checks again, for a stack pushed meanwhile.
  if (opts.front === true) {
    const w = state.entries.find((e) => e.branch === branch && e.outcome === undefined);
    if (w !== undefined && pinned(state, w.id)) return refuse(frontStaked);
  }
  let base: string;
  try {
    base = git(["merge-base", local, next], main).trim();
  } catch {
    return refuse(
      `${branch} shares no history with forgejo/next${archivedSay(main, local, branch)}`,
    );
  }
  if (base === local) {
    // Landed as its own commit, with its entry gone from the state a day later.
    const before = landedAs(main, branch, local);
    if (before === undefined) return refuse(`${branch} has nothing beyond forgejo/next`);
    return landedAlready(before);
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
  // A parent pushed, carried by this branch and not on `next`, that hasn't
  // joined yet, is still in its own pre-checks: this branch checks now, from
  // the parent's pushed commit, and joins behind it once it joins, rather than
  // its caller starting it only then.
  // An entry already waiting at this commit joined past the gate.
  const already = state.entries.find((e) => e.branch === branch && e.outcome === undefined);
  const after = opts.after;
  const ahead =
    after === undefined || already !== undefined
      ? undefined
      : parentAhead(
          main,
          after,
          local,
          next,
          [
            ...fetchedAt(main, after),
            ...state.entries
              .filter((e) => e.branch === after)
              .flatMap((e) => [e.vetted, ...(e.newer === undefined ? [] : [e.newer.vetted])]),
          ],
          above === undefined
            ? undefined
            : [above.vetted, ...(above.newer === undefined ? [] : [above.newer.vetted])],
          (c) =>
            copiedOnNext(main, c, next) ||
            git(["cherry", next, c], main)
              .split("\n")
              .every((l) => l === "" || l.startsWith("- ")),
        );
  if (ahead !== undefined && "refused" in ahead) return refuse(`${branch} ${ahead.refused}`);
  const coming = ahead;
  const from =
    [above?.newer?.vetted, above?.vetted, coming?.sha].find(
      (c) => c !== undefined && gitOk(["merge-base", "--is-ancestor", c, local], main),
    ) ?? base;
  if (coming !== undefined)
    d.out(
      `${coming.branch} hasn't joined the queue yet: checking ${branch} now, from ${coming.branch}'s commit ${short(coming.sha)}, to join behind it once it joins`,
    );
  const since = state.seq;
  const waits = already?.vetted === local || already?.newer?.vetted === local;
  // A branch that conflicts with a waiting entry ahead of it is refused before
  // its checks, which that entry's landing would make stale, and at the join,
  // for an entry that joined meanwhile.
  const clash = (s: State): number | undefined => {
    if (opts.front === true || waits) return undefined;
    const parent =
      opts.after === undefined
        ? undefined
        : s.entries.find((e) => e.branch === opts.after && e.outcome === undefined);
    const ahead = stackedBehind(s, {
      branch,
      base,
      vetted: local,
      caller: d.self,
      now: d.now(),
      ...(parent === undefined ? {} : { after: parent.branch }),
    });
    try {
      haveStateCommits(main, s);
    } catch {
      // Out of reach, or gone from Forgejo: an entry it can't read is passed over.
    }
    const found = clashes(main, ahead, next, { base, from, local }, parent, coming);
    if (found.length === 0) return undefined;
    d.err(`refused: ${clashSaid(branch, found, opts.after)}`);
    return CONFLICTS_WAITING;
  };
  const clashed = clash(state);
  if (clashed !== undefined) return clashed;
  if (waits && opts.unreviewed !== undefined)
    d.out(`--unreviewed isn't needed: ${branch} already waits in the queue at ${short(local)}`);
  // Behind a waiting parent, only the branch's own commits: the parent's are its.
  const leaks = waits ? { hits: [] } : d.privateHits(holder.path, from, local);
  if ("unchecked" in leaks)
    return refuse(`${branch} can't be checked for what may not go public: ${leaks.unchecked}`);
  if (leaks.hits.length > 0)
    return refuse(
      `${branch}'s commits would publish what may not go public once they land:\n${leaks.hits.map((l) => `  ${l}`).join("\n")}\namend or reword those commits (a message names a review or a cause in words), push and land again`,
    );
  const unanswered = linkGap(main, branch, from, local, state, opts.links ?? []);
  if (unanswered !== undefined) return refuse(unanswered);
  const unreviewed = waits
    ? undefined
    : reviewGap(branch, from, local, next, holder.path, opts.unreviewed, d);
  if (typeof unreviewed === "number") return unreviewed;
  // Behind a waiting parent, from the parent's commit (step 1 of the header).
  const guard = d.testsRemoved(holder.path, branch, from === base ? undefined : from);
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
  // What the real-tool tests took, for the same log.
  let toolsLine: string | undefined;
  /** What each rejoin repeat said, for the same log. */
  const rejoinLines: Array<string> = [];
  // The real-tool tests the branch's changes reach, and the commit they run
  // at.
  let toolsPlan:
    | {
        readonly sha: string;
        readonly files: ReadonlyArray<string>;
        /** The screens tests the branch's changes call for. */
        readonly screens: ReadonlyArray<string>;
        /** The branch's last pass, by its commit, and the files of the check it still covers (queue/tools-passed.ts). */
        readonly covered:
          | { readonly before: string; readonly files: ReadonlyArray<string> }
          | undefined;
      }
    | undefined;
  /**
   * A `write` of the queue's state, whose home is Forgejo: an outage is waited
   * out as a move waits one out, up to `OUTAGE_MS`, and then thrown.
   */
  const riding = async <T>(write: () => Promise<T>): Promise<T> => {
    for (let since: number | undefined; ;)
      try {
        return await write();
      } catch (e) {
        if (!(e instanceof OutOfReach)) throw e;
        since ??= d.now();
        if (d.now() - since >= OUTAGE_MS) throw e;
        await d.sleep(d.pollMs);
      }
  };
  /** What the check holds, as its lines call it. */
  const toolsHeld = (plan: NonNullable<typeof toolsPlan>): string =>
    plan.screens.length > 0
      ? plan.files.length > 0
        ? "real-tool and screens"
        : "screens"
      : "real-tool";
  /**
   * Runs the real-tool tests and the screens tests of `plan` on a Linux gate
   * runner, as the queue's run would, while the branch's entry waits, and
   * puts what they found on the entry and in the queue's log: whether a red
   * took the branch's commit out (queue/decide.ts, `toolsVerdict`).
   */
  const toolsChecked = async (plan: NonNullable<typeof toolsPlan>): Promise<boolean> => {
    const what = toolsHeld(plan);
    const count = (files: ReadonlyArray<string>) =>
      `${files.length} file${files.length === 1 ? "" : "s"}`;
    const all = [...plan.files, ...plan.screens];
    // A rejoin runs only what changed since its last pass reaches.
    const before = plan.covered;
    const kept = (before?.files ?? []).filter((f) => all.includes(f));
    const files = all.filter((f) => !kept.includes(f));
    const keptSay =
      before === undefined || kept.length === 0
        ? ""
        : `${count(kept)} passed at ${short(before.before)}, an earlier join of ${branch}, and nothing changed since reaches them`;
    const passed = () => recordPass(main, branch, { sha: plan.sha, files: all, at: d.now() });
    /** Records the check's end, `line` for the log: where that left the commit. */
    const ends = async (
      v: ToolsFound,
      line: string,
      more: ReadonlyArray<string> = [],
    ): Promise<CheckedAt["at"]> => {
      const { result } = await riding(() =>
        transact(main, d.now, d.sleep, (s) => {
          // Refused already: another landing's red, or this one's, whose push went through with its answer lost.
          if (checkedAt(s, branch, local, d.self).at === "refused")
            return { state: s, lines: [], result: "refused" as const };
          const r = toolsVerdict(s, branch, local, d.self, d.now(), v);
          return {
            state: r.state,
            lines: [
              `real-tool tests ${branch} at ${short(local)}: ${line}`,
              ...r.lines,
              ...(r.at === "refused" ? more : []),
            ],
            result: r.at,
          };
        }),
      );
      return result;
    };
    if (files.length === 0) {
      passed();
      d.out(`no ${what} tests to run on Linux: ${keptSay}`);
      await ends({ tools: "passed" }, `skipped on Linux, ${keptSay}`);
      return false;
    }
    // What the branch's own commits stand on: `next`, or `next` with its waiting
    // parent, whose own red isn't this branch's.
    const under = from === base ? "next itself" : `next with ${opts.after ?? "its parent"}`;
    const underTree = (): string => {
      if (from === base) return `${next}^{tree}`;
      try {
        return git(["merge-tree", "--write-tree", next, from], main).trim();
      } catch {
        return `${from}^{tree}`;
      }
    };
    /** A red whose failing tests `under` fails too: they are named, not the branch's. */
    type OnNext = { readonly kind: "on next"; readonly said: string };
    /** A red with tests the branch brings, and the ones `under` has too. */
    type Brought = {
      readonly kind: "brought";
      readonly t: Extract<ToolsCheck, { kind: "failed" }>;
      readonly mine: ReadonlyArray<string>;
      readonly said: string;
      readonly shared: number;
    };
    /**
     * What of a red the branch brings: its failing tests run again on a
     * commit of the tree `under` it, and a test that fails there too isn't its own.  A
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
              ["commit-tree", underTree(), "-p", next, "-m", `real-tool tests of ${under}`],
              main,
            ).trim(),
            files: failingFiles(lines),
            runner: "docker",
            until: Math.min(d.now() + TOOLS_WAIT_MS, until - VERDICT_WRITE_MS),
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
    const t = await d.toolsCheck({
      sha: plan.sha,
      files,
      runner: "docker",
      until: until - CHECK_MARGIN_MS,
      worth: () => {
        try {
          const { at } = checkedAt(readState(main).state, branch, local, d.self);
          return at === "waits" ? "longer" : at === "stacked" ? "usual" : "none";
        } catch {
          return "longer";
        }
      },
    });
    const v = t.kind === "failed" ? await judge(t) : t;
    if (v.kind === "brought") {
      // Said before it is written: the failures are the caller's, wherever the entry is.
      d.err(
        `${branch} fails the ${what} tests its changes reach (${count(files)}) on Linux, ${v.t.link}\n${v.t.text.trim()}${v.shared > 0 ? `\n${v.shared} of them fail on ${under}, not the branch's: ${v.said}` : ""}`,
      );
      const at = await ends(
        { failed: v.t.link },
        `failed on Linux, ${count(files)}: ${v.t.link}`,
        refusedLines(
          branch,
          local,
          "real tools on Linux",
          v.mine.length === 0 ? v.t.text.split("\n") : v.mine.map((x) => `FAIL  ${x}`),
        ),
      );
      const { entries } = readState(main).state;
      const e = newest(entries, (x) => x.branch === branch);
      d.err(
        at === "refused"
          ? e?.outcome === undefined && e !== undefined
            ? `so ${short(local)} doesn't take the place of ${short(e.vetted)}, which stays in its stack: fix them, push and land again`
            : `so ${branch} left the queue, whose run would fail in them: fix them, push and land again`
          : at === "stacked"
            ? `${branch} stays in the queue: its stack's run goes already, and judges it`
            : `nothing in the queue changes: ${e?.outcome === undefined ? `another landing of ${branch} has its entry now` : outcomeLine(e, e.outcome)}`,
      );
      return at === "refused";
    }
    if (v.kind === "passed") passed();
    d.out(
      v.kind === "passed"
        ? `its ${what} tests passed on Linux (${v.link})${keptSay === "" ? "" : `; the other ${keptSay}`}`
        : v.kind === "on next"
          ? `its ${what} tests that fail on Linux fail on ${under}, so they are not the branch's: ${v.said}`
          : `its ${what} tests on Linux gave no verdict, and it waits on without them: ${v.reason}`,
    );
    const at = await ends(
      { tools: v.kind === "passed" ? "passed" : "none" },
      v.kind === "passed"
        ? `passed on Linux, ${count(files)} in ${(v.ms / 60_000).toFixed(1)} min${keptSay === "" ? "" : `; ${keptSay}`}`
        : v.kind === "on next"
          ? `failing on ${under} on Linux, ${v.said}`
          : `skipped on Linux, ${v.reason}`,
    );
    if (at === "refused")
      d.err(`${branch} at ${short(local)} left the queue: another landing's check of it failed`);
    return at === "refused";
  };
  /**
   * Runs each file of `proofs` `REJOIN_PASSES` times in a row on its runner
   * kind, one at a time: the refusal's code when one fails, else undefined.
   * A run with no verdict lets the branch join, saying so.
   */
  const rejoinProven = async (r: Rejoin | undefined, sha: string): Promise<number | undefined> => {
    if (r === undefined) return undefined;
    if (r.unproven.length > 0)
      d.out(
        `${branch} was ejected for ${r.unproven.join(", ")} (${r.link}), which can't run alone, so no repeats prove ${r.unproven.length === 1 ? "it" : "them"}: joining without`,
      );
    for (const p of r.proofs) {
      const where = p.runner === "windows" ? "Windows" : "Linux";
      const files = p.files.join(", ");
      const v = await d.toolsCheck({
        sha,
        files: p.files,
        runner: p.runner,
        repeat: REJOIN_PASSES,
        ...(p.suite === true ? { suite: true as const } : {}),
        ...(p.runtime === undefined ? {} : { runtime: p.runtime }),
      });
      const says = `${branch} was ejected for ${files} (${r.link}), so it joins again once ${p.files.length === 1 ? "that file passes" : "those files pass"} ${REJOIN_PASSES} times in a row on ${where}`;
      rejoinLines.push(
        `${files} on ${where}: ${v.kind === "passed" ? `passed ${REJOIN_PASSES} times` : v.kind === "skipped" ? `no verdict, ${v.reason}` : "failed"}`,
      );
      if (v.kind === "passed") {
        d.out(`${files} passed ${REJOIN_PASSES} times in a row on ${where} (${v.link})`);
        continue;
      }
      if (v.kind === "skipped") {
        d.out(`${says}, and they couldn't be run: ${v.reason}: joining without them`);
        continue;
      }
      await refused(main, d, branch, local, `rejoin repeats on ${where}`, v.text.split("\n"));
      return refuse(
        `${says}, and ${p.files.length === 1 ? "it" : "they"} failed again: ${v.link}: fix it (a flaky test is fixed or quarantined, CONTRIBUTING.md, Tests), push it and land again\n${v.text.trim()}`,
      );
    }
    return undefined;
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
  if (asked.length > 0) {
    // On next as it is now, which may hold tests the branch's base didn't,
    // such as one a change of the branch's breaks.
    const free = await d.heavySlot(`pnpm land ${branch}: related tests`);
    const merged = base === next ? undefined : d.onNext(main, local, next);
    const { related, toolsFiles, screens, covered } = (() => {
      try {
        const folder = merged?.folder ?? holder.path;
        const r = d.relatedTests(folder, [
          ...new Set([...asked, ...d.readingTests(folder, touched)]),
        ]);
        // Not for a branch asked to go first: the next stack takes it, whose run judges it.
        const tools = r.ok && opts.front !== true ? d.toolsTests(folder, touched) : undefined;
        const shown = r.ok && opts.front !== true ? d.screensTests(folder, touched) : undefined;
        const pass = lastPass(main, branch);
        const files = [...(tools ?? []), ...(shown?.run ?? [])];
        return {
          related: r,
          toolsFiles: tools,
          screens: shown,
          covered:
            pass === undefined || files.length === 0
              ? undefined
              : {
                  before: pass.sha,
                  files: stillCovered({
                    pass,
                    files,
                    sha: merged?.commit ?? local,
                    main,
                    reached: (paths) => d.reached(folder, paths),
                  }),
                },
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
    // A test file the queue last ejected it for: REJOIN_PASSES passes in a row
    // where it failed, as one pass of a fix doesn't tell it fixed.
    if (!waits && opts.front !== true) {
      const refusal = await rejoinProven(
        rejoinProofs(readState(main).state.entries, branch),
        merged?.commit ?? local,
      );
      if (refusal !== undefined) return refusal;
    }
    if (screens !== undefined && screens.left > 0)
      d.out(
        `${screens.left} screens tests its changes reach (more than ${SCREENS_REACHED_MAX}) are left to the queue's run`,
      );
    if (opts.tested !== undefined) {
      toolsLine = `passed elsewhere: ${opts.tested}`;
      d.out(
        `joining without the real-tool and screens tests: they passed elsewhere, ${opts.tested}`,
      );
    } else if ((toolsFiles?.length ?? 0) > 0 || (screens?.run.length ?? 0) > 0) {
      toolsPlan = {
        sha: merged?.commit ?? local,
        files: toolsFiles ?? [],
        screens: screens?.run ?? [],
        covered,
      };
    }
  }

  if (coming !== undefined) {
    const waited = await awaitParent(
      main,
      coming,
      since,
      Math.min(until, d.now() + PARENT_WAIT_MS),
      d,
    );
    if ("refused" in waited) return refuse(`${branch} doesn't join: ${waited.refused}`);
    state = waited.state;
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
      coming === undefined
        ? `nothing waits for ${opts.after}, so ${branch} joins as any branch does: put it behind a parent only while the parent's landing waits`
        : `${opts.after} landed while ${branch} was checked, so ${branch} joins as any branch does`,
    );
  // One that joined while this branch was checked.
  const late = clash(readState(main).state);
  if (late !== undefined) return late;
  // Checked from a parent's commit on, it is recorded so even when the parent
  // landed meanwhile: `settle` then frees it, its range starting there; when
  // the parent landed an older commit than that one, the range stays whole, so
  // the newer one's commits aren't lost.  Recorded from `base` alone, the
  // parent's commits, and their review, would pass for its own.
  const behind = opts.after !== undefined && (parent !== undefined || from !== base);
  const joining = {
    branch,
    base,
    vetted: local,
    caller: d.self,
    ...(opts.front === true ? { front: `${d.self.pid} in ${cwd}` } : {}),
    ...(opts.keep ? { keep: true } : {}),
    clone: { host: HOST, main },
    ...(behind ? { after: opts.after } : {}),
    ...(behind && from !== base ? { on: from } : {}),
    ...(opts.closes === undefined || opts.closes.length === 0 ? {} : { closes: opts.closes }),
    ...(opts.links === undefined ? {} : { links: opts.links }),
    ...(opts.notPublic === undefined ? {} : { notPublic: opts.notPublic }),
  };
  let joined: { readonly id: number; readonly followed: boolean; readonly checks: boolean };
  let joinedState: State = state;
  try {
    const joinNow = () =>
      transact(main, d.now, d.sleep, (s) => {
        if (opts.front === true) {
          const w = s.entries.find((e) => e.branch === branch && e.outcome === undefined);
          if (w !== undefined && pinned(s, w.id)) throw new FrontStaked();
        }
        return joinOnce(s);
      });
    const joinOnce = (s: State) => {
      const r = joinTakingOver(s, { ...joining, now: d.now() });
      // A branch joining an idle queue goes into a stack alone at once, whose
      // red ejects only it: its check would tell nothing sooner.  Read in the
      // join's own compare-and-swap, so of two joining at once one is checked.
      const checks = toolsPlan !== undefined && !idleQueue(s);
      const said =
        toolsPlan === undefined
          ? toolsLine
          : checks
            ? "on Linux beside the queue, its verdict to come"
            : `skipped on Linux, ${IDLE}`;
      // Which checks ran, and which were skipped, for the flow's digest.
      return {
        ...r,
        lines: [
          ...r.lines,
          ...(relatedOn === undefined
            ? []
            : [`related tests ${branch} at ${short(local)}: passed on ${relatedOn}`]),
          ...(said === undefined ? [] : [`real-tool tests ${branch} at ${short(local)}: ${said}`]),
          ...(rejoinLines.length === 0
            ? []
            : [`rejoin repeats ${branch} at ${short(local)}: ${rejoinLines.join("; ")}`]),
          ...(unreviewed === undefined
            ? []
            : [`unreviewed ${branch} at ${short(local)}: ${unreviewed}`]),
        ],
        result: { ...r, checks },
      };
    };
    const j = await riding(joinNow);
    if (j.written) d.trace?.("wrote the state: joined");
    joined = j.result;
    joinedState = j.state;
    dropVerdict(main, branch);
  } catch (e) {
    if (e instanceof VersionMismatch) return refuse(e.message);
    if (e instanceof FrontStaked) return refuse(frontStaked);
    if (e instanceof OutOfReach) return refuse(`${UNREACHABLE_STATE}: ${e.message}`);
    throw e;
  }
  if (joined.followed)
    d.out(
      `${branch}'s entry is in a stack: it follows the stack with ${short(waiting?.vetted)}, which lands it if it passes; ${short(local)} takes its place once every stack holding it has failed`,
    );
  sayDriven(ensureDriven(main, d), d);
  let now: State;
  try {
    now = readState(main).state;
  } catch {
    now = joinedState;
  }
  const e =
    now.entries.find((x) => x.id === joined.id) ?? now.entries.find((x) => x.took === joined.id);
  const line = lineup(now);
  const place = line.findIndex((x) => x.id === e?.id) + 1;
  d.out(
    `joined ${branch} at ${short(local)}, place ${place > 0 ? place : line.length} of ${line.length}; its verdict: pnpm land --verdict ${branch}`,
  );
  if (toolsPlan !== undefined && !joined.checks)
    d.out(`its ${toolsHeld(toolsPlan)} tests on Linux are its stack's run's: ${IDLE}`);
  if (toolsPlan !== undefined && joined.checks) {
    d.out(
      `its ${toolsHeld(toolsPlan)} tests run on Linux while it waits: this ends with their verdict, and no group or stack waits for it`,
    );
    try {
      if (await toolsChecked(toolsPlan)) return REFUSED;
    } catch (err) {
      d.err(
        `${branch} waits on, and what its ${toolsHeld(toolsPlan)} tests did on Linux isn't in the queue: ${said(err)}`,
      );
    }
  }
  if (opts.hold !== true) return LANDED;
  return awaitVerdict(branch, main, e?.id ?? joined.id, true, undefined, d);
};

/**
 * `land --drive`, the queue's one finisher: moves the queue until no entry
 * waits (`follow`), finishing each entry of this machine that leaves it,
 * step 4 or --keep's reset, and writing its verdict (`finishable`).  It
 * records itself in the state's `drivers`, and leaves at once, exiting 0,
 * when a live driver of this machine is recorded already.  Between moves,
 * never in one, once next's `pnpm land` files have moved past the ones it
 * runs (`LandDeps.staleBy`), it leaves and starts a fresh driver, which runs
 * next's.  A command that finds it recorded starts none (`ensureDriven`),
 * so one that ends for want of a move, no entry waiting or the queue
 * stopped, takes its record out only with the queue as it last saw it, and
 * goes on with what came in between.  Resolves to `follow`'s code; its
 * first and last lines name it.
 */
export const drive = async (cwd: string, d: LandDeps): Promise<number> => {
  const main = mainOf(cwd);
  d.out(
    `driver ${d.self.pid} starts from ${fileURLToPath(import.meta.url)} (next ${process.env["LAND_FROM_NEXT"] ?? "none"}, until ${process.env["LAND_UNTIL"] ?? "none"}), parent ${process.ppid}`,
  );
  const code = await driving(main, d);
  d.out(`driver ${d.self.pid} ends with ${code}, parent ${process.ppid}`);
  return code;
};

const driving = async (main: string, d: LandDeps): Promise<number> => {
  const same = (c: Caller) => c.pid === d.self.pid && c.start === d.self.start;
  const drivers = (change: (s: State) => State) =>
    transact(main, d.now, d.sleep, (s) => {
      const n = change(s);
      return {
        state: n,
        lines:
          n.drivers.length === s.drivers.length
            ? []
            : [`driver ${d.self.pid} ${n.drivers.length > s.drivers.length ? "starts" : "leaves"}`],
        result: undefined,
      };
    });
  let other: Caller | undefined;
  try {
    await drivers((s) => {
      other = s.drivers.find((c) => !same(c) && ofThisMachine(c) && d.alive(c));
      return other !== undefined || s.drivers.some(same)
        ? s
        : { ...s, drivers: [...s.drivers, d.self] };
    });
  } catch (e) {
    if (e instanceof VersionMismatch) {
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    // Unnamed in the state, it still moves the queue, riding the outage out as every move does.
    if (!(e instanceof OutOfReach)) throw e;
  }
  if (other !== undefined) {
    d.out(`driver ${other.pid} of this machine moves the queue: leaving it to that one`);
    return LANDED;
  }
  let fresh: string | undefined;
  let last: Moved | undefined;
  const each = (m: Moved): boolean => {
    last = m;
    for (const [e, home] of finishable(m.state, main)) {
      try {
        finishAndRecord(e, finishingOf(home, e), d);
      } catch (x) {
        d.err(
          `finishing ${e.branch} failed: ${(x as Error).message.trim()}: the next move tries again`,
        );
      }
    }
    if (process.env["LAND_FROM_NEXT"] !== undefined) {
      // A copy of next's runs from its folder while it drives: kept from the sweep.
      const now = new Date();
      utimesSync(dirname(dirname(fileURLToPath(import.meta.url))), now, now);
    }
    try {
      fresh = d.staleBy(m.next);
    } catch {
      // Git can't tell now: the next move asks again.
    }
    return fresh !== undefined;
  };
  let code: number;
  let more: boolean;
  do {
    // Wide, as `follow` sets it through `each`.
    last = undefined as Moved | undefined;
    // A driver that throws ends its process: its record stays, and is read as gone.
    code = await follow(main, d, each);
    const seen = movedOut(last) && fresh === undefined ? last.state : undefined;
    more = false;
    await drivers((s) => {
      more = seen !== undefined && workIn(seen) !== workIn(s);
      return more ? s : { ...s, drivers: s.drivers.filter((c) => !same(c)) };
    }).catch(() => {});
  } while (more);
  if (fresh !== undefined) {
    d.out(`next's pnpm land has moved on (${fresh}): this driver leaves to a fresh one`);
    // Whatever the state says: an extra driver leaves on its own.
    try {
      d.out(`started a driver for the queue; its log: ${d.startDriver(main)}`);
    } catch (e) {
      d.err(`${NO_DRIVER}: ${said(e)}`);
    }
  }
  return code;
};

/** Whether `m` found no move to make, so the driver ends on it. */
const movedOut = (m: Moved | undefined): m is Moved =>
  m?.refused === undefined && (m?.action.kind === "idle" || m?.action.kind === "stop");

/** What of `s` gives a driver work: its entries, and whether and for whom the queue is open. */
const workIn = (s: State): string => JSON.stringify([s.entries, s.stopped, s.group]);

/** Whether `c` runs on this machine: a record with no machine is from when only one wrote the state. */
const ofThisMachine = (c: Caller): boolean => (c.host ?? HOST) === HOST;

/**
 * The entries of `s` a driver of this machine finishes, each with the main
 * checkout whose clone its verdict and clean-up go to: those that left the
 * queue, joined from this machine, are their branch's newest, and have no
 * verdict yet; not one an older `land.ts` joined, whose caller finishes it.
 * The verdict goes to the clone it joined from while that is still here,
 * else to `main`'s (verdicts.ts).
 */
const finishable = (s: State, main: string): ReadonlyArray<readonly [Entry, string]> =>
  s.entries.flatMap((e) => {
    if (e.outcome === undefined || e.clone === undefined || e.clone.host !== HOST) return [];
    if (entryOf(s, e.branch)?.id !== e.id) return [];
    const home = homeOf(e) ?? main;
    const v = readVerdict(home, e.branch);
    return v !== undefined && v.id >= e.id ? [] : [[e, home] as const];
  });

/**
 * `finish`, and then the verdict written to `f.main`'s clone with what it
 * printed (queue/verdicts.ts), and `LandDeps.verdictWritten` told.
 */
const finishAndRecord = (e: Entry, f: Finishing, d: LandDeps): number => {
  const lines: Array<string> = [];
  const code = finish(e, f, {
    ...d,
    out: (l) => {
      lines.push(l);
      d.out(l);
    },
    err: (l) => {
      lines.push(l);
      d.err(l);
    },
  });
  const o = e.outcome;
  const v: Verdict = {
    id: e.id,
    branch: e.branch,
    outcome: o?.kind ?? "waiting",
    code,
    sha: e.vetted,
    ...(o?.kind === "landed" ? { next: o.next, link: o.link } : {}),
    ...(o?.kind === "ejected" && o.link !== "" ? { link: o.link } : {}),
    lines,
    at: d.now(),
  };
  const file = writeVerdict(f.main, v);
  d.verdictWritten?.(file, v);
  return code;
};

/** What a driver of this machine is doing now, as `ensureDriven` found or made it. */
type Driven = (
  | { readonly kind: "running"; readonly driver: Caller }
  | { readonly kind: "started"; readonly log: string }
  | { readonly kind: "idle" }
  | { readonly kind: "unknown"; readonly why: string }
) & {
  /** Why the queue is stopped or held, when it is. */
  readonly stopped?: string;
};

/** How to start a driver by hand, when none could start. */
const NO_DRIVER = "no driver could start: run pnpm land to start one";

/**
 * Starts a driver (`LandDeps.startDriver`) from `cwd`'s main checkout when
 * the queue has work for one and no live driver of this machine is
 * recorded: an entry waits, or one that joined from this machine left the
 * queue unfinished (`finishable`).  Costs a state read and a liveness check.
 * Never throws: a state it can't read, or a driver that can't start, starts
 * nothing, saying why.
 */
export const ensureDriven = (cwd: string, d: LandDeps): Driven => {
  const main = mainOf(cwd);
  let state: State;
  try {
    state = readState(main).state;
  } catch (e) {
    return { kind: "unknown", why: said(e) };
  }
  const stopped = state.stopped === undefined ? {} : { stopped: state.stopped.why };
  const live = state.drivers.find((c) => ofThisMachine(c) && d.alive(c));
  if (live !== undefined) return { kind: "running", driver: live, ...stopped };
  if (state.entries.every((e) => e.outcome !== undefined) && finishable(state, main).length === 0)
    return { kind: "idle", ...stopped };
  try {
    return { kind: "started", log: d.startDriver(main), ...stopped };
  } catch (e) {
    return { kind: "unknown", why: said(e), ...stopped };
  }
};

/** `ensureDriven`'s answer, one line. */
const drivenLine = (r: Driven): string => {
  switch (r.kind) {
    case "running":
      return `the queue's driver here is pid ${r.driver.pid}, started ${r.driver.start ?? "at an unknown time"}`;
    case "started":
      return `started a driver for the queue; its log: ${r.log}`;
    case "idle":
      return "no entry waits and none is left to finish: no driver needed";
    case "unknown":
      return `${NO_DRIVER} (${r.why})`;
  }
};

/** Says `ensureDriven`'s answer when it started a driver or none could start; quiet otherwise. */
const sayDriven = (r: Driven, d: LandDeps): void => {
  if (r.kind === "started") d.out(drivenLine(r));
  if (r.kind === "unknown") d.err(drivenLine(r));
};

/**
 * `pnpm land` with no branch, and `--resume-gone`: makes sure a driver
 * moves the queue (`ensureDriven`), says where it is, and exits 0.
 */
export const ensureCommand = (cwd: string, d: LandDeps): number => {
  const r = ensureDriven(cwd, d);
  (r.kind === "unknown" ? d.err : d.out)(drivenLine(r));
  return LANDED;
};

/** The entry the state holds for `branch`: the one waiting, else the newest that left. */
const entryOf = (s: State, branch: string): Entry | undefined =>
  newest(s.entries, (e) => e.branch === branch && e.outcome === undefined) ??
  newest(s.entries, (e) => e.branch === branch);

/** What finishing `e`'s landing needs, from where its branch and worktree are now in `main`'s clone. */
const finishingOf = (main: string, e: Entry): Finishing => {
  const holder = worktrees(main).find((w) => w.branch === e.branch);
  const gone = revOf(`refs/heads/${e.branch}`, main) === undefined;
  return {
    branch: e.branch,
    folder: holder?.path === undefined || holder.path === main ? "" : holder.path,
    main,
    keep: e.keep === true,
    ...(gone ? { clean: false as const } : {}),
  };
};

/**
 * What this clone knows of `branch`'s landing: its verdict, written here and
 * no older than the state's newest entry of the branch; that entry, waiting
 * or left with its verdict written elsewhere or not yet; or nothing.
 */
type Known =
  | { readonly kind: "verdict"; readonly verdict: Verdict }
  | { readonly kind: "waiting"; readonly entry: Entry }
  | { readonly kind: "left"; readonly entry: Entry; readonly here: boolean }
  | { readonly kind: "none" };

const known = (branch: string, main: string): Known => {
  const v = readVerdict(main, branch);
  const e = entryOf(readState(main).state, branch);
  if (v !== undefined && (e === undefined || v.id >= e.id)) return { kind: "verdict", verdict: v };
  if (e === undefined) return { kind: "none" };
  if (e.outcome === undefined) return { kind: "waiting", entry: e };
  return { kind: "left", entry: e, here: homeOf(e) === main };
};

/** Prints `v` as its finisher did and returns its exit code. */
const sayVerdict = (v: Verdict, d: LandDeps): number => {
  for (const l of v.lines) (v.code === LANDED ? d.out : d.err)(l);
  return v.code;
};

/** The exit code a landing that left the queue so gets (the header's codes). */
const codeOf = (o: Outcome): number => {
  switch (o.kind) {
    case "landed":
    case "on-next":
      return LANDED;
    case "conflict":
      return CONFLICT;
    case "ejected":
      return EJECTED;
    case "withdrawn":
      return o.by === "check" ? REFUSED : NO_VERDICT;
  }
};

/**
 * An answer `known` gives without waiting: the verdict's code; for an entry
 * whose verdict is another clone's, how it left the queue, from the state,
 * and its code; for one an older `land.ts` wrote, which records no clone and
 * got no verdict, what finishing it would say, with nothing cleaned up;
 * NO_VERDICT for a branch the records hold no landing of.  Undefined while
 * one is still to come here.  `main` is this clone's main checkout.
 */
const answer = (k: Known, branch: string, main: string, d: LandDeps): number | undefined => {
  switch (k.kind) {
    case "verdict":
      return sayVerdict(k.verdict, d);
    case "none":
      d.err(`no landing of ${branch} is in the queue's records: land it with pnpm land ${branch}`);
      return NO_VERDICT;
    case "left": {
      const o = k.entry.outcome;
      if (k.here || o === undefined) return undefined;
      if (k.entry.clone === undefined)
        return finish(k.entry, { branch, folder: "", main, keep: true, clean: false }, d);
      const code = codeOf(o);
      (code === LANDED ? d.out : d.err)(
        `${outcomeLine(k.entry, o)} (its verdict is in the clone it joined from)`,
      );
      return code;
    }
    case "waiting":
      return undefined;
  }
};

/** A state of another version, or one Forgejo's outage hides, refuses (3) with why; anything else throws. */
const stateRefusal = (e: unknown, d: LandDeps): number => {
  if (e instanceof VersionMismatch) {
    d.err(`refused: ${e.message}`);
    return REFUSED;
  }
  if (e instanceof OutOfReach) {
    d.err(`refused: ${UNREACHABLE_STATE}: ${e.message}`);
    return REFUSED;
  }
  throw e;
};

/**
 * `pnpm land --verdict <branch>`: how the branch's newest landing ended, as
 * its verdict file says (queue/verdicts.ts), printed with its exit code; or
 * STILL_WAITING while it waits or its verdict is still being written.  Never
 * waits, and never moves the queue.
 */
export const verdictOf = (branch: string, cwd: string, d: LandDeps): number => {
  const main = mainOf(cwd);
  let k: Known;
  try {
    k = known(branch, main);
  } catch (e) {
    return stateRefusal(e, d);
  }
  const code = answer(k, branch, main, d);
  if (code !== undefined) return code;
  d.err(
    k.kind === "waiting"
      ? `still waiting: ${branch} at ${short(k.entry.vetted)} is place ${placeOf(k.entry.id, main)} in the queue: run pnpm land --wait ${branch} or pnpm land --verdict ${branch} again`
      : `still waiting: ${branch} has left the queue and its driver is writing its verdict: run pnpm land --wait ${branch} or pnpm land --verdict ${branch} again`,
  );
  return STILL_WAITING;
};

/** Entry `id`'s place in the queue's lineup, "?" when it isn't in it. */
const placeOf = (id: number, main: string): string => {
  const line = lineup(readState(main).state);
  const i = line.findIndex((e) => e.id === id);
  return i < 0 ? "?" : `${i + 1} of ${line.length}`;
};

/** How often a wait makes sure a driver still runs: one state read. */
export const REENSURE_MS = 5 * 60_000;

/**
 * Waits for the verdict of `branch`'s entry `id` and returns its code: with
 * `here`, each look is one read of this clone's verdict file; otherwise the
 * state's record of how it left (`answer`).  Every `REENSURE_MS` it makes
 * sure a driver runs, and says once why the queue is stopped, if it is.  With
 * `until`, gives up then with STILL_WAITING, saying to run --wait again.
 */
const awaitVerdict = async (
  branch: string,
  main: string,
  id: number,
  here: boolean,
  until: number | undefined,
  d: LandDeps,
): Promise<number> => {
  let ensured = d.now();
  let stop: string | undefined;
  for (;;) {
    if (here) {
      const v = readVerdict(main, branch);
      if (v !== undefined && v.id >= id) return sayVerdict(v, d);
    } else {
      try {
        const code = answer(known(branch, main), branch, main, d);
        if (code !== undefined) return code;
      } catch {
        // The state can't be read now: the next look tries again.
      }
    }
    if (until !== undefined && d.now() >= until) {
      d.err(
        `still waiting, run pnpm land --wait ${branch} again: ${branch}'s entry stays and its verdict comes without this wait, which stops after ${FOLLOW_MS / 60_000} minutes, before an agent's 2-hour background limit would end it`,
      );
      return STILL_WAITING;
    }
    if (d.now() - ensured >= REENSURE_MS) {
      ensured = d.now();
      const r = ensureDriven(main, d);
      sayDriven(r, d);
      if (r.stopped !== undefined && r.stopped !== stop)
        d.err(`the queue is stopped: ${r.stopped}; pnpm land --status shows it`);
      stop = r.stopped;
    }
    await d.sleep(d.pollMs);
  }
};

/**
 * `pnpm land --wait <branch>`: waits for the verdict `--verdict` would give
 * and exits with it, never moving the queue (`awaitVerdict`).  Gives up
 * with STILL_WAITING after FOLLOW_MS (or `LandDeps.until`).
 */
export const waitFor = async (branch: string, cwd: string, d: LandDeps): Promise<number> => {
  const until = d.until ?? d.now() + FOLLOW_MS;
  const main = mainOf(cwd);
  let k: Known;
  try {
    k = known(branch, main);
  } catch (e) {
    return stateRefusal(e, d);
  }
  const first = answer(k, branch, main, d);
  if (first !== undefined) return first;
  if (k.kind !== "waiting" && k.kind !== "left") return NO_VERDICT;
  d.out(`waiting for the verdict of ${branch} at ${short(k.entry.vetted)}`);
  const here = k.entry.clone !== undefined && homeOf(k.entry) === main;
  return awaitVerdict(branch, main, k.entry.id, here, until, d);
};

/**
 * What the gate (`fromNext`) found: this checkout's `pnpm land` is next's
 * own or as new; next's ran in its place and ended with `code`; or it
 * can't say, `why` in its own words and `todo` what the person can do.
 */
type Gate =
  | { readonly kind: "current" }
  | { readonly kind: "ran"; readonly code: number }
  | { readonly kind: "unknown"; readonly why: string; readonly todo: string };

/**
 * The gate every command passes first (`runCommand`): when this checkout's
 * `pnpm land` is older than next's (`staleBy`), next's runs in its place
 * with the same arguments and `d.until` (`LandDeps.rerun`).  Next's head is
 * read, and its commit fetched, riding out Forgejo out of reach for up to
 * `OUTAGE_MS` (`reaching`), or with one try only (`once`).  Unknown when
 * that head, or how this checkout compares with it, can't be learnt, or
 * next's can't be set up.
 */
const fromNext = async (
  cwd: string,
  d: LandDeps,
  once: boolean,
  /** Runs next's whether this checkout's is older or not, as a driver does. */
  always = false,
): Promise<Gate> => {
  // Next's own copy, run in an older one's place, is next's.
  if (process.env["LAND_FROM_NEXT"] !== undefined) return { kind: "current" };
  const main = mainOf(cwd);
  let failure: unknown;
  const read = (): string => {
    try {
      const next = remoteHeads(main, ["next"]).get("next");
      if (next === undefined) throw new NoNext();
      haveCommit(main, next);
      return next;
    } catch (e) {
      failure = e;
      throw e;
    }
  };
  let next: string | undefined;
  if (once) {
    try {
      next = read();
    } catch {
      // Told apart below, from `failure`.
    }
  } else {
    const looked = await reaching("git ls-remote forgejo next", read, d);
    if (looked.ok) next = looked.value;
  }
  if (next === undefined) {
    const message = said(failure);
    if (failure instanceof OutOfReach)
      return {
        kind: "unknown",
        why: `next's head is unknown, as Forgejo is out of reach${once ? "" : ` after ${OUTAGE_MS / 60_000} minutes`} (${message})`,
        todo: "run it again once Forgejo answers",
      };
    if (failure instanceof NoNext)
      return {
        kind: "unknown",
        why: "next's head is unknown, as Forgejo has no next",
        todo: `check that the ${REMOTE} remote is the landing queue's repository, then run it again`,
      };
    return {
      kind: "unknown",
      why: `next's head is unknown, as reading it from Forgejo failed with an error that is no outage (${message})`,
      todo: "fix what it says, then run it again",
    };
  }
  let stale: string | undefined;
  try {
    stale = d.staleBy(next);
  } catch (e) {
    // A driver runs next's whatever this is: only the line's wording is lost.
    if (!always)
      return {
        kind: "unknown",
        why: `whether this checkout's pnpm land is older than next's is unknown, as git couldn't compare them (${said(e)})`,
        todo: "fix what it says, then run it again",
      };
  }
  if (stale === undefined && !always) return { kind: "current" };
  const code = d.rerun(next, stale, d.until ?? d.now() + FOLLOW_MS);
  if (code !== undefined) return { kind: "ran", code };
  return {
    kind: "unknown",
    why:
      stale === undefined
        ? "a driver runs next's pnpm land, and next's couldn't be set up"
        : `this checkout's pnpm land is older than next's (${stale}), and next's couldn't be set up`,
    todo: "run git merge --ff-only forgejo/next in a checkout of next, or rebase this one's branch on forgejo/next and push it, then run it again",
  };
};

/** What a failed git command said, on one line: its `fatal:` and `error:` lines, else its last. */
const said = (e: unknown): string => {
  const lines = (e as Error).message.trim().split("\n");
  const own = lines.filter((l) => /^(fatal|error):/.test(l));
  return (own.length > 0 ? own : lines.slice(-1)).join("; ");
};

/** Forgejo answered, and has no `next`. */
class NoNext extends Error {}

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
    // Unrenamed: a rename's old path is a deletion, which reach counts.
    files = git(["diff", "--name-only", "--no-renames", e.base, e.vetted], main)
      .split("\n")
      .filter((f) => f !== "");
    changes.set(key, files);
  }
  return files;
};

/**
 * The files entry `e`'s own commits touch, which blame reads: for an entry
 * joined `--after` a parent, those since the parent's newest entry whose
 * commit its own holds, since the range it carries holds the parent's
 * commits too, whose failing tests are the parent's (none for a child with
 * no commit of its own); else `changedFiles`.
 */
const ownFiles = (main: string, s: State, e: Entry): ReadonlyArray<string> => {
  const parent =
    e.after === undefined
      ? undefined
      : s.entries.findLast((x) => x.branch === e.after && isAncestor(main, x.vetted, e.vetted));
  return parent === undefined
    ? changedFiles(main, e)
    : changedFiles(main, { ...e, base: parent.vetted });
};

const landCodes = new Map<string, ReadonlySet<string>>();
/**
 * `landFiles` as commit `next` has them, for `isQueueCode`, read once per
 * commit: the queue runs next's copy, and the main checkout may be far behind.
 * Without the trial's list of kept window journeys (kept-journeys-list.ts),
 * which each branch that renames one mends: it holds no rule, so a wrong
 * entry only miscounts a line of a red run's report, and counting it would
 * keep every group with such a branch to four.
 */
const landCode = (main: string, next: string): ReadonlySet<string> => {
  const key = `${main}\0${next}`;
  let files = landCodes.get(key);
  if (files === undefined) {
    // Throws without the commit, rather than keep a list cut short.
    haveCommit(main, next);
    files = new Set(
      landFiles(main, (file) => git(["show", `${next}:${file}`], main)).filter(
        (file) => file !== "scripts/queue/kept-journeys-list.ts",
      ),
    );
    landCodes.set(key, files);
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

const trees = new Map<string, Tree>();
/** The sources of commit `sha` (`sourcesAt`) as a `Tree`, read once per process. */
const treeAt = (main: string, sha: string): Tree => {
  const key = `${main}\0${sha}`;
  let known = trees.get(key);
  if (known === undefined) {
    known = treeOf(sourcesAt(main, sha));
    trees.set(key, known);
  }
  return known;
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
 * The one entry of prefix `p` whose changes are each of `files`, or that each
 * of `files` imports directly, for `decide`'s `View.hung`; undefined when none
 * or several are, or git fails.
 */
const hungOn = (
  main: string,
  s: State,
  p: Prefix,
  files: ReadonlyArray<string>,
): { readonly id: number; readonly through?: true } | undefined => {
  try {
    const texts = treeAt(main, p.sha).texts;
    const changes = new Map(
      p.ids.map((id) => {
        const e = s.entries.find((x) => x.id === id);
        return [id, e === undefined ? [] : ownFiles(main, s, e)] as const;
      }),
    );
    const ids = new Set<number>();
    let through = false;
    for (const file of files) {
      const own = p.ids.filter((id) => changes.get(id)?.includes(file) === true);
      const imported = importsOf(file, (path) => texts.get(path));
      const direct = p.ids.filter((id) => changes.get(id)?.some((c) => imported.includes(c)));
      const suspects = own.length > 0 ? own : direct;
      if (suspects.length === 0) return undefined;
      through ||= own.length === 0;
      for (const id of suspects) ids.add(id);
    }
    const [id] = [...ids];
    return ids.size === 1 && id !== undefined
      ? { id, ...(through ? { through: true as const } : {}) }
      : undefined;
  } catch {
    return undefined;
  }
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
  /** The entries its failing test files point at, when each points at one (`suspectsOf`). */
  readonly suspects: ReadonlyArray<Suspect>;
  /** Every failing test file is changed by no entry of the stack, nor reached by what one changed, and no other red stack explains it: a lone entry's red then may be next's. */
  readonly unexplained: boolean;
  /** The one suspect's files run alone on its tips and on next's before it is ejected (`aloneFirst`). */
  readonly aloneFirst: boolean;
} => {
  const branchOf = (id: number) => s.entries.find((e) => e.id === id)?.branch ?? `#${id}`;
  const touches = (id: number, file: string) => {
    const e = s.entries.find((x) => x.id === id);
    return e !== undefined && ownFiles(main, s, e).includes(file);
  };
  const reaches = (id: number, file: string) => {
    const e = s.entries.find((x) => x.id === id);
    if (e === undefined) return false;
    return ownFiles(main, s, e).some((f) => pointsAt(treeAt(main, red.sha), file, f));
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
        ...(lines.length > 0
          ? lines
          : [
              namesNoTest(red.failures)
                ? "  no failing test named, cut short or its runners lost, which says nothing of any branch: the stack runs again before anyone is blamed"
                : "  no failing test named: read the run's log",
            ]),
        ...failureHeadlines(red.failures).map((h) => `  failed in ${h}`),
        // The trial of the kept journeys is judged from the log these lines go to.
        ...red.failures.flatMap((l) => (l.trim().startsWith(KEPT_MARK) ? [`  ${l.trim()}`] : [])),
      ],
      broken: broken.length > 0 ? broken.join("; ") : undefined,
      held: blames.flatMap((b) => (b.kind === "held" ? b.branches : [])),
      alone: failedAlone(red, reds),
      suspects: suspectsOf(blames, reaches),
      unexplained: blames.length > 0 && blames.every((b) => b.kind === "untouched"),
      aloneFirst: aloneFirst(blames, red.failures),
    };
  } catch (e) {
    return {
      lines: [`  who its failing tests point at is unknown: ${(e as Error).message.trim()}`],
      broken: undefined,
      held: [],
      alone: false,
      suspects: [],
      unexplained: false,
      aloneFirst: false,
    };
  }
};

/** A move's plan: the waiting entries, the prefixes they make, the decision, and each prefix's red run. */
interface Planned {
  readonly waiting: ReadonlyArray<Entry>;
  readonly prefixes: ReadonlyArray<Prefix>;
  readonly action: Action;
  readonly redOf: (p: Prefix) => Red | undefined;
}

/** One move of the queue: the state written, the decision and what it read. */
interface Moved {
  readonly state: State;
  readonly action: Action;
  readonly prefixes: ReadonlyArray<Prefix>;
  readonly judged: ReadonlyMap<string, Judged>;
  /** `next`'s head the move read. */
  readonly next: string;
  /** What Forgejo answered when it refused the decision's push. */
  readonly refused?: string;
  /** The smallest red prefix: its entries, and its run's link and who each failing test points at, to print. */
  readonly red?: {
    readonly sha: string;
    readonly ids: ReadonlyArray<number>;
    readonly lines: ReadonlyArray<string>;
  };
}

/** The branches a probe's runs go on: next's tip's, the control (`Stack.probe.base`), and its tips'. */
const probeBranches = (probe: NonNullable<State["stacks"][number]["probe"]>): Array<string> =>
  [...(probe.base === undefined ? [] : [probe.base]), ...probe.tips].map((tip) =>
    probeBranch(tip, probe.at),
  );

/** Whether the search ended or the probe came from an obsolete timing check (`probed`'s arguments). */
const probeOver = (
  probe: NonNullable<State["stacks"][number]["probe"]>,
  runs: (tip: string) => ReturnType<typeof probeVerdict>,
  now: number,
  wanted: ReadonlyArray<string>,
  failedIn: (tip: string) => ReadonlyArray<string> | undefined,
): boolean =>
  probe.confirm === true || probed(probe, runs, now, wanted, failedIn)?.kind !== "going";

/** The labels the jobs of a `queue` run ask for (check.yml's plan job). */
const QUEUE_LABELS = ["queue", "windows-suite", "windows", "windows-screens"];

/**
 * `--status`'s line for a stack whose jobs wait for a runner while none of
 * them runs, as when the runners are off; undefined while one runs, or none
 * waits.  Forgejo's list names no run: a job of check.yml with a label of the
 * queue's is taken for the stack's, and a plan job, which other runs have on
 * those labels too, only while the stack's run is `going`.
 */
export const noRunnerLine = (jobs: ReadonlyArray<OpenJob>, going: boolean): string | undefined => {
  const own = jobs.filter(
    (j) =>
      (going ? /^(plan$|check \()/ : /^check \(/).test(j.name) &&
      j.runs_on?.some((l) => QUEUE_LABELS.includes(l)) === true,
  );
  const waiting = own.filter((j) => j.status === "waiting");
  if (waiting.length === 0 || own.some((j) => j.status === "running")) return undefined;
  // `check (2, windows packaged, package, ...)`: a matrix job's values, its own name the second.
  const name = (j: OpenJob) => /^check \(\d+, ([^,]+),/.exec(j.name)?.[1] ?? j.name;
  return `  none of home's jobs runs; waiting for a runner: ${waiting.map((j) => `${name(j)} (${j.runs_on?.join(", ")})`).join(", ")}`;
};

/**
 * Makes sure this clone has the commits the shared state names: every
 * waiting entry's, which a move replays (`haveCommits`' needed), and, as far
 * as Forgejo still serves them, those of the entries that left it and of the
 * stacks, which blame and --status read.  Another machine may have joined or
 * built any of them.  Without `wanted`, the waiting entries' alone.
 */
const haveStateCommits = (main: string, s: State, wanted = true): void => {
  const own = (e: Entry) => [
    e.base,
    e.vetted,
    ...(e.newer === undefined ? [] : [e.newer.base, e.newer.vetted]),
  ];
  haveCommits(
    main,
    s.entries.filter((e) => e.outcome === undefined).flatMap(own),
    wanted
      ? [
          ...s.entries.filter((e) => e.outcome !== undefined).flatMap(own),
          ...s.stacks.flatMap((st) => [st.sha, ...st.tips]),
          ...s.entries.flatMap((e) => (e.outcome?.kind === "ejected" ? [e.outcome.sha] : [])),
        ]
      : [],
  );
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
      // The ones a move needs only: the rest are fetched after the write.
      haveStateCommits(main, s, false);
      const now = d.now();
      const settled = settle(s, {
        now,
        alive: d.alive,
        onNext: (sha) => isAncestor(main, sha, next),
        alone: (e) => replay(next, e, main),
        holds: (ancestor, sha) => isAncestor(main, ancestor, sha),
      });
      let state = settled.state;
      const lines = [...settled.lines];
      const judged = new Map<string, Judged>();
      const failedOf = (sha: string) => state.stacks.find((st) => st.sha === sha)?.failed;
      const probeRunsOf = new Map<string, ReturnType<typeof probeVerdict>>();
      // The tests each failed run alone named, by the same key.
      const probeFailedOf = new Map<string, ReadonlyArray<string>>();
      /** Who last changed the files a probe found failing alone on next, and what landed last on it. */
      const whoNext = (file: string): string =>
        `${file
          .split("\n")
          .map((f) => `${f} (${lastChanged(main, next, f, now)})`)
          .join("; ")}; next's tip: ${lastChanged(main, next, ".", now)}`;
      /**
       * Whether `tip`, on queue, is no stack this queue pushed: none the
       * state holds, nor one its log of the last day says it pushed, as a
       * stack the state dropped once its entries left may still be running.
       */
      const foreign = (tip: string): boolean =>
        !state.stacks.some((st) => st.sha === tip) &&
        !history(main, now, 24 * 60 * 60_000).some((c) =>
          c.lines.some((l) => l.startsWith(`push ${short(tip)} to queue`)),
        );
      // Not a search left from before the queue opened for a group, when its red
      // stack, which may yet pass and land whole, holds an entry outside it.
      const searching = (current: (sha: string) => boolean) => {
        const found = searchOf(state, current);
        const outside = state.entries.some(
          (e) =>
            e.outcome === undefined && found?.red.ids.includes(e.id) === true && !takes(state, e),
        );
        return outside ? undefined : found;
      };
      const plan = async (): Promise<Planned> => {
        const ordered = stackOrder(state);
        const waiting = ordered.filter((e) => e.outcome === undefined);
        const skipped: Array<Entry> = [];
        // A red stack's search, while it lasts, is made of its suspects alone (`searchOf`).
        const search = searching((sha) => sha !== next && isAncestor(main, next, sha));
        const prefixes = stackOf(
          next,
          ordered,
          (onto, e) => replay(onto, e, main),
          (e) => isQueueCode(changedFiles(main, e), landCode(main, next)),
          {
            skipped,
            takes: (e) => takes(state, e),
            fits: (tip) =>
              Number(git(["rev-list", "--count", `${next}..${tip}`], main)) <= STACK_MOST,
            ...(search === undefined ? {} : { search }),
          },
        );
        for (const sha of [
          ...prefixes.map((p) => p.sha),
          ...(queueTip === undefined ? [] : [queueTip]),
        ])
          if (!judged.has(sha)) {
            const st = state.stacks.find((x) => x.sha === sha);
            const j = await judge(d, sha, st, {
              now,
              held: sha === queueTip,
              // `queue`'s tip may be another's push, which is home's to judge.
              ...(prefixes.some((p) => p.sha === sha) ? { decides: state.decides } : {}),
            });
            judged.set(sha, j);
            if (j.changed === undefined) continue;
            const { test } = j.changed;
            state = {
              ...state,
              stacks: state.stacks.map((x) => (x.sha === sha ? { ...x, test } : x)),
            };
            lines.push(...j.changed.lines);
          }
        // Each red prefix's run is recorded once, with who its failing tests
        // point at; so is the run of the stack `queue` holds when the order
        // changed under it, which no prefix is any more (`View.stale`).
        const held = state.stacks.find(
          (st) =>
            st.sha === queueTip && st.ids.length > 0 && !prefixes.some((p) => p.sha === st.sha),
        );
        for (const p of [...prefixes, ...(held === undefined ? [] : [held])]) {
          const j = judged.get(p.sha);
          const run = j?.run;
          if (j?.verdict !== "red" || run === undefined) continue;
          // Until a rerun shows, the newest run is the one already noted.
          const here = state.stacks.find((st) => st.sha === p.sha);
          const known = here?.failed;
          // A record an older land wrote has no run: it is the one run's, unless a rerun is recorded.
          if (
            known !== undefined &&
            (known.run === run.id || (known.run === undefined && here?.probe?.rerun === undefined))
          )
            continue;
          const failures = await j.failures();
          const red = { sha: p.sha, ids: p.ids, failures };
          const n = noteRed(
            state,
            p,
            { link: run.link, failures, run: run.id },
            explain(main, state, next, red, now).lines,
            (id, file) => {
              const e = state.entries.find((x) => x.id === id);
              try {
                return (
                  e === undefined ||
                  changedFiles(main, e).some((f) => reaches(treeAt(main, p.sha), file, f))
                );
              } catch {
                // Unknown, so it may: it stays in the search.
                return true;
              }
            },
          );
          state = n.state;
          lines.push(...n.lines);
        }
        // A red just noted that cleared entries starts its search on this move.
        if (search === undefined && searching((sha) => prefixes.some((p) => p.sha === sha)))
          return plan();
        // The runs of each probed red stack's tips, which its failing test ran alone on.
        const probeRuns = probeRunsOf;
        probeRuns.clear();
        probeFailedOf.clear();
        for (const p of prefixes) {
          if (judged.get(p.sha)?.verdict !== "red") continue;
          const probe = state.stacks.find((st) => st.sha === p.sha)?.probe;
          for (const tip of [
            ...(probe?.base === undefined ? [] : [probe.base]),
            ...(probe?.tips.filter((_, i) => probe.asked?.includes(i + 1) ?? true) ?? []),
          ]) {
            const key = `${tip} ${probe?.at}`;
            if (probeRuns.has(key)) continue;
            const runs = await d.forgejo.runs(tip);
            const said = probeVerdict(runs, tip, probe?.at ?? 0);
            probeRuns.set(key, said);
            const run = said === "failed" ? probeRun(runs, tip, probe?.at ?? 0) : undefined;
            if (run === undefined) continue;
            const failures = failuresOf(run, await d.forgejo.statuses(tip));
            // A record truncated to its status's size may lack the stack's
            // test: next's own and the whole stack's then name none for sure,
            // and a tip between names one more that no other run names.
            const named = failingTests(failures);
            const ends = tip === probe?.base || tip === probe?.tips.at(-1);
            probeFailedOf.set(key, !truncated(failures) ? named : ends ? [] : [...named, "…"]);
          }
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
          runningOf: (sha) => judged.get(sha)?.run?.running === true,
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
                .flatMap((e) => ownFiles(main, state, e));
              return (
                mayBeFlake(red.failures, changed) &&
                !explain(main, state, next, red, now).held.includes(entry.branch)
              );
            } catch {
              return false;
            }
          },
          ...(state.stopped?.held === true ? { held: state.stopped.why } : {}),
          ...(queueTip !== undefined && foreign(queueTip) ? { foreignTip: true as const } : {}),
          reds: leftReds(
            state,
            prefixes.map((p) => p.sha),
            (sha) => sha !== next && isAncestor(main, next, sha),
          ),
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
            const p =
              prefixes.find((x) => x.sha === sha) ?? state.stacks.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            if (red === undefined || red.ids.length < 2) return undefined;
            const { suspects, aloneFirst } = explain(main, state, next, red, now);
            const first = suspects.find(
              ({ id }) => red.ids.includes(id) && waiting.some((e) => e.id === id),
            );
            return first !== undefined && aloneFirst
              ? { ...first, aloneFirst: true as const }
              : first;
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
            // A run again for no verdict ran nothing alone on the tips.
            if (probe === undefined || probe.confirm === true || probe.noVerdict !== undefined) {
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
            const said = probed(
              probe,
              (tip) => probeRuns.get(`${tip} ${probe.at}`) ?? "none",
              now,
              // The stack's own record truncated may lack a test, so any failure counts as its.
              truncated(red.failures) ? [] : failingTests(red.failures),
              (tip) => probeFailedOf.get(`${tip} ${probe.at}`),
            );
            if (said?.kind === "more") {
              const start = searchStart(red.failures, state.stacks, sha);
              return start?.kind === "start" ? { ...start, counts: said.counts } : undefined;
            }
            if (said?.kind === "next")
              return { kind: "next", file: probe.file, who: whoNext(probe.file) };
            if (said?.kind === "found") {
              const id = foundBy(prefixes, said.count, search);
              return id === undefined ? undefined : { kind: "found", id, file: probe.file };
            }
            return said;
          },
          hung: (sha, files) => {
            const p = prefixes.find((x) => x.sha === sha);
            return p === undefined ? undefined : hungOn(main, state, p, files);
          },
          brokenOnNext: (sha) => {
            const p =
              prefixes.find((x) => x.sha === sha) ?? state.stacks.find((x) => x.sha === sha);
            const red = p === undefined ? undefined : redOf(p);
            return red === undefined ? undefined : explain(main, state, next, red, now).broken;
          },
          now,
        });
        // A stop ends the search: what it asks for, a fix landed --front, stacks as usual.
        if (action.kind === "stop" && search !== undefined) {
          const ended = endSearch(state, search.red.sha);
          state = ended.state;
          lines.push(...ended.lines);
          return plan();
        }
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
        const first =
          action.kind === "eject" && action.sha !== undefined
            ? state.stacks.find((st) => st.sha === action.sha)
            : prefixes[(action.kind === "eject" ? (action.count ?? 1) : 1) - 1];
        const link =
          first === undefined
            ? undefined
            : (judged.get(first.sha)?.run?.link ?? failedOf(first.sha)?.link);
        const entry = waiting.find(
          (e) => e.id === (action.kind === "eject" ? (action.id ?? first?.ids[0]) : first?.ids[0]),
        );
        if (first !== undefined && link !== undefined && entry !== undefined) {
          const failures = failedOf(first.sha)?.failures ?? [];
          ejection = {
            link,
            failures,
            flake:
              !(action.kind === "eject" && action.alone === true) &&
              mayBeFlake(failures, ownFiles(main, state, entry)) &&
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
      // A passed stack, every entry of it still waiting (a stack of none,
      // such as a run held by hand, leaves no entry behind), that this push
      // leaves behind: `stackOrder` keeps it first, so this says what broke
      // that, as a green run with no advance is never silent.
      const passedAside =
        action.kind === "push" &&
        queueTip !== undefined &&
        judged.get(queueTip)?.verdict === "passed" &&
        !prefixes.some((p) => p.sha === queueTip)
          ? state.stacks.find(
              (st) =>
                st.sha === queueTip &&
                st.ids.length > 0 &&
                st.ids.every((id) => waiting.some((e) => e.id === id)),
            )
          : undefined;
      if (passedAside !== undefined) {
        const named = (ids: ReadonlyArray<number>) =>
          ids.map((id) => state.entries.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");
        lines.push(
          `${short(queueTip)} (${named(passedAside.ids)}) passed on queue, but its entries no longer make a prefix of the waiting ones (${named(prefixes.at(-1)?.ids ?? [])}), so next doesn't move to it: ${judged.get(queueTip ?? "")?.run?.link ?? "its run"}`,
        );
      }
      const advanceTo = action.kind === "advance" ? prefixes[action.count - 1] : undefined;
      const linked = advanceTo?.sha ?? (action.kind === "wait" ? action.sha : undefined);
      const link = linked === undefined ? undefined : judged.get(linked)?.run?.link;
      const r = record(state, action, prefixes, now, {
        ...(link === undefined ? {} : { link }),
        ...(ejection === undefined ? {} : { ejection }),
      });
      const target =
        action.kind === "push" || action.kind === "dispatch" || action.kind === "advance"
          ? r.state.stacks.find((st) => st.sha === prefixes[action.count - 1]?.sha)
          : undefined;
      const written =
        target === undefined
          ? r.state
          : action.kind === "advance"
            ? landed(main, r.state, target, next, now)
            : {
                ...r.state,
                stacks: r.state.stacks.map((st) =>
                  st !== target || (action.kind === "dispatch" && st.test !== undefined)
                    ? st
                    : { ...st, test: begun(state.decides) },
                ),
              };
      return {
        state: written,
        lines: [...lines, ...r.lines],
        result: {
          action,
          prefixes,
          judged,
          next,
          queueTip,
          red: told,
          // The probes of red stacks whose runs ended: their branches go.
          ended: written.stacks.flatMap((st) =>
            st.probe !== undefined &&
            planned.prefixes.some((p) => p.sha === st.sha) &&
            probeOver(
              st.probe,
              (tip) => probeRunsOf.get(`${tip} ${st.probe?.at}`) ?? "none",
              now,
              failingTests(st.failed?.failures ?? []),
              (tip) => probeFailedOf.get(`${tip} ${st.probe?.at}`),
            )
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
  // What blame and --status read beyond the move's own commits, fetched after
  // the write, so fetching never holds a write open while other machines write.
  try {
    haveStateCommits(main, t.state);
  } catch {
    // Out of reach, or gone from Forgejo: the next move asks again.
  }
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
  const moved = {
    state: t.state,
    action,
    prefixes,
    judged,
    next,
    ...(red === undefined ? {} : { red }),
  };
  const tip = (count: number): string => prefixes[count - 1]?.sha ?? "";
  const stackAt = (sha: string | undefined) => t.state.stacks.find((st) => st.sha === sha);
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
    if (refused !== undefined) {
      const holder = await surely(() => remoteHeads(main, [QUEUE]).get(QUEUE));
      if (holder === queueTip)
        return { ...moved, refused: `Forgejo refused the push to queue: ${refused}` };
      // Another driver's push came first: no run of this stack is coming.
      if (holder !== undefined && holder !== tip(action.count))
        await surely(() =>
          transact(main, d.now, d.sleep, (s) => ({
            ...lostPush(s, tip(action.count), holder),
            result: undefined,
          })),
        );
    } else {
      const st = stackAt(tip(action.count));
      if (st !== undefined) await surely(() => start(d, st));
      d.trace?.("after starting its test");
    }
  } else if (action.kind === "dispatch" || action.kind === "rerun") {
    d.trace?.("before dispatching");
    const st = stackAt(tip(action.count));
    if (action.kind === "rerun" && st !== undefined) await surely(() => runAgain(d, st));
    else await surely(() => startHome(d.forgejo));
    d.trace?.("after dispatching");
  } else if (action.kind === "probe") {
    // Each tip on a branch of its own, the failing test dispatched on it.  A
    // tip that can't be started shows no run, which `probed` gives up on.
    const at = t.state.stacks.find((st) => st.sha === tip(action.count))?.probe?.at ?? 0;
    const tips = prefixes.filter((_, i) => action.counts.includes(i + 1)).map((p) => p.sha);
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
            runner: probeLabel(action.runner ?? "docker"),
            file: action.file,
            ...(action.runtime === undefined ? {} : { runtime: action.runtime }),
            ...(action.suite === true ? { like: "suite" } : {}),
          });
      } catch {
        // Nothing waits for a probe that did not start: the search halves.
      }
    }
  }
  // One a driver pushed and died before it asked, or that GitHub couldn't be
  // asked about: `queue` holds it still.
  const held = stackAt(queueTip);
  if (action.kind !== "push" && action.kind !== "advance" && held !== undefined)
    if (judged.get(held.sha)?.unasked === true) await askGitHub(d.github, held);
  if (ended.length > 0) endProbes(main, ended);
  return moved;
};

/** How long a landing's record is kept: longer than GitHub's `main` may stay behind `next`. */
const LANDINGS_MS = 90 * 24 * 60 * 60_000;

/** `s` with the record of `next`'s move from `from` to stack `st`'s tip (`State.landings`), once. */
const landed = (
  main: string,
  s: State,
  st: State["stacks"][number],
  from: string,
  now: number,
): State => {
  const known = (s.landings ?? []).filter((l) => now - l.at < LANDINGS_MS);
  if (known.some((l) => l.next === st.sha)) return s;
  const landing = landingOf(main, st, s.entries, { from, at: now, found: foundPrivate(st) });
  return { ...s, landings: [...known, landing] };
};

/**
 * Has GitHub's `main` follow `next`, and keeps what it said for `--status`,
 * unless it moved; whether to call again.  Nothing waits for it, and nothing
 * it meets stops the queue.
 */
const mainFollows = async (main: string, d: LandDeps): Promise<boolean> => {
  try {
    const r = await d.github.moveMain();
    const said = r.main === "moved" || r.main === "there" || r.main === "off" ? undefined : r.said;
    await transact(main, d.now, d.sleep, ({ mainSaid, ...s }) => ({
      state: said === undefined ? s : { ...s, mainSaid: said },
      lines: said === mainSaid ? [] : [`GitHub's main: ${r.said}`],
      result: undefined,
    }));
    return r.main === "later";
  } catch (e) {
    d.err(
      `GitHub's main didn't follow next: ${(e as Error).message.trim()}: the next landing tries again`,
    );
    return false;
  }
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

/**
 * How a waiting entry joined `--after` a branch whose newest entry left the
 * queue unlanded waits (queue/decide.ts, `leftParent`), with the command that
 * frees it; undefined for any other entry.
 */
const heldForParent = (entries: ReadonlyArray<Entry>, e: Entry): string | undefined => {
  const p = leftParent(entries, e);
  return p?.outcome === undefined
    ? undefined
    : `out of stacks until ${p.branch} joins again: ${p.branch}'s entry left the queue without landing (${p.outcome.kind}); pnpm land ${p.branch} lands it again`;
};

/** What a driver prints of a move; printed when it differs from the last. */
const describe = (m: Moved): string => {
  const waiting = m.state.entries.filter((e) => e.outcome === undefined);
  const branches = (p: Prefix | undefined) =>
    (p?.ids ?? []).map((id) => waiting.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");
  /** Entry `id`'s branch, whether it waits or has left: an ejection names one that just left. */
  const branchOf = (id: number) => m.state.entries.find((e) => e.id === id)?.branch ?? `#${id}`;
  const red = m.prefixes.findIndex((p) => m.judged.get(p.sha)?.verdict === "red") + 1;
  const searching =
    red > 1 ? `; ${short(m.prefixes[red - 1]?.sha)}, the first ${red}, failed: searching` : "";
  const a = m.action;
  const p = (count: number) => m.prefixes[count - 1];
  switch (a.kind) {
    case "idle":
      return `no entry waits`;
    case "advance":
      return `${short(p(a.count)?.sha)} (${branches(p(a.count))}) passed on queue: next moves to it`;
    case "eject":
      if (a.sha !== undefined) {
        const st = m.state.stacks.find((x) => x.sha === a.sha);
        const all = (st?.ids ?? []).map(branchOf).join(", ");
        const only = a.through === true ? "imports code that only" : "only";
        return `${short(a.sha)} (${all}) failed on queue in ${(a.blame ?? []).join(", ")}, which ${only} ${a.id === undefined ? "one branch" : branchOf(a.id)} changed; the queue's order changed since, but its commit is the same: ejecting it on blame`;
      }
      if (a.alone === true && a.blame !== undefined)
        return `${short(p(a.count ?? 1)?.sha)} (${branches(p(a.count ?? 1))}) failed on queue in ${a.blame.join(", ")}, whose failing test fails alone on the tip of ${waiting.find((e) => e.id === a.id)?.branch ?? "one branch"} and passes alone on the one before it: ejecting it on blame, with no search`;
      return a.blame === undefined
        ? `${short(p(1)?.sha)} (${branches(p(1))}) failed on queue: ejecting its first branch`
        : `${short(p(a.count ?? 1)?.sha)} (${branches(p(a.count ?? 1))}) failed on queue in ${a.blame.join(", ")}, which ${a.through === true ? "imports code that only" : "only"} ${waiting.find((e) => e.id === a.id)?.branch ?? "one branch"} changed: ejecting it on blame, with no search`;
    case "park":
      return `${short(p(1)?.sha)} (${branches(p(1))}) failed on queue in tests no branch of it changed: parking its first branch until next moves`;
    case "parked":
      return `waiting for next to move: ${waiting
        .filter((e) => e.parked !== undefined)
        .map((e) => e.branch)
        .join(", ")} parked after a red no branch caused`;
    case "push":
      return `testing ${short(p(a.count)?.sha)} (${branches(p(a.count))}) on queue${searching}`;
    case "probe":
      if (a.controlOnly === true)
        return `${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in ${fileList(a.file)}, which none of its entries changed: running it alone${a.runner === undefined ? "" : ` on ${a.runner}`} on next's tip first, to tell whether next itself is red before ejecting anyone for it`;
      return `${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in ${fileList(a.file)}: running it alone${a.runner === undefined ? "" : ` on ${a.runner}`} on ${a.counts.length} of its ${a.count} tips${a.base === undefined ? "" : " and on next's"}, to find the entry that breaks it${searching}`;
    case "rerun":
      if (a.unnamed === true)
        return `${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed with no failing test named (cut short, or its runners lost), which says nothing of any branch: ejecting no one and running it again, once`;
      return `${short(p(a.count)?.sha)} (${branches(p(a.count))}) failed in a test that passed alone on its own tip: no entry breaks it, so ejecting no one and running it again, once`;
    case "dispatch":
      return `no run of ${short(p(a.count)?.sha)} showed: dispatching check.yml on queue`;
    case "wait": {
      const run = m.judged.get(a.sha)?.run;
      const pr = m.prefixes.find((x) => x.sha === a.sha);
      const what = pr === undefined ? "" : ` (${branches(pr)})`;
      if (a.probing === true)
        return `waiting for the failing test of ${short(a.sha)}${what}, run alone on its tips and on next's${searching}`;
      return `waiting for the run of ${short(a.sha)}${what} on queue${run === undefined ? "" : `: ${run.link}`}${searching}`;
    }
    case "stop":
      return `the queue stopped: ${a.why}`;
    case "held":
      return `the queue is held: ${a.why}`;
  }
};

/**
 * A driver's moves of the queue, one after another, until no entry waits
 * (exit 0), waiting out a held queue; or until it can't go on: 2 for a
 * stopped queue (a person must act) or Forgejo out of reach 30 minutes, 5
 * for a push Forgejo refused, 3 for a state of another version.  Moves that break (`Broken`) are settled by `settleBroken`, so
 * neither one entry that breaks every move nor an error that is no entry's
 * holds the queue up or empties it.  `each` is told
 * of every move, and true from it ends the moves (exit 0); a throw from it
 * is said and the driver goes on.
 */
const follow = async (main: string, d: LandDeps, each: (m: Moved) => boolean): Promise<number> => {
  const stays =
    "the waiting entries stay in the queue: the next pnpm land command starts a driver again";
  const leave = (code: number, why: string): number => {
    d.err(`${why}: ${stays}`);
    return code;
  };
  const outage = outageClock(d.now);
  let said = "";
  let last = "";
  let brokeWith: Strikes | undefined;
  const told = new Set<string>();
  // Whether GitHub's `main` is still to follow: before the next stack starts,
  // so that its public copy needn't hold what landed.
  let mainBehind = false;
  for (;;) {
    let m: Moved;
    try {
      if (mainBehind) mainBehind = await mainFollows(main, d);
      m = await moveOnce(main, d);
      if (m.action.kind === "advance" && m.refused === undefined) mainBehind = true;
      if (outage.down()) d.out("Forgejo answers again");
      outage.answered();
      brokeWith = undefined;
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
        await d.sleep(d.pollMs);
        continue;
      }
      if (e instanceof Refused) return leave(NO_VERDICT, `no verdict: ${e.message}`);
      if (e instanceof VersionMismatch) {
        d.err(`refused: ${e.message}`);
        return REFUSED;
      }
      if (!(e instanceof Broken)) throw e;
      if (errorKind(e.message) !== brokeWith?.kind)
        d.err(`a move of the queue broke: ${e.message}`);
      brokeWith = await settleBroken(main, d, e.message, brokeWith);
      await d.sleep(d.pollMs);
      continue;
    }
    try {
      if (each(m)) return LANDED;
    } catch (e) {
      d.err(`after a move: ${(e as Error).message.trim()}: the driver goes on`);
    }
    if (m.refused !== undefined) return leave(PUSH_REFUSED, m.refused);
    // A red run is told once.
    if (m.red !== undefined && !told.has(m.red.sha)) {
      told.add(m.red.sha);
      for (const l of m.red.lines) d.out(l);
    }
    if (m.action.kind === "idle") {
      const held = m.state.entries.flatMap((e) => {
        const why = e.outcome === undefined ? heldForParent(m.state.entries, e) : undefined;
        return why === undefined ? [] : [`${e.branch} is ${why}`];
      });
      d.out(
        m.state.stopped?.held === true
          ? `the group the queue was opened for has left it, so it is held again: ${m.state.stopped.why}`
          : held.length === 0
            ? "no entry waits in the queue"
            : `no entry the queue can stack waits: ${held.join("; ")}`,
      );
      return LANDED;
    }
    if (m.action.kind === "stop") {
      d.err(
        `the queue stopped: ${m.action.why}: ${stays}; pnpm land --status shows it, and while it is stopped pnpm land --withdraw <branch> takes a branch known to cause it out of its stack`,
      );
      return NO_VERDICT;
    }
    const line = describe(m);
    if (line !== said) d.out(line);
    said = line;
    // A `next` move or an ejection changes what the next move sees at once;
    // the same one again means it didn't take, and waits like the rest.
    const key = `${m.action.kind} ${m.action.kind === "advance" ? (m.prefixes[m.action.count - 1]?.sha ?? "") : (m.prefixes[0]?.sha ?? "")}`;
    if (
      (m.action.kind !== "advance" && m.action.kind !== "eject" && m.action.kind !== "park") ||
      key === last
    ) {
      // Only a run's end is told of, so any other wait stays as it is.
      const forRun = m.action.kind === "wait" && key === last;
      await (d.rest?.(d.pollMs, forRun ? TOLD_POLL_MS : d.pollMs) ?? d.sleep(d.pollMs));
    }
    last = key;
  }
};

/** How many moves in a row, with the same entry first in line, break with the same error before the driver withdraws that entry. */
const BROKEN_MOVES = 3;

/** How many moves in a row, whatever their errors, break before the driver holds the queue. */
const BROKEN_ANY = 5;

/**
 * `why` with what changes from one try to the next blanked: absolute paths,
 * hex runs of 7 or more characters, such as a sha, and numbers, such as a
 * pid; so the same failure counts as the same error each time.
 */
const errorKind = (why: string): string =>
  why
    .replace(/(?<![\w.])(?:[A-Za-z]:)?[\\/][^\s'"():]+/g, "<path>")
    .replace(/\b[0-9a-f]{7,}\b/gi, "<hex>")
    .replace(/\d+/g, "<n>");

/**
 * The moves in a row that broke: `inRow` of them whatever their errors, the
 * last `count` with the same error (`kind`, by `errorKind`) and entry
 * `first` first in line.
 */
interface Strikes {
  readonly kind: string;
  readonly first: number;
  readonly count: number;
  readonly inRow: number;
}

/**
 * After a move broke with `why`, `before` being the moves before it that
 * broke in a row: returns those moves with this one.  The error is the
 * entry first in line's once `BROKEN_MOVES` moves broke with it first, and
 * withdraws it; when a stack holds that entry, or the error is no entry's
 * because it outlasted a change of the entry first in line (a withdrawal
 * that didn't clear it included), it holds the queue with `why` instead, and
 * `--go` lets it move again.  `BROKEN_ANY` moves in a row that break, their
 * errors differing, hold it too.  A held queue counts nothing.  A write that
 * fails is said; the next move tries again.
 */
const settleBroken = async (
  main: string,
  d: LandDeps,
  why: string,
  before: Strikes | undefined,
): Promise<Strikes | undefined> => {
  const held = "so the queue is held until a person fixes it and runs pnpm land --go";
  try {
    const t = await transact(
      main,
      d.now,
      d.sleep,
      (s): Change<{ readonly said: string; readonly strikes: Strikes | undefined }> => {
        const first = lineup(s)[0];
        if (first === undefined || s.stopped?.held === true)
          return { state: s, lines: [], result: { said: "", strikes: undefined } };
        const kind = errorKind(why);
        const again = before?.kind === kind;
        if (again && before.first !== first.id)
          return {
            ...hold(
              s,
              `moves of the queue keep breaking whichever entry is first in line, so no entry is withdrawn for it: ${why}`,
              d.now(),
            ),
            result: {
              said: `the error outlasted a change of the entry first in line, so it is no entry's, ${held}`,
              strikes: undefined,
            },
          };
        const strikes = {
          kind,
          first: first.id,
          count: again ? before.count + 1 : 1,
          inRow: (before?.inRow ?? 0) + 1,
        };
        if (strikes.count < BROKEN_MOVES && strikes.inRow >= BROKEN_ANY)
          return {
            ...hold(
              s,
              `moves of the queue broke ${BROKEN_ANY} times in a row, with errors that differ, the last: ${why}`,
              d.now(),
            ),
            result: { said: `no one error repeats, ${held}`, strikes: undefined },
          };
        if (strikes.count < BROKEN_MOVES)
          return { state: s, lines: [], result: { said: "", strikes } };
        if (!staked(s, first.id))
          return {
            ...withdrawUnstaked(s, first.id, d.now(), "broken", why),
            result: {
              said: `${first.branch}'s entry is withdrawn, so it can't hold up the queue: land it again once that is fixed`,
              strikes,
            },
          };
        return {
          ...hold(
            s,
            `moves of the queue keep breaking, and ${first.branch}, first in line, is in a stack: ${why}`,
            d.now(),
          ),
          result: { said: `${first.branch}'s entry is in a stack, ${held}`, strikes: undefined },
        };
      },
    );
    if (t.written) {
      d.trace?.("wrote the state: settled a broken move");
      d.err(t.result.said);
    }
    return t.result.strikes;
  } catch (e) {
    d.err(`settling the broken move failed: ${(e as Error).message.trim()}`);
    return before;
  }
};

/** What finishing a landing needs to know of the branch. */
interface Finishing {
  readonly branch: string;
  /** The branch's worktree; "" when it has none. */
  readonly folder: string;
  readonly main: string;
  readonly keep: boolean;
  /** False when the branch is gone already, or no clean-up is wanted: step 4 has nothing to do. */
  readonly clean?: false;
}

/**
 * The exit code for how `e` left the queue, after step 4 for a landed one,
 * whose branch is judged against the commit that joined (`e.vetted`), not
 * against a newer one the caller may hold.
 */
const finish = (e: Entry, f: Finishing, d: LandDeps): number => {
  const o = e.outcome;
  switch (o?.kind) {
    case "landed":
      d.out(`next has ${f.branch} in ${short(o.next)}`);
      if (f.clean !== false) cleanUp(f, e.vetted, o.tip, d);
      d.out(`landed ${o.tip}: ${o.link}`);
      return LANDED;
    case "on-next":
      d.out(`${f.branch}'s changes were already on next: nothing to land`);
      if (f.clean !== false) cleanUp(f, e.vetted, undefined, d);
      return LANDED;
    case "conflict":
      d.err(
        `${f.branch} conflicts with next in ${o.files.join(", ")}: rebase it on forgejo/next, push it and land it again; it is as it was`,
      );
      return CONFLICT;
    case "ejected":
      if (o.rewritten !== undefined) {
        d.err(`ejected: ${rebaseOn(f.branch, o.rewritten)}`);
        return EJECTED;
      }
      d.err(
        o.blame === undefined
          ? `ejected: the stack ${short(o.sha)}, with ${f.branch} first, failed: ${o.link}`
          : o.alone === true
            ? `ejected: the stack ${short(o.sha)} failed in ${o.blame.join(", ")}, whose failing test fails alone on ${f.branch}'s tip and passes alone on the tip before it: ${o.link}`
            : `ejected on blame, with no search: the stack ${short(o.sha)} ${redIn(o.failures, o.blame)}, and ${f.branch} is the only branch of that stack whose changes ${o.through === true ? `${o.blame.length === 1 ? "it imports" : "they import"}, directly or through other files` : `touch ${o.blame.length === 1 ? "it" : "them"}`}: ${o.link}`,
      );
      for (const line of o.failures.length > 0
        ? o.failures
        : ["no job recorded its failures: read the run's log"])
        d.err(line);
      {
        // Whether the branch touched each failing file tells a flake from a
        // break, so no one reruns a stack to find out.
        const touched = new Set(ownFiles(f.main, readState(f.main).state, e));
        for (const file of failingFiles(o.failures))
          d.err(
            `  ${file}: ${touched.has(file) ? `${f.branch} changes it` : `${f.branch} changes none of it`}`,
          );
      }
      if (!ownEjection(o))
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
      if (o.by === "check") {
        d.err(
          `${f.branch}'s entry left the queue: its real-tool tests failed${o.why === undefined ? "" : `: ${o.why}`}: fix them, push and land it again`,
        );
        return REFUSED;
      }
      d.err(
        o.by === "broken"
          ? `${f.branch}'s entry was withdrawn because its moves of the queue kept breaking${o.why === undefined ? "" : `: ${o.why}`}: land it again once that is fixed`
          : `${f.branch}'s entry was withdrawn (land --withdraw): land it again to rejoin`,
      );
      return NO_VERDICT;
    case undefined:
      return NO_VERDICT;
  }
};

/**
 * Removes the worktree `folder` unless a process runs from it, as step 4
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
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
  try {
    haveStateCommits(main, state);
  } catch {
    // Out of reach: what it shows of a red stack's blame may be short.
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
      return await judge(
        d,
        sha,
        state.stacks.find((st) => st.sha === sha),
        { now: d.now(), held: heads === undefined || heads.get(QUEUE) === sha },
      );
    } catch {
      return undefined;
    }
  };
  const head = (b: string) =>
    heads === undefined ? "unknown" : heads.has(b) ? short(heads.get(b)) : "none";
  d.out(`next ${head("next")}, queue ${head(QUEUE)}`);
  const waiting = lineup(state);
  const ids = new Set(waiting.map((e) => e.id));
  const branches = (list: ReadonlyArray<number>) =>
    list.map((id) => state.entries.find((e) => e.id === id)?.branch ?? `#${id}`).join(", ");
  const asked = askedFirst(main, d.now(), waiting);
  const next = heads?.get("next");
  // An entry whose commits can't be read here is not marked.
  const queueCode = (e: Entry): boolean => {
    try {
      return isQueueCode(
        changedFiles(main, e),
        landCode(main, next ?? "refs/remotes/forgejo/next"),
      );
    } catch {
      return false;
    }
  };
  if (waiting.length === 0) d.out("no entry waits");
  else {
    d.out("waiting:");
    waiting.forEach((e, i) =>
      d.out(
        `  ${i + 1}. ${e.branch} ${short(e.vetted)}${e.newer === undefined ? "" : ` (then ${short(e.newer.vetted)})`}, joined ${clock(e.joined)}${e.front === true ? `, front, asked by ${asked.get(e.branch) ?? "an earlier land"}: goes first once no stack's run is under way and no red stack is being searched` : ""}${e.tools === undefined ? "" : e.tools === "passed" ? ", real-tool tests passed" : ", real-tool tests gave no verdict"}${e.after === undefined ? "" : `, after ${e.after}`}${e.notPublic === undefined ? "" : `, not public yet: ${e.notPublic}`}${((h) => (h === undefined ? "" : `, ${h}`))(heldForParent(state.entries, e))}${e.parked === undefined ? "" : `, parked since ${clock(e.parked.at)} until next moves: ${short(e.parked.sha)} failed in ${e.parked.files.join(", ")}, which no branch of its stack changed`}${queueCode(e) ? ", queue code" : ""}`,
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
  /** Who each failing test of red stack `st` points at, a line each, when `next` is known. */
  const pointed = async (st: (typeof state.stacks)[number], j: Judged | undefined) => {
    if (next === undefined) return;
    const failures =
      st.failed?.failures ??
      (j?.run === undefined ? undefined : await j.failures().catch(() => undefined));
    if (failures === undefined) return;
    for (const l of explain(main, state, next, { sha: st.sha, ids: st.ids, failures }, d.now())
      .lines)
      d.out(l);
    for (const l of clearedLines(state, st)) d.out(l);
  };
  const queued = state.stacks.filter((st) => st.ids.some((id) => ids.has(id)));
  // The stack queue holds, while an entry of it waits: once it landed, none
  // is in flight, not the red stack it replaced.  The one last pushed
  // while queue's commit is unknown.
  let last: (typeof queued)[number] | undefined;
  for (const st of queued)
    if (st.pushed !== undefined && (last?.pushed ?? -1) <= st.pushed) last = st;
  const onQueue = heads?.get(QUEUE);
  const inFlight =
    heads === undefined ? last : queued.find((st) => st.sha === onQueue && st.pushed !== undefined);
  if (inFlight !== undefined) {
    const j = await judged(inFlight.sha);
    const word = j === undefined ? "unknown" : j.verdict === "none" ? "no run yet" : j.verdict;
    d.out(
      `in flight: ${short(inFlight.sha)} (${branches(inFlight.ids)}) on queue: ${word}${j?.run === undefined ? "" : ` ${j.run.link}`}`,
    );
    if (j?.sides !== undefined) d.out(`  ${j.sides}`);
    if (j?.verdict === "going" || j?.verdict === "red") {
      const stuck = noRunnerLine(await d.forgejo.openJobs().catch(() => []), j.verdict === "going");
      if (stuck !== undefined) d.out(stuck);
    }
    if (j?.verdict === "red") await pointed(inFlight, j);
  }
  for (const st of queued) {
    if (st === inFlight) continue;
    const j = await judged(st.sha);
    if (j?.verdict === "red") {
      d.out(`red: ${short(st.sha)} (${branches(st.ids)}): ${j.run?.link ?? ""}`);
      await pointed(st, j);
    }
  }
  if (state.stopped !== undefined)
    d.out(
      state.stopped.held === true
        ? `held: ${state.stopped.why}; pnpm land --go moves it again`
        : `stopped: ${state.stopped.why}`,
    );
  if (state.decides === "github") d.out("GitHub decides the stacks pushed from now on");
  if (state.mainHeld !== undefined)
    d.out(
      `GitHub's main is held since ${clock(state.mainHeld.at)}: ${state.mainHeld.why}; pnpm land --main go lets it follow next again`,
    );
  else if (state.mainSaid !== undefined) d.out(`GitHub's main: ${state.mainSaid}`);
  if (state.group !== undefined)
    d.out(
      `open for: ${branches(state.group.ids.filter((id) => ids.has(id)))}; the queue is held again once they have left it: ${state.group.why}`,
    );
  if (state.drivers.length === 0) d.out("drivers: none recorded");
  else {
    d.out("drivers:");
    // Only its own machine can look at a driver's process, and forgets it once gone:
    // one switched off would have its drivers "running" here for good.
    const heard = new Set(history(main, d.now(), 24 * 60 * 60_000).map((c) => c.host));
    const silent = new Map<string, number>();
    for (const c of state.drivers) {
      const host = c.host ?? HOST;
      if (!ofThisMachine(c) && !heard.has(host)) silent.set(host, (silent.get(host) ?? 0) + 1);
      else
        d.out(
          `  ${host} pid ${c.pid}, started ${c.start ?? "at an unknown time"}: ${d.alive(c) ? "running" : "gone"}`,
        );
    }
    for (const [host, n] of silent)
      d.out(`  ${host}: ${n} recorded, but it wrote nothing here for a day`);
  }
  d.out(drivenLine(ensureDriven(main, d)));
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
    d.out("failed join checks, last day:");
    for (const r of refusals)
      d.out(
        `  ${r.branches.length >= 2 ? "triage today: " : ""}${r.test}: ${r.branches.length} branch${r.branches.length === 1 ? "" : "es"} (${r.branches.join(", ")})`,
      );
  }
  if (state.decides === "github")
    d.out("slow tests below: from home's runs alone, so none of a stack GitHub decides");
  if (next !== undefined) for (const l of await headroomOn(main, next, d)) d.out(l);
  if (next !== undefined) for (const l of await slowForGood(main, next, d)) d.out(l);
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
 * The tests past `SHARE` of their budget in `FAILING_RUNS` or more of their
 * job's latest `RECENT_RUNS` queue runs, for each job the run that passed
 * `next`'s tip recorded headroom for. These tests fail no run,
 * and each is an item for whoever last changed its file.
 * Not one that no run saw past it since its file last changed on next:
 * that change may have split, renamed or sped it up.
 * Each is named from those runs' headroom statuses, the most often slow
 * first, with that person; none when Forgejo can't say.
 */
const slowForGood = async (
  main: string,
  next: string,
  d: LandDeps,
): Promise<ReadonlyArray<string>> => {
  const read = cachedStatuses(d);
  const slow: Array<{ line: string; times: number }> = [];
  const count = async (job: string, recent: ReadonlyArray<Seen>) => {
    const named = new Map<string, string>();
    for (const r of recent)
      for (const s of await read(r.commit))
        if (jobOfHeadroom(s.context) === job)
          for (const l of s.description.split("\n")) {
            const f = readFlagged(l);
            if (f !== undefined) named.set(f.test, f.file);
          }
    for (const [test, file] of named) {
      // A test from a branch that never landed may have no file on next.
      if (!gitOk(["cat-file", "-e", `${next}:${file}`], main)) continue;
      const seen = recent.filter((r) => r.keys.has(seenKey(test)));
      // Left out until a run that holds its file's last change sees it slow,
      // as that change may have split, renamed or sped it up: an old name
      // never comes back.  Once one does, every run that saw it counts.
      const change = git(["log", "-1", "--format=%H", next, "--", file], main).trim();
      if (!seen.some((r) => holds(main, r.commit, change))) continue;
      const times = seen.length;
      if (times >= FAILING_RUNS)
        slow.push({
          times,
          line: `  ${test} (${job}): past ${SHARE * 100}% in ${times} of its job's last ${recent.length} queue runs; ${lastChanged(main, next, file, d.now())}`,
        });
    }
  };
  try {
    const jobs = new Set(
      (await read(next)).flatMap((s) => {
        const job = jobOfHeadroom(s.context);
        return job === undefined ? [] : [job];
      }),
    );
    for (const job of jobs)
      await count(
        job,
        await recentSeen(
          job,
          { queueRuns: (page) => d.forgejo.queueRuns(page), statuses: read },
          { count: RECENT_RUNS, failed: () => {} },
        ),
      );
  } catch {
    return [];
  }
  if (slow.length === 0) return [];
  return [
    `slow for good: tests past ${SHARE * 100}% of their budget in ${FAILING_RUNS} or more of their job's last ${RECENT_RUNS} queue runs, which fails no run; each is an item for its owner, due in 3 days (CONTRIBUTING.md, Tests):`,
    ...slow
      .toSorted((a, b) => b.times - a.times || a.line.localeCompare(b.line))
      .map((n) => n.line),
  ];
};

/**
 * Whether commit `run`, a run's, holds commit `change`; true when this
 * checkout lacks `run`, so a run it can't place still counts.
 */
const holds = (main: string, run: string, change: string): boolean =>
  change === "" ||
  !gitOk(["cat-file", "-e", `${run}^{commit}`], main) ||
  gitOk(["merge-base", "--is-ancestor", change, run], main);

/** `d.forgejo.statuses`, each commit's asked once per status. */
const cachedStatuses = (d: LandDeps) => {
  const statuses = new Map<string, ReturnType<typeof d.forgejo.statuses>>();
  return (sha: string) => {
    const known = statuses.get(sha) ?? d.forgejo.statuses(sha);
    statuses.set(sha, known);
    return known;
  };
};

/**
 * The tests past `SHARE` of their budget in the queue run that passed
 * `next`'s tip, whose commit carries its statuses, the worst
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
      const share = f.ms / f.budget;
      const was = worst.get(f.test);
      if (was === undefined || share > was.share)
        worst.set(f.test, { line: line.trim(), job, share, file: f.file });
    }
  }
  if (worst.size === 0 && late.size === 0 && unread.length === 0) return [];
  return [
    `headroom: tests past ${SHARE * 100}% of their budget, and slow files that start late, in the queue run of next's tip:`,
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
    if (e instanceof OutOfReach) {
      d.err(`refused: ${UNREACHABLE_STATE}: ${e.message}`);
      return REFUSED;
    }
    throw e;
  }
};

/** `land --group [<branch>]`: opens a held queue for one group (queue/decide.ts, `openGroup`). */
export const groupQueue = (cwd: string, branch: string | undefined, d: LandDeps): Promise<number> =>
  onState(d, async () => {
    const t = await transact(mainOf(cwd), d.now, d.sleep, (s) => {
      const r = openGroup(s, branch);
      return { ...r, result: r };
    });
    if (t.result.refused !== undefined) {
      d.err(`refused: ${t.result.refused}`);
      return REFUSED;
    }
    for (const l of t.result.lines) d.out(l);
    return LANDED;
  });

/** `land --decides <side>`. */
const decides = (cwd: string, side: Side, d: LandDeps): Promise<number> =>
  onState(d, async () => {
    const said =
      side === "github"
        ? "GitHub decides the stacks pushed from now on; home runs and decides only one GitHub won't judge"
        : "home decides the stacks pushed from now on; GitHub tests them too";
    await transact(mainOf(cwd), d.now, d.sleep, ({ decides: was, ...s }) => ({
      state: side === "home" ? s : { ...s, decides: side },
      lines: side === (was ?? "home") ? [] : [said],
      result: undefined,
    }));
    d.out(said);
    return LANDED;
  });

/** `land --main hold <why>` with `why`, `land --main go` without. */
const holdMain = (cwd: string, why: string | undefined, d: LandDeps): Promise<number> =>
  onState(d, async () => {
    await transact(mainOf(cwd), d.now, d.sleep, ({ mainHeld: was, ...s }) => ({
      state: why === undefined ? s : { ...s, mainHeld: { at: d.now(), why } },
      lines:
        why === was?.why
          ? []
          : [why === undefined ? "GitHub's main follows next again" : `GitHub's main held: ${why}`],
      result: undefined,
    }));
    d.out(
      why === undefined
        ? "GitHub's main is held no longer: it follows with the next landing"
        : `GitHub's main is held: ${why}; pnpm land --main go lets it follow next again`,
    );
    return LANDED;
  });

/** `land --stop <why>` with `why`, `land --go` without. */
export const holdQueue = (cwd: string, why: string | undefined, d: LandDeps): Promise<number> =>
  onState(d, async () => {
    const t = await transact(mainOf(cwd), d.now, d.sleep, (s) => ({
      ...(why === undefined ? go(s) : hold(ungrouped(s), `by hand: ${why}`, d.now())),
      result: undefined,
    }));
    d.out(
      t.state.stopped?.held === true
        ? `the queue is held: ${t.state.stopped.why}; pnpm land --go moves it again`
        : t.state.group === undefined
          ? "the queue isn't held"
          : "the queue goes on with the group it was opened for; pnpm land --go again opens it to every branch",
    );
    return LANDED;
  });

/** `call`, a command that only writes the state: refuses (3) when the state is another version's or out of reach. */
const onState = async (d: LandDeps, call: () => Promise<number>): Promise<number> => {
  try {
    return await call();
  } catch (e) {
    if (e instanceof VersionMismatch) {
      d.err(`refused: ${e.message}`);
      return REFUSED;
    }
    if (e instanceof OutOfReach) {
      d.err(`refused: ${UNREACHABLE_STATE}: ${e.message}`);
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
    tree = git([...driverArgs(next), "merge-tree", "--write-tree", next, local], main)
      .trim()
      .split("\n")[0]!;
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

// The tests of vitest.config.ts's own lists, which a deleted or renamed test file breaks.
const CONFIG_TESTS = ["scripts/slowest-first.test.ts", "scripts/headroom.test.ts"];

// Why a check was skipped for a branch the join puts into a stack alone.
const IDLE = "the queue was idle";
/**
 * How long before a landing stops following its real-tool check gives up:
 * time for a red's rerun on next's tree, which gives up `VERDICT_WRITE_MS`
 * before the end, so the verdict reaches the queue before the landing ends.
 */
const CHECK_MARGIN_MS = 15 * 60_000;
/** How long before a landing stops following a red's rerun on next gives up: time to write the verdict. */
const VERDICT_WRITE_MS = 2 * 60_000;

/** `--front` on a pinned entry (queue/decide.ts, `pinned`), which it can't move. */
class FrontStaked extends Error {}

/** The `Reviewed:` trailers of the commits `base..tip` of the checkout `folder`. */
export const reviewTrailers = (folder: string, base: string, tip: string): ReadonlyArray<string> =>
  git(["log", "--format=%(trailers:key=Reviewed,valueonly,unfold)", `${base}..${tip}`], folder)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");

/** Runs this checkout's removed-test guard on `branch` from `folder`, as `pnpm tests-removed` does. */
export const removedTestGuard = (
  folder: string,
  branch: string,
  base?: string,
): { ok: boolean; text: string } => {
  const r = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "tests-removed.ts"),
      "--branch",
      branch,
      ...(base === undefined ? [] : ["--base", base]),
    ],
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

/** Why a command that only changes the queue's state refuses while Forgejo, its home, is out of reach. */
const UNREACHABLE_STATE =
  "Forgejo, which holds the landing queue's state, is out of reach, so nothing changed: run it again once Forgejo answers";

const USAGE =
  "usage: pnpm land <branch> [--keep] [--front | --after <parent>] [--closes <item>]... [--unreviewed <why>] [--tested <where>] [--link <url and why>]... [--not-public <why> | --public] [--hold] | pnpm land --verdict <branch> | pnpm land --wait <branch> | pnpm land --status | pnpm land | pnpm land --withdraw <branch> | pnpm land --stop <why> | pnpm land --go | pnpm land --group [<branch>] | pnpm land --decides github|home | pnpm land --main hold <why> | pnpm land --main go | pnpm land --help";

/** A command of the header's usage, as `parseCommand` reads it from the arguments. */
export type Command =
  | { readonly kind: "help" }
  /** Arguments the usage doesn't allow, `message` saying why. */
  | { readonly kind: "usage"; readonly message: string }
  | { readonly kind: "land"; readonly branch: string; readonly opts: Parameters<typeof land>[1] }
  /** `--drive`: the driver itself, which `ensureDriven` starts. */
  | { readonly kind: "drive" }
  /** `pnpm land` with no branch, and `--resume-gone`. */
  | { readonly kind: "ensure" }
  | { readonly kind: "status" }
  | { readonly kind: "verdict"; readonly branch: string }
  | { readonly kind: "wait"; readonly branch: string }
  | { readonly kind: "withdraw"; readonly branch: string }
  | { readonly kind: "hold"; readonly stop: string | undefined }
  | { readonly kind: "group"; readonly branch: string | undefined }
  | { readonly kind: "decides"; readonly side: Side }
  | { readonly kind: "main"; readonly why: string | undefined };

/** The command `args` names; `usage` for arguments the header's usage doesn't allow. */
const parseCommand = (args: ReadonlyArray<string>): Command => {
  try {
    return parsed(args);
  } catch (e) {
    return { kind: "usage", message: (e as Error).message };
  }
};

/** `--decides <side>` and `--main hold <why>`, `--main go`, each a command of its own. */
const sideCommand = (args: ReadonlyArray<string>): Command => {
  const [option, what, why, ...rest] = args;
  if (option === "--decides" && (what === "github" || what === "home") && why === undefined)
    return { kind: "decides", side: what };
  if (option === "--main" && what === "go" && why === undefined)
    return { kind: "main", why: undefined };
  if (option === "--main" && what === "hold" && why !== undefined && why.trim() !== "")
    if (rest.length === 0) return { kind: "main", why };
  throw new Error(USAGE);
};

/** The link and the reason of a `--link`. */
const answered = (said: string): { readonly link: string; readonly why: string } => {
  const m = /^(https?:\/\/\S+)\s+(\S.*)$/s.exec(said.trim());
  if (m === null) throw new Error(`--link takes "<url> <why it may be public>"\n${USAGE}`);
  return { link: m[1] ?? "", why: m[2] ?? "" };
};

const parsed = (args: ReadonlyArray<string>): Command => {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: "boolean", short: "h", default: false },
      keep: { type: "boolean", default: false },
      front: { type: "boolean", default: false },
      after: { type: "string" },
      closes: { type: "string", multiple: true },
      unreviewed: { type: "string" },
      tested: { type: "string" },
      link: { type: "string", multiple: true },
      "not-public": { type: "string" },
      public: { type: "boolean", default: false },
      decides: { type: "string" },
      main: { type: "string" },
      status: { type: "boolean", default: false },
      withdraw: { type: "boolean", default: false },
      wait: { type: "boolean", default: false },
      verdict: { type: "boolean", default: false },
      hold: { type: "boolean", default: false },
      drive: { type: "boolean", default: false },
      "resume-gone": { type: "boolean", default: false },
      stop: { type: "string" },
      go: { type: "boolean", default: false },
      group: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  if (values.main !== undefined || values.decides !== undefined) return sideCommand(args);
  const [branch] = positionals;
  const resumeGone = values["resume-gone"];
  const holding = values.stop !== undefined || values.go;
  const alone = [
    values.status,
    values.withdraw,
    values.wait,
    values.verdict,
    values.drive,
    resumeGone,
    values.stop !== undefined,
    values.go,
    values.group,
  ].filter(Boolean).length;
  if (values.stop !== undefined && values.stop.trim() === "")
    throw new Error(`--stop takes why the queue is held, which every caller prints\n${USAGE}`);
  const closes = values.closes ?? [];
  if (
    closes.some((c) => !/^[^\s,;]+$/.test(c)) ||
    ((branch === undefined || alone > 0) && closes.length > 0)
  )
    throw new Error(
      `--closes takes one item a time, with no space, comma or semicolon, and only with a branch to land\n${USAGE}`,
    );
  const links = (values.link ?? []).map(answered);
  const notPublic = values["not-public"];
  if (
    ((links.length > 0 || notPublic !== undefined || values.public) &&
      (branch === undefined || alone > 0)) ||
    notPublic?.trim() === "" ||
    (notPublic !== undefined && values.public)
  )
    throw new Error(
      `--link, --not-public <why> and --public go only with a branch to land, and only one of the last two\n${USAGE}`,
    );
  if (
    values.tested !== undefined &&
    (values.tested.trim() === "" || branch === undefined || alone > 0)
  )
    throw new Error(
      `--tested takes where the branch's real-tool tests passed, and only with a branch to land\n${USAGE}`,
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
    ((values.status || resumeGone || holding || values.drive) &&
      (branch !== undefined || values.keep || values.front || values.after !== undefined)) ||
    ((values.withdraw || values.wait || values.verdict) &&
      (branch === undefined || values.keep || values.front || values.after !== undefined)) ||
    (values.group && (values.keep || values.front || values.after !== undefined)) ||
    (values.hold && (branch === undefined || alone > 0)) ||
    (branch === undefined && (values.keep || values.front || values.after !== undefined))
  )
    throw new Error(USAGE);
  if (values.help) return { kind: "help" };
  if (values.status) return { kind: "status" };
  if (holding) return { kind: "hold", stop: values.stop };
  if (values.group) return { kind: "group", branch };
  if (values.drive) return { kind: "drive" };
  if (resumeGone) return { kind: "ensure" };
  if (values.wait) return { kind: "wait", branch: branch ?? "" };
  if (values.verdict) return { kind: "verdict", branch: branch ?? "" };
  if (branch === undefined) return { kind: "ensure" };
  if (values.withdraw) return { kind: "withdraw", branch };
  return {
    kind: "land",
    branch,
    opts: {
      keep: values.keep,
      front: values.front,
      ...(values.after === undefined ? {} : { after: values.after }),
      ...(closes.length === 0 ? {} : { closes }),
      ...(links.length === 0 ? {} : { links }),
      ...(notPublic === undefined ? {} : { notPublic }),
      ...(values.public ? { notPublic: null } : {}),
      ...(values.unreviewed === undefined ? {} : { unreviewed: values.unreviewed }),
      ...(values.tested === undefined ? {} : { tested: values.tested }),
      ...(values.hold ? { hold: true } : {}),
    },
  };
};

/**
 * Runs `c` from `cwd`, resolving to its exit code.  Its follow limit
 * (`LandDeps.until`) starts here, so the gate's wait counts.  Every command
 * first passes the gate (`fromNext`), so a checkout older than next's runs
 * next's in its place, with an option only next's knows too; a driver runs
 * next's always.  One that moves the queue or waits rides out an outage, and
 * refuses (3) when the gate can't say, running nothing.  One that changes
 * nothing (`--status`, `--verdict`, `--help`, a usage error) tries once,
 * and when the gate can't say, does its own work after a line saying why it
 * may be older than next's.  Every command that touches the queue, but the
 * driver itself, makes sure a driver moves it (`ensureDriven`): one that
 * changes the queue once it has, `--status` within its view, the others first.
 */
export const runCommand = async (c: Command, cwd: string, d: LandDeps): Promise<number> => {
  const e: LandDeps = { ...d, until: d.until ?? d.now() + FOLLOW_MS };
  const looks =
    c.kind === "status" || c.kind === "verdict" || c.kind === "help" || c.kind === "usage";
  const gate = await fromNext(cwd, e, looks, c.kind === "drive");
  if (gate.kind === "ran") return gate.code;
  if (gate.kind === "unknown") {
    if (!looks) {
      e.err(`refused: ${gate.why}, and nothing ran: ${gate.todo}`);
      return REFUSED;
    }
    (c.kind === "usage" ? e.err : e.out)(
      `this checkout's pnpm land answers, not next's, and may be older: ${gate.why}`,
    );
  }
  /** Makes sure a driver runs, saying so only when it starts one or can't tell. */
  const ensure = () => {
    const r = ensureDriven(cwd, e);
    if (r.kind === "started" || r.kind === "unknown") e.out(drivenLine(r));
  };
  switch (c.kind) {
    case "help":
      e.out(USAGE);
      return 0;
    case "usage":
      e.err(c.message);
      return REFUSED;
    case "status":
      return status(cwd, e);
    // These change the queue first: a driver that ends meanwhile sees that,
    // or is gone by the look.
    case "hold": {
      const code = await holdQueue(cwd, c.stop, e);
      ensure();
      return code;
    }
    case "group": {
      const code = await groupQueue(cwd, c.branch, e);
      ensure();
      return code;
    }
    case "decides":
      return decides(cwd, c.side, e);
    case "main":
      return holdMain(cwd, c.why, e);
    case "ensure":
      return ensureCommand(cwd, e);
    case "verdict":
      ensure();
      return verdictOf(c.branch, cwd, e);
    case "wait":
      ensure();
      return waitFor(c.branch, cwd, e);
    case "drive":
      return drive(cwd, e);
    case "withdraw": {
      const code = await withdrawLanding(cwd, c.branch, e);
      ensure();
      return code;
    }
    case "land":
      return land(c.branch, c.opts, cwd, e);
  }
};

/**
 * The real `LandDeps.startDriver`: `land.ts --drive` of next's own copy
 * (`nextCopy`, which outlives any worktree), from `main`, its output appended
 * to the clone's `land-queue/driver.log`, started by a short-lived process
 * that exits at once, so the driver's parent is the system's and killing the
 * caller's process tree, as an agent's end does, never takes it down, even
 * where the driver can't get a session of its own.  It runs as next's copy
 * (`LAND_FROM_NEXT` names next's commit), with no `LAND_UNTIL`.  Returns the
 * log; throws when next can't be read or the starter fails.
 */
export const startDriver = (main: string): string => {
  const folder = queueFolder(main);
  mkdirSync(folder, { recursive: true });
  const log = join(folder, "driver.log");
  const next = remoteHeads(main, ["next"]).get("next");
  if (next === undefined) throw new Error("forgejo has no next");
  haveCommit(main, next);
  const copy = nextCopy(main, next);
  const { LAND_FROM_NEXT: _from, LAND_UNTIL: _until, ...env } = process.env;
  const plan = JSON.stringify({
    node: process.execPath,
    // None of this process's own node flags: an `-e` among them would run
    // its code again in the driver.
    args: [join(copy, "scripts", "land.ts"), "--drive"],
    cwd: main,
    log,
  });
  const starter = spawnSync(process.execPath, ["-e", STARTER], {
    cwd: main,
    env: { ...env, LAND_FROM_NEXT: next, LAND_DRIVER_PLAN: plan },
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  if (starter.status !== 0)
    throw new Error(
      `the driver's starter failed: ${starter.error?.message ?? starter.stderr.trim()}`,
    );
  return log;
};

/** What the starter runs: the driver, detached, its output to the log, and nothing more. */
const STARTER = `
const { spawn } = require("node:child_process");
const { openSync, appendFileSync } = require("node:fs");
const plan = JSON.parse(process.env.LAND_DRIVER_PLAN);
const env = { ...process.env };
delete env.LAND_DRIVER_PLAN;
appendFileSync(plan.log, "starter " + process.pid + "\\n");
const fd = openSync(plan.log, "a");
spawn(plan.node, plan.args, { cwd: plan.cwd, detached: true, stdio: ["ignore", fd, fd], env, windowsHide: true }).unref();
`;

const main = async (): Promise<number> => {
  const command = parseCommand(process.argv.slice(2));
  let top: string;
  try {
    top = git(["rev-parse", "--show-toplevel"]).trim();
  } catch (e) {
    // Outside the repo no gate can run, and the usage needs none.
    if (command.kind === "help") {
      console.log(USAGE);
      return 0;
    }
    if (command.kind === "usage") throw new Error(command.message);
    throw e;
  }
  const cwd = resolve(top);
  ensureDriver(cwd);
  const forgejo = forgejoApi(cwd);
  const deps: LandDeps = {
    forgejo,
    github: hostedCheck(gitHub(undefined, cwd), landingQueue(cwd)),
    busy: busyFolder,
    testsRemoved: removedTestGuard,
    reviews: reviewTrailers,
    privateHits: (folder, base, tip) => publicScan(folder, base, tip),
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
    reached: reachedBy,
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
    staleBy: (next) => {
      const own = process.env["LAND_FROM_NEXT"];
      const scripts = dirname(fileURLToPath(import.meta.url));
      return own === undefined ? staleBy(scripts, next) : staleBy(cwd, next, own, dirname(scripts));
    },
    rerun: (next, stale, until) =>
      rerunFromNext(cwd, next, stale, process.argv.slice(2), console.log, until),
    startDriver,
    ...(Number(process.env["LAND_UNTIL"]) > 0 ? { until: Number(process.env["LAND_UNTIL"]) } : {}),
    self: callerOf(process.pid, psStart),
    alive: (c) => isAlive(c, psStart, psLocalStart),
    now: Date.now,
    sleep: (ms) => sleep(ms),
    pollMs: POLL_MS,
    ...(process.env["LAND_WAKE"] ? { rest: wakeable(process.env["LAND_WAKE"], sleep) } : {}),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
  return runCommand(command, cwd, deps);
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
