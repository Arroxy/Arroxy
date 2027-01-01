// The Library's pages in each order a client may ask for (library-page.ts),
// over rows written as the library keeps them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";
import {
  type ItemOrder,
  type ItemPlace,
  type ItemWhere,
  makeLibraryPage,
} from "../src/library-page.ts";

const S = "fixture";
type Rest = { readonly [filter: string]: unknown };
const opened = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-page-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  return db._tag === "open" ? db : yield* Effect.die(db.failure);
});

it.effect(
  "the Library read page by page gives each thing once, by name with numbers by their value and by size with a list by all it holds, a list's things by their numbers in it, and turned around keeps those without files last",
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
      // Its second came to it under another id, as a song does that a video became.
      for (const [place, leads, became] of [
        [1, "ten", null],
        [2, "clip", "one"],
      ] as const)
        yield* sql`INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id,
            became_site, became_id, is_list, recorded, place, first_listed)
          VALUES (${leads}, ${S}, 'album', ${S}, ${leads}, ${became && S}, ${became}, 0, ${3 - place}, ${place}, 1)`;
      const { page } = makeLibraryPage(
        sql,
        () => new Set(),
        () => Effect.succeed(new Map()),
        () => Effect.succeed(new Map()),
      );
      const read = (by: ItemOrder["by"], reverse = false, of: ItemWhere = {}, most = 2) =>
        Effect.gen(function* () {
          const ids: Array<string> = [];
          let from: ItemPlace | undefined;
          do {
            const got = yield* page(of, { by, reverse }, from, most);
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
      const album = { list: [{ site: S, id: "album" }] } as unknown as ItemWhere;
      expect(yield* read("newest", false, album, 1)).toEqual(["one", "ten"]);
      expect(yield* read("listed", false, album, 1)).toEqual(["ten", "one"]);
      // What a list in a list holds comes in that list's place, and so where the entry came to it under another id.
      yield* sql`INSERT INTO library_items (site, id, link) VALUES (${S}, 'box', '')`;
      yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
        VALUES (${S}, 'box', 'show', 0, 0, 1)`;
      for (const [n, id, became] of [
        [1, "two", null],
        [2, "link", "album"],
        [3, "bare", null],
      ] as const)
        yield* sql`INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id,
            became_site, became_id, is_list, recorded, last_position, first_listed)
          VALUES (${`box ${id}`}, ${S}, 'box', ${S}, ${id}, ${became && S}, ${became},
            ${became === null ? 0 : 1}, ${n}, ${n}, 1)`;
      for (const id of ["two", "ten", "one", "bare"])
        yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
          VALUES (${S}, 'box', ${S}, ${id}, 1)`;
      const box = { list: [{ site: S, id: "box" }] } as unknown as ItemWhere;
      expect(yield* read("listed", false, box, 1)).toEqual(["two", "ten", "one", "bare"]);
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

it.effect(
  "the Library's lists are found and counted as playlists, albums and channels, and a list is with a transcript once anything in it, or in a list of it, has one",
  () =>
    Effect.gen(function* () {
      const { sql } = yield* opened;
      const thing = (id: string, kind: string) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO library_items (site, id, link, shown, chip, newest)
            VALUES (${S}, ${id}, '', 'entry', 'videos', 1)`;
          if (kind !== "")
            yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy,
                library_type, made, volume, stem)
              VALUES (${id}, ${S}, ${id}, ${kind}, 0, 'General', 1, 'v', 's')`;
        });
      yield* thing("said", "video");
      yield* thing("mute", "video");
      yield* thing("paper", "documents");
      yield* sql`INSERT INTO library_transcripts
          (result, source, in_spoken_language, made_by, made, current, text, times)
        VALUES ('said', 'uploaded', 1, '{}', 1, 1, 'x', x'')`;
      const lists = {
        mix: ["mix", "mute"],
        made: ["playlist", "said", "mute"],
        record: ["album", "paper"],
        uploads: ["uploads", "mute"],
        channel: ["channel", "made"],
      };
      for (const [id, [kind]] of Object.entries(lists)) {
        yield* thing(id, "");
        yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
          VALUES (${S}, ${id}, ${kind!}, 0, 0, 1)`;
      }
      for (const [id, [, ...held]] of Object.entries(lists))
        for (const h of held)
          yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
            VALUES (${S}, ${id}, ${S}, ${h}, 1)`;
      const { groups, keys, transcribed } = makeLibraryPage(
        sql,
        () => new Set(),
        () => Effect.succeed(new Map()),
        () => Effect.succeed(new Map()),
      );
      const ids = (where: Parameters<typeof keys>[0]) =>
        Effect.map(keys(where), (ks) => ks.map((k) => k.id).toSorted());
      expect(yield* ids({ listGroup: ["playlist"] })).toEqual(["made", "mix"]);
      expect(yield* ids({ listGroup: ["channel", "album"] })).toEqual([
        "channel",
        "record",
        "uploads",
      ]);
      expect(yield* ids({ transcriptWithin: ["kept"] })).toEqual(["channel", "made", "said"]);
      expect(yield* ids({ transcriptWithin: ["none"] })).toEqual(["mix", "mute", "uploads"]);
      const counted = (by: "listGroup" | "transcriptWithin") =>
        Effect.map(groups({}, [by]), (gs) =>
          Object.fromEntries(gs.map((g) => [g.key[by], g.count])),
        );
      expect(yield* counted("listGroup")).toEqual({ playlist: 2, channel: 2, album: 1 });
      expect(yield* counted("transcriptWithin")).toEqual({ kept: 3, none: 3 });
      // Of the things themselves, a document counted neither way.
      expect(yield* transcribed({})).toEqual({ kept: 1, none: 1 });
      expect(yield* transcribed({ transcript: ["none"] })).toEqual({ kept: 0, none: 1 });
    }).pipe(Effect.scoped),
);

it.effect(
  "what a person took out of a list is no more of it, whose texts are neither counted nor asked for with the rest, unless things taken out are asked for; a list taken out itself still holds the rest",
  () =>
    Effect.gen(function* () {
      const { sql } = yield* opened;
      const course = ["first", "second", "extra", "part"];
      for (const id of ["course", ...course, "inner"]) {
        yield* sql`INSERT INTO library_items (site, id, link, catalog, newest, shown, taken_out)
          VALUES (${S}, ${id}, '', '{}', 1, 'inside', ${["extra", "part"].includes(id) ? 1 : null})`;
        if (["course", "part"].includes(id)) continue;
        yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
            made, volume, stem)
          VALUES (${id}, ${S}, ${id}, 'video', 0, 'General', 1, 'v', 's')`;
      }
      // Only what was taken out has a text: one lesson, and one in a part of the course.
      for (const id of ["extra", "inner"])
        yield* sql`INSERT INTO library_transcripts
            (result, source, in_spoken_language, made_by, made, current, text, times)
          VALUES (${id}, 'uploaded', 1, '{}', 1, 1, 'x', x'')`;
      for (const id of ["course", "part"])
        yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
          VALUES (${S}, ${id}, 'playlist', 0, 0, 1)`;
      for (const [list, id] of [
        ...course.map((c) => ["course", c] as const),
        ["part", "inner"] as const,
      ])
        yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
          VALUES (${S}, ${list}, ${S}, ${id}, 1)`;
      yield* sql`UPDATE library_items SET shown = 'taken_out' WHERE id IN ('extra', 'part', 'inner')`;
      const { keys } = makeLibraryPage(
        sql,
        () => new Set(),
        () => Effect.succeed(new Map()),
        () => Effect.succeed(new Map()),
      );
      const ids = (where: Rest) =>
        Effect.map(
          keys({ list: [{ site: S, id: "course" }], ...where } as unknown as ItemWhere),
          (ks) => ks.map((k) => k.id).toSorted(),
        );
      expect(yield* ids({})).toEqual(["first", "second"]);
      expect(yield* ids({ transcript: ["kept"] })).toEqual([]);
      expect(yield* ids({ shown: ["taken_out"] })).toEqual(["extra", "part"]);
      const within = (t: "kept" | "none") =>
        Effect.map(keys({ transcriptWithin: [t] }), (ks) => ks.map((k) => k.id));
      expect(yield* within("kept")).not.toContain("course");
      expect(yield* within("none")).toContain("course");

      yield* sql`UPDATE library_items SET taken_out = 2 WHERE id = 'course'`;
      yield* sql`UPDATE library_items SET shown = 'taken_out'`;
      expect(yield* ids({})).toEqual(["first", "second"]);
    }).pipe(Effect.scoped),
);
