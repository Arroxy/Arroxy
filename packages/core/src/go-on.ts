// What the person can go on with (refs.ts, `ItemWhere.goOn`), worked out from
// where each file was left (migrations/reading.ts, `play_places`).
//
// What callers rely on:
// - A line is one list's, whichever of its parts were played: the part played
//   last, where it was left midway, else the next in the list's order that has a
//   video or sound and isn't taken out; none after the last.  A season goes on
//   into the next of its show.
// - What the person only marked as played says how far they are, not what they
//   played last: it is passed over as the next part, and a list goes on from it
//   only where nothing of the list was played.
// - A thing in no list, or in a channel alone, is a line of its own: only while
//   it was left midway, and only one of 5 minutes or more, so that songs half
//   heard don't fill the lines.  One whose length nobody knows is as long as it
//   was played.
// - A play doesn't say which list it was of.  A thing in several counts in the
//   one another part of which was played last, else in the one that held it first.
// - Only what the Library shows counts.  A file not found is none to play; one on
//   a drive that isn't connected is, as its record says what it waits for, since
//   passing over it would lead on past a part the person hasn't seen.
// - It costs by what was played, never by how much the Library holds.
// - Places move no record, so no watch tells of a change here: a client asks
//   again as it shows the lines, and after a place or a `goOn` it wrote itself.

import { Effect } from "effect";
import type { SqlClient, SqlError as Sql } from "effect/sql";
import { itemKeyOf } from "./hub.ts";
import type { ItemKey } from "./library.ts";
import type { FileOwner } from "./owned.ts";
import { heldBy } from "./shown.ts";
import type { Micros } from "./time.ts";

type SqlError = Sql.SqlError;

/** The most lines `lines` gives. */
const MOST = 12;
/** How long a thing in no list lasts at least, in ms. */
const LONG = 5 * 60_000;

/** One thing to go on with. */
export interface GoesOn {
  readonly item: ItemKey;
  /** The list it goes on in, and its number there; none for a thing by itself. */
  readonly list?: ItemKey;
  readonly number?: number;
  /** What that list is a season or a section of, the outermost. */
  readonly whole?: ItemKey;
  /** Its list has nothing to go on with, and this is its first part that plays. */
  readonly first?: true;
  /** When it, or a part of its list, was last played. */
  readonly played: Micros;
}

interface Played extends ItemKey {
  readonly place: number; // its row of `play_places`
  readonly at: number | null;
  readonly played: Micros;
  readonly off: 1 | null;
  readonly there: 0 | 1;
  readonly length: number | null;
}
interface Hold extends ItemKey {
  readonly list_site: string;
  readonly list_id: string;
  readonly show: 0 | 1;
}
interface List extends ItemKey {
  readonly show: boolean;
}
/** A list, or a thing by itself, with what of it was played, the latest first. */
interface Group {
  readonly parts: Array<Played>;
  /** The list that holds the latest; none of a thing by itself. */
  readonly list?: List;
}
type Line = GoesOn & { readonly parts: ReadonlyArray<Played> };

// Of the alias `i`, whether the Library shows it.
const isShown = "i.shown IN ('entry', 'inside')";
// Of the alias `i`, whether it has a video or sound to play.
const isThere = `(EXISTS (SELECT 1 FROM library_results r WHERE r.item_site = i.site
      AND r.item_id = i.id AND r.deleted IS NULL AND r.kind IN ('video', 'audio')
      AND EXISTS (SELECT 1 FROM library_files m
        WHERE m.result = r.id AND m.output = 'media' AND m.not_found IS NULL))
    OR EXISTS (SELECT 1 FROM library_found f WHERE f.item_site = i.site
      AND f.item_id = i.id AND f.not_found IS NULL AND f.inspect <> 'failed'))`;

// Of the alias `i`, whether the person marked it as played.
const isMarked = `(EXISTS (SELECT 1 FROM library_results r JOIN play_places p ON p.result = r.id
      WHERE r.item_site = i.site AND r.item_id = i.id AND p.marked = 1)
    OR EXISTS (SELECT 1 FROM library_found f JOIN play_places p ON p.found = f.id
      WHERE f.item_site = i.site AND f.item_id = i.id AND p.marked = 1))`;

export const makeGoOn = (sql: SqlClient.SqlClient) => {
  const shown = sql.literal(isShown);
  const there = sql.literal(isThere);
  const marked = sql.literal(isMarked);

  const playedFiles = sql<Played>`
    SELECT i.site, i.id, p.id AS place, p.at, p.played, p.off, p.marked, ${there} AS there,
        (SELECT max(m.arrived ->> '$.duration') * 1000 FROM library_files m
          WHERE m.result = r.id AND m.output = 'media') AS length
      FROM play_places p CROSS JOIN library_results r ON r.id = p.result
      CROSS JOIN library_items i ON i.site = r.item_site AND i.id = r.item_id
      WHERE p.played IS NOT NULL AND r.deleted IS NULL AND ${shown}
    UNION ALL SELECT i.site, i.id, p.id, p.at, p.played, p.off, p.marked, ${there},
        (f.holds ->> '$.arrived.duration') * 1000
      FROM play_places p CROSS JOIN library_found f ON f.id = p.found
      CROSS JOIN library_items i ON i.site = f.item_site AND i.id = f.item_id
      WHERE p.played IS NOT NULL AND ${shown}
    ORDER BY marked NULLS FIRST, played DESC, place DESC`;

  // The lists that hold each of `things`, and those above them, the first to
  // hold it first.  `within`: these lists and those in them alone, whatever
  // their kind; else every list but a channel's.
  const holdsOf = (things: ReadonlyArray<ItemKey>, within: ReadonlyArray<ItemKey> | undefined) => {
    const counts =
      within === undefined
        ? sql`l.kind NOT IN ('channel', 'uploads', 'tab')`
        : sql`(l.site, l.id) IN (SELECT site, id FROM inside)`;
    const above = sql`CROSS JOIN library_holds h ON h.site = up.site AND h.id = up.id
      CROSS JOIN library_lists l ON l.site = h.list_site AND l.id = h.list_id
      CROSS JOIN library_items i ON i.site = l.site AND i.id = l.id
      WHERE ${shown} AND ${counts}`;
    const keys = (those: ReadonlyArray<ItemKey>) =>
      sql`SELECT value ->> 'site', value ->> 'id' FROM json_each(${JSON.stringify(
        those.map(({ site, id }) => ({ site, id })),
      )})`;
    return sql<Hold>`
      WITH RECURSIVE
        inside (site, id) AS (
          ${keys(within ?? [])}
          UNION SELECT h.site, h.id FROM inside u
            CROSS JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
            CROSS JOIN library_lists l ON l.site = h.site AND l.id = h.id),
        up (site, id) AS (
          ${keys(things)}
          UNION SELECT l.site, l.id FROM up ${above})
      SELECT up.site, up.id, l.site AS list_site, l.id AS list_id, l.kind = 'show' AS show
      FROM up ${above} ORDER BY h.since, l.first_listed, l.rowid`;
  };

  const numberIn = (list: ItemKey, thing: ItemKey) =>
    Effect.map(
      sql<{ readonly n: number | null }>`
        SELECT min(coalesce(place, last_position, recorded)) AS n FROM library_entries
        WHERE list_site = ${list.site} AND list_id = ${list.id}
          AND ((leads_site = ${thing.site} AND leads_id = ${thing.id})
            OR (became_site = ${thing.site} AND became_id = ${thing.id}))`,
      (rows) => rows[0]?.n ?? undefined,
    );

  // The first part of `list` after number `from` with something to play that isn't
  // marked as played, or is, `withMarked`; with
  // `into`, one of a list in it where that comes first.
  const firstAfter = (
    list: ItemKey,
    from: number,
    into: (list: List) => boolean,
    seen: Set<string>,
    withMarked = false,
  ): Effect.Effect<Omit<GoesOn, "played"> | undefined, SqlError> =>
    Effect.gen(function* () {
      for (let after = from; ;) {
        const [next] = yield* sql<
          ItemKey & { readonly n: number; readonly list: 0 | 1; readonly show: 0 | 1 }
        >`
          WITH e AS (SELECT leads_site, leads_id, became_site, became_id,
              coalesce(place, last_position, recorded) AS n FROM library_entries
            WHERE list_site = ${list.site} AND list_id = ${list.id}),
          those AS (SELECT leads_site AS site, leads_id AS id, n FROM e WHERE n > ${after}
            UNION ALL SELECT became_site, became_id, n FROM e
              WHERE n > ${after} AND became_site IS NOT NULL)
          SELECT i.site, i.id, t.n, l.id IS NOT NULL AS list, l.kind IS 'show' AS show
          FROM those t CROSS JOIN library_items i ON i.site = t.site AND i.id = t.id
          LEFT JOIN library_lists l ON l.site = i.site AND l.id = i.id
          WHERE ${shown} AND EXISTS (SELECT 1 FROM library_holds h
              WHERE h.list_site = ${list.site} AND h.list_id = ${list.id}
                AND h.site = i.site AND h.id = i.id)
            AND (l.id IS NOT NULL OR (${there} AND (${withMarked ? 1 : 0} = 1 OR NOT ${marked})))
          ORDER BY t.n LIMIT 1`;
        if (next === undefined) return undefined;
        const item = { site: next.site, id: next.id };
        if (next.list === 0)
          return { item, list: { site: list.site, id: list.id }, number: next.n };
        const key = itemKeyOf(item);
        if (into({ ...item, show: next.show === 1 }) && !seen.has(key)) {
          seen.add(key);
          const first = yield* firstAfter(item, 0, into, seen, withMarked);
          if (first !== undefined) return first;
        }
        after = next.n;
      }
    });

  // What was played, by the list or the thing it counts in, the latest first,
  // each with the line it makes, if any.
  const grouped = (within: ReadonlyArray<ItemKey> | undefined) =>
    Effect.gen(function* () {
      const played = yield* playedFiles;
      if (played.length === 0) return [];
      const above = new Map<string, Array<List>>();
      for (const h of yield* holdsOf(played, within)) {
        const key = itemKeyOf(h);
        const lists = above.get(key) ?? [];
        lists.push({ site: h.list_site, id: h.list_id, show: h.show === 1 });
        above.set(key, lists);
      }
      // Of each list, the two things of it played last.
      const latest = new Map<string, Array<{ readonly key: string; readonly nth: number }>>();
      for (const [nth, p] of played.entries())
        for (const l of above.get(itemKeyOf(p)) ?? []) {
          const its = latest.get(itemKeyOf(l)) ?? [];
          const key = itemKeyOf(p);
          if (its.length < 2 && its[0]?.key !== key) its.push({ key, nth });
          latest.set(itemKeyOf(l), its);
        }
      const listOf = (p: Played) => {
        const key = itemKeyOf(p);
        const besides = (l: List) =>
          latest.get(itemKeyOf(l))?.find((x) => x.key !== key)?.nth ?? played.length;
        return above.get(key)?.reduce((best, l) => (besides(l) < besides(best) ? l : best));
      };
      const roots = new Set(within?.map(itemKeyOf));
      const goesInto = (l: List) => within !== undefined || l.show;
      // The list whose parts go on into one another's, above `list`.
      const over = (list: List) =>
        roots.has(itemKeyOf(list)) ? undefined : above.get(itemKeyOf(list))?.find(goesInto);
      const topOf = (list: List) => {
        const seen = new Set<string>();
        let top = list;
        for (let l: List | undefined = list; l !== undefined && !seen.has(itemKeyOf(l));) {
          seen.add(itemKeyOf(l));
          top = l;
          l = over(l);
        }
        return top;
      };
      // Of a line that goes on in `at`, as the group of `list` does.
      const wholeOf = (at: ItemKey | undefined, list: List | undefined) => {
        if (at === undefined || list === undefined) return {};
        const top = topOf(list);
        return itemKeyOf(top) === itemKeyOf(at) ? {} : { whole: { site: top.site, id: top.id } };
      };
      const groups = new Map<string, Group>();
      for (const p of played) {
        const list = listOf(p);
        if (list === undefined && within !== undefined) continue;
        const key = itemKeyOf(list === undefined ? p : topOf(list));
        const group = groups.get(key) ?? { parts: [], ...(list === undefined ? {} : { list }) };
        group.parts.push(p);
        groups.set(key, group);
      }

      const lineOf = ({ parts, list }: Group) =>
        Effect.gen(function* () {
          const last = parts[0]!;
          const item = { site: last.site, id: last.id };
          const midway = last.at !== null && last.there === 1;
          if (last.off === 1) return undefined;
          if (list === undefined)
            return midway && Math.max(last.length ?? 0, last.at!) >= LONG ? { item } : undefined;
          const n = yield* numberIn(list, last);
          if (midway)
            return {
              item,
              list: { site: list.site, id: list.id },
              ...(n === undefined ? {} : { number: n }),
            };
          const seen = new Set([itemKeyOf(list)]);
          let from = n;
          for (let l: List | undefined = list; l !== undefined && from !== undefined;) {
            const next: Omit<GoesOn, "played"> | undefined = yield* firstAfter(
              l,
              from,
              // A list in one that isn't a show's is a line of its own.
              within === undefined && !l.show ? () => false : goesInto,
              seen,
            );
            if (next !== undefined) return next;
            const up: List | undefined = over(l);
            if (up === undefined || seen.has(itemKeyOf(up))) return undefined;
            seen.add(itemKeyOf(up));
            from = yield* numberIn(up, l);
            l = up;
          }
          return undefined;
        });
      return [...groups.values()].map(({ parts, list }) => ({
        parts,
        line: Effect.map(lineOf({ parts, ...(list === undefined ? {} : { list }) }), (l) =>
          l === undefined
            ? undefined
            : ({ ...l, ...wholeOf(l.list, list), played: parts[0]!.played, parts } as Line),
        ),
      }));
    });

  return {
    /** The lines, the latest played first, each thing once; `within`: of each of these lists one, its first part where it has nothing to go on with. */
    lines: (within?: ReadonlyArray<ItemKey>): Effect.Effect<ReadonlyArray<GoesOn>, SqlError> =>
      Effect.gen(function* () {
        const found = new Map<string, GoesOn>();
        for (const of of within === undefined ? [undefined] : within.map((l) => [l]))
          for (const g of yield* grouped(of)) {
            const line = yield* g.line;
            if (line === undefined) continue;
            const key = itemKeyOf(line.item);
            if ((found.get(key)?.played ?? -1) < line.played) found.set(key, line);
            if (found.size === MOST && within === undefined) break;
          }
        for (const list of within ?? []) {
          const key = itemKeyOf(list);
          const has = [...found.values()].some((l) =>
            [l.list, l.whole].some((x) => x !== undefined && itemKeyOf(x) === key),
          );
          if (has) continue;
          const first = yield* firstAfter(list, 0, () => true, new Set([key]), true);
          if (first === undefined || found.has(itemKeyOf(first.item))) continue;
          const whole = itemKeyOf(first.list!) === key ? {} : { whole: list };
          found.set(itemKeyOf(first.item), {
            ...first,
            ...whole,
            first: true,
            played: 0 as Micros,
          });
        }
        return [...found.values()].toSorted((a, b) => b.played - a.played).slice(0, MOST);
      }),

    /**
     * Takes the thing of this file off the lines, with the list it goes on in
     * or was played in, until any of that is played again.  Answers whether
     * there was anything to take off.
     */
    takeOff: (of: FileOwner, dryRun: boolean): Effect.Effect<boolean, SqlError> =>
      sql.withTransaction(
        Effect.gen(function* () {
          const [item] = yield* sql<ItemKey>`
            SELECT item_site AS site, item_id AS id FROM ${sql(
              of._tag === "result" ? "library_results" : "library_found",
            )} WHERE id = ${of.id} AND item_site IS NOT NULL`;
          if (item === undefined) return false;
          const key = itemKeyOf(item);
          const places: Array<number> = [];
          for (const g of yield* grouped(undefined)) {
            if (g.parts[0]!.off === 1) continue;
            const its =
              g.parts.some((p) => itemKeyOf(p) === key) ||
              (yield* Effect.map(g.line, (l) => l !== undefined && itemKeyOf(l.item) === key));
            if (its) places.push(...g.parts.map((p) => p.place));
          }
          if (!dryRun && places.length > 0)
            yield* sql`UPDATE play_places SET off = 1
              WHERE id IN (SELECT value FROM json_each(${JSON.stringify(places)}))`;
          return places.length > 0;
        }),
      ),

    /**
     * How much of what `list` holds was played (records.ts, `ItemRecord.progress`).
     * What can't be played, as its file is gone, counts only once it was played to
     * its end, so that a course can be finished.
     */
    progress: (
      list: ItemKey,
    ): Effect.Effect<
      { readonly played: number; readonly of: number; readonly left: number } | undefined,
      SqlError
    > =>
      Effect.map(
        sql<{
          readonly played: number;
          readonly of: number;
          readonly left: number;
          readonly begun: number;
        }>`
          WITH held AS MATERIALIZED (${heldBy(sql, [list])}),
          files AS (
            SELECT r.item_site AS site, r.item_id AS id, p.played, p.at, p.done,
                (SELECT max(m.arrived ->> '$.duration') * 1000 FROM library_files m
                  WHERE m.result = r.id AND m.output = 'media') AS length
              FROM held h CROSS JOIN library_results r ON r.item_site = h.site AND r.item_id = h.id
              LEFT JOIN play_places p ON p.result = r.id
              WHERE r.deleted IS NULL AND r.kind IN ('video', 'audio')
                AND (p.done = 1 OR EXISTS (SELECT 1 FROM library_files m
                  WHERE m.result = r.id AND m.output = 'media' AND m.not_found IS NULL))
            UNION ALL SELECT f.item_site, f.item_id, p.played, p.at, p.done,
                (f.holds ->> '$.arrived.duration') * 1000
              FROM held h CROSS JOIN library_found f ON f.item_site = h.site AND f.item_id = h.id
              LEFT JOIN play_places p ON p.found = f.id
              WHERE p.done = 1
                OR (f.not_found IS NULL AND f.inspect <> 'failed')),
          -- Of a thing with several files, as of the one played last, and done as any of them is.
          things AS (SELECT played, at, length, count(done) > 0 AS done, max(coalesce(played, 0))
            FROM files GROUP BY site, id)
          SELECT count(*) FILTER (WHERE done) AS played,
            count(*) AS "of", count(played) AS begun,
            coalesce(sum(CASE WHEN done THEN 0
              ELSE max(0, coalesce(length, 0) - coalesce(at, 0)) END), 0) AS left
          FROM things`,
        ([p]) =>
          p === undefined || p.begun === 0
            ? undefined
            : { played: p.played, of: p.of, left: Math.round(p.left) },
      ),

    /** When a file of `item` was last played, where that was left, unless at its end, and whether any was played to its end. */
    played: (
      item: ItemKey,
    ): Effect.Effect<
      { readonly at: Micros; readonly leftAt?: number; readonly done?: true } | undefined,
      SqlError
    > =>
      Effect.map(
        sql<{ readonly played: Micros; readonly at: number | null; readonly done: 0 | 1 }>`
          WITH its AS (SELECT p.played, p.at, p.done FROM library_results r JOIN play_places p ON p.result = r.id
            WHERE r.item_site = ${item.site} AND r.item_id = ${item.id}
              AND r.deleted IS NULL AND p.played IS NOT NULL
          UNION ALL SELECT p.played, p.at, p.done FROM library_found f JOIN play_places p ON p.found = f.id
            WHERE f.item_site = ${item.site} AND f.item_id = ${item.id} AND p.played IS NOT NULL)
          SELECT played, at, (SELECT count(done) FROM its) > 0 AS done FROM its
          ORDER BY played DESC LIMIT 1`,
        ([last]) =>
          last && {
            at: last.played,
            ...(last.at === null ? {} : { leftAt: last.at }),
            ...(last.done === 1 ? { done: true as const } : {}),
          },
      ),
  };
};
