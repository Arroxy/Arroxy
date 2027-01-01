// The live store: what a window holds of the core, kept current over
// `watch`, for any UI (the renderer, the phone web app).  It hides the
// protocol: the connection and its startup states, reconnecting, and each
// watch's events (ARCHITECTURE.md, Contract and handshake, "`watch` is
// `find` kept live").  A screen reads what it holds and sends contract
// calls; it never sees a cursor, a reset or a session.
//
// - A watch's `reset` starts a snapshot that is held back until its `live`,
//   so a screen never takes half of one for all; only a question's entries,
//   which may be thousands, show their first ones before (`coming`), and a
//   filling set what has come so far, saying so (`filling`).
//   Events after `live` apply at once.
// - `left` for a record the store doesn't hold is ignored: after a resume
//   the core may name one it can't tell the client never had.
// - `actions` and `counts` replace what the set held before.
// - On reconnect each watch resumes from its last cursor; the core resets
//   the ones it can't resume.
// - Each session asks the core for its sites' and tools' names before the
//   window reads as ready, so no screen paints keys first, and a reconnect
//   to an updated core names what it learned; a refusal, from a core too
//   old to serve them, leaves keys.  An ask fails otherwise only as its
//   session closes, keeping the names the last session had until the next
//   session asks.
// - Records and events are read leniently through the contract's `read`, so
//   a value a newer core sends stays unknown in place and never fails the
//   event around it.
// - A paged watch (`follow` with `paging`) also holds the pages of `find`
//   read so far, in its sort, as the core's snapshot never holds what has
//   ended: each change its watch sends applies over them, a record that
//   leaves goes from them too, and a reset reads them again from the first.
// - A set of tasks or items is asked for without what `sentToLists` leaves
//   out, which is most of such a record: of a task's choices a row shows only
//   `rowChoiceKeys`; a `whole` follow asks for all of it.
//
// Browser-safe: it reaches the daemon only through a `Reach`.

import { Cause, Effect, Exit, Fiber, Option, Scheduler, type Scope, Stream } from "effect";
import { FindPage, WatchEvent } from "@arroxy/contract/calls";
import { ItemRecord, type Projected, TaskRecord } from "@arroxy/contract/records";
import type { Read } from "@arroxy/contract/codec";
import { read, readProjected } from "@arroxy/contract/decode";
import { type Names, names, namesQuery, noNames, pickedIn } from "./names.ts";
import {
  ConnectError,
  connectFailureLine,
  failureLineText,
  hello,
  open,
  type Prover,
  Refused,
  type Session,
} from "./session.ts";
import { rowChoiceKeys } from "./status.ts";
import { catalogWords, type CodedWords, type Problem, type Translate } from "./text.ts";
import { type Endpoint, webSocketChannel } from "./websocket.ts";

/** A coded thing as the wire carries it, with its English message for a code a client lacks. */
export type Coded = {
  readonly code: string;
  readonly message: string;
  readonly params?: unknown;
};

/**
 * Whether the window reaches a core, and if not why, as the handshake
 * reports it (ARCHITECTURE.md, Daemon, "Startup state"): starting,
 * updating its database, failed (a boot failure's code) or stopping;
 * one that takes the connection and never proves itself (`hung`), which
 * only Force stop ends; one this window had a session with that went
 * away and doesn't answer (`lost`); one that ended its watches, as a
 * core does only when it stops, and then no longer answers, until another
 * does (`stopped`); or none answering a window that nothing starts a core
 * for (`Reach`'s `startsCore`), which has had no session (`absent`).  The
 * window keeps trying in every state but `unreadable`.
 */
export type Connection =
  | {
      readonly _tag:
        | "ready"
        | "starting"
        | "stopping"
        | "hung"
        | "lost"
        | "stopped"
        | "absent"
        | "unreadable";
    }
  | { readonly _tag: "migrating"; readonly from: number; readonly to: number }
  | { readonly _tag: "failed"; readonly reason: Coded };

// The code of a call made with no session, by the connection's state; any
// other state, such as a core still starting, can't be reached yet.
const noSession: Partial<Record<Connection["_tag"], ConnectError["code"]>> = {
  hung: "not_answering",
  lost: "not_answering",
  stopped: "none_running",
  unreadable: "unreadable_frame",
};

/** How a window reaches its daemon: asked again before each connect, as a daemon's port changes per start. */
export type Reach = {
  /**
   * The daemon's WebSocket URL now, as `Endpoint` says.  One that never
   * answers keeps the window at what it last said of its daemon: the app's,
   * once the daemon stopped for an update's install, at "stopping".
   */
  readonly endpoint: () => Promise<Endpoint>;
  readonly prover: Prover;
  /**
   * Whether the app this window belongs to runs translated, as `runsTranslated`
   * says, so the window waits for a core as long as the app does (`startSeconds`,
   * `handshake.ts`); a browser's window, which isn't, leaves it out.
   */
  readonly translated?: () => Promise<boolean>;
  /**
   * Whether the app this window belongs to starts its core, so one that
   * doesn't answer yet is starting; a browser's window, whose core someone
   * else starts, leaves it out, and is told no core answers (`absent`).
   */
  readonly startsCore?: true;
  /** The client's name in the hello, such as `renderer`. */
  readonly client: string;
  /** The locale of the app or browser the window runs in, which the session reports as its device's. */
  readonly language?: string;
  /** The language the window shows its words in for the system's languages, which the session reports too. */
  readonly shown?: string;
};

/** A record as the store holds it: read leniently, keyed by its ref. */
export type Held =
  Read<typeof WatchEvent> extends infer E
    ? E extends { readonly _tag: "record"; readonly record: infer R }
      ? R
      : never
    : never;
type Event = Read<typeof WatchEvent>;
type ActionsEvent = Extract<Event, { readonly _tag: "actions" }>;
type CountsEvent = Extract<Event, { readonly _tag: "counts" }>;

/**
 * What one watch holds: its records, and on a set its actions and counts.
 * `refused`: the core refused the watch, such as an older core that doesn't
 * serve it; tried again with the next session.
 */
export type Watched = {
  readonly records: ReadonlyMap<string, Held>;
  /**
   * On a watch of actions alone, whose `records` stay empty: the keys (`refKey`) of the
   * records its set holds, less the finished downloads a fresh watch leaves out.
   */
  readonly names?: ReadonlySet<string>;
  readonly refused?: { readonly code: string; readonly message: string };
  readonly actions?: ActionsEvent["actions"];
  readonly total?: ActionsEvent["total"];
  readonly groups?: CountsEvent["groups"];
  /** On a paged watch: whether `find` has another page, which `more` reads. */
  readonly more?: boolean;
  /**
   * On a paged watch with pages left to read: the last record they gave so
   * far, as it was then, and the keys of those only the watch sent, which
   * may belong after it, among rows not read yet.
   */
  readonly ahead?: { readonly last: Held; readonly sent: ReadonlySet<string> };
  /**
   * On a question's `listed` entries while their first snapshot still comes,
   * which takes seconds for thousands: the first of them, to look at, never
   * to act on; `records` is empty until all are in.
   */
  readonly coming?: ReadonlyMap<string, Held>;
  /** On a filling watch: its first snapshot is still coming, so more records are to come. */
  readonly filling?: true;
};
/** How many entries are shown before the rest are in: more than a pane holds. */
const FIRST_ROWS = 100;
/** How a paged watch reads `find`: its sort, turned around or not, and how many records a page holds. */
export type Paging = {
  readonly sort: string;
  readonly reverse?: true | undefined;
  readonly limit: number;
  /**
   * How many the very first page asks for, where fewer show sooner: the page after it
   * is then read at once, asked for or not.
   */
  readonly first?: number;
};

/** A watch of how many records a set holds by one key or several together, as `find` with that `groupBy` counts them. */
export type Counting = { readonly groupBy: string | ReadonlyArray<string> };

export type LiveState = {
  readonly connection: Connection;
  /** This session's device, once a session is open. */
  readonly device?: string;
  /** When the daemon of that session started, on the core's clock. */
  readonly daemonStarted?: string;
  /** Each followed watch's records by name, once its first snapshot is live, or before, `coming` or `filling`. */
  readonly sets: Readonly<Record<string, Watched>>;
  /**
   * The core's names for its sites and tools; none until it answers.  Its
   * `picked` is the queue record's, for a window that follows it, and the
   * object stays the same until a name or a picked folder changes, since
   * every row that shows a path is drawn from it.
   */
  readonly names: Names;
};

/** A call the core refused, with its refusal as the wire carried it. */
export class CallRefused extends Error {
  readonly refusal: { readonly [k: string]: unknown };
  constructor(refusal: { readonly [k: string]: unknown }) {
    super(String(refusal["message"] ?? refusal["_tag"] ?? "refused"));
    this.refusal = refusal;
  }
}

/**
 * A call the core failed for a reason no refusal names: its own bug, such
 * as a database read that fails.  `message` is the core's one line on why,
 * in English, a detail for a bug report.
 */
export class CoreFailed extends Error {}

/** A coded line of why a call failed, under the catalog kind a client words it by. */
export type FailureLine = Problem & {
  readonly kind:
    | "refusal"
    | "problem"
    | "boot_failure"
    | "handshake_refusal"
    | "connect_failure"
    | "call_failure";
};

// The OS's errors a person can meet and do something about, by Node's code.
const osFailures: { readonly [errno: string]: string } = {
  EACCES: "access_denied",
  EPERM: "access_denied",
  EROFS: "read_only",
  ENOSPC: "disk_full",
  EDQUOT: "disk_full",
  ENOENT: "not_found",
  EBUSY: "busy",
};

/**
 * Why a call failed, as coded lines a client words where it shows them: the
 * one place that tells a client's failures apart.  A refusal, as a session
 * (`Refused`) or `Live` (`CallRefused`) rejects with it, is its kind, then
 * each problem it names; a lost or missing session is what went wrong with
 * it (`connectFailureLine`); the core's own bug (`CoreFailed`) is a line
 * that keeps its why; an OS error a person can meet, as Node raises it with
 * the file it was about, names that file.  Undefined for any other error,
 * which no catalog codes and which says why by its own message.
 */
export const callFailureLines = (e: unknown): ReadonlyArray<FailureLine> | undefined => {
  if (e instanceof ConnectError) return [connectFailureLine(e)];
  if (e instanceof CoreFailed)
    return [
      { kind: "call_failure", code: "core_failed", message: e.message, params: { why: e.message } },
    ];
  if (e instanceof Refused || e instanceof CallRefused) {
    const kind = String(e.refusal["_tag"] ?? "");
    const problems = e.refusal["problems"];
    return [
      { kind: "refusal", code: kind, message: String(e.refusal["message"] ?? kind) },
      ...(Array.isArray(problems) ? (problems as Array<Problem>) : []).map((p) => ({
        ...p,
        kind: "problem" as const,
      })),
    ];
  }
  const os =
    e instanceof Error
      ? (e as Error & { code?: unknown; syscall?: unknown; path?: unknown; dest?: unknown })
      : undefined;
  const code = typeof os?.code === "string" ? osFailures[os.code] : undefined;
  // The file a person knows the failure by: a link's own (`dest`), else the
  // one the call was on (`path`), which for a rename or copy is its source.
  const path = os?.syscall === "symlink" || os?.syscall === "link" ? os.dest : os?.path;
  return code !== undefined && typeof path === "string" && path !== ""
    ? [{ kind: "call_failure", code, message: os!.message, params: { path } }]
    : undefined;
};

/**
 * Why a call failed, for a person, in `t`'s language: each of its lines
 * (`callFailureLines`) as `words` word them, the catalog's unless given
 * (`failureLineText`), one a line; any other error by its own message.
 */
export const callFailureText = (
  t: Translate,
  e: unknown,
  words: CodedWords = catalogWords(t),
): string =>
  callFailureLines(e)
    ?.map((l) => failureLineText(l, words))
    .join("\n") ?? (e instanceof Error ? e.message : String(e));

export interface Live {
  readonly get: () => LiveState;
  /**
   * Calls `listener` after each change; answers its removal.  In a burst of
   * changes to a set of thousands, once in a while, with all that came
   * meanwhile (`burstEvery`), and once a write of this client is answered.
   */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Keeps a watch of `of` under `name` across reconnects until every
   * follower has called the answer; `of` is a contract ref, as `watch`
   * takes it.  Following a name again with the same ref shares its watch;
   * with another ref, replaces it.  With `paging`, its records are also
   * the pages of `find` in that sort read so far, the first read once the
   * watch is live: for a set whose records the watch's snapshot leaves out
   * once ended, such as history.  Its set appears once the first page is
   * in, or with `refused` when the core refuses to read it.  With
   * "actions", only its set's actions, its total and which records it holds
   * (`names`) are kept, its `records` empty: the core then works out no
   * record for it, however large the set.
   * With "filling", its set appears with its first record, `filling` until
   * the rest of the snapshot is in: for a set too long to wait for whole.
   * With `groupBy`, only its set's `groups` are kept, as a set of items or
   * results has.  Tasks come without `resolved` but for a row's few choices
   * (`rowChoices`), and items without what counts each entry of a list, which
   * no row shows; "whole" asks for all of it, for the few whose choices are on
   * screen.  With `fields`, its records hold those alone, for a record whose
   * others take the core long to work out: one such follow a type.
   */
  readonly follow: (
    name: string,
    of: object,
    as?:
      | Paging
      | Counting
      | "actions"
      | "filling"
      | "whole"
      | { readonly fields: ReadonlyArray<string> },
  ) => () => void;
  /**
   * Sends at once what was asked for in this turn. Without it, a browser sends it only once the
   * page has drawn, since each step of a fiber takes a turn of its own.
   */
  readonly hurry: () => void;
  /** Reads a paged watch's next page, if it has one and isn't reading one. */
  readonly more: (name: string) => void;
  /**
   * A contract call; rejects `CallRefused` when the core refuses it, `CoreFailed` when it fails on
   * its own bug, `ConnectError` with no session, or once `stop` is aborted, which ends the core's
   * work on it too: for a read, such as a plan, since a write may be done by then.
   */
  readonly call: (method: string, payload: unknown, stop?: AbortSignal) => Promise<unknown>;
  readonly close: () => void;
}

/** A ref as one string: the same record always gives the same key, whatever its fields' order. */
export const refKey = (ref: unknown): string =>
  JSON.stringify(ref, (_k, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );

// Waits between attempts to reach a daemon: quick at first, as a start
// takes a moment, then no faster than this.
const RETRY_MS = [100, 200, 400, 800, 1600];

type Follow = {
  of: object;
  followers: number;
  // Where a resumed watch picks up: the last event's, or, during a
  // snapshot, the cursor before it, as a snapshot cut off is no place to resume.
  cursor: string | undefined;
  held: Map<string, Held>;
  // The snapshot a `reset` started, until its `live`.
  pending: Map<string, Held> | undefined;
  set: Watched | undefined;
  fiber: Fiber.Fiber<void, never> | undefined;
  paged: Paged | undefined;
  // No field of its records is asked for, only its set's actions and which
  // records it holds: `held` has those with nothing in them, for no one but
  // `names`.
  actions: boolean;
  // Its records are asked for whole, with what `sentToLists` leaves out.
  whole: boolean;
  // The only fields of its records asked for.
  only: ReadonlyArray<string> | undefined;
  // Only its set's counts by this key are asked for.
  groupBy: string | undefined;
  // While its first snapshot fills its set: when it is next shown with what
  // has come (`performance.now()`), since each showing copies them all;
  // undefined once that snapshot is in, and for a watch that shows it whole.
  showsAt: number | undefined;
  // How many records it showed as that snapshot last began: one cut off by a
  // lost session starts over, and shows only once it holds as many again.
  shown: number;
  // How many changes of a long set may still show at once, as of `at`
  // (`performance.now()`), and the timer that shows those that wait.
  room: { left: number; at: number };
  later: ReturnType<typeof setTimeout> | undefined;
};
const isListed = (of: object) => (of as { readonly _tag?: unknown })._tag === "listed";
// A set of this many records shows its changes one by one only while few come:
// each showing copies and draws them all, so of a burst, as when a start brings
// thousands of downloads in line, one shows every `burstEvery` ms with all
// that came meanwhile.  What a write of this client changed shows once it is
// answered, as its person waits to see it.
const LONG_SET = 1_000;
const burstEvery = (n: number) => n / 4;
const AT_ONCE = 4;
const writes: ReadonlySet<string> = new Set(["add", "edit", "remove"]);
// How long until a filling set of `n` records is shown again, in ms: longer
// as it grows, for the same reason, but soon while it doesn't fill a screen yet.
const fillsAgain = (n: number) => (n < FIRST_ROWS ? 100 : 500 + n / 2);
const fieldsBut = (record: typeof TaskRecord | typeof ItemRecord, ...out: ReadonlyArray<string>) =>
  Object.keys(record.strict.fields).filter((k) => !["_tag", "ref", "revision", ...out].includes(k));
// What a list isn't sent of a task: every choice resolved, with its reasons
// and the layers under it, about nine tenths of the record.  The few a row
// shows come by their paths, each one's value and why it doesn't act.
const leftOut = "resolved";
const valueAt = (key: string) => `${leftOut}.${key}.value`;
const inactiveAt = (key: string) => `${leftOut}.${key}.inactive.code`;
// The fields a list asks for of a record, by its type; one of any other type
// comes whole.  Of a list's item, not its completeness, which names every
// entry several times over, nor the documents beside it or the
// person's notes on it, for which the core looks at a whole folder.
const sentToLists: { readonly [type: string]: ReadonlyArray<string> } = {
  task: [
    ...fieldsBut(TaskRecord, leftOut),
    ...rowChoiceKeys.flatMap((k) => [valueAt(k), inactiveAt(k)]),
  ],
  item: [
    ...fieldsBut(ItemRecord, "list", "tasks", "beside", "notes"),
    "list.libraryType",
    "list.newestFirst",
    "list.folders",
  ],
};
const typeOf = (f: Follow) => String((f.of as { readonly _tag?: unknown })._tag);
// The sets a watch sends whole at its start unless told its client pages them;
// of tasks the core bounds the start itself.
const startsWhole: ReadonlySet<string> = new Set(["item", "entry"]);
// How much of its records a follow asks for: all, or what a list's row shows.
type Cut = "whole" | "row";
const cutOf = (f: Follow): Cut => {
  const { _tag, where } = f.of as { readonly _tag?: unknown; readonly where?: unknown };
  if (f.only !== undefined) return "row";
  return f.whole || where === undefined || sentToLists[String(_tag)] === undefined
    ? "whole"
    : "row";
};
// The fields a follow asks for, or undefined for whole records.
const fieldsOf = (f: Follow): ReadonlyArray<string> | undefined => {
  if (f.actions) return [];
  if (f.only !== undefined) return f.only;
  if (f.groupBy !== undefined || cutOf(f) === "whole") return undefined;
  return sentToLists[typeOf(f)];
};
// A task's few choices a row shows, as `rowChoices`.
const rowChoicesOf = (r: Read<typeof Projected>) => ({
  rowChoices: Object.fromEntries(
    rowChoiceKeys.flatMap((k) => {
      const [value, code] = [r.fields[valueAt(k)], r.fields[inactiveAt(k)]];
      return value === undefined
        ? []
        : [[k, { value, ...(code === undefined ? {} : { inactive: { code } }) }]];
    }),
  ),
});
// The parts asked for by their paths (`list.folders`), each where a whole
// record has it, as the core sent it.
const partsOf = (r: Read<typeof Projected>) => {
  const parts: { [field: string]: { [part: string]: unknown } } = {};
  for (const [k, v] of Object.entries(r.fields)) {
    const [field, part] = k.split(".");
    if (part !== undefined) (parts[field!] ??= {})[part] = v;
  }
  return parts;
};
// A cut record as the store holds one: it lacks only what wasn't asked for.
const cutRecord = (r: Read<typeof Projected>): Held =>
  ({
    _tag: r.type,
    ref: r.ref,
    revision: r.revision,
    ...readProjected(r),
    ...(r.type === "task" ? rowChoicesOf(r) : partsOf(r)),
  }) as unknown as Held;
type Refusal = { readonly code: string; readonly message: string };
const refusalOf = (e: Refused): Refusal => ({
  code: String(e.refusal["_tag"] ?? "refused"),
  message: String(e.refusal["message"] ?? ""),
});
// A paged watch's own state: the records `find`'s pages gave, less those
// its watch said left; the next page's token, undefined until the first
// page is in and null after the last; the last record the last page gave;
// the page being read, with what left
// meanwhile, which its answer may still hold (a newer read replaces it,
// and its answer is dropped; one whose session ended is read again with
// the next); and why the core refused the last read.
type Paged = {
  readonly paging: Paging;
  pages: Map<string, Held>;
  next: string | null | undefined;
  last: Held | undefined;
  reading: { readonly first: boolean; readonly gone: Set<string> } | undefined;
  refused: Refusal | undefined;
};

/**
 * What one try to reach the daemon found, open for its scope: nothing that
 * answers, one that never proves itself, one not ready yet, or a session.
 */
export type Dialed =
  | { readonly _tag: "unreachable" | "hung" }
  | { readonly _tag: "not_ready"; readonly connection: Connection }
  | { readonly _tag: "session"; readonly session: Session };

/** The daemon's state as the handshake names it, as the window shows it. */
export const connectionOf = (h: {
  readonly code: string;
  readonly params?: { readonly [k: string]: unknown };
}): Connection => {
  const p = h.params ?? {};
  switch (h.code) {
    case "ready":
    case "starting":
    case "stopping":
      return { _tag: h.code };
    case "migrating":
      return { _tag: "migrating", from: Number(p["from"]), to: Number(p["to"]) };
    case "failed": {
      const r = (p["reason"] ?? {}) as Partial<Coded>;
      return {
        _tag: "failed",
        reason: {
          code: String(r.code ?? h.code),
          message: String(r.message ?? ""),
          ...(r.params === undefined ? {} : { params: r.params }),
        },
      };
    }
    default:
      // A state a newer daemon has: not ready, so wait as for a start.
      return { _tag: "starting" };
  }
};

/** One try at the daemon `reach` names: its hello, then, from a ready one, a session. */
export const dial = (reach: Reach): Effect.Effect<Dialed, never, Scope.Scope> =>
  Effect.gen(function* () {
    const url = yield* Effect.promise(() => reach.endpoint().catch(() => undefined));
    if (url === undefined) return { _tag: "unreachable" } as const;
    if (typeof url !== "string") return { _tag: "hung" } as const;
    const translated = yield* Effect.promise(() =>
      (reach.translated?.() ?? Promise.resolve(false)).catch(() => false),
    );
    const channel = webSocketChannel(url);
    const h = yield* Effect.exit(hello(channel, reach.prover, reach.client, translated));
    if (Exit.isFailure(h)) {
      const e = Option.getOrUndefined(Cause.findErrorOption(h.cause));
      return { _tag: e?.code === "not_answering" ? "hung" : "unreachable" } as const;
    }
    const connection = connectionOf(h.value.state);
    if (connection._tag !== "ready") return { _tag: "not_ready", connection } as const;
    const s = yield* Effect.exit(
      open(channel, reach.prover, reach.client, translated, reach.language, undefined, reach.shown),
    );
    // Gone between the hello and the session: tried again like any other.
    return Exit.isSuccess(s)
      ? ({ _tag: "session", session: s.value } as const)
      : ({ _tag: "unreachable" } as const);
  });

/** Opens the live store on `reach`; it connects at once and keeps trying until closed. */
export const live = (reach: Reach): Live =>
  liveOn(dial(reach), RETRY_MS, reach.startsCore === true);

/**
 * Turns for fibers, as Effect gives them, that `now` takes at once with all they lead to. In a
 * browser each is a timer of its own, which waits for the page to draw.
 */
const turns = () => {
  const wait = new Scheduler.MixedScheduler().setImmediate;
  const due = new Set<() => void>();
  const scheduler = new Scheduler.MixedScheduler("async", (f) => {
    const run = () => {
      if (due.delete(run)) f();
    };
    due.add(run);
    const stop = wait(run);
    return () => {
      due.delete(run);
      stop();
    };
  });
  return {
    scheduler,
    now: () => {
      for (const run of due) run();
    },
  };
};

/**
 * The live store over `dial`, which each try to reach the daemon runs;
 * `retryMs`, the waits between tries, the last repeating; `startsCore`,
 * as `Reach` says.
 */
export const liveOn = (
  dial: Effect.Effect<Dialed, never, Scope.Scope>,
  retryMs: ReadonlyArray<number> = RETRY_MS,
  startsCore = true,
): Live => {
  // Every fiber here takes its turns from these, a session's own too: `now` goes from a question
  // to its bytes on the socket.
  const { scheduler, now } = turns();
  const fork = <A, E>(work: Effect.Effect<A, E>) => Effect.runFork(work, { scheduler });
  let state: LiveState = { connection: { _tag: "starting" }, sets: {}, names: noNames };
  const listeners = new Set<() => void>();
  const follows = new Map<string, Follow>();
  // The newest copy of each record this session has been sent, by the view it
  // was read at (the contract's `View`), from any watch: a copy a watch sends
  // that is older than this one is not kept, and a newer one replaces the
  // older in every set its watch holds the record in, whatever that watch is
  // doing, so no two sets of watches show different copies of one record. A page
  // of `find` carries no view, so it is no copy to keep or to replace: its record
  // stays as read until its own watch sends it.
  //
  // Whole records and cut ones are kept apart, each newest among its own kind:
  // a cut copy that took a whole one's place would take away what it lacks.
  // So a list's row and the same task's details may differ until the next event.
  type Newest = Map<string, { readonly view: number; readonly record: Held }>;
  const newest: { readonly [C in Cut]: Newest } = {
    whole: new Map(),
    row: new Map(),
  };
  const cuts = Object.keys(newest) as ReadonlyArray<Cut>;
  // Records no set holds any more are dropped from `newest` once it has doubled since
  // the last time, so its cost follows what the sets hold, not what they ever held.
  let pruneAt = 1024;
  const holds = (g: Follow, k: string) =>
    !g.actions && (g.held.has(k) || g.pending?.has(k) === true);
  const prune = (except: string) => {
    const size = () => cuts.reduce((n, c) => n + newest[c].size, 0);
    if (size() < pruneAt) return;
    for (const cut of cuts)
      for (const k of newest[cut].keys())
        if (k !== except && ![...follows.values()].some((g) => cutOf(g) === cut && holds(g, k)))
          newest[cut].delete(k);
    pruneAt = Math.max(1024, size() * 2);
  };
  const newestOf = (f: Follow, k: string, record: Held, sent: number | undefined): Held => {
    const cut = cutOf(f);
    const was = newest[cut].get(k);
    // An older core gives a cut record no view: it counts as the newest.
    const view = sent ?? was?.view ?? 0;
    if (was !== undefined && was.view > view) return was.record;
    prune(k);
    newest[cut].set(k, { view, record });
    for (const [name, g] of follows) {
      if (g.actions || cutOf(g) !== cut) continue;
      const had = g.held.has(k);
      if (had) g.held.set(k, record);
      if (g.pending?.has(k)) {
        g.pending.set(k, record);
        if (fills(g)) publishChange(name, g);
      }
      if (had && g.set?.refused === undefined) publishChange(name, g);
    }
    return record;
  };
  // Whether `g` shows its first snapshot as it comes, now.
  const fills = (g: Follow) =>
    g.showsAt !== undefined && g.pending !== undefined && g.pending.size >= g.shown;
  let session: Session | undefined;
  // Whether a watch ended since the last session opened, which says its
  // core is stopping.
  let stopping = false;

  // Change notices are coalesced: one per batch of events in one task.
  let scheduled = false;
  const changed = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      flush();
      for (const l of listeners) l();
    });
  };
  // The sets whose events aren't in `state` yet.  Each is copied into it
  // once per batch, when the batch's notice goes out or `get` reads it
  // first, since a copy per event costs n²/2 over a set of n records.
  const dirty = new Map<string, Follow>();
  const none: ReadonlyMap<string, Held> = new Map();
  const flush = () => {
    if (dirty.size === 0) return;
    const sets = { ...state.sets };
    for (const [name, f] of dirty) {
      const p = f.paged;
      // A watch that sends again is no longer refused; a paged one, while its last read was.
      const {
        refused: _answered,
        ahead: _was,
        coming: _first,
        filling: _whole,
        ...was
      } = f.set ?? {};
      const filling = f.showsAt !== undefined;
      f.set = {
        ...was,
        ...(f.actions
          ? { records: none, names: new Set(f.held.keys()) }
          : {
              records: new Map(
                filling
                  ? (f.pending ?? f.held)
                  : p === undefined
                    ? f.held
                    : [...p.pages, ...f.held],
              ),
            }),
        ...(filling ? { filling } : {}),
        ...(p === undefined ? {} : { more: typeof p.next === "string" }),
        ...(p?.last === undefined || typeof p.next !== "string"
          ? {}
          : {
              ahead: {
                last: p.last,
                sent: new Set([...f.held.keys()].filter((k) => !p.pages.has(k))),
              },
            }),
        ...(p?.refused === undefined ? {} : { refused: p.refused }),
      };
      sets[name] = f.set;
    }
    dirty.clear();
    state = { ...state, sets };
  };
  const setState = (next: Partial<LiveState>) => {
    state = { ...state, ...next };
    changed();
  };
  const publish = (name: string, f: Follow) => {
    const p = f.paged;
    // A paged watch's set appears once its first page is in, or refused.
    if (p !== undefined && p.next === undefined && p.refused === undefined) return;
    dirty.set(name, f);
    changed();
  };
  // Shows a change of a set, with the others of its burst where it is long.
  const publishChange = (name: string, f: Follow) => {
    if (f.later !== undefined) return;
    const n = (f.pending ?? f.held).size;
    if (n < LONG_SET) return publish(name, f);
    const now = performance.now();
    // Every event of one batch shows in the same notice.
    if (dirty.has(name)) return;
    const left = Math.min(AT_ONCE, f.room.left + (now - f.room.at) / burstEvery(n));
    f.room = { left: Math.max(0, left - 1), at: now };
    if (left >= 1) return publish(name, f);
    f.later = setTimeout(() => showLater(name, f), (1 - left) * burstEvery(n));
  };
  // Shows the changes that wait, if any do.
  const showLater = (name: string, f: Follow) => {
    if (f.later === undefined) return;
    clearTimeout(f.later);
    f.later = undefined;
    // Refused, or its session lost as it filled, it stays as it last showed.
    const stands = f.set?.refused === undefined && (f.showsAt === undefined || fills(f));
    if (stands && follows.get(name) === f) publish(name, f);
  };
  // Sets one set, or with none takes it away, after the batch so far.
  const setSet = (name: string, set: Watched | undefined) => {
    flush();
    const { [name]: _was, ...rest } = state.sets;
    setState({ sets: set === undefined ? rest : { ...rest, [name]: set } });
  };

  // Shows a filling set with the record that came last, when it is time to again.
  const filled = (name: string, f: Follow) => {
    if (!fills(f) || performance.now() < f.showsAt!) return;
    f.showsAt = performance.now() + fillsAgain(f.pending!.size);
    publish(name, f);
  };
  const withPicked = (n: Names, picked: Names["picked"]): Names => {
    const { picked: _was, ...rest } = n;
    return picked === undefined ? rest : { ...rest, picked };
  };
  // The queue's record comes about every second, most often with the same folders.
  const namePicked = (picked: Names["picked"]) => {
    if (JSON.stringify(picked) !== JSON.stringify(state.names.picked))
      setState({ names: withPicked(state.names, picked) });
  };

  const apply = (name: string, f: Follow, e: Event) => {
    if (e._tag === "unknown") return; // an event this client doesn't know: nothing it shows
    if (e._tag === "reset") {
      f.pending = new Map();
      f.shown = f.set?.records.size ?? 0;
      return;
    }
    if (f.pending === undefined || e._tag === "live") f.cursor = e.cursor;
    switch (e._tag) {
      case "record": {
        // A record this client can't read as any type it knows: nothing a screen can show.
        if (e.record._tag === "unknown") return;
        const k = refKey(e.record.ref);
        const record = newestOf(f, k, e.record, e.view);
        (f.pending ?? f.held).set(k, record);
        if (record._tag === "queue") namePicked(pickedIn(record));
        if (f.set === undefined && f.pending?.size === FIRST_ROWS && isListed(f.of)) {
          f.set = { records: f.held, coming: new Map(f.pending) };
          setSet(name, f.set);
        }
        filled(name, f);
        break;
      }
      case "projected": {
        const k = refKey(e.record.ref);
        const held = f.pending ?? f.held;
        // One of a set of names already there says only that it changed, which moves no name.
        if (f.actions && held.has(k)) return;
        const record = cutRecord(e.record);
        held.set(k, f.actions ? record : newestOf(f, k, record, e.view));
        if (record._tag === "queue") namePicked(pickedIn(record));
        filled(name, f);
        break;
      }
      case "left": {
        const k = refKey(e.ref);
        f.paged?.reading?.gone.add(k);
        const had = (f.pending ?? f.held).delete(k);
        if (!(f.paged?.pages.delete(k) ?? false) && !had) return;
        if (fills(f)) publishChange(name, f);
        break;
      }
      case "live":
        if (f.pending !== undefined) {
          f.held = f.pending;
          f.pending = undefined;
        }
        f.showsAt = undefined;
        // A start over may have missed what left: the pages are read again.
        if (f.paged !== undefined) readPage(name, f, true);
        break;
      case "actions":
        f.set = { ...f.set, records: f.held, actions: e.actions, total: e.total };
        break;
      case "counts":
        f.set = { ...f.set, records: f.held, groups: e.groups };
        break;
      default:
        // An event this client doesn't know: nothing it shows.
        return;
    }
    if (f.pending !== undefined) return;
    if (e._tag === "live") publish(name, f);
    else publishChange(name, f);
  };

  const once = (s: Session, name: string, f: Follow) => {
    const fields = fieldsOf(f);
    return Stream.runForEach(
      s.watch({
        of: f.of,
        ...(fields === undefined ? {} : { fields }),
        ...(f.groupBy === undefined ? {} : { groupBy: f.groupBy.split(" ") }),
        ...(f.paged !== undefined && startsWhole.has(typeOf(f)) ? { paged: true } : {}),
        ...(f.cursor === undefined ? {} : { cursor: f.cursor }),
      }),
      (raw) =>
        Effect.sync(() => {
          let e: Event;
          try {
            e = read(WatchEvent, raw);
          } catch {
            return; // an event the contract can't read at all: skipped, the watch goes on
          }
          apply(name, f, e);
        }),
    );
  };
  // Whether a session ended on a frame this client can't read
  // (`Session.broken`): a core and a client that don't agree, which no new
  // session mends, so none is tried.
  let unreadable = false;
  // A watch ends only when its core stops, which it then says; one
  // that fails while its session lasts starts again from its cursor, and
  // one whose session closed with the next session.  One the core refuses
  // says so on its set and waits for the next session, as asking again
  // would get the same answer.
  const watchOn = (s: Session, name: string, f: Follow) =>
    Effect.gen(function* () {
      for (let tries = 0; ; tries++) {
        const r = yield* Effect.exit(once(s, name, f));
        if (Exit.isSuccess(r)) {
          stopping = true;
          return;
        }
        const e = Option.getOrUndefined(Cause.findErrorOption(r.cause));
        if (e instanceof ConnectError) return;
        if (e instanceof Refused) {
          flush();
          const { coming: _first, filling: _whole, ...was } = f.set ?? {};
          f.set = {
            ...was,
            ...(f.actions ? { records: none, names: new Set() } : { records: f.held }),
            refused: refusalOf(e),
          };
          setSet(name, f.set);
          return;
        }
        f.pending = undefined;
        yield* Effect.sleep(retryMs[Math.min(tries, retryMs.length - 1)]!);
      }
    });

  const start = (name: string, f: Follow) => {
    if (session === undefined) return;
    f.fiber = fork(watchOn(session, name, f));
    // A watch that resumes sends no `live`: a page whose read ended with the
    // last session, or a first page never read, is read now.
    const p = f.paged;
    if (
      p !== undefined &&
      (p.reading !== undefined || (f.cursor !== undefined && p.next === undefined))
    ) {
      const first = p.reading?.first ?? true;
      p.reading = undefined;
      readPage(name, f, first);
    }
  };

  // Reads a paged watch's first page, as deep as it had read, replacing
  // every page read, or its next.
  function readPage(name: string, f: Follow, first: boolean) {
    const s = session;
    const p = f.paged;
    const after = first ? undefined : p?.next;
    if (p === undefined || (!first && typeof after !== "string")) return;
    if (!first && p.reading !== undefined) return;
    // Asked for with no session: the next session's `start` reads it.
    if (s === undefined) {
      p.reading = { first, gone: new Set() };
      return;
    }
    const reading = { first, gone: new Set<string>() };
    p.reading = reading;
    // A page at a time, however deep: one answer holding every page read could outgrow what a client can read.
    const deep = first ? p.pages.size : 0;
    const opening = (deep === 0 ? p.paging.first : undefined) ?? p.paging.limit;
    // Replaced by a newer read, or followed no more: this one's answer is dropped.
    const dropped = () => p.reading !== reading || follows.get(name) !== f;
    // One that fails in the core while its session lasts is tried again, as a watch is.
    const askedAfter = (after: string | undefined) =>
      Effect.gen(function* () {
        for (let tries = 0; ; tries++) {
          const { sort, reverse } = p.paging;
          const fields = fieldsOf(f);
          const page = {
            limit: after === undefined ? opening : p.paging.limit,
            ...(after === undefined ? {} : { after }),
          };
          const r = yield* Effect.exit(
            s.call("find", {
              of: f.of,
              sort,
              ...(reverse ? { reverse } : {}),
              ...(fields === undefined ? {} : { fields }),
              page,
            }),
          );
          if (Exit.isSuccess(r) || !Cause.hasDies(r.cause)) return r;
          yield* Effect.sleep(retryMs[Math.min(tries, retryMs.length - 1)]!);
          if (dropped()) return r;
        }
      });
    const asked = Effect.gen(function* () {
      const records: Array<unknown> = [];
      for (let from = after ?? undefined; ;) {
        const r = yield* askedAfter(from);
        if (Exit.isFailure(r) || dropped()) return r;
        const got = r.value as {
          readonly records?: ReadonlyArray<unknown>;
          readonly projected?: ReadonlyArray<unknown>;
          readonly next?: unknown;
        };
        const rows = got.records === undefined ? "projected" : "records";
        records.push(...(got[rows] ?? []));
        if (records.length >= deep || typeof got.next !== "string")
          return Exit.succeed({ ...got, ...(got[rows] === undefined ? {} : { [rows]: records }) });
        from = got.next;
      }
    });
    fork(
      Effect.flatMap(asked, (r) =>
        Effect.sync(() => {
          if (dropped()) return;
          if (Exit.isFailure(r)) {
            const e = Option.getOrUndefined(Cause.findErrorOption(r.cause));
            if (!(e instanceof Refused)) return; // its session ended: the next reads it again
            p.reading = undefined;
            p.refused = refusalOf(e);
          } else {
            p.reading = undefined;
            let got: Read<typeof FindPage>;
            try {
              got = read(FindPage, r.value);
            } catch {
              return;
            }
            const pages = new Map(first ? [] : p.pages);
            if (first) p.last = undefined;
            const rows =
              got._tag === "records"
                ? (got.records as ReadonlyArray<Held>)
                : got._tag === "projected"
                  ? got.projected.map(cutRecord)
                  : [];
            for (const rec of rows) {
              if (rec._tag === "unknown") continue; // nothing a screen can show
              const k = refKey(rec.ref);
              p.last = rec;
              if (!reading.gone.has(k)) pages.set(k, rec);
            }
            p.pages = pages;
            p.next = "next" in got && typeof got.next === "string" ? got.next : null;
            p.refused = undefined;
          }
          if (f.pending === undefined) publish(name, f);
          if (first && opening < p.paging.limit) readPage(name, f, false);
        }),
      ),
    );
  }

  // The names `s`'s core gives, none from one that refuses, or nothing
  // new from a session that closed first.  The picked folders stay until the
  // queue's record says others: a watch that resumes may send none.
  const askNames = (s: Session) =>
    Effect.map(Effect.exit(s.call("find", namesQuery)), (r): { names?: Names } => {
      const given = Exit.isSuccess(r)
        ? names(r.value)
        : Option.getOrUndefined(Cause.findErrorOption(r.cause)) instanceof Refused
          ? noNames
          : undefined;
      return given === undefined ? {} : { names: withPicked(given, state.names.picked) };
    });

  // One attempt: from a ready daemon, a session held until it closes.
  const attempt = Effect.scoped(
    Effect.gen(function* () {
      const d = yield* dial;
      if (d._tag !== "session") {
        if (d._tag === "not_ready") setState({ connection: d.connection });
        return d._tag;
      }
      session = d.session;
      // Views count from each start of the daemon: those of another session don't compare.
      for (const cut of cuts) newest[cut].clear();
      stopping = false;
      const named = yield* askNames(d.session);
      setState({
        connection: { _tag: "ready" },
        device: d.session.device,
        daemonStarted: d.session.hello.daemon.startedAt,
        ...named,
      });
      for (const [name, f] of follows) start(name, f);
      yield* d.session.closed;
      // What each watch received before the close counts: each ends, as its
      // core stops or with the session.
      for (const f of follows.values()) if (f.fiber !== undefined) yield* Fiber.await(f.fiber);
      if (d.session.broken?.() !== undefined) unreadable = true;
      session = undefined;
      for (const f of follows.values()) {
        f.fiber = undefined;
        f.pending = undefined;
      }
      return "ended" as const;
    }),
  );

  // Tries until closed: reconnects after a session ends, slower while nothing
  // answers, and not at all after one ended on a frame it can't read.
  const loop = fork(
    Effect.gen(function* () {
      let tries = 0;
      let had = false;
      for (;;) {
        const r = yield* attempt;
        // A core that said it was stopping is stopping while it drains,
        // then stopped, never lost, until another answers.
        if (r === "ended" && unreadable) {
          setState({ connection: { _tag: "unreadable" } });
          return;
        }
        if (r === "ended") {
          had = true;
          tries = 0;
          setState({ connection: { _tag: stopping ? "stopping" : "starting" } });
        } else if (r === "hung") setState({ connection: { _tag: "hung" } });
        else if (r === "unreachable")
          setState({
            connection: {
              _tag: stopping ? "stopped" : had ? "lost" : startsCore ? "starting" : "absent",
            },
          });
        yield* Effect.sleep(retryMs[Math.min(tries++, retryMs.length - 1)]!);
      }
    }),
  );

  return {
    get: () => {
      flush();
      return state;
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    follow: (name, of, as) => {
      const only = typeof as === "object" && "fields" in as ? as.fields : undefined;
      // As one word for each key, so two askings compare.
      const by = typeof as === "object" && "groupBy" in as ? as.groupBy : undefined;
      const groupBy = typeof by === "object" ? by.join(" ") : by;
      const paging = typeof as === "object" && "sort" in as ? as : undefined;
      const actions = as === "actions";
      const whole = as === "whole";
      const old = follows.get(name);
      const f: Follow =
        old !== undefined &&
        old.actions === actions &&
        old.whole === whole &&
        old.groupBy === groupBy &&
        refKey([old.of, old.paged?.paging, old.only]) === refKey([of, paging, only])
          ? old
          : {
              of,
              followers: 0,
              cursor: undefined,
              held: new Map(),
              pending: undefined,
              set: undefined,
              fiber: undefined,
              actions,
              showsAt: as === "filling" ? 0 : undefined,
              shown: 0,
              room: { left: AT_ONCE, at: 0 },
              later: undefined,
              whole,
              only,
              groupBy,
              paged:
                paging === undefined
                  ? undefined
                  : {
                      paging,
                      pages: new Map(),
                      next: undefined,
                      last: undefined,
                      reading: undefined,
                      refused: undefined,
                    },
            };
      f.followers++;
      if (f !== old) {
        if (old?.fiber !== undefined) fork(Fiber.interrupt(old.fiber));
        follows.set(name, f);
        start(name, f);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (--f.followers > 0 || follows.get(name) !== f) return;
        follows.delete(name);
        if (f.fiber !== undefined) fork(Fiber.interrupt(f.fiber));
        setSet(name, undefined);
      };
    },
    hurry: now,
    more: (name) => {
      const f = follows.get(name);
      if (f !== undefined) readPage(name, f, false);
    },
    call: async (method, payload, stop) => {
      const s = session;
      // With no session, why there is none, as the connection's state says.
      if (s === undefined)
        throw new ConnectError({
          code: noSession[state.connection._tag] ?? "unreachable",
          message: "Not connected to the core",
        });
      const exit = await Effect.runPromiseExit(s.call(method, payload), { signal: stop });
      if (writes.has(method))
        for (const [name, f] of follows) {
          showLater(name, f);
          f.room.left = AT_ONCE;
        }
      if (Exit.isSuccess(exit)) return exit.value;
      const e = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (e instanceof Refused) throw new CallRefused(e.refusal);
      // A failure in the core that no refusal names arrives as a defect saying why.
      if (e === undefined && Cause.hasDies(exit.cause)) {
        const d = Cause.squash(exit.cause);
        throw new CoreFailed(d instanceof Error ? d.message : String(d));
      }
      throw e ?? new ConnectError({ code: "closed", message: "The call was interrupted" });
    },
    close: () => {
      fork(Fiber.interrupt(loop));
      for (const f of follows.values()) {
        clearTimeout(f.later);
        if (f.fiber !== undefined) fork(Fiber.interrupt(f.fiber));
      }
      listeners.clear();
    },
  };
};
