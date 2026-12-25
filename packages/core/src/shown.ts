// Keeps what the Library shows and why (standing.ts has the rules): how each
// thing came, the mark of what a person took out, what each list holds, and,
// worked out from those and its results, where each item shows
// (`library_items.shown`), under which chip, its newest result and how many
// things it holds.  What is worked out is stored, so that a page of the
// Library is read by index (library-page.ts).
//
// Every write here joins its caller's transaction, works out again what it
// moved and tells clients of each item whose record changed, so no reader
// sees the two disagree, but for the lists a trash under way empties
// (`batched`).  Whoever records or removes a result says so
// (`arrived`, `settle`).
//
// A change reaches the lists above an item, and what a list holds only once
// that list enters or leaves the Library, so its cost follows the lists it
// touches, never the library's size.

import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { Chip, type Kind } from "@arroxy/contract/values";
import { itemKeyOf, itemOfKey } from "./hub.ts";
import type { ItemKey } from "./library.ts";
import type { LibraryType } from "./shipped.ts";
import { type Shown, shownOf, type Thing } from "./standing.ts";
import type { Micros } from "./time.ts";

// The chip a result is sorted under: its library type's, or, for the types
// that take anything, what its files are.
const chipOfType: { readonly [T in LibraryType]?: Chip } = {
  music: "music",
  podcasts: "podcasts",
  shows: "shows",
  films: "films",
  courses: "courses",
  manga: "books",
  books: "books",
  pictures: "pictures",
};
const chipOfKind: { readonly [K in typeof Kind.strict.Type]?: Chip } = {
  video: "videos",
  picture: "videos",
  audio: "music",
  images: "pictures",
  documents: "documents",
  subtitles: "documents",
  transcript: "documents",
};
const chipOrder = Object.fromEntries(Chip.strict.literals.map((c, n) => [c, n]));

interface Row extends ItemKey {
  readonly recorded: number;
  readonly came: string | null;
  readonly taken_out: number | null;
  readonly shown: Shown | null;
  readonly own: number;
}
interface HoldRow {
  readonly list_site: string;
  readonly list_id: string;
  readonly site: string;
  readonly id: string;
}

/** What makes a thing the person's own: they added it, acted on its file, or downloaded it again. */
export type Own = "added" | "acted_on" | "again";

/** `ItemRecord.library`, its times not yet written as text. */
export interface ShownView {
  readonly shown: Shown | "inside_taken_out";
  readonly chip: Chip;
  readonly newest: Micros;
  readonly things: number;
  readonly takenOut?: number;
  readonly removed?: number;
  readonly takenOutSince?: Micros;
}

const inLibrary = (s: Shown | null | undefined) => s === "entry" || s === "inside";

export const makeShown = (
  sql: SqlClient.SqlClient,
  // Tells clients, once committed, that an item's record changed.
  itemChanged: (item: ItemKey) => Effect.Effect<void>,
  // How many removals of a trash the lists above them are counted for at once.
  batch = 100,
) => {
  // Counts the commits that changed a hold, a mark or how a thing came, the
  // facts that decide what a trash may take.
  let version = 0;
  const factsChanged = sql.afterCommit(Effect.sync(() => void version++));

  // `keys` as a table of (site, id), for an IN.
  const among = (keys: Iterable<string>) =>
    sql`(SELECT k.value ->> 'site', k.value ->> 'id'
      FROM json_each(${JSON.stringify([...keys].map(itemOfKey))}) k)`;

  // These items and every list above them, at any depth.  An entry that
  // no probe has read has no item yet, and shows nowhere.
  const withListsAbove = (keys: Iterable<string>) =>
    sql<Row>`
      WITH RECURSIVE up (site, id) AS (
        SELECT * FROM ${among(keys)}
        UNION
        SELECT h.list_site, h.list_id FROM up
          JOIN library_holds h ON h.site = up.site AND h.id = up.id)
      SELECT i.site, i.id, i.rowid AS recorded, i.came, i.taken_out, i.shown,
        EXISTS (SELECT 1 FROM library_results r
          WHERE r.item_site = i.site AND r.item_id = i.id AND r.deleted IS NULL) AS own
      FROM up JOIN library_items i ON i.site = up.site AND i.id = up.id`;

  // Where `rows` show, which with every item come all the lists above it.
  // What they hold besides is read as stored: nothing under it changed.
  const work = (rows: ReadonlyArray<Row>) =>
    Effect.gen(function* () {
      const keys = rows.map(itemKeyOf);
      const holds = new Map<string, Set<string>>(keys.map((k) => [k, new Set()]));
      for (const h of yield* sql<HoldRow>`SELECT list_site, list_id, site, id FROM library_holds
        WHERE (site, id) IN ${among(keys)}`)
        holds.get(itemKeyOf({ site: h.list_site, id: h.list_id }))?.add(itemKeyOf(h));
      const besides = new Set(
        (yield* sql<ItemKey>`SELECT DISTINCT h.list_site AS site, h.list_id AS id
          FROM library_holds h JOIN library_items i ON i.site = h.site AND i.id = h.id
          WHERE (h.list_site, h.list_id) IN ${among(keys)}
            AND i.shown IS NOT NULL AND i.taken_out IS NULL
            AND (h.site, h.id) NOT IN ${among(keys)}`).map(itemKeyOf),
      );
      return shownOf(
        new Map(
          rows.map((r): readonly [string, Thing] => {
            const key = itemKeyOf(r);
            return [
              key,
              {
                came: r.came === null ? "held" : r.came === "unknown" ? "unknown" : "direct",
                takenOut: r.taken_out !== null,
                // One it holds outside `rows` with files counts as its own would.
                hasResult: r.own === 1 || besides.has(key),
                busy: false, // says nothing of where a thing shows
                recorded: r.recorded,
                holds: holds.get(key)!,
              },
            ];
          }),
        ),
      );
    });

  // What `settledOnce` gathered; undefined outside one.
  let gathered: Set<string> | undefined;
  const settle = (changed: Iterable<ItemKey>): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const keys = new Set([...changed].map(itemKeyOf));
      if (gathered !== undefined) {
        for (const k of keys) gathered.add(k);
        return;
      }
      const opened = new Set<string>(); // the lists whose held things are in `keys`
      let rows: ReadonlyArray<Row>;
      let shown: ReadonlyMap<string, Shown>;
      for (;;) {
        rows = yield* withListsAbove(keys);
        shown = yield* work(rows);
        const turned = rows
          .filter((r) => inLibrary(r.shown) !== inLibrary(shown.get(itemKeyOf(r))))
          .map(itemKeyOf)
          .filter((k) => !opened.has(k));
        if (turned.length === 0) break;
        for (const k of turned) opened.add(k);
        for (const h of yield* sql<ItemKey>`SELECT DISTINCT site, id FROM library_holds
          WHERE (list_site, list_id) IN ${among(turned)}`)
          keys.add(itemKeyOf(h));
      }
      // What each holds is counted once however many of its lists hold it,
      // and nothing taken out is, nor what only that holds.  A list is
      // sorted under what most of it is, and a video whose sound was saved
      // too under Videos, which comes first.
      const moved = yield* sql<ItemKey>`
        WITH RECURSIVE
          now (site, id, shown) AS (
            SELECT k.value ->> 'site', k.value ->> 'id', k.value ->> 'shown'
            FROM json_each(${JSON.stringify(
              rows.map((r) => ({ site: r.site, id: r.id, shown: shown.get(itemKeyOf(r)) ?? null })),
            )}) k),
          under (top_site, top_id, site, id) AS (
            SELECT site, id, site, id FROM now
            UNION
            SELECT u.top_site, u.top_id, h.site, h.id FROM under u
              JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
              JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL),
          has (top_site, top_id, thing, made, chip) AS (
            SELECT u.top_site, u.top_id,
              CASE WHEN u.site <> u.top_site OR u.id <> u.top_id THEN json_array(u.site, u.id) END,
              r.made,
              coalesce(${JSON.stringify(chipOfType)} ->> r.library_type,
                ${JSON.stringify(chipOfKind)} ->> r.kind, 'videos')
            FROM under u JOIN library_results r
              ON r.item_site = u.site AND r.item_id = u.id AND r.deleted IS NULL),
          counted (site, id, newest, things) AS (
            SELECT top_site, top_id, max(made), count(DISTINCT thing) FROM has
            GROUP BY top_site, top_id),
          chips (site, id, chip, nth) AS (
            SELECT top_site, top_id, chip, row_number() OVER (PARTITION BY top_site, top_id
              ORDER BY count(DISTINCT coalesce(thing, '')) DESC, ${JSON.stringify(chipOrder)} ->> chip)
            FROM has GROUP BY top_site, top_id, chip)
        UPDATE library_items
        SET shown = n.shown, newest = n.newest, things = n.things, chip = n.chip
        FROM (SELECT now.site, now.id, now.shown, c.newest, coalesce(c.things, 0) AS things, h.chip
          FROM now LEFT JOIN counted c ON c.site = now.site AND c.id = now.id
          LEFT JOIN chips h ON h.site = now.site AND h.id = now.id AND h.nth = 1) AS n
        WHERE library_items.site = n.site AND library_items.id = n.id
          AND (library_items.shown IS NOT n.shown OR library_items.newest IS NOT n.newest
            OR library_items.things <> n.things OR library_items.chip IS NOT n.chip)
        RETURNING library_items.site, library_items.id`;
      for (const item of moved) yield* itemChanged(item);
    });

  // The items of each trash under way (`batched`), and those removed whose
  // lists are still to be counted.
  const batches = new Set<ReadonlySet<string>>();
  const uncounted = new Set<string>();
  const catchUp = (items: ReadonlyArray<ItemKey>) =>
    Effect.gen(function* () {
      const waited = [...uncounted];
      yield* settle([...items, ...waited.map(itemOfKey)]);
      yield* sql.afterCommit(
        Effect.sync(() => {
          for (const k of waited) uncounted.delete(k);
        }),
      );
    });

  // An item of `library_items` with no result left and nothing it holds.
  const nothingLeft = sql`NOT EXISTS (SELECT 1 FROM library_results r
      WHERE r.item_site = library_items.site AND r.item_id = library_items.id
        AND r.deleted IS NULL)
    AND NOT EXISTS (SELECT 1 FROM library_holds h
      WHERE h.list_site = library_items.site AND h.list_id = library_items.id)`;

  // The person's write of an item's mark, which moves its revision.
  const mark = (item: ItemKey, set: Statement.Fragment, where: Statement.Fragment) =>
    Effect.gen(function* () {
      const written = yield* sql<ItemKey>`
        UPDATE library_items SET ${set}, revision = revision + 1
        WHERE site = ${item.site} AND id = ${item.id} AND ${where} RETURNING site, id`;
      if (written.length === 0) return false;
      yield* factsChanged;
      yield* itemChanged(item);
      yield* settle(written);
      return true;
    });

  // The list of `entry` holds what the entry leads to and `thing`; its own
  // entry leads to the list itself, which it never holds.
  const hold = (entry: string, thing: ItemKey | undefined, at: Micros) =>
    Effect.gen(function* () {
      const held = yield* sql<ItemKey>`
        INSERT OR IGNORE INTO library_holds (list_site, list_id, site, id, since)
        SELECT list_site, list_id, site, id, ${at} FROM (
          SELECT list_site, list_id, leads_site AS site, leads_id AS id
          FROM library_entries WHERE id = ${entry}
          UNION
          SELECT list_site, list_id, ${thing?.site ?? null}, ${thing?.id ?? null}
          FROM library_entries WHERE id = ${entry})
        WHERE site IS NOT NULL AND NOT (site = list_site AND id = list_id)
        RETURNING site, id`;
      if (held.length === 0) return;
      yield* factsChanged;
      // One without files, as each entry is when its list is first added,
      // moves nothing.
      yield* settle(
        yield* sql<ItemKey>`SELECT site, id FROM library_items
          WHERE shown IS NOT NULL AND (site, id) IN ${among(held.map(itemKeyOf))}`,
      );
    });

  return {
    /**
     * How the Library shows `item`, as its record says it (the contract's
     * `ItemRecord.library`); undefined while it has no files.
     */
    view: (item: ItemKey): Effect.Effect<ShownView | undefined, unknown> =>
      Effect.gen(function* () {
        const i = (yield* sql<{
          shown: Shown | null;
          chip: Chip;
          newest: number;
          things: number;
          taken_out: number | null;
          list: number;
        }>`SELECT shown, chip, newest, things, taken_out, EXISTS (SELECT 1 FROM library_holds h
            WHERE h.list_site = i.site AND h.list_id = i.id) AS list
          FROM library_items i WHERE site = ${item.site} AND id = ${item.id}`)[0];
        if (i === undefined || i.shown === null) return undefined;
        // What it holds, down to each thing taken out, whose own it leaves.
        const lacks =
          i.list === 0
            ? undefined
            : (yield* sql<{ out: number; removed: number }>`
                WITH RECURSIVE under (site, id) AS (
                  SELECT site, id FROM library_holds
                  WHERE list_site = ${item.site} AND list_id = ${item.id}
                  UNION
                  SELECT h.site, h.id FROM under u
                    JOIN library_items i ON i.site = u.site AND i.id = u.id AND i.taken_out IS NULL
                    JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id)
                SELECT coalesce(sum(i.shown IS NOT NULL AND i.taken_out IS NOT NULL), 0) AS out,
                  coalesce(sum(i.shown IS NULL AND EXISTS (SELECT 1 FROM library_results r
                    WHERE r.item_site = i.site AND r.item_id = i.id)), 0) AS removed
                FROM under u JOIN library_items i ON i.site = u.site AND i.id = u.id
                WHERE NOT (i.site = ${item.site} AND i.id = ${item.id})`)[0]!;
        return {
          shown: i.shown === "taken_out" && i.taken_out === null ? "inside_taken_out" : i.shown,
          chip: i.chip,
          newest: i.newest as Micros,
          things: i.things,
          ...(lacks === undefined || lacks.out === 0 ? {} : { takenOut: lacks.out }),
          ...(lacks === undefined || lacks.removed === 0 ? {} : { removed: lacks.removed }),
          ...(i.taken_out === null ? {} : { takenOutSince: i.taken_out as Micros }),
        };
      }),
    /**
     * The person got `item` itself, asked for at `at`: it is theirs from
     * now on, whatever lists hold it, and a mark set before they asked is
     * lifted, but by an action on its file, which asks for no more than
     * that.  Only for an item the library has.
     */
    own: (item: ItemKey, why: Own, at: Micros): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const lifts = sql`coalesce(taken_out <= ${why === "acted_on" ? -1 : at}, 0)`;
        // The first reason stays, with its time.
        const now = yield* sql<ItemKey>`
          UPDATE library_items SET
            came_at = CASE WHEN came IS NULL OR came = 'unknown' THEN ${at} ELSE came_at END,
            came = CASE WHEN came IS NULL OR came = 'unknown' THEN ${why} ELSE came END,
            revision = revision + ${lifts},
            taken_out = CASE WHEN NOT ${lifts} THEN taken_out END
          WHERE site = ${item.site} AND id = ${item.id}
            AND (came IS NULL OR came = 'unknown' OR ${lifts})
          RETURNING site, id`;
        for (const i of now) {
          yield* factsChanged;
          yield* itemChanged(i);
          yield* settle([i]);
        }
      }),
    /**
     * Take out of the Library: the mark on `item` itself, whose files stay,
     * as does what it holds that is the person's or another list's.  Answers
     * false for one already marked.
     */
    takeOut: (item: ItemKey, at: Micros): Effect.Effect<boolean, unknown> =>
      mark(item, sql`taken_out = ${at}`, sql`taken_out IS NULL`),
    /**
     * Put back: `item`'s own mark goes.  It may still show under Taken out,
     * in a list that is.  Answers false for one without a mark.
     */
    putBack: (item: ItemKey): Effect.Effect<boolean, unknown> =>
      mark(item, sql`taken_out = NULL`, sql`taken_out IS NOT NULL`),
    /** An add kept `entry` or was made from it: its list holds what it leads to, and `thing`, what its download turned out to be. */
    hold,
    /** `entry` turned out to be `list`, which its own list holds too. */
    became: (entry: string, list: ItemKey, at: Micros): Effect.Effect<void, unknown> =>
      Effect.andThen(
        sql`UPDATE library_entries SET became_site = ${list.site}, became_id = ${list.id}
          WHERE id = ${entry}`,
        hold(entry, list, at),
      ),
    /**
     * Files of `item` come from where nobody recorded who asked for them, as
     * from old Arroxy: how it came is unknown from now on, though a list
     * holds it, unless the person got it by itself.
     */
    unsaid: (item: ItemKey): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const now = yield* sql<ItemKey>`UPDATE library_items SET came = 'unknown'
          WHERE site = ${item.site} AND id = ${item.id} AND came IS NULL RETURNING site, id`;
        if (now.length === 0) return;
        yield* factsChanged;
        yield* settle(now);
      }),
    /**
     * A result of `item` was removed.  With none left and nothing it holds,
     * its mark is lifted, so what brings it back shows.  How it came stands
     * until `forget`, since a download of it may go on.  It decides nothing
     * for another thing's trash, so `version` stands, as with `forget`.
     */
    removed: (item: ItemKey): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const lifted = yield* sql`
          UPDATE library_items SET revision = revision + 1, taken_out = NULL
          WHERE site = ${item.site} AND id = ${item.id} AND taken_out IS NOT NULL
            AND ${nothingLeft} RETURNING site`;
        if (lifted.length > 0) yield* itemChanged(item);
        const key = itemKeyOf(item);
        if (![...batches].some((b) => b.has(key))) return yield* settle([item]);
        const gone = yield* sql`
          UPDATE library_items SET shown = NULL, newest = NULL, things = 0, chip = NULL
          WHERE site = ${item.site} AND id = ${item.id} AND shown IS NOT NULL
            AND ${nothingLeft} RETURNING site`;
        if (gone.length > 0) yield* itemChanged(item);
        uncounted.add(key);
        if (uncounted.size >= batch) yield* catchUp([]);
      }),
    /**
     * Runs `trash`, which removes results of `items` one by one.  Meanwhile
     * the lists above them are counted once for every `batch` removals, since
     * each count reads all that a list holds, and whoever ends the trash
     * calls `catchUp`.
     */
    batched: <A>(
      items: ReadonlySet<string>,
      trash: Effect.Effect<A, unknown>,
    ): Effect.Effect<A, unknown> =>
      Effect.suspend(() => {
        batches.add(items);
        return Effect.ensuring(
          trash,
          Effect.sync(() => void batches.delete(items)),
        );
      }),
    /**
     * Counts what the removals of a trash left uncounted, and `items`: all
     * that the trash reached, since after a crash nothing else says which.
     */
    catchUp,
    /** Has the next start work out every item again (`settleDue`). */
    markDue: sql`UPDATE library_standing SET due = 1`,
    /**
     * Forgets how these came, of which nothing is left and no download goes
     * on, as the caller asked in this transaction: what brings one back says
     * that anew.
     */
    forget: (items: ReadonlyArray<ItemKey>): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const forgotten = yield* sql<ItemKey>`
          UPDATE library_items SET came = NULL, came_at = NULL
          WHERE (site, id) IN ${among(items.map(itemKeyOf))} AND came IS NOT NULL
            AND ${nothingLeft} RETURNING site, id`;
        for (const i of forgotten) yield* itemChanged(i);
      }),
    /**
     * A result of `item` was recorded.  One that nobody said they got and no
     * list holds came some way nobody recorded: unknown.
     */
    arrived: (item: ItemKey): Effect.Effect<void, unknown> =>
      Effect.andThen(
        sql`UPDATE library_items SET came = 'unknown'
          WHERE site = ${item.site} AND id = ${item.id} AND came IS NULL AND NOT EXISTS (
            SELECT 1 FROM library_holds h WHERE h.site = library_items.site AND h.id = library_items.id)`,
        settle([item]),
      ),
    /** Changes whenever a hold, a mark or how a thing came does, but by `removed` and `forget`. */
    version: () => version,
    /**
     * What a trash leaves without a reason ends: these holds, and the mark
     * and origin of the things it left nothing of, but the origin of one
     * that is still `theirs`.
     */
    letGo: (
      holds: ReadonlyArray<{ readonly list: ItemKey; readonly thing: ItemKey }>,
      forgotten: ReadonlyArray<{ readonly item: ItemKey; readonly theirs: boolean }>,
    ): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        if (holds.length === 0 && forgotten.length === 0) return;
        yield* sql`DELETE FROM library_holds WHERE (list_site, list_id, site, id) IN (
          SELECT k.value ->> '$.list.site', k.value ->> '$.list.id',
            k.value ->> '$.thing.site', k.value ->> '$.thing.id'
          FROM json_each(${JSON.stringify(holds)}) k)`;
        yield* sql`
          UPDATE library_items SET revision = revision + (taken_out IS NOT NULL), taken_out = NULL,
            came = CASE WHEN f.theirs THEN came END, came_at = CASE WHEN f.theirs THEN came_at END
          FROM (SELECT k.value ->> '$.item.site' AS site, k.value ->> '$.item.id' AS id,
              k.value ->> 'theirs' AS theirs
            FROM json_each(${JSON.stringify(forgotten)}) k) AS f
          WHERE library_items.site = f.site AND library_items.id = f.id`;
        yield* factsChanged;
        for (const f of forgotten) yield* itemChanged(f.item);
        yield* settle([
          ...holds.flatMap((h) => [h.list, h.thing]),
          ...forgotten.map((f) => f.item),
        ]);
      }),
    /** Works out again where the items of `changed` show, and every other item that this moves, after a change to what they are worked out from. */
    settle,
    /**
     * Runs `writes`, a transaction's body that writes many of these, and
     * works out what they moved once, at its end: each alone counts again
     * all that the lists above it hold.
     */
    settledOnce: <A>(writes: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> =>
      Effect.suspend(() => {
        if (gathered !== undefined) return writes;
        gathered = new Set();
        const all = gathered;
        return writes.pipe(
          Effect.ensuring(Effect.sync(() => void (gathered = undefined))),
          Effect.tap(() => settle([...all].map(itemOfKey))),
        );
      }),
    /**
     * Works out every item once when a migration left that due; before the
     * core serves anyone, since `settle` reads what is stored.
     */
    settleDue: sql.withTransaction(
      Effect.gen(function* () {
        const due = yield* sql`SELECT 1 FROM library_standing WHERE due = 1`;
        if (due.length === 0) return;
        yield* settle(yield* sql<ItemKey>`SELECT site, id FROM library_items`);
        yield* sql`UPDATE library_standing SET due = 0`;
      }),
    ),
  };
};
