// Which folders on a person's own disk are courses, worked out from the paths a
// sync found (own-folders.ts) and from what the person said.  Nothing on the disk
// is looked at or changed here.
//
// What callers rely on:
// - A course is a list like a show's (library.ts, `folderList`): each folder right
//   in it with videos or sound is a section, a list it holds, with all that lies
//   in it at any depth; what lies in the course itself is held by it.  So what goes
//   for a show's seasons, such as going on and marks, goes for its sections.
// - Arroxy takes a folder for one by its numbers alone: videos numbered from the
//   start, or folders of them that are.  A season's folder and episodes (S01E02)
//   aren't, and sound alone isn't.  What the person said of a folder stands over that.
// - No course lies in another: the outermost is one.
// - A course keeps its list while its folder is renamed or moved within the folder
//   the person added, known by the files it held.

import * as path from "node:path";
import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { randomId } from "./ids.ts";
import { type ItemKey, type Library, OWN_SITE } from "./library.ts";
import { now } from "./time.ts";

/** A file as its path from the folder the person added says it. */
export interface Placed {
  readonly path: string;
  readonly kind: "video" | "audio";
}

/** How many numbered videos, or folders of them, make a course. */
const FEWEST = 3;
const FEWEST_SECTIONS = 2;
/** How much of what lies side by side has to be numbered. */
const MOSTLY = 0.7;

const EPISODE = /(?:^|[^a-z\d])s\d{1,2}[ ._-]?e\d{1,3}(?!\d)|(?:^|\D)\d{1,2}x\d{2}(?!\d)/iu;
const SEASON =
  /(?:^|[^\p{L}])(?:seasons?|series|staffel|saison|temporada|stagione|sezon|сезон|シーズン|season)(?:[^\p{L}]|$)|^s\d{1,2}$/iu;
// A number at the start, or after one word, such as "Lesson 3": of up to three
// digits, as a year's or a date's isn't one.
const NUMBER = /^[^\p{L}\d]*(?:\p{L}+[^\p{L}\d]*)?(\d{1,3})(?!\d|[.\-_]\d{1,2}[.\-_]\d{2,4})/u;
/** Whether a name says it is an episode of a season, such as S01E02. */
export const isEpisode = (name: string) => EPISODE.test(name);
const numberOf = (name: string) => {
  const n = isEpisode(name) ? undefined : NUMBER.exec(name)?.[1];
  return n === undefined ? undefined : Number(n);
};
// Whether these names count up from the start; of a course in part, most may be missing.
const counted = (names: ReadonlyArray<string>, fewest: number) => {
  const numbers = names.flatMap((n) => numberOf(n) ?? []);
  const apart = new Set(numbers).size;
  return (
    apart >= fewest &&
    numbers.length >= names.length * MOSTLY &&
    numbers.some((n) => n <= 1) &&
    numbers.every((n) => n <= names.length * 4)
  );
};

const order = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** Paths in the order a person reads them: by the numbers in them, folder by folder. */
export const inOrder = (a: string, b: string): number => {
  const [x, y] = [a.split(path.sep), b.split(path.sep)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const by = order.compare(x[i]!, y[i]!) || (x[i]! < y[i]! ? -1 : x[i]! > y[i]! ? 1 : 0);
    if (by !== 0) return by;
  }
  return x.length - y.length;
};

interface Dir {
  readonly files: Array<Placed>;
  readonly dirs: Map<string, Dir>;
}
const treeOf = (files: ReadonlyArray<Placed>): Dir => {
  const top: Dir = { files: [], dirs: new Map() };
  for (const f of files) {
    let at = top;
    for (const part of path.dirname(f.path).split(path.sep)) {
      if (part === "." || part === "") continue;
      const next = at.dirs.get(part) ?? { files: [], dirs: new Map<string, Dir>() };
      at.dirs.set(part, next);
      at = next;
    }
    at.files.push(f);
  }
  return top;
};
const hasVideos = (d: Dir): boolean =>
  d.files.some((f) => f.kind === "video") || [...d.dirs.values()].some(hasVideos);
// Its folders of videos, where those are numbered as sections are.
const sectionsOf = (dir: Dir): ReadonlyArray<Dir> => {
  const those = [...dir.dirs].filter(([, d]) => hasVideos(d));
  const names = those.map(([n]) => n);
  return !names.some((n) => SEASON.test(n)) && counted(names, FEWEST_SECTIONS)
    ? those.map(([, d]) => d)
    : [];
};
const looksLikeOne = (name: string, dir: Dir) => {
  if (SEASON.test(name)) return false;
  const videos = dir.files.filter((f) => f.kind === "video");
  const names = videos.map((f) => path.parse(f.path).name);
  if (videos.length * 2 > dir.files.length && counted(names, FEWEST)) return true;
  const sections = sectionsOf(dir);
  // Folders that have sections themselves are courses someone numbered.
  return (
    sections.length > 0 &&
    sections.filter((d) => sectionsOf(d).length > 0).length * 2 <= sections.length
  );
};

/**
 * The folders among `files` that are courses, by their paths, "" the folder
 * itself, which is called `name`.  `said`: what the person said of a folder.
 */
export const coursesIn = (
  name: string,
  files: ReadonlyArray<Placed>,
  said: ReadonlyMap<string, boolean>,
): ReadonlyArray<string> => {
  const found: Array<string> = [];
  const look = (at: string, called: string, dir: Dir) => {
    const word = said.get(at);
    // One the person named in it stands over a guess about what is around it.
    const named = [...said].some(
      ([p, is]) => is && p !== at && (at === "" || p.startsWith(at + path.sep)),
    );
    if (word ?? (!named && looksLikeOne(called, dir))) return void found.push(at);
    for (const [n, d] of dir.dirs) look(at === "" ? n : at + path.sep + n, n, d);
  };
  look("", name, treeOf(files));
  return found;
};

const within = (dir: string, file: string) => (dir === "" ? file : path.relative(dir, file));
// Of a folder whose files went from `was` to `is`, all by one move, where it lies now.
const movedTo = (
  dir: string,
  files: ReadonlyArray<{ readonly was: string; readonly is: string }>,
) => {
  const to = new Set(
    files.map(({ was, is }) => {
      const rest = path.sep + within(dir, was);
      return is.endsWith(rest) ? is.slice(0, -rest.length) : undefined;
    }),
  );
  return to.size === 1 ? [...to][0] : undefined;
};

type Held = ItemKey & { readonly title: string };
// A lesson goes by its name alone: its place says its number.
const lessonName = (file: string) => {
  const { name } = path.parse(file);
  return name.replace(/^\d{1,3}(?:[\s._)\-–—]+)(?=\p{L})/u, "");
};

interface Row {
  readonly path: string;
  readonly list: string | null;
  readonly said: 0 | 1 | null;
  readonly held: string;
}

/** A folder that is a course, or that the person said is none. */
export interface FolderCourse {
  readonly path: string;
  /** Its list; none for one the person said isn't a course. */
  readonly item?: ItemKey;
}

export const makeFolderCourses = (
  sql: SqlClient.SqlClient,
  library: Pick<Library, "folderList" | "settledOnce">,
) => {
  const filesOf = (folder: string) =>
    sql<
      Placed & { readonly id: string; readonly site: string | null; readonly item: string | null }
    >`
      SELECT id, path, kind, item_site AS site, item_id AS item FROM library_found
      WHERE folder = ${folder} AND path NOT GLOB '//*'`;
  const rowsOf = (folder: string) =>
    sql<Row>`SELECT path, list, said, held FROM library_folder_courses WHERE folder = ${folder}`;
  const key = (id: string): ItemKey => ({ site: OWN_SITE, id });
  const sectionOf = (list: string, name: string): ItemKey => key(`${list}/${name}`);

  // Ends a course's list with its sections; its files show one by one again.
  const end = (list: string) =>
    Effect.gen(function* () {
      const sections = yield* sql<{ readonly id: string }>`SELECT id FROM library_lists
        WHERE site = ${OWN_SITE} AND substr(id, 1, ${list.length + 1}) = ${`${list}/`}`;
      for (const { id } of [{ id: list }, ...sections])
        yield* library.folderList(key(id), undefined);
    });

  /**
   * Works out the courses of a folder again, from the files it has and what the
   * person said, in the caller's transaction; its name is `name`.
   */
  const settle = (folder: string, name: string) => library.settledOnce(settling(folder, name));
  const settling = (folder: string, name: string) =>
    Effect.gen(function* () {
      const files = yield* filesOf(folder);
      const byId = new Map(files.map((f) => [f.id, f]));
      // By each folder they are in, however deep.
      const filesIn = new Map<string, Array<(typeof files)[number]>>();
      for (const f of files)
        for (let dir = f.path; dir !== "";) {
          const up = path.dirname(dir);
          dir = up === "." ? "" : up;
          const its = filesIn.get(dir);
          if (its === undefined) filesIn.set(dir, [f]);
          else its.push(f);
        }
      const rows = new Map<string, Row>();
      for (const r of yield* rowsOf(folder)) {
        // Where its folder holds nothing now, its files say where that went.
        const held = JSON.parse(r.held) as { readonly [id: string]: string };
        const went = filesIn.has(r.path)
          ? undefined
          : movedTo(
              r.path,
              Object.entries(held).flatMap(([id, was]) => {
                const is = byId.get(id)?.path;
                return is === undefined ? [] : [{ was, is }];
              }),
            );
        const at = went ?? r.path;
        if (!rows.has(at)) rows.set(at, { ...r, path: at });
        else if (r.list !== null) yield* end(r.list);
      }
      const said = new Map(
        [...rows.values()].flatMap((r) => (r.said === null ? [] : [[r.path, r.said === 1]])),
      );
      const courses = new Set(files.length === 0 ? [] : coursesIn(name, files, said));
      const kept: Array<Row> = [];
      for (const r of rows.values())
        if (!courses.has(r.path)) {
          if (r.list !== null) yield* end(r.list);
          if (r.said !== null) kept.push({ ...r, list: null, held: "{}" });
        }
      const at = yield* now;
      for (const dir of courses) {
        const row = rows.get(dir);
        const list = row?.list ?? randomId("c");
        const its = (filesIn.get(dir) ?? []).toSorted((a, b) => inOrder(a.path, b.path));
        const sections = new Map<string, Array<Held>>();
        const own: Array<Held> = [];
        for (const f of its) {
          // One not read yet has no thing; the next look, once all are, has it.
          const thing =
            f.site === null || f.item === null
              ? undefined
              : { site: f.site, id: f.item, title: lessonName(f.path) };
          const [first, ...more] = within(dir, f.path).split(path.sep);
          if (more.length === 0) {
            if (thing !== undefined) own.push(thing);
            continue;
          }
          const section = sections.get(first!);
          if (section === undefined) {
            sections.set(first!, thing === undefined ? [] : [thing]);
            own.push({ ...sectionOf(list, first!), title: first! });
          } else if (thing !== undefined) section.push(thing);
        }
        for (const [n, holds] of sections)
          yield* library.folderList(sectionOf(list, n), { title: n, holds, at });
        yield* library.folderList(key(list), {
          title: dir === "" ? name : path.basename(dir),
          holds: own,
          at,
        });
        const gone = yield* sql<{ readonly id: string }>`SELECT id FROM library_lists
          WHERE site = ${OWN_SITE} AND substr(id, 1, ${list.length + 1}) = ${`${list}/`}
            AND id NOT IN (SELECT value FROM json_each(${JSON.stringify(
              [...sections.keys()].map((n) => sectionOf(list, n).id),
            )}))`;
        for (const { id } of gone) yield* library.folderList(key(id), undefined);
        kept.push({
          path: dir,
          list,
          said: row?.said ?? null,
          held: JSON.stringify(Object.fromEntries(its.map((f) => [f.id, f.path]))),
        });
      }
      yield* sql`DELETE FROM library_folder_courses WHERE folder = ${folder}`;
      for (const r of kept)
        yield* sql`INSERT INTO library_folder_courses (folder, path, list, said, held)
          VALUES (${folder}, ${r.path}, ${r.list}, ${r.said}, ${r.held})`;
    });

  // In the folder at `dir`, by SQLite's count of its characters, which for an emoji is not JavaScript's.
  const isUnder = (dir: string) => sql`substr(path, 1, length(${dir}) + 1) = ${dir + path.sep}`;
  return {
    settle,
    /** Whether `folder` has a file in the folder at `dir`. */
    holds: (folder: string, dir: string) =>
      Effect.map(
        sql`SELECT 1 FROM library_found
          WHERE folder = ${folder} AND (${dir} = '' OR ${isUnder(dir)}) LIMIT 1`,
        (rows) => rows.length > 0,
      ),
    /** The person said whether the folder at `dir` of `folder` is a course, in the caller's transaction. */
    say: (folder: string, name: string, dir: string, is: boolean) =>
      Effect.gen(function* () {
        // What they said of a folder in it, or around it, is of no use beside this.
        if (is) {
          const useless = sql`folder = ${folder} AND said = 1 AND path <> ${dir}
            AND (${dir} = '' OR path = '' OR ${isUnder(dir)}
              OR substr(${dir}, 1, length(path) + 1) = path || ${path.sep})`;
          // One whose files are gone has no list, and no other reason to be kept.
          yield* sql`DELETE FROM library_folder_courses WHERE ${useless} AND list IS NULL`;
          yield* sql`UPDATE library_folder_courses SET said = NULL WHERE ${useless}`;
        }
        yield* sql`INSERT INTO library_folder_courses (folder, path, said) VALUES
          (${folder}, ${dir}, ${is ? 1 : 0})
          ON CONFLICT (folder, path) DO UPDATE SET said = excluded.said`;
        yield* settle(folder, name);
      }),
    /** The folder goes, in the caller's transaction: its courses end before its files do. */
    leave: (folder: string) =>
      Effect.gen(function* () {
        for (const r of yield* rowsOf(folder)) if (r.list !== null) yield* end(r.list);
        yield* sql`DELETE FROM library_folder_courses WHERE folder = ${folder}`;
      }),
    /**
     * Whether `folder` itself is offered to be made a course: it holds two videos or more, the
     * first of them no episodes, and neither it nor a folder in it is a course, or was said to
     * be none and still has files.
     */
    mayBe: (folder: string) =>
      Effect.gen(function* () {
        const first = yield* sql<{ readonly path: string }>`SELECT path FROM library_found
          WHERE folder = ${folder} AND kind = 'video' AND not_found IS NULL LIMIT 20`;
        if (first.length < 2 || first.some((f) => isEpisode(path.parse(f.path).name))) return false;
        const settled = yield* sql`SELECT 1 FROM library_folder_courses AS c
          WHERE folder = ${folder} AND (list IS NOT NULL OR (said = 0 AND (path = '' OR EXISTS (
            SELECT 1 FROM library_found AS f WHERE f.folder = c.folder
              AND substr(f.path, 1, length(c.path) + 1) = c.path || ${path.sep})))) LIMIT 1`;
        return settled.length === 0;
      }),
    /** The courses of a folder, and the folders in it the person said are none, in the order of their names. */
    of: (folder: string) =>
      Effect.map(rowsOf(folder), (rows) =>
        rows
          // One the person named a course whose files are gone is neither for now.
          .filter((r) => r.list !== null || r.said !== 1)
          .toSorted((a, b) => inOrder(a.path, b.path))
          .map((r): FolderCourse => ({
            path: r.path,
            ...(r.list === null ? {} : { item: key(r.list) }),
          })),
      ),
  };
};
export type FolderCourses = ReturnType<typeof makeFolderCourses>;
