// This start's event log: every owner's changes numbered in one sequence,
// the oldest dropped, which is all a cursor resumes from.  An event names
// the record that changed; the front reads the record when it sends it.
// A reader holds only its place in the log, so a client that stops reading
// costs the log nothing (the rpc server holds at most a batch of its
// events, `serveRpc`); one the log dropped a change from before it read
// it is told so, once, and reads on from the newest event.  A
// record's progress alone is kept once, its newest: any later event of the
// record brings it again, so progress never pushes a change out.

import { Effect, PubSub, Stream } from "effect";
import { now as clockNow, type Micros } from "./time.ts";

export interface Change {
  readonly type:
    | "task"
    | "add"
    | "queue"
    | "setting"
    | "profile"
    | "profile_group"
    | "defaults"
    | "device"
    | "signin"
    // Feedback's: the votes sent, under the key "".
    | "vote"
    // Settings': a site's own record, by its key.
    | "site"
    // Library's: a result's record or files, and an item's link, catalog
    // fields, gone mark or what a task is making of it, keyed by
    // `itemKeyOf`.
    | "result"
    | "item"
    // Library's: an entry's row or its decisions, by its id.
    | "entry"
    // Own folders': a person's folder, by its id.
    | "own_folder"
    // A model's, a service's, a chat's and an answer's, by its module's key
    // (owned.ts, `OwnedRecords`).
    | "text_model"
    | "ai_service"
    | "ai_chat"
    | "ai_answer"
    // The Telegram bot's, under the key "" (telegram.ts).
    | "telegram_bot"
    // The web address the core calls, under the key "" (webhook.ts).
    | "webhook"
    // Sites': whether a site lets Arroxy in, and who waits there, by its key.
    | "gate";
  readonly key: string;
  readonly progress?: true; // only its progress changed
}
// An item's change key, and the item a key names.
export const itemKeyOf = (item: { readonly site: string; readonly id: string }) =>
  `${item.site}\u0000${item.id}`;
export const itemOfKey = (key: string) => {
  const at = key.indexOf("\u0000");
  return { site: key.slice(0, at), id: key.slice(at + 1) };
};
export interface Logged {
  readonly seq: number;
  readonly change: Change;
}
// In a reader's stream: the log dropped a change it hadn't read; it reads
// on after `seq`, the newest event then.
export interface Behind {
  readonly _tag: "behind";
  readonly seq: number;
}
export const isBehind = (e: Logged | Behind): e is Behind => "_tag" in e;

// What is changing now: records whose change may be committed and not yet
// logged, by `type:key`, and types every record of which may be.
export interface Changing {
  readonly keys: ReadonlySet<string>;
  readonly types: ReadonlySet<Change["type"]>;
}
export const isChanging = (c: Changing, change: Change) =>
  c.types.has(change.type) || c.keys.has(`${change.type}:${change.key}`);

// How many of the newest events the log keeps, a record's progress counted
// once.
export const KEEP = 10_000;

export const makeHub = Effect.gen(function* () {
  // Tells each reader something was logged; one waiting signal is enough.
  const logged = yield* PubSub.sliding<void>(1);
  // In `seq` order; an entry a later event of its record brings again is
  // `gone`, skipped by readers and not counted in `live`.
  // `at`: no task end logged after this entry is earlier than it.  It is
  // the earlier of when the entry was logged and when the oldest change
  // still marked began, as an owner marks a change before its write reads
  // the clock; one long-held mark keeps it back, losing only precision.
  // Wall-clock time: a clock stepped back across a restart can break it.
  type Entry = Logged & { gone: boolean; readonly at: number };
  const startedAt: Micros = yield* clockNow;
  let log: Array<Entry> = [];
  let live = 0;
  let head = 0; // every entry before it is gone
  // By record, its progress-only entry not yet gone.
  const progressOf = new Map<string, Entry>();
  let seq = 0;
  // The newest change the log dropped that wasn't progress alone: a reader
  // before it missed a change; one only past progress missed nothing that
  // a later event won't bring.
  let lost = 0;
  const oldest = () => log[0]?.seq ?? seq + 1;
  // The live entries after `after`.
  const liveAfter = (after: number): ReadonlyArray<Logged> => {
    let lo = 0;
    let hi = log.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (log[mid]!.seq <= after) lo = mid + 1;
      else hi = mid;
    }
    const out: Array<Logged> = [];
    for (let i = lo; i < log.length; i++) {
      const e = log[i]!;
      if (!e.gone) out.push({ seq: e.seq, change: e.change });
    }
    return out;
  };
  // Each mark's count and when its oldest open one began.
  const marks = new Map<string, { readonly n: number; readonly since: number }>();
  const mark = (k: string, by: 1 | -1) =>
    Effect.flatMap(clockNow, (now) =>
      Effect.sync(() => {
        const m = marks.get(k);
        const n = (m?.n ?? 0) + by;
        if (n === 0) marks.delete(k);
        else marks.set(k, { n, since: m?.since ?? now });
      }),
    );
  const safe = (now: number) => {
    let at = now;
    for (const m of marks.values()) at = Math.min(at, m.since);
    return at;
  };
  // The `at` of the newest entry at or before `s`, which bounds every task
  // end logged after `s` too; the hub's start where the log holds none.
  const timeOf = (s: number) => {
    let lo = 0;
    let hi = log.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (log[mid]!.seq <= s) lo = mid + 1;
      else hi = mid;
    }
    return lo === 0 ? startedAt : log[lo - 1]!.at;
  };
  const changingNow = (): Changing => {
    const keys = new Set<string>();
    const types = new Set<Change["type"]>();
    for (const k of marks.keys())
      if (k.includes(":")) keys.add(k);
      else types.add(k as Change["type"]);
    return { keys, types };
  };
  // Events after `after`, then every later one, in batches, never empty:
  // each pull takes every event logged since the last, waiting for one if
  // none, or `Behind` alone where the log dropped a change before it was
  // read.  `undefined` when `after` isn't a number this log gave out, or
  // the log dropped a change after it, which the caller reads as a reset.
  const batches = (after: number) =>
    Effect.suspend(() => {
      if (!Number.isSafeInteger(after) || after > seq || after < lost)
        return Effect.succeed(undefined);
      return Effect.map(PubSub.subscribe(logged), (signals) => {
        let read = after;
        const next: Effect.Effect<ReadonlyArray<Logged | Behind>> = Effect.suspend(() => {
          if (read < lost) {
            read = seq;
            return Effect.succeed([{ _tag: "behind", seq } as const]);
          }
          read = Math.max(read, oldest() - 1);
          const fresh = read === seq ? [] : liveAfter(read);
          read = seq;
          return fresh.length > 0
            ? Effect.succeed(fresh)
            : Effect.flatMap(PubSub.take(signals), () => next);
        });
        return Stream.fromEffectRepeat(next);
      });
    });
  const moves = new Map<Change["type"], number>();
  const append = (change: Change, at: number) => {
    const e: Entry = { seq: ++seq, change, gone: false, at };
    const k = `${change.type}:${change.key}`;
    const before = progressOf.get(k);
    if (before !== undefined) {
      before.gone = true;
      live--;
      progressOf.delete(k);
    }
    if (change.progress === true) progressOf.set(k, e);
    else moves.set(change.type, (moves.get(change.type) ?? 0) + 1);
    log.push(e);
    live++;
    for (; live > KEEP; head++) {
      const x = log[head]!;
      if (x.gone) continue;
      x.gone = true;
      live--;
      if (x.change.progress === true) progressOf.delete(`${x.change.type}:${x.change.key}`);
      else lost = x.seq;
    }
    // Gone entries leave all at once, when they outnumber the live ones.
    if (log.length > 2 * live + 64) {
      log = log.filter((x) => !x.gone);
      head = 0;
    }
  };
  // Logs `changes` at once: a reader reads them in one batch, never some
  // before the rest.
  const publishAll = (changes: Iterable<Change>) =>
    Effect.flatMap(clockNow, (now) => {
      const at = safe(now);
      for (const c of changes) append(c, at);
      return PubSub.publish(logged, undefined);
    });
  // The events after `after` one by one, as `batches` reads them.
  const since = (after: number) =>
    Effect.map(batches(after), (b) => (b === undefined ? undefined : Stream.flattenIterable(b)));
  return {
    publish: (change: Change) => publishAll([change]),
    publishAll,
    // Runs `self` with `what` marked changing: a record, or with no key
    // every record of its type.  An owner marks a change from before it
    // commits until it is logged, so a reader can tell a change it may
    // never have been sent.  Tasks logs an event only once its write
    // commits (ARCHITECTURE.md, Daemon, "A record is read as one view"), so
    // its mark encloses that write's transaction.
    changing: <A, E, R>(
      what: { readonly type: Change["type"]; readonly key?: string },
      self: Effect.Effect<A, E, R>,
    ) => {
      const k = what.key === undefined ? what.type : `${what.type}:${what.key}`;
      return Effect.acquireUseRelease(
        mark(k, 1),
        () => self,
        () => mark(k, -1),
      );
    },
    changingNow,
    timeOf,
    since,
    // Where a watch reads from, in `batches`: after
    // `after`, its cursor, with `held`, whether its client may hold an
    // event's record beyond what the watch sends it; or, with no cursor or
    // one the log can't resume, from now, starting with `Behind`.  `members`: the records the watch's set holds
    // now.  A client holds what events up to its cursor left it: a record a
    // replayed event names may be among them, and so may one whose change
    // was committed before the members were read and is logged after the
    // replay, which its owner marks changing until then; any other is
    // unchanged since the cursor, so held exactly when a member now.
    resume: <E, R>(after: number | undefined, members: Effect.Effect<ReadonlySet<string>, E, R>) =>
      Effect.gen(function* () {
        if (after !== undefined) {
          const before = yield* members;
          const changing = changingNow();
          const events = yield* batches(after);
          const from = seq;
          if (events !== undefined)
            return {
              events,
              held: (e: Logged) =>
                e.seq <= from || before.has(e.change.key) || isChanging(changing, e.change),
            };
        }
        const from = seq;
        return {
          events: Stream.concat(
            Stream.succeed<ReadonlyArray<Logged | Behind>>([{ _tag: "behind", seq: from }]),
            (yield* batches(from))!,
          ),
          held: (() => false) as (e: Logged) => boolean,
        };
      }),
    current: () => seq,
    // How many changes of records of `type` were logged, progress alone left out.
    moved: (type: Change["type"]) => moves.get(type) ?? 0,
  };
});
export type Hub = Effect.Success<typeof makeHub>;
