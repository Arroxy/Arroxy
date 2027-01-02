// What the person can go on with (go-on.ts), as the Library's pages give it
// (library-page.ts) after files were left (file-play.ts), over rows written as
// the library keeps them.

import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { tempFolder } from "@arroxy/dev/temp";
import { makeFilePlay } from "../src/file-play.ts";
import { makeGoOn } from "../src/go-on.ts";
import { type ItemWhere, makeLibraryPage } from "../src/library-page.ts";
import type { By } from "../src/owned.ts";
import { noTextFiles } from "../src/text-files.ts";
import { openFresh } from "./fresh.ts";

const S = "fixture";
const MIN = 60_000;
const person: By = { session: "w", client: "renderer", agent: false, here: true };

const setup = Effect.gen(function* () {
  const db = yield* openFresh(path.join(tempFolder("go-on"), "data"));
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  const { sql } = db;
  const play = yield* makeFilePlay({ sql, files: noTextFiles } as unknown as Parameters<
    typeof makeFilePlay
  >[0]);
  const item = (id: string) =>
    sql`INSERT INTO library_items (site, id, link, shown, chip, newest)
      VALUES (${S}, ${id}, '', 'inside', 'courses', 1)`;
  const pages = makeLibraryPage(
    sql,
    () => new Set(),
    () => Effect.succeed(new Map()),
    () => Effect.succeed(new Map()),
  );
  return {
    sql,
    play,
    /** A download's video or sound, `minutes` long. */
    video: (id: string, minutes = 10) =>
      Effect.gen(function* () {
        yield* item(id);
        yield* sql`INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
            made, volume, stem)
          VALUES (${id}, ${S}, ${id}, 'video', 0, 'General', 1, 'v', 's')`;
        yield* sql`INSERT INTO library_files (result, output, part, volume, path, size, mtime, hash, arrived)
          VALUES (${id}, 'media', '', 'v', ${id}, 1, 1, '', ${JSON.stringify({ duration: minutes * 60 })})`;
      }),
    /** A video of the person's own, in a folder of theirs. */
    own: (id: string) =>
      Effect.gen(function* () {
        yield* item(id);
        yield* sql`INSERT INTO library_folders (id, volume, path, added, state)
          VALUES ('mine', 'v', 'Mine', 1, 'idle')`;
        yield* sql`INSERT INTO library_found (id, folder, path, kind, size, mtime, since, seen_in,
            item_site, item_id, inspect, holds)
          VALUES (${id}, 'mine', ${id}, 'video', 1, 1, 1, 1, ${S}, ${id}, 'done',
            '{"arrived":{"duration":600}}')`;
      }),
    /** A list of things there are, in this order. */
    list: (id: string, kind: string, held: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        yield* item(id);
        yield* sql`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
          VALUES (${S}, ${id}, ${kind}, 0, 0, 1)`;
        for (const [n, h] of held.entries()) {
          yield* sql`INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id,
              is_list, recorded, last_position, first_listed)
            VALUES (${`${id}/${h}`}, ${S}, ${id}, ${S}, ${h}, 0, ${n + 1}, ${n + 1}, 1)`;
          yield* sql`INSERT INTO library_holds (list_site, list_id, site, id, since)
            VALUES (${S}, ${id}, ${S}, ${h}, 1)`;
        }
      }),
    /** Left `minutes` in, a while after whatever was played before. */
    left: (id: string, minutes: number, _tag: "result" | "found_file" = "result") =>
      Effect.andThen(TestClock.adjust("1 minute"), play.left({ _tag, id }, minutes * MIN)),
    mark: (ids: ReadonlyArray<string>, is = true) =>
      Effect.andThen(
        TestClock.adjust("1 minute"),
        play.mark(
          ids.map((id) => ({ site: S, id })),
          is,
          false,
        ),
      ),
    progress: (id: string) => makeGoOn(sql).progress({ site: S, id }),
    /** Each line as `thing`, or `thing in list of whole #number`. */
    goOn: (list?: string) =>
      Effect.gen(function* () {
        const where = {
          goOn: true,
          ...(list === undefined ? {} : { list: [{ site: S, id: list }] }),
        } as unknown as ItemWhere;
        const got = yield* pages.page(where, { by: "recorded" }, undefined, 50);
        if (got === "not_a_page") return yield* Effect.die(got);
        return got.keys.map((k) => {
          const on = [...(got.goesOn?.values() ?? [])].find((g) => g.item.id === k.id);
          if (on?.list === undefined) return k.id;
          if (on.first) return `first ${k.id} in ${on.list.id}`;
          const whole = on.whole === undefined ? "" : ` of ${on.whole.id}`;
          return `${k.id} in ${on.list.id}${whole} #${on.number}`;
        });
      }),
  };
});

it.effect(
  "a list goes on with the part left midway, else with the next that has something to play and isn't taken out, as one line whichever parts were played, and is gone after its last",
  () =>
    Effect.gen(function* () {
      const { sql, video, own, list, left, goOn } = yield* setup;
      for (const id of ["l1", "l2", "l3", "l4", "l5", "e1", "e2", "e3"]) yield* video(id, 4);
      yield* own("l6");
      yield* list("course", "playlist", ["l1", "l2", "l3", "l4", "l5", "l6"]);
      yield* sql`UPDATE library_items SET shown = 'taken_out', taken_out = 1 WHERE id = 'l3'`;
      yield* sql`UPDATE library_files SET not_found = 1 WHERE result = 'l4'`;
      yield* list("s1", "show", ["e1", "e2"]);
      yield* list("s2", "show", ["e3"]);
      yield* list("show", "show", ["s1", "s2"]);
      expect(yield* goOn()).toEqual([]);

      yield* left("l1", 1);
      yield* left("l2", 2);
      expect(yield* goOn()).toEqual(["l2 in course #2"]);
      yield* left("l2", 4);
      expect(yield* goOn()).toEqual(["l5 in course #5"]);
      // A season goes on into the next of its show, which leads as the latest played.
      yield* left("e2", 4);
      expect(yield* goOn()).toEqual(["e3 in s2 of show #1", "l5 in course #5"]);
      yield* left("e3", 4);
      yield* left("l5", 4);
      expect(yield* goOn()).toEqual(["l6 in course #6"]);
      yield* left("l6", 3, "found_file");
      expect(yield* goOn()).toEqual(["l6 in course #6"]);
      yield* left("l6", 10, "found_file");
      expect(yield* goOn()).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a thing in no list, or in a channel, is one to go on with only while left midway and of 5 minutes or more, though asked of the channel itself its next one is; one in two lists counts in the one played besides",
  () =>
    Effect.gen(function* () {
      const { video, list, left, goOn } = yield* setup;
      for (const id of ["film", "c1", "c2", "both", "other"]) yield* video(id, 10);
      yield* video("song", 4);
      yield* list("channel", "channel", ["c1", "c2"]);
      yield* list("first", "playlist", ["both"]);
      yield* list("second", "playlist", ["both", "other"]);
      for (const id of ["film", "song"]) yield* left(id, 2);
      yield* left("c1", 10);
      expect(yield* goOn()).toEqual(["film"]);
      expect(yield* goOn("channel")).toEqual(["c2 in channel #2"]);
      yield* left("c1", 3);
      expect(yield* goOn()).toEqual(["c1", "film"]);
      yield* left("film", 0);
      yield* left("both", 3);
      expect(yield* goOn()).toEqual(["both in first #1", "c1"]);
      yield* left("other", 10);
      yield* left("both", 3);
      expect(yield* goOn()).toEqual(["both in second #1", "c1"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "what the person takes off what to go on with takes its list along, though its next part was never played, and stays off until any of it is played again; an AI agent can't",
  () =>
    Effect.gen(function* () {
      const { play, video, list, left, goOn } = yield* setup;
      for (const id of ["a", "b", "c", "film"]) yield* video(id);
      yield* list("album", "album", ["a", "b", "c"]);
      const takeOff = (id: string, by = person) => play.takeOff({ _tag: "result", id }, by, false);
      yield* left("film", 3);
      yield* left("a", 3);
      yield* left("a", 10);
      expect(yield* goOn()).toEqual(["b in album #2", "film"]);
      expect(yield* takeOff("b", { ...person, agent: true })).toMatchObject({
        code: "person_only",
      });
      expect(yield* takeOff("b")).toMatchObject({ _tag: "changed" });
      expect(yield* goOn()).toEqual(["film"]);
      expect(yield* goOn("album")).toEqual(["first a in album"]);
      yield* takeOff("film");
      expect(yield* goOn()).toEqual([]);
      yield* left("film", 4);
      yield* left("b", 3);
      expect(yield* goOn()).toEqual(["b in album #2", "film"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "what the person marks as played is passed over and never leads a list back: it goes on after what they played last, or, with nothing of it played, after what they marked; a list's mark is on all it holds, and taking a mark off brings the thing back; a list with nothing to go on with, asked for itself, answers its first part, marked or not",
  () =>
    Effect.gen(function* () {
      const { video, own, list, left, mark, goOn } = yield* setup;
      for (const id of ["l1", "l2", "l3", "l4", "l5", "l6", "a1", "a2", "b1"]) yield* video(id);
      yield* own("l7");
      yield* list("course", "playlist", ["l1", "l2", "l3", "l4", "l5", "l6", "l7"]);
      yield* left("l4", 10);
      yield* mark(["l1"]);
      expect(yield* goOn()).toEqual(["l5 in course #5"]);
      yield* mark(["l5", "l6"]);
      expect(yield* goOn()).toEqual(["l7 in course #7"]);
      yield* mark(["l6"], false);
      expect(yield* goOn()).toEqual(["l6 in course #6"]);
      yield* left("l6", 3);
      yield* mark(["l6"]);
      expect(yield* goOn()).toEqual(["l7 in course #7"]);
      expect(yield* mark(["course"])).toMatchObject({ _tag: "changed" });
      expect(yield* goOn()).toEqual([]);
      expect(yield* mark(["course"])).toMatchObject({ _tag: "unchanged" });
      expect(yield* mark(["none"])).toMatchObject({ code: "not_found" });
      // Played again from its start, it goes on as any list does.
      yield* mark(["course"], false);
      yield* left("l1", 10);
      expect(yield* goOn()).toEqual(["l2 in course #2"]);

      yield* list("s1", "show", ["a1", "a2"]);
      yield* list("s2", "show", ["b1"]);
      yield* list("show", "show", ["s1", "s2"]);
      expect(yield* goOn("show")).toEqual(["first a1 in s1"]);
      yield* mark(["a1"]);
      expect(yield* goOn("show")).toEqual(["a2 in s1 of show #2"]);
      yield* mark(["s1"]);
      expect(yield* goOn("show")).toEqual(["b1 in s2 of show #1"]);
      yield* mark(["show"]);
      expect(yield* goOn("show")).toEqual(["first a1 in s1"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a list says how many of its videos were played to their end and how long the rest still go on, those of its sections included, one left midway by what is left of it and one taken out or whose file is gone not at all, unless that was played, once any was played; one played to its end still was as it plays again, until the person takes that back",
  () =>
    Effect.gen(function* () {
      const { sql, video, own, list, left, mark, progress } = yield* setup;
      for (const id of ["a", "b", "c", "out"]) yield* video(id, 20);
      yield* own("mine");
      yield* list("s1", "show", ["a", "b"]);
      yield* list("s2", "show", ["c", "mine", "out"]);
      yield* list("course", "show", ["s1", "s2"]);
      yield* sql`UPDATE library_items SET shown = 'taken_out', taken_out = 1 WHERE id = 'out'`;
      expect(yield* progress("course")).toBeUndefined();
      yield* left("b", 5);
      expect(yield* progress("course")).toEqual({ played: 0, of: 4, left: 65 * MIN });
      yield* left("b", 20);
      yield* mark(["a"]);
      expect(yield* progress("course")).toEqual({ played: 2, of: 4, left: 30 * MIN });
      yield* left("b", 5);
      expect(yield* progress("course")).toEqual({ played: 2, of: 4, left: 30 * MIN });
      yield* left("b", 0);
      expect(yield* progress("course")).toEqual({ played: 2, of: 4, left: 30 * MIN });
      yield* mark(["b"], false);
      expect(yield* progress("course")).toMatchObject({ played: 1 });
      yield* mark(["b"]);
      expect(yield* progress("s2")).toBeUndefined();
      yield* sql`UPDATE library_files SET not_found = 1 WHERE result IN ('a', 'c')`;
      yield* sql`UPDATE library_found SET inspect = 'failed' WHERE id = 'mine'`;
      expect(yield* progress("course")).toEqual({ played: 2, of: 2, left: 0 });
    }).pipe(Effect.scoped),
);
