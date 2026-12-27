// Pages, sets and counts of the library's items (refs.ts, `ItemWhere`),
// read in SQL.  A page of what the Library shows, by when, newest or oldest
// first, reads only its own rows, by the index on `library_items` (`shown`,
// `newest`), however large the library is.  An order by name or by size, a
// search by text, and a filter by the state of files, which only a look at
// their drives tells, read every row the other filters leave.

import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import type { ItemGroupKey, ItemWhere as ItemWhereSchema } from "@arroxy/contract/refs";
import { compareNames } from "@arroxy/contract/order";
import { catalogOf, type ItemKey } from "./library.ts";
import { itemKeyOf } from "./hub.ts";
import { meant, nameHolds } from "./ids.ts";
import { fromRfc3339 } from "./time.ts";
import { itemTranscribed } from "./transcripts.ts";

export type ItemWhere = typeof ItemWhereSchema.strict.Type;
const itemSorts = ["newest", "largest", "name", "relevance"] as const;
export type ItemSort = (typeof itemSorts)[number];
export const isItemSort = (s: unknown): s is ItemSort =>
  (itemSorts as ReadonlyArray<unknown>).includes(s);
/**
 * `recorded`: in the order the library first recorded them.  `newest`: by
 * their newest file, newest first.  `largest`: by the size of their files,
 * a list's of all it holds, as its record gives it (`ItemRecord.library`).
 * `name`: by title, or its id without one, as `compareNames` has it.
 * `relevance`: those whose name holds the text, then those whose transcript
 * says it, then those whose description does, the best first in each; `newest`
 * where no text is asked for; it moves as transcripts are recorded, so a page
 * after one may repeat or skip a thing.  `reverse` turns the last four around; those without files come last by
 * when and by size either way, and those alike have the newest first.
 */
export type ItemOrder = { readonly by: "recorded" | ItemSort; readonly reverse?: boolean };
/** An item's place in its set's order, which a page token names, the order's name first. */
export type ItemPlace = ReadonlyArray<number | string>;

type GroupKey = typeof ItemGroupKey.strict.Type;
const groupKeys = ["shown", "chip", "site", "isList", "gone"] as const;
export type ItemKeyGroup = (typeof groupKeys)[number] & GroupKey;
/** Whether items are counted by `k` yet. */
export const isItemGroupKey = (k: unknown): k is ItemKeyGroup =>
  (groupKeys as ReadonlyArray<unknown>).includes(k);

interface Row extends ItemKey {
  readonly rowid: number;
  readonly newest: number | null;
}

// Whether one stands first in an order by name or size: what comes last, then
// what it goes by, turned around by `back`, then the newest, then the one
// recorded last.
const comparePlaces = (p: ItemPlace, q: ItemPlace, back: 1 | -1): number =>
  Number(p[0]) - Number(q[0]) ||
  (typeof p[1] === "string" ? compareNames(p[1], String(q[1])) : Number(p[1]) - Number(q[1])) *
    back ||
  Number(p[2]) - Number(q[2]) ||
  Number(p[3]) - Number(q[3]);

export const makeLibraryPage = (
  sql: SqlClient.SqlClient,
  // The sites that words name: a key, a name or a host.
  siteKeys: (words: ReadonlyArray<string>) => ReadonlySet<string>,
  // The states of each item's files, by `itemKeyOf`, one per kind it has;
  // none for an item without any.
  statesOf: (
    items: ReadonlyArray<ItemKey>,
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<string>>, unknown>,
  // The items a transcript or a description of whose files says `text`, by
  // `itemKeyOf`, each with its place among them: which of the two, then how well.
  itemsSaying: (
    text: string,
    places: ReadonlyArray<"transcript" | "description">,
  ) => Effect.Effect<ReadonlyMap<string, readonly [number, number]>, unknown>,
) => {
  const listed = (xs: Iterable<unknown>) =>
    sql`(SELECT value FROM json_each(${JSON.stringify([...xs])}))`;
  const isList = sql`EXISTS (SELECT 1 FROM library_lists l WHERE l.site = i.site AND l.id = i.id)`;
  // Where it shows, in the contract's words: an item under Taken out is
  // marked itself, or in a list that is.
  const shownAs = sql`(CASE WHEN i.shown = 'taken_out' AND i.taken_out IS NULL
    THEN 'inside_taken_out' ELSE i.shown END)`;
  const shownIs = (s: string) =>
    s === "taken_out"
      ? sql`(i.shown = 'taken_out' AND i.taken_out IS NOT NULL)`
      : s === "inside_taken_out"
        ? sql`(i.shown = 'taken_out' AND i.taken_out IS NULL)`
        : sql`i.shown = ${s}`;
  const yes = (cond: Statement.Fragment, is: boolean) => (is ? cond : sql`NOT ${cond}`);

  const narrowed = (w: ItemWhere): ReadonlyArray<Statement.Fragment> => [
    sql`1 = 1`,
    ...(w.ids === undefined
      ? []
      : [
          sql`(i.site, i.id) IN (SELECT k.value ->> 'site', k.value ->> 'id'
            FROM json_each(${JSON.stringify(w.ids)}) k)`,
        ]),
    ...(w.shown === undefined
      ? []
      : [w.shown.length === 0 ? sql`0 = 1` : sql.or(w.shown.map(shownIs))]),
    ...(w.chip === undefined ? [] : [sql`i.chip IN ${listed(w.chip)}`]),
    ...(w.newest?.after === undefined ? [] : [sql`i.newest >= ${fromRfc3339(w.newest.after)}`]),
    ...(w.newest?.before === undefined ? [] : [sql`i.newest < ${fromRfc3339(w.newest.before)}`]),
    ...(w.site === undefined ? [] : [sql`i.site IN ${listed(siteKeys(w.site))}`]),
    ...(w.isList === undefined ? [] : [yes(isList, w.isList)]),
    ...(w.gone === undefined ? [] : [yes(sql`(i.gone IS NOT NULL)`, w.gone)]),
    ...(w.following === undefined
      ? []
      : [
          yes(
            sql`EXISTS (SELECT 1 FROM library_following f WHERE f.site = i.site AND f.id = i.id)`,
            w.following,
          ),
        ]),
    ...(w.transcript === undefined
      ? []
      : [
          w.transcript.length === 0
            ? sql`0 = 1`
            : sql.or(w.transcript.map((t) => sql`(${sql.literal(itemTranscribed(t === "kept"))})`)),
        ]),
    ...(w.kind === undefined
      ? []
      : [
          sql`(EXISTS (SELECT 1 FROM library_results r WHERE r.item_site = i.site
            AND r.item_id = i.id AND r.part_copy = 0 AND r.kind IN ${listed(w.kind)})
            OR EXISTS (SELECT 1 FROM library_found_files f WHERE f.item_site = i.site
              AND f.item_id = i.id AND f.kind IN ${listed(w.kind)}))`,
        ]),
    ...(w.inFolder === undefined
      ? []
      : [
          sql`EXISTS (SELECT 1 FROM library_found_files f WHERE f.item_site = i.site
            AND f.item_id = i.id AND f.folder IN ${listed(w.inFolder)})`,
        ]),
    ...Object.entries(w.catalog ?? {}).map(
      ([field, value]) => sql`EXISTS (SELECT 1 FROM library_item_catalog c
        WHERE c.site = i.site AND c.id = i.id AND c.field = ${field} AND c.value = ${value as string})`,
    ),
  ];

  // The rows SQL narrowed that hold the text where it is looked for, each with
  // its place by `relevance`, and are in a state asked for: by name, the text
  // in an item's catalog fields that are text and its files' names,
  // or its id or link meant by it (`meant`), ignoring case as JavaScript folds
  // it, which SQLite's `lower` does for ASCII alone.
  const exactly = (w: ItemWhere, conds: ReadonlyArray<Statement.Fragment>) =>
    w.text === undefined && w.result === undefined
      ? Effect.succeed(undefined)
      : Effect.gen(function* () {
          const text = w.text?.toLowerCase();
          const { textIn = ["name"] } = w;
          const beyond = textIn.filter((x) => x !== "name");
          const said =
            w.text === undefined || beyond.length === 0
              ? undefined
              : yield* itemsSaying(w.text, beyond);
          const rows = yield* sql<
            Row & { readonly link: string; readonly catalog: string; readonly files: string | null }
          >`
            SELECT i.rowid, i.site, i.id, i.newest, i.link, i.catalog,
              ${
                text === undefined
                  ? sql`NULL`
                  : sql`(SELECT json_group_array(path) FROM (
                      SELECT f.path FROM library_results r JOIN library_files f ON f.result = r.id
                      WHERE r.item_site = i.site AND r.item_id = i.id AND r.deleted IS NULL
                      UNION ALL SELECT f.path FROM library_found_files f
                      WHERE f.item_site = i.site AND f.item_id = i.id))`
              } AS files
            FROM library_items i WHERE ${sql.and(conds)}`;
          const holds = (r: (typeof rows)[number]) => {
            if (text === undefined) return true;
            const names = (JSON.parse(r.files ?? "[]") as ReadonlyArray<string>).map((p) =>
              p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1),
            );
            const catalog = catalogOf(r.catalog);
            // One without a title is shown by its id.
            const shown = typeof catalog["title"] === "string" ? [] : [r.id];
            return (
              meant(text, [r.id, r.link]) ||
              names.some((n) => nameHolds(text, n, r.id)) ||
              [...shown, ...Object.values(catalog).flat()].some(
                (h) => typeof h === "string" && h.toLowerCase().includes(text),
              )
            );
          };
          const those = rows.flatMap((r) => {
            const place =
              textIn.includes("name") && holds(r) ? ([0, 0] as const) : said?.get(itemKeyOf(r));
            return place === undefined && text !== undefined
              ? []
              : [{ ...r, place: place ?? [0, 0] }];
          });
          if (w.result === undefined) return those;
          const states = yield* statesOf(those);
          return those.filter((r) =>
            (states.get(itemKeyOf(r)) ?? ["none"]).some((s) => w.result!.includes(s as never)),
          );
        });
  // Each item's size of `conds`, as `filesHeld` (library.ts) adds up one's:
  // its own files that are where they were, and those of all it holds, taken
  // out things aside, a thing in two of its lists once.
  const sizes = (conds: ReadonlyArray<Statement.Fragment>) => sql<{ rowid: number; size: number }>`
    WITH RECURSIVE
      own (site, id, size) AS MATERIALIZED (
        SELECT item_site, item_id, sum(size) FROM (
          SELECT r.item_site, r.item_id, f.size FROM library_results r
            JOIN library_files f ON f.result = r.id
          WHERE r.deleted IS NULL AND f.not_found IS NULL
          UNION ALL SELECT item_site, item_id, size FROM library_found_files
          WHERE item_site IS NOT NULL AND not_found IS NULL)
        GROUP BY item_site, item_id),
      under (top, site, id) AS (
        SELECT i.rowid, i.site, i.id FROM library_items i WHERE ${sql.and(conds)}
        UNION
        SELECT u.top, h.site, h.id FROM under u
          JOIN library_holds h ON h.list_site = u.site AND h.list_id = u.id
          JOIN library_items i ON i.site = h.site AND i.id = h.id AND i.taken_out IS NULL)
    SELECT u.top AS rowid, sum(o.size) AS size FROM under u
      JOIN own o ON o.site = u.site AND o.id = u.id
    GROUP BY u.top`;
  // Every item of `conds` with its place by name or size.
  const placed = (conds: ReadonlyArray<Statement.Fragment>, by: "largest" | "name", back: 1 | -1) =>
    Effect.gen(function* () {
      const rows = yield* sql<Row & { readonly title: string | null }>`
        SELECT i.rowid, i.site, i.id, i.newest,
          CASE json_type(i.catalog, '$.title') WHEN 'text' THEN i.catalog ->> 'title' END AS title
        FROM library_items i WHERE ${sql.and(conds)}`;
      const size =
        by === "name"
          ? undefined
          : new Map((yield* sizes(conds)).map((r) => [r.rowid, r.size] as const));
      return rows
        .map((r) => {
          const n = size?.get(r.rowid);
          const last = by === "largest" && n === undefined ? 1 : 0;
          const what = by === "name" ? (r.title ?? r.id) : -(n ?? 0);
          return { r, at: [last, what, -(r.newest ?? 0), -r.rowid] as const };
        })
        .sort((a, b) => comparePlaces(a.at, b.at, back));
    });
  // The set of `w` as conditions of SQL alone.
  const condsOf = (w: ItemWhere) =>
    Effect.gen(function* () {
      const conds = narrowed(w);
      const exact = yield* exactly(w, conds);
      return exact === undefined ? conds : [sql`i.rowid IN ${listed(exact.map((r) => r.rowid))}`];
    });

  return {
    /** The items `w` names, in the order they were first recorded. */
    keys: (w: ItemWhere): Effect.Effect<ReadonlyArray<ItemKey>, unknown> =>
      Effect.gen(function* () {
        const conds = yield* condsOf(w);
        return yield* sql<ItemKey>`
          SELECT i.site, i.id FROM library_items i WHERE ${sql.and(conds)} ORDER BY i.rowid`;
      }),

    /**
     * Up to `limit` items of `w` after `from`; the first page also says how
     * many the set holds.  `after`: the place the next page starts from when
     * only the first so many of these are taken; undefined where none follow.
     * `not_a_page` for a place of another order.
     */
    page: (w: ItemWhere, order: ItemOrder, from: ItemPlace | undefined, limit: number) =>
      Effect.gen(function* () {
        const { reverse = false } = order;
        const by = order.by === "relevance" && w.text === undefined ? "newest" : order.by;
        const name = reverse ? `-${by}` : by;
        const back = reverse ? -1 : 1;
        const at = from?.slice(1);
        if (
          from !== undefined &&
          (from[0] !== name ||
            !at!.every((x, n) => typeof x === (by === "name" && n === 1 ? "string" : "number")) ||
            at!.length !== (by === "recorded" ? 1 : by === "newest" ? 3 : 4))
        )
          return "not_a_page" as const;
        const pageOf = (rows: ReadonlyArray<ItemKey>, place: (n: number) => ItemPlace) => ({
          keys: rows.slice(0, limit).map(({ site, id }): ItemKey => ({ site, id })),
          after: (taken: number): ItemPlace | undefined =>
            taken > 0 && taken < rows.length ? [name, ...place(taken - 1)] : undefined,
        });
        if (by === "largest" || by === "name" || by === "relevance") {
          const all =
            by === "relevance"
              ? (yield* exactly(w, narrowed(w)))!
                  .map((r) => ({ r, at: [...r.place, -(r.newest ?? 0), -r.rowid] as const }))
                  .sort((a, b) => comparePlaces(a.at, b.at, back))
              : yield* placed(yield* condsOf(w), by, back);
          const start =
            at === undefined ? 0 : all.findIndex((x) => comparePlaces(x.at, at, back) > 0);
          const rest = start < 0 ? [] : all.slice(start, start + limit + 1);
          return {
            ...pageOf(
              rest.map((x) => x.r),
              (n) => rest[n]!.at,
            ),
            ...(from === undefined ? { total: all.length } : {}),
          };
        }
        const conds = yield* condsOf(w);
        // Every item shown somewhere has a newest file, so the index orders
        // those; any other set may hold some without, which come last.
        const some = w.shown === undefined;
        const none = some ? sql`(i.newest IS NULL)` : sql`0`;
        const newest = some ? sql`coalesce(i.newest, 0)` : sql`i.newest`;
        const beyond = (x: Statement.Fragment) =>
          reverse ? sql`(${newest}, i.rowid) > ${x}` : sql`(${newest}, i.rowid) < ${x}`;
        const rows = yield* sql<Row>`
          SELECT i.rowid, i.site, i.id, i.newest FROM library_items i
          WHERE ${sql.and([
            ...conds,
            ...(at === undefined
              ? []
              : by === "recorded"
                ? [sql`i.rowid > ${at[0]!}`]
                : some
                  ? [
                      sql`(${none} > ${at[0]!} OR (${none} = ${at[0]!}
                        AND ${beyond(sql`(${at[1]!}, ${at[2]!})`)}))`,
                    ]
                  : [beyond(sql`(${at[1]!}, ${at[2]!})`)]),
          ])}
          ORDER BY ${
            by === "recorded"
              ? sql`i.rowid`
              : sql`${some ? sql`${none}, ` : sql``}${newest} ${reverse ? sql`ASC` : sql`DESC`}, i.rowid ${reverse ? sql`ASC` : sql`DESC`}`
          }
          LIMIT ${Number.isFinite(limit) ? limit + 1 : -1}`;
        return {
          ...pageOf(rows, (n) => {
            const r = rows[n]!;
            return by === "recorded"
              ? [r.rowid]
              : [r.newest === null ? 1 : 0, r.newest ?? 0, r.rowid];
          }),
          ...(from !== undefined
            ? {}
            : {
                total: (yield* sql<{ n: number }>`
                  SELECT count(*) AS n FROM library_items i WHERE ${sql.and(conds)}`)[0]!.n,
              }),
        };
      }),

    /**
     * The items of `w` counted by `by`'s keys, the largest group first,
     * each with `w` narrowed to it.  An item that lacks a key's value, such
     * as one without files under `shown`, is in no group.
     */
    groups: (w: ItemWhere, by: ReadonlyArray<ItemKeyGroup>) =>
      Effect.gen(function* () {
        const conds = yield* condsOf(w);
        const column = {
          shown: shownAs,
          chip: sql`i.chip`,
          site: sql`i.site`,
          isList,
          gone: sql`(i.gone IS NOT NULL)`,
        };
        const rows = yield* sql<{ key: string; n: number }>`
          SELECT json_array(${sql.csv(by.map((k) => column[k]))}) AS key, count(*) AS n
          FROM library_items i WHERE ${sql.and(conds)} GROUP BY key ORDER BY n DESC, key`;
        return rows.flatMap((r) => {
          const values = JSON.parse(r.key) as ReadonlyArray<string | number | null>;
          if (values.includes(null)) return [];
          const key = Object.fromEntries(
            by.map((k, n) => [k, k === "isList" || k === "gone" ? values[n] === 1 : values[n]]),
          );
          return [
            {
              key,
              count: r.n,
              where: {
                ...w,
                ...Object.fromEntries(
                  Object.entries(key).map(([k, v]) => [k, typeof v === "boolean" ? v : [v]]),
                ),
              } as ItemWhere,
            },
          ];
        });
      }),
  };
};
