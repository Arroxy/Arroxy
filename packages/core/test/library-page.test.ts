// The Library's pages in each order a client may ask for (library-page.ts),
// over rows written as the library keeps them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";
import { type ItemOrder, type ItemPlace, makeLibraryPage } from "../src/library-page.ts";

const S = "fixture";
const opened = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-page-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  return db._tag === "open" ? db : yield* Effect.die(db.failure);
});

it.effect(
  "the Library read page by page gives each thing once, by name with numbers by their value and by size with a list by all it holds, and turned around keeps those without files last",
  () =>
    Effect.gen(function* () {
      const { sql } = yield* opened;
      // Two of one size and one name, but for case, have the newest first.
      const things = [
        { id: "ten", title: "Part 10", newest: 1, size: 40 },
        { id: "two", title: "Part 2", newest: 2, size: 10 },
        { id: "album", title: "Dusk", newest: 5 },
        { id: "one", title: "dusk", newest: 4, size: 10 },
        { id: "bare", title: "Zebra", newest: null },
      ];
      for (const t of things) {
        yield* sql`INSERT INTO library_items (site, id, link, catalog, newest)
          VALUES (${S}, ${t.id}, '', ${JSON.stringify({ title: t.title })}, ${t.newest})`;
        if (t.size === undefined) continue;
        yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
            made, volume, stem)
          VALUES (${t.id}, ${S}, ${t.id}, 'video', 0, 'General', 1, 'v', 's')`;
        yield* sql`INSERT INTO library_files (result, output, part, volume, path, size, mtime, hash)
          VALUES (${t.id}, 'media', '', 'v', ${`${t.id}.mp4`}, ${t.size}, 1, '')`;
      }
      yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
        VALUES (${S}, 'album', 'playlist', 0, 0, 1)`;
      for (const id of ["one", "ten"])
        yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
          VALUES (${S}, 'album', ${S}, ${id}, 1)`;
      const { page } = makeLibraryPage(
        sql,
        () => new Set(),
        () => Effect.succeed(new Map()),
        () => Effect.succeed(new Map()),
      );
      const read = (by: ItemOrder["by"], reverse = false) =>
        Effect.gen(function* () {
          const ids: Array<string> = [];
          let from: ItemPlace | undefined;
          do {
            const got = yield* page({}, { by, reverse }, from, 2);
            if (got === "not_a_page") return yield* Effect.die(got);
            ids.push(...got.keys.map((k) => k.id));
            from = got.after(got.keys.length);
          } while (from !== undefined);
          return ids;
        });
      expect(yield* read("newest")).toEqual(["album", "one", "two", "ten", "bare"]);
      expect(yield* read("newest", true)).toEqual(["ten", "two", "one", "album", "bare"]);
      expect(yield* read("largest")).toEqual(["album", "ten", "one", "two", "bare"]);
      expect(yield* read("largest", true)).toEqual(["one", "two", "ten", "album", "bare"]);
      expect(yield* read("name")).toEqual(["album", "one", "two", "ten", "bare"]);
      expect(yield* read("name", true)).toEqual(["bare", "ten", "two", "album", "one"]);
      const first = yield* page({}, { by: "name" }, undefined, 2);
      if (first === "not_a_page") return yield* Effect.die(first);
      expect(yield* page({}, { by: "largest" }, first.after(2), 2)).toBe("not_a_page");
    }),
);

it.effect(
  "a few letters find a thing by its title, never by the letters of its link or its site's id, in its file's name either, which four or more find it by",
  () =>
    Effect.gen(function* () {
      const { sql } = yield* opened;
      for (const [id, title] of [
        ["xCatQ7rZ", "Dusk"],
        ["b81", "Cats"],
        ["harbour-1", undefined],
      ] as const)
        yield* sql`INSERT INTO library_items (site, id, link, catalog, newest)
          VALUES (${S}, ${id}, ${`https://fixture.test/w/${id}`}, ${JSON.stringify({ title })}, 1)`;
      // A file's name holds the id too, as Arroxy names one by itself.
      yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
          made, volume, stem)
        VALUES ('r', ${S}, 'xCatQ7rZ', 'video', 0, 'General', 1, 'v', 's')`;
      yield* sql`INSERT INTO library_files (result, output, part, volume, path, size, mtime, hash)
        VALUES ('r', 'media', '', 'v', 'Mine/Evening [xCatQ7rZ].mp4', 1, 1, '')`;
      const { keys } = makeLibraryPage(
        sql,
        () => new Set(),
        () => Effect.succeed(new Map()),
        () => Effect.succeed(new Map()),
      );
      const found = (text: string) => Effect.map(keys({ text }), (ks) => ks.map((k) => k.id));
      expect(yield* found("cat")).toEqual(["b81"]);
      expect(yield* found("eve")).toEqual(["xCatQ7rZ"]);
      expect(yield* found("catq")).toEqual(["xCatQ7rZ"]);
      expect(yield* found("Evening [xCatQ7rZ].mp4")).toEqual(["xCatQ7rZ"]);
      expect(yield* found("fixture.test/w/x")).toEqual(["xCatQ7rZ"]);
      expect(yield* found("b81")).toEqual(["b81"]);
      // One without a title shows its id in its place.
      expect(yield* found("har")).toEqual(["harbour-1"]);
    }),
);
