// Which core the CLI reaches, and what it says when it reaches none.
//
// The daemon of `defaultDataFolder` (`@arroxy/os/dataFolder`): ARROXY_DATA's,
// else, run from a checkout, that checkout's dev daemon, else this user's,
// which the app starts.  Run by the app's `arroxy` command, on the app's
// own binary, the CLI opens the app when no core runs, and replaces a core
// from an older app, as every client on a computer does (ARCHITECTURE.md,
// Daemon, "Lifetime"); run from a checkout or a server, it only reports.

import * as path from "node:path";
import { Effect } from "effect";
import {
  appExecutable,
  connect,
  ensure,
  offersFor,
  openApp,
  type Start,
} from "@arroxy/client/node/connect";
import { commandLine, shellWord } from "@arroxy/os/commandLine";
import { checkout, defaultDataFolder, userDataFolder } from "@arroxy/os/dataFolder";
import { bootFailureText, type ConnectError } from "@arroxy/client/session";
import { emit, Exit, exitCodes, stderr } from "./out.ts";
import { say, wordsFor } from "./say.ts";
import { plainWording } from "./words.ts";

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

// The app starts only this user's daemon; a checkout starts any.
const startHint = (folder: string) =>
  checkout !== undefined
    ? say("core.startDevDaemon", { command: devCommand(checkout, "start", folder) })
    : path.resolve(folder) === userDataFolder()
      ? say("core.openApp")
      : say("core.startCoreForFolder", { folder });

// How out of a core whose start failed, once its cause is fixed: a new
// start where it ended, else the user's Restart, or a stop and a new
// start.  The CLI never replaces a failed core itself (ARCHITECTURE.md,
// Daemon, "Startup state"), and only a newer Arroxy replaces a newer one's.
const restartHint = (e: ConnectError, folder: string) =>
  e.code !== "refused"
    ? say("core.fixThenStart", { hint: startHint(folder) })
    : offersFor(e) === "newer"
      ? say("core.newerStarted")
      : checkout !== undefined
        ? say("core.fixThenRestartDev", {
            stop: devCommand(checkout, "stop", folder),
            start: devCommand(checkout, "start", folder),
          })
        : path.resolve(folder) === userDataFolder()
          ? say("core.fixThenRestartApp")
          : say("core.fixThenRestartOther", { folder });

const lines = (...parts: ReadonlyArray<string>) => parts.join("\n");

// Why no core answered, and what to do about it, for a person.
const why = (e: ConnectError, folder: string) =>
  e.failure !== undefined
    ? lines(
        say("core.couldntStart", { cause: bootFailureText(wordsFor(), e.failure) }),
        restartHint(e, folder),
      )
    : e.code === "not_started" && e.noDisplay === true
      ? lines(say("core.noDisplay"), say("core.openApp"))
      : e.code === "not_started"
        ? lines(say("core.notStarted", { message: e.message }), say("core.openToSee"))
        : e.code === "none_running" || e.code === "unreachable"
          ? lines(say("core.noneRunning"), startHint(folder))
          : e.refused?.code === "not_ready" && e.refused.params?.["state"] === "stopping"
            ? lines(say("core.stopping"), say("core.onceStopped", { hint: startHint(folder) }))
            : e.code === "not_answering"
              ? lines(say("core.notAnswering", { message: e.message }), say("core.forceStopHint"))
              : e.code === "closed"
                ? say("core.closed", { message: e.message })
                : e.code === "unreadable_frame"
                  ? say("core.unreadableFrame")
                  : e.code === "unexpected_frame"
                    ? lines(
                        say("core.unexpectedFrame", { message: e.message }),
                        say("core.forceStopHint"),
                      )
                    : say("core.noSession", {
                        reason:
                          e.refused === undefined
                            ? e.message
                            : plainWording.code("handshake_refusal", e.refused),
                      });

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
          why(e, folder),
          say("core.whatWorks", {
            command: checkout !== undefined ? helpCommand(checkout, folder) : "arroxy --help",
          }),
        ),
    ),
    Effect.fail(new Exit({ code: exitCodes.noCore })),
  );

// Prints that the core was stopped, as it said before it closed the
// session, with how to start one, and ends with exit 4.
export const coreStopped = (folder: string) =>
  Effect.andThen(
    emit("error", { code: "stopped", message: "Arroxy was stopped" }, () =>
      lines(say("core.stopped"), startHint(folder)),
    ),
    Effect.fail(new Exit({ code: exitCodes.noCore })),
  );

// For the help a run without a core shows: the commands it lacks come from
// the core, and why none answered.
export const commandsNeedCore = (e: ConnectError, folder: string) =>
  lines(say("core.needCore"), why(e, folder));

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
  start: Start | undefined = appExecutable === undefined ? undefined : openApp(appExecutable),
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
