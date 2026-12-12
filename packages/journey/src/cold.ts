// The use-it-cold pass of `CONTRIBUTING.md`: what a newcomer who knows only
// what Arroxy is for does with the installed `arroxy` command, scripted
// for the release gate (`journey.mjs --cold`).  Each rule below is that
// section's: errors come first and short and end with the command that
// shows the full help, top-level help shows a copyable example of the
// everyday job, a missing core says how to start one (`no core`: `arroxy
// daemon status` is the command that answers so without opening the app,
// which every command served by the core does when run from the app, except
// help, which says so at once), and
// the job is done end to end with only what the command shows.  What the pass can't judge
// (the words a newcomer reads, the window) stays with a person.
//
// The command is found as a new terminal finds it: on Windows the `arroxy`
// on the PATH the registry gives a terminal opened now, since this
// process's own PATH predates whatever the app's start joined to it;
// elsewhere the path the user's login interactive shell prints, since only
// its startup files hold what the app added.
// `expectCommand` says whether the package installs one at all (only an
// app on the user's own data folder does): finding one where none is
// expected fails as much as missing one.  The pass runs without the app's
// Node-mode variable, which would turn the command into a plain Node run.
// Phase `without-core` may leave a core running: its typo opens the app.  Phase `with-core` needs the app already running and ends by stopping
// its core through the command, then waits for the drain to let go of the
// data folder, as the journey's quit does, before it asks `daemon status`:
// a draining core still answers.  Never throws: what goes wrong is a
// failed check.

import { execFile, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { Effect } from "effect";
import { released } from "@arroxy/client/node/connect";
import { windowsTerminalPath } from "@arroxy/os/terminalPath";

export type Phase = "without-core" | "with-core";

/** One check: `argv` and `exit` of the command that decided it, and its `output`, stdout then stderr. */
export interface Check {
  readonly name: string;
  readonly verdict: "passed" | "failed" | "skipped";
  readonly why?: string;
  readonly argv: ReadonlyArray<string>;
  readonly exit: number | null;
  readonly output: string;
}

/** The pass's report: `command` is the path it found, or null. */
export interface ColdReport {
  readonly passed: boolean;
  readonly phase: Phase;
  readonly command: string | null;
  readonly checks: ReadonlyArray<Check>;
}

export interface ColdOptions {
  readonly phase: Phase;
  readonly expectCommand: boolean;
  /** The data folder whose core the command reaches, for `with-core`'s stop to wait on. */
  readonly data: string;
  /** A link for the everyday job; without one it is skipped. */
  readonly link?: string;
  /** Default `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Default `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

const LIMIT_MS = 60_000;
// A download outlasts the limit of the other commands: the journey's own.
const DOWNLOAD_LIMIT_MS = 15 * 60_000;
// A command that opens the app for a core: the app's start may take the two
// minutes `openApp` waits for it and then up to a translated start's minute to
// prove itself, and the journey must not end the command before it reports
// its own failure.  A first start measured 52 s on an x64 build under Rosetta,
// which is why 60 s doesn't do.
const START_LIMIT_MS = 3.5 * 60_000;
const MAX_OUTPUT = 4000;
const MAX_ERROR_LINES = 6;

/**
 * The path of the `arroxy` a new terminal runs, or undefined.  On Windows
 * the folders come from `terminalPath`, the registry's by default; it
 * rejects when they can't be read, rather than look along this process's
 * own PATH, which a new terminal doesn't get.  Elsewhere the login shell
 * runs within `LIMIT_MS`, without blocking the caller's timers.
 */
export const findCommand = async (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  terminalPath: () => Promise<ReadonlyArray<string>> = windowsTerminalPath,
): Promise<string | undefined> => {
  if (platform === "win32") {
    const dirs = await terminalPath();
    for (const dir of dirs)
      for (const ext of [".exe", ".cmd"]) {
        const file = path.join(dir, `arroxy${ext}`);
        if (fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true) return file;
      }
    return undefined;
  }
  const shell = env["SHELL"] ?? (platform === "darwin" ? "zsh" : "bash");
  const stdout = await new Promise<string>((resolve) =>
    execFile(
      shell,
      ["-ilc", "command -v arroxy"],
      { env, encoding: "utf8", timeout: LIMIT_MS },
      (_e, out) => resolve(out ?? ""),
    ),
  );
  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .findLast((l) => path.isAbsolute(l));
};

interface Ran {
  readonly argv: ReadonlyArray<string>;
  readonly exit: number | null;
  readonly output: string;
}

const lines = (output: string) => output.split("\n").filter((l) => l.trim() !== "");

const cap = (output: string) =>
  output.length <= MAX_OUTPUT ? output : `…${output.slice(-MAX_OUTPUT)}`;

/** Runs the command with `args`, as the pass runs every one. */
const run = (
  command: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  limit = LIMIT_MS,
): Ran => {
  const clean = { ...env };
  delete clean["ELECTRON_RUN_AS_NODE"];
  const batch = /\.cmd$/i.test(command);
  const ran = spawnSync(
    batch ? `"${command}"` : command,
    batch ? args.map((a) => `"${a}"`) : [...args],
    {
      env: clean,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      timeout: limit,
      maxBuffer: 16 * 1024 * 1024,
      shell: batch,
    },
  );
  const failure = ran.error === undefined ? "" : `${ran.error.message}\n`;
  return {
    argv: [command, ...args],
    exit: ran.status,
    output: cap(`${ran.stdout ?? ""}${ran.stderr ?? ""}${failure}`),
  };
};

const verdictOf = (name: string, r: Ran, problem: string | undefined): Check => ({
  name,
  verdict: problem === undefined ? "passed" : "failed",
  ...(problem === undefined ? {} : { why: problem }),
  ...r,
});

/**
 * Why `r` isn't an error that comes first, short, and ends with the command
 * that shows the full help (which holds `last`); undefined when it is one.
 */
const notAnError = (r: Ran, last: string): string | undefined => {
  if (r.exit === 0 || r.exit === null) return `it exited ${String(r.exit)}, not an error`;
  const all = lines(r.output);
  if (r.output.split("\n")[0]?.trim() === "") return "its first line is empty";
  if (all.length > MAX_ERROR_LINES) return `it prints ${all.length} lines, over ${MAX_ERROR_LINES}`;
  if (!(all.at(-1) ?? "").includes(last))
    return `its last line doesn't name ${last}: ${all.at(-1) ?? "(nothing)"}`;
  return undefined;
};

const EXAMPLE = /arroxy \S+.*https?:\/\//;

/** The pass: see the module comment. */
export const cold = async (o: ColdOptions): Promise<ColdReport> => {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  let unread: string | undefined;
  const command =
    (await findCommand(env, platform).catch((e: unknown) => {
      unread = e instanceof Error ? e.message : String(e);
      return undefined;
    })) ?? null;
  const report = (checks: ReadonlyArray<Check>): ColdReport => ({
    passed: checks.every((c) => c.verdict !== "failed"),
    phase: o.phase,
    command,
    checks,
  });
  const names =
    o.phase === "without-core"
      ? ["help", "typo", "no core"]
      : ["help", "typo", "missing argument", "everyday", "stop"];
  const none = { argv: [], exit: null, output: "" };
  if (unread === undefined && command === null && !o.expectCommand)
    return report(
      names.map((name) => ({
        name,
        verdict: "skipped" as const,
        why: "this package installs no arroxy command",
        ...none,
      })),
    );
  if (unread !== undefined || command === null || !o.expectCommand)
    return report([
      {
        name: "command",
        verdict: "failed",
        why:
          unread !== undefined
            ? `the PATH a new terminal gets couldn't be read: ${unread}`
            : command === null
              ? "a new terminal finds no arroxy command, which this package installs"
              : `a new terminal finds ${command}, which this package doesn't install`,
        ...none,
      },
    ]);

  const go = (args: ReadonlyArray<string>, limit?: number) => run(command, args, env, limit);
  if (o.phase === "without-core") {
    // First, while nothing has opened the app: help only looks for a core
    // and answers at once without one, so it gets no longer than any
    // command; a typo is told by the core's commands, so from the app it
    // opens the app and waits for the core's start, as any command the
    // core serves does.
    const status = go(["daemon", "status"]);
    const help = go(["--help"]);
    // Help that opened the app would find a core here, whatever its time.
    const after = go(["daemon", "status"]);
    return report([
      verdictOf("no core", status, notAnError(status, "--help")),
      verdictOf(
        "help",
        help,
        help.exit !== 0 || help.output.trim() === ""
          ? `--help exited ${String(help.exit)} with ${help.output.trim() === "" ? "no output" : "output"}`
          : after.exit !== status.exit
            ? "--help opened the app, which it doesn't without a core"
            : undefined,
      ),
      (() => {
        const typo = go(["ad"], START_LIMIT_MS);
        return verdictOf("typo", typo, notAnError(typo, "--help"));
      })(),
    ]);
  }
  const help = go(["--help"]);

  const typo = go(["ad", "https://example.invalid/a"]);
  const missing = go(["add"]);
  const everyday = (): Check => {
    if (o.link === undefined)
      return { name: "everyday", verdict: "skipped", why: "no link", ...none };
    const steps: Array<Ran> = [];
    for (const [args, limit] of [
      [["add", "--no-wait", o.link], undefined],
      [["task", "wait"], DOWNLOAD_LIMIT_MS],
      [["task", "list"], undefined],
    ] as const) {
      const r = go(args, limit);
      steps.push(r);
      if (r.exit !== 0 || (args[1] === "list" && r.output.trim() === ""))
        return {
          name: "everyday",
          verdict: "failed",
          why: `${args.join(" ")} ${r.exit === 0 ? "printed nothing" : `exited ${String(r.exit)}`}`,
          argv: r.argv,
          exit: r.exit,
          output: cap(steps.map((s) => `$ ${s.argv.slice(1).join(" ")}\n${s.output}`).join("\n")),
        };
    }
    const last = steps.at(-1) as Ran;
    return {
      name: "everyday",
      verdict: "passed",
      argv: last.argv,
      exit: last.exit,
      output: cap(steps.map((s) => `$ ${s.argv.slice(1).join(" ")}\n${s.output}`).join("\n")),
    };
  };
  const everydayCheck = everyday();
  const stopped = go(["daemon", "stop"]);
  // `stop` answers once the core starts draining, which still answers a status.
  const stuck =
    stopped.exit === 0
      ? await Effect.runPromise(
          Effect.match(released(o.data), {
            onSuccess: () => undefined,
            onFailure: (e) => e.message,
          }),
        )
      : undefined;
  const status = stuck === undefined ? go(["daemon", "status"]) : { ...none, exit: null };
  const stop = verdictOf(
    "stop",
    {
      ...status,
      output: cap(`$ daemon stop\n${stopped.output}\n$ daemon status\n${status.output}`),
    },
    stopped.exit !== 0
      ? `daemon stop exited ${String(stopped.exit)}`
      : stuck !== undefined
        ? stuck
        : status.exit === 0 || status.exit === null
          ? "daemon status still reports a core running after stop"
          : undefined,
  );
  return report([
    verdictOf(
      "help",
      help,
      help.exit !== 0
        ? `--help exited ${String(help.exit)}`
        : lines(help.output).some((l) => EXAMPLE.test(l))
          ? undefined
          : "top-level help shows no copyable example of adding a link (arroxy add <https link>)",
    ),
    verdictOf("typo", typo, notAnError(typo, "--help")),
    verdictOf("missing argument", missing, notAnError(missing, "--help")),
    everydayCheck,
    stop,
  ]);
};
