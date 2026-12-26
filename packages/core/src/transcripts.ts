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
// search and passages read its current one: one in the spoken language
// before one that isn't, the uploader's captions before the site's
// automatic ones, then the newest.
//
// A rowid is always bound as an integer (`CAST(? AS INTEGER)`): a
// JavaScript number binds as REAL, and FTS5 then drops the rowid
// constraint and answers every matching row.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { clock, type Line, passagesOf } from "./media-transcript.ts";
import { type Micros, rfc3339 } from "./time.ts";

export type TranscriptSource = "uploaded" | "automatic";
export type TranscriptMissing = "no_captions" | "no_spoken_captions" | "captions_not_sent";

// What making a transcript came to: one, made from its source's lines, or
// why there is none.  `madeBy` says what made it (for captions: the site,
// the track's tag and its format); `timedTo`, the result's file whose
// timeline its times follow, absent for the site's own.
export type Outcome =
  | {
      readonly _tag: "made";
      readonly source: TranscriptSource;
      readonly language?: string | undefined;
      readonly inSpokenLanguage: boolean;
      readonly madeBy: { readonly [k: string]: unknown };
      readonly timedTo?: string | undefined;
      readonly lines: ReadonlyArray<Line>;
    }
  | { readonly _tag: "missing"; readonly reason: TranscriptMissing };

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

// A line's text as stored: one line, NFC, no control characters, with the
// separator around each character of a script written without spaces.
const stored = (s: string) =>
  s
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
  const current = (result: string) =>
    Effect.map(
      sql<{ id: number; text: string; times: Uint8Array }>`
        SELECT id, text, times FROM library_transcripts WHERE result = ${result} AND current = 1`,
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
    // language and clears why there was none; no transcript records why,
    // unless the result has one, or says the same already, which keeps when
    // that was first found.  False when nothing was written.
    record: (result: string, outcome: Outcome, at: Micros) =>
      sql.withTransaction(
        Effect.gen(function* () {
          if (outcome._tag === "missing") {
            const has = yield* sql`SELECT 1 FROM library_transcripts WHERE result = ${result}`;
            const said = yield* sql`SELECT 1 FROM library_transcript_checks
              WHERE result = ${result} AND reason = ${outcome.reason}`;
            if (has.length > 0 || said.length > 0) return false;
            yield* sql`INSERT INTO library_transcript_checks (result, reason, at)
              VALUES (${result}, ${outcome.reason}, ${at})
              ON CONFLICT (result) DO UPDATE SET reason = excluded.reason, at = excluded.at`;
            return true;
          }
          yield* sql`DELETE FROM library_transcripts WHERE result = ${result}
            AND source = ${outcome.source} AND language IS ${outcome.language ?? null}`;
          yield* sql`DELETE FROM library_transcript_checks WHERE result = ${result}`;
          yield* sql`INSERT INTO library_transcripts
            (result, source, language, in_spoken_language, made_by, timed_to, made, current, text, times)
            VALUES (${result}, ${outcome.source}, ${outcome.language ?? null},
              ${outcome.inSpokenLanguage ? 1 : 0}, ${JSON.stringify(outcome.madeBy)},
              ${outcome.timedTo ?? null}, ${at}, 0,
              ${outcome.lines.map((l) => stored(l.text)).join("\n")}, ${timesOf(outcome.lines)})`;
          yield* choose(result);
          return true;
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
    forget: (result: string) =>
      Effect.gen(function* () {
        yield* sql`DELETE FROM library_transcripts WHERE result = ${result}`;
        yield* sql`DELETE FROM library_transcript_checks WHERE result = ${result}`;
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
        const check = (yield* sql<{ reason: string; at: number }>`
          SELECT reason, at FROM library_transcript_checks WHERE result = ${result}`)[0];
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
    // and the words around it; undefined when it doesn't say them.
    hits: (result: string, words: string) =>
      Effect.gen(function* () {
        const query = queryOf(words);
        const row = query === undefined ? undefined : yield* current(result);
        if (query === undefined || row === undefined) return undefined;
        const marked = yield* markedIn(row.id, query);
        if (marked === undefined) return undefined;
        const lines = linesOf(row.text, row.times);
        const marks = marksOf(marked);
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

    // A result's current transcript as passages (media-transcript.ts) in
    // time order, as records (records.ts, PassageRecord): those that end
    // after `from` and start before `to`, and with `words`, only those
    // that say them, marked.
    passages: (
      result: string,
      where: {
        readonly from?: number | undefined;
        readonly to?: number | undefined;
        readonly words?: string | undefined;
      },
    ) =>
      Effect.gen(function* () {
        const row = yield* current(result);
        if (row === undefined) return [];
        const lines = linesOf(row.text, row.times);
        let marks: ReturnType<typeof marksOf> | undefined;
        if (where.words !== undefined) {
          const query = queryOf(where.words);
          const marked = query === undefined ? undefined : yield* markedIn(row.id, query);
          if (marked === undefined) return [];
          marks = marksOf(marked);
        }
        const out = [];
        for (const p of passagesOf(lines)) {
          if (where.from !== undefined && p.end <= where.from) continue;
          if (where.to !== undefined && p.at >= where.to) continue;
          let text = "";
          const matches: Array<Marked> = [];
          for (let i = p.first; i <= p.last; i++) {
            const line = lines[i]!.text;
            const gap = text === "" || line === "" ? "" : " ";
            const base = text.length + gap.length;
            text += gap + line;
            for (const m of marks?.[i]?.matches ?? [])
              matches.push({ from: base + m.from, to: base + m.to });
          }
          if (marks !== undefined && matches.length === 0) continue;
          const ref = { _tag: "passage", result, at: p.at } as const;
          out.push({
            _tag: "passage" as const,
            ref,
            revision: String(row.id),
            message: clock(p.at),
            notices: [],
            actions: [],
            result: { _tag: "result", id: result } as const,
            at: p.at,
            end: p.end,
            text,
            ...(marks === undefined ? {} : { matches }),
          });
        }
        return out;
      }),
  };
};
export type Transcripts = ReturnType<typeof makeTranscripts>;
