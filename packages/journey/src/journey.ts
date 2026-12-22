// The user journey a release is judged by on a clean machine: the app
// started as the `arroxy` command starts it, its core waited for, a link
// downloaded, the app quit, and each step's verdict reported.  It drives
// Arroxy only through the `client` package and the contract, as any client
// does, so it judges the install as a user meets it.

import { type ChildProcess, execFile } from "node:child_process";
import * as fs from "node:fs";
import { Cause, Data, Deferred, Duration, Effect, Exit, Option, Schedule, Stream } from "effect";
import {
  connect,
  ensure,
  forceStop,
  hello,
  type Launch,
  launchApp,
  openApp,
  released,
  stop,
} from "@arroxy/client/node/connect";
import { ConnectError, type Hello, Refused } from "@arroxy/client/session";
import { AddReport, WaitAnswer, WatchEvent, WriteReport } from "@arroxy/contract/calls";
import { Imported } from "@arroxy/contract/codes";
import type { Read } from "@arroxy/contract/codec";
import { read } from "@arroxy/contract/decode";
import { ImportRecord, QueueRecord, TaskRecord } from "@arroxy/contract/records";
import { lockHeld } from "@arroxy/os/lock";
import { osProgram } from "@arroxy/os/processes";
import { findCommand } from "./cold.ts";
import { differing, fingerprint, type Staged, stage } from "./oldFolder.ts";
import { type Inventory, missing, stageSaved } from "./saved.ts";

/** What a step found, or why it failed: plain JSON for the report. */
export type Detail = { readonly [k: string]: unknown };

/** What a run is told: whose core, whether to start the app, which link. */
export interface Options {
  // The data folder whose core the journey drives.
  readonly data: string;
  // A core already runs on `data`: the journey neither starts the app nor
  // waits for an app it didn't start.
  readonly attach: boolean;
  // The link to download; none skips the download.
  readonly link?: string;
  // The ready step waits until the core offers the newer release its feed
  // lists, so the report says how this install takes it; without it, the
  // report has the offer only if the core had read its feed by then.
  readonly waitUpdate?: boolean;
  // Told what a step waits for once it starts waiting on the core, for
  // whoever watches the run.
  readonly onWait?: (what: string) => void;
  // The app's executable, which the start opens; none when the journey
  // doesn't run on the app's binary, which fails a start.
  readonly app?: string;
  // Lowers every step's limit to this, so a caller with less time than the
  // steps' own limits gets a report rather than a run it must kill.
  readonly stepLimit?: Duration.Duration;
  // The file the app the start opens writes its stdout to, and its stderr
  // to the same name with `.err` added; none throws them away.
  readonly appLog?: string;
  // The quit step is skipped, `left running`: the journey stops neither the
  // core nor waits for the app, so a later check finds the core up.
  readonly leaveRunning?: boolean;
  // A settings.json to stage as old Arroxy's folder before the start (a
  // clean machine has none): the import step answers the first-start
  // question with everything, and `old_folder` checks the folder is as it
  // was once the core has quit.  The journey fails the step, and starts
  // nothing, when that folder already exists.
  readonly oldArroxy?: string;
  // A release's saved database, `<version>.db` with its note beside it: the
  // data folder is made with it before the start, and the `saved` step,
  // after ready, checks that the core serves everything the note lists.
  // The journey fails the step, and starts nothing, when the data folder
  // already exists.  The report has that step only with this set.
  readonly savedDatabase?: string;
  // The package installs the `arroxy` command, which the app's start puts
  // on the PATH after its core answers: the `command` step, after ready,
  // waits until a new terminal finds it, as a user's terminal opened after
  // the first start does.  The report has that step only with this set.
  readonly command?: boolean;
}

export type StepName =
  | "start"
  | "ready"
  | "command"
  | "saved"
  | "import"
  | "download"
  | "quit"
  | "old_folder";

/**
 * One step as the report gives it: `skipped` when the run didn't ask for it
 * or a step it needs failed; `detail` says what it found, or on a failure
 * its `code` and `message`.
 */
export interface Step {
  readonly name: StepName;
  readonly verdict: "passed" | "failed" | "skipped";
  readonly ms: number;
  readonly detail: Detail;
}

/** A delivered file and its size in bytes. */
export interface File {
  readonly path: string;
  readonly size: number;
}

/**
 * The run's report: `passed` when no step failed; the version and update
 * answer of the core the ready step reached; the download's main file.
 */
export interface Report {
  readonly passed: boolean;
  readonly version?: string;
  readonly update?: Hello["update"];
  readonly file?: File;
  readonly steps: ReadonlyArray<Step>;
}

// A step that ends without what it checks: its code and message, and
// whatever else a reader of the report needs to see why.
class Failed extends Data.TaggedError("Failed")<{ readonly detail: Detail }> {}
const failed = (code: string, message: string, rest: Detail = {}) =>
  Effect.fail(new Failed({ detail: { code, message, ...rest } }));

// How long each step may take before it fails rather than hang: a start
// may first stop an older core, a core may migrate a large database before
// it is ready, a first download sets up the tools, and a quit waits for
// the core's drain and then the app.
const LIMITS: { readonly [s in StepName]: Duration.Input } = {
  // A minute for an old core's drain, then the 2 minutes a client waits for
  // the app it opened (connect.ts, `OPEN_WAIT`).
  start: "3 minutes",
  ready: "2 minutes",
  command: "1 minute",
  saved: "1 minute",
  import: "2 minutes",
  download: "15 minutes",
  quit: "3 minutes",
  old_folder: "1 minute",
};
// Step `name`'s limit: its own, or `cap` when that is shorter.
const limitOf = (name: StepName, cap?: Duration.Duration) => {
  const own = Duration.fromInputUnsafe(LIMITS[name]);
  return cap === undefined ? own : Duration.min(own, cap);
};

// The client the journey says it is: it reaches the core as the command does.
const CLIENT = "cli";

// What failed a step, from its cause.
const whyOf = (cause: Cause.Cause<unknown>): Detail => {
  const e = Cause.squash(cause);
  if (e instanceof Failed) return e.detail;
  if (e instanceof ConnectError)
    return {
      code: e.code,
      message: e.message,
      ...(e.failure === undefined ? {} : { failure: e.failure }),
    };
  if (e instanceof Refused)
    return {
      code: String(e.refusal["code"] ?? "refused"),
      message: String(e.refusal["message"] ?? ""),
    };
  return { code: "crashed", message: Cause.pretty(cause) };
};

/**
 * Runs step `name` within its limit, or `cap` when that is shorter, timed:
 * its detail when it succeeds, else why it failed, `timed_out` when the
 * limit came first, which interrupts it.  Never fails.
 */
export const timed = <E>(
  name: StepName,
  run: Effect.Effect<Detail, E>,
  cap?: Duration.Duration,
): Effect.Effect<Step> =>
  Effect.gen(function* () {
    const limit = limitOf(name, cap);
    const since = performance.now();
    const exit = yield* Effect.exit(
      run.pipe(
        Effect.timeoutOrElse({
          duration: limit,
          orElse: () =>
            failed("timed_out", `The ${name} didn't finish within ${Duration.format(limit)}`),
        }),
      ),
    );
    const ms = Math.round(performance.now() - since);
    return Exit.isSuccess(exit)
      ? { name, verdict: "passed" as const, ms, detail: exit.value }
      : { name, verdict: "failed" as const, ms, detail: whyOf(exit.cause) };
  });

/**
 * The download step, within its limit or `cap` when that is shorter
 * (`timed`).  `run` asks the core to wait for the task for at most the
 * milliseconds it is given, a little under that limit, so a task still
 * going comes back unsettled within it and the report says what it was
 * doing, rather than only that the step timed out.
 */
export const downloadStep = <E>(
  run: (waitMs: number) => Effect.Effect<Detail, E>,
  cap?: Duration.Duration,
): Effect.Effect<Step> => {
  const limit = Duration.toMillis(limitOf("download", cap));
  return timed("download", run(limit - Math.min(60_000, limit / 2)), cap);
};

// How the process the journey launched ended: its exit code, its signal,
// or the code of its failure to start.
type AppEnd = number | string | null;
interface Launched {
  readonly process: ChildProcess;
  readonly ended: Deferred.Deferred<AppEnd>;
}

const skipped = (name: StepName, why: string): Step => ({
  name,
  verdict: "skipped",
  ms: 0,
  detail: { why },
});

type Task = Read<typeof TaskRecord>;

// A task's end as the report gives it: its state, and its failure's or
// notices' codes with their parameters.
const endOf = (t: Task): Detail => ({
  task: t.ref.id,
  state: t.state._tag,
  ...(t.state._tag === "failed"
    ? {
        failure: {
          code: t.state.failure.code,
          params: t.state.failure.params,
          message: t.state.failure.message,
        },
      }
    : {}),
  ...(t.notices.length === 0
    ? {}
    : { notices: t.notices.map((n) => ({ code: n.code, params: n.params })) }),
});

// The files of a done task's required outputs, each checked on disk: none
// delivered, one missing and one empty each fail the download with a code
// of its own.
export const deliveredOf = (t: Task): Effect.Effect<ReadonlyArray<File>, Failed> =>
  Effect.gen(function* () {
    const paths = t.outputs
      .filter((o) => o.required && o.state === "delivered")
      .flatMap((o) => o.files);
    if (paths.length === 0)
      return yield* failed("no_file", "The task ended done with no file delivered", endOf(t));
    const files: Array<File> = [];
    for (const p of paths) {
      const stat = fs.statSync(p, { throwIfNoEntry: false });
      if (stat === undefined || !stat.isFile())
        return yield* failed("file_missing", `The delivered file isn't there: ${p}`, endOf(t));
      if (stat.size === 0)
        return yield* failed("file_empty", `The delivered file is empty: ${p}`, endOf(t));
      files.push({ path: p, size: stat.size });
    }
    return files;
  });

// Adds `link` and waits until the core says its task has settled: ended,
// or waiting on a person, which no one in the journey is.
const download = (data: string, link: string, wait: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const s = yield* connect(data, CLIENT);
      const added = read(
        AddReport,
        yield* s.call("add", { inputs: [{ _tag: "link", url: link }] }),
      );
      const task = added.tasks[0]?.ref;
      if (task === undefined)
        return yield* failed("not_added", "The core made no task of the link", {
          outcome: added.outcome,
          skipped: added.skipped,
        });
      const waited = read(WaitAnswer, yield* s.call("wait", { ref: task, timeout: wait }));
      const t = read(TaskRecord, yield* s.call("get", { ref: task }));
      const onPerson = waited.onPerson.tasks.find(
        (x) => x.ref.id === task.id && x.state._tag !== "failed",
      );
      if (onPerson !== undefined) {
        const wait =
          onPerson.state._tag === "queued" || onPerson.state._tag === "active"
            ? onPerson.state.wait
            : undefined;
        return yield* failed("needs_person", "The task waits on a person", {
          ...endOf(t),
          // What it waits on: the hold's code when held, else the wait's kind.
          waitsOn:
            wait === undefined ? "unknown" : wait._tag === "held" ? wait.hold.code : wait._tag,
          message: onPerson.message,
        });
      }
      if (!waited.settled)
        return yield* failed("not_settled", "The task was still going when the wait ended", {
          ...endOf(t),
          ...(t.state._tag === "queued" || t.state._tag === "active"
            ? {
                wait: t.state.wait,
                steps: t.steps.map((x) => ({ kind: x.kind, state: x.state })),
              }
            : {}),
        });
      if (t.state._tag !== "done")
        return yield* failed(`task_${t.state._tag}`, "The task didn't end done", endOf(t));
      const files = yield* deliveredOf(t);
      return { ...endOf(t), files };
    }),
  );

// A link of a site yt-dlp knows to use DRM for all its videos, which every
// tools list a package carries refuses: one of its tests' examples.
export const DRM_LINK = "https://www.channel4.com/programmes/gurren-lagann/on-demand/69960-001";

// That the core refuses `DRM_LINK` as its tools list says, making no task:
// the list the package carries reached the core.
const refusesDrm = (data: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const s = yield* connect(data, CLIENT);
      const added = read(
        AddReport,
        yield* s.call("add", { inputs: [{ _tag: "link", url: DRM_LINK }] }),
      );
      const reason = added.skipped[0]?.params?.["reason"] as { code?: string } | undefined;
      if (added.tasks.length > 0 || reason?.code !== "site_refused")
        return yield* failed("drm_not_refused", "The core didn't refuse a DRM site's link", {
          link: DRM_LINK,
          outcome: added.outcome,
          skipped: added.skipped,
        });
      return { refused: DRM_LINK };
    }),
  );

// The queue's first-start notice, once the core has one.
const firstStartNotice = (queue: Read<typeof QueueRecord>) =>
  queue.notices.find((n) => n.code === "updated" || n.code === "updated_asks");

// Answers the question about old Arroxy's settings with everything it
// offers, and reads from the queue's notice what came over and what stayed
// behind.  Fails unless the notice asked, the answer changed something and
// the notice reports the queue, which old Arroxy keeps, left behind.
const importAll = (data: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const s = yield* connect(data, CLIENT);
      const asked = firstStartNotice(
        read(QueueRecord, yield* s.call("get", { ref: { _tag: "queue" } })),
      );
      const codes = (asked?.actions ?? []).map((a) => a.code);
      if (!codes.includes("preview_import"))
        return yield* failed("not_asked", "The queue's notice didn't ask about old Arroxy", {
          notice: asked?.code ?? "none",
          actions: codes,
        });
      const question = read(ImportRecord, yield* s.call("get", { ref: { _tag: "import" } }));
      const answer = read(
        WriteReport,
        yield* s.call("edit", {
          batch: [
            {
              ref: { _tag: "import" },
              patch: {
                groups: question.groups.map((g) => g.group),
                profiles: question.profiles.map((p) => p.id),
              },
            },
          ],
        }),
      );
      const result = answer.results[0];
      if (result?.outcome !== "changed")
        return yield* failed("not_changed", "The answer changed nothing", {
          outcome: result?.outcome ?? "none",
          skipped: result?.skipped ?? [],
        });
      const told = firstStartNotice(
        read(QueueRecord, yield* s.call("get", { ref: { _tag: "queue" } })),
      );
      const raw = told?.code === "updated" ? told.params?.["imported"] : undefined;
      if (raw === undefined)
        return yield* failed("not_told", "The queue's notice doesn't say what came over", {
          notice: told?.code ?? "none",
        });
      const { came, left, failed: broke } = read(Imported, raw);
      if (broke !== undefined)
        return yield* failed("import_failed", "The import ran into an error", {
          came,
          left,
          broke,
        });
      if (came.profiles + came.settings === 0)
        return yield* failed("nothing_came", "The import brought no profile and no setting", {
          came,
          left,
        });
      // A write Settings refused stays in `left`: what the import couldn't
      // bring, which it names, such as a tool file that isn't on this machine.
      return { came, left };
    }),
  );

// That the core serves all that `held`, a saved database's note, lists.  Then
// it puts the route back to Arroxy's own: the database keeps the one to the
// test site it was made with, a proxy no longer there, through which nothing
// after this step could download.
const servesSaved = (data: string, held: Inventory) =>
  Effect.scoped(
    Effect.gen(function* () {
      const s = yield* connect(data, CLIENT);
      const find = (of: string) =>
        Effect.map(
          s.call("find", { of: { _tag: of, where: {} }, page: { limit: 100 } } as never),
          (page) => (page as { records: ReadonlyArray<{ [k: string]: unknown }> }).records,
        );
      const found = {
        task: yield* find("task"),
        result: yield* find("result"),
        profile: yield* find("profile"),
        setting: yield* find("setting"),
      };
      const lost = missing(held, found);
      if (lost.length > 0)
        return yield* failed("not_kept", `The upgrade didn't keep the ${lost.join(", ")}`, {
          lost,
          held,
        });
      const { results } = read(
        WriteReport,
        yield* s.call("edit", {
          batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: null } }],
        }),
      );
      if (results[0]?.outcome !== "changed")
        return yield* failed("not_changed", "The route to the test site wasn't cleared", {
          outcome: results[0]?.outcome ?? "none",
        });
      return {
        tasks: held.tasks.length,
        results: held.results.length,
        profiles: held.profiles.length,
        settings: Object.keys(held.settings).length,
      };
    }),
  );

// The newer release the core offers, once its queue's record says so, and
// how this install takes it.
const offered = (data: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const s = yield* connect(data, CLIENT);
      const offer = yield* s.watch({ of: { _tag: "queue" } }).pipe(
        Stream.map((raw) => {
          const e = read(WatchEvent, raw);
          return e._tag === "record" && e.record._tag === "queue" ? e.record.update : undefined;
        }),
        Stream.filter((u) => u !== undefined),
        Stream.runHead,
      );
      if (Option.isNone(offer))
        return yield* failed("no_update", "The core stopped before it offered an update");
      const { version, how } = offer.value;
      return { version, how };
    }),
  );

// Ends the process the journey launched, with every process it started on
// Windows and its process group elsewhere (the app is started detached, as
// its group's leader); on macOS that is the `open -W` waiting for the app.
const endLaunched = (p: ChildProcess) =>
  Effect.callback<void>((resume) => {
    const pid = p.pid;
    if (pid === undefined || p.exitCode !== null || p.signalCode !== null)
      return resume(Effect.void);
    if (process.platform === "win32")
      return void execFile(
        osProgram("taskkill"),
        ["/T", "/F", "/PID", String(pid)],
        { windowsHide: true },
        () => resume(Effect.void),
      );
    try {
      process.kill(process.platform === "darwin" ? pid : -pid, "SIGKILL");
    } catch {
      // Gone since the look above.
    }
    resume(Effect.void);
  });

/**
 * Runs the journey's steps in order and reports each, each within its
 * limit.  A step a failed one leaves without its core is skipped; the quit
 * runs whenever a core may be running, its data folder held (or its lock
 * unreadable) or the app opened, and stops a core that comes up while the
 * app is still ending; a quit that runs out of time force-stops the core
 * and ends the process the journey launched, so no failure leaves a core
 * or an app behind.  Never fails: what goes wrong is a step's verdict.
 */
export const journey = (o: Options): Effect.Effect<Report> =>
  Effect.gen(function* () {
    // The process this run launched and, once it ends, how: the quit waits
    // for it, and a failed step says whether it had ended (`exit`).
    let opened: Launched | undefined;
    const launch =
      (app: string): Launch =>
      (args) => {
        const child: ChildProcess = launchApp(
          app,
          o.appLog === undefined ? {} : { output: o.appLog },
        )(args).process;
        const ended = Deferred.makeUnsafe<AppEnd>();
        const end = (how: AppEnd) => void Deferred.doneUnsafe(ended, Effect.succeed(how));
        child.once("exit", (code, signal) => end(code ?? signal));
        child.once("error", (e: NodeJS.ErrnoException) => end(e.code ?? "error"));
        opened = { process: child, ended };
        // Never released: the quit waits for this process, which on macOS
        // is the `open -W` that ends with the app.
        return { process: child, release: () => {} };
      };

    // Each step within its limit, or the run's step limit when shorter.
    const step = <E>(name: StepName, run: Effect.Effect<Detail, E>) =>
      timed(name, run, o.stepLimit);

    // Whether the app the journey launched has ended, and how.
    const appNow = (app: Launched): Effect.Effect<Detail> =>
      Effect.flatMap(Deferred.poll(app.ended), (how) =>
        Option.isNone(how)
          ? Effect.succeed({ appExited: false })
          : Effect.map(how.value, (exit) => ({
              appExited: true,
              appExit: exit,
            })),
      );
    // A failed step's detail says whether that app had ended by then
    // (`seen`, else now) and how: a start whose app ended at once handed its
    // launch to another app, or crashed, rather than waited on a slow core.
    const withApp = (s: Step, seen?: Detail): Effect.Effect<Step> => {
      const app = opened;
      return s.verdict !== "failed" || app === undefined
        ? Effect.succeed(s)
        : Effect.map(seen === undefined ? appNow(app) : Effect.succeed(seen), (d) => ({
            ...s,
            detail: { ...s.detail, ...d },
          }));
    };

    // Old Arroxy's folder, staged before anything starts: when it can't be,
    // nothing starts, so no core reads a folder that isn't a clean machine's.
    let staged: Staged | undefined;
    const staging: Step | undefined =
      o.oldArroxy === undefined
        ? undefined
        : yield* step(
            "old_folder",
            Effect.try({
              try: () => {
                staged = stage(o.oldArroxy!);
                return { folder: staged.folder };
              },
              catch: (e) =>
                new Failed({
                  detail: { code: "not_staged", message: (e as Error).message },
                }),
            }),
          );
    // The saved database, staged the same way: the start would make a new one.
    let held: Inventory | undefined;
    const stagedSaved: Step | undefined =
      o.savedDatabase === undefined
        ? undefined
        : yield* step(
            "saved",
            Effect.try({
              try: () => {
                held = stageSaved(o.savedDatabase!, o.data);
                return {};
              },
              catch: (e) =>
                new Failed({
                  detail: { code: "not_staged", message: (e as Error).message },
                }),
            }),
          );
    const blocked = [staging, stagedSaved].find((s) => s?.verdict === "failed")?.name;

    const start =
      blocked !== undefined
        ? skipped("start", `${blocked} failed`)
        : o.attach
          ? skipped("start", "attach")
          : yield* withApp(
              yield* step(
                "start",
                Effect.gen(function* () {
                  if (o.app === undefined)
                    return yield* failed(
                      "not_on_app",
                      "Run the journey on the app's binary in Node mode (ELECTRON_RUN_AS_NODE=1), or pass --attach",
                    );
                  const r = yield* ensure(o.data, CLIENT, openApp(o.app, launch(o.app)));
                  return { app: o.app, started: r.started, replaced: r.replaced };
                }),
              ),
            );

    let version: string | undefined;
    let update: Hello["update"];
    const ready =
      blocked !== undefined
        ? skipped("ready", `${blocked} failed`)
        : start.verdict === "failed"
          ? skipped("ready", "start failed")
          : yield* step(
              "ready",
              Effect.gen(function* () {
                // A session opens only on a ready core whose contract matches.
                yield* Effect.scoped(connect(o.data, CLIENT));
                const h = yield* hello(o.data, CLIENT);
                version = h.versions.app;
                const drm = yield* refusesDrm(o.data);
                if (h.update === undefined && o.waitUpdate === true) {
                  o.onWait?.("the core to offer the newer release its feed lists");
                  update = yield* offered(o.data);
                } else update = h.update;
                return {
                  version: h.versions.app,
                  contract: h.versions.contract,
                  state: h.state.code,
                  ...drm,
                  ...(update === undefined ? {} : { update }),
                };
              }),
            );

    // Nothing says when the app's start has put the command, so the step
    // looks again every half second, failing 5 s before its limit, which
    // leaves a last look on Windows, a PowerShell run, time to end.
    const command =
      o.command !== true
        ? undefined
        : ready.verdict !== "passed"
          ? skipped("command", "ready failed")
          : yield* step(
              "command",
              Effect.gen(function* () {
                const deadline =
                  performance.now() + Duration.toMillis(limitOf("command", o.stepLimit)) - 5000;
                const look = Effect.tryPromise({
                  try: () => findCommand(process.env, process.platform),
                  catch: (e) =>
                    new Failed({
                      detail: {
                        code: "path_unread",
                        message: `The PATH a new terminal gets couldn't be read: ${(e as Error).message}`,
                      },
                    }),
                });
                const first = yield* look;
                if (first !== undefined) return { command: first };
                o.onWait?.("a new terminal to find the arroxy command");
                const found = yield* look.pipe(
                  Effect.repeat({
                    until: (f) => f !== undefined || performance.now() > deadline,
                    schedule: Schedule.spaced("500 millis"),
                  }),
                );
                return found === undefined
                  ? yield* failed(
                      "no_command",
                      "A new terminal finds no arroxy command, which the app's start puts on the PATH",
                    )
                  : { command: found };
              }),
            );

    const saved =
      stagedSaved === undefined || held === undefined
        ? stagedSaved
        : ready.verdict !== "passed"
          ? skipped("saved", "ready failed")
          : yield* step("saved", servesSaved(o.data, held));

    const imported =
      o.oldArroxy === undefined
        ? skipped("import", "no old Arroxy")
        : ready.verdict !== "passed"
          ? skipped("import", "ready failed")
          : yield* step("import", importAll(o.data));

    let files: ReadonlyArray<File> = [];
    const link = o.link;
    const got =
      link === undefined
        ? skipped("download", "no link")
        : ready.verdict !== "passed"
          ? skipped("download", "ready failed")
          : yield* downloadStep(
              (wait) =>
                Effect.tap(download(o.data, link, wait), (d) =>
                  Effect.sync(() => (files = d.files)),
                ),
              o.stepLimit,
            );

    // A core may run whenever its lock isn't known to be free.
    const mayRun = () => lockHeld(o.data) !== false;
    // Stops the core and waits for its drain to let go of the folder.
    const stopCore = Effect.andThen(stop(o.data, CLIENT), released(o.data));
    const app = opened;
    // How the app stood when the quit ran out of time.
    let atLimit: Detail | undefined;
    const quit =
      blocked !== undefined
        ? skipped("quit", `${blocked} failed`)
        : o.leaveRunning === true
          ? skipped("quit", "left running")
          : !mayRun() && app === undefined
            ? skipped("quit", "no core running")
            : yield* step(
                "quit",
                Effect.gen(function* () {
                  if (mayRun()) yield* stopCore;
                  if (app === undefined) return { daemonEnded: true };
                  // The app may still be starting its core: one that comes up
                  // before the app ends is stopped, which ends the app.
                  const ended = Deferred.await(app.ended);
                  const held = Effect.sync(mayRun).pipe(
                    Effect.repeat({
                      until: (h) => h,
                      schedule: Schedule.spaced("100 millis"),
                    }),
                  );
                  yield* Effect.raceFirst(ended, Effect.andThen(held, stopCore));
                  const exit = yield* ended;
                  // Its core may have taken the folder as the app ended.
                  if (mayRun()) yield* stopCore;
                  // The app ends 0 once its core stopped; anything else is a crash
                  // or a Quit that gave up.  On macOS it is `open -W`'s status.
                  if (exit !== 0)
                    return yield* failed("app_failed", `The app ended with ${String(exit)}`, {
                      daemonEnded: true,
                      appExited: true,
                      appExit: exit,
                    });
                  return { daemonEnded: true, appExited: true, appExit: exit };
                }).pipe(
                  // Out of time: nothing is left running, once the report knows
                  // whether the app had ended on its own.
                  Effect.onInterrupt(() =>
                    (app === undefined
                      ? Effect.void
                      : Effect.tap(appNow(app), (d) => Effect.sync(() => (atLimit = d)))
                    ).pipe(
                      Effect.andThen(forceStop(o.data)),
                      Effect.andThen(app === undefined ? Effect.void : endLaunched(app.process)),
                    ),
                  ),
                ),
              );

    const quitted = yield* withApp(quit, atLimit);
    // The staged folder is as it was, once nothing runs that could write it.
    const old =
      staging === undefined
        ? skipped("old_folder", "no old Arroxy")
        : staged === undefined
          ? staging
          : yield* step(
              "old_folder",
              Effect.suspend(() => {
                const s = staged!;
                const changed = differing(s.before, fingerprint(s.folder));
                return changed.length === 0
                  ? Effect.succeed({ folder: s.folder, entries: s.before.size })
                  : failed("changed", "The install changed old Arroxy's folder", {
                      folder: s.folder,
                      changed,
                    });
              }),
            );
    const steps = [
      start,
      ready,
      ...(command === undefined ? [] : [command]),
      ...(saved === undefined ? [] : [saved]),
      imported,
      got,
      quitted,
      old,
    ];
    return {
      passed: steps.every((s) => s.verdict !== "failed"),
      ...(version === undefined ? {} : { version }),
      ...(update === undefined ? {} : { update }),
      ...(files[0] === undefined ? {} : { file: files[0] }),
      steps,
    };
  });
