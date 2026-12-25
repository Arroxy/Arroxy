// Pages, sets and counts of the library's items (refs.ts, `ItemWhere`),
// read in SQL.  A page of what the Library shows, newest first, reads only
// its own rows, by the index on `library_items` (`shown`, `newest`), however
// large the library is.  A search by text, and a filter by the state of
// files, which only a look at their drives tells, read every row the other
// filters leave.

import { Effect } from "effect";
import type { SqlClient, Statement } from "effect/sql";
import type { ItemGroupKey, ItemWhere as ItemWhereSchema } from "@arroxy/contract/refs";
import type { ItemKey } from "./library.ts";
import { itemKeyOf } from "./hub.ts";
import { fromRfc3339 } from "./time.ts";

export type ItemWhere = typeof ItemWhereSchema.strict.Type;
/** `recorded`: in the order the library first recorded them.  `newest`: by their newest file, newest first, those without files last. */
export type ItemOrder = "recorded" | "newest";
/** An item's place in its set's order, which a page token names: `[rowid]`, or `[-newest, -rowid]`. */
export type ItemPlace = ReadonlyArray<number>;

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

export const makeLibraryPage = (
  sql: SqlClient.SqlClient,
  // The sites that words name: a key, a name or a host.
  siteKeys: (words: ReadonlyArray<string>) => ReadonlySet<string>,
  // The states of each item's files, by `itemKeyOf`, one per kind it has;
  // none for an item without any.
  statesOf: (
    items: ReadonlyArray<ItemKey>,
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<string>>, unknown>,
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
    ...(w.kind === undefined
      ? []
      : [
          sql`EXISTS (SELECT 1 FROM library_results r WHERE r.item_site = i.site
            AND r.item_id = i.id AND r.part_copy = 0 AND r.kind IN ${listed(w.kind)})`,
        ]),
    ...Object.entries(w.catalog ?? {}).map(
      ([field, value]) => sql`EXISTS (SELECT 1 FROM library_item_catalog c
        WHERE c.site = i.site AND c.id = i.id AND c.field = ${field} AND c.value = ${value as string})`,
    ),
  ];

  // The rows SQL narrowed that hold the text and are in a state asked for:
  // the text in an item's id, link, catalog fields that are text, and its
  // files' names, ignoring case as JavaScript folds it, which SQLite's
  // `lower` does for ASCII alone.
  const exactly = (w: ItemWhere, conds: ReadonlyArray<Statement.Fragment>) =>
    w.text === undefined && w.result === undefined
      ? Effect.succeed(undefined)
      : Effect.gen(function* () {
          const text = w.text?.toLowerCase();
          const rows = yield* sql<
            Row & { readonly link: string; readonly catalog: string; readonly files: string | null }
          >`
            SELECT i.rowid, i.site, i.id, i.newest, i.link, i.catalog,
              ${
                text === undefined
                  ? sql`NULL`
                  : sql`(SELECT json_group_array(f.path) FROM library_results r
                      JOIN library_files f ON f.result = r.id
                      WHERE r.item_site = i.site AND r.item_id = i.id AND r.deleted IS NULL)`
              } AS files
            FROM library_items i WHERE ${sql.and(conds)}`;
          const holds = (r: (typeof rows)[number]) => {
            if (text === undefined) return true;
            const catalog = JSON.parse(r.catalog) as { readonly [k: string]: unknown };
            const names = (JSON.parse(r.files ?? "[]") as ReadonlyArray<string>).map((p) =>
              p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1),
            );
            return [r.id, r.link, ...Object.values(catalog).flat(), ...names].some(
              (h) => typeof h === "string" && h.toLowerCase().includes(text),
            );
          };
          const said = rows.filter(holds);
          if (w.result === undefined) return said;
          const states = yield* statesOf(said);
          return said.filter((r) =>
            (states.get(itemKeyOf(r)) ?? ["none"]).some((s) => w.result!.includes(s as never)),
          );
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
        if (from !== undefined && from.length !== (order === "newest" ? 2 : 1))
          return "not_a_page" as const;
        const conds = yield* condsOf(w);
        // Every item shown somewhere has a newest file, so the index orders
        // those; any other set may hold some without.
        const newest = w.shown === undefined ? sql`coalesce(i.newest, 0)` : sql`i.newest`;
        const rows = yield* sql<Row>`
          SELECT i.rowid, i.site, i.id, i.newest FROM library_items i
          WHERE ${sql.and([
            ...conds,
            ...(from === undefined
              ? []
              : order === "newest"
                ? [sql`(${newest}, i.rowid) < (${-from[0]!}, ${-from[1]!})`]
                : [sql`i.rowid > ${from[0]!}`]),
          ])}
          ORDER BY ${order === "newest" ? sql`${newest} DESC, i.rowid DESC` : sql`i.rowid`}
          LIMIT ${Number.isFinite(limit) ? limit + 1 : -1}`;
        const shown = rows.slice(0, limit);
        const place = (r: Row): ItemPlace =>
          order === "newest" ? [-(r.newest ?? 0), -r.rowid] : [r.rowid];
        return {
          keys: shown.map(({ site, id }): ItemKey => ({ site, id })),
          after: (taken: number) =>
            taken > 0 && taken < rows.length ? place(rows[taken - 1]!) : undefined,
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
