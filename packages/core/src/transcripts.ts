// Transcripts: Library's store of what each result says, and each file a
// person had already (`Owner`), and what its site says of a result, its
// description, and search in both
// (ARCHITECTURE.md, Library, "Library keeps every transcript Arroxy
// makes").  `record`, `keep` and `describe` are the writes; `ofResult` and
// `of` say what one has; `matching`, `hits` and `passages` read what it says, and
// `describing`, `described` and `description` its description.  Nothing else
// reads `library_transcripts` or `library_descriptions`, or writes an FTS5
// query.
//
// It owns three things that must agree, which nothing outside knows:
//   * the text as stored: each line one line of `text`, NFC, control
//     characters made spaces, with a separator around each character of a
//     script written without spaces (Chinese, Japanese, Thai, Lao, Khmer,
//     Myanmar), so the index's `unicode61` makes one token per character
//     and any run of them is found as a phrase; Korean, written with
//     spaces, stays whole words, found by their start;
//   * a user's words as a query: every word quoted with `"` doubled, so
//     no input is FTS5 syntax and none raises an error; several words
//     must be said within 20 words of each other (`NEAR`), a phrase in
//     quotes exactly; the last word is a prefix once its last token has
//     three characters;
//     words with no letter or digit are dropped, and nothing is searched
//     when none is left;
//   * the marks `highlight()` puts in the stored text, read into hits:
//     a hit's line is the count of line breaks before its mark.
//
// A result may have several transcripts, one per source and language, one of
// them its current one: one in the spoken language
// before one that isn't, the uploader's captions before the site's
// automatic ones, then the newest.  A search reads them all, and answers the
// current one where that says the words; passages are read of it, unless told
// which.
//
// The lines are kept on the item's own clock.  A result's file may hold less
// of the item, and a found file's subtitles are on its own clock (`Held` as
// if it held the whole), so `hits` and `passages` are told what it holds (`Held`),
// leave out what was said in the rest, and give the file's times.
//
// A rowid is always bound as an integer (`CAST(? AS INTEGER)`): a
// JavaScript number binds as REAL, and FTS5 then drops the rowid
// constraint and answers every matching row.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { Kept } from "@arroxy/engine/processor";
import { clock, type Line, passagesOf, placedLines } from "./media-transcript.ts";
import { type Micros, rfc3339 } from "./time.ts";

/** `file`: subtitles beside or inside a file the person had already. */
export type TranscriptSource = "uploaded" | "automatic" | "file";
export type TranscriptMissing =
  | "no_captions"
  | "no_spoken_captions"
  | "no_language"
  | "captions_not_sent"
  | "too_large"
  | "failed"
  | "had"
  | "not_inside";

// What making a transcript came to: one, made from its source's lines, or
// why there is none.  `madeBy` says what made it (for captions: the site,
// the track's tag and its format).
export type Outcome =
  | {
      readonly _tag: "made";
      readonly source: TranscriptSource;
      readonly language?: string | undefined;
      readonly inSpokenLanguage: boolean;
      readonly madeBy: { readonly [k: string]: unknown };
      readonly lines: ReadonlyArray<Line>;
    }
  | {
      readonly _tag: "missing";
      readonly reason: TranscriptMissing;
      // What stopped it, for `failed`: a hold's or a failure's code and params.
      readonly failure?: { readonly [k: string]: unknown };
      // Those asked for that the site has none in, for `no_language`.
      readonly languages?: ReadonlyArray<string>;
      // Those it has that didn't come, whatever else the reason tells of.
      readonly notSent?: ReadonlyArray<string>;
    };

// What of its item a result's file holds: the stretches, absent for the
// whole, and where its chapters start, in the file's own time.
export interface Held {
  readonly kept?: ReadonlyArray<Kept> | undefined;
  readonly chapters?: ReadonlyArray<number> | undefined;
}
/** Whose a transcript is: a result's, or a file's in a folder of the person's own; read by either's id. */
export type Owner = { readonly result: string } | { readonly found: string };

// Which of an owner's transcripts: absent, its current one.
export interface Which {
  readonly source: string;
  readonly language?: string | undefined;
}

// A stretch of text a search found, in UTF-16 code units, `to` excluded.
export interface Marked {
  readonly from: number;
  readonly to: number;
}
// A moment a transcript says a search's words: from its first line's
// start to its last line's end, in milliseconds, with the words around it
// and where they are marked (records.ts, Hit).
export interface Hit {
  readonly at: number;
  readonly end: number;
  readonly text: string;
  readonly matches: ReadonlyArray<Marked>;
}

// A result, with what of its item its file holds.
export interface Placed {
  readonly id: string;
  readonly held: Held;
}
// A transcript as a search reads it.
interface SearchedTranscript {
  readonly id: number;
  readonly owner: string;
  readonly source: string;
  readonly language: string | null;
  readonly current: number;
  readonly times: Uint8Array;
}

// Hits that start this close to a moment's first are part of it, and a
// line this close to a moment is shown beside it.
export const MERGE_MS = 8000;
// The hits a result's record shows.
export const TOP_HITS = 3;
// About how many characters a hit shows around its match.
export const AROUND = 100;
// How many words apart the words of a search may be said.
export const NEAR = 20;
// How many transcripts a search marks its words in at once: each is whole in memory then.
const AT_ONCE = 200;

const SEP = "\u001f";
const OPEN = "\u0001";
const CLOSE = "\u0002";
const noSpaces =
  "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}";
const unit = new RegExp(`[${noSpaces}]\\p{M}*`, "gu");
const endsNoSpace = new RegExp(`[${noSpaces}]\\p{M}*$`, "u");
// Control characters: the separator, the marks and line breaks are ours,
// and FTS5 reads a NUL as the end of a query.
const ours = /\p{Cc}/gu;

// The marks past 30 on one letter, more than any script writes: sorting them,
// as NFC does, takes time that grows with the square of their number.
const pastMarks = /(?<=\p{M}{30})\p{M}{1,1000}/gu;

// A line's text as stored: one line, NFC, no more marks on a letter than those, no control characters, with the
// separator around each character of a script written without spaces.
const stored = (s: string) =>
  s
    .replace(pastMarks, "")
    .normalize("NFC")
    .replace(ours, " ")
    .replace(unit, (u) => SEP + u + SEP);
// Stored text as shown.
const shown = (s: string) => s.replaceAll(SEP, "");

// A user's words as an FTS5 query, or undefined when they hold nothing to
// search for.
export const queryOf = (words: string): string | undefined => {
  const parts = [...words.normalize("NFC").matchAll(/"([^"]*)"?|([^\s"]+)/g)]
    .map((m) => ({ quoted: m[1] !== undefined, raw: (m[1] ?? m[2]!).trim() }))
    .map((p) => ({ ...p, text: stored(p.raw).replaceAll(SEP, " ").replace(/\s+/g, " ").trim() }))
    .filter((p) => /[\p{L}\p{N}]/u.test(p.text));
  if (parts.length === 0) return undefined;
  const phrases = parts.map((p, i) => {
    const last = /[\p{L}\p{N}\p{M}]+$/u.exec(p.text)?.[0];
    const prefix =
      !p.quoted &&
      i === parts.length - 1 &&
      last !== undefined &&
      [...last].length >= 3 &&
      !endsNoSpace.test(last);
    return `"${p.text.replaceAll('"', '""')}"${prefix ? "*" : ""}`;
  });
  return phrases.length === 1 ? phrases[0] : `NEAR(${phrases.join(" ")}, ${NEAR})`;
};

const timesOf = (lines: ReadonlyArray<Line>) => {
  const a = new Int32Array(lines.length * 2);
  lines.forEach((l, i) => {
    a[i * 2] = l.at;
    a[i * 2 + 1] = l.end;
  });
  return new Uint8Array(a.buffer);
};
// When the `n`th line was said; its text is told apart.
const timeAt = (times: Uint8Array, n: number): Line => {
  const t = new DataView(times.buffer, times.byteOffset, times.byteLength);
  return { at: t.getInt32(n * 8, true), end: t.getInt32(n * 8 + 4, true), text: "" };
};
const linesOf = (text: string, times: Uint8Array): ReadonlyArray<Line> => {
  const t = new DataView(times.buffer, times.byteOffset, times.byteLength);
  return text
    .split("\n")
    .slice(0, times.byteLength / 8)
    .map((s, i) => ({
      at: t.getInt32(i * 8, true),
      end: t.getInt32(i * 8 + 4, true),
      text: shown(s),
    }));
};

// Each line of `highlight()`'s output as shown, with where it is marked;
// a match that runs on past a line break is marked to the line's end,
// and on the next line from its start.
const marksOf = (marked: string) => {
  let open = false;
  return marked.split("\n").map((raw) => {
    let text = "";
    let from = open ? 0 : -1;
    const matches: Array<Marked> = [];
    let starts = false;
    for (const ch of raw) {
      if (ch === OPEN) {
        open = true;
        starts = true;
        from = text.length;
      } else if (ch === CLOSE) {
        open = false;
        if (from >= 0 && text.length > from) matches.push({ from, to: text.length });
        from = -1;
      } else if (ch !== SEP) text += ch;
    }
    if (open && from >= 0 && text.length > from) matches.push({ from, to: text.length });
    return { text, matches, starts };
  });
};

// How far a cut looks for a space before it cuts inside a word, as it
// must in a script written without spaces.
const WORD = 20;
// The words around a moment: `lines` joined, the moment's own from the
// `focus`th, cut to about `AROUND` characters from a little before the
// moment's first match, at word boundaries.
const around = (
  lines: ReadonlyArray<{ readonly text: string; readonly matches: ReadonlyArray<Marked> }>,
  focus: number,
): { readonly text: string; readonly matches: ReadonlyArray<Marked> } => {
  let text = "";
  let own = 0;
  const matches: Array<Marked> = [];
  lines.forEach((l, i) => {
    const gap = text === "" || l.text === "" ? "" : " ";
    const base = text.length + gap.length;
    if (i === focus) own = base;
    text += gap + l.text;
    for (const m of l.matches) matches.push({ from: base + m.from, to: base + m.to });
  });
  const first = matches.find((m) => m.from >= own) ?? matches[0];
  if (text.length <= AROUND || first === undefined) return { text, matches };
  let start = Math.max(0, first.from - Math.floor(AROUND / 4));
  for (let n = 0; start > 0 && n < WORD && !/\s/.test(text[start - 1]!); n++) start--;
  let end = Math.max(Math.min(text.length, start + AROUND), first.to);
  for (let n = 0; end < text.length && n < WORD && !/\s/.test(text[end]!); n++) end++;
  const lead = start > 0 ? "…" : "";
  const shift = lead.length - start;
  return {
    text: lead + text.slice(start, end) + (end < text.length ? "…" : ""),
    matches: matches
      .filter((m) => m.from >= start && m.to <= end)
      .map((m) => ({ from: m.from + shift, to: m.to + shift })),
  };
};

/** The rows `r` of `library_results` with a transcript kept, or, `false`, the videos and sounds with none. */
export const transcribed = (kept: boolean) =>
  kept
    ? "r.id IN (SELECT result FROM library_transcripts WHERE result IS NOT NULL)"
    : `r.kind IN ('video', 'audio') AND r.deleted IS NULL
       AND r.id NOT IN (SELECT result FROM library_transcripts WHERE result IS NOT NULL)`;

/**
 * The rows `i` of `library_items` a file of which, downloaded or in a folder
 * of the person's own, has a transcript kept; `false`, those a video or sound
 * of which was downloaded and no file of which has one.
 */
export const itemTranscribed = (kept: boolean) => {
  // The text itself is never read: both indexes hold all this asks for.
  const has = `SELECT r.item_site, r.item_id FROM library_transcripts t
      JOIN library_results r ON r.id = t.result
    WHERE t.result IS NOT NULL AND r.deleted IS NULL
    UNION ALL SELECT f.item_site, f.item_id FROM library_transcripts t
      JOIN library_found f ON f.id = t.found
    WHERE t.found IS NOT NULL AND f.item_site IS NOT NULL`;
  // Taken away as one set: a NOT IN of thousands took ten times as long.
  return `(i.site, i.id) IN (${
    kept
      ? has
      : `SELECT r.item_site, r.item_id FROM library_results r
           WHERE r.kind IN ('video', 'audio') AND r.deleted IS NULL
         EXCEPT SELECT * FROM (${has})`
  })`;
};

export const makeTranscripts = (sql: SqlClient.SqlClient) => {
  // Marks the result's current transcript, as the comment at the top says.
  const choose = (owner: string) =>
    Effect.gen(function* () {
      yield* sql`UPDATE library_transcripts SET current = 0 WHERE owner = ${owner} AND current = 1`;
      yield* sql`UPDATE library_transcripts SET current = 1 WHERE id = (
        SELECT id FROM library_transcripts WHERE owner = ${owner}
        ORDER BY in_spoken_language DESC, source = 'uploaded' DESC, made DESC, id DESC
        LIMIT 1)`;
    });
  const textOf = (owner: string, which?: Which) =>
    Effect.map(
      sql<{
        id: number;
        found: string | null;
        text: string;
        times: Uint8Array;
        source: string;
        language: string | null;
        in_spoken_language: number;
      }>`
        SELECT id, found, text, times, source, language, in_spoken_language FROM library_transcripts WHERE owner = ${owner} AND ${
          which === undefined
            ? sql`current = 1`
            : sql`source = ${which.source} AND language IS ${which.language ?? null}`
        }`,
      (rows) => rows[0],
    );
  // `highlight()` of each of these transcripts that says `query`, by id.
  // One read finds the words once for all of them: each read of its own would
  // go through every transcript that says a common word again.  `+`: SQLite
  // would otherwise do just that, a rowid at a time.
  const markedIn = (ids: ReadonlyArray<number>, query: string) =>
    Effect.map(
      sql<{ id: number; marked: string }>`
        SELECT rowid AS id, highlight(library_text, 0, char(1), char(2)) AS marked
        FROM library_text WHERE library_text MATCH ${query}
          AND +rowid IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
      (rows) => new Map(rows.map((r) => [r.id, r.marked])),
    );

  // Keeps one an owner has, not yet its current one (`choose`).
  const insert = (o: Owner, made: Extract<Outcome, { _tag: "made" }>, at: Micros) => {
    const [result, found] = "result" in o ? [o.result, null] : [null, o.found];
    return sql`INSERT INTO library_transcripts
      (result, found, source, language, in_spoken_language, made_by, timed_to, made, current, text, times)
      VALUES (${result}, ${found}, ${made.source}, ${made.language ?? null},
        ${made.inSpokenLanguage ? 1 : 0}, ${JSON.stringify(made.madeBy)}, ${found}, ${at}, 0,
        ${made.lines.map((l) => stored(l.text)).join("\n")}, ${timesOf(made.lines)})`;
  };
  // The transcripts an owner has, its current one first.
  const listOf = (owner: string) =>
    Effect.map(
      sql<{
        source: string;
        language: string | null;
        in_spoken_language: number;
        made: number;
        current: number;
        times: Uint8Array;
      }>`SELECT source, language, in_spoken_language, made, current, times
        FROM library_transcripts WHERE owner = ${owner} ORDER BY current DESC, made DESC, id DESC`,
      (rows) =>
        rows.map((r) => {
          const t = new DataView(r.times.buffer, r.times.byteOffset, r.times.byteLength);
          return {
            source: r.source as TranscriptSource,
            ...(r.language === null ? {} : { language: r.language }),
            inSpokenLanguage: r.in_spoken_language === 1,
            made: rfc3339(r.made as Micros),
            current: r.current === 1,
            duration: t.byteLength === 0 ? 0 : t.getInt32(t.byteLength - 4, true),
          };
        }),
    );

  // For each result, what `of` makes of the first of its transcripts that
  // says `words`, its current one first, for which it makes anything.
  const eachSaying = <A>(
    results: ReadonlyArray<Placed>,
    words: string,
    of: (t: SearchedTranscript, marked: string, held: Held) => A | undefined,
  ) =>
    Effect.gen(function* () {
      const out = new Map<string, A>();
      const query = queryOf(words);
      if (query === undefined || results.length === 0) return out;
      const held = new Map(results.map((r) => [r.id, r.held]));
      const kept = yield* sql<SearchedTranscript>`
        SELECT id, owner, source, language, current, times FROM library_transcripts
        WHERE owner IN (SELECT value FROM json_each(${JSON.stringify([...held.keys()])}))
        ORDER BY current DESC, made DESC, id DESC`;
      for (let i = 0; i < kept.length; i += AT_ONCE) {
        const some = kept.slice(i, i + AT_ONCE).filter((t) => !out.has(t.owner));
        const marked = yield* markedIn(
          some.map((t) => t.id),
          query,
        );
        for (const t of some) {
          const said = marked.get(t.id);
          if (said === undefined || out.has(t.owner)) continue;
          const made = of(t, said, held.get(t.owner)!);
          if (made !== undefined) out.set(t.owner, made);
        }
      }
      return out;
    });

  // Whether a marked transcript says it in what its file holds.
  const saidIn = (t: SearchedTranscript, marked: string, held: Held) => {
    const { times } = t;
    let line = 0;
    let seen = 0;
    for (let at = marked.indexOf(OPEN); at >= 0; at = marked.indexOf(OPEN, at + 1)) {
      for (let n = marked.indexOf("\n", seen); n >= 0 && n < at; n = marked.indexOf("\n", seen)) {
        line++;
        seen = n + 1;
      }
      if (placedLines([timeAt(times, line)], held.kept).length > 0) return true;
    }
    return undefined;
  };

  // Where a marked transcript says it in what its file holds.
  const hitsIn = (t: SearchedTranscript, marked: string, held: Held) => {
    const lines = placedLines(
      Array.from({ length: t.times.byteLength / 8 }, (_, i) => timeAt(t.times, i)),
      held.kept,
    );
    const every = marksOf(marked);
    const marks = lines.map((l) => every[l.line]!);
    const moments: Array<{ first: number; last: number }> = [];
    marks.forEach((m, i) => {
      const prev = moments.at(-1);
      // A match run on from the line before ends its moment here.
      if (!m.starts) {
        if (m.matches.length > 0 && prev?.last === i - 1) prev.last = i;
        return;
      }
      if (prev !== undefined && lines[i]!.at - lines[prev.first]!.at <= MERGE_MS) prev.last = i;
      else moments.push({ first: i, last: i });
    });
    if (moments.length === 0) return undefined;
    return {
      ...(t.current === 1
        ? {}
        : {
            transcript: {
              source: t.source as TranscriptSource,
              ...(t.language === null ? {} : { language: t.language }),
            },
          }),
      count: moments.length,
      top: moments.slice(0, TOP_HITS).map(({ first, last }): Hit => {
        const near = (i: number) =>
          lines[i] !== undefined &&
          lines[i]!.end >= lines[first]!.at - MERGE_MS &&
          lines[i]!.at <= lines[last]!.end + MERGE_MS;
        const from = near(first - 1) ? first - 1 : first;
        const to = near(last + 1) ? last + 1 : last;
        return {
          at: lines[first]!.at,
          end: lines[last]!.end,
          ...around(marks.slice(from, to + 1), first - from),
        };
      }),
    };
  };

  return {
    // Records what making a result's transcript came to, at `at`: a
    // transcript replaces the one from the same source in the same
    // language and clears why there was none; no transcript records why and
    // when, in place of what was said before and beside any it has.
    // `batch`: the choices, where it was asked for with several (tasks.ts, "A
    // result's own task").
    record: (result: string, outcome: Outcome, at: Micros, batch?: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (outcome._tag === "missing") {
            yield* sql`INSERT OR REPLACE INTO library_transcript_checks
              (result, reason, at, failure, languages, not_sent, batch)
              VALUES (${result}, ${outcome.reason}, ${at},
                ${outcome.failure === undefined ? null : JSON.stringify(outcome.failure)},
                ${outcome.languages === undefined ? null : JSON.stringify(outcome.languages)},
                ${outcome.notSent === undefined ? null : JSON.stringify(outcome.notSent)},
                ${batch ?? null})`;
            return;
          }
          yield* sql`DELETE FROM library_transcripts WHERE result = ${result}
            AND source = ${outcome.source} AND language IS ${outcome.language ?? null}`;
          yield* sql`DELETE FROM library_transcript_checks WHERE result = ${result}`;
          yield* insert({ result }, outcome, at);
          yield* choose(result);
        }),
      ),

    // Keeps these as all a found file says, in place of what it said before.
    keep: (found: string, texts: ReadonlyArray<Extract<Outcome, { _tag: "made" }>>, at: Micros) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM library_transcripts WHERE found = ${found}`;
          for (const t of texts) yield* insert({ found }, t, at);
          yield* choose(found);
        }),
      ),

    // Whether a result keeps a transcript of each of `tracks`.
    has: (
      result: string,
      tracks: ReadonlyArray<{ readonly language?: string; readonly automatic: boolean }>,
    ) =>
      Effect.map(
        sql<{ source: string; language: string | null }>`
          SELECT source, language FROM library_transcripts WHERE owner = ${result}`,
        (rows) =>
          rows.length > 0 &&
          tracks.every((t) =>
            rows.some(
              (r) =>
                r.source === (t.automatic ? "automatic" : "uploaded") &&
                r.language === (t.language ?? null),
            ),
          ),
      ),

    // Keeps what its site says of a result, in place of what was kept
    // before; nothing with no word in it.
    describe: (result: string, text: string) =>
      sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM library_descriptions WHERE result = ${result}`;
          if (!/[\p{L}\p{N}]/u.test(text)) return;
          yield* sql`INSERT INTO library_descriptions (result, text)
            VALUES (${result}, ${text
              .trim()
              .split(/\r\n|\r|\n/)
              .map(stored)
              .join("\n")})`;
        }),
      ),
    // Keeps for a result made from others what the first of them that has any says.
    describeAsSource: (result: string) =>
      sql`INSERT OR IGNORE INTO library_descriptions (result, text)
        SELECT r.id, d.text FROM library_results r
          JOIN json_each(r.made_from, '$.results') f
          JOIN library_descriptions d ON d.result = f.value
        WHERE r.id = ${result} ORDER BY f.key LIMIT 1`,
    // It whole, as its site wrote it.
    description: (result: string) =>
      Effect.map(
        sql<{ text: string }>`SELECT text FROM library_descriptions WHERE result = ${result}`,
        (rows) => (rows[0] === undefined ? undefined : shown(rows[0].text)),
      ),
    // The results whose description says `words`, each with how well.
    describing: (words: string) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        if (query === undefined) return undefined;
        const rows = yield* sql<{ result: string; rank: number }>`
          SELECT d.result, f.rank FROM library_described f
          JOIN library_descriptions d ON d.id = f.rowid WHERE library_described MATCH ${query}`;
        return new Map(rows.map((r) => [r.result, r.rank]));
      }),
    // The words around the first place each of these results' descriptions
    // says `words`, marked; none for one that doesn't.
    described: (results: ReadonlyArray<string>, words: string) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        if (query === undefined || results.length === 0) return new Map<string, never>();
        const rows = yield* sql<{ result: string; marked: string }>`
          SELECT d.result, highlight(library_described, 0, char(1), char(2)) AS marked
          FROM library_described f JOIN library_descriptions d ON d.id = +f.rowid
          WHERE library_described MATCH ${query}
            AND d.result IN (SELECT value FROM json_each(${JSON.stringify(results)}))`;
        return new Map(
          rows.flatMap((r) => {
            const lines = marksOf(r.marked);
            const first = lines.findIndex((l) => l.matches.length > 0);
            return first < 0 ? [] : [[r.result, around(lines.slice(first, first + 2), 0)] as const];
          }),
        );
      }),

    // Forgets what a result says, why it had no transcript and its
    // description, as removing it does.
    // Answers whether a batch had left it without some.
    forget: (result: string) =>
      Effect.gen(function* () {
        yield* sql`DELETE FROM library_descriptions WHERE result = ${result}`;
        yield* sql`DELETE FROM library_transcripts WHERE result = ${result}`;
        const checks = yield* sql<{ batch: string | null }>`
          DELETE FROM library_transcript_checks WHERE result = ${result} RETURNING batch`;
        return checks.some((c) => c.batch !== null);
      }),

    of: listOf,
    // What a result has: its transcripts, current first, and why it has
    // none, when that was found.
    ofResult: (result: string) =>
      Effect.gen(function* () {
        const check = (yield* sql<{
          reason: string;
          at: number;
          failure: string | null;
          languages: string | null;
          not_sent: string | null;
        }>`SELECT reason, at, failure, languages, not_sent FROM library_transcript_checks WHERE result = ${result}`)[0];
        return {
          transcripts: yield* listOf(result),
          ...(check === undefined
            ? {}
            : {
                checked: {
                  reason: check.reason as TranscriptMissing,
                  at: rfc3339(check.at as Micros),
                  ...(check.failure === null
                    ? {}
                    : { failure: JSON.parse(check.failure) as object }),
                  ...(check.languages === null
                    ? {}
                    : { languages: JSON.parse(check.languages) as ReadonlyArray<string> }),
                  ...(check.not_sent === null
                    ? {}
                    : { notSent: JSON.parse(check.not_sent) as ReadonlyArray<string> }),
                },
              }),
        };
      }),

    // The results a transcript of which says `words`, each with how well
    // the one that `hits` answers does (bm25: lower is better); undefined when `words` hold nothing
    // to search for.
    matching: (words: string) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        if (query === undefined) return undefined;
        const rows = yield* sql<{ owner: string; rank: number }>`
          SELECT t.owner, f.rank FROM library_text f
          JOIN library_transcripts t ON t.id = f.rowid
          WHERE library_text MATCH ${query} ORDER BY t.current, t.made, t.id`;
        // The last of an owner's is its current one, else its newest.
        return new Map(rows.map((r) => [r.owner, r.rank]));
      }),

    // Where each of these results' transcripts says `words`: how many moments,
    // and the first `TOP_HITS` in time order, each with its line's time and the
    // words around it, and which transcript, where not the current one; none
    // for one whose file holds nothing that says them.
    hits: (results: ReadonlyArray<Placed>, words: string) => eachSaying(results, words, hitsIn),
    // Those of these results whose file holds something that says `words`.
    saying: (results: ReadonlyArray<Placed>, words: string) =>
      Effect.map(eachSaying(results, words, saidIn), (said) => new Set(said.keys())),

    // A result's transcript whole, line by line as its file holds it, with
    // where it came from; undefined for one it hasn't.
    text: (result: string, which: Which | undefined, held: Held = {}) =>
      Effect.map(textOf(result, which), (row) =>
        row === undefined
          ? undefined
          : {
              source: row.source as TranscriptSource,
              ...(row.language === null ? {} : { language: row.language }),
              inSpokenLanguage: row.in_spoken_language === 1,
              lines: placedLines(linesOf(row.text, row.times), held.kept),
            },
      ),

    // A result's transcript as passages (media-transcript.ts) in time order,
    // as its file holds it: those that end after `from` and start before
    // `to`, and with `words`, only those that say them, marked.  Each is
    // placed by when it starts, and `record` makes the one asked for
    // (records.ts, PassageRecord), so a page of ten hours of talk costs its
    // own few.
    passages: (
      owner: string,
      where: {
        readonly from?: number | undefined;
        readonly to?: number | undefined;
        readonly words?: string | undefined;
        readonly transcript?: Which | undefined;
      },
      held: Held = {},
    ) =>
      Effect.gen(function* () {
        const row = yield* textOf(owner, where.transcript);
        if (row === undefined) return [];
        const lines = placedLines(linesOf(row.text, row.times), held.kept);
        let marks: ReadonlyArray<ReadonlyArray<Marked>> | undefined;
        if (where.words !== undefined) {
          const query = queryOf(where.words);
          const marked =
            query === undefined ? undefined : (yield* markedIn([row.id], query)).get(row.id);
          if (marked === undefined) return [];
          const every = marksOf(marked);
          marks = lines.map((l) => every[l.line]!.matches);
        }
        // Another text, or the same one timed anew, once its file is cut.
        const revision = `${row.id}.${(held.kept ?? []).reduce((n, k) => n + k.from * 2 + (k.to ?? 0), 0)}`;
        return passagesOf(lines, held.chapters)
          .filter(
            (p) =>
              (where.from === undefined || p.end > where.from) &&
              (where.to === undefined || p.at < where.to) &&
              (marks === undefined || marks.slice(p.first, p.last + 1).some((m) => m.length > 0)),
          )
          .map((p) => ({
            at: p.at,
            record: () => {
              let text = "";
              const matches: Array<Marked> = [];
              for (let i = p.first; i <= p.last; i++) {
                const line = lines[i]!.text;
                const gap = text === "" || line === "" ? "" : " ";
                const base = text.length + gap.length;
                text += gap + line;
                for (const m of marks?.[i] ?? [])
                  matches.push({ from: base + m.from, to: base + m.to });
              }
              return {
                _tag: "passage" as const,
                ref: {
                  _tag: "passage",
                  result: owner,
                  at: p.at,
                  ...(where.transcript === undefined ? {} : { transcript: where.transcript }),
                } as const,
                revision,
                message: clock(p.at),
                notices: [],
                actions: [],
                result: { _tag: "result", id: owner } as const,
                ...(row.found === null ? {} : { found: { _tag: "found_file", id: row.found } }),
                at: p.at,
                end: p.end,
                text,
                ...(marks === undefined ? {} : { matches }),
              };
            },
          }));
      }),
  };
};
export type Transcripts = ReturnType<typeof makeTranscripts>;
