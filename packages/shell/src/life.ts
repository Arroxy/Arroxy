// The app's life with its core: a session for as long as the core keeps
// it, and once it ends, what ended it decides what the app does
// (ARCHITECTURE.md, Daemon, "Lifetime": a stop from any client ends the
// app; and "A core that sends nothing for a start's time ends the
// session").  After the app's first start (main.ts), no core starts
// until the user answers Restart or Force stop, but in place of an older
// app's that hung and then answered again.

import { Cause, Effect, Exit, Schedule } from "effect";
import type { AppAnswer } from "@arroxy/client/bridge";
import { offersFor, type Standing } from "@arroxy/client/node/connect";
import { ConnectError, connectFailureText } from "@arroxy/client/session";
import { whyNoSession } from "./daemon.ts";
import { say, translate } from "./say.ts";

/**
 * How making sure the right core runs went: it runs, or why not.  `live`
 * reads only `failure`; the rest is for main.ts's first start.
 */
export type Started =
  | { readonly started: boolean; readonly replaced: boolean }
  | { readonly failure: unknown };

/** A question about the core, as its dialog words it. */
export interface CoreBox {
  readonly type: "error";
  readonly message: string;
  readonly detail: string;
}

/**
 * What `live` needs of the app: its core's start and sessions, the
 * question about the core and an error box.  main.ts gives the real ones;
 * tests script them.
 */
export interface LifeHost {
  /** The user's Restart: makes sure the right core runs, replacing one whose boot failed. */
  readonly restart: () => Promise<Started>;
  /** One session for as long as the core keeps it; returns its core's start id, which `ended` takes. */
  readonly session: Effect.Effect<string, unknown>;
  /**
   * How the core of start `startId` stands once its session closed or
   * couldn't open (connect.ts `ended`).
   */
  readonly ended: (startId: string) => Effect.Effect<Standing, unknown>;
  /**
   * The user's answer to a question about the core (question.ts `ask`),
   * which closes as `again` once `answered` settles.
   */
  readonly ask: (
    box: CoreBox,
    answers: ReadonlyArray<AppAnswer>,
    answered?: Promise<unknown>,
  ) => Promise<"restart" | "quit" | "again">;
  /**
   * Settles once the app's core serves again (`servesAgain`); it keeps
   * looking until `signal` aborts.
   */
  readonly answersAgain: (signal: AbortSignal) => Promise<unknown>;
  /**
   * Once a hung core answered again, makes sure it is the right one: an
   * older app's is replaced, as at the app's start, one whose boot failed
   * is left, and none is started where none runs, as after a client's stop.
   */
  readonly again: () => Promise<Started>;
  /** Shows an error that offers nothing. */
  readonly errorBox: (title: string, text: string) => void;
  /** Whether the app is quitting, by its own Quit or to install an update. */
  readonly quitting: () => boolean;
  /** The core's log file, which a crash names. */
  readonly log: string;
  /** The log file that says what a core did that no longer answers. */
  readonly hungLog: () => string;
}

/**
 * How the app's life with its core ended: a client stopped the core, the
 * app's own Quit ended the session, or the user quit from a question about
 * a core that failed, died or hung.
 */
export type End = "stopped" | "quitting" | "gave_up";

/**
 * Succeeds once `hello`, asked again a second after each answer, finds a
 * core that serves, as one that was only slow does.  One that says it is
 * stopping doesn't: a core stuck in its drain goes on saying so, and only
 * Force stop ends it.
 */
export const servesAgain = <E>(
  hello: Effect.Effect<{ readonly state: { readonly code: string } }, E>,
) =>
  hello.pipe(
    Effect.filterOrFail(
      (h) => h.state.code !== "stopping",
      () => "stopping" as const,
    ),
    Effect.retry({ schedule: Schedule.spaced("1 second") }),
  );

/** Lives from `state`, the first start's, until the app should end. */
export const live = async (state: Started, host: LifeHost): Promise<End> => {
  for (;;) {
    if ("failure" in state) {
      const why = await Effect.runPromise(whyNoSession(state.failure, host.ended));
      // A client stopped the core before a session with it opened: that ends the app.
      if (why === "stopped") return "stopped";
      if (why === "running") state = { started: false, replaced: false };
      else {
        const restart =
          typeof why === "string"
            ? await stoppedUnexpectedly(host)
            : await restartAfter(why.failure, host);
        if (!restart) return "gave_up";
        // A hung core that answers again is no user's Restart: how it
        // stands then decides, as for any core.
        state = restart === "again" ? await host.again() : await host.restart();
        if (host.quitting()) return "quitting";
        continue;
      }
    }
    const ended = await Effect.runPromiseExit(host.session);
    if (host.quitting()) return "quitting";
    if (Exit.isFailure(ended)) {
      state = { failure: Cause.squash(ended.cause) };
      continue;
    }
    // A hung core fails `not_answering` (connect.ts `ended`) and is asked
    // about with Force stop as a failure, above.
    const now = await Effect.runPromiseExit(host.ended(ended.value));
    if (Exit.isFailure(now)) {
      state = { failure: Cause.squash(now.cause) };
      continue;
    }
    // Only the session broke: open another.
    if (now.value === "running") continue;
    if (now.value === "stopped") return "stopped";
    if (!(await stoppedUnexpectedly(host))) return "gave_up";
    state = await host.restart();
  }
};

// What the user is asked about a core that ended without a stop, or that
// no longer answers while its folder can't be read to tell: whether to
// start it again.
const stoppedUnexpectedly = async (host: LifeHost) =>
  (await host.ask(
    {
      type: "error",
      message: say("core.stoppedUnexpectedly"),
      detail: say("core.log", { file: host.log }),
    },
    ["restart", "quit"],
  )) === "restart";

// What the user is asked when no session could be had or a core hung:
// whether to start one again, by their Restart or by Force stop once it
// ended the hung core.  A hung core that answers again closes it as
// `again`, so the question never outstays the stall.
const restartAfter = async (e: unknown, host: LifeHost) => {
  console.error("No session with the core:", e);
  if (!(e instanceof ConnectError)) {
    host.errorBox(say("core.couldNotStart"), String(e));
    return false;
  }
  const offers = offersFor(e);
  const looking = new AbortController();
  const answer = await host
    .ask(
      {
        type: "error",
        message:
          offers === "newer"
            ? e.failure === undefined
              ? say("core.newerRunning")
              : say("core.newerFailed")
            : offers === "hung"
              ? say("core.notAnswering")
              : say("core.couldNotStart"),
        // Without a failed boot's own words, the core's log says what happened.
        detail:
          e.failure === undefined
            ? `${connectFailureText(translate(), e)}\n${say("core.log", { file: offers === "hung" ? host.hungLog() : host.log })}`
            : connectFailureText(translate(), e),
      },
      offers === "hung"
        ? ["force_stop", "quit"]
        : offers === "restart"
          ? ["restart", "quit"]
          : ["quit"],
      offers === "hung" ? host.answersAgain(looking.signal) : undefined,
    )
    .finally(() => looking.abort());
  return answer === "quit" ? false : answer;
};
