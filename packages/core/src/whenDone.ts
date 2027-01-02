// Sleep when done (ARCHITECTURE.md, Waits, "Sleep when done"): whether the
// queue is done for now, the queue's `whenDone`, its countdown and the
// `sleep` the app sends when the countdown ends.  The front says what goes
// on (`Outlook`), which sessions are the app on the core's own computer and
// which of them play a video; this module decides everything else.
//
// What callers rely on:
// - Done for now: nothing goes on, and nothing Arroxy starts by itself is
//   due within `DONE_WITHIN`; a start time the person set always keeps the
//   queue from done, as the person chose it.
// - `whenDone` lives in memory only: a new core starts with it off, so a
//   relaunch never sleeps the computer.  It goes off once the app's last
//   session has been closed for `SESSION_GRACE`, as nothing is left that
//   could act on it; a connection that drops and comes back changes nothing.
// - The countdown runs from when the queue became done, or from when Sleep
//   when done was turned on if that was later, so turning it on over an
//   idle queue still gives the full countdown.
// - `sleep` is taken only from the app, while on, done for now and within
//   `SLEEP_LATE` after `sleepAt`, and turns Sleep when done off in the same
//   step: one countdown, one sleep.  Later than that it goes off untaken,
//   so a computer that slept or was stopped through its countdown never
//   sleeps again as it wakes.
// - Reading a view changes nothing.  While it is on, one fiber looks at
//   each change of the queue and every `LOOK_EVERY`, since the end of a
//   file's move, a tool's setup or an hour's wait changes no task, and
//   publishes the queue's record when what it decided changed.

import { Cause, Duration, Effect, Fiber, Queue, Stream } from "effect";
import type { Hub } from "./hub.ts";
import { isBehind } from "./hub.ts";
import { type Micros, now } from "./time.ts";

/** How long the countdown to sleep runs once the queue is done for now. */
export const SLEEP_COUNTDOWN: Micros = 60_000_000;
/** How long after its countdown a `sleep` is still taken. */
export const SLEEP_LATE: Micros = 30_000_000;
/** How far ahead something Arroxy starts by itself keeps the queue from done. */
export const DONE_WITHIN: Micros = 3_600_000_000;
/** How long Sleep when done stays on with no app connected. */
export const SESSION_GRACE: Micros = 30_000_000;
/** How long the queue is left unlooked at while nothing about it changes. */
export const LOOK_EVERY: Duration.Input = "10 seconds";

/**
 * When a task next goes on by itself: `now` (a step of it runs, or waits
 * for its turn or for what Arroxy tries at no known time), `start` (its
 * add's start time), a time, or `never` (a person moves it, or it may wait
 * for days with nothing to do).
 */
export type Due = "now" | "start" | "never" | Micros;

/** The earlier of two dues, a start time before any other. */
export const sooner = (x: Due, y: Due): Due =>
  x === "now" || y === "now"
    ? "now"
    : x === "start" || y === "start"
      ? "start"
      : x === "never"
        ? y
        : y === "never"
          ? x
          : Math.min(x, y);

/** What goes on, or will, apart from a video the app plays. */
export interface Outlook {
  /** Each task with something to come, by when it goes on. */
  readonly tasks: Iterable<Due>;
  /** A tool or the app's update is being fetched right now. */
  readonly setup: boolean;
  /** Files are being moved or deleted, or an import runs. */
  readonly files: boolean;
  /** Texts are being made or translated, or are in line for it. */
  readonly texts: boolean;
  /**
   * How many torrents download, wait to, are soon tried again, or have their files
   * read through, moved or removed; those only shared never keep the queue from
   * done, as they may be for months.  `awake`: a person's setting keeps the
   * computer awake for those that run.
   */
  readonly torrents: { readonly downloading: number; readonly awake: boolean };
}

export type SleepUnavailable = "server" | "no_app";
export type NotSleeping = "off" | "not_done" | "too_soon" | "too_late";
export interface SleepWaits {
  readonly what: "downloads" | "start_time" | "playing" | "setup" | "files" | "texts" | "torrents";
  readonly count?: number;
}

/** The queue record's fields this module decides. */
export interface WhenDoneView {
  readonly doneForNow?: true;
  readonly whenDone?: "sleep";
  readonly whenDoneUnavailable?: SleepUnavailable;
  readonly sleepWaitsFor?: SleepWaits;
  readonly sleepAt?: Micros;
  readonly keepAwake?: true;
}

export const makeWhenDone = (deps: {
  /** This core runs on a server, which it never puts to sleep. */
  readonly server: boolean;
  readonly hub: Pick<Hub, "publish" | "since" | "current">;
  /** Read afresh at each look, from memory. */
  readonly outlook: () => Outlook;
}) => {
  // The sessions of the app on the core's own computer, those of them a
  // video plays in, and when the last one closed.
  const apps = new Set<string>();
  const players = new Set<string>();
  let leftAt: Micros | undefined;
  // While on: since when, since when the queue is done, and its fiber.
  interface On {
    since: Micros;
    done?: Micros;
    fiber?: Fiber.Fiber<unknown>;
  }
  let on: On | undefined;

  // An app that is connected can act, whatever the core guessed of its
  // install; one that dropped a moment ago may come back.
  const unavailable = (): SleepUnavailable | undefined =>
    apps.size > 0 || on !== undefined ? undefined : deps.server ? "server" : "no_app";
  const waitsFor = (o: Outlook, at: Micros): { waits?: SleepWaits; starts: boolean } => {
    let downloads = 0;
    let starts = 0;
    for (const due of o.tasks)
      if (due === "start") starts++;
      else if (due === "now" || (due !== "never" && due - at <= DONE_WITHIN)) downloads++;
    const waits: SleepWaits | undefined =
      downloads > 0
        ? { what: "downloads", count: downloads }
        : o.torrents.downloading > 0
          ? { what: "torrents", count: o.torrents.downloading }
          : players.size > 0
            ? { what: "playing" }
            : o.setup
              ? { what: "setup" }
              : o.files
                ? { what: "files" }
                : o.texts
                  ? { what: "texts" }
                  : starts > 0
                    ? { what: "start_time", count: starts }
                    : undefined;
    return { ...(waits === undefined ? {} : { waits }), starts: starts > 0 };
  };
  const sleepAtOf = (s: On) =>
    s.done === undefined ? undefined : Math.max(s.since, s.done) + SLEEP_COUNTDOWN;

  const view = (at: Micros): WhenDoneView => {
    const outlook = deps.outlook();
    const { waits, starts } = waitsFor(outlook, at);
    const why = unavailable();
    const sleepAt = on === undefined || waits !== undefined ? undefined : sleepAtOf(on);
    return {
      ...(waits === undefined ? { doneForNow: true as const } : {}),
      ...(on === undefined ? {} : { whenDone: "sleep" as const }),
      ...(why === undefined ? {} : { whenDoneUnavailable: why }),
      ...(on === undefined || waits === undefined ? {} : { sleepWaitsFor: waits }),
      ...(sleepAt === undefined ? {} : { sleepAt }),
      ...(starts ||
      players.size > 0 ||
      outlook.torrents.awake ||
      (on !== undefined && waits !== undefined)
        ? { keepAwake: true as const }
        : {}),
    };
  };
  const tell = deps.hub.publish({ type: "queue", key: "" });

  // Dates done from the first look that saw it, and turns Sleep when done
  // off once nothing can act on it or its countdown is long over.
  const look = (at: Micros) => {
    if (on === undefined) return;
    if (apps.size === 0 && at - (leftAt ??= at) >= SESSION_GRACE) return void (on = undefined);
    // A clock set back never makes the countdown longer than its length.
    on.since = Math.min(on.since, at);
    if (waitsFor(deps.outlook(), at).waits !== undefined) delete on.done;
    else on.done = Math.min(on.done ?? at, at);
    const sleepAt = sleepAtOf(on);
    if (sleepAt !== undefined && at > sleepAt + SLEEP_LATE) on = undefined;
  };
  const watching = (mine: On) =>
    Effect.gen(function* () {
      const nudges = yield* Queue.sliding<void>(1);
      const changes = (yield* deps.hub.since(deps.hub.current())) ?? Stream.empty;
      yield* Effect.forkScoped(
        Stream.runForEach(changes, (e) =>
          isBehind(e) ||
          (e.change.progress !== true &&
            (e.change.type === "task" || e.change.type === "add" || e.change.type === "queue"))
            ? Queue.offer(nudges, undefined)
            : Effect.void,
        ),
      );
      let told: string | undefined;
      while (on === mine) {
        const at = yield* now;
        look(at);
        const said = JSON.stringify(view(at));
        if (said !== told) yield* tell;
        told = said;
        yield* Effect.timeoutOption(Queue.take(nudges), LOOK_EVERY);
      }
    }).pipe(
      Effect.scoped,
      // With nothing left that looks, it would stay on for good.
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.gen(function* () {
              yield* Effect.logError("Sleep when done stopped looking and went off", cause);
              if (on === mine) on = undefined;
              yield* tell;
            }),
      ),
    );
  const off = Effect.suspend(() => {
    const fiber = on?.fiber;
    on = undefined;
    return Effect.andThen(fiber === undefined ? Effect.void : Fiber.interrupt(fiber), tell);
  });

  return {
    /** The queue record's fields, as of `at`. */
    view,
    /**
     * Turns Sleep when done on or off; refused while it isn't offered.  A
     * dry run says the same and changes nothing.
     */
    set: (want: boolean, dry = false): Effect.Effect<"changed" | "unchanged" | SleepUnavailable> =>
      Effect.gen(function* () {
        if (!want) {
          if (on === undefined) return "unchanged";
          if (!dry) yield* off;
          return "changed";
        }
        const why = unavailable();
        if (why !== undefined) return why;
        if (on !== undefined) return "unchanged";
        if (dry) return "changed";
        const mine: On = { since: yield* now };
        on = mine;
        look(mine.since);
        mine.fiber = yield* Effect.forkDetach(watching(mine));
        return "changed";
      }),
    /**
     * The app's `sleep`, from the session `from`: taken, turning Sleep when
     * done off, or why not; undefined from anything but the app on the
     * core's own computer.
     */
    sleep: (
      from: string | undefined,
      dry = false,
    ): Effect.Effect<"taken" | NotSleeping | undefined> =>
      Effect.gen(function* () {
        if (from === undefined || !apps.has(from)) return undefined;
        if (on === undefined) return "off";
        const at = yield* now;
        look(at);
        const s = on as On | undefined;
        const sleepAt = s === undefined ? undefined : sleepAtOf(s);
        if (sleepAt !== undefined && at >= sleepAt) {
          if (!dry) yield* off;
          return "taken";
        }
        // What this look decided may be news to every client.
        yield* tell;
        return s === undefined ? "too_late" : sleepAt === undefined ? "not_done" : "too_soon";
      }),
    /** Whether a video plays in the session `from`; false when it isn't the app's. */
    playing: (from: string | undefined, plays: boolean, dry = false): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (from === undefined || !apps.has(from)) return false;
        if (dry || players.has(from) === plays) return true;
        if (plays) players.add(from);
        else players.delete(from);
        // At once: one that ends before the next look still starts the countdown again.
        look(yield* now);
        yield* tell;
        return true;
      }),
    /** A session of the app on the core's own computer is served. */
    appOpened: (session: string) =>
      Effect.suspend(() => {
        apps.add(session);
        leftAt = undefined;
        return tell;
      }),
    /** A session closed, the app's or another. */
    sessionClosed: (session: string) =>
      Effect.gen(function* () {
        if (!apps.delete(session)) return;
        players.delete(session);
        if (apps.size === 0) leftAt = yield* now;
        yield* tell;
      }),
  };
};
export type WhenDone = ReturnType<typeof makeWhenDone>;
