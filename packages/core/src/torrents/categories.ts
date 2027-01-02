// Categories of torrents: a name, and where it has them a folder and a way of sharing,
// which hold for its torrents that say nothing else.  A torrent names its category, and
// a category knows nothing of its torrents but through that.
//
// A removal ends nobody's sharing: what the category said of sharing is written into
// each of its torrents first, with a note that it came from there.  Until Arroxy's next
// start the category is only marked, so an Undo brings it back, and takes that from
// those that still have the note.

import { randomBytes } from "node:crypto";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { tidy, wordKey } from "@arroxy/contract/torrents";
import { now } from "../time.ts";
import { NotTaken, type SharingRule, type Torrents } from "./torrents.ts";

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly folder?: string;
  readonly rule?: SharingRule;
}
/** What is written to one; null: none any more. */
export interface CategoryChange {
  readonly name?: string;
  readonly folder?: string | null;
  readonly rule?: SharingRule | null;
  /** Those of its torrents that lie in its old folder go to the new one. */
  readonly move?: true;
}
/** `name_taken`: by which one.  `gone`: there is none such, or none any more. */
export type Written =
  | {
      readonly _tag: "done";
      readonly category: Category;
      /** Where `move` was asked: how many of its torrents move, and how many lie elsewhere. */
      readonly moves?: { readonly count: number; readonly stay: number };
    }
  | { readonly _tag: "name_taken"; readonly name: string }
  | { readonly _tag: "gone" };

export interface Categories {
  /** By their names. */
  readonly list: Effect.Effect<ReadonlyArray<Category>, unknown>;
  readonly get: (id: string) => Effect.Effect<Category | undefined, unknown>;
  /** The one of this id, or else of this name. */
  readonly named: (idOrName: string) => Effect.Effect<Category | undefined, unknown>;
  /** Fails with `NotTaken` where nothing is saved in its folder. */
  readonly make: (
    c: Omit<CategoryChange, "move"> & { readonly name: string },
    dryRun: boolean,
  ) => Effect.Effect<Written, unknown>;
  readonly edit: (
    id: string,
    c: CategoryChange,
    dryRun: boolean,
  ) => Effect.Effect<Written, unknown>;
  /** Its torrents stay, and are shared as they were.  Whether there was one. */
  readonly remove: (id: string, dryRun: boolean) => Effect.Effect<boolean, unknown>;
  /**
   * One that was removed since Arroxy started is back, by another name where its own was taken
   * since: the one of this id, or else the last one of this name.
   */
  readonly restore: (idOrName: string, dryRun: boolean) => Effect.Effect<Written, unknown>;
}

interface Row {
  readonly id: string;
  readonly name: string;
  readonly folder: string | null;
  readonly rule: string | null;
}
const categoryOf = (r: Row): Category => ({
  id: r.id,
  name: r.name,
  ...(r.folder === null ? {} : { folder: r.folder }),
  ...(r.rule === null ? {} : { rule: JSON.parse(r.rule) as SharingRule }),
});

/** Those that were removed go for good, as Arroxy starts and before anything reads them. */
export const dropRemoved = (sql: SqlClient.SqlClient): Effect.Effect<void, unknown> =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`UPDATE torrents SET category = NULL, lent = 0
        WHERE category IN (SELECT id FROM torrents_categories WHERE removed IS NOT NULL)`;
      yield* sql`DELETE FROM torrents_categories WHERE removed IS NOT NULL`;
    }),
  );

export const makeCategories = (deps: {
  readonly sql: SqlClient.SqlClient;
  readonly torrents: Pick<Torrents, "categoryChanged" | "move">;
  /** Whether nothing is saved in a folder (host.ts, `barred`). */
  readonly barred: (folder: string) => Effect.Effect<boolean>;
  /** A folder as it is on the drive, links followed, for telling whether two are one. */
  readonly real: (folder: string) => Effect.Effect<string>;
  readonly told: (id: string) => Effect.Effect<void>;
}): Categories => {
  const { sql, torrents } = deps;
  const all = Effect.map(
    sql<Row>`SELECT id, name, folder, rule FROM torrents_categories WHERE removed IS NULL`,
    (rows) =>
      rows
        .map(categoryOf)
        .toSorted((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
  );
  const get = (id: string) => Effect.map(all, (them) => them.find((c) => c.id === id));
  const memberOf = (id: string) =>
    Effect.map(
      sql<{ readonly id: string }>`SELECT id FROM torrents WHERE category = ${id}`,
      (rows) => rows.map((r) => r.id),
    );
  const folderIsTaken = (folder: string | null | undefined) =>
    typeof folder !== "string"
      ? Effect.void
      : Effect.flatMap(deps.barred(folder), (bar) =>
          bar ? Effect.fail(new NotTaken({ why: "barred" })) : Effect.void,
        );
  // SQLite knows upper and lower case of English letters alone, so names are told apart here.
  const namesake = (name: string, them: ReadonlyArray<Category>, but?: string) =>
    them.find((c) => c.id !== but && (wordKey(c.name) === wordKey(name) || c.id === tidy(name)));
  const ruleText = (rule: SharingRule | null | undefined) =>
    rule === undefined || rule === null ? null : JSON.stringify(rule);

  const make: Categories["make"] = (c, dryRun) =>
    Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
      yield* folderIsTaken(c.folder);
      const id = randomBytes(8).toString("hex");
      const row = {
        id,
        name: tidy(c.name),
        folder: c.folder ?? null,
        rule: ruleText(c.rule),
      };
      const done = yield* sql.withTransaction(
        Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
          const same = namesake(c.name, yield* all);
          if (same !== undefined) return { _tag: "name_taken", name: same.name };
          if (!dryRun) yield* sql`INSERT INTO torrents_categories ${sql.insert(row)}`;
          return { _tag: "done", category: categoryOf(row) };
        }),
      );
      if (done._tag === "done" && !dryRun) yield* deps.told(id);
      return done;
    });

  const edit: Categories["edit"] = (id, c, dryRun) =>
    Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
      const before = yield* get(id);
      if (before === undefined) return { _tag: "gone" };
      // The one it has may have become one since; that is no change.
      if (c.folder !== before.folder) yield* folderIsTaken(c.folder);
      const done = yield* sql.withTransaction(
        Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
          const them = yield* all;
          const now_ = them.find((x) => x.id === id);
          if (now_ === undefined) return { _tag: "gone" };
          const same = c.name === undefined ? undefined : namesake(c.name, them, id);
          if (same !== undefined) return { _tag: "name_taken", name: same.name };
          const row: Row = {
            id,
            name: c.name === undefined ? now_.name : tidy(c.name),
            folder: c.folder === undefined ? (now_.folder ?? null) : c.folder,
            rule: ruleText(c.rule === undefined ? now_.rule : c.rule),
          };
          if (!dryRun)
            yield* sql`UPDATE torrents_categories SET name = ${row.name}, folder = ${row.folder},
              rule = ${row.rule} WHERE id = ${id}`;
          return { _tag: "done", category: categoryOf(row) };
        }),
      );
      if (done._tag !== "done") return done;
      const to = done.category.folder;
      const [go, stay] =
        c.move === true && to !== undefined && to !== before.folder
          ? yield* lying(id, before.folder)
          : [[], []];
      const moves = c.move === true ? { moves: { count: go.length, stay: stay.length } } : {};
      if (dryRun) return { ...done, ...moves };
      yield* deps.told(id);
      // Each says its category's name, and is shared by its rule.
      yield* torrents.categoryChanged(yield* memberOf(id));
      for (const one of go) yield* torrents.move(one, to!);
      return { ...done, ...moves };
    });
  // Its torrents that lie in `folder`, and those the person put elsewhere.  One on its way
  // goes by where it is headed.
  const lying = (id: string, folder: string | undefined) =>
    Effect.gen(function* () {
      const was = folder === undefined ? undefined : yield* deps.real(folder);
      const rows = yield* sql<{ readonly id: string; readonly at: string }>`
        SELECT id, coalesce(moving, folder) AS at FROM torrents
        WHERE category = ${id} AND leaving IS NULL`;
      const go: Array<string> = [];
      const stay: Array<string> = [];
      for (const t of rows) ((yield* deps.real(t.at)) === was ? go : stay).push(t.id);
      return [go, stay] as const;
    });

  const remove: Categories["remove"] = (id, dryRun) =>
    Effect.gen(function* () {
      if (dryRun) return (yield* get(id)) !== undefined;
      const at = yield* now;
      const there = yield* sql.withTransaction(
        Effect.gen(function* () {
          if ((yield* get(id)) === undefined) return false;
          yield* sql`UPDATE torrents SET lent = 1,
              rule = (SELECT rule FROM torrents_categories WHERE id = ${id})
            WHERE category = ${id} AND rule IS NULL
              AND (SELECT rule FROM torrents_categories WHERE id = ${id}) IS NOT NULL`;
          yield* sql`UPDATE torrents_categories SET removed = ${at} WHERE id = ${id}`;
          return true;
        }),
      );
      if (there) {
        yield* deps.told(id);
        yield* torrents.categoryChanged(yield* memberOf(id));
      }
      return there;
    });

  const restore: Categories["restore"] = (idOrName, dryRun) =>
    Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
      const done = yield* sql.withTransaction(
        Effect.gen(function* (): Effect.fn.Return<Written, unknown> {
          const gone = yield* sql<Row>`SELECT id, name, folder, rule FROM torrents_categories
            WHERE removed IS NOT NULL ORDER BY removed DESC`;
          // No list has it any more, so a person may know it by its name alone.
          const row =
            gone.find((c) => c.id === idOrName) ??
            gone.find((c) => wordKey(c.name) === wordKey(idOrName));
          if (row === undefined) return { _tag: "gone" };
          const { id } = row;
          const them = yield* all;
          let { name } = row;
          for (let n = 2; namesake(name, them) !== undefined; n++) name = `${row.name} ${n}`;
          if (!dryRun) {
            yield* sql`UPDATE torrents_categories SET removed = NULL, name = ${name} WHERE id = ${id}`;
            yield* sql`UPDATE torrents SET rule = NULL, lent = 0 WHERE category = ${id} AND lent = 1`;
          }
          return { _tag: "done", category: categoryOf({ ...row, name }) };
        }),
      );
      if (done._tag === "done" && !dryRun) {
        yield* deps.told(done.category.id);
        yield* torrents.categoryChanged(yield* memberOf(done.category.id));
      }
      return done;
    });

  const named: Categories["named"] = (text) =>
    Effect.map(all, (them) => them.find((c) => c.id === text) ?? namesake(text, them));
  return { list: all, get, named, make, edit, remove, restore };
};
