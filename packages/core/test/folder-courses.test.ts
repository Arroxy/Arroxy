// Which of a person's own folders are courses (folder-courses.ts): by their names
// alone, and over the rows a sync keeps of its files (own-folders.ts), with the
// lists it has the Library keep.

import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { type Placed, coursesIn, makeFolderCourses } from "../src/folder-courses.ts";
import type { ItemKey } from "../src/library.ts";
import { openFresh } from "./fresh.ts";

const videos = (...paths: ReadonlyArray<string>): ReadonlyArray<Placed> =>
  paths.map((p) => ({ path: path.normalize(p), kind: "video" }));
const sounds = (...paths: ReadonlyArray<string>): ReadonlyArray<Placed> =>
  paths.map((p) => ({ path: path.normalize(p), kind: "audio" }));
const many = (dir: string, ...names: ReadonlyArray<string>) =>
  videos(...names.map((n) => `${dir}/${n}.mp4`));

it("a folder is a course by its numbers: its videos', or its folders' of videos, whatever they start with; a season, music, dated clips and a few films are none, one in another is part of it, numbered courses side by side are each their own, and the person's word stands over all of it", () => {
  const files = [
    ...many("Watercolour/1 Basics", "01 Brushes", "02 Paper", "10 Wash"),
    ...many("Watercolour/2. Colour", "Wheel", "Greens"),
    ...many("Python", "Lesson 1", "Lesson 2", "Lesson 3 - Loops", "Extra"),
    ...many("Рисунок", "Урок 1", "Урок 2", "Урок 3"),
    ...many("Dark/Season 1", "01 Secrets", "02 Lies", "03 Past"),
    ...many("Lost", "Lost S01E01", "Lost S01E02", "Lost S01E03"),
    ...many("Trip", "2024-05-01 a", "2024-05-02 b", "12.05.2024 c", "13.05.2024 d"),
    ...many("Films", "12 Angry Men", "Alien", "Heat", "300"),
    ...sounds("Dusk/01 Low sun.mp3", "Dusk/02 Long shadows.mp3", "Dusk/03 First star.mp3"),
  ];
  const found = (said: ReadonlyArray<readonly [string, boolean]> = []) =>
    [...coursesIn("Courses", files, new Map(said))].toSorted();
  expect(found()).toEqual(["Python", "Watercolour", "Рисунок"]);
  expect(
    found([
      ["Python", false],
      ["Trip", true],
    ]),
  ).toEqual(["Trip", "Watercolour", "Рисунок"]);
  expect(found([[path.normalize("Watercolour/2. Colour"), true]])).toEqual([
    "Python",
    path.normalize("Watercolour/1 Basics"),
    path.normalize("Watercolour/2. Colour"),
    "Рисунок",
  ]);
  const side = ["1 Paint", "2 Bake"].flatMap((c) => [
    ...many(`${c}/1 First`, "1 a", "2 b", "3 c"),
    ...many(`${c}/2 Then`, "1 a", "2 b", "3 c"),
  ]);
  expect(coursesIn("Courses", side, new Map())).toEqual(["1 Paint", "2 Bake"]);
  // The folder added is itself one.
  expect(coursesIn("Python", videos("1 a.mp4", "2 b.mp4", "3 c.mp4"), new Map())).toEqual([""]);
});

it.effect(
  "a course holds its lessons and sections by the numbers in their names, each lesson named without its own, keeps its list while its folder is renamed and as files come and go, and ends with what the person says or once the folder is taken out; what they said holds at each later sync",
  () =>
    Effect.gen(function* () {
      const db = yield* openFresh(path.join(tempFolder("folder-courses"), "data"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const { sql } = db;
      const lists = new Map<
        string,
        { title: string; holds: ReadonlyArray<ItemKey & { title: string }> }
      >();
      const courses = makeFolderCourses(sql, {
        settledOnce: (writes) => writes,
        folderList: (list, is) =>
          Effect.gen(function* () {
            if (is === undefined) {
              lists.delete(list.id);
              yield* sql`DELETE FROM library_lists WHERE id = ${list.id}`;
              return;
            }
            lists.set(list.id, is);
            yield* sql`INSERT OR IGNORE INTO library_items (site, id, link)
              VALUES (${list.site}, ${list.id}, '')`;
            yield* sql`INSERT OR IGNORE INTO library_lists
                (site, id, kind, changes, newest_first, first_listed)
              VALUES (${list.site}, ${list.id}, 'show', 0, 0, 1)`;
          }),
      });
      // Each list in no other, as its title over what it holds.
      const shown = () => {
        const held = new Set([...lists.values()].flatMap((l) => l.holds.map((h) => h.id)));
        const say = (id: string): unknown => {
          const l = lists.get(id);
          return l === undefined
            ? id
            : {
                [l.title]: l.holds.map((h) =>
                  lists.has(h.id) ? say(h.id) : `${h.id}: ${h.title}`,
                ),
              };
        };
        return [...lists.keys()].filter((id) => !held.has(id)).map(say);
      };
      yield* sql`INSERT INTO library_folders (id, volume, path, added, state)
        VALUES ('d', 'v', 'Courses', 1, 'idle')`;
      const put = (id: string, at: string) =>
        sql`INSERT INTO library_found (id, folder, path, kind, size, mtime, since, seen_in,
            item_site, item_id, inspect)
          VALUES (${id}, 'd', ${path.normalize(at)}, 'video', 1, 1, 1, 1, 'folder', ${id}, 'done')
          ON CONFLICT (id) DO UPDATE SET path = excluded.path`;
      const sync = sql.withTransaction(courses.settle("d", "Courses"));
      const say = (at: string, is: boolean) =>
        sql.withTransaction(courses.say("d", "Courses", at, is));

      yield* put("ten", "Paint/2 Colour/10 Last.mp4");
      yield* put("two", "Paint/2 Colour/2 Greens.mp4");
      yield* put("wash", "Paint/1 Basics/more/1 Wash.mp4");
      yield* put("hello", "Paint/0 Hello.mp4");
      yield* put("talk", "Talks/Maps.mp4");
      yield* sync;
      const paint = {
        Paint: [
          "hello: Hello",
          { "1 Basics": ["wash: Wash"] },
          { "2 Colour": ["two: Greens", "ten: Last"] },
        ],
      };
      expect(shown()).toEqual([paint]);
      const [list] = (yield* courses.of("d")).map((c) => c.item!.id);

      for (const [id, at] of [
        ["ten", "Old/Painting/2 Colour/10 Last.mp4"],
        ["two", "Old/Painting/2 Colour/2 Greens.mp4"],
        ["wash", "Old/Painting/1 Basics/more/1 Wash.mp4"],
        ["hello", "Old/Painting/0 Hello.mp4"],
      ] as const)
        yield* put(id, at);
      yield* put("new", "Old/Painting/3 Skies/1 New.mp4");
      yield* sync;
      expect(yield* courses.of("d")).toEqual([
        { path: path.normalize("Old/Painting"), item: { site: "folder", id: list } },
      ]);
      expect(shown()).toEqual([{ Painting: [...paint.Paint, { "3 Skies": ["new: New"] }] }]);

      yield* say(path.normalize("Old/Painting"), false);
      yield* say("Talks", true);
      yield* sync;
      expect(shown()).toEqual([{ Talks: ["talk: Maps"] }]);
      expect(yield* courses.of("d")).toMatchObject([
        { path: path.normalize("Old/Painting") },
        { path: "Talks", item: {} },
      ]);

      // One they named, whose files then went to two other folders, is none for now, and in the way of nothing.
      yield* put("ink", "📚 Art/Ink/a.mp4");
      yield* put("pen", "📚 Art/Ink/b.mp4");
      yield* say(path.normalize("📚 Art/Ink"), true);
      yield* put("ink", "📚 Art/a.mp4");
      yield* put("pen", "📚 Art/More/b.mp4");
      yield* sync;
      expect((yield* courses.of("d")).map((c) => c.path)).toEqual([
        path.normalize("Old/Painting"),
        "Talks",
      ]);
      expect(yield* courses.holds("d", "📚 Art")).toBe(true);
      yield* say("📚 Art", true);
      expect(shown()).toContainEqual({ "📚 Art": ["ink: a", { More: ["pen: b"] }] });
      expect(yield* courses.mayBe("d")).toBe(false);
      yield* sql.withTransaction(courses.leave("d"));
      expect(lists.size).toBe(0);
      // A folder of videos that is no course may be made one, until the person says it is or is none.
      expect(yield* courses.mayBe("d")).toBe(true);
      // One in it said to be none counts only while it has files.
      yield* sql`DELETE FROM library_found WHERE path LIKE 'Old%'`;
      yield* say("📚 Art", false);
      expect(yield* courses.mayBe("d")).toBe(false);
      yield* put("ink", "a.mp4");
      yield* put("pen", "b.mp4");
      expect(yield* courses.mayBe("d")).toBe(true);
      yield* say("", false);
      expect(yield* courses.mayBe("d")).toBe(false);
    }).pipe(Effect.scoped),
);
