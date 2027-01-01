// The documents that lie beside a person's own videos, such as a course's PDFs:
// which files are some, which lesson, section or course each is shown with, and
// the rows a sync keeps of them (own-folders.ts).
//
// What callers rely on:
// - They are no found files: nothing reads what is in them, and they are no
//   things of the Library and in no count of it.
// - Only those in a course are shown with anything.  With what, `placed` says, from
//   names alone, each time it is asked: a lesson renamed or a folder made a course
//   needs no Sync for it.
// - One is known by its path: renamed, it is another.

import * as path from "node:path";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { foldedStem, longestStart } from "./beside.ts";
import { inOrder, isEpisode } from "./folder-courses.ts";
import { randomId } from "./ids.ts";
import { type ItemKey, OWN_SITE } from "./library.ts";

const DOCUMENTS: ReadonlySet<string> = new Set(
  "pdf epub doc docx ppt pptx xls xlsx txt md rtf odt odp zip".split(" ").map((e) => `.${e}`),
);
const endingOf = (name: string) => path.extname(name).toLowerCase();
export const isDocument = (name: string) => !name.startsWith(".") && DOCUMENTS.has(endingOf(name));
/** Whether Arroxy can show a document itself. */
export const isShowable = (name: string) => endingOf(name) === ".pdf";

/** How many of one folder a sync keeps. */
export const MOST_KEPT = 10_000;
/** How many of them one thing's record names. */
const MOST_NAMED = 100;

// The number a name starts with, or has after one word, whole: 1.2 of "1.2 Loops",
// 3 of "Lesson 03".  A date's and a year's is none, nor is an episode's.
const NUMBER = /^[^\p{L}\d]*(?:\p{L}+[^\p{L}\d]*)?(\d{1,3}(?:[._-]\d{1,3})*)(?![._-]?\d)/u;
const numberOf = (name: string) =>
  isEpisode(name) ? undefined : NUMBER.exec(name)?.[1]?.split(/[._-]/).map(Number).join(".");

/** With what a document of a course is shown: a lesson, by its path, else a section, by its folder's name, else the course. */
export type With =
  | { readonly lesson: string }
  | { readonly section: string }
  | { readonly course: true };

/**
 * With what each of `documents` is shown in the course at `course`, "" the
 * added folder itself, whose videos and sound are `lessons`; all are paths from
 * that folder.  By names alone, whatever their case:
 * - The lesson in the same folder whose whole name the document's own starts
 *   with, up to a dot, a space, a dash, an underscore or a bracket, as subtitles
 *   are paired (beside.ts); the longest such name where several fit.
 * - Else the one in the same folder with the same number at the start or after one
 *   word, "1.2 Slides" with "1.2 Loops" and "Lesson 3" with "03 Sets"; where several
 *   have that number, none of them.
 * - Else the section it lies in, at any depth; one in a folder of the course that
 *   holds no lesson, or in the course itself, is the course's.
 */
export const placed = (
  course: string,
  lessons: ReadonlyArray<string>,
  documents: ReadonlyArray<string>,
): ReadonlyMap<string, With> => {
  const within = (p: string) => (course === "" ? p : p.slice(course.length + 1));
  const sectionOf = (p: string) => {
    const [first, ...more] = within(p).split(path.sep);
    return more.length === 0 ? undefined : first!;
  };
  const sections = new Set(lessons.map(sectionOf));
  const dirs = new Set(documents.map((d) => path.dirname(d)));
  interface Names {
    readonly byStem: Map<string, string>;
    /** Null for a number several have. */
    readonly byNumber: Map<string, string | null>;
  }
  const inDir = new Map<string, Names>();
  for (const l of lessons) {
    const dir = path.dirname(l);
    if (!dirs.has(dir)) continue;
    const names = inDir.get(dir) ?? { byStem: new Map(), byNumber: new Map() };
    inDir.set(dir, names);
    const stem = foldedStem(l);
    // The same lesson twice, as in two formats.
    if (names.byStem.has(stem)) continue;
    names.byStem.set(stem, l);
    const number = numberOf(stem);
    if (number !== undefined) names.byNumber.set(number, names.byNumber.has(number) ? null : l);
  }
  const withOf = (d: string): With => {
    const names = inDir.get(path.dirname(d));
    if (names !== undefined) {
      const stem = foldedStem(d);
      const lesson =
        names.byStem.get(longestStart(stem, names.byStem)) ??
        names.byNumber.get(numberOf(stem) ?? "");
      if (lesson != null) return { lesson };
    }
    const section = sectionOf(d);
    return section !== undefined && sections.has(section) ? { section } : { course: true };
  };
  return new Map(documents.map((d) => [d, withOf(d)]));
};

/** A document as a sync sees it, its path from the folder. */
export interface Document {
  readonly path: string;
  readonly size: number;
  readonly mtime: number;
}
/** One as its thing's record names it. */
export interface Shown {
  readonly id: string;
  readonly volume: string;
  /** From its volume's mount point. */
  readonly path: string;
  readonly size: number;
}

export const makeBesideFiles = (sql: SqlClient.SqlClient) => {
  // Those rows whose path lies in `dir` of a folder, at any depth, by their index.
  const under = (dir: string) =>
    dir === ""
      ? sql`1`
      : sql`path > ${dir + path.sep}
          AND path < ${dir + String.fromCharCode(path.sep.charCodeAt(0) + 1)}`;
  interface Row extends Document {
    readonly id: string;
  }
  interface Lesson {
    readonly path: string;
    readonly site: string | null;
    readonly item: string | null;
  }
  const documentsIn = (folder: string, dir: string) =>
    sql<Row>`SELECT id, path, size, mtime FROM library_beside_files
      WHERE folder = ${folder} AND ${under(dir)} ORDER BY path`;
  // One not found keeps no document from the lesson that took its place.
  const lessonsIn = (folder: string, dir: string) =>
    sql<Lesson>`SELECT path, item_site AS site, item_id AS item FROM library_found
      WHERE folder = ${folder} AND ${under(dir)} AND not_found IS NULL AND path NOT GLOB '//*'`;

  interface Place {
    readonly folder: string;
    /** The course's path in it. */
    readonly course: string;
    /** Where in that course; absent for the course itself. */
    readonly section?: string;
    readonly lesson?: string;
  }
  // Where a thing stands in the courses of the person's folders; nowhere for most.
  const placesOf = (item: ItemKey) =>
    Effect.gen(function* () {
      if (item.site === OWN_SITE) {
        const cut = item.id.indexOf("/");
        const [list, section] =
          cut < 0 ? [item.id] : [item.id.slice(0, cut), item.id.slice(cut + 1)];
        const its = yield* sql<Place>`SELECT folder, path AS course FROM library_folder_courses
          WHERE list = ${list}`;
        if (its.length > 0)
          return its.map((p) => (section === undefined ? p : { ...p, section })) as Array<Place>;
      }
      return yield* sql<Place>`SELECT f.folder, c.path AS course, f.path AS lesson
        FROM library_found f JOIN library_folder_courses c
          ON c.folder = f.folder AND c.list IS NOT NULL AND (c.path = ''
            OR substr(f.path, 1, length(c.path) + 1) = c.path || ${path.sep})
        WHERE f.item_site = ${item.site} AND f.item_id = ${item.id} AND f.not_found IS NULL
          AND f.path NOT GLOB '//*'`;
    });
  const isAt = (p: Place, w: With) =>
    p.lesson !== undefined
      ? "lesson" in w && w.lesson === p.lesson
      : p.section !== undefined
        ? "section" in w && w.section === p.section
        : "course" in w;

  return {
    /** Keeps what the sync `sync` of a folder saw, in the caller's transaction. */
    note: (folder: string, sync: number, seen: ReadonlyArray<Document>) =>
      Effect.forEach(
        seen,
        (d) => sql`INSERT INTO library_beside_files (id, folder, path, size, mtime, seen_in)
          VALUES (${randomId("b")}, ${folder}, ${d.path}, ${d.size}, ${d.mtime}, ${sync})
          ON CONFLICT (folder, path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
            seen_in = excluded.seen_in`,
        { discard: true },
      ),
    /** Forgets those of a folder that `sync` didn't see, but for what lies at or in `unseen`, the parts it couldn't look into. */
    forget: (folder: string, sync: number, unseen: ReadonlyArray<string>) =>
      sql`DELETE FROM library_beside_files AS b WHERE folder = ${folder} AND seen_in <> ${sync}
        AND NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify(unseen)}) u
          WHERE b.path = u.value OR substr(b.path, 1, length(u.value) + 1) = u.value || ${path.sep})`,
    /** The folder goes, in the caller's transaction. */
    leave: (folder: string) => sql`DELETE FROM library_beside_files WHERE folder = ${folder}`,

    /**
     * The documents of each lesson of a folder's courses, as one word that changes with
     * them, by `key` of its thing.  A section's and a course's aren't told: their lists
     * are written again at each sync (folder-courses.ts).
     */
    lessons: (folder: string) =>
      Effect.gen(function* () {
        const out = new Map<string, { readonly item: ItemKey; word: string }>();
        const documents = yield* documentsIn(folder, "");
        if (documents.length === 0) return out;
        const files = yield* lessonsIn(folder, "");
        const byPath = new Map(files.map((f) => [f.path, f]));
        const isIn = (dir: string, p: string) => dir === "" || p.startsWith(dir + path.sep);
        for (const { course } of yield* sql<Place>`SELECT path AS course
          FROM library_folder_courses WHERE folder = ${folder} AND list IS NOT NULL`) {
          const its = new Map(
            documents.filter((d) => isIn(course, d.path)).map((d) => [d.path, d]),
          );
          const lessons = files.flatMap((f) => (isIn(course, f.path) ? [f.path] : []));
          for (const [p, w] of placed(course, lessons, [...its.keys()])) {
            const file = "lesson" in w ? byPath.get(w.lesson)! : undefined;
            if (file === undefined || file.site === null || file.item === null) continue;
            const item = { site: file.site, id: file.item };
            const d = its.get(p)!;
            const key = JSON.stringify(item);
            const one = out.get(key) ?? { item, word: "" };
            one.word += JSON.stringify([d.id, d.size]);
            out.set(key, one);
          }
        }
        return out;
      }),

    /** Those shown with `item`, a lesson, a section or a course: the first of them in the order a person reads their names, and how many there are. */
    of: (item: ItemKey) =>
      Effect.gen(function* () {
        const all: Array<Row & { readonly folder: string }> = [];
        for (const p of yield* placesOf(item)) {
          // Where a lesson's can lie, or a section's; a course's may in any folder of it.
          const dir =
            p.lesson !== undefined
              ? path.dirname(p.lesson) === "."
                ? ""
                : path.dirname(p.lesson)
              : p.section !== undefined
                ? path.join(p.course, p.section)
                : p.course;
          const documents = (yield* documentsIn(p.folder, dir)).filter(
            (d) => p.lesson === undefined || path.dirname(d.path) === path.dirname(p.lesson),
          );
          if (documents.length === 0) continue;
          const lessons = (yield* lessonsIn(p.folder, dir)).map((l) => l.path);
          const w = placed(
            p.course,
            lessons,
            documents.map((d) => d.path),
          );
          for (const d of documents)
            if (isAt(p, w.get(d.path)!)) all.push({ ...d, folder: p.folder });
        }
        all.sort((a, b) => inOrder(a.path, b.path));
        const first = all.slice(0, MOST_NAMED);
        const tops = new Map(
          first.length === 0
            ? []
            : (yield* sql<{ readonly id: string; readonly volume: string; readonly path: string }>`
                SELECT id, volume, path FROM library_folders`).map((f) => [f.id, f]),
        );
        return {
          count: all.length,
          files: first.flatMap((d): ReadonlyArray<Shown> => {
            const top = tops.get(d.folder);
            return top === undefined
              ? []
              : [{ id: d.id, size: d.size, volume: top.volume, path: path.join(top.path, d.path) }];
          }),
        };
      }),

    /** Where one was as its folder's last sync saw it; none for one that is forgotten, or goes with its folder. */
    at: (id: string) =>
      Effect.map(
        sql<{ readonly volume: string; readonly top: string; readonly path: string }>`
          SELECT d.volume, d.path AS top, b.path FROM library_beside_files b
            JOIN library_folders d ON d.id = b.folder AND d.leaving = 0
          WHERE b.id = ${id}`,
        ([b]) => b && { volume: b.volume, path: path.join(b.top, b.path) },
      ),
  };
};
