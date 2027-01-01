// With which lesson, section or course a document on a person's own disk is shown
// (beside-files.ts): by names alone, then over the rows a sync keeps.

import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { tempFolder } from "@arroxy/dev/temp";
import { makeBesideFiles, placed } from "../src/beside-files.ts";
import type { ItemKey } from "../src/library.ts";
import { openFresh } from "./fresh.ts";

const p = path.normalize;

it("a document goes with the lesson beside it whose whole name its own starts with, the longest where several fit, else with the only one of its number; any other is its section's, or the course's where its folder holds no lesson", () => {
  const lessons = [
    "C/1 Basics/01 Wash.mp4",
    "C/1 Basics/02 Wash two.mp4",
    "C/1 Basics/02 Wash two.webm",
    "C/1 Basics/1.2 Loops.mp4",
    "C/1 Basics/1.3 Sets.mp4",
    "C/1 Basics/Talk.mp4",
    "C/1 Basics/Talk 12.mp4",
    "C/1 Basics/07 Sky.mp4",
    "C/1 Basics/07 Sea.mp4",
    "C/00 Hello.mp4",
  ].map(p);
  const shown = {
    "C/1 Basics/01 wash - slides.pdf": { lesson: p("C/1 Basics/01 Wash.mp4") },
    "C/1 Basics/Lesson 2.docx": { lesson: p("C/1 Basics/02 Wash two.mp4") },
    "C/1 Basics/1.3 Exercises.pdf": { lesson: p("C/1 Basics/1.3 Sets.mp4") },
    "C/1 Basics/Talk 12.pdf": { lesson: p("C/1 Basics/Talk 12.mp4") },
    "C/1 Basics/Talking.pdf": { section: "1 Basics" },
    "C/1 Basics/7 Colours.pdf": { section: "1 Basics" },
    "C/1 Basics/2024 notes.pdf": { section: "1 Basics" },
    "C/1 Basics/more/01 Wash.pdf": { section: "1 Basics" },
    "C/Books/00 Hello.pdf": { course: true },
    "C/0 Plan.pdf": { lesson: p("C/00 Hello.mp4") },
    "C/Reading list.txt": { course: true },
  };
  expect(Object.fromEntries(placed("C", lessons, Object.keys(shown).map(p)))).toEqual(
    Object.fromEntries(Object.entries(shown).map(([d, w]) => [p(d), w])),
  );
});

it.effect(
  "a lesson, a section and a course each show their own documents and no other's, one in no course shows none, and a lesson not found gives its own up",
  () =>
    Effect.gen(function* () {
      const db = yield* openFresh(path.join(tempFolder("beside-files"), "data"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const { sql } = db;
      yield* sql`INSERT INTO library_folders (id, volume, path, added, state)
        VALUES ('d', 'v', 'Mine', 1, 'idle')`;
      yield* sql`INSERT INTO library_folder_courses (folder, path, list) VALUES ('d', 'Paint', 'c')`;
      for (const [id, at] of [
        ["hello", "Paint/0 Hello.mp4"],
        ["wash", "Paint/1 Basics/1 Wash.mp4"],
        ["loose", "Films/1 Loose.mp4"],
      ] as const)
        yield* sql`INSERT INTO library_found (id, folder, path, kind, size, mtime, since, seen_in,
            item_site, item_id, inspect)
          VALUES (${id}, 'd', ${p(at)}, 'video', 1, 1, 1, 1, 'folder', ${id}, 'done')`;
      const files = makeBesideFiles(sql);
      yield* files.note(
        "d",
        1,
        [
          "Paint/0 Hello.pdf",
          "Paint/Plan.pdf",
          "Paint/Books/2 Long.epub",
          "Paint/Books/10 Longer.epub",
          "Paint/1 Basics/1 Slides.pdf",
          "Paint/1 Basics/Colours.pdf",
          "Films/1 Loose.pdf",
        ].map((at) => ({ path: p(at), size: 1, mtime: 1 })),
      );
      const of = (id: string) =>
        Effect.map(files.of({ site: "folder", id } satisfies ItemKey), (b) => {
          expect(b.count).toBe(b.files.length);
          return b.files.map((f) => path.basename(f.path));
        });
      expect(yield* of("hello")).toEqual(["0 Hello.pdf"]);
      expect(yield* of("wash")).toEqual(["1 Slides.pdf"]);
      expect(yield* of("c/1 Basics")).toEqual(["Colours.pdf"]);
      expect(yield* of("c")).toEqual(["2 Long.epub", "10 Longer.epub", "Plan.pdf"]);
      expect(yield* of("loose")).toEqual([]);

      yield* sql`UPDATE library_found SET not_found = 1 WHERE id = 'hello'`;
      expect(yield* of("hello")).toEqual([]);
      expect(yield* of("c")).toContain("0 Hello.pdf");
    }).pipe(Effect.scoped),
);
