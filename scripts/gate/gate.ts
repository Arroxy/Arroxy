// The release gate's runner: `pnpm gate <command>`.  Each command
// does one step's runs and appends their rows to the open candidate's
// record (`record.ts`, `vault.ts`); the record is the only state, so a
// command that stops leaves nothing but what the record shows.  A command
// that starts a CI run records it as the gate's (`dispatch/<label>`) and
// returns; run again, it follows that run, never another's.  `status`
// judges every run on the candidate and appends a row for each that ended,
// so it is run again to follow them.  The machines, folders and addresses
// come from the local config (`config.ts`).
//
//   pnpm gate open <commit> --version x.y.z --dry-run [--parent <sha>]
//   pnpm gate open <commit> --version x.y.z --cut <sha> --parent <sha>
//       [--without-forgejo] [--branch release-<n>] [--despite <why>]
//       opens the record of a commit `next` held, which has its own run on
//       `queue`, or of the queue's tip while that run may still pass: its
//       checks then run beside its landing, which `status` shows as open and
//       `close` waits for (`landingLacks`); with `--branch`, of the tip of a release's own branch on
//       Forgejo, which takes chosen fixes without next's newer work, and
//       whose green check.yml run there on Linux and Windows stands in for
//       the queue's (`releaseBranchRefusal`).  A dry run's record says so and never becomes a release's;
//       its parent is the commit's own, unless named.  A release's candidate
//       is that Forgejo commit and the tag names the cut, GitHub's one first
//       commit made from it (on GitHub's `main`, fetched here), which
//       `release.yml` builds: the record names both and proves their trees
//       equal, or equal less `.forgejo/` with `--without-forgejo`.  Its
//       parent, built as the update's source, must be a commit GitHub has.
//       A release that would ship an Electron or a package that is behind
//       (`behind.ts`) is refused, unless `--despite` gives a reason that
//       names each such thing; the record then holds both.  A dry run
//       says what is behind and goes on.
//   pnpm gate behind [<commit>]
//                         says what a release of the commit (`next`'s tip,
//                         unless named) would be refused for as behind, and
//                         exits 1 when anything is; asked before the cut,
//                         and each week.  Reads and writes no record
//   pnpm gate status      judges the candidate's runs, prints each step
//   pnpm gate step1 [--repeat]
//                         starts check.yml at the commit on macOS, and
//                         screens.yml there: every screens test, on Windows,
//                         and on Linux too unless a green run of the full
//                         suite had them all there, as the landing's does.
//                         Step 1's full suite on Linux and Windows is the
//                         landing's run, or a green one on GitHub's machines
//                         that tested the release's own tree, which
//                         `status` finds and judges (`hosted.ts`).  After a
//                         red one of either it also starts check.yml on our
//                         own Linux and Windows, whose green run then lets
//                         `repeat` set the red one aside: on `queue` while
//                         the commit is its tip, so it is the landing's
//                         newest run too; `--repeat` starts that run alone
//   pnpm gate build [--feed <url>] [--without-mac] [--parent]
//                         starts the release build of the commit and of its
//                         parent; once both ended green, downloads, checks
//                         and records them, then deletes their drafts.  A
//                         release's are built on GitHub, the
//                         candidate naming the shipping feed (no --feed),
//                         whose draft `v<version>` keeps the files a
//                         release publishes; a dry run's on Forgejo.  A
//                         release's build is red unless each OS's app holds
//                         the config's `reporting` addresses (`carried.ts`),
//                         and a config with none refuses before any build.  A
//                         build GitHub found no runner for, with no other
//                         job failed, doesn't count: the next `build`
//                         starts a new run in its place.
//                         Neither it nor step7 starts a run while one of
//                         that workflow that no record names is going.
//                         `--without-mac`, on a dry run only and before its
//                         first build, builds no Mac packages while the
//                         Mac's runner is down, and records the Mac
//                         skipped, so the record can't pass.  The parent's
//                         build must take it too: its release.yml must
//                         have the `without_mac` input.  A dry run's parent
//                         must have Forgejo's release.yml without a `sums`
//                         job, which no Forgejo job can run.  `--parent`
//                         starts and records the parent's build alone, so it
//                         can be done before the candidate's is wanted.
//                         A release's row says which of GitHub's Macs built
//                         it, and its Mac packages are refused when
//                         they need a newer macOS than promised (`macos.ts`)
//   pnpm gate defender <file>
//                         asks Microsoft Defender about Windows package <file>
//                         (scripts/defender.ps1), on a machine of its own:
//                         holds its clean machine, makes it fresh, scans the
//                         package, checks its hash, installs it by its own
//                         script and scans the folder it installed, then
//                         releases the machine, whatever came out, so no other
//                         step meets the definitions it fetched.  Green only
//                         when Defender flags neither.  Red for one of two
//                         reasons, which its note says: Defender flags a file,
//                         so the note holds the package's sha256 and the
//                         threat, and only the maintainer's `call` ships it;
//                         or Defender couldn't be asked, which `repeat` sets
//                         aside.  The tools aren't in it: each new one is
//                         scanned before the list names it (tools.yml).  Only
//                         a record that asks for it waits for it (`asks`)
//   pnpm gate step2 <file>
//                         installs package <file> of the candidate on its
//                         clean machine (`<os>-<arch>` in the config) and
//                         runs the journey there over SSH: in SSH's
//                         session 0 on Windows, in the logged-in desktop
//                         session on Linux.  A dry run's packages carry a
//                         tools list naming no tool, so its journey runs
//                         with no link and its download is recorded as
//                         skipped, never passed.  A real candidate's carry
//                         the published list (the build fetched it), so
//                         its journey downloads the config's `link` with
//                         them, and the row is green only when that
//                         download passed; a config with no link refuses
//                         before any row.  Needs the
//                         candidate's build recorded green, and refuses
//                         while another package holds that machine (its
//                         `2/` row has no `uninstall/` row).  Holds the
//                         machine, or refuses before any row when anyone
//                         else holds it, and makes it fresh, which may be
//                         run again, releasing it when that fails; then
//                         its row starts, the package, the journey and the
//                         scripts are copied, the copy hashed against
//                         SHA256SUMS, the package installed by its own
//                         script and the journey run by its own and its
//                         report fetched.  The row ends green only when
//                         the hash matched, the install worked and the
//                         report passed; a failure at any stage ends it
//                         red, naming the stage.  The machine stays held
//                         for step 8.
//   pnpm gate step8 <file>
//                         use it cold, on the package step 2 installed and
//                         still holds: the journey's `--cold` pass of what
//                         a newcomer does with the `arroxy` command, without
//                         the core, then the app started and left running,
//                         then the same pass with the core, which ends by
//                         stopping it.  Refuses unless 2/<file> ended and
//                         its machine is still held, and runs once per
//                         package.  The row ends green only when the three
//                         passed, its note naming each failed check; the
//                         window half isn't scripted, and its note says so.
//   pnpm gate step3 <file>
//                         update from the commit's parent, the row
//                         `3/<file>/from-parent`: on a fresh machine,
//                         installs the parent's package <file>, puts the
//                         candidate's feed files and package on the machine
//                         and serves them there on its loopback, at the
//                         config's `serve` port, which the parent's build
//                         names (the machine serves it itself, so the gate's
//                         computer may be anywhere), runs the parent's
//                         journey to read the update answer, and checks it
//                         is the one the parent's own table expects for
//                         that package.  It
//                         then follows the answer: from the app, the
//                         candidate's journey opens the parent's app with
//                         its window and calls its Install (`take.ts`);
//                         by a link, the candidate's package replaces the
//                         parent's, as a person downloads it.  Last, the
//                         candidate's journey runs on the result and the
//                         app must report the candidate's version; on a
//                         real candidate it also downloads the config's
//                         `link` with the tools the package carries, which
//                         must pass (what the older app had downloaded isn't
//                         checked after the update yet), and step3old the
//                         same.  The
//                         Flatpak's update command is run as its user would,
//                         on the repo the candidate's build made, unpacked
//                         on the machine; when the parent's build is the
//                         later one, the command also names the commit and
//                         the note says so, since Flatpak refuses an older
//                         one; a keyless dry run's Flatpak names
//                         no origin repository, so its row ends
//                         `not_provable`, and release day checks it with a
//                         signed build.  So is a Mac bundle's update from
//                         the app: a keyless dry run's is unsigned, so its
//                         parent offers a link, which is followed, and the
//                         row ends `not_provable` too.  Once per package; the machine is
//                         released at the end, whatever came out
//   pnpm gate step4 <file>
//                         a copy of old Arroxy's data folder on <file>'s
//                         clean machine: the journey stages a hand-written
//                         settings.json as old Arroxy's folder (the
//                         Windows one's on Windows), with the download list
//                         a real 0.7.4 wrote, its files (one gone) and a
//                         made-up sign-in in its Explore; answers the
//                         import's question with everything, waits until
//                         all of it is here, starts the app again with its
//                         window and reads there that Downloads lists the
//                         finished downloads, and the others paused,
//                         and Sites the sign-in, and checks that the
//                         folder is unchanged after the quit.  On the x64
//                         Mac package, which runs emulated here, the
//                         import's own count may leave the gone file out,
//                         which the row says; Downloads must still name it.  With the
//                         candidate's build recorded green; refuses once 4/<file> is
//                         recorded, and while step 2 holds the machine.
//                         Holds the machine, makes it fresh, installs and
//                         runs as step 2 does, then releases it, whatever
//                         the verdict.  The step doesn't ask for the
//                         Intel Mac's package, nor does step 5
//                         (`forIntelMac`).  The journey gets no link, on a
//                         real candidate too: the staged settings set a
//                         proxy, a cookies file and a folder no clean
//                         machine has, so a download through them can't
//                         pass; steps 2 and 3 prove the download.  The row
//                         ends green only when every other step passed, its
//                         note saying what came
//                         over and what was left, what the window showed,
//                         whether the folder is unchanged, and the session
//   pnpm gate step3old <file>
//                         update from old Arroxy 0.7.4, the row
//                         `3/<file>/from-0.7.4`: on a fresh machine,
//                         installs 0.7.4's <file> (its public release, in
//                         ~/code/local/arroxy-gate-fixtures/0.7.4, hashed
//                         against its published sums) with the candidate's
//                         install script, then has the candidate's journey
//                         open old Arroxy with its window and call its own
//                         Install, which reads its feed from a loopback
//                         server on the machine itself
//                         (ARROXY_UPDATE_FEED_URL, which 0.7.4 honours for
//                         loopback only, so no certificate or host entry
//                         is touched) serving the candidate's feed files
//                         and package.  Then the candidate's journey on the
//                         result.  The Flatpak of a dry run is updated by
//                         flatpak instead: the candidate's repository is
//                         unpacked and served on the machine, 0.7.4's origin
//                         points at it with its signature check off, and
//                         `flatpak update` runs; the row ends
//                         `not_provable`, since 0.7.4's own repository
//                         answers with a redirect signed by the release key,
//                         and the redirect and the signatures 0.7.4 checks
//                         are not exercised.  A real candidate's Flatpak runs
//                         that check instead, in a script on the machine
//                         (flatpakRealCheckScript): the redirect the release
//                         would publish names the release's repository, its
//                         summary and the candidate's repository verify
//                         against the key 0.7.4's own install imported (not
//                         ours, so a wrong or rotated key fails), and
//                         `flatpak update`, with the origin at that
//                         repository, installs the candidate's commit; the
//                         row is green or red.  The rest as step 3
//   pnpm gate uninstall <file>
//                         after step 2 of <file> started, ended or not,
//                         uninstalls it by its own script, lists what is
//                         left, even when the uninstall failed, records
//                         both (what is left is recorded, not failed) and
//                         releases the machine, even when the uninstall
//                         fails
//   pnpm gate step5 <file> <version>
//                         an older release's saved database, the row
//                         `5/<file>/from-<version>`: on a fresh machine, as
//                         step 4, the journey makes the data folder from
//                         `<version>.db` (scripts/save-database.ts), opens
//                         the app on it, and the core must serve every
//                         download, result, profile and setting its note
//                         lists.  Where that release asked about old
//                         Arroxy's settings but couldn't bring its
//                         downloads and sign-ins, its user had answered it
//                         (`answered-<version>.json`), and the journey, with
//                         old Arroxy's folder as step 4's, answers the one
//                         question left: who had brought everything over
//                         brings them too, who had started fresh leaves them
//                         behind (`answeredOn` says which machine has
//                         which), and nothing asks again after a restart.
//                         For each older release the candidate's
//                         commit holds one of, and each package of
//                         `OPENS_SAVED`.  With no arguments, on a candidate
//                         whose commit holds none, it records that
//   pnpm gate step6 signed-in|anonymous
//                         runs the real-site suite, scripts/real-site.sh
//                         as the candidate's commit has it, in the Linux
//                         dev sandbox: signed in with the dev cookie store
//                         that ARROXY_DEV_COOKIES names (refusing, before
//                         any row, unless the store has a usable
//                         youtube.txt), or only its anonymous cases.  Its
//                         row starts first; it ends with the suite's
//                         verdict, its failed tests and each site's
//                         sign-in, its log kept in the store.  Once per
//                         label once it has ended; a run killed after its
//                         row started has no verdict and runs again on that
//                         row, unless its process still runs
//   pnpm gate call signed-in|anonymous known-issue|fix <why>
//                         records the maintainer's call on step 6's red
//                         run: shipped as a known issue, which passes the
//                         step, or fixed first, which keeps it red
//   pnpm gate call defender/<file> known-issue|fix <why>
//                         the same for a package Defender flags, for that
//                         candidate alone
//   pnpm gate step7 --cite <run> --at <commit>
//                         records step 7 from Stryker's run `<run>` of the full
//                         commit `<commit>` instead of starting one: the run
//                         must be a green mutants.yml run, `<commit>` an
//                         ancestor of the record's, and the run's report in
//                         another record's store or in the run's draft; starts nothing, so the
//                         queue may be busy
//   pnpm gate repeat <key> --cause github|network|machine|test|gate
//                         --evidence <what shows it> --fixed <what was done>
//                         sets a red result aside, so that check runs again
//                         on the same candidate; both stay in the record.
//                         Only for a failure that isn't Arroxy's: a bug in
//                         Arroxy, or one nobody can explain, makes a new
//                         candidate.  A fix to a test or the gate lands
//                         first; the gate then runs from that commit, which
//                         every command takes as going on with the
//                         candidate, and a fixed test is used from it only
//                         when nothing a package holds changed with it.  A
//                         CI run the gate didn't start doesn't run again: it
//                         is set aside only once the gate's own run of the
//                         candidate is green on all it covered
//   pnpm gate repeat <ci key> --cause race --evidence <what the test read too early>
//                         for a CI run of the candidate's own commit, red only
//                         because at most three test files failed: runs each
//                         three more times in a row, alone, on that commit and
//                         each system it failed on.  Given again until each
//                         has passed, it counts the run as passed and the
//                         failure as unsteady.  One more failure is a break,
//                         recorded as one, and there is no second try
//   pnpm gate read <n> test|app|blocks <why>
//                         records what reading unsteady failure <n> showed: a
//                         fault of the test's, one of Arroxy's that can ship,
//                         or one that blocks this candidate, such as lost
//                         files, a crash or an everyday job that fails.  close
//                         waits for it
//   pnpm gate step7       starts Stryker's whole scope at the commit, only
//                         while the landing queue has nothing waiting or
//                         running: the run holds a Linux runner the queue
//                         needs for hours.  Once it ends, fetches and
//                         records its report, read, not gated; a run that
//                         made no report may be started again.
//   pnpm gate round linux|windows|mac <sheet>
//                         records the round with the real app on that
//                         system (`round.ts`) from its sheet, whose package
//                         must be the candidate's own, by its sha256.  A
//                         release needs a green one on each system
//   pnpm gate close [--abandon]
//                         writes the final verdict once no step is pending
//                         and no run going, and the candidate has landed;
//                         `--abandon` ends it red sooner.
//                         A release's red candidate it keeps open, naming
//                         what is red, since `repeat` may still set that
//                         aside: only `--abandon` ends it red.
//                         Either refuses while step 2 holds a machine.  A
//                         release's ends green only once `publish-check`
//                         finds its draft holds exactly what the gate
//                         tested (row `publish/draft`); until then it
//                         stays open
//   pnpm gate published   once the newest release that passed the gate is
//                         published, runs `publish-check` on it again
//
// Exit codes: 0 done, 1 refused or failed (the message says why), 2 usage.

import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FLATPAK_ID } from "../../packages/os/src/installKind.ts";
import { git, gitOk } from "../git.ts";
import { reportContext } from "../ci-gate.ts";
import { failuresOf } from "../ci-wait.ts";
import { idleQueue } from "../queue/decide.ts";
import { PROBE_WORKFLOW, queueRun, stackVerdict } from "../queue/forgejo.ts";
import { readState, type State } from "../queue/store.ts";
import {
  DRAFT,
  draftTag,
  FLATPAK_REDIRECT_TAR,
  FLATPAK_REPO_TAR,
  GATE_SUMS,
  JOURNEY,
  mergedSums,
  MUTANTS_DRAFT,
  parseSums,
  scriptFile,
  stageGate,
  SUMS,
  TABLE,
} from "../release-build.ts";
import { RELEASE_FEED } from "../../packages/shell/package/config.ts";
import { repoUrl } from "../../packages/shell/package/flatpak.ts";
import type { Scripts } from "../../packages/shell/package/install.ts";
import type { ColdReport } from "../../packages/journey/src/cold.ts";
import type { Report } from "../../packages/journey/src/journey.ts";
import { type Behind, behind, openBehind } from "./behind.ts";
import { carriedProblems } from "./carried.ts";
import { macosProblems } from "./macos.ts";
import { SIGNED_IN } from "../../packages/journey/src/oldFolder.ts";
import type { TakeReport } from "../../packages/journey/src/take.ts";
import { oldStore } from "../../packages/os/test/oldStore.ts";
import { devSignIn } from "../../packages/dev/src/cookies.ts";
import { savedAt, writeSavedAt } from "../saved-databases.ts";
import { type Config, type MachineConfig, readConfig } from "./config.ts";
import {
  landingLacks,
  openCut,
  openOptions,
  openParentCut,
  queueTipRefusal,
  releaseBranchRefusal,
} from "./cut.ts";
import { type GateForgejo, gateForgejo, type GateRun } from "./forgejo.ts";
import { type GateGitHub, gateGitHubOf, gitHubAccess, judgeGitHub } from "./github.ts";
import { HOSTED_CHECK, judgeHosted, planOf } from "./hosted.ts";
import { isGoing, type Judged, judgeCommit, RELEASE_WORKFLOW, SCREENS_WORKFLOW } from "./judge.ts";
import { inWork, type Machine, machineOf, type Started, tail, WORK } from "./machine.ts";
import {
  admit,
  builtAt,
  CAUSES,
  ciKey,
  DEFENDER,
  dispatchKey,
  type Cut,
  type Header,
  forIntelMac,
  FROM_0_7_4,
  gateOf,
  gateRow,
  FIRST_RELEASE,
  flaggedBy,
  flaggedNote,
  mayRace,
  NONE_OLDER,
  olderThan,
  raceKey,
  OPENS_SAVED,
  type PackageRow,
  readKey,
  type Record,
  type Row,
  SCREENS_SYSTEMS,
  SCAN,
  screensLabel,
  screensToStart,
  setAside,
  shipped,
  standing,
  suiteRepeat,
  sweepRows,
  testedAt,
  testsAt,
  title,
  tryLabel,
  unsteadyOf,
  unsteadyRow,
} from "./record.ts";
import { passesFor, RACE_TRIES, ranAgain, showed } from "./race.ts";
import {
  answerProblem,
  type Expected,
  flatpakFromOldScript,
  flatpakRealCheckScript,
  flatpakUpdateScript,
  PARENT_LATER,
  type How,
} from "./answer.ts";
import { isRoundSystem, readSheet, roundKey, ROUNDS } from "./round.ts";
import { appendRow, create, openRecord, records } from "./vault.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** What this gate asks of each record it opens, a release's rounds apart (`Header.asks`). */
const ASKS = [SCAN];
const CHECK = "check.yml";
const CHECK_MACOS = "check-macos";
/** Every label `step1` starts a run under that may be at a fixed test's commit. */
const STEP1_RUNS = [CHECK_MACOS, ...[...SCREENS_SYSTEMS, "both" as const].map(screensLabel)];
const SCREENS = SCREENS_WORKFLOW;
const MUTANTS = "mutants.yml";
/**
 * The environment variable that names another script to run the real-site
 * suite with, run by bash with the checkout as its first word and the suite's
 * arguments after it.  Its `real-site-vm:` lines, such as where it ran from
 * and each site's sign-in, go into the row's note beside `real-site.sh`'s.
 */
const REAL_SITE_SCRIPT = "ARROXY_GATE_REAL_SITE_SCRIPT";

/** Whether a process with this id runs. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * The command a real-site run is: the checkout's own `scripts/real-site.sh`
 * with `args`, or, when `own` names a script (empty counts as none), that
 * script, as an absolute path since it runs inside the checkout, with the
 * checkout and `args`.
 */
export const realSiteCommand = (
  tree: string,
  args: ReadonlyArray<string>,
  own?: string,
): ReadonlyArray<string> =>
  own === undefined || own === ""
    ? ["sh", path.join(tree, "scripts", "real-site.sh"), ...args]
    : ["bash", path.resolve(own), tree, ...args];

const now = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

type Open = Record & { readonly file: string };

class Usage extends Error {}

/** The open record; refuses when none is open. */
const current = (c: Config): Open => {
  const r = openRecord(c);
  if (r === undefined)
    throw new Error("no candidate is open: pnpm gate open <commit> --version x.y.z");
  return r;
};

/**
 * Lets this gate go on with the open candidate, if another gate has judged
 * it so far, and says so in its record.  It must come after that one, so no
 * older rules follow newer ones, and a real candidate's must have landed,
 * so a fix to the gate serves the candidate it was found on.
 */
const goOn = (c: Config, { runner, isAncestor, landed }: Reach): void => {
  const r = openRecord(c);
  if (r === undefined) return;
  const { commit, clean } = runner();
  const last = gateOf(r);
  if (commit === last && (clean || r.header.dryRun)) return;
  const why = !isAncestor(last, commit)
    ? `it doesn't come after ${last}, the gate that judged it so far`
    : r.header.dryRun
      ? undefined
      : !clean
        ? "its checkout has changes"
        : !landed(commit)
          ? "it hasn't landed"
          : undefined;
  if (why !== undefined)
    throw new Error(`this gate (${commit}) can't go on with ${title(r.header)}: ${why}`);
  appendRow(c, r.file, gateRow(commit, now()));
};

/** The folder in the store that keeps a record's builds and reports. */
const storeOf = (c: Config, r: Record) => path.join(c.store, title(r.header));

/** The row a command that runs on a machine ends, given its first words. */
const JUDGES: globalThis.Record<string, (word: string, second?: string) => string> = {
  defender: (f) => `${DEFENDER}${f}`,
  step2: (f) => `2/${f}`,
  step3: (f) => `3/${f}/from-parent`,
  step3old: (f) => `3/${f}/from-0.7.4`,
  step4: (f) => `4/${f}`,
  step5: (f, version) => `5/${f}/from-${version}`,
  step6: (label) => `6/${label}`,
  step8: (f) => `8/${f}`,
  uninstall: (f) => `uninstall/${f}`,
};

const runningIn = (c: Config, r: Record) => path.join(storeOf(c, r), "running");

/** The rows whose commands run now, each named by a file that holds its process. */
const runningNow = (c: Config, r: Record): ReadonlySet<string> => {
  const folder = runningIn(c, r);
  return new Set(
    (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
      .filter((f) => alive(Number(fs.readFileSync(path.join(folder, f), "utf8"))))
      .map((f) => decodeURIComponent(f)),
  );
};

/** Runs command `name` as `pnpm gate` does: on the open candidate as this gate may, its row marked as running meanwhile. */
export const runCommand = async (
  name: string,
  c: Config,
  reach: Reach,
  args: ReadonlyArray<string>,
): Promise<void> => {
  const command = commands[name];
  if (command === undefined) throw new Error(`no command ${name}`);
  // `open` has judged nothing yet, `published` reads a closed record and `behind` none.
  if (name !== "open" && name !== "published" && name !== "behind") goOn(c, reach);
  const r = openRecord(c);
  const key = args[0] === undefined ? undefined : JUDGES[name]?.(args[0], args[1]);
  if (r === undefined || key === undefined || runningNow(c, r).has(key))
    return command(c, reach, args);
  const mark = path.join(runningIn(c, r), encodeURIComponent(key));
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, String(process.pid));
  try {
    await command(c, reach, args);
  } finally {
    fs.rmSync(mark, { force: true });
  }
};

/** The folder the journey and the packages' scripts come from: the candidate's build, or a fixed test's commit (`testsAt`). */
const testsOf = (c: Config, r: Record) => {
  const at = testsAt(r);
  return path.join(storeOf(c, r), at === undefined ? "candidate" : `tests-${at}`);
};

/** Where the store keeps the sheet of the round on `system`. */
const sheetOf = (system: string) => path.join("round", `${system}.txt`);

/** Where the store keeps what Defender said of package `file`. */
const scanOf = (file: string) => path.join(SCAN, `${file}.txt`);

/** What check `key` left in the store, each file by its path there. */
const leftBy = (store: string, key: string): ReadonlyArray<string> => {
  const [step = "", name = "", from] = key.split("/");
  if (step === "build") return fs.existsSync(path.join(store, name)) ? [name] : [];
  if (step === "round") return [sheetOf(name)].filter((f) => fs.existsSync(path.join(store, f)));
  if (step === SCAN) return [scanOf(name)].filter((f) => fs.existsSync(path.join(store, f)));
  const folder = path.join(store, `step${step}`);
  if (!/^[234568]$/.test(step) || !fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((f) => f.startsWith(`${name}.`))
    .filter((f) => step !== "5" || f.startsWith(`${name}.${from}.`))
    .filter((f) => step !== "3" || f.includes(".from-0.7.4.") === (from === "from-0.7.4"))
    .map((f) => path.join(`step${step}`, f));
};

const packagesOf = (c: Config, r: Record): ReadonlyArray<PackageRow> | undefined => {
  const file = path.join(storeOf(c, r), "candidate", TABLE);
  return fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, "utf8")) as ReadonlyArray<PackageRow>)
    : undefined;
};

/** What the commands reach beyond the record and the store. */
export interface Reach {
  readonly forgejo: GateForgejo;
  /** GitHub, where a release's candidate is built (`BuildHost`); reached only when one is. */
  readonly github: () => GateGitHub;
  /**
   * `release-build.ts publish-check <tag> <commit> <folder>` on GitHub:
   * whether it passed, and what it said.
   */
  readonly publishCheck: (
    tag: string,
    commit: string,
    folder: string,
  ) => { readonly ok: boolean; readonly said: string };
  /** What a release of `commit` would ship behind now (`behind.ts`). */
  readonly behind: (commit: string) => ReadonlyArray<Behind>;
  /** What keeps a release's packages from holding both addresses (`carried.ts`). */
  readonly carriedProblems: typeof carriedProblems;
  /** What keeps the Mac's packages from running on the oldest macOS promised (`macos.ts`). */
  readonly macosProblems: typeof macosProblems;
  /** Whether `commit` is an ancestor of `of`, or `of` itself. */
  readonly isAncestor: (commit: string, of: string) => boolean;
  /** The commit this gate runs from, and whether its checkout is that commit. */
  readonly runner: () => { readonly commit: string; readonly clean: boolean };
  /** The tip of Forgejo's `queue`, fetched for it. */
  readonly queueTip: () => string | undefined;
  /** Whether `commit` is on Forgejo's `next`, fetched for it. */
  readonly onNext: (commit: string) => boolean;
  /** Whether `commit` has landed: it is on Forgejo's `next` or on a release's branch. */
  readonly landed: (commit: string) => boolean;
  /** The files that differ between two commits. */
  readonly changed: (from: string, to: string) => ReadonlyArray<string>;
  /** Puts in `folder` the journey for `version` and the packages' scripts, as this gate's commit has them. */
  readonly tests: (folder: string, version: string) => Promise<void>;
  /** Whether the landing queue has work waiting or running. */
  readonly queueBusy: () => boolean;
  /** The workflow file of the full suite on GitHub's machines, as `commit` has it. */
  readonly hostedCheck: (commit: string) => string;
  /**
   * The releases whose database `commit` holds (scripts/saved-databases.ts),
   * its own version's too, which is saved before its tag.  Not from tags:
   * a release's is on GitHub, so Forgejo's would say none was made.
   */
  readonly saved: (commit: string) => ReadonlyArray<string>;
  /**
   * Writes `version`'s database and note, as `commit` holds them, into folder
   * `to`, with the answers its import question got where it holds them;
   * their paths.
   */
  readonly writeSaved: (
    commit: string,
    version: string,
    to: string,
  ) => readonly [database: string, note: string, answered?: string];
  /** Clean machine `name`, reached through its config. */
  readonly machine: (name: string, config: MachineConfig) => Machine;
  /** This Mac's load average over the last minute. */
  readonly load: () => number;
  /** Resolves after `ms`. */
  readonly pause: (ms: number) => Promise<void>;
  /**
   * `scripts/real-site.sh <args>` as `commit` has it (or the script
   * `ARROXY_GATE_REAL_SITE_SCRIPT` names, run as `<script> <checkout> <args>`: `realSiteCommand`), run from a checkout
   * of that commit made in the folder `checkout` (the same one each run:
   * the sandbox keeps a work folder for each checkout path and never
   * deletes one), its stdout and stderr written to `log`; its exit code.
   */
  readonly realSite: (
    commit: string,
    args: ReadonlyArray<string>,
    log: string,
    checkout: string,
  ) => number;
}

/** The real ones, from the repo at `ROOT`. */
const reach = (): Reach => {
  let github: GateGitHub | undefined;
  return {
    forgejo: gateForgejo(ROOT),
    github: () => (github ??= gateGitHubOf(ROOT)),
    publishCheck: (tag, commit, folder) => {
      const { repo, token } = gitHubAccess(ROOT);
      const out = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts", "release-build.ts"), "publish-check", tag, commit, folder],
        {
          cwd: ROOT,
          encoding: "utf8",
          env: { ...process.env, GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token },
        },
      );
      return { ok: out.status === 0, said: `${out.stdout ?? ""}${out.stderr ?? ""}`.trim() };
    },
    behind: (commit) => behind(ROOT, commit, Date.now()),
    carriedProblems,
    macosProblems,
    isAncestor: (commit, of) => gitOk(["merge-base", "--is-ancestor", commit, of], ROOT),
    runner: () => ({
      commit: git(["rev-parse", "HEAD"], ROOT).trim(),
      clean: git(["status", "--porcelain"], ROOT) === "",
    }),
    queueTip: () => {
      git(["fetch", "-q", "--prune", "forgejo"], ROOT);
      return gitOk(["rev-parse", "--verify", "-q", "forgejo/queue^{commit}"], ROOT)
        ? git(["rev-parse", "forgejo/queue^{commit}"], ROOT).trim()
        : undefined;
    },
    onNext: (commit) => {
      git(["fetch", "-q", "--prune", "forgejo"], ROOT);
      return gitOk(["merge-base", "--is-ancestor", commit, "forgejo/next"], ROOT);
    },
    landed: (commit) => {
      git(["fetch", "-q", "--prune", "forgejo"], ROOT);
      return git(
        [
          "for-each-ref",
          "--contains",
          commit,
          "--format=%(refname:lstrip=3)",
          "refs/remotes/forgejo",
        ],
        ROOT,
      )
        .split("\n")
        .some((branch) => /^(next|release-[0-9]+)$/.test(branch));
    },
    changed: (from, to) =>
      git(["diff", "--name-only", "--no-renames", from, to], ROOT)
        .split("\n")
        .filter((f) => f !== ""),
    tests: async (folder, version) => {
      const out = path.join(folder, "bundle");
      fs.mkdirSync(out, { recursive: true });
      const built = spawnSync(process.execPath, ["packages/journey/build.ts", out, version], {
        cwd: ROOT,
        encoding: "utf8",
      });
      if (built.status !== 0)
        throw new Error(`the journey's build failed: ${tail(`${built.stdout}${built.stderr}`)}`);
      await stageGate(folder, path.join(out, JOURNEY));
    },
    queueBusy: () => queueBusyIn(readState(ROOT).state),
    hostedCheck: (commit) => git(["show", `${commit}:.github/workflows/check.yml`], ROOT),
    saved: (commit) => savedAt(commit, ROOT),
    writeSaved: (commit, version, to) => writeSavedAt(commit, version, to, ROOT),
    machine: machineOf,
    load: () => os.loadavg()[0] ?? 0,
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    realSite: (commit, args, log, tree) => {
      // A run that died leaves its checkout, registered or not.
      if (fs.existsSync(tree)) {
        if (!gitOk(["worktree", "remove", "--force", tree], ROOT))
          fs.rmSync(tree, { recursive: true, force: true });
      }
      git(["worktree", "prune"], ROOT);
      fs.mkdirSync(path.dirname(tree), { recursive: true });
      git(["worktree", "add", "-q", "--detach", tree, commit], ROOT);
      const out = fs.openSync(log, "w");
      try {
        const [program = "sh", ...words] = realSiteCommand(
          tree,
          args,
          process.env[REAL_SITE_SCRIPT],
        );
        const ran = spawnSync(program, words, {
          cwd: tree,
          stdio: ["ignore", out, out],
          env: { ...process.env, ARROXY_HEAVY_FIRST: "1" },
        });
        if (ran.error !== undefined) throw ran.error;
        return ran.status ?? -1;
      } finally {
        fs.closeSync(out);
        git(["worktree", "remove", "--force", tree], ROOT);
      }
    },
  };
};

/**
 * Whether the landing queue's `state` has an entry waiting or joining, or is
 * stopped: the queue's own idleness (`idleQueue`), not its stacks, since the
 * state keeps the last stack pushed, with the run it saw, after that stack
 * has landed.
 */
export const queueBusyIn = (state: State): boolean => !idleQueue(state);

/** The version the parent is built as: below the candidate's, a plain x.y.z. */
export const parentVersion = (version: string): string => {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  if (patch > 0) return `${major}.${minor}.${patch - 1}`;
  if (minor > 0) return `${major}.${minor - 1}.999`;
  return `${major - 1}.999.999`;
};

/** The run number the gate's dispatch `label` recorded, if it made one. */
const dispatchedRun = (r: Record, label: string): number | undefined => {
  const row = r.rows.find((x) => x.key === dispatchKey(label));
  return row === undefined ? undefined : Number(row.run);
};

/**
 * The runs of release build `label` the record names, one per try
 * (`tryLabel`), oldest first: a build has a second try only when its first
 * was passed over.
 */
const triesOf = (r: Record, label: string): ReadonlyArray<number> => {
  const runs: Array<number> = [];
  for (;;) {
    const run = dispatchedRun(r, tryLabel(label, runs.length + 1));
    if (run === undefined) return runs;
    runs.push(run);
  }
};

/** Workflows the gate starts and no one else should; `check.yml` is anyone's. */
const GATE_ONLY: ReadonlySet<string> = new Set([RELEASE_WORKFLOW, MUTANTS]);

/** Where the gate starts a run of one workflow with its inputs: Forgejo's CI or GitHub's. */
interface Starter {
  readonly host: "Forgejo" | "GitHub";
  /** Where its other dispatches are looked for, as the refusal names it. */
  readonly scope: string;
  /** Those dispatches of the workflow that haven't ended. */
  readonly going: () => Promise<
    ReadonlyArray<{ readonly number: number; readonly status: string; readonly url: string }>
  >;
  /** Starts the run, answering the number the record names it by. */
  readonly start: () => Promise<number>;
}

const onForgejoCI = (
  f: GateForgejo,
  workflow: string,
  sha: string,
  inputs: Readonly<globalThis.Record<string, string>>,
  ref = sha,
): Starter => ({
  host: "Forgejo",
  scope: `at ${sha}`,
  going: async () =>
    (await f.runs(sha))
      .filter(
        (run) =>
          run.workflow_id === workflow &&
          run.trigger_event === "workflow_dispatch" &&
          isGoing(run.status),
      )
      .map((run) => ({ number: run.index_in_repo, status: run.status, url: run.html_url })),
  start: async () => {
    const number = await f.dispatch(workflow, ref, inputs);
    // A branch may have moved on since it was read: its run then tests another commit.
    if (ref !== sha && !(await f.runs(sha)).some((run) => run.index_in_repo === number))
      throw new Error(`run ${number} of ${workflow} on ${ref} isn't of ${sha}: ${ref} moved on`);
    return number;
  },
});

/** GitHub's `release.yml` at `sha`, run on `main`, which names its commit among its inputs; its id is its number. */
const onGitHubCI = (
  g: GateGitHub,
  sha: string,
  inputs: Readonly<globalThis.Record<string, string>>,
): Starter => ({
  host: "GitHub",
  scope: "on main",
  going: async () =>
    (await g.going()).map((run) => ({ number: run.id, status: run.status, url: run.html_url })),
  start: () => g.dispatch({ commit: sha, ...inputs }),
});

/**
 * The gate's run `label` of `workflow` at `sha`: the one its dispatch row
 * names, or a new one, recorded before anything else happens.  A gate-only
 * workflow isn't started while a dispatch of it that no record's row
 * names still runs: a command that stopped before its row left that run
 * holding a runner, which no record shows.
 */
const ensureRun = async (
  c: Config,
  r: Open,
  label: string,
  workflow: string,
  sha: string,
  inputs: Readonly<globalThis.Record<string, string>>,
  ci: Starter,
): Promise<{ readonly number: number; readonly started: boolean }> => {
  const had = dispatchedRun(r, label);
  if (had !== undefined) return { number: had, started: false };
  if (GATE_ONLY.has(workflow)) {
    const named = new Set(
      records(c).flatMap((x) =>
        [...x.setAside, ...x.rows]
          .filter((row) => row.key.startsWith(dispatchKey("")))
          .map((row) => Number(row.run)),
      ),
    );
    const orphan = (await ci.going()).find((run) => !named.has(run.number));
    if (orphan !== undefined)
      throw new Error(
        `${workflow} run ${orphan.number} ${ci.scope} is ${orphan.status}, and no record names it: a gate command that stopped before its row, or one started by hand: check it in ${ci.host} (${orphan.url}) and cancel it before the gate starts another`,
      );
  }
  const number = await ci.start();
  appendRow(c, r.file, {
    key: dispatchKey(label),
    phase: "ended",
    where: sha,
    run: String(number),
    start: now(),
    end: now(),
    verdict: "dispatched",
    note: `${ci.host} ${workflow} ${Object.entries(inputs)
      .map(([k, v]) => `${k}=${v || "''"}`)
      .join(" ")}`,
  });
  return { number, started: true };
};

/**
 * The runs of the full suite on GitHub's machines that tested the
 * release's own tree, judged (`hosted.ts`), but those the record has judged
 * and no one re-ran since.  None on a dry run, which has no cut.
 */
const hostedChecks = async (reach: Reach, r: Record): Promise<ReadonlyArray<Judged<GateRun>>> => {
  const tree = r.header.cut?.tree;
  if (tree === undefined) return [];
  const g = reach.github();
  const had = new Set([...r.setAside, ...r.rows].map((row) => row.key));
  const runs = (await g.checks(tree)).filter(
    (run) => run.run_attempt > 1 || !had.has(ciKey(HOSTED_CHECK, run.id)),
  );
  if (runs.length === 0) return [];
  const plan = planOf(reach.hostedCheck(r.header.commit));
  const judged: Array<Judged<GateRun>> = [];
  // One run at a time: each reads a log per job.
  for (const run of runs)
    judged.push(
      judgeHosted(run, run.status === "completed" ? await g.checkJobs(run.id) : [], plan, tree),
    );
  return judged;
};

/**
 * Judges every counted run of the candidate, GitHub's runs of the full suite
 * on its tree, and the gate's release build of its parent, appends the rows
 * that ended, and answers the keys of the runs still going.
 */
const sweep = async (c: Config, reach: Reach, r: Open): Promise<ReadonlySet<string>> => {
  const f = reach.forgejo;
  const builds = await buildHost(reach, r.header).judge(r);
  const runs: Array<GateRun> = [...(await f.runs(r.header.commit)), ...builds.runs];
  const statuses = [...(await f.statuses(r.header.commit)), ...(await f.statuses(r.header.parent))];
  // Of a fixed test's commit, only the runs the gate started there are the candidate's.
  const own = r.rows.filter((row) => STEP1_RUNS.some((label) => row.key === dispatchKey(label)));
  for (const at of new Set(own.map((row) => row.where).filter((x) => x !== r.header.commit))) {
    runs.push(
      ...(await f.runs(at)).filter((run) =>
        own.some((row) => row.where === at && row.run === String(run.index_in_repo)),
      ),
    );
    statuses.push(...(await f.statuses(at)));
  }
  const judged = [
    ...judgeCommit(runs, await f.tasks(runs), statuses),
    ...(await hostedChecks(reach, r)),
    ...builds.judged,
  ];
  const { rows, going } = sweepRows(r, judged, now());
  for (const row of rows) appendRow(c, r.file, row);
  return new Set(going);
};

const sha256 = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/**
 * What in a downloaded build fails its sums: each file a sums file lists
 * whose bytes don't match, each of `expected` it doesn't list, and the
 * sums file itself when missing or empty.
 */
export const checkSums = (
  folder: string,
  sums: string,
  expected: ReadonlyArray<string> = [],
): ReadonlyArray<string> => {
  const file = path.join(folder, sums);
  const lines = fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l !== "")
    : [];
  if (lines.length === 0) return [sums];
  const listed = new Set<string>();
  const bad = lines.flatMap((l) => {
    const [hash, name = ""] = l.split("  ");
    listed.add(name);
    const there = path.join(folder, name);
    return fs.existsSync(there) && sha256(there) === hash ? [] : [name];
  });
  return [...bad, ...expected.filter((name) => !listed.has(name))];
};

/** Draft `<prefix><run>`, if Forgejo still has it. */
const draftOf = async (f: GateForgejo, prefix: string, run: number) =>
  (await f.drafts()).find((d) => d.tag_name === `${prefix}${run}`);

/** Downloads draft `<prefix><run>` into `folder`, unless a download already put it there. */
const download = async (f: GateForgejo, prefix: string, run: number, folder: string) => {
  const draft = await draftOf(f, prefix, run);
  if (draft === undefined) {
    if (fs.existsSync(folder)) return;
    throw new Error(`run ${run} left no draft ${prefix}${run}, and nothing of it was downloaded`);
  }
  fs.mkdirSync(folder, { recursive: true });
  for (const a of draft.assets) await f.download(a, path.join(folder, a.name));
};

/**
 * Merges each runner's part of the sums in `folder` into the one file, as
 * release-build's `sums` does on GitHub: a dry run's draft keeps them apart
 * (.forgejo/workflows/release.yml says why).  Parts that don't merge leave
 * no sums, so the build is recorded red.
 */
const mergeParts = async (folder: string) => {
  const names = fs.readdirSync(folder);
  try {
    const { merged, parts } = await mergedSums(names, (n) =>
      fs.readFileSync(path.join(folder, n), "utf8"),
    );
    if (parts.length > 0)
      for (const [name, text] of merged) fs.writeFileSync(path.join(folder, name), text);
  } catch (e) {
    console.error(`the draft's sums don't merge: ${e instanceof Error ? e.message : String(e)}`);
  }
};

/** Deletes draft `<prefix><run>` once its files are recorded. */
const dropDraft = async (f: GateForgejo, prefix: string, run: number) => {
  const draft = await draftOf(f, prefix, run);
  if (draft !== undefined) await f.deleteDraft(draft.id);
};

type Inputs = Readonly<globalThis.Record<string, string>>;

/**
 * The runs alone red run `red`'s failed files take, as `manual.yml`'s inputs:
 * the record's, once it has them, since a later run of the commit replaces
 * the reports they are read from.
 */
const racesOf = async (
  c: Config,
  f: GateForgejo,
  key: string,
  red: Row,
): Promise<ReadonlyArray<Inputs>> => {
  const r = current(c);
  const had = r.rows.find((row) => row.key === raceKey(red.run, "files"));
  if (had !== undefined) return JSON.parse(had.note) as ReadonlyArray<Inputs>;
  const no = (why: string) => new Error(`${key} can't pass alone: ${why}`);
  const own = (await f.runs(r.header.commit)).find((x) => String(x.index_in_repo) === red.run);
  if (own === undefined) throw no(`run ${red.run} isn't one of the candidate's commit`);
  if (own.status !== "failure") throw no(`run ${red.run} ended ${own.status}, not in failure`);
  const found = passesFor(failuresOf(own, await f.statuses(r.header.commit)), await f.tasks([own]));
  if ("refused" in found) throw no(found.refused);
  appendRow(c, r.file, {
    key: raceKey(red.run, "files"),
    phase: "ended",
    where: red.where,
    run: red.run,
    start: now(),
    end: now(),
    verdict: "passed_over",
    note: JSON.stringify(found.passes),
  });
  return found.passes;
};

/** How one file's runs alone stand: its latest run, `last`, and what that showed. */
interface Stand {
  readonly inputs: Inputs;
  readonly runner: string;
  readonly file: string;
  readonly label: string;
  readonly tries: number;
  readonly last: number | undefined;
  readonly run: GateRun | undefined;
  readonly said: ReadonlyArray<string>;
  readonly how: "passed" | "failed" | "none" | "going";
}

/**
 * `repeat --cause race`: starts a run alone of each file that failed red run
 * `key`, those of one runner one after another, since the next one's report
 * replaces the last's; once each ended (`showed`) records the red run as
 * unsteady, or a file's one more failure, which no further try undoes.
 */
const passAlone = async (
  c: Config,
  f: GateForgejo,
  key: string,
  evidence: string,
): Promise<void> => {
  const may = mayRace(current(c), key);
  if ("refused" in may) throw new Error(`${key} can't pass alone: ${may.refused}`);
  const { red } = may;
  const races = await racesOf(c, f, key, red);
  const r = current(c);
  const sha = r.header.commit;
  const runs = await f.runs(sha);
  const statuses = await f.statuses(sha);
  // Whether a later run of the same runner wrote its report over `run`'s.
  const replaced = (run: GateRun, runner: string) =>
    statuses.some(
      (x) =>
        x.context === reportContext(`manual ${runner}`) &&
        Number(/\d+$/.exec(x.target_url)?.[0]) > run.index_in_repo,
    );
  // How each stands, all of them before any row: one file's end never hides another's failure.
  const stands: Array<Stand> = [];
  for (const [i, inputs] of races.entries()) {
    const { runner = "", file = "" } = inputs;
    const label = `race-${red.run}-${i + 1}`;
    const tries = triesOf(r, label);
    const last = tries.at(-1);
    const run = runs.find((x) => x.index_in_repo === last);
    const ended = run !== undefined && !isGoing(run.status);
    const said = ended ? failuresOf(run, statuses) : [];
    const how = ended
      ? showed(run.status, said, await f.tasks([run]), replaced(run, runner))
      : last === undefined
        ? "none"
        : "going";
    stands.push({ inputs, runner, file, label, tries: tries.length, last, run, said, how });
  }
  const ends = (x: Stand, what: "broke" | "unjudged", note: string) =>
    appendRow(c, r.file, {
      key: raceKey(red.run, what),
      phase: "ended",
      where: red.where,
      run: String(x.last),
      start: x.run!.created,
      end: now(),
      verdict: "passed_over",
      note: `${x.file} alone: ${note}`,
    });
  const broke = stands.find((x) => x.how === "failed");
  if (broke !== undefined) {
    ends(broke, "broke", broke.said[1]?.trim() ?? `ended ${broke.run!.status}`);
    throw new Error(
      `${key} stays red: ${broke.file} didn't pass alone in run ${broke.last}, so it is a break`,
    );
  }
  const silent = stands.find((x) => x.how === "none" && x.tries >= RACE_TRIES);
  const going = stands.flatMap((x) => (x.how === "going" ? [x.last!] : []));
  if (silent !== undefined && going.length === 0) {
    ends(silent, "unjudged", `${silent.tries} runs ended with no verdict`);
    throw new Error(
      `${key} stays red: ${silent.tries} runs alone of ${silent.file} ended with no verdict, the last ${silent.last}; find what stopped them, and if it was no fault of Arroxy's set ${key} aside for it (--cause machine, network or github)`,
    );
  }
  const busy = new Set(stands.flatMap((x) => (x.how === "going" ? [x.runner] : [])));
  for (const x of stands) {
    if (silent !== undefined || x.how !== "none" || busy.has(x.runner)) continue;
    busy.add(x.runner);
    const on = onForgejoCI(f, PROBE_WORKFLOW, sha, x.inputs);
    const label = tryLabel(x.label, x.tries + 1);
    going.push((await ensureRun(c, current(c), label, PROBE_WORKFLOW, sha, x.inputs, on)).number);
  }
  const passed = stands.flatMap((x) => (x.how === "passed" ? [x.last!] : []));
  if (going.length > 0) {
    console.log(
      `${passed.length} of ${races.length} runs alone passed; run ${going.join(", ")} goes on: give the same command again once it ended`,
    );
    return;
  }
  // Run again since its plan was made, it has a result of its own that no row tells.
  const own = runs.filter((x) => String(x.index_in_repo) === red.run);
  if (ranAgain(await f.tasks(own)))
    throw new Error(`${key} stays red: a job of run ${red.run} was run again`);
  const files = [...new Set(races.map((x) => x["file"]!))];
  const row = unsteadyRow(r, red, passed.map(String), files, evidence, now());
  appendRow(c, r.file, row);
  const n = unsteadyOf(row)?.n;
  console.log(
    `${key} counts as passed, its failure as unsteady ${n}: read it from the failed job's evidence, then pnpm gate read ${n} test|app|blocks <why>`,
  );
};

/**
 * Deletes the Forgejo release drafts a closed dry run leaves, and any
 * older ones: those of its own builds, and those of runs before its first,
 * which no open record can name since one record is open at a time.  A
 * dry run's drafts are its builds' packages, gigabytes each, so the ones a
 * killed or abandoned run left would fill the host's disk.  Newer drafts
 * and the mutants' are kept.  A build still going when its record is
 * abandoned leaves its draft after the sweep, for the next dry run's close
 * to delete as an older one.
 */
const sweepDrafts = async (f: GateForgejo, r: Record): Promise<void> => {
  const own = [...r.setAside, ...r.rows]
    .filter((row) => row.key.startsWith(dispatchKey("release-")))
    .map((row) => Number(row.run))
    .filter((n) => Number.isInteger(n));
  if (own.length === 0) return;
  const first = Math.min(...own);
  for (const d of await f.drafts()) {
    const run = Number(new RegExp(`^${DRAFT}(\\d+)$`).exec(d.tag_name)?.[1] ?? NaN);
    if (Number.isInteger(run) && (own.includes(run) || run < first)) await f.deleteDraft(d.id);
  }
};

/** The draft a release build left. */
interface BuildDraft {
  /** Puts its files in `folder`, unless it is gone and a download already put them there. */
  readonly download: (folder: string) => Promise<void>;
  /**
   * Once its row is recorded, or its run ended red or passed over: deletes it whole,
   * unless it is a release's and `green`, when only the files for the gate
   * go, which `folder`'s `SHA256SUMS-gate` lists, so it holds what
   * `publish-check` passes.  Does nothing when that is done.
   */
  readonly drop: (folder: string, green: boolean) => Promise<void>;
}

type BuildInputs = { readonly version: string; readonly feed: string };

/** The row of a dry run built without the Mac's packages (`build --without-mac`). */
const WITHOUT_MAC = "build/mac";

/**
 * Where a record's release builds run, and every way the two hosts
 * differ.  A release's run on GitHub, where it is built and signed,
 * and its candidate's draft is the release's, `v<version>`, which the
 * maintainer publishes once the gate passes.  A dry run's run on Forgejo,
 * whose keyless builds serve only until the history rewrite puts `next`'s
 * commits on GitHub's `main`, which `release.yml` builds from.
 */
interface BuildHost {
  /** Starts the build of `sha`. */
  readonly starter: (sha: string, inputs: Readonly<globalThis.Record<string, string>>) => Starter;
  /**
   * The gate's builds of `r` to judge beside the commit's own Forgejo
   * runs: Forgejo's parent build, among the parent's runs, or GitHub's
   * builds, judged.
   */
  readonly judge: (r: Record) => Promise<{
    readonly runs: ReadonlyArray<GateRun>;
    readonly judged: ReadonlyArray<Judged<GateRun>>;
  }>;
  /** The draft build `run` left. */
  readonly draft: (run: number, inputs: BuildInputs) => Promise<BuildDraft>;
  /** The tag of the release's draft, which `publish-check` checks; none on a dry run. */
  readonly release: string | undefined;
  /** Deletes the release's draft whole while it is still a draft: the gate didn't pass it. */
  readonly discard: () => Promise<void>;
}

const buildHost = (reach: Reach, header: Header): BuildHost => {
  const f = reach.forgejo;
  if (header.dryRun)
    return {
      starter: (sha, inputs) => onForgejoCI(f, RELEASE_WORKFLOW, sha, inputs),
      judge: async (r) => {
        const parentBuild = dispatchedRun(r, "release-parent");
        return {
          runs: (await f.runs(r.header.parent)).filter((run) => run.index_in_repo === parentBuild),
          judged: [],
        };
      },
      draft: async (run) => ({
        download: async (folder) => {
          await download(f, DRAFT, run, folder);
          await mergeParts(folder);
        },
        drop: () => dropDraft(f, DRAFT, run),
      }),
      release: undefined,
      discard: async () => {},
    };
  const release = draftTag({ github: true, prefix: DRAFT, run: "", version: header.version }).tag;
  const draftOn = async (tag: string) => {
    const found = await reach.github().releases.byTag(tag);
    return found?.draft === true ? found : undefined;
  };
  return {
    starter: (sha, inputs) => onGitHubCI(reach.github(), sha, inputs),
    judge: async (r) => ({
      runs: [],
      judged: await Promise.all(
        (["candidate", "parent"] as const).flatMap((label) => {
          const sha = label === "candidate" ? builtAt(r.header) : r.header.parent;
          // Each try, since someone may re-run one that was passed over.
          return triesOf(r, `release-${label}`).map(async (id) => {
            const g = reach.github();
            const run = await g.run(id);
            const failed = run.status === "completed" && run.conclusion !== "success";
            return judgeGitHub(run, sha, failed ? await g.gotNoRunner(id) : undefined);
          });
        }),
      ),
    }),
    draft: async (run, inputs) => {
      const { releases, run: runOf } = reach.github();
      const { tag, release: isRelease } = draftTag({
        github: true,
        prefix: DRAFT,
        run: String((await runOf(run)).run_number),
        ...inputs,
      });
      const draft = await draftOn(tag);
      return {
        download: async (folder) => {
          if (draft === undefined) {
            if (fs.existsSync(folder)) return;
            throw new Error(
              `GitHub's run ${run} left no draft ${tag}, and nothing of it was downloaded`,
            );
          }
          fs.mkdirSync(folder, { recursive: true });
          for (const a of await releases.assets(draft.id))
            fs.writeFileSync(path.join(folder, a.name), await releases.read(draft.id, a));
        },
        drop: async (folder, green) => {
          if (draft === undefined) return;
          if (!isRelease || !green) return releases.drop(draft.id);
          const gateOnly = new Set([
            GATE_SUMS,
            ...parseSums(fs.readFileSync(path.join(folder, GATE_SUMS), "utf8")).keys(),
          ]);
          for (const a of await releases.assets(draft.id))
            if (gateOnly.has(a.name)) await releases.remove(draft.id, a);
        },
      };
    },
    release,
    discard: async () => {
      const draft = await draftOn(release);
      if (draft !== undefined) await reach.github().releases.drop(draft.id);
    },
  };
};

/** A Stryker JSON report's count of mutants by status. */
const mutantCounts = (file: string): string => {
  const report = JSON.parse(fs.readFileSync(file, "utf8")) as {
    readonly files: globalThis.Record<
      string,
      { readonly mutants: ReadonlyArray<{ readonly status: string }> }
    >;
  };
  const counts = new Map<string, number>();
  for (const f of Object.values(report.files))
    for (const m of f.mutants) counts.set(m.status, (counts.get(m.status) ?? 0) + 1);
  return [...counts].map(([status, n]) => `${n} ${status}`).join(", ");
};

/**
 * Each journey step's limit on a clean machine, in seconds: under its own
 * limits, so a hung step fails in the report rather than leave SSH
 * waiting, and well past a first start, which there waits on the machine's
 * scan of the new files.
 */
const STEP_LIMIT = "60";
/**
 * A real candidate's step limit: its download sets up the tools first, which
 * the journey allows 15 minutes (`LIMITS` in journey.ts), and a step's own
 * limit still holds when this is higher: every step then keeps its own
 * limit, which is looser than a dry run's 60 seconds for the rest of the
 * steps too.
 */
const DOWNLOAD_STEP_LIMIT = "900";

/**
 * The words that make a journey download on a real candidate, and its step
 * limit: its packages carry the published tools list, so the journey
 * downloads the config's link with them.  A dry run's packages carry none:
 * no link, and the download is skipped.  Throws when a real candidate's
 * config names no link, before anything is touched.
 */
const downloading = (
  c: Config,
  r: Record,
): { readonly link: ReadonlyArray<string>; readonly limit: string } => {
  if (r.header.dryRun) return { link: [], limit: STEP_LIMIT };
  if (c.link === undefined)
    throw new Error(
      `${title(r.header)} is a release's: its journey downloads a link with the tools its package carries, and the gate's config names none ("link")`,
    );
  return { link: ["--link", c.link], limit: DOWNLOAD_STEP_LIMIT };
};
/**
 * Old Arroxy 0.7.4's published packages and `SHA256SUMS`, downloaded from its
 * public release and checked against it, kept outside the repo and installed
 * only on the test machines; `ARROXY_GATE_OLD_ARROXY` names another folder.
 */
const oldArroxy = () =>
  process.env["ARROXY_GATE_OLD_ARROXY"] ??
  path.join(os.homedir(), "code", "local", "arroxy-gate-fixtures", "0.7.4");
/** The folder step 2 installs a package in, on its machine. */
const APP = inWork("app");
const REPORT = inWork("report.json");
/**
 * The packages that install an `arroxy` command: only an app on the user's
 * own data folder gets one (the shell's `command.ts`, its header), so not the
 * portable build, an AppImage, a Flatpak or the zip.
 */
const WITH_COMMAND: ReadonlySet<string> = new Set(["installer", "tar.gz", "dmg"]);
/**
 * Waits until `look` stops throwing: a file the machine's feed server writes
 * once it listens; a server that has `failed` is not waited for.
 */
const listening = async (look: () => unknown, failed: () => string | undefined): Promise<void> => {
  for (let tries = 0; ; tries++) {
    const ended = failed();
    if (ended !== undefined) throw new Error(`the feed's server ${ended}`);
    try {
      look();
      return;
    } catch (e) {
      if (tries >= 30) throw new Error(`the feed never listened: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
};
/** Each OS's feed file, as electron-builder names it. */
const FEED_OF: { readonly [os: string]: string } = {
  win: "latest.yml",
  linux: "latest-linux.yml",
  mac: "latest-mac.yml",
};

/**
 * The files of `folder` that `os`'s feed file there names (its `url` and
 * `path` entries): what an app on that OS downloads as an update from the
 * app.  A Mac bundle updates from a zip, not from the disk image a person
 * installs.  Throws, naming it, for a file the feed names that `folder`
 * lacks or that isn't a plain file name, so step 3 fails saying so rather
 * than as the app's "couldn't be fetched".
 */
const updateFiles = (folder: string, os: string): ReadonlyArray<string> => {
  const feed = FEED_OF[os];
  if (feed === undefined) throw new Error(`no feed file is known for ${os}`);
  const text = fs.readFileSync(path.join(folder, feed), "utf8");
  const named = [...text.matchAll(/^\s*(?:-\s+)?(?:url|path):\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map(
    (m) => m[1]!,
  );
  return [...new Set(named)].map((f) => {
    const plain = path.basename(f) === f && f !== "." && f !== ".." && !/[\\:]/.test(f);
    if (!plain) throw new Error(`${feed} names ${f}, which isn't a file name`);
    const at = path.join(folder, f);
    if (!fs.existsSync(at))
      throw new Error(`${feed} names ${f}, which the candidate's build lacks`);
    return at;
  });
};

// Judges a take of the update: throws what went wrong, and otherwise answers
// a note for each of the app's quit and its reopening that took over 3
// minutes.  Those pass (take.ts), but a user would meet the wait.
const SLOW_UPDATE_MS = 3 * 60_000;
const tookUpdate = (taken: TakeReport): ReadonlyArray<string> => {
  if (!taken.passed)
    throw new Error(
      taken.steps
        .filter((s) => s.verdict !== "passed")
        .map(
          (s) => `${s.name} ${s.verdict}: ${String(s.detail["message"] ?? s.detail["why"] ?? "")}`,
        )
        .join("; "),
    );
  return taken.steps
    .filter((s) => (s.name === "exit" || s.name === "relaunch") && s.ms > SLOW_UPDATE_MS)
    .map((s) => `SLOW UPDATE: its ${s.name} took ${Math.ceil(s.ms / 1000)} s, over 180 s`);
};

/** The scan by Microsoft Defender, put on a Windows machine by name, and what it exits with for a flagged file. */
const DEFENDER_SCRIPT = "defender.ps1";
const DEFENDER_FILE = path.join(ROOT, "scripts", DEFENDER_SCRIPT);
const DEFENDER_FLAGS = 3;
/** The Windows machines' feed server, a script beside this file, put on the machine by name. */
const FEED_SERVER = "feed-server.ps1";
const FEED_SERVER_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), FEED_SERVER);
/** The one manager command step 3 follows: the Flatpak's update of an app by its id. */
/** What the Flatpak's update script exits with when its app names no repository to update from. */
const FLATPAK_NO_ORIGIN = 3;
/** Where 0.7.4's Flatpak keeps its binary in its sandbox, which isn't where the candidate's is. */
const OLD_FLATPAK_APP = "/app/arroxy.bin";
/** What a dry run can't test, which release day does. */
class NotProvable extends Error {}
const FLATPAK_UPDATE = /^flatpak update [A-Za-z0-9._-]+$/;
/**
 * The journey's argument for a package that installs the command: its
 * start isn't done until a new terminal finds it, which the app puts there
 * after its core answers, as late as 14 s after a first start on a clean
 * Windows (PowerShell's first run).  So step 2's run doesn't quit, nor
 * step 8 look, before a user's terminal would have it.
 */
const commandArgs = (packages: ReadonlyArray<PackageRow>, file: string) =>
  WITH_COMMAND.has(packages.find((p) => p.file === file)?.name ?? "")
    ? ["--expect-command", "yes"]
    : [];
const SKIPPED = "download skipped: a dry run's packages carry no tools";
/** Why a real candidate's step 4 runs no download (its comment). */
const NO_LINK = "download not run: its journey is given no link, steps 2 and 3 download";
/**
 * What an update step's note says of downloads: a dry run's packages carry
 * no tools, so none was there to survive; a real candidate's updated app
 * downloaded the link, but what the older app had downloaded isn't checked.
 */
const survival = (link: ReadonlyArray<string>) =>
  link.length === 0
    ? `${SKIPPED}, so no download or queued task was there to survive the update`
    : "the updated app's download passed; the older app's library and queue aren't checked after the update";
// The Mac's 1-minute load an emulated row waits to fall under, at most
// how long it waits, and how often it looks (`emulated`).
const LOAD_LINE = 10;
const LOAD_WAIT = 60 * 60_000;
const LOAD_LOOK = 30_000;
/** Whether the gate runs package `p` under Rosetta (`emulated`). */
const translated = (p: Placed | undefined) => p !== undefined && forIntelMac(p);

/**
 * An x64 macOS package runs here under Rosetta on an Apple Silicon Mac,
 * which a real Intel Mac doesn't: the app's first run is translated (20 s
 * measured), and a clone whose cores the Mac's load starves runs even the
 * translated daemon past the shell's 10 s limit for its start (`startSeconds`,
 * contract/handshake.ts).  So before such a package's journey the gate waits while this
 * Mac's 1-minute load is `LOAD_LINE` or more, for at most `LOAD_WAIT`,
 * saying so, then goes on; and given `warm`, which runs the app with its
 * arguments, on a clone that hasn't run the app, runs it once in Node mode,
 * untimed, which translates it.  It returns what the row's note says of
 * both; nothing for any other package, which it leaves as is.
 */
const emulated = async (
  reach: Reach,
  p: Placed | undefined,
  warm?: (args: ReadonlyArray<string>) => { readonly code: number },
): Promise<ReadonlyArray<string>> => {
  if (!translated(p)) return [];
  let waited = 0;
  let load = reach.load();
  if (load >= LOAD_LINE)
    console.log(
      `waiting for this Mac's load (${load.toFixed(1)}) to fall under ${LOAD_LINE} before ${p?.file}, at most an hour`,
    );
  while (load >= LOAD_LINE && waited < LOAD_WAIT) {
    await reach.pause(LOAD_LOOK);
    waited += LOAD_LOOK;
    load = reach.load();
  }
  if (waited > 0) console.log(`this Mac's load is ${load.toFixed(1)}: going on`);
  const said = [
    `Mac load ${load.toFixed(1)}${waited === 0 ? "" : ` after ${Math.round(waited / 60_000)} min waiting`}${load >= LOAD_LINE ? `, still at or over ${LOAD_LINE}` : ""}`,
  ];
  if (warm === undefined) return said;
  const since = Date.now();
  const { code } = warm(["--version"]);
  return [
    ...said,
    `Rosetta warm-up ${Math.round((Date.now() - since) / 1000)} s${code === 0 ? "" : `, exited ${code}`}`,
  ];
};

/**
 * A real-site run's note: its exit code, vitest's count of tests, the
 * failed tests by name (five at most), and real-site.sh's line for each
 * site saying whether it is signed in, with the `real-site-vm:` lines of
 * another script the run used.
 */
export const realSiteNote = (code: number, output: string): string => {
  const lines = output
    // oxlint-disable-next-line no-control-regex -- vitest's colours
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n")
    .map((l) => l.trim());
  const tests = lines
    .find((l) => /^Tests\s/.test(l))
    ?.replace(/^Tests\s+/, "")
    .replaceAll(/\s*\|\s*/g, ", ");
  const failed = [
    ...new Set(lines.filter((l) => l.startsWith("FAIL ")).map((l) => l.slice(5).trim())),
  ];
  const sites = lines
    .filter((l) => l.startsWith("real-site: ") || l.startsWith("real-site-vm: "))
    .map((l) => l.slice(l.indexOf(": ") + 2));
  return [
    `exit ${code}`,
    tests === undefined ? "vitest counted no tests" : `tests: ${tests}`,
    ...(failed.length === 0
      ? []
      : [
          `failed: ${failed.slice(0, 5).join(", ")}${failed.length > 5 ? ` and ${failed.length - 5} more` : ""}`,
        ]),
    ...sites,
  ].join("; ");
};

/** A package of the candidate's table with what places it on a machine. */
type Placed = PackageRow & { readonly os: string; readonly arch: string };

/**
 * Package `file` of the candidate a user installs, its machine and that
 * machine's scripts' names; throws when the candidate's table doesn't list
 * it or the config names no machine for it.
 */
const onMachine = (c: Config, reach: Reach, r: Record, file: string) => {
  const packages = packagesOf(c, r) as ReadonlyArray<Placed> | undefined;
  if (packages === undefined)
    throw new Error("the candidate's build isn't downloaded: pnpm gate build");
  const installed = packages.filter((p) => p.install.by !== "updater");
  const p = installed.find((x) => x.file === file);
  if (p === undefined)
    throw new Error(
      `${file} isn't a package of the candidate a user installs: ${installed.map((x) => x.file).join(", ")}`,
    );
  const name = `${p.os}-${p.arch}`;
  const config = c.machines[name];
  if (config === undefined)
    throw new Error(`the gate's config names no machine ${name}, which ${file} needs`);
  const m = reach.machine(name, config);
  return {
    name,
    m,
    packages: installed,
    script: (which: keyof Scripts) => scriptFile(file, which, m.shell),
    // Lowercase words and dashes, which a VM's tag takes, so the machine's own tools show it.
    mark: `arroxy-gate-${title(r.header).replaceAll(" ", "-")}`,
    // Where the journey ran the app (install.ts, `Scripts`' node).
    session:
      p.os === "win"
        ? "SSH session 0"
        : p.os === "linux"
          ? "the logged-in desktop session"
          : "an SSH session",
  };
};

/** The packages whose step 2 started and whose uninstall isn't recorded: each holds its machine. */
const holding = (r: Record): ReadonlyArray<string> =>
  r.rows
    .filter((row) => row.phase === "started" && row.key.startsWith("2/"))
    .map((row) => row.key.slice("2/".length))
    .filter((f) => !r.rows.some((row) => row.key === `uninstall/${f}`));

/** The rows of steps 3 to 5 and Defender's that started and haven't ended, as their step and package: each holds its machine while it runs. */
const runningFresh = (r: Record): ReadonlyArray<{ readonly step: string; readonly file: string }> =>
  r.rows
    .filter(
      (row) =>
        row.phase === "started" && /^([345]|defender)\//.test(row.key) && row.key !== NONE_OLDER,
    )
    .filter((row) => !r.rows.some((o) => o.key === row.key && o.phase === "ended"))
    .map((row) => {
      const [step = "", file = ""] = row.key.split("/");
      return { step, file };
    });

/** Why machine `name` can't take another check now, or undefined: a step 2 not yet uninstalled, or a check on a fresh machine still running, holds it. */
const machineBusy = (
  r: Record,
  packages: ReadonlyArray<Placed>,
  name: string,
): string | undefined => {
  const onIt = (f: string) => {
    const q = packages.find((x) => x.file === f);
    return q === undefined || `${q.os}-${q.arch}` === name;
  };
  const step2 = holding(r).find(onIt);
  if (step2 !== undefined) return `${name} holds ${step2} until pnpm gate uninstall ${step2}`;
  const running = runningFresh(r).find((x) => onIt(x.file));
  if (running !== undefined)
    return `${name} is running step ${running.step} of ${running.file}, which releases it`;
  return undefined;
};

/**
 * Throws `errors`' first, or, when several, one naming each, so a later
 * failure never hides an earlier one; returns when there are none.
 */
const throwAll = (errors: ReadonlyArray<unknown>): void => {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1)
    throw new Error(errors.map((e) => (e as Error).message).join("; and then "));
};

/**
 * The note of a journey report's row, and whether it passed, as step 2
 * judges it.  The steps about old Arroxy count only when the run was given
 * one (`withOld`): a run without it skips them.  A real candidate's run
 * (`downloaded`) must have passed its download: skipped is failed there.
 */
const judged = (
  report: Report,
  session: string,
  withOld = false,
  downloaded = false,
  skipped = SKIPPED,
) => {
  const steps = report.steps.filter(
    (s) =>
      withOld || !(s.verdict === "skipped" && (s.name === "import" || s.name === "old_folder")),
  );
  // With no link, the download is skipped, which the note says rather than passing it.
  const noLink = (s: Report["steps"][number]) =>
    s.name === "download" && s.verdict === "skipped" && s.detail["why"] === "no link";
  // On a dry run, a download skipped for want of a link or of a ready core fails nothing of
  // its own; on a real candidate's run (`downloaded`) it fails, and so does a report with none.
  const failed = [
    ...steps.filter(
      (s) =>
        s.verdict !== "passed" &&
        !(!downloaded && s.name === "download" && s.verdict === "skipped"),
    ),
    ...(downloaded && !steps.some((s) => s.name === "download")
      ? [{ name: "download", verdict: "failed", ms: 0, detail: { code: "missing" } }]
      : []),
  ];
  const green = report.passed && failed.length === 0;
  const said = green
    ? `${steps
        .filter((s) => s.verdict === "passed")
        .map((s) => s.name)
        .join(", ")} passed`
    : `journey failed at ${failed
        .map((s) => {
          const code = s.detail["code"];
          return `${s.name} (${s.verdict}${typeof code === "string" ? ` ${code}` : ""})`;
        })
        .join(", ")}`;
  const body = [said, ...(!downloaded && steps.some(noLink) ? [skipped] : [])];
  return { green, body, note: [...body, session].join("; ") };
};

/** What `folder`'s SHA256SUMS lists as `file`'s sha256. */
const sumOf = (folder: string, file: string): string => {
  const line = fs
    .readFileSync(path.join(folder, SUMS), "utf8")
    .split("\n")
    .find((l) => l.endsWith(`  ${file}`));
  if (line === undefined) throw new Error(`${SUMS} lists no ${file}`);
  return line.slice(0, line.indexOf(" "));
};

/** What a step's one journey on a fresh machine is given, and what its row says of it. */
interface FreshRun {
  /** Files of this checkout copied beside the journey, for the machine `name`. */
  readonly beside: (name: string) => ReadonlyArray<string>;
  /** The journey's arguments besides its report, limit and log. */
  readonly argv: (name: string) => ReadonlyArray<string>;
  /** Whether the journey is given old Arroxy's folder (`judged`). */
  readonly withOld: boolean;
  /** Whether a real candidate's journey downloads the config's link too (`downloading`). */
  readonly downloads: boolean;
  /** What the note adds of the report of a run on the machine `name`. */
  readonly said: (report: Report, name: string) => ReadonlyArray<string>;
}

// How the user of step 5's saved database had answered old Arroxy's import
// question there: on two machines so, on the other two the other way.
const answeredOn = (machine: string) =>
  machine === "win-x64" || machine === "mac-x64" ? "startFresh" : "everything";

// The files steps 4 and 5 stage as old Arroxy's folder on machine `name`:
// the repo's settings of its system, the download list a real 0.7.4 wrote,
// and its Explore's cookies (`oldCookies`).
const OLD = path.join(ROOT, "packages", "core", "test", "old-arroxy");
const OLD_QUEUE = path.join(OLD, "queue-0.7.4.json");
const OLD_COOKIES = "Cookies";
const oldSettings = (name: string) =>
  path.join(
    OLD,
    name.startsWith("win-") ? "settings-0.7.4-windows.json" : "settings-0.7.4-changed.json",
  );
const oldArgs = (name: string): ReadonlyArray<string> => [
  "--old-arroxy",
  inWork(path.basename(oldSettings(name))),
  "--old-queue",
  inWork(path.basename(OLD_QUEUE)),
  "--old-cookies",
  inWork(OLD_COOKIES),
];

// Makes old Explore's cookie database in `folder` and answers its path: an
// invented sign-in at one site, for a month from now.
const oldCookies = (folder: string): string => {
  const file = path.join(folder, OLD_COOKIES);
  fs.mkdirSync(folder, { recursive: true });
  const made = fs.mkdtempSync(path.join(folder, "made-"));
  try {
    const store = oldStore(made, [
      {
        host: `.${SIGNED_IN.site}.com`,
        name: "sessionid",
        value: "invented",
        expires: Math.floor(Date.now() / 1000) + 30 * 86_400,
        secure: true,
        httpOnly: true,
      },
    ]);
    fs.copyFileSync(store, file);
  } finally {
    fs.rmSync(made, { recursive: true });
  }
  return file;
};
const oldFiles = (name: string, folder: string): ReadonlyArray<string> => [
  oldSettings(name),
  OLD_QUEUE,
  oldCookies(folder),
];

// What a row says of old Arroxy's data in a run's report: what came over, or
// was left behind, whether the window showed it, and whether the old folder
// stayed as it was.  Throws when the report has no word of the window, which
// was then never looked at, whatever else passed.
const saidOfOld = (report: Report): ReadonlyArray<string> => {
  const step = (n: string) => report.steps.find((x) => x.name === n);
  const imported = step("import")?.detail ?? {};
  const came = imported["came"] as
    | { settings?: number; profiles?: number; signInSource?: boolean }
    | undefined;
  const left = imported["left"] as ReadonlyArray<{ code: string }> | undefined;
  const behind = imported["leftBehind"] as ReadonlyArray<string> | undefined;
  const downloads = (
    imported["downloads"] as
      | { came?: { finished: number; unfinished: number; missing: number } }
      | undefined
  )?.came;
  const signIns = (
    imported["signIns"] as { sites?: ReadonlyArray<{ site: string; state: string }> } | undefined
  )?.sites;
  const seen = step("window");
  if (seen === undefined) throw new Error("the journey didn't look at the app's window");
  // A window that showed which file is gone, where the import counted none: only an emulated run gets there.
  const late = downloads?.missing === 0 && seen.verdict === "passed";
  const old = step("old_folder");
  const changed = old?.detail["changed"] as ReadonlyArray<string> | undefined;
  return [
    behind !== undefined
      ? `left behind: ${behind.join(", ")}`
      : came === undefined
        ? "nothing came over recorded"
        : `came: ${came.settings ?? 0} settings, ${came.profiles ?? 0} profiles${came.signInSource === true ? ", the sign-in source" : ""}${
            downloads === undefined
              ? ""
              : `, ${downloads.finished} finished downloads (${downloads.missing} with no file${late ? ", which an emulated core's look at a file can miss; Downloads says the gone one's files are missing" : ""}) and ${downloads.unfinished} unfinished`
          }${signIns === undefined ? "" : `, sign-ins: ${signIns.map((x) => `${x.site} ${x.state}`).join(", ")}`}`,
    ...(behind !== undefined
      ? []
      : [
          left === undefined
            ? "left: none recorded"
            : `left: ${left.map((l) => l.code).join(", ") || "nothing"}`,
        ]),
    seen.verdict === "passed"
      ? `after a restart the window shows ${behind === undefined ? "them" : "none of it"}, and nothing asks again`
      : `the window: ${String(seen.detail["message"] ?? seen.detail["why"] ?? "no reason given")}`,
    old?.verdict === "passed"
      ? "old Arroxy's folder and files unchanged"
      : changed !== undefined
        ? `old Arroxy's folder changed: ${changed.join(", ")}`
        : `old Arroxy's folder not checked (${old?.verdict ?? "no step"})`,
  ];
};

/** What a check on a fresh machine works with, and what its row says when it throws (`onFresh`). */
interface Fresh extends ReturnType<typeof onMachine> {
  /** What it moves as it goes and its row says, thrown or not: the stage it is at, what else the note says, and the file it kept, `-` for none. */
  readonly at: { stage: string; extra: ReadonlyArray<string>; run: string };
  /** Puts the package on the machine with `beside` it, the gate's scripts for it included. */
  readonly put: (beside: ReadonlyArray<string>) => void;
  /** Installs the package once its copy's hash is the candidate's, answering the installed app's path. */
  readonly install: () => string;
}

/**
 * Runs row `key`, a check of the candidate's `file` on its clean machine made
 * fresh, which `check` does, answering how the row ends; then the machine is
 * released, whatever came out.  A check that throws ends its row red, naming
 * its stage.  Refuses while the candidate's build isn't green, the row is
 * recorded or the machine is busy.
 */
const onFresh = async (
  c: Config,
  reach: Reach,
  key: string,
  file: string,
  check: (on: Fresh) => Promise<{ readonly green: boolean; readonly note: string }>,
) => {
  const r = current(c);
  if (r.rows.find((row) => row.key === "build/candidate")?.verdict !== "green")
    throw new Error(`${key} needs the candidate's build recorded green: pnpm gate build`);
  if (r.rows.some((row) => row.key === key))
    throw new Error(`${key} is recorded; it runs once per candidate`);
  const on = onMachine(c, reach, r, file);
  const { name, m, packages, script, mark, session } = on;
  const busy = machineBusy(r, packages as ReadonlyArray<Placed>, name);
  if (busy !== undefined) throw new Error(busy);
  const folder = path.join(storeOf(c, r), "candidate");
  const expected = sumOf(folder, file);
  const start = now();
  m.hold(mark);
  // The machine is released whatever happens next, so nothing wedges it.
  const release = (errors: Array<unknown>) => {
    try {
      m.release(mark);
    } catch (f) {
      errors.push(f);
    }
  };
  try {
    m.fresh();
    appendRow(c, r.file, {
      key,
      phase: "started",
      where: name,
      run: "-",
      start,
      end: "-",
      verdict: "-",
      note: `on ${name}, ${session}`,
    });
  } catch (e) {
    const errors: Array<unknown> = [e];
    release(errors);
    throwAll(errors);
  }
  const at: Fresh["at"] = { stage: "copy", extra: [], run: "-" };
  const errors: Array<unknown> = [];
  let ended: Awaited<ReturnType<typeof check>>;
  try {
    ended = await check({
      ...on,
      at,
      put: (beside) =>
        m.put([
          path.join(folder, file),
          ...(["install", "node", "uninstall", "left"] as const).map((s) =>
            path.join(testsOf(c, r), script(s)),
          ),
          ...beside,
        ]),
      install: () => {
        at.stage = "hash";
        const copied = m.sha256(inWork(file));
        if (copied !== expected)
          throw new Error(`the copy's sha256 is ${copied}, where ${SUMS} says ${expected}`);
        at.stage = "install";
        const app = m
          .run(inWork(script("install")), [inWork(file), APP])
          .trim()
          .split("\n")
          .at(-1)
          ?.trim();
        if (app === undefined || app === "") throw new Error("the install printed no app path");
        return app;
      },
    });
  } catch (e) {
    errors.push(e);
    ended = {
      green: false,
      note: [`${at.stage} failed: ${(e as Error).message}`, ...at.extra, session].join("; "),
    };
  }
  try {
    appendRow(c, r.file, {
      key,
      phase: "ended",
      where: name,
      run: at.run,
      start,
      end: now(),
      verdict: ended.green ? "green" : "red",
      note: ended.note,
    });
  } catch (e) {
    errors.push(e);
  }
  release(errors);
  throwAll(errors);
  console.log(`${key}: ${ended.green ? "green" : "red"} on ${name}, which is released`);
};

/** Runs row `key` of step 4 or 5: the candidate's `file` installed on a fresh machine and one journey of it (`onFresh`). */
const freshRun = async (c: Config, reach: Reach, key: string, file: string, o: FreshRun) => {
  const r = current(c);
  // A real candidate's tools set themselves up from its start, which its quit
  // then stops: each step keeps its own limit, as when it downloads.
  // So does a run with old Arroxy's data, which quits and starts the app again.
  const limit = r.header.dryRun && !o.withOld ? STEP_LIMIT : DOWNLOAD_STEP_LIMIT;
  const link = o.downloads ? downloading(c, r).link : [];
  const saved = path.join(
    storeOf(c, r),
    `step${key.slice(0, 1)}`,
    `${[file, ...key.split("/").slice(2)].join(".")}.report.json`,
  );
  await onFresh(c, reach, key, file, async ({ name, m, packages, script, session, ...on }) => {
    on.put([path.join(testsOf(c, r), JOURNEY), ...o.beside(name)]);
    const app = on.install();
    on.at.stage = "warm-up";
    const placed = (packages as ReadonlyArray<Placed>).find((p) => p.file === file);
    // What the row says of an emulated machine.
    const extra = await emulated(reach, placed, (more) =>
      m.attempt(inWork(script("node")), [app, ...more]),
    );
    on.at.extra = extra;
    on.at.stage = "journey";
    const { code, output } = m.attempt(inWork(script("node")), [
      app,
      inWork(JOURNEY),
      ...o.argv(name),
      ...(o.withOld === true && translated(placed) ? ["--emulated"] : []),
      ...link,
      "--report",
      REPORT,
      "--step-limit",
      limit,
      "--app-log",
      inWork("app.log"),
    ]);
    const said = tail(output) === "" ? "" : `: ${tail(output)}`;
    if (code !== 0 && code !== 1) throw new Error(`the journey exited ${code}${said}`);
    on.at.stage = "fetch";
    let text: string;
    try {
      text = m.read(REPORT);
    } catch (e) {
      if (code !== 1) throw e;
      on.at.stage = "journey";
      throw new Error(`the journey exited 1 and wrote no report${said}`);
    }
    const report = JSON.parse(text) as Report;
    const verdict = judged(
      report,
      session,
      o.withOld,
      link.length > 0,
      r.header.dryRun ? SKIPPED : NO_LINK,
    );
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.writeFileSync(saved, text);
    on.at.run = saved;
    return {
      green: verdict.green,
      note: [...verdict.body, ...o.said(report, name), ...extra, session].join("; "),
    };
  });
};

/** `systems` as a message names them. */
const named = (systems: ReadonlyArray<(typeof SCREENS_SYSTEMS)[number]>) =>
  systems.map((s) => ({ linux: "Linux", windows: "Windows" })[s]).join(" and ");

/** What the open candidate's landing still lacks (`landingLacks`), as Forgejo says now. */
const landingOf = async ({ forgejo: f, onNext }: Reach, r: Record) => {
  const { commit } = r.header;
  const run = queueRun(await f.runs(commit));
  // Its red run counts as passed here too once its failed files passed alone.
  const unsteady = r.rows.some(
    (row) =>
      run !== undefined && unsteadyOf(row)?.red === ciKey(run.workflow_id, run.index_in_repo),
  );
  return landingLacks({
    onNext: onNext(commit),
    onRelease: r.header.branch !== undefined,
    verdict: unsteady ? "passed" : stackVerdict(run, await f.statuses(commit)),
  });
};

/** Throws when `file` is a release's Intel Mac package, whose result in steps 4 and 5 counts for nothing; a dry run may try it. */
const notIntel = (c: Config, file: string): void => {
  const r = current(c);
  if (!r.header.dryRun && packagesOf(c, r)?.some((p) => p.file === file && forIntelMac(p)))
    throw new Error(`steps 4 and 5 don't ask for ${file}, the Intel Mac's package`);
};

/** The older releases whose saved databases the candidate's commit holds, which step 5 opens. */
const olderOf = (reach: Reach, r: Record) =>
  olderThan(r.header.version, reach.saved(r.header.commit));

/**
 * The commands, each as the header says, reaching beyond the record and
 * the store only through `reach`.  `open` also reads the repo's own git.
 */
export const commands: globalThis.Record<
  string,
  (c: Config, reach: Reach, args: ReadonlyArray<string>) => Promise<void>
> = {
  open: async (c, { forgejo: f, github, saved, behind }, args) => {
    const given = openOptions(args);
    if ("usage" in given) throw new Usage(given.usage);
    const { dryRun: dry, version } = given;
    // Pruned, so a release branch deleted on Forgejo doesn't linger here as its tip.
    git(["fetch", "-q", "--prune", "forgejo"], ROOT);
    const commit = git(["rev-parse", "--verify", `${given.commit}^{commit}`], ROOT).trim();
    if (given.branch !== undefined) {
      const runs = (await f.runs(commit)).filter((run) => run.workflow_id === CHECK);
      const named = /^release-[0-9]+$/.test(given.branch);
      const refused = releaseBranchRefusal({
        commit,
        branch: given.branch,
        tip:
          named && gitOk(["rev-parse", "--verify", "-q", `forgejo/${given.branch}^{commit}`], ROOT)
            ? git(["rev-parse", `forgejo/${given.branch}^{commit}`], ROOT).trim()
            : undefined,
        runs,
        jobs: await f.tasks(runs),
      });
      if (refused !== undefined) throw new Error(refused);
    } else {
      const runs = await f.runs(commit);
      const run = queueRun(runs);
      if (!gitOk(["merge-base", "--is-ancestor", commit, "forgejo/next"], ROOT)) {
        const refused = queueTipRefusal({
          commit,
          tip: gitOk(["rev-parse", "--verify", "-q", "forgejo/queue^{commit}"], ROOT)
            ? git(["rev-parse", "forgejo/queue^{commit}"], ROOT).trim()
            : undefined,
          verdict: stackVerdict(run, await f.statuses(commit)),
          failed: (await f.tasks(runs.filter((x) => x.id === run?.id)))
            .filter((t) => t.run_number === run?.index_in_repo && t.status === "failure")
            .map((t) => t.name),
        });
        if (refused !== undefined) throw new Error(refused);
        console.log(`${commit} is still landing: pnpm gate close waits for next to hold it`);
      } else if (run === undefined)
        throw new Error(
          `${commit} has no run of its own on queue: a candidate is a commit next held as its tip`,
        );
    }
    const ok = admit(commit, version, dry, records(c), saved(commit));
    if ("refused" in ok) throw new Error(ok.refused);
    const late = openBehind(behind(commit), given.despite, dry);
    if (late.refused !== undefined) throw new Error(late.refused);
    for (const line of late.say) console.log(line);
    const runner = git(["rev-parse", "HEAD"], ROOT).trim();
    const clean = git(["status", "--porcelain"], ROOT) === "";
    const io = {
      git: (a: ReadonlyArray<string>) => git([...a], ROOT),
      gitOk: (a: ReadonlyArray<string>) => gitOk([...a], ROOT),
      onGitHub: (sha: string) => github().has(sha),
    };
    const parent = dry
      ? git(["rev-parse", "--verify", `${given.parent ?? `${commit}^`}^{commit}`], ROOT).trim()
      : (given.parent ?? "");
    let cut: Cut | undefined;
    let parentTree: string | undefined;
    if (!dry) {
      cut = openCut(io, commit, given.cut ?? "", given.leavesOut);
      parentTree = (await openParentCut(io, commit, parent, given.leavesOut)).tree;
    }
    const file = create(c, {
      version,
      commit,
      parent,
      ...(cut === undefined ? {} : { cut }),
      ...(given.branch === undefined ? {} : { branch: given.branch }),
      ...(parentTree === undefined ? {} : { parentTree }),
      ...(late.record === undefined ? {} : { behind: late.record }),
      number: ok.number,
      dryRun: dry,
      asks: [...ASKS, ...(dry ? [] : Object.keys(ROUNDS).filter(isRoundSystem).map(roundKey))],
      runner: clean ? runner : `${runner} with changes`,
      opened: now(),
    });
    console.log(`opened ${file}`);
  },

  behind: async (_c, { behind }, [named]) => {
    git(["fetch", "-q", "forgejo"], ROOT);
    const commit = git(["rev-parse", "--verify", `${named ?? "forgejo/next"}^{commit}`], ROOT);
    const late = behind(commit.trim());
    if (late.length > 0) throw new Error(late.map((b) => b.said).join("\n"));
    console.log(`a release of ${commit.trim()} ships nothing behind`);
  },

  status: async (c, reach) => {
    const going = await sweep(c, reach, current(c));
    const r = current(c);
    const lacks = await landingOf(reach, r);
    const s = standing(r, packagesOf(c, r), going, olderOf(reach, r), lacks === undefined);
    console.log(`${title(r.header)} (${r.header.commit}): ${s.verdict}`);
    if (lacks !== undefined) console.log(`  its landing is still open: ${lacks}`);
    for (const step of s.steps) {
      const left = step.items.filter((i) => i.state !== "green");
      console.log(
        `  step ${step.step}: ${left.length === 0 ? "green" : left.map((i) => `${i.key} ${i.state}`).join(", ")}`,
      );
    }
    for (const row of r.rows)
      if (row.key.startsWith(`ci/${HOSTED_CHECK}-`) && row.verdict === "passed_over")
        console.log(`  ${row.key} counts for nothing: ${row.note}`);
    if (s.information.size > 0) console.log(`  information only: ${[...s.information].join(", ")}`);
    if (
      s.steps.some((st) =>
        st.items.some((i) => i.key.startsWith("1/screens ") && i.state === "pending"),
      ) &&
      screensToStart(r).length > 0
    )
      console.log(
        `  every screens test needs a green run at the commit on ${named(screensToStart(r))}: pnpm gate step1 starts it`,
      );
    if (suiteRepeat(r) !== undefined)
      console.log(
        "  a red full suite the gate didn't start counts until our own runners repeat it: pnpm gate step1 --repeat starts that, and once it is green pnpm gate repeat sets the red one aside",
      );
  },

  step1: async (c, reach, args) => {
    const { values } = parseArgs({ args: [...args], options: { repeat: { type: "boolean" } } });
    const f = reach.forgejo;
    // The landing's run may have every screens test on Linux, so it is judged first.
    await sweep(c, reach, current(c));
    const r = current(c);
    const start = async (
      label: string,
      workflow: string,
      system: string,
      on: string,
      sha = testsAt(r) ?? r.header.commit,
      ref = sha,
    ) => {
      const inputs = { system };
      const run = await ensureRun(
        c,
        current(c),
        label,
        workflow,
        sha,
        inputs,
        onForgejoCI(f, workflow, sha, inputs, ref),
      );
      console.log(
        `${workflow} on ${on}: run ${run.number}${run.started ? " started" : ""}; pnpm gate status follows it`,
      );
    };
    if (values.repeat !== true) await start(CHECK_MACOS, CHECK, "macos", "macOS");
    // Always at the candidate's own commit, the only one whose run sets GitHub's aside.
    const again = suiteRepeat(r);
    if (
      again !== undefined &&
      again.system === "as on queue" &&
      r.header.commit === reach.queueTip()
    )
      // On `queue` itself, so the one run is the landing's newest too, as `pnpm land`'s own repeat is.
      await start(again.label, CHECK, again.system, "queue", r.header.commit, "queue");
    else if (again !== undefined)
      await start(again.label, CHECK, again.system, "Linux and Windows", r.header.commit);
    if (values.repeat === true) {
      if (again === undefined)
        console.log("no red full suite waits for a run of the gate's: pnpm gate status");
      return;
    }
    const left = screensToStart(r);
    const system = left.length === SCREENS_SYSTEMS.length ? "both" : left[0];
    if (system !== undefined) await start(screensLabel(system), SCREENS, system, named(left));
    else console.log("every screens test has its run on Linux and Windows: pnpm gate status");
  },

  build: async (c, reach, args) => {
    const { values } = parseArgs({
      args: [...args],
      options: {
        feed: { type: "string" },
        "without-mac": { type: "boolean" },
        parent: { type: "boolean" },
      },
    });
    // Each machine serves the feed itself, so its address is its own.
    const lan = `http://127.0.0.1:${c.serve.port}`;
    const { header } = current(c);
    const host = buildHost(reach, header);
    if (host.release !== undefined && header.cut === undefined)
      throw new Error(
        `${title(header)} is a release's but names no cut: GitHub builds the cut, so open it with --cut`,
      );
    // The packages a release publishes must be the ones the gate tested.
    if (host.release !== undefined && values.feed !== undefined)
      throw new Error(
        `${title(header)} is a release's: its build names the shipping feed, so --feed is only for dry runs`,
      );
    if (!header.dryRun && values["without-mac"] === true)
      throw new Error(
        `${title(header)} is a release's: it publishes the Mac's packages, so --without-mac is only for dry runs`,
      );
    if (!header.dryRun && c.reporting === undefined)
      throw new Error(
        `${title(header)} is a release's: its app must send usage reports and feedback to the maintainers, and the gate's config doesn't say where ("reporting")`,
      );
    // A dry run built without the Mac, while its runner is down, says so in
    // a row that never passes, which every later build of it follows.
    const rows = current(c).rows;
    const skipped = rows.some((row) => row.key === WITHOUT_MAC);
    if (values["without-mac"] === true && !skipped) {
      if (rows.some((row) => row.key.startsWith(dispatchKey("release-"))))
        throw new Error(
          `${title(header)}'s builds started with the Mac: --without-mac only applies before the first build; close --abandon and open another dry run`,
        );
      appendRow(c, current(c).file, {
        key: WITHOUT_MAC,
        phase: "ended",
        where: "-",
        run: "-",
        start: now(),
        end: now(),
        verdict: "skipped",
        note: "built without the Mac's packages: this record can't pass",
      });
    }
    const withoutMac = header.dryRun && (skipped || values["without-mac"] === true);
    const mac = withoutMac ? { without_mac: "yes" } : {};
    const builds = [
      {
        label: "candidate",
        sha: builtAt(header),
        inputs: {
          version: header.version,
          feed: values.feed ?? "",
          ...mac,
        },
      },
      {
        label: "parent",
        sha: header.parent,
        inputs: {
          version: parentVersion(header.version),
          feed: `${lan}/feed/`,
          ...mac,
        },
      },
    ];
    for (const b of builds.filter((x) => values.parent !== true || x.label === "parent")) {
      const key = `build/${b.label}`;
      const label = `release-${b.label}`;
      const folder = path.join(storeOf(c, current(c)), b.label);
      const done = current(c).rows.find((row) => row.key === key);
      if (done !== undefined) {
        // A command that stopped between the row and the drop left the draft.
        const recorded = triesOf(current(c), label).at(-1);
        if (recorded !== undefined)
          await (await host.draft(recorded, b.inputs)).drop(folder, done.verdict === "green");
        continue;
      }
      const start = (n: number) =>
        ensureRun(
          c,
          current(c),
          tryLabel(label, n),
          RELEASE_WORKFLOW,
          b.sha,
          b.inputs,
          host.starter(b.sha, b.inputs),
        );
      const tries = Math.max(1, triesOf(current(c), label).length);
      const run = await start(tries);
      if (run.started) {
        console.log(
          `${key}: release build ${run.number} started; run pnpm gate build again once it ends`,
        );
        continue;
      }
      const going = await sweep(c, reach, current(c));
      const r = current(c);
      const ci = ciKey(RELEASE_WORKFLOW, run.number);
      // What a re-run ended as is the run's last word.
      const judged =
        r.rows.find((row) => row.key === `${ci}/rerun`) ?? r.rows.find((row) => row.key === ci);
      if (judged === undefined || going.has(ci)) {
        console.log(`${key}: release build ${run.number} is still going`);
        continue;
      }
      const draft = await host.draft(run.number, b.inputs);
      if (judged.verdict === "passed_over") {
        // The next try makes the draft itself, and refuses one already there.
        await draft.drop(folder, false);
        const next = await start(tries + 1);
        console.log(
          `${key}: release build ${run.number} doesn't count (${judged.note}); release build ${next.number} started in its place; run pnpm gate build again once it ends`,
        );
        continue;
      }
      if (judged.verdict !== "green") {
        await draft.drop(folder, false);
        console.log(`${key}: release build ${run.number} is red, and so is the candidate`);
        continue;
      }
      await draft.download(folder);
      const table = path.join(folder, TABLE);
      const packages = fs.existsSync(table)
        ? (JSON.parse(fs.readFileSync(table, "utf8")) as ReadonlyArray<PackageRow>).filter(
            (p) => !(withoutMac && p.os === "mac"),
          )
        : undefined;
      const files = packages?.map((p) => p.file) ?? [TABLE];
      const bad = [...checkSums(folder, SUMS, files), ...checkSums(folder, GATE_SUMS)];
      // Only the candidate is published: the parent names the gate's feed, so it holds none.
      const published = bad.length === 0 && b.label === "candidate" && !header.dryRun;
      const unfit = published
        ? [
            ...(c.reporting === undefined
              ? []
              : reach.carriedProblems(folder, packages ?? [], c.reporting)),
            ...reach.macosProblems(folder, packages ?? []),
          ]
        : [];
      const green = bad.length === 0 && unfit.length === 0;
      const also: Array<string> = [];
      if (b.label === "candidate" && fs.existsSync(path.join(folder, SUMS))) {
        const sums = path.join(c.records, `${title(r.header)} ${SUMS}.txt`);
        fs.copyFileSync(path.join(folder, SUMS), sums);
        also.push(sums);
      }
      appendRow(
        c,
        r.file,
        {
          key,
          phase: "ended",
          where: folder,
          run: String(run.number),
          start: judged.start,
          end: now(),
          verdict: green ? "green" : "red",
          note: green
            ? `${SUMS} sha256 ${sha256(path.join(folder, SUMS))}${header.dryRun ? "" : `; the Mac's packages built on GitHub's ${await reach.github().builtOn(run.number)}`}`
            : bad.length > 0
              ? `fails its sums: ${bad.join(", ")}`
              : unfit.join("; "),
        },
        also,
      );
      await draft.drop(folder, green);
      console.log(`${key}: release build ${run.number} recorded from ${folder}`);
    }
  },

  defender: async (c, reach, args) => {
    const [file, ...more] = args;
    if (file === undefined || more.length > 0) throw new Usage("defender <file>");
    const r = current(c);
    if (r.header.asks?.includes(SCAN) !== true)
      throw new Error(
        `${title(r.header)} doesn't ask for ${SCAN}, so a row of it would count for nothing`,
      );
    const { m, packages } = onMachine(c, reach, r, file);
    if (m.shell !== "powershell")
      throw new Error(`${file} isn't a Windows package, and Microsoft Defender is Windows' own`);
    const saved = path.join(storeOf(c, r), scanOf(file));
    const key = `${DEFENDER}${file}`;
    await onFresh(c, reach, key, file, async ({ m, at, put, install, session }) => {
      const said: Array<string> = [];
      // What Defender flags at `where`, or took since the machine started.
      const flagged = (where?: string): string | undefined => {
        at.stage = "Defender's scan";
        const { code, output } = m.attempt(
          inWork(DEFENDER_SCRIPT),
          where === undefined ? [] : [where],
        );
        said.push(output.trim());
        fs.mkdirSync(path.dirname(saved), { recursive: true });
        fs.writeFileSync(saved, `${said.join("\n")}\n`);
        at.run = saved;
        if (code !== 0 && code !== DEFENDER_FLAGS)
          throw new Error(
            `the machine or the network, not the package: ${tail(output) || `it exited ${code}`}`,
          );
        return code === DEFENDER_FLAGS ? tail(output) : undefined;
      };
      // What `act` came to, or what Defender took that stopped it.
      const unlessTaken = <A>(act: () => A): { readonly done: A } | { readonly taken: string } => {
        try {
          return { done: act() };
        } catch (e) {
          const { stage } = at;
          let taken: string | undefined;
          try {
            taken = flagged();
          } catch (f) {
            throwAll([e, f]);
          } finally {
            at.stage = stage;
          }
          if (taken === undefined) throw e;
          return { taken };
        }
      };
      const inInstalled = (): string | undefined => {
        const app = unlessTaken(install);
        return "taken" in app
          ? app.taken
          : flagged(path.win32.dirname(app.done).replaceAll("\\", "/"));
      };
      m.put([DEFENDER_FILE]);
      // The package first, since Defender may stop a flagged one from installing.
      const copied = unlessTaken(() => put([]));
      const found = "taken" in copied ? copied.taken : (flagged(inWork(file)) ?? inInstalled());
      if (found !== undefined) {
        const sum = sumOf(path.join(storeOf(c, r), "candidate"), file);
        return { green: false, note: flaggedNote(sum, found) };
      }
      const placed = packages.find((p) => p.file === file)?.install.by === "placing";
      return {
        green: true,
        note: [
          placed
            ? "Defender flags nothing in the package; the app it unpacks at its start is the installer's, scanned in that row"
            : "Defender flags neither the package nor what it installs",
          /^definitions .*$/m.exec(said.join("\n"))?.[0] ?? "definitions unnamed",
          session,
        ].join("; "),
      };
    });
    const row = current(c).rows.find((x) => x.key === key && x.phase === "ended");
    if (row !== undefined && flaggedBy(row) !== undefined)
      console.log(
        `${row.note}\nthe maintainer decides: pnpm gate call ${key} known-issue|fix <why>`,
      );
  },

  step2: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("step2 <file>");
    const r = current(c);
    const { link, limit } = downloading(c, r);
    if (r.rows.find((row) => row.key === "build/candidate")?.verdict !== "green")
      throw new Error("step 2 needs the candidate's build recorded green: pnpm gate build");
    const { name, m, packages, script, mark, session } = onMachine(c, reach, r, file);
    const held = holding(r);
    if (held.includes(file) || r.rows.some((row) => row.key === `uninstall/${file}`))
      throw new Error(`step 2 of ${file} has run; it runs once per candidate`);
    const busy = machineBusy(r, packages as ReadonlyArray<Placed>, name);
    if (busy !== undefined) throw new Error(busy);
    const folder = path.join(storeOf(c, r), "candidate");
    const expected = sumOf(folder, file);
    const key = `2/${file}`;
    const start = now();
    m.hold(mark);
    // Until the row starts, no uninstall can release the machine, so a
    // failure here releases it.
    try {
      m.fresh();
      appendRow(c, r.file, {
        key,
        phase: "started",
        where: name,
        run: "-",
        start,
        end: "-",
        verdict: "-",
        note: `on ${name}, ${session}`,
      });
    } catch (e) {
      const errors: Array<unknown> = [e];
      try {
        m.release(mark);
      } catch (f) {
        errors.push(f);
      }
      throwAll(errors);
    }
    const saved = path.join(storeOf(c, r), "step2", `${file}.report.json`);
    const appFile = path.join(storeOf(c, r), "step2", `${file}.app`);
    let stage = "copy";
    // What the row says of an emulated machine (`emulated`).
    let extra: ReadonlyArray<string> = [];
    // The versions of the tools the download ran on, which the machine set up.
    let tools: ReadonlyArray<string> = [];
    let verdict: ReturnType<typeof judged>;
    try {
      m.put([
        path.join(folder, file),
        ...[JOURNEY, ...(["install", "node", "uninstall", "left"] as const).map(script)].map((n) =>
          path.join(testsOf(c, r), n),
        ),
      ]);
      stage = "hash";
      const copied = m.sha256(inWork(file));
      if (copied !== expected)
        throw new Error(`the copy's sha256 is ${copied}, where ${SUMS} says ${expected}`);
      stage = "install";
      const app = m
        .run(inWork(script("install")), [inWork(file), APP])
        .trim()
        .split("\n")
        .at(-1);
      if (app === undefined || app.trim() === "")
        throw new Error("the install printed no app path");
      fs.mkdirSync(path.dirname(saved), { recursive: true });
      fs.writeFileSync(appFile, app.trim());
      stage = "warm-up";
      extra = await emulated(
        reach,
        (packages as ReadonlyArray<Placed>).find((p) => p.file === file),
        (more) => m.attempt(inWork(script("node")), [app.trim(), ...more]),
      );
      stage = "journey";
      const { code, output } = m.attempt(inWork(script("node")), [
        app.trim(),
        inWork(JOURNEY),
        "--report",
        REPORT,
        ...link,
        "--step-limit",
        limit,
        "--app-log",
        inWork("app.log"),
        ...commandArgs(packages, file),
      ]);
      const said = tail(output) === "" ? "" : `: ${tail(output)}`;
      if (code !== 0 && code !== 1) throw new Error(`the journey exited ${code}${said}`);
      stage = "fetch";
      let text: string;
      try {
        text = m.read(REPORT);
      } catch (e) {
        // The journey exits 1 for a failed report, but also when it never ran.
        if (code !== 1) throw e;
        stage = "journey";
        throw new Error(`the journey exited 1 and wrote no report${said}`);
      }
      const report = JSON.parse(text) as Report;
      verdict = judged(report, session, false, link.length > 0);
      const ran = report.steps.find((s) => s.name === "download")?.detail["tools"];
      if (ran !== undefined && ran !== null)
        tools = [
          `tools set up: ${Object.entries(ran)
            .map((t) => t.join(" "))
            .join(", ")}`,
        ];
      fs.mkdirSync(path.dirname(saved), { recursive: true });
      fs.writeFileSync(saved, text);
    } catch (e) {
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: name,
        run: "-",
        start,
        end: now(),
        verdict: "red",
        note: [`${stage} failed: ${(e as Error).message}`, ...extra, session].join("; "),
      });
      throw e;
    }
    appendRow(c, r.file, {
      key,
      phase: "ended",
      where: name,
      run: saved,
      start,
      end: now(),
      verdict: verdict.green ? "green" : "red",
      note: [verdict.note, ...tools, ...extra].join("; "),
    });
    console.log(
      `${key}: ${verdict.green ? "green" : "red"} on ${name}, which stays held for step 8; pnpm gate uninstall ${file} releases it`,
    );
  },

  step4: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("step4 <file>");
    notIntel(c, file);
    const folder = path.join(storeOf(c, current(c)), "step4", "old");
    await freshRun(c, reach, `4/${file}`, file, {
      downloads: false,
      beside: (name) => oldFiles(name, path.join(folder, name)),
      argv: oldArgs,
      withOld: true,
      said: saidOfOld,
    });
  },

  step8: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("step8 <file>");
    const r = current(c);
    const key = `8/${file}`;
    if (r.rows.some((row) => row.key === key && row.phase === "ended"))
      throw new Error(`${key} is recorded; it runs once per candidate`);
    if (!r.rows.some((row) => row.key === `2/${file}` && row.phase === "ended"))
      throw new Error(`step 2 of ${file} hasn't ended: pnpm gate step2 ${file}`);
    if (!holding(r).includes(file))
      throw new Error(
        `${file}'s machine is no longer held for it: step 8 runs before its uninstall`,
      );
    const { name, m, packages, script, session } = onMachine(c, reach, r, file);
    const expectCommand = WITH_COMMAND.has(packages.find((p) => p.file === file)?.name ?? "");
    const folder = path.join(storeOf(c, r), "step8");
    // Step 2 ran the app on this clone, so only the load is waited for.
    const extra = await emulated(
      reach,
      (packages as ReadonlyArray<Placed>).find((p) => p.file === file),
    );
    const start = now();
    const work = (n: string) => inWork(n);
    const phases = [
      {
        stage: "cold pass without the core",
        saved: "without-core",
        remote: work("cold-without-core.json"),
        args: ["--cold", "without-core"],
      },
      {
        stage: "start of the app",
        saved: "start",
        remote: work("cold-start.json"),
        args: [
          "--leave-running",
          "--step-limit",
          STEP_LIMIT,
          "--app-log",
          work("cold-app.log"),
          ...commandArgs(packages, file),
        ],
      },
      {
        stage: "cold pass with the core",
        saved: "with-core",
        remote: work("cold-with-core.json"),
        args: ["--cold", "with-core"],
      },
    ];
    // A package that installs no command has nothing for a running core to
    // judge, only that a new terminal finds none; and inside the Flatpak's
    // sandbox `flatpak run` waits while the app it started runs, so a start
    // left running there would never return.
    const run = expectCommand ? phases : phases.slice(0, 1);
    let stage = "app path";
    const texts: Array<string> = [];
    // Once a phase ran, an app and its core may still run: from the app, the
    // cold pass's help and typo open it.
    let startRan = false;
    let app = "";
    // Stops the core through the journey's quit, which an attached run ends with.
    const stopCore = (errors: Array<unknown>) => {
      try {
        const report = "cold-stop.json";
        const { code, output } = m.attempt(inWork(script("node")), [
          app,
          inWork(JOURNEY),
          "--attach",
          "--step-limit",
          STEP_LIMIT,
          "--report",
          inWork(report),
        ]);
        if (code !== 0 && code !== 1)
          throw new Error(`it exited ${code}${tail(output) === "" ? "" : `: ${tail(output)}`}`);
        const quit = (JSON.parse(m.read(inWork(report))) as Report).steps.find(
          (x) => x.name === "quit",
        );
        if (quit?.verdict === "failed") throw new Error(`its quit step failed`);
      } catch (e) {
        errors.push(new Error(`stopping the core failed: ${(e as Error).message}`));
      }
    };
    try {
      app = fs.readFileSync(path.join(storeOf(c, r), "step2", `${file}.app`), "utf8").trim();
      fs.mkdirSync(folder, { recursive: true });
      for (const p of run) {
        stage = p.stage;
        startRan = true;
        const { code, output } = m.attempt(inWork(script("node")), [
          app,
          inWork(JOURNEY),
          ...p.args,
          ...(p.args[0] === "--cold" ? ["--expect-command", expectCommand ? "yes" : "no"] : []),
          "--report",
          p.remote,
        ]);
        const said = tail(output) === "" ? "" : `: ${tail(output)}`;
        if (code !== 0 && code !== 1) throw new Error(`it exited ${code}${said}`);
        let text: string;
        try {
          text = m.read(p.remote);
        } catch (e) {
          if (code !== 1) throw e;
          throw new Error(`it exited 1 and wrote no report${said}`);
        }
        JSON.parse(text);
        fs.writeFileSync(path.join(folder, `${file}.${p.saved}.json`), text);
        texts.push(text);
      }
    } catch (e) {
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: name,
        run: folder,
        start,
        end: now(),
        verdict: "red",
        note: [`${stage} failed: ${(e as Error).message}`, ...extra, session].join("; "),
      });
      const errors: Array<unknown> = [e];
      if (startRan) stopCore(errors);
      throwAll(errors);
      return;
    }
    const [without, started, withCore] = texts.map((t) => JSON.parse(t)) as [
      ColdReport,
      Report | undefined,
      ColdReport | undefined,
    ];
    const colds = withCore === undefined ? [without] : [without, withCore];
    const failedChecks = colds.flatMap((cold) =>
      cold.checks
        .filter((x) => x.verdict === "failed")
        .map((x) => `${cold.phase} ${x.name}${x.why === undefined ? "" : ` (${x.why})`}`),
    );
    const failedSteps = (started?.steps ?? [])
      .filter((x) => x.verdict === "failed")
      .map((x) => `start of the app ${x.name}`);
    const failures = [...failedChecks, ...failedSteps];
    const green =
      failures.length === 0 &&
      without.passed &&
      (started?.passed ?? true) &&
      (withCore?.passed ?? true);
    const skipped = colds.flatMap((cold) =>
      cold.checks
        .filter((x) => x.verdict === "skipped")
        .map((x) => `${cold.phase} ${x.name} skipped: ${x.why ?? "no reason given"}`),
    );
    const errors: Array<unknown> = [];
    // Without a command the pass runs nothing that could open the app.
    if (
      withCore !== undefined &&
      !withCore.checks.some((x) => x.name === "stop" && x.verdict === "passed")
    )
      stopCore(errors);
    appendRow(c, r.file, {
      key,
      phase: "ended",
      where: name,
      run: folder,
      start,
      end: now(),
      verdict: green ? "green" : "red",
      note: [
        ...(withCore === undefined && green
          ? ["no arroxy command, as this package installs none"]
          : [
              green
                ? skipped.length === 0
                  ? "every check passed"
                  : "every other check passed"
                : `failed: ${failures.join(", ") || "a report didn't pass"}`,
              ...skipped,
            ]),
        "the window half isn't scripted",
        ...extra,
        session,
      ].join("; "),
    });
    throwAll(errors);
    console.log(
      `${key}: ${green ? "green" : "red"} on ${name}; pnpm gate uninstall ${file} releases it`,
    );
  },

  step3: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("step3 <file>");
    const r = current(c);
    const { link, limit } = downloading(c, r);
    for (const built of ["candidate", "parent"])
      if (r.rows.find((row) => row.key === `build/${built}`)?.verdict !== "green")
        throw new Error(`step 3 needs the ${built}'s build recorded green: pnpm gate build`);
    const key = `3/${file}/from-parent`;
    if (r.rows.some((row) => row.key === key))
      throw new Error(`${key} is recorded; it runs once per candidate`);
    const { name, m, packages, script, mark, session } = onMachine(c, reach, r, file);
    const busy = machineBusy(r, packages as ReadonlyArray<Placed>, name);
    if (busy !== undefined) throw new Error(busy);
    const parentFolder = path.join(storeOf(c, r), "parent");
    const candidateFolder = path.join(storeOf(c, r), "candidate");
    const parentTable = path.join(parentFolder, TABLE);
    if (!fs.existsSync(parentTable))
      throw new Error("the parent's build isn't downloaded: pnpm gate build");
    const was = (
      JSON.parse(fs.readFileSync(parentTable, "utf8")) as ReadonlyArray<
        PackageRow & { readonly update?: Expected }
      >
    ).find((p) => p.file === file);
    if (was?.update === undefined)
      throw new Error(`the parent's build has no ${file}, or its table says nothing of its update`);
    const expected: Expected = was.update;
    // A manager's command is the one the parent's own answer gives, and
    // only the Flatpak's is followed: an arbitrary command isn't run.
    if (typeof expected !== "string" && !FLATPAK_UPDATE.test(expected.command))
      throw new Error(`step 3 of ${file} doesn't follow the command ${expected.command}`);
    const sums = sumOf(parentFolder, file);
    // The candidate's journey, under a name the parent's can't take on the machine.
    const candidateJourney = "candidate-journey.mjs";
    const take = path.join(storeOf(c, r), "step3", file, candidateJourney);
    fs.mkdirSync(path.dirname(take), { recursive: true });
    fs.copyFileSync(path.join(testsOf(c, r), JOURNEY), take);
    const scripts = (folder: string) =>
      (["install", "node", "uninstall", "left"] as const).map((n) => path.join(folder, script(n)));
    // What the machine serves as the feed the parent names: the candidate's
    // feed files and package, with what its OS's feed names for an update
    // from the app, and for the Flatpak its repo, which the machine unpacks
    // under `flatpak/` where the parent's bundle looks.
    const feedFiles = fs
      .readdirSync(candidateFolder)
      .filter((f) => /^latest.*\.yml$/.test(f))
      .map((f) => path.join(candidateFolder, f));
    const unpack = path.join(storeOf(c, r), "step3", file, "unpack-repo.sh");
    fs.writeFileSync(
      unpack,
      `#!/bin/bash\nset -eu\nmkdir -p ${WORK}/flatpak\ntar -xf ${WORK}/${FLATPAK_REPO_TAR} -C ${WORK}/flatpak\n`,
    );
    const start = now();
    m.hold(mark);
    const release = (errors: Array<unknown>) => {
      try {
        m.release(mark);
      } catch (f) {
        errors.push(f);
      }
    };
    try {
      m.fresh();
      appendRow(c, r.file, {
        key,
        phase: "started",
        where: name,
        run: "-",
        start,
        end: "-",
        verdict: "-",
        note: `on ${name}, ${session}`,
      });
    } catch (e) {
      const errors: Array<unknown> = [e];
      release(errors);
      throwAll(errors);
    }
    const saved = path.join(storeOf(c, r), "step3", file);
    let stage = "copy";
    let note: string;
    let verdict: "green" | "red" | "not_provable" = "red";
    let server: Started | undefined;
    let extra: ReadonlyArray<string> = [];
    let slow: ReadonlyArray<string> = [];
    try {
      m.put([
        path.join(parentFolder, file),
        path.join(parentFolder, JOURNEY),
        ...scripts(parentFolder),
        take,
      ]);
      stage = "hash";
      const copied = m.sha256(inWork(file));
      if (copied !== sums)
        throw new Error(`the copy's sha256 is ${copied}, where the parent's ${SUMS} says ${sums}`);
      stage = "install";
      const app = m
        .run(inWork(script("install")), [inWork(file), APP])
        .trim()
        .split("\n")
        .at(-1)
        ?.trim();
      if (app === undefined || app === "") throw new Error("the install printed no app path");
      stage = "warm-up";
      const placed = (packages as ReadonlyArray<Placed>).find((p) => p.file === file);
      extra = await emulated(reach, placed, (more) =>
        m.attempt(inWork(script("node")), [app, ...more]),
      );
      // A journey's report, or why it made none: it exits 1 for a failed
      // report but also when it never ran.
      const journey = (words: ReadonlyArray<string>, from: string, report: string): unknown => {
        const { code, output } = m.attempt(inWork(script("node")), [app, inWork(from), ...words]);
        const said = tail(output) === "" ? "" : `: ${tail(output)}`;
        if (code !== 0 && code !== 1) throw new Error(`the journey exited ${code}${said}`);
        try {
          return JSON.parse(m.read(report));
        } catch (e) {
          if (code !== 1) throw e;
          throw new Error(`the journey exited 1 and wrote no report${said}`);
        }
      };
      // Each journey writes a report of its own, so one that never ran
      // can't be read as the report of the one before.
      const CANDIDATE_REPORT = inWork("candidate-report.json");
      const plain = (report: string, words: ReadonlyArray<string> = [], cap = STEP_LIMIT) => [
        "--report",
        report,
        ...words,
        "--step-limit",
        cap,
        "--app-log",
        inWork("app.log"),
      ];
      // The feed the parent reads is served on the machine's own loopback,
      // wherever the gate's computer is; it ends with the machine.
      stage = "feed";
      m.put([
        ...(m.shell === "powershell" ? [FEED_SERVER_FILE] : []),
        ...feedFiles,
        ...(typeof expected === "object"
          ? [path.join(candidateFolder, FLATPAK_REPO_TAR), unpack]
          : [
              ...new Set([
                path.join(candidateFolder, file),
                ...(expected === "from_app" ? updateFiles(candidateFolder, was.os) : []),
              ]),
            ]),
      ]);
      if (typeof expected === "object") m.run(inWork("unpack-repo.sh"), []);
      // Windows serves it with a script: the installer of the update ends
      // every Arroxy.exe, which a server run on the app's binary is.
      server =
        m.shell === "powershell"
          ? m.start(inWork(FEED_SERVER), [WORK, String(c.serve.port)])
          : m.start(inWork(script("node")), [
              app,
              inWork(candidateJourney),
              "--serve-feed",
              ".",
              "--port",
              String(c.serve.port),
            ]);
      // The core asks once at its start and, if it fails, not for an hour.
      await listening(
        () => m.read(inWork("feed.ready")),
        () => server?.failed(),
      );
      stage = "parent journey";
      // Under Rosetta the parent's core has taken 38 to 51 s, and at times
      // over 60, to answer with the update its feed offers, on one and the
      // same version: there each step keeps the journey's own limit.
      const parentReport = journey(
        [
          "--wait-update",
          ...plain(REPORT, [], translated(placed) ? DOWNLOAD_STEP_LIMIT : STEP_LIMIT),
        ],
        JOURNEY,
        REPORT,
      ) as Report;
      fs.writeFileSync(`${saved}.parent.json`, JSON.stringify(parentReport));
      const parentVerdict = judged(parentReport, session);
      if (!parentVerdict.green) throw new Error(`the parent's ${parentVerdict.note}`);
      stage = "answer";
      const how = parentReport.update?.how as How | undefined;
      const problem = answerProblem(expected, how);
      // A Mac bundle updates from the app only when it is Developer ID-signed, which a
      // keyless dry run's isn't: its parent offers the link, which is followed, and
      // the update from the app is left to release day's signed build.
      const unsigned =
        r.header.dryRun &&
        problem !== undefined &&
        expected === "from_app" &&
        was.os === "mac" &&
        answerProblem("link", how) === undefined;
      if (problem !== undefined && !unsigned) throw new Error(problem);
      const route = unsigned ? "link" : expected;
      stage = "update";
      // The candidate's own scripts, which finish the update and then run its journey.
      m.put(
        route === "link"
          ? [path.join(candidateFolder, file), ...scripts(testsOf(c, r))]
          : scripts(testsOf(c, r)),
      );
      if (typeof route === "object") {
        // The command the user is shown, run as they would, with its questions answered.
        const update = path.join(storeOf(c, r), "step3", file, "update.sh");
        fs.writeFileSync(update, flatpakUpdateScript(route.command));
        m.put([update]);
        // What the manager said is kept, whether the app then is the candidate or not.
        const ran = m.attempt(inWork("update.sh"), []);
        fs.writeFileSync(`${saved}.update.log`, ran.output);
        if (ran.code === FLATPAK_NO_ORIGIN) throw new NotProvable(tail(ran.output));
        const later = ran.output.split("\n").find((l) => l.startsWith(PARENT_LATER));
        if (later !== undefined)
          extra = [
            ...extra,
            `${later}, which Flatpak refuses, so the command also named the commit`,
          ];
        if (ran.code !== 0) throw new Error(`update.sh exited ${ran.code}: ${tail(ran.output)}`);
      } else if (route === "from_app") {
        const taken = journey(
          ["--take-update", "--report", inWork("take.json"), "--app-log", inWork("app.log")],
          candidateJourney,
          inWork("take.json"),
        ) as TakeReport;
        fs.writeFileSync(`${saved}.take.json`, JSON.stringify(taken));
        slow = tookUpdate(taken);
      } else m.run(inWork(script("install")), [inWork(file), APP]);
      stage = "candidate journey";
      const after = journey(
        plain(CANDIDATE_REPORT, link, limit),
        candidateJourney,
        CANDIDATE_REPORT,
      ) as Report;
      fs.writeFileSync(`${saved}.candidate.json`, JSON.stringify(after));
      const afterVerdict = judged(after, session, false, link.length > 0);
      if (!afterVerdict.green) throw new Error(`the candidate's ${afterVerdict.note}`);
      if (after.version !== r.header.version)
        throw new Error(
          `the app reports ${after.version ?? "no version"}, where the candidate is ${r.header.version}`,
        );
      verdict = unsigned ? "not_provable" : "green";
      note = `from ${parentReport.version ?? "the parent"} to ${after.version}: the answer was ${
        unsigned
          ? "a link, since a keyless dry run's Mac build is unsigned, followed by replacing the app; release day checks the update from the app with a signed build"
          : route === "from_app"
            ? "from_app, and the window's Install took it"
            : route === "link"
              ? "a link, followed by replacing the file"
              : extra.some((x) => x.startsWith(PARENT_LATER))
                ? route.command
                : `${route.command}, run as its user would`
      }; ${survival(link)}; ${[...slow, ...extra, session].join("; ")}`;
    } catch (e) {
      // A journey's own note already ends with the session it ran in.
      const why = (e as Error).message;
      // Only a dry run's keyless Flatpak can't be proven; a release's is signed, so no origin is a failure.
      if (e instanceof NotProvable && r.header.dryRun) {
        verdict = "not_provable";
        note = `not provable on a dry run, so release day checks it with a signed build: ${[why, ...extra, session].join("; ")}`;
      } else {
        // A journey's own note already ends with the session it ran in.
        const body = why.endsWith(`; ${session}`) ? why.slice(0, -`; ${session}`.length) : why;
        note = `${stage} failed: ${[body, ...slow, ...extra, session].join("; ")}`;
      }
      // What the app printed, kept for whoever reads why the row is red.
      for (const log of ["app.log", "app.log.err"])
        try {
          fs.writeFileSync(`${saved}.${log}`, m.read(inWork(log)));
        } catch {
          // No such log on the machine: the app never started.
        }
    }
    const errors: Array<unknown> = [];
    try {
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: name,
        run: saved,
        start,
        end: now(),
        verdict,
        note,
      });
    } catch (e) {
      errors.push(e);
    }
    server?.stop();
    release(errors);
    throwAll(errors);
    console.log(`${key}: ${verdict} on ${name}: ${note}`);
  },

  step3old: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("step3old <file>");
    const r = current(c);
    const { link, limit } = downloading(c, r);
    if (r.rows.find((row) => row.key === "build/candidate")?.verdict !== "green")
      throw new Error("step 3 needs the candidate's build recorded green: pnpm gate build");
    const key = `3/${file}/from-0.7.4`;
    if (r.rows.some((row) => row.key === key))
      throw new Error(`${key} is recorded; it runs once per candidate`);
    const { name, m, packages, script, mark, session } = onMachine(c, reach, r, file);
    const kind = packages.find((p) => p.file === file)!;
    if (!FROM_0_7_4.has(kind.name))
      throw new Error(
        `old Arroxy 0.7.4 updates only ${[...FROM_0_7_4].join(", ")}, not ${kind.name}`,
      );
    // Old Arroxy's Flatpak updates from its own repository, which answers with a
    // redirect signed by the release key.  A dry run can't make that redirect, so it
    // points the origin at the candidate's repository.  A real candidate's redirect
    // and repository are checked against the key 0.7.4's install imported.
    const flatpak = kind.name === "flatpak";
    const checked = flatpak && !r.header.dryRun;
    const busy = machineBusy(r, packages as ReadonlyArray<Placed>, name);
    if (busy !== undefined) throw new Error(busy);
    const old = oldArroxy();
    const sums = path.join(old, SUMS);
    if (!fs.existsSync(path.join(old, file)) || !fs.existsSync(sums))
      throw new Error(`old Arroxy 0.7.4's ${file} and its ${SUMS} aren't in ${old}`);
    const expected = sumOf(old, file);
    const candidateFolder = path.join(storeOf(c, r), "candidate");
    // The candidate's journey, under a name the machine's own can't take.
    const candidateJourney = "candidate-journey.mjs";
    const take = path.join(storeOf(c, r), "step3", file, candidateJourney);
    fs.mkdirSync(path.dirname(take), { recursive: true });
    fs.copyFileSync(path.join(testsOf(c, r), JOURNEY), take);
    const scripts = (["install", "node", "uninstall", "left"] as const).map((n) =>
      path.join(testsOf(c, r), script(n)),
    );
    // Old Arroxy's binary isn't called `arroxy-app`: its Node-mode binary is `arroxy.bin`.
    const node = path.join(storeOf(c, r), "step3", file, "old", script("node"));
    fs.mkdirSync(path.dirname(node), { recursive: true });
    fs.writeFileSync(
      node,
      fs
        .readFileSync(path.join(testsOf(c, r), script("node")), "utf8")
        .replaceAll("/arroxy-app", "/arroxy.bin"),
    );
    const unpack = path.join(storeOf(c, r), "step3", file, "unpack-repo.sh");
    const oldUpdate = path.join(storeOf(c, r), "step3", file, "update-old.sh");
    if (flatpak) {
      fs.writeFileSync(
        unpack,
        [
          "#!/bin/bash",
          "set -eu",
          `mkdir -p ${WORK}/flatpak`,
          `tar -xf ${WORK}/${FLATPAK_REPO_TAR} -C ${WORK}/flatpak`,
          ...(checked
            ? [
                `mkdir -p ${WORK}/redirect`,
                `tar -xf ${WORK}/${FLATPAK_REDIRECT_TAR} -C ${WORK}/redirect`,
              ]
            : []),
          "",
        ].join("\n"),
      );
      const feed = `http://127.0.0.1:${c.serve.port}/feed/`;
      fs.writeFileSync(
        oldUpdate,
        checked
          ? flatpakRealCheckScript(
              feed,
              FLATPAK_ID,
              repoUrl(RELEASE_FEED),
              `${WORK}/redirect/repo`,
              `${WORK}/flatpak/repo`,
            )
          : flatpakFromOldScript(feed, FLATPAK_ID),
      );
    }
    // What old Arroxy's updater reads from the machine's own loopback: the
    // candidate's feed files and the package they name.
    const feedFiles = fs
      .readdirSync(candidateFolder)
      .filter((f) => /^latest.*\.yml$/.test(f))
      .map((f) => path.join(candidateFolder, f));
    const start = now();
    m.hold(mark);
    const release = (errors: Array<unknown>) => {
      try {
        m.release(mark);
      } catch (f) {
        errors.push(f);
      }
    };
    try {
      m.fresh();
      appendRow(c, r.file, {
        key,
        phase: "started",
        where: name,
        run: "-",
        start,
        end: "-",
        verdict: "-",
        note: `on ${name}, ${session}`,
      });
    } catch (e) {
      const errors: Array<unknown> = [e];
      release(errors);
      throwAll(errors);
    }
    const saved = path.join(storeOf(c, r), "step3", `${file}.from-0.7.4`);
    let stage = "copy";
    let note: string;
    let verdict: "green" | "red" | "not_provable" = "red";
    let server: Started | undefined;
    let slow: ReadonlyArray<string> = [];
    try {
      m.put([path.join(old, file), ...scripts, take, node]);
      stage = "hash";
      const copied = m.sha256(inWork(file));
      if (copied !== expected)
        throw new Error(
          `the copy's sha256 is ${copied}, where old Arroxy's ${SUMS} says ${expected}`,
        );
      stage = "install";
      const app = m
        .run(inWork(script("install")), [inWork(file), APP])
        .trim()
        .split("\n")
        .at(-1)
        ?.trim();
      if (app === undefined || app === "") throw new Error("the install printed no app path");
      const journey = (words: ReadonlyArray<string>, report: string): unknown => {
        const { code, output } = m.attempt(inWork(script("node")), [
          app,
          inWork(candidateJourney),
          ...words,
        ]);
        const said = tail(output) === "" ? "" : `: ${tail(output)}`;
        if (code !== 0 && code !== 1) throw new Error(`the journey exited ${code}${said}`);
        try {
          return JSON.parse(m.read(report));
        } catch (e) {
          if (code !== 1) throw e;
          throw new Error(`the journey exited 1 and wrote no report${said}`);
        }
      };
      if (flatpak) {
        stage = "feed";
        // The candidate's repository, served from the machine by 0.7.4's own binary in its sandbox.
        if (checked && !fs.existsSync(path.join(candidateFolder, FLATPAK_REDIRECT_TAR)))
          throw new Error(`the candidate's build has no ${FLATPAK_REDIRECT_TAR}`);
        m.put([
          path.join(candidateFolder, FLATPAK_REPO_TAR),
          ...(checked ? [path.join(candidateFolder, FLATPAK_REDIRECT_TAR)] : []),
          unpack,
          oldUpdate,
        ]);
        m.run(inWork("unpack-repo.sh"), []);
        server = m.start(inWork(script("node")), [
          OLD_FLATPAK_APP,
          inWork(candidateJourney),
          "--serve-feed",
          ".",
          "--port",
          String(c.serve.port),
        ]);
        await listening(
          () => m.read(inWork("feed.ready")),
          () => server?.failed(),
        );
        stage = "update";
        const ran = m.attempt(inWork("update-old.sh"), []);
        fs.writeFileSync(`${saved}.update.log`, ran.output);
        if (ran.code !== 0)
          throw new Error(`update-old.sh exited ${ran.code}: ${tail(ran.output)}`);
        // The old app is not left running while the candidate starts.
        server.stop();
        server = undefined;
      } else {
        stage = "update";
        // The package it installed is replaced by the candidate's, which is what the feed names.
        m.put([path.join(candidateFolder, file), ...feedFiles]);
        const taken = journey(
          [
            "--take-update",
            "--update-of",
            "old",
            "--feed",
            ".",
            "--report",
            inWork("take.json"),
            "--app-log",
            inWork("app.log"),
          ],
          inWork("take.json"),
        ) as TakeReport;
        fs.writeFileSync(`${saved}.take.json`, JSON.stringify(taken));
        slow = tookUpdate(taken);
      }
      stage = "candidate journey";
      // The candidate's own script again, for the candidate's binary.
      m.put([path.join(testsOf(c, r), script("node"))]);
      const after = journey(
        [
          "--report",
          inWork("candidate-report.json"),
          ...link,
          "--step-limit",
          limit,
          "--app-log",
          inWork("app.log"),
        ],
        inWork("candidate-report.json"),
      ) as Report;
      fs.writeFileSync(`${saved}.candidate.json`, JSON.stringify(after));
      const afterVerdict = judged(after, session, false, link.length > 0);
      if (!afterVerdict.green) throw new Error(`the candidate's ${afterVerdict.note}`);
      if (after.version !== r.header.version)
        throw new Error(
          `the app reports ${after.version ?? "no version"}, where the candidate is ${r.header.version}`,
        );
      verdict = flatpak && !checked ? "not_provable" : "green";
      note = checked
        ? `from 0.7.4 to ${after.version}: the redirect sends old Arroxy's installs to ${repoUrl(RELEASE_FEED)}, and its summary verifies against the key 0.7.4 imported, and flatpak update took the candidate under that key; ${survival(link)}; ${session}`
        : flatpak
          ? `from 0.7.4 to ${after.version}: flatpak update took the candidate from its unsigned repository served on the machine's loopback, in place of old Arroxy's; the redirect old Arroxy's repository answers with and the signatures 0.7.4 checks are not exercised, since a keyless dry run can't make them; ${survival(link)}; ${session}`
          : `from 0.7.4 to ${after.version}: old Arroxy's own Install took the candidate from a feed on the machine's loopback (ARROXY_UPDATE_FEED_URL, not GitHub's); ${survival(link)}; ${[...slow, session].join("; ")}`;
    } catch (e) {
      const why = (e as Error).message;
      const body = why.endsWith(`; ${session}`) ? why.slice(0, -`; ${session}`.length) : why;
      note = `${stage} failed: ${[body, ...slow, session].join("; ")}`;
      for (const log of ["app.log", "app.log.err"])
        try {
          fs.writeFileSync(`${saved}.${log}`, m.read(inWork(log)));
        } catch {
          // No such log on the machine: the app never started.
        }
    }
    const errors: Array<unknown> = [];
    try {
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: name,
        run: saved,
        start,
        end: now(),
        verdict,
        note,
      });
    } catch (e) {
      errors.push(e);
    }
    server?.stop();
    release(errors);
    throwAll(errors);
    console.log(`${key}: ${verdict} on ${name}: ${note}`);
  },

  uninstall: async (c, reach, args) => {
    const [file] = args;
    if (file === undefined || args.length !== 1) throw new Usage("uninstall <file>");
    const r = current(c);
    if (!r.rows.some((row) => row.key === `2/${file}` && row.phase === "started"))
      throw new Error(`step 2 of ${file} hasn't started, so nothing is installed`);
    const key = `uninstall/${file}`;
    if (r.rows.some((row) => row.key === key)) throw new Error(`${key} is recorded`);
    const { name, m, script, mark, session } = onMachine(c, reach, r, file);
    m.hold(mark);
    const start = now();
    // What is left is listed even when the uninstall failed, which may have
    // removed part of it.
    const errors: Array<unknown> = [];
    const notes: Array<string> = [];
    try {
      m.run(inWork(script("uninstall")), [APP]);
    } catch (e) {
      errors.push(e);
      notes.push(`uninstall failed: ${(e as Error).message}`);
    }
    try {
      const left = m
        .run(inWork(script("left")), [APP])
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l !== "");
      notes.push(left.length === 0 ? "nothing left" : `left: ${left.join(", ")}`);
    } catch (e) {
      errors.push(e);
      notes.push(`left failed: ${(e as Error).message}`);
    }
    const note = notes.join("; ");
    const failed = errors.length > 0;
    try {
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: name,
        run: "-",
        start,
        end: now(),
        verdict: failed ? "red" : "green",
        note: `${note}; ${session}`,
      });
    } catch (e) {
      errors.push(e);
    }
    try {
      m.release(mark);
    } catch (e) {
      errors.push(e);
    }
    throwAll(errors);
    console.log(`${key}: ${note}; ${name} released`);
  },

  step5: async (c, reach, args) => {
    const r = current(c);
    const older = olderOf(reach, r);
    const [file, version] = args;
    if (older.length === 0) {
      if (args.length !== 0) throw new Usage("step5, as the candidate holds no older database");
      // One was released, so a commit that holds none lost it.
      if (olderThan(r.header.version, [FIRST_RELEASE]).length > 0)
        throw new Error(
          `the candidate's commit doesn't hold ${FIRST_RELEASE}'s saved database, which its users have`,
        );
      appendRow(c, r.file, {
        key: NONE_OLDER,
        phase: "ended",
        where: "-",
        run: "-",
        start: now(),
        end: now(),
        verdict: "none_older",
        note: "the candidate's commit holds no older release's database",
      });
      return;
    }
    if (file === undefined || version === undefined || args.length !== 2)
      throw new Usage(`step5 <file> <version>, a version of ${older.join(", ")}`);
    if (!older.includes(version))
      throw new Error(`the candidate holds no older database of ${version}: ${older.join(", ")}`);
    notIntel(c, file);
    const p = packagesOf(c, r)?.find((x) => x.file === file);
    if (p !== undefined && !OPENS_SAVED.has(p.name))
      throw new Error(`step 5 opens databases with ${[...OPENS_SAVED].join(", ")}, not ${p.name}`);
    const databases = path.join(storeOf(c, r), "databases");
    const [database, inventory, answered] = reach.writeSaved(r.header.commit, version, databases);
    if (version === FIRST_RELEASE && answered === undefined)
      throw new Error(
        `the candidate holds no answers of ${version}'s, whose users are asked again`,
      );
    // Who came from old Arroxy to a release that couldn't bring its downloads
    // and sign-ins is asked about them now.
    await freshRun(c, reach, `5/${file}/from-${version}`, file, {
      beside: (name) => [
        database,
        inventory,
        ...(answered === undefined
          ? []
          : [answered, ...oldFiles(name, path.join(databases, name))]),
      ],
      argv: (name) => [
        "--saved-database",
        inWork(path.basename(database)),
        ...(answered === undefined ? [] : ["--answered", answeredOn(name), ...oldArgs(name)]),
      ],
      withOld: answered !== undefined,
      downloads: true,
      said: (report, name) => {
        const saved = report.steps.find((x) => x.name === "saved");
        // With no such step the database was never opened, whatever else passed.
        if (saved === undefined) throw new Error("the journey didn't open the saved database");
        const d = saved.detail;
        return [
          saved.verdict === "passed"
            ? `${version}'s database upgraded, all kept: ${["tasks", "results", "profiles", "settings"].map((k) => `${String(d[k])} ${k}`).join(", ")}`
            : `${version}'s database: ${String(d["message"] ?? d["why"] ?? "no reason given")}`,
          ...(answered === undefined
            ? []
            : [
                `asked once more after ${answeredOn(name) === "everything" ? "bringing everything over" : "starting fresh"} in ${version}`,
                ...saidOfOld(report),
              ]),
        ];
      },
    });
  },

  step6: async (c, { realSite }, args) => {
    const [label, ...rest] = args;
    if ((label !== "signed-in" && label !== "anonymous") || rest.length > 0)
      throw new Usage("step6 signed-in|anonymous");
    const r = current(c);
    const key = `6/${label}`;
    // A run killed between its rows has no verdict, so it runs again on its own started row.
    if (r.rows.some((row) => row.key === key && row.phase === "ended"))
      throw new Error(`${key} has run; it runs once per candidate`);
    const begun = r.rows.find((row) => row.key === key);
    // The YouTube cases fail without the store's account (the other sites' skip),
    // which a wrong path would record as a red the candidate didn't earn.
    const youtube = label === "signed-in" ? devSignIn("youtube") : undefined;
    if (youtube?._tag === "none")
      throw new Error(
        `a signed-in run needs the dev cookie store's YouTube account: ${youtube.reason}`,
      );
    const log = path.join(storeOf(c, r), "step6", `${label}.log`);
    fs.mkdirSync(path.dirname(log), { recursive: true });
    // A run still going holds its label: a second one would remove the first's
    // checkout and overwrite its log.  One that was killed holds nothing.
    const lock = path.join(path.dirname(log), `${label}.lock`);
    const holder = Number(fs.existsSync(lock) ? fs.readFileSync(lock, "utf8") : NaN);
    if (Number.isInteger(holder) && alive(holder))
      throw new Error(
        `${key} is running, as process ${holder}: wait for it to end (or, if that process is not a gate run, remove ${lock})`,
      );
    fs.writeFileSync(lock, String(process.pid));
    if (begun !== undefined && fs.existsSync(log))
      fs.renameSync(log, path.join(path.dirname(log), `${label}.interrupted.log`));
    try {
      const realArgs = label === "anonymous" ? ["--tags-filter", "anonymous"] : [];
      const start = begun?.start ?? now();
      if (begun === undefined)
        appendRow(c, r.file, {
          key,
          phase: "started",
          where: "the Linux dev sandbox",
          run: "-",
          start,
          end: "-",
          verdict: "-",
          note: `scripts/real-site.sh${realArgs.map((a) => ` ${a}`).join("")} at the candidate`,
        });
      let code: number;
      try {
        code = realSite(
          testsAt(r) ?? r.header.commit,
          realArgs,
          log,
          // One per label, so the two may run at once.
          path.join(storeOf(c, r), `real-site-checkout-${label}`),
        );
      } catch (e) {
        appendRow(c, r.file, {
          key,
          phase: "ended",
          where: "the Linux dev sandbox",
          run: log,
          start,
          end: now(),
          verdict: "red",
          note: `real-site.sh didn't run: ${(e as Error).message}`,
        });
        throw e;
      }
      const note = realSiteNote(code, fs.readFileSync(log, "utf8"));
      appendRow(c, r.file, {
        key,
        phase: "ended",
        where: "the Linux dev sandbox",
        run: log,
        start,
        end: now(),
        verdict: code === 0 ? "green" : "red",
        note,
      });
      console.log(
        `${key}: ${code === 0 ? "green" : "red"}; ${note}${code === 0 ? "" : `\nthe maintainer judges it: pnpm gate call ${label} known-issue|fix <why>`}`,
      );
    } finally {
      fs.rmSync(lock, { force: true });
    }
  },

  read: async (c, _reach, args) => {
    const [n, what, ...why] = args;
    if ((what !== "test" && what !== "app" && what !== "blocks") || why.join(" ").trim() === "")
      throw new Usage("read <n> test|app|blocks <why>");
    const r = current(c);
    const unsteady = r.rows.find((row) => String(unsteadyOf(row)?.n) === n);
    if (unsteady === undefined) throw new Error(`the record has no unsteady failure ${n}`);
    appendRow(c, r.file, {
      key: readKey(Number(n)),
      phase: "ended",
      where: unsteady.where,
      run: unsteady.run,
      start: unsteady.end,
      end: now(),
      verdict: what === "blocks" ? "red" : "read",
      note: `${what === "test" ? "the test's fault" : what === "app" ? "a fault of Arroxy's that can ship" : "a fault of Arroxy's that blocks this candidate"}: ${why.join(" ").trim()}`,
    });
    console.log(`read/${n}: ${what === "blocks" ? "red, so this needs a new candidate" : "read"}`);
  },

  repeat: async (c, reach, args) => {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        cause: { type: "string", default: "" },
        evidence: { type: "string", default: "" },
        fixed: { type: "string", default: "" },
      },
    });
    const [key] = positionals;
    if (values.cause === "race" && key !== undefined && positionals.length === 1) {
      if (values.evidence.trim() === "" || values.fixed !== "")
        throw new Usage("repeat <ci key> --cause race --evidence <what the test read too early>");
      return passAlone(c, reach.forgejo, key, values.evidence);
    }
    if (key === undefined || positionals.length !== 1)
      throw new Usage(
        `repeat <key> --cause race|${CAUSES.join("|")} --evidence <what shows it> --fixed <what was done>`,
      );
    const r = current(c);
    const out = setAside(r, key, values, now());
    if ("refused" in out) throw new Error(`${key} can't run again: ${out.refused}`);
    const keys = out.row.where.split(", ");
    const held = holding(r).find((f) => keys.includes(`2/${f}`));
    if (held !== undefined)
      throw new Error(
        `step 2 holds a machine for ${held}: pnpm gate uninstall ${held} releases it`,
      );
    const busy = keys.find((k) => runningNow(c, r).has(k));
    if (busy !== undefined) throw new Error(`${busy} is running: wait for it to end`);
    const { commit, clean } = reach.runner();
    if (values.cause === "test" || values.cause === "gate") {
      if (!clean)
        throw new Error(`the fix isn't committed: this checkout of ${commit} has changes`);
      if ((values.cause === "test" ? testedAt(r, key) : gateOf(r, key)) === commit)
        throw new Error(
          `${key} was judged by this very commit, ${commit}: a fix to a test or the gate lands first, and the gate then runs from it`,
        );
      if (values.cause === "test") {
        if (!reach.isAncestor(r.header.commit, commit))
          throw new Error(`${commit} doesn't come after the candidate, so it fixes no test of it`);
        const app = shipped(reach.changed(r.header.commit, commit));
        if (app.length > 0)
          throw new Error(
            `${commit} also changes what a package holds (${app.slice(0, 5).join(", ")}), so its tests aren't the candidate's: that makes a new candidate`,
          );
        await reach.tests(path.join(storeOf(c, r), `tests-${commit}`), r.header.version);
      }
    }
    // A build that failed may have left the draft its next run makes itself.
    const host = buildHost(reach, r.header);
    for (const label of ["candidate", "parent"] as const)
      for (const row of r.rows)
        if (keys.includes(row.key) && row.key.startsWith(dispatchKey(`release-${label}`)))
          await (
            await host.draft(
              Number(row.run),
              label === "candidate"
                ? { version: r.header.version, feed: "" }
                : { version: parentVersion(r.header.version), feed: "-" },
            )
          ).drop(path.join(storeOf(c, r), label), false);
    // The next run writes the same files, so the first's are moved aside.
    const store = storeOf(c, r);
    const aside = path.join("set-aside", out.row.key.replaceAll("/", "-"));
    for (const f of new Set(keys.flatMap((k) => leftBy(store, k)))) {
      fs.mkdirSync(path.dirname(path.join(store, aside, f)), { recursive: true });
      fs.renameSync(path.join(store, f), path.join(store, aside, f));
    }
    appendRow(c, r.file, { ...out.row, note: `${out.row.note}; its files: ${aside}` });
    // A CI run set aside without a dispatch is one the gate didn't start.
    const again = keys.every((k) => k.startsWith("ci/"))
      ? "the gate's own green run stands in for it"
      : "each runs again by its own command";
    console.log(`set aside: ${keys.join(", ")}; ${again}`);
  },

  call: async (c, _reach, args) => {
    const [label, call, ...why] = args;
    const defender = label?.startsWith(DEFENDER) === true;
    if (
      (label !== "signed-in" && label !== "anonymous" && !defender) ||
      (call !== "known-issue" && call !== "fix") ||
      why.join(" ").trim() === ""
    )
      throw new Usage("call signed-in|anonymous|defender/<file> known-issue|fix <why>");
    const r = current(c);
    const key = defender ? label : `6/${label}`;
    const run = r.rows.find((row) => row.key === key && row.phase === "ended");
    if (run?.verdict !== "red")
      throw new Error(`${key} hasn't ended red, so there is no failure to call`);
    if (defender && flaggedBy(run) === undefined)
      throw new Error(
        `Defender flagged nothing in ${key} (${run.note}): pnpm gate repeat runs it again`,
      );
    if (!defender && call === "known-issue" && !/(^|; )failed: /.test(run.note))
      throw new Error(
        `${key} names no failed test (${run.note}): a run that ran no tests is the gate's own failure, not a known issue`,
      );
    appendRow(c, r.file, {
      key: `${key}/call`,
      phase: "ended",
      where: "-",
      run: "-",
      start: now(),
      end: now(),
      verdict: call === "known-issue" ? "known_issue" : "red",
      note: `the maintainer's call: ${call === "known-issue" ? "ship it as a known issue" : "fix it first"}; ${why.join(" ")}`,
    });
  },

  step7: async (c, { forgejo: f, queueBusy, isAncestor }, args) => {
    const { values } = parseArgs({
      args: [...args],
      options: { cite: { type: "string" }, at: { type: "string" } },
    });
    const r = current(c);
    if (r.rows.some((row) => row.key === "7/mutants")) throw new Error("step 7 is recorded");
    if (values.cite !== undefined || values.at !== undefined) {
      const cited = Number(values.cite);
      const at = values.at ?? "";
      if (!Number.isInteger(cited) || !/^[0-9a-f]{40}$/.test(at))
        throw new Usage("step7 --cite <run> --at <full commit sha>");
      const run = (await f.runs(at)).find((x) => x.index_in_repo === cited);
      if (run === undefined) throw new Error(`run ${cited} isn't among the runs of ${at}`);
      if (run.workflow_id !== MUTANTS)
        throw new Error(`run ${cited} is a run of ${run.workflow_id}, not of ${MUTANTS}`);
      if (run.status !== "success")
        throw new Error(`run ${cited} is ${run.status}: only a green run can be cited`);
      if (!isAncestor(at, r.header.commit))
        throw new Error(`${at} isn't an ancestor of the candidate ${r.header.commit}`);
      const folder = path.join(storeOf(c, r), "mutants");
      const from = records(c)
        .filter((o) => o.file !== r.file)
        .flatMap((o) => o.rows)
        .find(
          (row) =>
            row.key === "7/mutants" &&
            row.run === String(cited) &&
            fs.existsSync(path.join(row.where, "mutants.json")),
        )?.where;
      if (from !== undefined) fs.cpSync(from, folder, { recursive: true });
      else await download(f, MUTANTS_DRAFT, cited, folder);
      if (!fs.existsSync(path.join(folder, "mutants.json")))
        throw new Error(
          `run ${cited} left no mutants.json: no record keeps it and its draft lacks it`,
        );
      appendRow(c, r.file, {
        key: "7/mutants",
        phase: "ended",
        where: folder,
        run: String(cited),
        start: run.created,
        end: now(),
        verdict: "read",
        note: `cited: run ${cited} at ${at}; ${mutantCounts(path.join(folder, "mutants.json"))}; new survivors in changed modules become open items`,
      });
      if (from === undefined) await dropDraft(f, MUTANTS_DRAFT, cited);
      console.log(`Stryker's report of run ${cited} is in ${folder}`);
      return;
    }
    const tries = r.rows.filter((row) => row.key.startsWith(dispatchKey("mutants-"))).length;
    const last = dispatchedRun(r, `mutants-${tries}`);
    const run =
      last === undefined
        ? undefined
        : (await f.runs(r.header.commit)).find((x) => x.index_in_repo === last);
    if (last !== undefined && run === undefined)
      throw new Error(
        `Stryker's run ${last} isn't among the commit's runs: check it in Forgejo before starting another`,
      );
    if (run !== undefined && isGoing(run.status)) {
      console.log(`Stryker's run ${last} is ${run.status}`);
      return;
    }
    if (run?.status === "success") {
      const folder = path.join(storeOf(c, r), "mutants");
      await download(f, MUTANTS_DRAFT, run.index_in_repo, folder);
      appendRow(c, r.file, {
        key: "7/mutants",
        phase: "ended",
        where: folder,
        run: String(run.index_in_repo),
        start: run.created,
        end: now(),
        verdict: "read",
        note: `${mutantCounts(path.join(folder, "mutants.json"))}; new survivors in changed modules become open items`,
      });
      await dropDraft(f, MUTANTS_DRAFT, run.index_in_repo);
      console.log(`Stryker's report is in ${folder}`);
      return;
    }
    if (queueBusy())
      throw new Error(
        "the landing queue has work waiting or running, and Stryker's run would hold a Linux runner it needs for hours: try again once pnpm land --status shows none",
      );
    if (run !== undefined) console.log(`Stryker's run ${last} ended ${run.status}, with no report`);
    const started = await ensureRun(
      c,
      r,
      `mutants-${tries + 1}`,
      MUTANTS,
      r.header.commit,
      {},
      onForgejoCI(f, MUTANTS, r.header.commit, {}),
    );
    console.log(`Stryker's run ${started.number} started; run pnpm gate step7 again once it ends`);
  },

  round: async (c, _reach, args) => {
    const [system = "", sheet, ...more] = args;
    if (!isRoundSystem(system) || sheet === undefined || more.length > 0)
      throw new Usage(`round ${Object.keys(ROUNDS).join("|")} <sheet>`);
    const r = current(c);
    const key = roundKey(system);
    if (r.header.asks?.includes(key) !== true)
      throw new Error(
        `${title(r.header)} doesn't ask for ${key}, so a row of it would count for nothing`,
      );
    if (r.rows.some((row) => row.key === key))
      throw new Error(`${key} is recorded: pnpm gate repeat ${key} sets a red one aside`);
    if (!r.rows.some((row) => row.key === "build/candidate" && row.verdict === "green"))
      throw new Error("the candidate's build isn't recorded green yet: pnpm gate build");
    const text = fs.readFileSync(sheet, "utf8");
    const said = readSheet(text, system);
    if ("refused" in said) throw new Error(`${sheet} can't be recorded: ${said.refused}`);
    const packages = packagesOf(c, r) ?? [];
    if (!packages.some((p) => p.file === said.package && p.os === ROUNDS[system]))
      throw new Error(`the build has no package ${said.package} for ${system}`);
    // A round may start before the gate has taken the build in, so only the hash tells it was of this one.
    const tested = sumOf(path.join(storeOf(c, r), "candidate"), said.package);
    if (tested !== said.sha256)
      throw new Error(
        `the round used another ${said.package}: its sha256 is ${said.sha256}, the candidate's ${tested}`,
      );
    const kept = path.join(storeOf(c, r), sheetOf(system));
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.writeFileSync(kept, text);
    const at = now();
    appendRow(c, r.file, {
      key,
      phase: "ended",
      where: system,
      run: kept,
      start: at,
      end: at,
      verdict: said.verdict,
      note: [
        `${said.package}, sha256 ${said.sha256}`,
        `${said.done} steps done`,
        ...said.open,
        ...said.failedFirst.map((f) => `at first ${f}`),
      ].join("; "),
    });
    console.log(`${key}: ${said.verdict}`);
  },

  close: async (c, reach, args) => {
    const { values } = parseArgs({ args: [...args], options: { abandon: { type: "boolean" } } });
    const held = holding(current(c));
    if (held.length > 0)
      throw new Error(
        `step 2 holds a machine for ${held.join(", ")}: ${held.map((h) => `pnpm gate uninstall ${h}`).join(", ")} releases it`,
      );
    const going = await sweep(c, reach, current(c));
    const r = current(c);
    const lacks = await landingOf(reach, r);
    const s = standing(r, packagesOf(c, r), going, olderOf(reach, r), lacks === undefined);
    // A release's final row and the draft it deletes can't be taken back, and
    // a red result may still be set aside, so only `--abandon` ends it red.
    if (s.verdict === "red" && !r.header.dryRun && values.abandon !== true) {
      const red = s.steps.flatMap((step) => step.items).filter((i) => i.state === "red");
      const why = (key: string) =>
        r.rows.find((row) => row.key === key && row.phase === "ended")?.note ?? "it never ended";
      throw new Error(
        `${title(r.header)} is red, and stays open:\n${red.map((i) => `  ${i.key}: ${why(i.key)}`).join("\n")}\npnpm gate repeat <key> sets one aside when its cause isn't Arroxy's (pnpm gate status says what that needs); pnpm gate close --abandon ends the candidate red`,
      );
    }
    if (s.verdict === "pending" && values.abandon !== true)
      throw new Error(
        `${lacks === undefined ? "" : `its landing is still open: ${lacks}; `}steps are pending or runs going: pnpm gate status lists them; --abandon ends it red`,
      );
    let verdict: "green" | "red" = s.verdict === "green" ? "green" : "red";
    const skips = r.rows.filter((row) => row.verdict === "skipped").map((row) => row.key);
    let note =
      skips.length > 0
        ? `skipped: ${skips.join(", ")}`
        : s.verdict === "pending"
          ? "abandoned with steps pending"
          : `every step ${s.verdict}`;
    const host = buildHost(reach, r.header);
    // A release's draft is checked against what the gate tested before
    // anyone publishes it: a file changed or added since makes it red.
    // A check already recorded stands, so a close that stopped before
    // its final row finishes.
    if (verdict === "green" && host.release !== undefined) {
      const tag = host.release;
      const had = r.rows.find((row) => row.key === "publish/draft");
      let ok = had?.verdict === "green";
      if (had === undefined) {
        const check = reach.publishCheck(
          tag,
          builtAt(r.header),
          path.join(storeOf(c, r), "candidate"),
        );
        if (!check.ok && values.abandon !== true)
          throw new Error(
            `draft ${tag} isn't what the gate tested, so the candidate stays open: pnpm gate build removes the gate's own files from it; anything else, fix on the draft and close again, or --abandon ends it red\n${check.said}`,
          );
        appendRow(c, r.file, {
          key: "publish/draft",
          phase: "ended",
          where: tag,
          run: "-",
          start: now(),
          end: now(),
          verdict: check.ok ? "green" : "red",
          note: check.ok ? `${tag} holds exactly the files the gate tested` : check.said,
        });
        ok = check.ok;
      }
      if (!ok) {
        verdict = "red";
        note = `abandoned: draft ${tag} isn't what the gate tested`;
      }
    }
    // A release's draft the gate didn't pass goes, so no one publishes it
    // and the version can be built again.
    if (verdict === "red") await host.discard();
    appendRow(c, r.file, {
      key: "final",
      phase: "final",
      where: "-",
      run: "-",
      start: r.header.opened,
      end: now(),
      verdict,
      note,
    });
    if (host.release === undefined)
      try {
        await sweepDrafts(reach.forgejo, r);
      } catch (e) {
        // The verdict is recorded; what is left is for the next close to sweep.
        console.error(
          `release drafts of ${title(r.header)} may be left on Forgejo: ${(e as Error).message}`,
        );
      }
    console.log(
      `${title(r.header)}: ${verdict}${verdict === "green" && host.release !== undefined ? `; publish ${host.release}, then pnpm gate published` : ""}`,
    );
  },

  published: async (c, reach) => {
    const passed = records(c)
      .filter(
        (r) =>
          buildHost(reach, r.header).release !== undefined &&
          r.rows.some((row) => row.key === "final" && row.verdict === "green"),
      )
      .sort((a, b) => a.header.opened.localeCompare(b.header.opened))
      .at(-1);
    if (passed === undefined) throw new Error("no release's candidate has passed the gate");
    const tag = buildHost(reach, passed.header).release ?? "";
    const check = reach.publishCheck(
      tag,
      builtAt(passed.header),
      path.join(storeOf(c, passed), "candidate"),
    );
    if (!check.ok)
      throw new Error(`${tag} isn't what ${title(passed.header)} tested:\n${check.said}`);
    console.log(check.said);
  },
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const [name, ...args] = process.argv.slice(2);
  if (name === undefined || commands[name] === undefined) {
    process.stderr.write(`usage: pnpm gate ${Object.keys(commands).join(" | ")}\n`);
    process.exit(2);
  }
  try {
    await runCommand(name, readConfig(), reach(), args);
  } catch (e) {
    if (e instanceof Usage) {
      process.stderr.write(`usage: pnpm gate ${e.message}\n`);
      process.exit(2);
    }
    process.stderr.write(`gate: ${(e as Error).message}\n`);
    process.exit(1);
  }
}
