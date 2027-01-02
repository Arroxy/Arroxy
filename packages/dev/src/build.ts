// What a dev scenario is (scenarios.ts): a build over contract calls and
// the fixture site's levers, from what its daemon starts with, and what it
// may use.

import { Effect, Option, Stream } from "effect";

/** A record or an answer as the contract sends it, read loosely. */
export type Obj = { readonly [k: string]: any };

/** What a scenario's build reaches the core and the site through. */
export interface Context {
  readonly call: (method: string, payload: unknown) => Effect.Effect<Obj, Error>;
  readonly watch: (payload: unknown) => Stream.Stream<Obj, Error>;
  readonly pull: (lever: string, ...args: ReadonlyArray<string>) => Effect.Effect<unknown, Error>;
}

/** What shows the state a scenario built. */
export interface Reached {
  readonly refs: ReadonlyArray<Obj>; // the tasks' refs
  // How a person moves it on from there, one command after another, where
  // a lever does: a lever's words, or the CLI's, such as Try now.
  readonly next?: ReadonlyArray<Step>;
}

/** One command that moves a scenario on. */
export type Step =
  | { readonly site: ReadonlyArray<string> } // as `pnpm dev site` takes it
  | { readonly cli: ReadonlyArray<string> }; // as `arroxy` takes it

/**
 * Where a window shows a state's difference, when it isn't the first screen,
 * Downloads as it opens: a section of Settings by its name in its list, a
 * download's pane, Find with words, or the Feedback form.
 */
export type Shows =
  | { readonly find: string } // Find in Downloads, holding these words, which nothing matches
  | { readonly settings: string }
  | { readonly details: number } // the pane of the download in this row, 1 the top one
  | { readonly feedback: true };

/** One named state, built only as a client builds it, from what its daemon starts with. */
export interface Scenario {
  readonly about: string; // the state it builds, in the Glossary's words
  // Set where the scenario is a core whose first start is still open, which
  // the app's window opens on; every other one ends it as a window does.
  readonly firstStart?: true;
  // Set where nobody has read what Arroxy is for, so what its window adds waits, as on
  // one whose first start is open; every other core was told so as it started.
  readonly termsUnread?: true;
  // Set where it builds a paste: its build then speaks as the app's window,
  // since the core holds a look-up any other client makes for that client's
  // session alone, and removes it when the build's session ends.
  readonly window?: true;
  // Where its window shows what sets it apart from the other scenarios, for
  // the contact sheet's card (renderer/dev/catalog/sheet.ts) to show.
  readonly shows?: Shows;
  // The system's language its window meets, as a browser's language (a
  // BCP 47 tag): the contact sheet's snapshot and a screens journey on it
  // open the window with it.  The desktop app's window reads this computer's
  // own languages, which no flag sets, so it shows what the snapshot does
  // only on a computer in that language.
  readonly locale?: string;
  // Writes what its daemon starts from into the scenario's folder, and
  // answers the flags that point the daemon at it; the files the fixture
  // site serves under `/tools/` go in `toolsSiteFolder(folder)`.
  readonly daemon?: (folder: string) => ReadonlyArray<string> | Promise<ReadonlyArray<string>>;
  // Set for a core that turns off the areas a release does (areas.ts),
  // where every other dev core has them on.
  readonly releaseAreas?: true;
  // Set when those flags make the daemon reach for the fixture site as it
  // starts, as an update feed or a tools list does: it then starts with
  // them only once a first start without them pointed its route at the
  // site (scenarios.ts, `runScenario`).  `levers`, pulled between the two
  // starts as `pnpm dev site` takes them, are what the second start meets,
  // such as a stalled tools list.
  readonly looksOut?: {
    readonly levers?: ReadonlyArray<readonly [lever: string, ...args: ReadonlyArray<string>]>;
  };
  // A part of the state built first, by a core whose clock is `by()`
  // milliseconds behind the real one, so that what it makes happened on an
  // earlier day: Downloads' groups by day are the use.  The core then restarts
  // on the real clock (scenarios.ts, `runScenario`) before `build`, which
  // goes on from what it left; its flags are those of the second start.
  readonly earlier?: {
    readonly by: () => number;
    // The refs of the tasks it made, which `build` is given.
    readonly build: (ctx: Context) => Effect.Effect<ReadonlyArray<Obj>, Error>;
  };
  // Builds the state, and fails unless the core reports it; `before` is what
  // `earlier` made, none without it.
  readonly build: (ctx: Context, before?: ReadonlyArray<Obj>) => Effect.Effect<Reached, Error>;
}

/** Fails unless `task`, a task's record, waits on `wait`. */
export const waitsOn = (task: Obj, wait: string): Effect.Effect<void, Error> =>
  task["state"]?.["wait"]?.["_tag"] === wait
    ? Effect.void
    : Effect.fail(
        new Error(`expected a task waiting on its ${wait}, got ${JSON.stringify(task["state"])}`),
      );

// A task's record once it has ended: done, failed or cancelled.
const ended = (record: Obj) => ["done", "failed", "cancelled"].includes(record["state"]?.["_tag"]);

const short = (what: string, last: unknown) =>
  new Error(`${what} stopped short of the state; last seen: ${JSON.stringify(last ?? null)}`);

/**
 * The record of `task` once `pred` holds of it, as its watch reports it:
 * for a state no `wait` settles on, such as a cooldown, which Arroxy moves
 * on from by itself.  Fails, with the last record seen, once the task ends
 * without reaching it.
 */
export const until = (
  ctx: Context,
  task: Obj,
  pred: (record: Obj) => boolean,
): Effect.Effect<Obj, Error> =>
  ctx.watch({ of: task }).pipe(
    Stream.filter((e) => e["_tag"] === "record"),
    Stream.map((e) => e["record"] as Obj),
    Stream.takeUntil((r) => pred(r) || ended(r)),
    Stream.runLast,
    Effect.flatMap((last) =>
      Option.isSome(last) && pred(last.value)
        ? Effect.succeed(last.value)
        : Effect.fail(short("the task", Option.getOrUndefined(last))),
    ),
  );

/**
 * The records of `tasks` once `pred` holds of them all together, as a
 * watch of the set reports them: for a state of the queue as a whole.
 * Fails, with the last records seen, once one of them ends without it.
 */
export const untilAll = (
  ctx: Context,
  tasks: ReadonlyArray<Obj>,
  pred: (records: ReadonlyArray<Obj>) => boolean,
): Effect.Effect<ReadonlyArray<Obj>, Error> => {
  const reached = (records: ReadonlyArray<Obj>) => records.length === tasks.length && pred(records);
  return ctx.watch({ of: { _tag: "task", where: { ids: tasks.map((t) => t["id"]) } } }).pipe(
    Stream.filter((e) => e["_tag"] === "record"),
    Stream.scan(
      () => new Map<string, Obj>(),
      (latest: Map<string, Obj>, e) => new Map(latest).set(e["record"]["ref"]["id"], e["record"]),
    ),
    Stream.map((latest) => [...latest.values()]),
    Stream.takeUntil((records) => reached(records) || records.some(ended)),
    Stream.runLast,
    Effect.flatMap((last) =>
      Option.isSome(last) && reached(last.value)
        ? Effect.succeed(last.value)
        : Effect.fail(short("the tasks", Option.getOrUndefined(last))),
    ),
  );
};

/** The hold a task's record waits on, if it waits on one. */
export const holdOf = (task: Obj): Obj | undefined =>
  task["state"]?.["wait"]?.["_tag"] === "held" ? task["state"]["wait"]["hold"] : undefined;
