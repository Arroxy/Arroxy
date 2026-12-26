// Transcripts: Library's store of what each result says, and search in it
// (ARCHITECTURE.md, Library, "Library keeps every transcript Arroxy
// makes").  `record` is the one write; `ofResult` says what a result
// has; `matching`, `hits` and `passages` read.  Nothing else reads
// `library_transcripts` or writes an FTS5 query.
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
// A result may have several transcripts, one per source and language;
// search reads its current one, and so do passages, unless told which: one in the spoken language
// before one that isn't, the uploader's captions before the site's
// automatic ones, then the newest.
//
// The lines are kept on the item's own clock.  A result's file may hold less
// of the item, so `hits` and `passages` are told what it holds (`Held`),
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

export type TranscriptSource = "uploaded" | "automatic";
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
// Which of a result's transcripts: absent, its current one.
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

// Hits that start this close to a moment's first are part of it, and a
// line this close to a moment is shown beside it.
export const MERGE_MS = 8000;
// The hits a result's record shows.
export const TOP_HITS = 3;
// About how many characters a hit shows around its match.
export const AROUND = 100;
// How many words apart the words of a search may be said.
export const NEAR = 20;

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

export const makeTranscripts = (sql: SqlClient.SqlClient) => {
  // Marks the result's current transcript, as the comment at the top says.
  const choose = (result: string) =>
    Effect.gen(function* () {
      yield* sql`UPDATE library_transcripts SET current = 0 WHERE result = ${result} AND current = 1`;
      yield* sql`UPDATE library_transcripts SET current = 1 WHERE id = (
        SELECT id FROM library_transcripts WHERE result = ${result}
        ORDER BY in_spoken_language DESC, source = 'uploaded' DESC, made DESC, id DESC
        LIMIT 1)`;
    });
  const textOf = (result: string, which?: Which) =>
    Effect.map(
      sql<{
        id: number;
        text: string;
        times: Uint8Array;
        source: string;
        language: string | null;
        in_spoken_language: number;
      }>`
        SELECT id, text, times, source, language, in_spoken_language FROM library_transcripts WHERE result = ${result} AND ${
          which === undefined
            ? sql`current = 1`
            : sql`source = ${which.source} AND language IS ${which.language ?? null}`
        }`,
      (rows) => rows[0],
    );
  const markedIn = (id: number, query: string) =>
    Effect.map(
      sql<{ marked: string }>`
        SELECT highlight(library_text, 0, char(1), char(2)) AS marked FROM library_text
        WHERE library_text MATCH ${query} AND rowid = CAST(${id} AS INTEGER)`,
      (rows) => rows[0]?.marked,
    );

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
          yield* sql`INSERT INTO library_transcripts
            (result, source, language, in_spoken_language, made_by, made, current, text, times)
            VALUES (${result}, ${outcome.source}, ${outcome.language ?? null},
              ${outcome.inSpokenLanguage ? 1 : 0}, ${JSON.stringify(outcome.madeBy)},
              ${at}, 0,
              ${outcome.lines.map((l) => stored(l.text)).join("\n")}, ${timesOf(outcome.lines)})`;
          yield* choose(result);
        }),
      ),

    // Whether a result keeps a transcript of each of `tracks`.
    has: (
      result: string,
      tracks: ReadonlyArray<{ readonly language?: string; readonly automatic: boolean }>,
    ) =>
      Effect.map(
        sql<{ source: string; language: string | null }>`
          SELECT source, language FROM library_transcripts WHERE result = ${result}`,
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

    // Forgets a result's transcripts and why it had none, as removing it does.
    // Answers whether a batch had left it without some.
    forget: (result: string) =>
      Effect.gen(function* () {
        yield* sql`DELETE FROM library_transcripts WHERE result = ${result}`;
        const checks = yield* sql<{ batch: string | null }>`
          DELETE FROM library_transcript_checks WHERE result = ${result} RETURNING batch`;
        return checks.some((c) => c.batch !== null);
      }),

    // What a result has: its transcripts, current first, and why it has
    // none, when that was found.
    ofResult: (result: string) =>
      Effect.gen(function* () {
        const rows = yield* sql<{
          source: string;
          language: string | null;
          in_spoken_language: number;
          made: number;
          current: number;
          times: Uint8Array;
        }>`SELECT source, language, in_spoken_language, made, current, times
          FROM library_transcripts WHERE result = ${result} ORDER BY current DESC, made DESC, id DESC`;
        const check = (yield* sql<{
          reason: string;
          at: number;
          failure: string | null;
          languages: string | null;
          not_sent: string | null;
        }>`SELECT reason, at, failure, languages, not_sent FROM library_transcript_checks WHERE result = ${result}`)[0];
        return {
          transcripts: rows.map((r) => {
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

    // The results whose current transcript says `words`, each with how
    // well (bm25: lower is better); undefined when `words` hold nothing
    // to search for.
    matching: (words: string) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        if (query === undefined) return undefined;
        const rows = yield* sql<{ result: string; rank: number }>`
          SELECT t.result, f.rank FROM library_text f
          JOIN library_transcripts t ON t.id = f.rowid
          WHERE library_text MATCH ${query} AND t.current = 1`;
        return new Map(rows.map((r) => [r.result, r.rank]));
      }),

    // Where a result's current transcript says `words`: how many moments,
    // and the first `TOP_HITS` in time order, each with its line's time
    // and the words around it; undefined when what its file holds doesn't
    // say them.
    hits: (result: string, words: string, held: Held = {}) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        const row = query === undefined ? undefined : yield* textOf(result);
        if (query === undefined || row === undefined) return undefined;
        const marked = yield* markedIn(row.id, query);
        if (marked === undefined) return undefined;
        const lines = placedLines(linesOf(row.text, row.times), held.kept);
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
      }),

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
      result: string,
      where: {
        readonly from?: number | undefined;
        readonly to?: number | undefined;
        readonly words?: string | undefined;
        readonly transcript?: Which | undefined;
      },
      held: Held = {},
    ) =>
      Effect.gen(function* () {
        const row = yield* textOf(result, where.transcript);
        if (row === undefined) return [];
        const lines = placedLines(linesOf(row.text, row.times), held.kept);
        let marks: ReadonlyArray<ReadonlyArray<Marked>> | undefined;
        if (where.words !== undefined) {
          const query = queryOf(where.words);
          const marked = query === undefined ? undefined : yield* markedIn(row.id, query);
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
                  result,
                  at: p.at,
                  ...(where.transcript === undefined ? {} : { transcript: where.transcript }),
                } as const,
                revision,
                message: clock(p.at),
                notices: [],
                actions: [],
                result: { _tag: "result", id: result } as const,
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
