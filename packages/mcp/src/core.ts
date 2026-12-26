// The adapter's one session with the core (spec: starting and finding the
// core).  Nothing here runs at start: the first call that needs a core
// opens it through `ensure` and `connect`, which find the daemon by its
// discovery file, replace a stale one and have the app started when none
// runs, as every client on a computer does; a server's call with no core
// only reports.  Concurrent calls share the one session and its one start.
// A core that stopped ends the session, and the next call opens another:
// the host's server outlives the core.  No token is ever in a host's
// config: the discovery file holds it.

import { Cause, Effect, Exit, Scope } from "effect";
import { connect, ensure, offersFor, type Start } from "@arroxy/client/node/connect";
import { catalogs } from "@arroxy/client/catalogs";
import { ownPathsIn, pickedIn, pickedQuery } from "@arroxy/client/names";
import { ConnectError, connectFailureText, Refused, type Session } from "@arroxy/client/session";
import { translator } from "@arroxy/client/text";
import { thisInstall } from "@arroxy/os/installKind";
import { answerOf, sizesRead, wrap } from "./untrusted.ts";

/** The client catalog's English, which an agent reads. */
export const english = translator("en", catalogs);

type Obj = { readonly [k: string]: unknown };

/**
 * A call that didn't answer, as the tool says it: `body` is what the agent
 * reads (the core's refusal as it sent it, or a code and words), and
 * `outdated` that this adapter is older than the core, whose host must
 * start the current one.
 */
export class CallFailed extends Error {
  readonly body: Obj;
  readonly outdated: boolean;
  constructor(body: Obj, outdated = false) {
    super(String(body["message"] ?? body["code"] ?? "the call failed"));
    this.body = body;
    this.outdated = outdated;
  }
}

/** The core's English words for why no session opened, in one sentence a host shows. */
const noSession = (e: ConnectError, canStart: boolean, flatpak: boolean): string => {
  // The Flatpak's entry names the desktop session it was copied in
  // (`hostCommand`): one from an earlier version names none, and in another
  // kind of session the app finds no display and ends.
  const entry = flatpak
    ? " If Arroxy opens by hand, copy its entry again from Agents in Arroxy into this agent app's settings, so it can open by itself: an entry works in the kind of desktop session it was copied in."
    : "";
  switch (e.code) {
    case "none_running":
    case "unreachable":
      return canStart
        ? `Arroxy couldn't be started: ${e.message}. Open Arroxy yourself, then call again.`
        : "No Arroxy core is running here. Start it (the app, or on a server its own start), then call again.";
    case "not_started":
      if (e.noDisplay === true)
        return `Arroxy couldn't open here: no desktop session was found to show it in. Open Arroxy yourself, then call again.${entry}`;
      if (e.quarantined === true)
        return "Arroxy hasn't opened: macOS asks whether to open it the first time, as for any app downloaded from the internet. Ask the person to choose Open in that question, or to open Arroxy themselves, then call again.";
      return `Arroxy's core started and ended without proving itself: ${e.message}. Open Arroxy to see why, then call again.${entry}`;
    case "not_answering":
      return `Arroxy's core isn't answering: ${e.message}. A slow computer may only need longer, so call again in a minute. If it still isn't answering then, Force stop it (\`arroxy daemon force-stop\`), then call again.`;
    case "closed":
      return "Arroxy stopped. Call again to start it.";
    default:
      return `Arroxy's core can't be used: ${connectFailureText(english, e)}.`;
  }
};

/**
 * What a failed connection says to the agent: this adapter's being older
 * than the core, which `replaces` says a newer one takes over from in this
 * process, else the host must restart; or why no session opened, `flatpak`
 * saying whether this install is one.
 */
export const failed = (
  e: ConnectError,
  canStart: boolean,
  replaces = false,
  flatpak = thisInstall().kind === "flatpak",
): CallFailed =>
  offersFor(e) === "newer"
    ? new CallFailed(
        {
          code: "updated",
          message: replaces
            ? "Arroxy was updated: call again."
            : "Arroxy was updated: restart Arroxy's MCP server in your agent host, then call again.",
        },
        true,
      )
    : new CallFailed({
        code: e.code,
        message: noSession(e, canStart, flatpak),
        ...(e.refused === undefined ? {} : { refused: e.refused }),
      });

// An Effect's typed failure, thrown as itself, so a caller catches it by class.
const settle = async <A, E>(effect: Effect.Effect<A, E>, signal?: AbortSignal): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect, signal === undefined ? {} : { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.findErrorOption(exit.cause);
  if (error._tag === "Some") throw error.value;
  throw Cause.squash(exit.cause);
};

interface Open {
  readonly session: Session;
  readonly scope: Scope.Closeable;
  // Whether the core ended this session: the next call opens another.
  ended: boolean;
}

export interface Core {
  /** The agent app's own name, said as the session opens: the first one named holds, as one app starts one adapter. */
  readonly calledBy: (agent: string | undefined) => void;
  /**
   * One contract call, answered as JSON; rejects with `CallFailed`.  In both,
   * a path in a folder the core reaches at another path is the folder's own,
   * which the agent and the person can use, but for the parts an agent sends
   * back, such as an action's call (`ownPathsIn`).
   */
  readonly call: (method: string, payload: unknown, signal?: AbortSignal) => Promise<unknown>;
  /** Ends the session, if one is open. */
  readonly close: () => Promise<void>;
}

/**
 * The core of `folder`.  `start` opens the app when no core runs, which only
 * the app's own install has (`appExecutable`); without one a call only
 * reports.
 */
/** `replaces`: an outdated adapter's replacement takes over this process (main.ts). */
export const makeCore = (folder: string, start: Start | undefined, replaces = false): Core => {
  let opening: Promise<Open> | undefined;
  let agent: string | undefined;
  const canStart = start !== undefined;

  const open = (): Promise<Open> => {
    if (opening !== undefined) return opening;
    const made = (async (): Promise<Open> => {
      const scope = await Effect.runPromise(Scope.make());
      try {
        const session = await settle(
          Effect.andThen(
            ensure(folder, "mcp", start, { startIfNone: true }),
            connect(folder, "mcp", undefined, agent),
          ).pipe(Scope.provide(scope)),
        );
        const o: Open = { session, scope, ended: false };
        // A core that quits ends this session; the next call opens another.
        Effect.runFork(
          Effect.andThen(
            session.closed,
            Effect.suspend(() => {
              o.ended = true;
              if (opening === made) opening = undefined;
              return Scope.close(scope, Exit.void);
            }),
          ),
        );
        return o;
      } catch (e) {
        await Effect.runPromise(Scope.close(scope, Exit.void));
        throw e;
      }
    })();
    opening = made;
    made.catch(() => {
      if (opening === made) opening = undefined;
    });
    return made;
  };

  // Whether the core has already ended `o`'s session, which its watcher may not have seen yet.
  const gone = async (o: Open): Promise<boolean> =>
    o.ended || (await Effect.runPromise(Effect.timeoutOption(o.session.closed, 0)))._tag === "Some";

  return {
    calledBy: (name) => void (agent ??= name),
    call: async (method, payload, signal) => {
      let o: Open;
      try {
        const first = open();
        o = await first;
        // Only the session found dead is dropped: a call that raced past it has already opened the next.
        if (await gone(o)) {
          if (opening === first) opening = undefined;
          o = await open();
        }
      } catch (e) {
        throw e instanceof ConnectError ? failed(e, canStart, replaces) : e;
      }
      // Asked after each call, so a folder just picked reads right at once; a
      // core that can't say leaves every path as it gives it.
      const own = async <T>(answer: T): Promise<T> => {
        const got = await settle(o.session.call("get", pickedQuery)).catch(() => undefined);
        return ownPathsIn(pickedIn(got))(answer);
      };
      try {
        return await own(await settle(o.session.call(method, sizesRead(method, payload)), signal));
      } catch (e) {
        // The core's refusal, its site text marked as data (`untrusted.ts`).
        if (e instanceof Refused)
          throw new CallFailed(wrap(await own(e.refusal), answerOf("refusal")) as Obj);
        if (e instanceof ConnectError) throw failed(e, canStart, replaces);
        throw e;
      }
    },
    close: async () => {
      const o = await opening?.catch(() => undefined);
      if (o !== undefined) await Effect.runPromise(Scope.close(o.scope, Exit.void));
    },
  };
};
