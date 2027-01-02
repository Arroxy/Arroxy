// Tips: which of Arroxy's features to tell a person of now, one a day at
// most.  Tips owns the tips' order, the release each feature came in, what
// makes a feature used, and what was told; Host composes it, and Front shows
// the due one on the queue's record, saying what else stands there.
//
// When a tip comes, who sees it and what ends it: ARCHITECTURE.md, What
// Arroxy asks by itself, "One tip a day".
//
// **What a person used stays on this computer.**  The `tips` table is read
// here alone, and only a person's own client is told of it, on the queue's
// record: no report, diagnostics or usage mark (uses.ts) is ever made from it.
// It borrows the names `usesOf` and `usesOfDownload` give, so what counts as a
// use of a thing is said once, and keeps them whether or not reports are on.
//
// The table is read each time, never cached, so a rolled-back transaction
// can't leave memory ahead of it.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { type Area, partsOff } from "@arroxy/contract/areas";
import type { notices } from "@arroxy/contract/codes";
import type { Feature, TipId } from "@arroxy/contract/features";
import type { Audience } from "./asks.ts";
import { localDay, type Micros, now } from "./time.ts";
import { isNewerVersion } from "./update.ts";
import { type Call, type Downloaded, type Thing, usesOf, usesOfDownload } from "./uses.ts";

type FeatureId = typeof Feature.strict.Type;
type Tip = typeof TipId.strict.Type;

/**
 * Every tip, in the order they are told: `since`, the first release that let
 * people use what it tells of, for one later than 1.0.0.  A new feature's tip takes its
 * place among the others and names its release, which makes it New to those
 * who update.  The table's is last and names none: only a window knows whether
 * it has room for the table, so this one may stand for good, and nothing may
 * wait behind it.
 */
const tips: { readonly [T in Tip]: { readonly since?: string } } = {
  file: { since: "1.2.0" },
  shortcut: {},
  part: {},
  explore: {},
  extension: { since: "1.4.1" },
  transcript: { since: "1.3.1" },
  own_folder: { since: "1.4.0" },
  said: { since: "1.4.0" },
  sound: {},
  several_links: {},
  start_time: { since: "1.2.0" },
  note: { since: "1.4.0" },
  course: { since: "1.4.0" },
  agent: {},
  change: {},
  sleep: { since: "1.2.0" },
  playlist: {},
  line: { since: "1.4.0" },
  table: {},
};
const allTips = Object.keys(tips) as ReadonlyArray<Tip>;
const isTip = (id: string): id is Tip => Object.hasOwn(tips, id);
const isFeature = (id: Tip): id is FeatureId => id !== "table" && id !== "line";
/** A tip passed over, for those after it, while there is nothing to see of what it tells. */
const toSee: { readonly [T in Tip]?: (beside: Beside) => boolean } = {
  line: (b) => b.inLine,
  extension: (b) => b.extension,
};

/** The use of a feature a mark tells of by itself. */
const ofMark = {
  file_done: "file",
  list: "playlist",
  clip: "part",
  audio_only: "sound",
  transcript: "transcript",
  explore: "explore",
  extension: "extension",
  hotkey: "shortcut",
  mcp: "agent",
  start_time: "start_time",
  sleep_when_done: "sleep",
} as const satisfies { readonly [T in Thing]?: FeatureId };
const ofMarks = (marks: ReadonlyArray<string>): ReadonlyArray<FeatureId> =>
  marks.flatMap((m) => (Object.hasOwn(ofMark, m) ? [ofMark[m as keyof typeof ofMark]] : []));

type Obj = { readonly [k: string]: unknown };

/** The features a call used: its marks', and those no mark tells of: links added together, a transcript read or searched, a folder added or made a course, and the person's own words noted at a moment, where the mark is any text's that went into a note. */
export const featuresOf = (c: Call): ReadonlyArray<FeatureId> => {
  const marks = usesOf(c);
  const p = (c.payload ?? {}) as Obj;
  const links =
    c.method === "add" && marks.includes("used") && Array.isArray(p["inputs"])
      ? (p["inputs"] as ReadonlyArray<Obj>).filter((i) => i["_tag"] === "link").length
      : 0;
  const read = (p["of"] ?? p["ref"]) as Obj | undefined;
  const results = ((c.answer ?? {}) as Obj)["results"] as ReadonlyArray<Obj> | undefined;
  // What was done to folders of the person's own.
  const folders =
    c.method === "edit" && p["dryRun"] !== true && Array.isArray(p["batch"])
      ? (p["batch"] as ReadonlyArray<Obj>).flatMap((i, n) =>
          (i["ref"] as Obj)["_tag"] === "own_folder" && results?.[n]?.["outcome"] === "changed"
            ? [(i["patch"] ?? {}) as Obj]
            : [],
        )
      : [];
  const wrote =
    marks.includes("note") &&
    (p["batch"] as ReadonlyArray<Obj>).some(
      (i) =>
        ((i["patch"] as Obj | undefined)?.["saveNote"] as Obj | undefined)?.["text"] !== undefined,
    );
  const where = (read?.["where"] ?? {}) as Obj;
  return [
    ...ofMarks(marks),
    ...(links > 1 ? (["several_links"] as const) : []),
    ...(read?.["_tag"] === "passage" ? (["transcript"] as const) : []),
    ...(folders.some((f) => f["path"] !== undefined) ? (["own_folder"] as const) : []),
    ...(folders.some((f) => (f["course"] as Obj | undefined)?.["is"] === true)
      ? (["course"] as const)
      : []),
    ...(wrote ? (["note"] as const) : []),
    ...(c.method === "find" &&
    read?.["_tag"] === "item" &&
    where["text"] !== undefined &&
    Array.isArray(where["textIn"]) &&
    where["textIn"].includes("transcript") &&
    // The window's Library counts by itself the videos that say what is searched there.
    (c.client !== "renderer" || where["textIn"].length > 1)
      ? (["said"] as const)
      : []),
  ];
};
/** The features a finished download used; one made from a finished file is a change of that file, whatever it set. */
export const featuresOfDownload = (d: Downloaded): ReadonlyArray<FeatureId> =>
  d.ofResult ? ["change"] : ofMarks(usesOfDownload(d));

/** The due tip as the queue's record carries it. */
export interface TipNotice {
  readonly id: string;
  readonly code: "tip";
  readonly params: { readonly tip: Tip; readonly fresh: boolean };
  readonly at: Micros;
  /** The feature whose page Show me opens; none for a tip of what is on no page. */
  readonly page?: FeatureId;
}
const PREFIX = "tip:";

/** What stands beside a tip on the queue's record, for a tip gives way to it. */
export interface Beside {
  /** How many downloads need the person. */
  readonly needPerson: number;
  /** The codes of the core's other notices. */
  readonly notices: ReadonlyArray<string>;
  /** Whether Downloads lists any. */
  readonly downloads: boolean;
  /** Whether any waits in line. */
  readonly inLine: boolean;
  /** Whether a browser here can be given the extension. */
  readonly extension: boolean;
}
// The notices that hold no tip back.  The update has a bar of its own and the
// asks a card.  The rest are lines a person can neither answer nor dismiss,
// which may stand for good, and would take every tip with them.  Any other
// notice holds a tip back until it is dealt with.
const apart: ReadonlySet<string> = new Set([
  "update_available",
  "update_not_downloaded",
  "feedback_ask",
  "star_ask",
  "own_tool",
  "no_tool_for_platform",
  "tool_unreachable",
  "manifest_rejected",
  "manifest_stale",
  "database_held",
] satisfies ReadonlyArray<keyof typeof notices>);

interface Row {
  readonly tip: string;
  readonly used: number;
  readonly fresh: number;
  readonly ended: number;
  readonly shown_day: string | null;
}

// How long a use waits for a database another program holds.
const NOTE_MS = 1_000;
// How soon after midnight a window left open learns of the new day's tip,
// also on a computer that slept through it.
const DAY_LOOK = "1 minute";

export const makeTips = (deps: {
  readonly sql: SqlClient.SqlClient;
  /** The running version. */
  readonly version: string;
  /** Whether tips are shown at all (the `show_tips` setting). */
  readonly on: () => boolean;
  /** The areas this core turns off, whose features it neither tells of nor names. */
  readonly off: ReadonlyArray<Area>;
  /** Called when the due tip or what was used may have changed. */
  readonly onChange: Effect.Effect<void>;
}) => {
  const { sql, version } = deps;
  const hidden = partsOff(deps.off).enums.get("TipId") ?? [];
  const order = allTips.filter((id) => !hidden.includes(id));
  const today = Effect.map(now, localDay);
  // When the tip due now was first read this start, which its notice says.
  let since: { readonly id: Tip; readonly at: Micros } | undefined;
  // The uses noted from here, so one already kept costs no write.
  const seen = new Set<FeatureId>();

  // The tip of `day`: the one shown on it until that is answered or its
  // feature used, and then none; else the first New one still open; else the
  // first of the rest never shown.  None on a new person's first day.  Only one that `may`.
  const tipOf = (day: string, may: (id: Tip) => boolean) =>
    Effect.gen(function* () {
      const [first] = yield* sql`SELECT 1 FROM tips_since WHERE first_day = ${day}`;
      if (first !== undefined) return undefined;
      const rows = new Map(
        (yield* sql<Row>`SELECT tip, used, fresh, ended, shown_day FROM tips`).map((r) => [
          r.tip,
          r,
        ]),
      );
      const open = (id: Tip) => rows.get(id)?.used !== 1 && rows.get(id)?.ended !== 1 && may(id);
      const fresh = (id: Tip) => rows.get(id)?.fresh === 1;
      const shown = [...rows.values()].find((r) => r.shown_day === day)?.tip;
      const id =
        shown !== undefined
          ? order.find((t) => t === shown && open(t))
          : (order.find((t) => open(t) && fresh(t)) ??
            order.find((t) => open(t) && (rows.get(t)?.shown_day ?? null) === null));
      return id === undefined ? undefined : { id, fresh: fresh(id) };
    });
  // For what a client says of the tips `named`, which it had from the record: one that waits for
  // something to see counts there only if named.
  const only = (named: ReadonlyArray<Tip>) => (id: Tip) =>
    toSee[id] === undefined || named.includes(id);
  const spend = (id: Tip, day: string) =>
    sql`INSERT INTO tips (tip, shown_day) VALUES (${id}, ${day})
      ON CONFLICT (tip) DO UPDATE SET shown_day = excluded.shown_day`;
  const use = (features: Iterable<FeatureId>) =>
    Effect.gen(function* () {
      let first = false;
      for (const f of new Set(features)) {
        const rows = yield* sql`INSERT INTO tips (tip, used) VALUES (${f}, 1)
          ON CONFLICT (tip) DO UPDATE SET used = 1 WHERE used = 0 RETURNING tip`;
        first ||= rows.length > 0;
      }
      if (first) yield* deps.onChange;
    });

  return {
    /**
     * Before any client asks: takes this start's version, so what a newer one
     * brought is New to a person who comes from an older, unless they used it
     * already.  A new database takes the day instead, a new person's first.
     */
    start: Effect.gen(function* () {
      const [row] = yield* sql<{ version: string | null }>`SELECT version FROM tips_since`;
      const from = row?.version ?? null;
      // One that went back a version comes from no older one when it updates again.
      if (from !== null && !isNewerVersion(version, from)) return;
      if (from === null) yield* sql`UPDATE tips_since SET first_day = ${yield* today}`;
      else
        for (const id of allTips) {
          const came = tips[id].since;
          if (came !== undefined && isNewerVersion(came, from) && !isNewerVersion(came, version))
            yield* sql`INSERT INTO tips (tip, fresh) VALUES (${id}, 1)
              ON CONFLICT (tip) DO UPDATE SET fresh = 1`;
        }
      yield* sql`UPDATE tips_since SET version = ${version}`;
    }).pipe(Effect.orDie),

    /** Tells of each new day while the core runs, since time alone changes the tip. */
    days: Effect.gen(function* () {
      let day = yield* today;
      while (true) {
        yield* Effect.sleep(DAY_LOOK);
        const next = yield* today;
        if (next === day) continue;
        day = next;
        yield* deps.onChange;
      }
    }),

    /** The tip due now, only for a person's client and only where nothing beside it goes first. */
    due: (audience: Audience, beside: Beside): Effect.Effect<ReadonlyArray<TipNotice>> =>
      audience !== "person" ||
      !deps.on() ||
      !beside.downloads ||
      beside.needPerson > 0 ||
      beside.notices.some((c) => !apart.has(c))
        ? Effect.succeed([])
        : Effect.gen(function* () {
            const at = yield* now;
            const tip = yield* tipOf(localDay(at), (id) => toSee[id]?.(beside) ?? true);
            if (tip === undefined) return [];
            if (since?.id !== tip.id) since = { id: tip.id, at };
            return [
              {
                id: `${PREFIX}${tip.id}`,
                code: "tip" as const,
                params: { tip: tip.id, fresh: tip.fresh },
                at: since.at,
                ...(isFeature(tip.id) ? { page: tip.id } : {}),
              },
            ];
          }).pipe(Effect.orDie),

    /** The features used on this computer; undefined for all but a person's client. */
    used: (audience: Audience): Effect.Effect<ReadonlyArray<FeatureId> | undefined> =>
      audience !== "person"
        ? Effect.succeed(undefined)
        : Effect.map(sql<{ tip: string }>`SELECT tip FROM tips WHERE used = 1`, (rows) =>
            order.filter(isFeature).filter((id) => rows.some((r) => r.tip === id)),
          ).pipe(Effect.orDie),

    /**
     * A person's window shows this tip, which spends the day: no other comes on
     * it, and this one goes with it unless it is New.  Any other client shows none.  Answers whether it was the
     * one due and not known as shown today.
     */
    shown: (audience: Audience, id: Tip): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (audience !== "person") return false;
        const day = yield* today;
        if ((yield* tipOf(day, only([id])))?.id !== id) return false;
        const known = yield* sql`SELECT 1 FROM tips WHERE tip = ${id} AND shown_day = ${day}`;
        if (known.length > 0) return false;
        yield* spend(id, day);
        return true;
      }).pipe(Effect.orDie),

    /**
     * A client dismissed these notices: a tip's id ends that tip for good,
     * due or not, as its two buttons do and the page that shows its feature.
     * The one due now takes its day with it, however soon the answer came.
     * Answers whether one ended, or in a dry run whether it would.
     */
    dismiss: (ids: ReadonlyArray<string>, dryRun: boolean): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const named = ids.flatMap((i) => {
          const id = i.slice(PREFIX.length);
          return i.startsWith(PREFIX) && isTip(id) ? [id] : [];
        });
        if (named.length === 0) return false;
        const ended = new Set(
          (yield* sql<{ tip: string }>`SELECT tip FROM tips WHERE ended = 1`).map((r) => r.tip),
        );
        const left = named.filter((id) => !ended.has(id));
        if (left.length === 0) return false;
        if (dryRun) return true;
        const day = yield* today;
        const due = (yield* tipOf(day, only(left)))?.id;
        if (due !== undefined && left.includes(due)) yield* spend(due, day);
        for (const id of left)
          yield* sql`INSERT INTO tips (tip, ended) VALUES (${id}, 1)
            ON CONFLICT (tip) DO UPDATE SET ended = 1`;
        yield* deps.onChange;
        return true;
      }).pipe(Effect.orDie),

    /** A call was answered.  Beside the caller, which waits for no write, and never from inside a transaction. */
    called: (c: Call): Effect.Effect<void> => {
      const fresh = featuresOf(c).filter((f) => !seen.has(f));
      if (fresh.length === 0) return Effect.void;
      for (const f of fresh) seen.add(f);
      return Effect.asVoid(
        Effect.forkDetach(
          use(fresh).pipe(
            Effect.timeout(NOTE_MS),
            // Not kept: the next use tries again.
            Effect.tapCause(() => Effect.sync(() => fresh.forEach((f) => seen.delete(f)))),
            Effect.ignoreCause,
          ),
          { startImmediately: true },
        ),
      );
    },
    /** A download finished: in the transaction that ends its task, which a failure here never breaks. */
    finished: (d: Downloaded): Effect.Effect<void> =>
      use(featuresOfDownload(d)).pipe(Effect.ignoreCause),
  };
};
export type Tips = ReturnType<typeof makeTips>;
