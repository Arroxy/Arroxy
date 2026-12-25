// Where items show, as stored (shown.ts), against the rules read over the
// whole library: what `settle` leaves alone must be what didn't change.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { openDatabase } from "../src/db.ts";
import { itemKeyOf } from "../src/hub.ts";
import { makeShown } from "../src/shown.ts";
import { shownOf, type Thing } from "../src/standing.ts";

const S = "fixture";
const database = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-shown-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  return db._tag === "open" ? db.sql : yield* Effect.die(db.failure);
});

interface Item {
  readonly id: string;
  readonly came: string | null;
  readonly taken_out: number | null;
  readonly shown: string | null;
  readonly newest: number | null;
  readonly things: number;
}
// What is stored, and what the rules say of the same rows read whole.
const storedAndTrue = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const items = yield* sql<Item>`SELECT id, came, taken_out, shown, newest, things
      FROM library_items ORDER BY rowid`;
    const holds = yield* sql<{
      list_id: string;
      id: string;
    }>`SELECT list_id, id FROM library_holds`;
    const made = new Map(
      (yield* sql<{ item_id: string; made: number }>`SELECT item_id, max(made) AS made
        FROM library_results WHERE deleted IS NULL GROUP BY item_id`).map((r) => [
        r.item_id,
        r.made,
      ]),
    );
    const things = new Map<string, Thing>(
      items.map((i, recorded) => [
        i.id,
        {
          came: i.came === null ? "held" : i.came === "unknown" ? "unknown" : "direct",
          takenOut: i.taken_out !== null,
          hasResult: made.has(i.id),
          busy: false,
          recorded,
          holds: new Set(holds.filter((h) => h.list_id === i.id).map((h) => h.id)),
        },
      ]),
    );
    const shown = shownOf(things);
    return {
      stored: items.map(({ id, shown, newest, things }) => ({ id, shown, newest, things })),
      true: items.map(({ id }) => {
        const under = new Set([id]);
        for (const k of under)
          for (const h of things.get(k)!.holds) if (!things.get(h)!.takenOut) under.add(h);
        const times = [...under].flatMap((k) => made.get(k) ?? []);
        return {
          id,
          shown: shown.get(id) ?? null,
          newest: times.length === 0 ? null : Math.max(...times),
          things: [...under].filter((k) => k !== id && made.has(k)).length,
        };
      }),
    };
  });

it.effect("after any change, each item is stored as the whole library's rules say", () =>
  Effect.gen(function* () {
    const sql = yield* database;
    const shown = makeShown(sql, () => Effect.void);
    // A seeded generator (a linear congruential one), so a failure repeats.
    let seed = 20261224;
    const pick = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let round = 0; round < 12; round++) {
      yield* sql`DELETE FROM library_holds`;
      yield* sql`DELETE FROM library_results`;
      yield* sql`DELETE FROM library_lists`;
      yield* sql`DELETE FROM library_items`;
      const lists = 2 + pick(4);
      const n = lists + 3 + pick(5);
      for (let i = 0; i < n; i++) {
        yield* sql`INSERT INTO library_items (site, id, link) VALUES (${S}, ${String(i)}, '')`;
        if (i < lists)
          yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
            VALUES (${S}, ${String(i)}, 'playlist', 0, 0, 1)`;
      }
      for (let act = 1; act <= 40; act++) {
        const x = String(pick(n));
        const list = String(pick(lists));
        const change = [
          sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
              made, volume, stem)
            VALUES (${`${round}-${act}`}, ${S}, ${x}, 'video', 0, 'General', ${act}, 'v', 's')`,
          sql`UPDATE library_results SET deleted = ${1000} WHERE item_id = ${x}`,
          sql`INSERT OR IGNORE INTO library_holds (list_site, list_id, site, id, since)
            SELECT ${S}, ${list}, ${S}, ${x}, 1 WHERE ${list} <> ${x}`,
          sql`DELETE FROM library_holds WHERE list_id = ${list} AND id = ${x}`,
          sql`UPDATE library_items SET taken_out = ${act} WHERE id = ${x}`,
          sql`UPDATE library_items SET taken_out = NULL WHERE id = ${x}`,
          sql`UPDATE library_items SET came = 'added', came_at = ${act} WHERE id = ${x}`,
          sql`UPDATE library_items SET came = NULL, came_at = NULL WHERE id = ${x}`,
        ][pick(8)]!;
        const items = [
          { site: S, id: x },
          { site: S, id: list },
        ];
        // Alone, and as a page of a long list writes many at once.
        const writes = Effect.andThen(change, shown.settle(items));
        yield* sql.withTransaction(act % 2 === 0 ? writes : shown.settledOnce(writes));
        const now = yield* storedAndTrue(sql);
        expect(now.stored, `round ${round}, act ${act}`).toEqual(now.true);
      }
    }
  }),
);

it.effect("a trash's removals, counted a few at once, leave each list with what it holds", () =>
  Effect.gen(function* () {
    const sql = yield* database;
    const shown = makeShown(sql, () => Effect.void, 3);
    // A holds B and the first five; B holds the rest.
    const held = Array.from({ length: 10 }, (_, i) => String(i));
    const holds = [["A", "B"], ...held.map((id, i) => [i < 5 ? "A" : "B", id] as const)] as const;
    for (const id of ["A", "B", ...held])
      yield* sql`INSERT INTO library_items (site, id, link) VALUES (${S}, ${id}, '')`;
    for (const id of ["A", "B"])
      yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
        VALUES (${S}, ${id}, 'playlist', 0, 0, 1)`;
    for (const [list, id] of holds)
      yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
        VALUES (${S}, ${list!}, ${S}, ${id!}, 1)`;
    for (const [made, id] of held.entries())
      yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
          made, volume, stem)
        VALUES (${id}, ${S}, ${id}, 'video', 0, 'General', ${made + 1}, 'v', 's')`;
    yield* shown.settle(held.map((id) => ({ site: S, id })));
    const before = yield* storedAndTrue(sql);
    expect(before.stored).toEqual(before.true);
    const gone = ["9", "0", "8", "1", "7"];
    yield* shown.batched(
      new Set(gone.map((id) => itemKeyOf({ site: S, id }))),
      Effect.forEach(gone, (id) =>
        sql.withTransaction(
          Effect.andThen(
            sql`UPDATE library_results SET deleted = 100 WHERE id = ${id}`,
            shown.removed({ site: S, id }),
          ),
        ),
      ),
    );
    yield* sql.withTransaction(shown.catchUp([]));
    const after = yield* storedAndTrue(sql);
    expect(after.stored).toEqual(after.true);
  }),
);

it.effect("the first start after the update works out every item, and later ones none", () =>
  Effect.gen(function* () {
    const sql = yield* database;
    const shown = makeShown(sql, () => Effect.void);
    yield* sql`INSERT INTO library_items (site, id, link, came) VALUES (${S}, 'V', '', 'unknown')`;
    yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
        made, volume, stem) VALUES ('r', ${S}, 'V', 'video', 0, 'General', 5, 'v', 's')`;
    const stored = sql`SELECT shown, newest FROM library_items`;
    yield* shown.settleDue;
    expect(yield* stored).toEqual([{ shown: "entry", newest: 5 }]);
    yield* sql`UPDATE library_items SET shown = NULL`;
    yield* shown.settleDue;
    expect(yield* stored).toEqual([{ shown: null, newest: 5 }]);
  }),
);
