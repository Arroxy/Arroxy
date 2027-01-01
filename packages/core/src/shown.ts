// Keeps what the Library shows and why (standing.ts has the rules): how each
// thing came, the mark of what a person took out, what each list holds, and,
// worked out from those and its results, where each item shows
// (`library_items.shown`), under which chip, its newest result and how many
// things it holds.  What is worked out is stored, so that a page of the
// Library is read by index (library-page.ts).
//
// Every write here joins its caller's transaction, works out again where
// what it moved shows, and tells clients of each item whose record changed.
// Whoever records or removes a result says so (`arrived`, `settle`).
//
// A change reaches the lists above an item, and what a list holds only once
// that list enters or leaves the Library, so its cost follows the lists it
// touches, never the library's size.  Only a list's chip, newest result and
// number of things take reading all it holds.  So a write leaves those due
// (`library_items.due`), and whoever reads them has them worked out first
// (`countDue`): a playlist of thousands costs each of its downloads nothing
// more, and is counted once however many ended since.  One that enters or
// leaves the Library is counted at once.

import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import { Chip, type Kind } from "@arroxy/contract/values";
import { itemKeyOf, itemOfKey } from "./hub.ts";
import type { ItemKey } from "./library.ts";
import { landsAlone, type LibraryType } from "./shipped.ts";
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
  files: "files",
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
  readonly list: number; // it holds something
  readonly newest: number | null;
}
interface HoldRow {
  readonly list_site: string;
  readonly list_id: string;
  readonly site: string;
  readonly id: string;
}

/**
 * What makes a thing the person's own: they added it, acted on its file, or
 * downloaded it again.  Acting on a file counts when it makes another file, or
 * when a choice or profile set on that finished thing itself asks for its file
 * to be made otherwise.  What does neither, such as Embed now for subtitles
 * that came late, Get subtitles, a transcript or a look-up of a song's lyrics, says nothing
 * about keeping the thing, so doing it to a whole playlist leaves the
 * playlist's trash whole.
 */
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

/**
 * What `lists` hold, nested lists included, as rows of a `site` and an `id`.
 * What a person took out of a list is no more of it: a thing taken out is left
 * out, with what only that holds.  Whether `lists` themselves were taken out
 * says nothing of what they hold.  `all`: with what was taken out.
 */
export const heldBy = (sql: SqlClient.SqlClient, lists: ReadonlyArray<ItemKey>, all = false) => {
  const still = all
    ? sql``
    : sql`CROSS JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL`;
  return sql`WITH RECURSIVE held (site, id) AS (
      SELECT h.site, h.id FROM json_each(${JSON.stringify(lists)}) k
        CROSS JOIN library_holds h ON h.list_site = k.value ->> 'site'
          AND h.list_id = k.value ->> 'id' ${still}
      UNION SELECT h.site, h.id FROM held u
        CROSS JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id ${still})
    SELECT site, id FROM held`;
};

const inLibrary = (s: Shown | null | undefined) => s === "entry" || s === "inside";

export const makeShown = (
  sql: SqlClient.SqlClient,
  // Tells clients, once committed, that an item's record changed.
  itemChanged: (item: ItemKey) => Effect.Effect<void>,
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
      SELECT i.site, i.id, i.rowid AS recorded, i.came, i.taken_out, i.shown, i.newest,
        EXISTS (SELECT 1 FROM library_has r
          WHERE r.item_site = i.site AND r.item_id = i.id) AS own,
        EXISTS (SELECT 1 FROM library_holds h
          WHERE h.list_site = i.site AND h.list_id = i.id) AS list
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
        (yield* sql<ItemKey>`SELECT l.site, l.id FROM library_items l
          WHERE (l.site, l.id) IN ${among(keys)} AND EXISTS (
            SELECT 1 FROM library_holds h JOIN library_items i ON i.site = h.site AND i.id = h.id
            WHERE h.list_site = l.site AND h.list_id = l.id
              AND i.shown IS NOT NULL AND i.taken_out IS NULL
              AND (h.site, h.id) NOT IN ${among(keys)})`).map(itemKeyOf),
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

  // Where the items of `keys` show, and every other item that this moves.
  const placed = (keys: Set<string>) =>
    Effect.gen(function* () {
      const opened = new Set<string>(); // the lists whose held things are in `keys`
      for (;;) {
        const rows = yield* withListsAbove(keys);
        const shown = yield* work(rows);
        const turned = rows
          .filter((r) => inLibrary(r.shown) !== inLibrary(shown.get(itemKeyOf(r))))
          .map(itemKeyOf)
          .filter((k) => !opened.has(k));
        if (turned.length === 0)
          return rows.map((r) => ({ ...r, shown: shown.get(itemKeyOf(r)) ?? null }));
        for (const k of turned) opened.add(k);
        for (const h of yield* sql<ItemKey>`SELECT DISTINCT site, id FROM library_holds
          WHERE (list_site, list_id) IN ${among(turned)}`)
          keys.add(itemKeyOf(h));
      }
    });
  const asTable = (rows: ReadonlyArray<Row>) => sql`
    SELECT k.value ->> 'site' AS site, k.value ->> 'id' AS id, k.value ->> 'shown' AS shown
    FROM json_each(${JSON.stringify(rows.map(({ site, id, shown }) => ({ site, id, shown })))}) k`;

  // Stores where `rows` show, with what each holds counted.  A thing counts
  // once however many of its lists hold it, and nothing taken out does, nor
  // what only that holds.  A list is sorted under what most of it is, and a
  // video whose sound was saved too under Videos, which comes first.
  const count = (rows: ReadonlyArray<Row>) =>
    rows.length === 0
      ? Effect.succeed([])
      : sql<ItemKey>`
        WITH RECURSIVE
          now (site, id, shown) AS (${asTable(rows)}),
          under (top_site, top_id, site, id) AS (
            SELECT site, id, site, id FROM now
            UNION
            SELECT u.top_site, u.top_id, h.site, h.id FROM under u
              JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
              JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL),
          has (top_site, top_id, thing, at, chip) AS (
            SELECT u.top_site, u.top_id,
              CASE WHEN u.site <> u.top_site OR u.id <> u.top_id THEN json_array(u.site, u.id) END,
              r.at,
              coalesce(${JSON.stringify(chipOfType)} ->> r.library_type,
                ${JSON.stringify(chipOfKind)} ->> r.kind, 'videos')
            FROM under u JOIN library_has r ON r.item_site = u.site AND r.item_id = u.id),
          counted (site, id, newest, things) AS (
            SELECT top_site, top_id, max(at), count(DISTINCT thing) FROM has
            GROUP BY top_site, top_id),
          chips (site, id, chip, nth) AS (
            SELECT top_site, top_id, chip, row_number() OVER (PARTITION BY top_site, top_id
              ORDER BY count(DISTINCT coalesce(thing, '')) DESC, ${JSON.stringify(chipOrder)} ->> chip)
            FROM has GROUP BY top_site, top_id, chip)
        UPDATE library_items
        SET shown = n.shown, newest = n.newest, things = n.things, chip = n.chip, due = 0
        FROM (SELECT now.site, now.id, now.shown, c.newest, coalesce(c.things, 0) AS things,
            -- A list made of the person's own folder is a course, whatever its files are.
            CASE WHEN h.chip IS NOT NULL AND EXISTS (SELECT 1 FROM library_lists l
              WHERE l.site = now.site AND l.id = now.id AND l.site = 'folder')
              THEN 'courses' ELSE h.chip END AS chip
          FROM now LEFT JOIN counted c ON c.site = now.site AND c.id = now.id
          LEFT JOIN chips h ON h.site = now.site AND h.id = now.id AND h.nth = 1) AS n
        WHERE library_items.site = n.site AND library_items.id = n.id
          AND (library_items.shown IS NOT n.shown OR library_items.newest IS NOT n.newest
            OR library_items.things <> n.things OR library_items.chip IS NOT n.chip
            OR library_items.due = 1)
        RETURNING library_items.site, library_items.id`;

  // How often a list was left due, and how many of those are counted.
  let left = 0;
  let counted = 0;
  // Stores where `lists` show; the rest is due.  Answers those whose record
  // this changed: one already due was told of, and is counted before a read.
  const leaveDue = (lists: ReadonlyArray<Row>) =>
    Effect.suspend(() => {
      if (lists.length === 0) return Effect.succeed([]);
      left++;
      return sql<ItemKey>`
        UPDATE library_items SET shown = n.shown, due = 1 FROM (${asTable(lists)}) AS n
        WHERE library_items.site = n.site AND library_items.id = n.id
          AND (library_items.due = 0 OR library_items.shown IS NOT n.shown)
        RETURNING library_items.site, library_items.id`;
    });
  const countAll = sql.withTransaction(
    Effect.gen(function* () {
      const until = left;
      const due = yield* sql<ItemKey>`SELECT site, id FROM library_items WHERE due = 1`;
      if (due.length > 0) yield* count(yield* placed(new Set(due.map(itemKeyOf))));
      yield* sql.afterCommit(Effect.sync(() => void (counted = until)));
    }),
  );
  const countDue = Effect.suspend(() => (left === counted ? Effect.void : countAll));

  // What `settledOnce` gathered; undefined outside one.
  let gathered: Set<string> | undefined;
  const settle = (changed: Iterable<ItemKey>): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const keys = new Set([...changed].map(itemKeyOf));
      if (gathered !== undefined) {
        for (const k of keys) gathered.add(k);
        return;
      }
      const rows = yield* placed(keys);
      // One that enters or leaves the Library is counted now, so that each
      // one shown has a chip and a newest file.
      const later = (r: Row) => r.list === 1 && r.newest !== null && r.shown !== null;
      const moved = [
        ...(yield* count(rows.filter((r) => !later(r)))),
        ...(yield* leaveDue(rows.filter(later))),
      ];
      for (const item of moved) yield* itemChanged(item);
    });

  // An item of `library_items` with no file left and nothing it holds.
  const noFiles = sql`NOT EXISTS (SELECT 1 FROM library_has r
      WHERE r.item_site = library_items.site AND r.item_id = library_items.id)`;
  const nothingLeft = sql`${noFiles}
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

  const own = (item: ItemKey, why: Own, at: Micros): Effect.Effect<void, unknown> =>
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
    });

  // The list of `entry` holds what the entry leads to and `thing`; its own
  // entry leads to the list itself, which it never holds.  A search holds
  // nothing: what it found is the person's own, whatever areas are off, since
  // what the Library keeps has to be right once they are on.
  const hold = (
    entry: string,
    thing: ItemKey | undefined,
    at: Micros,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const from = (yield* sql<ItemKey & { kind: string }>`
        SELECT l.kind, e.leads_site AS site, e.leads_id AS id FROM library_entries e
          JOIN library_lists l ON l.site = e.list_site AND l.id = e.list_id
        WHERE e.id = ${entry}`)[0];
      if (from !== undefined && landsAlone(from.kind)) {
        yield* own({ site: from.site, id: from.id }, "added", at);
        if (thing !== undefined) yield* own(thing, "added", at);
        return;
      }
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
      // One that never had files, as each entry is when its list is first
      // added, moves nothing.
      yield* settle(
        yield* sql<ItemKey>`SELECT site, id FROM library_items i
          WHERE (site, id) IN ${among(held.map(itemKeyOf))}
            AND (shown IS NOT NULL OR EXISTS (SELECT 1 FROM library_results r
              WHERE r.item_site = i.site AND r.item_id = i.id))`,
      );
    });

  /**
   * How the Library shows `item`, as its record says it (the contract's
   * `ItemRecord.library`); undefined while it has no files.
   */
  const view = (item: ItemKey): Effect.Effect<ShownView | undefined, unknown> =>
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
    });

  return {
    view,
    /** Whether the person got `item` itself, as `own` records it. */
    isOwn: (item: ItemKey): Effect.Effect<boolean, unknown> =>
      Effect.map(
        sql`SELECT 1 FROM library_items WHERE site = ${item.site} AND id = ${item.id}
          AND came IS NOT NULL AND came <> 'unknown'`,
        (rows) => rows.length > 0,
      ),
    /** `item` and the lists it holds, at any depth, none under one taken out. */
    heldLists: (item: ItemKey): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      sql<ItemKey>`
        WITH RECURSIVE under (site, id) AS (
          SELECT ${item.site}, ${item.id}
          UNION
          SELECT l.site, l.id FROM under u
            JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
            JOIN library_lists l ON l.site = h.site AND l.id = h.id
            JOIN library_items i ON i.site = l.site AND i.id = l.id AND i.taken_out IS NULL)
        SELECT site, id FROM under`,
    /** What a person took out of these lists, with what only that holds (`heldBy`). */
    takenOutOf: (lists: ReadonlyArray<ItemKey>): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      sql<ItemKey>`SELECT * FROM (${heldBy(sql, lists, true)})
        EXCEPT SELECT * FROM (${heldBy(sql, lists)})`,
    /** `item` and each list above it, at any depth, whether it holds or only names what is under it. */
    listsAbove: (item: ItemKey): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      sql<ItemKey>`
        WITH RECURSIVE up (site, id) AS (
          SELECT ${item.site}, ${item.id}
          UNION SELECT h.list_site, h.list_id FROM up
            JOIN library_holds h ON h.site = up.site AND h.id = up.id
          UNION SELECT e.list_site, e.list_id FROM up
            JOIN library_entries e ON e.leads_site = up.site AND e.leads_id = up.id)
        SELECT site, id FROM up`,
    /**
     * The person got `item` itself, asked for at `at`: it is theirs from
     * now on, whatever lists hold it, and a mark set before they asked is
     * lifted, but by an action on its file, which asks for no more than
     * that.  Only for an item the library has.
     */
    own,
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
    /**
     * An add asked for at `at` kept `entry` or was made from it: its list
     * holds what it leads to, and `thing`, what its download turned out to
     * be.  Where the list's entries land as if each was added alone
     * (shipped.ts, `landsAlone`), as a search's do, it holds neither: each is
     * the person's, as `own` records it.
     */
    hold,
    /** `list`, made of a folder of the person's own, holds these things and no other. */
    holdsOnly: (
      list: ItemKey,
      things: ReadonlyArray<ItemKey>,
      at: Micros,
    ): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        const these = among(things.map(itemKeyOf));
        const gone = yield* sql<ItemKey>`DELETE FROM library_holds
          WHERE list_site = ${list.site} AND list_id = ${list.id} AND (site, id) NOT IN ${these}
          RETURNING site, id`;
        const came = yield* sql<ItemKey>`
          INSERT OR IGNORE INTO library_holds (list_site, list_id, site, id, since)
          SELECT ${list.site}, ${list.id}, k.value ->> 'site', k.value ->> 'id', ${at}
          FROM json_each(${JSON.stringify(things.map(({ site, id }) => ({ site, id })))}) k
          WHERE true RETURNING site, id`;
        if (gone.length + came.length === 0) return;
        yield* factsChanged;
        yield* itemChanged(list);
        yield* settle([list, ...gone, ...came]);
      }),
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
        yield* settle([item]);
      }),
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
          UPDATE library_items SET
            -- A file in the person's own folder keeps the thing, so its mark too.
            revision = revision + (taken_out IS NOT NULL AND ${noFiles}),
            taken_out = CASE WHEN NOT ${noFiles} THEN taken_out END,
            came = CASE WHEN f.theirs THEN came END, came_at = CASE WHEN f.theirs THEN came_at END
          FROM (SELECT k.value ->> '$.item.site' AS site, k.value ->> '$.item.id' AS id,
              k.value ->> 'theirs' AS theirs
            FROM json_each(${JSON.stringify(forgotten)}) k) AS f
          WHERE library_items.site = f.site AND library_items.id = f.id`;
        yield* factsChanged;
        const told = [...holds.map((h) => h.list), ...forgotten.map((f) => f.item)];
        for (const k of new Set(told.map(itemKeyOf))) yield* itemChanged(itemOfKey(k));
        yield* settle([
          ...holds.flatMap((h) => [h.list, h.thing]),
          ...forgotten.map((f) => f.item),
        ]);
      }),
    /** Works out again where the items of `changed` show, and every other item that this moves, after a change to what they are worked out from. */
    settle,
    /**
     * Runs `writes`, a transaction's body that writes many of these, and
     * works out what they moved once, at its end.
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
     * Works out what is due, before a read of items, outside its snapshot.
     * At a start, before the core serves anyone, it is `countAll`: what the
     * last run left due, and every item after the migration that brought
     * this, since `settle` reads what is stored.
     */
    countDue,
    countAll,
  };
};
