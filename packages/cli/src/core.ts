// Which core the CLI reaches, and what it says when it reaches none.
//
// The daemon of `defaultDataFolder` (`@arroxy/os/dataFolder`): ARROXY_DATA's,
// else, run from a checkout, that checkout's dev daemon, else this user's,
// which the app starts.  Run by the app's `arroxy` command, on the app's
// own binary, the CLI opens the app when no core runs, and replaces a core
// from an older app, as every client on a computer does (ARCHITECTURE.md,
// Daemon, "Lifetime"); run from a checkout or a server, it only reports.

import * as path from "node:path";
import { Context, Effect } from "effect";
import {
  appExecutable,
  connect,
  ensure,
  offersFor,
  openApp,
  type Start,
} from "@arroxy/client/node/connect";
import { desktopEnvironment } from "@arroxy/client/node/desktop";
import { commandLine, shellWord } from "@arroxy/os/commandLine";
import { checkout, defaultDataFolder, userDataFolder } from "@arroxy/os/dataFolder";
import { bootFailureText, type ConnectError, connectFailureText } from "@arroxy/client/session";
import { emit, Exit, exitCodes, stderr } from "./out.ts";
import { say, wordsFor } from "./say.ts";
import { catalogWords } from "@arroxy/client/text";

export const dataFolder = () => defaultDataFolder(checkout);

// The folder for `--data` or ARROXY_DATA: absolute, so it means the same
// from any folder; none for the checkout's own.
const named = (root: string, folder: string) => {
  const p = path.resolve(folder);
  return p === defaultDataFolder(root, {}) ? undefined : p;
};
const cliMain = (root: string) => path.join(root, "packages", "cli", "src", "main.ts");

/**
 * The dev command (scripts/dev.ts) of the checkout at `root` for `verb` on `folder`, to
 * print: run by Node rather than pnpm, whose version outside the checkout
 * may refuse it, so it works pasted in any folder and shell.
 */
export const devCommand = (root: string, verb: "start" | "stop", folder: string) => {
  const data = named(root, folder);
  return commandLine([
    "node",
    path.join(root, "scripts", "dev.ts"),
    verb,
    ...(data === undefined ? [] : ["--data", data]),
  ]);
};

/** The CLI of the checkout at `root` showing its help on `folder`, to print. */
export const helpCommand = (root: string, folder: string) => {
  const data = named(root, folder);
  const help = commandLine(["node", cliMain(root), "--help"]);
  return data === undefined ? help : say("core.withData", { data: shellWord(data), command: help });
};

/** The CLI of the checkout at `root` running `args` on `folder`, to print as a command to paste. */
export const cliCommand = (root: string, folder: string, args: ReadonlyArray<string>) => {
  const data = named(root, folder);
  const cli = commandLine(["node", cliMain(root), ...args]);
  if (data === undefined) return cli;
  // PowerShell sets a variable apart from the command.
  return process.platform === "win32"
    ? say("core.withData", { data: shellWord(data), command: cli })
    : `ARROXY_DATA=${shellWord(data)} ${cli}`;
};

/**
 * Whether a command run here that opens the app when no core runs, and so
 * far only looked, starts one: `true` when it does; `noDesktop` when it
 * would, but found no desktop to open the app in, as over SSH to a Linux
 * computer no one is logged in to; `false` when it opens none.
 */
export type StartsOnCommand = boolean | "noDesktop";

/**
 * Whether the app can open here: anywhere but Linux, where it needs a
 * desktop session, found as the app's own opening finds it.
 */
export const hasDesktop = () =>
  process.platform !== "linux" || desktopEnvironment(process.env).display;

// How to start a core for `folder`.  The app starts only this user's
// daemon; a checkout starts any; a run that opens the app when no core runs,
// and so far only looked (`startsOnCommand`), starts one with a command,
// unless no desktop was found to open it in.
const startHint = (folder: string, startsOnCommand: StartsOnCommand) =>
  startsOnCommand === true
    ? say("core.commandStarts", { command: "arroxy task list", help: "arroxy --help" })
    : startsOnCommand === "noDesktop"
      ? say("core.noDesktopStarts")
      : checkout !== undefined
        ? say("core.startDevDaemon", { command: devCommand(checkout, "start", folder) })
        : path.resolve(folder) === userDataFolder()
          ? say("core.openApp")
          : say("core.startCoreForFolder", { folder });

// How out of a core whose start failed, once its cause is fixed: a new
// start where it ended; else the user's Restart where the app can open, or a
// stop and a new start.  The CLI never replaces a failed core itself
// (ARCHITECTURE.md, Daemon, "Startup state"), and only a newer Arroxy
// replaces a newer one's.
const restartHint = (e: ConnectError, folder: string, startsOnCommand: StartsOnCommand) =>
  e.code !== "refused"
    ? say("core.fixThenStart", { hint: startHint(folder, startsOnCommand) })
    : offersFor(e) === "newer"
      ? say("core.newerStarted")
      : checkout !== undefined
        ? say("core.fixThenRestartDev", {
            stop: devCommand(checkout, "stop", folder),
            start: devCommand(checkout, "start", folder),
          })
        : path.resolve(folder) === userDataFolder() && hasDesktop()
          ? say("core.fixThenRestartApp")
          : say("core.fixThenRestartOther", { folder });

const lines = (...parts: ReadonlyArray<string>) => parts.join("\n");

// Why no core answered, and what to do about it, for a person.
const why = (e: ConnectError, folder: string, startsOnCommand: StartsOnCommand) =>
  e.failure !== undefined
    ? lines(
        say("core.couldntStart", { cause: bootFailureText(e.failure, catalogWords(wordsFor())) }),
        restartHint(e, folder, startsOnCommand),
      )
    : e.code === "not_started" && e.noDisplay === true
      ? lines(say("core.noDisplay"), say("core.openApp"))
      : e.code === "not_started" && e.quarantined === true
        ? say("core.quarantined")
        : e.code === "not_started"
          ? lines(connectFailureText(wordsFor(), e), say("core.openToSee"))
          : e.code === "none_running" || e.code === "unreachable"
            ? lines(say("core.noneRunning"), startHint(folder, startsOnCommand))
            : e.refused?.code === "contract_mismatch"
              ? lines(
                  connectFailureText(wordsFor(), e),
                  say(e.refused.older === "client" ? "core.olderCommand" : "core.olderCore"),
                )
              : e.refused?.code === "not_ready" && e.refused.params?.["state"] === "stopping"
                ? lines(
                    say("core.stopping"),
                    say("core.onceStopped", { hint: startHint(folder, startsOnCommand) }),
                  )
                : e.code === "not_answering"
                  ? lines(connectFailureText(wordsFor(), e), say("core.forceStopHint"))
                  : e.code === "closed"
                    ? connectFailureText(wordsFor(), e)
                    : e.code === "unreadable_frame"
                      ? say("core.unreadableFrame")
                      : e.code === "unexpected_frame"
                        ? lines(connectFailureText(wordsFor(), e), say("core.forceStopHint"))
                        : say("core.noSession", { reason: connectFailureText(wordsFor(), e) });

// Prints why no core answered and ends with exit 4.
export const noCore = (e: ConnectError, folder: string) =>
  Effect.andThen(
    emit(
      "error",
      {
        code: e.code,
        message: e.message,
        ...e.refused,
        ...(e.failure === undefined ? {} : { failure: e.failure }),
      },
      () =>
        lines(
          why(e, folder, false),
          say("core.whatWorks", {
            command: checkout !== undefined ? helpCommand(checkout, folder) : "arroxy --help",
          }),
        ),
    ),
    Effect.fail(new Exit({ code: exitCodes.noCore })),
  );

// Prints that the core was stopped, as it said before it closed the
// session, with how to start one, and ends with exit 4.  From the app, any
// command starts it again hidden where a desktop is found, so the hint
// names one.
export const coreStopped = (folder: string) =>
  Effect.flatMap(OpensApp, (opens) =>
    Effect.andThen(
      emit("error", { code: "stopped", message: "Arroxy was stopped" }, () =>
        lines(
          say("core.stopped"),
          opens() === true
            ? say("core.commandRestarts", { command: "arroxy task list" })
            : startHint(folder, opens()),
        ),
      ),
      Effect.fail(new Exit({ code: exitCodes.noCore })),
    ),
  );

// For the help a run without a core shows: the commands it lacks come from
// the core, and why none answered.  `startsOnCommand`: this run opens the
// app when no core runs and only looked, so a command would start one.
export const commandsNeedCore = (
  e: ConnectError,
  folder: string,
  startsOnCommand: StartsOnCommand,
) => lines(say("core.needCore"), why(e, folder, startsOnCommand));

/**
 * What a run says on its error output about the core, at most once whatever
 * the place that asks, and never under `json`: opening the app, or waiting
 * for a core that is starting, which a silent command's minute under
 * Rosetta would read as a hang.  Stdout stays the command's own.
 */
export const saidOnce = (json: boolean) => {
  let said = false;
  return (key: "core.opening" | "core.starting") =>
    Effect.suspend(() => {
      if (json || said) return Effect.void;
      said = true;
      return stderr(`${say(key)}\n`);
    });
};

/** How a run opens the app when no core runs: none on plain Node or from a checkout. */
export const appStart: Start | undefined =
  appExecutable === undefined ? undefined : openApp(appExecutable);

/**
 * Whether this run opens the app when no core runs, so that a command
 * starts one (`StartsOnCommand`), read only when a hint needs it, as
 * finding a desktop may ask the OS: `main.ts` provides it from its `start`;
 * none elsewhere.
 */
export const OpensApp = Context.Reference<() => StartsOnCommand>("arroxy/cli/OpensApp", {
  defaultValue: () => () => false,
});

/**
 * A session with the core of `folder`.  From the app, a command opens the
 * app when no core runs (`start`, the app's opening unless a test passes
 * its own), and waits for the core it starts, as long as a start may take.
 * `look` only looks, for a run that can answer without a core, as help
 * does: it learns that none runs at once instead of after an app's start,
 * but an older core is replaced as for any command, so help never answers
 * from a stale one (ARCHITECTURE.md, Daemon, "Lifetime").  Run from a
 * checkout or a server, which has no app to open, it only reports.  Either
 * way a core that is starting is waited for (`ensure` and `connect`), and
 * the one line `saidOnce` allows says which: when a core that proves itself
 * during a look is then replaced for being older, the app's opening goes
 * unsaid.
 */
export const openSession = (
  folder: string,
  { look, json }: { readonly look: boolean; readonly json: boolean },
  start: Start | undefined = appStart,
) =>
  Effect.suspend(() => {
    // `ensure` may start twice, when a drain began after its first look.
    const tell = saidOnce(json);
    const waiting = () => Effect.runSync(tell("core.starting"));
    return Effect.andThen(
      ensure(
        folder,
        "cli",
        start === undefined
          ? undefined
          : (data) => Effect.andThen(tell("core.opening"), start(data)),
        { startIfNone: !look, onStarting: waiting },
      ),
      connect(folder, "cli", waiting),
    );
  });
