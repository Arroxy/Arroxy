// Which files have a text or can get one, and a person's own file opened by
// itself (ARCHITECTURE.md, Texts and answers).  The Library keeps them; this is
// what the modules of texts and answers, and the front, ask it.
//
// What callers rely on:
// - A file that isn't there is skipped `not_found`, here and by every module that
//   takes a `FileOwner`.
// - A file opened by itself is read and never changed.  Opened twice, or found
//   later in a folder of the person's, it stays one record.
// - Whatever forgets a file tells how many texts Arroxy made of it, and the
//   summary and the chat about it, go along (`forgets`), a dry run too.

import { Effect, type Scope } from "effect";
import { SqlError as Sql } from "effect/sql";
import { itemKeyOf } from "./hub.ts";
import type { ItemWhere } from "./library-page.ts";
import { forgetsAny } from "./library-trash.ts";
import type { By, Did, FileOwner, FileSeen, Left, Offered } from "./owned.ts";
import type { PartDeps } from "./parts.ts";
import type { Which } from "./transcripts.ts";

type SqlError = Sql.SqlError;

type Obj = { readonly [k: string]: unknown };

/** The files a set names, and how many of its things have none, by why: `not_found`, or `no_text_from`. */
export interface Picked {
  readonly files: ReadonlyArray<FileOwner>;
  readonly left: ReadonlyArray<Left>;
}

export interface TextFiles {
  /** Opens the file at `path`: `created` is its `found_file`, or the `result` Arroxy downloaded it as. */
  readonly open: (path: string, by: By, dryRun: boolean) => Effect.Effect<Did, SqlError>;
  /** Takes a file opened by itself off the person's list. */
  readonly takeOut: (id: string, by: By, dryRun: boolean) => Effect.Effect<Did, SqlError>;
  /** Forgets one transcript Arroxy made; `which` as the contract's `WhichTranscript`. */
  readonly removeText: (
    of: FileOwner,
    which: Obj,
    by: By,
    dryRun: boolean,
  ) => Effect.Effect<Did, SqlError>;
  /** Where a file of the person's own is now, in a folder of theirs or not; absent for none. */
  readonly fileAt: (
    id: string,
  ) => Effect.Effect<{ readonly path: string; readonly driveAway: boolean } | undefined, SqlError>;
  /**
   * The video or sound file of each thing a set names, each thing once: its
   * newest that has a text, else its newest.  `items`: the contract's
   * `ItemWhere`; `tasks`: downloads, by id, each naming its result.  `words`:
   * for what needs only the words, so subtitles without a video will do.
   */
  readonly pick: (
    of: { readonly items: Obj } | { readonly tasks: ReadonlyArray<string> },
    words: boolean,
  ) => Effect.Effect<Picked, SqlError>;
  /** Every file of the same set a text may be made or translated of, for what ends the work on its texts. */
  readonly all: (
    of: { readonly items: Obj } | { readonly tasks: ReadonlyArray<string> },
  ) => Effect.Effect<ReadonlyArray<FileOwner>, SqlError>;
  /** What it offers on a file, among its record's actions; called for every row of a list, so from memory. */
  readonly offers: (seen: FileSeen) => ReadonlyArray<Offered>;
}

const notBuilt: Did = { _tag: "skipped", code: "not_built", params: {} };
/** Until the Library gives them. */
export const noTextFiles: TextFiles = {
  open: () => Effect.succeed(notBuilt),
  takeOut: () => Effect.succeed(notBuilt),
  removeText: () => Effect.succeed(notBuilt),
  fileAt: () => Effect.succeed(undefined),
  pick: () => Effect.succeed({ files: [], left: [{ code: "not_built", params: {} }] }),
  all: () => Effect.succeed([]),
  offers: () => [],
};

// What the Library and own folders fail with but for the database's own is a fault.
export const known = <A>(e: Effect.Effect<A, unknown>): Effect.Effect<A, SqlError> =>
  Effect.catch(e, (x) => (Sql.isSqlError(x) ? Effect.fail(x) : Effect.die(x)));
const gone: Did = { _tag: "skipped", code: "not_found", params: {} };
const madeHere = ["speech", "translated"];
const absent = (count: number): ReadonlyArray<Left> =>
  count > 0 ? [{ code: "not_found", params: {}, count }] : [];
const noMedia = (count: number): ReadonlyArray<Left> =>
  count > 0 ? [{ code: "no_text_from", params: { why: "no_media" }, count }] : [];

/** Made once, for as long as the core runs (parts.ts). */
export const makeTextFiles = ({
  library,
  folders,
  tasks,
}: PartDeps): Effect.Effect<TextFiles, never, Scope.Scope> =>
  Effect.succeed({
    open: (path, _by, dryRun) =>
      folders === undefined
        ? Effect.succeed(notBuilt)
        : Effect.map(known(folders.open(path, dryRun)), (did): Did => {
            if (did._tag === "not")
              return { _tag: "skipped", code: "not_playable_file", params: { path, why: did.why } };
            const created =
              did._tag === "result"
                ? { _tag: "result", id: did.id }
                : did.id === undefined
                  ? undefined
                  : { _tag: "found_file", id: did.id };
            return {
              _tag: "changed",
              fields: ["path"],
              ...(created === undefined ? {} : { created }),
            };
          }),
    takeOut: (id, _by, dryRun) =>
      folders === undefined
        ? Effect.succeed(notBuilt)
        : Effect.map(known(folders.takeOut(id, dryRun)), (forgets): Did =>
            forgets === undefined
              ? gone
              : {
                  _tag: "removed",
                  ...(forgetsAny(forgets) ? { more: { forgets } } : {}),
                },
          ),
    removeText: (of, which, _by, dryRun) =>
      Effect.map(known(library.removeText(of, which as unknown as Which, dryRun)), (did): Did =>
        did === "removed"
          ? { _tag: "changed", fields: ["transcripts"] }
          : did === "none"
            ? gone
            : { _tag: "skipped", code: "not_made_here", params: {} },
      ),
    fileAt: (id) => (folders === undefined ? Effect.succeed(undefined) : known(folders.fileAt(id))),
    pick: (of, words) =>
      known(
        Effect.gen(function* () {
          if ("tasks" in of) {
            const made = yield* tasks.resultsMade(of.tasks);
            const results = [...made.values()].flat();
            const files = yield* library.filesForText({ results }, { words });
            const media = new Set(
              (yield* library.filesForText({ results }, { every: true, words })).map((f) => f.id),
            );
            const downloads = yield* tasks.downloadsAmong(of.tasks);
            const without = downloads.filter((id) => !made.get(id)?.some((r) => media.has(r)));
            const [id] = of.tasks;
            const isGone =
              of.tasks.length === 1 && !(yield* tasks.exists({ _tag: "task", id: id! }));
            return { files, left: [...absent(isGone ? 1 : 0), ...noMedia(without.length)] };
          }
          const where = of.items as ItemWhere;
          const items = yield* library.items.keys(where);
          const files = yield* library.filesForText({ items }, { words });
          // Of a set by its things alone, each that isn't there; another filter leaves out more.
          const ids = Object.keys(where).length === 1 ? (where.ids ?? []) : [];
          const named = new Set(ids.map(itemKeyOf));
          return {
            files,
            left: [...absent(named.size - items.length), ...noMedia(items.length - files.length)],
          };
        }),
      ),
    all: (of) =>
      known(
        "tasks" in of
          ? Effect.flatMap(tasks.resultsMade(of.tasks), (made) =>
              library.filesForText(
                { results: [...made.values()].flat() },
                { every: true, words: true },
              ),
            )
          : Effect.flatMap(library.items.keys(of.items as ItemWhere), (items) =>
              library.filesForText({ items }, { every: true, words: true }),
            ),
      ),
    offers: ({ of, record }) => [
      ...((record["transcripts"] ?? []) as ReadonlyArray<Which>)
        .filter((t) => madeHere.includes(t.source))
        .map((t): Offered => {
          const language = t.language === undefined ? {} : { language: t.language };
          return {
            code: "remove_text",
            params: { made: t.source, ...language },
            patch: { removeText: { source: t.source, ...language } },
          };
        }),
      ...(of._tag === "found_file" && record["opened"] !== undefined
        ? [{ code: "take_out_file" as const }]
        : []),
    ],
  });
