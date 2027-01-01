// Playing a file from the disk (ARCHITECTURE.md, Texts and answers), and showing
// a document that lies beside one: an address only the session that asked knows
// (file-serving.ts, whose rules hold for both); where each
// file was left, and when its text was last opened (migrations/reading.ts,
// `play_places`), which tell no client anything, so no list moves with them: a
// `find` of what was read has both (library.ts, `itemsRead`), and one of what to
// go on with is worked out from them (go-on.ts).
//
// What callers rely on:
// - A session plays one file and shows one document, each beside the other.

import * as path from "node:path";
import { Effect, type Scope } from "effect";
import type { SqlError as Sql } from "effect/sql";
import { isShowable } from "./beside-files.ts";
import { makeServing, notOpened } from "./file-serving.ts";
import { makeGoOn } from "./go-on.ts";
import type { ItemKey } from "./library.ts";
import type { By, Did, FileOwner, FileSeen, Offered } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import type { TextFiles } from "./text-files.ts";
import { now } from "./time.ts";

type SqlError = Sql.SqlError;

export interface FilePlay {
  /** Answers with the report's `playback` and `leftAt` in `more`. */
  readonly play: (of: FileOwner, by: By, dryRun: boolean) => Effect.Effect<Did, SqlError>;
  /** Ends the session's playback of it. */
  readonly stop: (of: FileOwner, by: By) => Effect.Effect<Did, SqlError>;
  /** Shows the session the document `id` beside the person's videos: its report's `document` in `more`. */
  readonly show: (id: string, by: By, dryRun: boolean) => Effect.Effect<Did, SqlError>;
  /** Ends the session's showing of it. */
  readonly hide: (id: string, by: By) => Effect.Effect<Did, SqlError>;
  /** `at`, in milliseconds of the file; at its start it counts as never played, and close to its end as played to it. */
  readonly left: (of: FileOwner, at: number) => Effect.Effect<Did, SqlError>;
  /**
   * These things, and what the lists among them hold, count as played to their
   * end, or, `is` false, as never played.  One that is so already stays as it is.
   */
  readonly mark: (
    things: ReadonlyArray<ItemKey>,
    is: boolean,
    dryRun: boolean,
  ) => Effect.Effect<Did, SqlError>;
  /** Its thing, with the list it goes on in, is no more among what the person can go on with (go-on.ts). */
  readonly takeOff: (of: FileOwner, by: By, dryRun: boolean) => Effect.Effect<Did, SqlError>;
  /** Its text was opened by the person, or, `is` false, its thing is no more among those they read. */
  readonly read: (of: FileOwner, is: boolean, by: By) => Effect.Effect<Did, SqlError>;
  /**
   * Before the file goes to the trash or is remade: ends once nothing here
   * holds it open.  A play asked for after it, while the record still has the
   * file, opens it again; the window stops that one as the record changes.
   */
  readonly leaving: (of: FileOwner) => Effect.Effect<void>;
  /** What it offers on a file, among its record's actions; called for every row of a list, so from memory. */
  readonly offers: (seen: FileSeen) => ReadonlyArray<Offered>;
}

/** For a core that leaves playing out. */
export const noFilePlay: FilePlay = {
  play: () => Effect.succeed({ _tag: "skipped", code: "not_built", params: {} }),
  stop: () => Effect.succeed({ _tag: "unchanged" }),
  show: () => Effect.succeed({ _tag: "skipped", code: "not_built", params: {} }),
  hide: () => Effect.succeed({ _tag: "unchanged" }),
  left: () => Effect.succeed({ _tag: "unchanged" }),
  mark: () => Effect.succeed({ _tag: "unchanged" }),
  takeOff: () => Effect.succeed({ _tag: "unchanged" }),
  read: () => Effect.succeed({ _tag: "unchanged" }),
  leaving: () => Effect.void,
  offers: () => [],
};

/** How close to its end a file counts as played to it, at most. */
const END_MS = 30_000;

// A media element goes by the bytes; the name says only which kind it is.
const mimes: { readonly [ending: string]: string } = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".m4a": "audio/mp4",
  ".m4b": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".aac": "audio/aac",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".oga": "audio/ogg",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
};

const gone: Did = { _tag: "skipped", code: "not_found", params: {} };

/** Made once, for as long as the core runs (parts.ts). */
export const makeFilePlay = ({
  sql,
  host,
  library,
  playback,
  files,
  folders,
}: PartDeps & { readonly files: TextFiles }): Effect.Effect<FilePlay, never, Scope.Scope> =>
  Effect.sync(() => {
    const playing = makeServing({ host, playback }, "play");
    const showing = makeServing({ host, playback }, "show");
    const document = (id: string) => ({ _tag: "beside_file", id });

    // Where the file is now, or why it can't be played.
    const placeOf = (of: FileOwner): Effect.Effect<string | Did, unknown> =>
      of._tag === "found_file"
        ? Effect.map(files.fileAt(of.id), (at) =>
            at === undefined ? gone : at.driveAway ? notOpened("offline") : at.path,
          )
        : Effect.map(library.mainFile(of.id), (main) =>
            main === undefined || main.state === "deleted"
              ? gone
              : main.state === "offline"
                ? notOpened("offline")
                : main.state !== "present" || main.path === undefined
                  ? notOpened("no_file")
                  : main.path,
          );

    // How long the file plays, in milliseconds, where that was read from it.
    const lengthOf = (of: FileOwner) =>
      Effect.map(
        of._tag === "result"
          ? sql<{ readonly ms: number | null }>`
              SELECT max(arrived ->> '$.duration') * 1000 AS ms FROM library_files
              WHERE result = ${of.id} AND output = 'media'`
          : sql<{ readonly ms: number | null }>`
              SELECT lasts AS ms FROM library_readable_files WHERE id = ${of.id}`,
        (rows) => rows[0]?.ms ?? undefined,
      );

    const known = <A>(e: Effect.Effect<A, unknown>) => e as Effect.Effect<A, SqlError>;
    // What its player is told of a file: how long it plays, and where it was left.
    const aboutPlay = (of: FileOwner) =>
      Effect.gen(function* () {
        const length = (yield* lengthOf(of)) ?? 0;
        const [left] = yield* sql<{ readonly at: number }>`
          SELECT at FROM play_places WHERE owner = ${of.id} AND at IS NOT NULL`;
        return {
          mime: (file: string) =>
            mimes[path.extname(file).toLowerCase()] ?? "application/octet-stream",
          seconds: length / 1000,
          more: (media: string) => ({
            playback: { media, duration: Math.round(length), captions: [] },
            ...(left === undefined ? {} : { leftAt: left.at }),
          }),
        };
      });
    const documentAt = (id: string) =>
      Effect.map(folders?.besideAt(id) ?? Effect.succeed(undefined), (at): string | Did =>
        at === undefined
          ? gone
          : at.driveAway
            ? notOpened("offline")
            : isShowable(at.path)
              ? at.path
              : notOpened("not_shown"),
      );

    const goOn = makeGoOn(sql);
    type Kept = "at" | "played" | "off" | "marked" | "done" | "read";
    const all: ReadonlyArray<Kept> = ["at", "played", "off", "marked", "done", "read"];
    // Some of what is kept of a file, beside the rest.
    const keep = (of: FileOwner, set: { readonly [K in Kept]?: number | null }) => {
      const [table, column] =
        of._tag === "result"
          ? (["library_results", "result"] as const)
          : (["library_found", "found"] as const);
      const names = all.filter((k) => set[k] !== undefined);
      // Nothing for a file forgotten meanwhile.
      return sql`INSERT INTO play_places (${sql.csv([column, ...names].map((k) => sql`${sql(k)}`))})
        SELECT ${sql.csv([sql`id`, ...names.map((k) => sql`${set[k]!}`)])}
        FROM ${sql(table)} WHERE id = ${of.id}
        ON CONFLICT (owner) DO UPDATE SET
          ${sql.csv(names.map((k) => sql`${sql(k)} = excluded.${sql(k)}`))}`;
    };
    const forget = (ids: ReadonlyArray<string>, what: ReadonlyArray<Kept>) => {
      const those = sql`owner IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
      const rest = all.filter((k) => !what.includes(k)).map((k) => sql`${sql(k)} IS NULL`);
      return sql.withTransaction(
        Effect.andThen(
          sql`DELETE FROM play_places WHERE ${sql.and([those, ...rest])}`,
          sql`UPDATE play_places SET ${sql.csv(what.map((k) => sql`${sql(k)} = NULL`))}
            WHERE ${those}`,
        ),
      );
    };

    // The files of the same thing, which is read or not whichever of them was opened.
    const beside = (of: FileOwner) =>
      Effect.map(
        sql<{ readonly id: string }>`
          WITH its AS (
            SELECT item_site AS site, item_id AS id FROM library_results WHERE id = ${of.id}
            UNION ALL SELECT item_site, item_id FROM library_found WHERE id = ${of.id})
          SELECT r.id FROM its JOIN library_results r ON r.item_site = its.site AND r.item_id = its.id
          UNION ALL
          SELECT f.id FROM its JOIN library_found f ON f.item_site = its.site AND f.item_id = its.id`,
        (rows) => [of.id, ...rows.map((r) => r.id)],
      );

    return {
      play: (of, by, dryRun) =>
        known(playing.serve({ of, by, dryRun, place: placeOf(of), about: aboutPlay(of) })),
      stop: playing.stop,
      show: (id, by, dryRun) =>
        known(
          showing.serve({
            of: document(id),
            by,
            dryRun,
            place: documentAt(id),
            about: Effect.succeed({
              mime: () => "application/pdf",
              seconds: 0,
              more: (address, size) => ({ document: { path: address, size } }),
            }),
          }),
        ),
      hide: (id, by) => showing.stop(document(id), by),
      left: (of, at) =>
        Effect.gen(function* () {
          const length = yield* lengthOf(of);
          // A short file's end is its last tenth, or its middle would count as one.
          const end = length === undefined ? undefined : length - Math.min(END_MS, length / 10);
          const ended = end !== undefined && at > end;
          if (at > 0)
            yield* keep(of, {
              at: ended ? null : Math.round(at),
              played: yield* now,
              off: null,
              marked: null,
              ...(ended ? { done: 1 } : {}),
            });
          else {
            yield* sql`UPDATE play_places SET at = NULL WHERE owner = ${of.id} AND done = 1`;
            const [done] =
              yield* sql`SELECT 1 FROM play_places WHERE owner = ${of.id} AND done = 1`;
            if (done === undefined) yield* forget([of.id], ["at", "played", "off", "marked"]);
          }
          return { _tag: "unchanged" };
        }),
      mark: (things, is, dryRun) =>
        sql.withTransaction(
          Effect.gen(function* () {
            // Of a thing with several files, each, so that whichever stays says it.
            const those = yield* sql<{
              readonly result: string | null;
              readonly found: string | null;
            }>`
              WITH RECURSIVE those (site, id) AS (
                SELECT value ->> 'site', value ->> 'id' FROM json_each(${JSON.stringify(
                  things.map(({ site, id }) => ({ site, id })),
                )})
                UNION SELECT h.site, h.id FROM those t
                  CROSS JOIN library_holds h ON h.list_site = t.site AND h.list_id = t.id
                  CROSS JOIN library_items i ON i.site = h.site AND i.id = h.id
                  WHERE i.shown IN ('entry', 'inside')),
              files (result, found) AS (
                SELECT r.id, NULL FROM those t
                  CROSS JOIN library_results r ON r.item_site = t.site AND r.item_id = t.id
                  WHERE r.deleted IS NULL AND r.kind IN ('video', 'audio')
                UNION ALL SELECT NULL, f.id FROM those t
                  CROSS JOIN library_found f ON f.item_site = t.site AND f.item_id = t.id
                  WHERE f.kind IN ('video', 'audio'))
              SELECT f.result, f.found FROM files f
              LEFT JOIN play_places p ON p.owner = coalesce(f.result, f.found)
              WHERE ${is ? sql`p.played IS NULL OR p.at IS NOT NULL` : sql`p.played IS NOT NULL`}`;
            if (those.length === 0) {
              const known = yield* sql`SELECT 1 FROM library_items WHERE (site, id) IN (
                SELECT value ->> 'site', value ->> 'id' FROM json_each(${JSON.stringify(
                  things.map(({ site, id }) => ({ site, id })),
                )})) LIMIT 1`;
              return known.length === 0 ? gone : ({ _tag: "unchanged" } as const);
            }
            if (!dryRun && is)
              yield* sql`INSERT INTO play_places (result, found, played, marked, done)
                SELECT value ->> 'result', value ->> 'found', ${yield* now}, 1, 1
                FROM json_each(${JSON.stringify(those)}) WHERE true
                ON CONFLICT (owner) DO UPDATE SET at = NULL, played = excluded.played, marked = 1, done = 1`;
            if (!dryRun && !is)
              yield* forget(
                those.map((t) => (t.result ?? t.found)!),
                ["at", "played", "off", "marked", "done"],
              );
            return { _tag: "changed", fields: ["played"] } as const;
          }),
        ),
      takeOff: (of, by, dryRun) =>
        by.agent
          ? Effect.succeed({ _tag: "skipped", code: "person_only", params: {} })
          : Effect.map(goOn.takeOff(of, dryRun), (took) =>
              took ? { _tag: "changed", fields: ["goOn"] } : { _tag: "unchanged" },
            ),
      read: (of, is, by) =>
        by.agent
          ? Effect.succeed({ _tag: "skipped", code: "person_only", params: {} })
          : Effect.as(
              is
                ? Effect.flatMap(now, (at) => keep(of, { read: at }))
                : Effect.flatMap(beside(of), (its) => forget(its, ["read"])),
              {
                _tag: "unchanged",
              } as const,
            ),
      leaving: playing.leaving,
      offers: ({ record }) =>
        (record["kind"] === "video" || record["kind"] === "audio") &&
        record["state"] === "present" &&
        record["readable"] !== false
          ? [{ code: "play_file", patch: { play: true } }]
          : [],
    };
  });
