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
// An owner may have several transcripts, one per source and language, and one
// alone heard in its sound, one of them its current one (`choose`).  A search
// reads them all, and answers the current one where that says the words;
// passages are read of it, unless told which.  The same text kept again keeps
// its row, so no translation is parted from it; another text in its place
// leaves its translations, which then read alone.
//
// The lines are kept on the item's own clock.  A result's file may hold less
// of the item, and a found file's subtitles are on its own clock (`Held` as
// if it held the whole), so `hits` and `passages` are told what it holds (`Held`),
// leave out what was said in the rest, and give the file's times.  Text heard in
// a file nobody can say the stretches of stays on that file's clock, as its
// `timed_to` says.
//
// A rowid is always bound as an integer (`CAST(? AS INTEGER)`): a
// JavaScript number binds as REAL, and FTS5 then drops the rowid
// constraint and answers every matching row.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import type { Kept } from "@arroxy/engine/processor";
import { mapSpan } from "./media-cuts.ts";
import { clock, type Line, passagesOf, placedLines } from "./media-transcript.ts";
import { type Micros, rfc3339 } from "./time.ts";

/**
 * `file`: subtitles beside or inside a file the person had already.  `speech`
 * and `translated` are made here, by a model or a service.
 */
export type TranscriptSource = "uploaded" | "automatic" | "file" | "speech" | "translated";
/** A word of a line: when it is said, and where it stands in the line's text, `to` excluded. */
export interface Word {
  readonly at: number;
  readonly end: number;
  readonly from: number;
  readonly to: number;
}
export interface HeardLine extends Line {
  readonly words?: ReadonlyArray<Word> | undefined;
}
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
// the track's tag and its format; for one made here: its `name` as people know
// it, and `byYou` where the person asked for the sound's own words).
export type Outcome =
  | {
      readonly _tag: "made";
      readonly source: TranscriptSource;
      readonly language?: string | undefined;
      readonly inSpokenLanguage: boolean;
      readonly madeBy: { readonly [k: string]: unknown };
      readonly lines: ReadonlyArray<HeardLine>;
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
/** Whose a transcript is: a result's, or a file's of the person's own; read by either's id. */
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
  readonly timed_to: string | null;
}

// Hits that start this close to a moment's first are part of it, and a
// line this close to a moment is shown beside it.
export const MERGE_MS = 8000;
// The hits a result's record shows.
export const TOP_HITS = 3;
// How many characters tell a video by how it begins: three lines of a card.
const BEGINS = 240;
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

// The words of `lines` as kept: five numbers each, its line, when it is said,
// and where it stands in that line as shown, which `stored` may have shortened.
const wordsOf = (lines: ReadonlyArray<HeardLine>) => {
  const all: Array<number> = [];
  lines.forEach((l, i) => {
    const place = (n: number) => shown(stored(l.text.slice(0, n))).length;
    for (const w of l.words ?? []) all.push(i, w.at, w.end, place(w.from), place(w.to));
  });
  return all.length === 0 ? null : new Uint8Array(new Int32Array(all).buffer);
};
const wordsByLine = (words: Uint8Array | null) => {
  const out = new Map<number, Array<Word>>();
  if (words === null) return out;
  const t = new DataView(words.buffer, words.byteOffset, words.byteLength);
  for (let i = 0; i + 20 <= t.byteLength; i += 20) {
    const [line, at, end, from, to] = [0, 4, 8, 12, 16].map((n) => t.getInt32(i + n, true));
    const its = out.get(line!) ?? [];
    its.push({ at: at!, end: end!, from: from!, to: to! });
    out.set(line!, its);
  }
  return out;
};

/**
 * Lines told by the clock of a file that holds only `kept` of its item, put on
 * the item's: what `placedLines` gives back for that file.
 */
export const onItemsClock = (
  lines: ReadonlyArray<HeardLine>,
  kept: ReadonlyArray<Kept> | undefined,
): ReadonlyArray<HeardLine> => {
  if (kept === undefined || kept.length === 0) return lines;
  // `last`: the moment one ends, which is still in the stretch it ends with.
  const there = (t: number, last: boolean) => {
    let offset = 0;
    for (const [i, k] of kept.entries()) {
      const lasts = (k.to ?? Number.POSITIVE_INFINITY) - k.from;
      if (i === kept.length - 1 || t < offset + lasts || (last && t === offset + lasts))
        return k.from + t - offset;
      offset += lasts;
    }
    return t;
  };
  const moved = <A extends { readonly at: number; readonly end: number }>(x: A): A => ({
    ...x,
    at: there(x.at, false),
    end: there(x.end, x.end > x.at),
  });
  return lines.map((l) => ({
    ...moved(l),
    ...(l.words === undefined ? {} : { words: l.words.map(moved) }),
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

// A translation alone doesn't count: what the video says is still missing.
const ofResults =
  "SELECT result FROM library_transcripts WHERE result IS NOT NULL AND source <> 'translated'";
/** The rows `r` of `library_results` with a transcript kept, or, `false`, the videos and sounds with none. */
export const transcribed = (kept: boolean) =>
  kept
    ? `r.id IN (${ofResults})`
    : `r.kind IN ('video', 'audio') AND r.deleted IS NULL AND r.id NOT IN (${ofResults})`;

/**
 * The rows `i` of `library_items` a file of which, downloaded or the person's
 * own, has a transcript kept; `false`, those with a video or sound that can be
 * read and no file of which has one.
 */
export const itemTranscribed = (kept: boolean) => `(i.site, i.id) IN (${thingsSaying(kept)})`;

/**
 * As `itemTranscribed`, a list judged by what it holds, nested lists
 * included, but for what was taken out of it: with one where anything in it has one.
 */
export const itemTranscribedWithin = (kept: boolean) => {
  // Up from the things to the lists that hold them, so each hold is read once.
  const up = (of: string) => `WITH RECURSIVE up (site, id) AS (
      SELECT * FROM (${of})
      UNION SELECT h.list_site, h.list_id FROM up u
        CROSS JOIN library_items t ON t.site = u.site AND t.id = u.id AND t.taken_out IS NULL
        CROSS JOIN library_holds h ON h.site = u.site AND h.id = u.id)
    SELECT site, id FROM up`;
  const has = up(thingsSaying(true));
  return `(i.site, i.id) IN (${
    kept ? has : `SELECT * FROM (${up(thingsSaying(false))}) EXCEPT SELECT * FROM (${has})`
  })`;
};

/**
 * Which of `itemTranscribed`'s two sets the row `i` of `library_items` is in: 1 for `true`, 0 for
 * `false`, -1 for neither.  For counting both at once: it looks up each item's own files, so it
 * costs what the items asked about are, not what the library holds.
 */
export const itemTranscript = (() => {
  const said = (owner: string) => `EXISTS (SELECT 1 FROM library_transcripts t
    WHERE t.${owner} IS NOT NULL AND t.source <> 'translated' AND t.${owner} = `;
  return `max(
    ifnull((SELECT max(CASE WHEN ${said("result")} r.id) THEN 1
        WHEN r.kind IN ('video', 'audio') THEN 0 END)
      FROM library_results r
      WHERE r.item_site = i.site AND r.item_id = i.id AND r.deleted IS NULL), -1),
    ifnull((SELECT max(CASE WHEN ${said("found")} f.id) THEN 1
        WHEN f.inspect <> 'failed' THEN 0 END)
      FROM library_found f WHERE f.item_site = i.site AND f.item_id = i.id), -1))`;
})();

// The things, as rows of a site and an id.
const thingsSaying = (kept: boolean) => {
  // The text itself is never read: both indexes hold all this asks for.
  const has = `SELECT r.item_site, r.item_id FROM library_transcripts t
      JOIN library_results r ON r.id = t.result
    WHERE t.result IS NOT NULL AND t.source <> 'translated' AND r.deleted IS NULL
    UNION ALL SELECT f.item_site, f.item_id FROM library_transcripts t
      JOIN library_found f ON f.id = t.found
    WHERE t.found IS NOT NULL AND t.source <> 'translated' AND f.item_site IS NOT NULL`;
  // Taken away as one set: a NOT IN of thousands took ten times as long.
  return kept
    ? has
    : `SELECT r.item_site, r.item_id FROM library_results r
         WHERE r.kind IN ('video', 'audio') AND r.deleted IS NULL
       UNION ALL SELECT f.item_site, f.item_id FROM library_found f
         WHERE f.item_site IS NOT NULL AND f.inspect <> 'failed'
       EXCEPT SELECT * FROM (${has})`;
};

/** `kept`: whether the database keeps translations that aren't whole yet (db.ts, `migrations`). */
export const makeTranscripts = (sql: SqlClient.SqlClient, kept = true) => {
  // Marks the one of an owner's that is read when none is named.  First, words
  // from the sound the person asked for.  Then those in the language spoken,
  // subtitles beside a file that name no language among them, a person's own
  // captions before what Arroxy heard, and that before the site's automatic
  // ones; then those in another language, and the newest.  A translation is
  // read only where nothing else is left.
  const choose = (owner: string) =>
    Effect.gen(function* () {
      yield* sql`UPDATE library_transcripts SET current = 0 WHERE owner = ${owner} AND current = 1`;
      yield* sql`UPDATE library_transcripts SET current = 1 WHERE id = (
        SELECT id FROM library_transcripts WHERE owner = ${owner}
        ORDER BY source = 'translated', (made_by ->> '$.byYou') IS 1 DESC,
          (in_spoken_language = 1 OR (source = 'file' AND language IS NULL)) DESC,
          source IN ('uploaded', 'file') DESC, source = 'speech' DESC,
          in_spoken_language DESC, made DESC, id DESC
        LIMIT 1)`;
    });
  const textOf = (owner: string, which?: Which) =>
    Effect.map(
      sql<{
        id: number;
        found: string | null;
        text: string;
        times: Uint8Array;
        words: Uint8Array | null;
        timed_to: string | null;
        source: string;
        language: string | null;
        in_spoken_language: number;
        of: number | null;
        name: string | null;
      }>`
        SELECT id, found, text, times, words, timed_to, source, language, in_spoken_language, of,
          made_by ->> '$.name' AS name FROM library_transcripts WHERE owner = ${owner} AND ${
            which === undefined
              ? sql`current = 1`
              : sql`source = ${which.source} AND language IS ${which.language ?? null}`
          }`,
      (rows) => rows[0],
    );
  // The translation into `language` of the transcript in row `id`, line for line.
  const translationOf = (id: number, language: string) =>
    Effect.map(
      sql<{ id: number; text: string }>`SELECT id, text FROM library_transcripts
        WHERE of = CAST(${id} AS INTEGER) AND language = ${language}`,
      ([row]) => row && { id: row.id, lines: row.text.split("\n").map(shown) },
    );
  // A line with its translation; one the translator gave nothing for has none.
  const withUnder = <L extends object>(l: L, under: string | undefined) => ({
    ...l,
    ...(under === undefined || under.trim() === "" ? {} : { under }),
  });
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

  // Keeps one of an owner's, not yet its current one (`choose`), in place of
  // the one from its source in its language; of speech, of any.  One that says
  // the same at the same times stays the row it is.
  // `of`: of a translation, the row it was made from.  `timedTo`: the file
  // whose clock its lines are on, where not the item's.
  const keepOne = (
    o: Owner,
    made: Extract<Outcome, { _tag: "made" }>,
    at: Micros,
    { of = null, timedTo = null }: { of?: number | null; timedTo?: string | null } = {},
  ) =>
    Effect.gen(function* () {
      const [result, found] = "result" in o ? [o.result, null] : [null, o.found];
      const language = made.language ?? null;
      const spoken = made.inSpokenLanguage ? 1 : 0;
      const madeBy = JSON.stringify(made.madeBy);
      const text = made.lines.map((l) => stored(l.text)).join("\n");
      const times = timesOf(made.lines);
      const words = wordsOf(made.lines);
      const to = found ?? timedTo;
      const its = sql`owner = ${result ?? found} AND source = ${made.source}`;
      const same = yield* sql<{ id: number }>`
        UPDATE library_transcripts SET in_spoken_language = ${spoken}, made_by = ${madeBy},
          timed_to = ${to}, made = ${at}, words = ${words}, of = ${of}
        WHERE id = (SELECT id FROM library_transcripts WHERE ${its} AND language IS ${language}
          AND text = ${text} AND times = ${times} LIMIT 1) RETURNING id`;
      yield* sql`DELETE FROM library_transcripts WHERE ${its}
        AND (source = 'speech' OR language IS ${language})
        AND id IS NOT CAST(${same[0]?.id ?? null} AS INTEGER)`;
      if (same.length > 0) return;
      yield* sql`INSERT INTO library_transcripts
        (result, found, source, language, in_spoken_language, made_by, timed_to, made, current,
          text, times, words, of)
        VALUES (${result}, ${found}, ${made.source}, ${language}, ${spoken}, ${madeBy}, ${to},
          ${at}, 0, ${text}, ${times}, ${words}, ${of})`;
    });
  // The texts of these owners that were made here, a translation that isn't whole yet
  // among them, since its lines may be paid for.
  const madeHere = (owners: ReadonlyArray<string>) => {
    const theirs = sql`t.owner IN (SELECT value FROM json_each(${JSON.stringify(owners)}))`;
    const whole = sql`SELECT t.owner, t.source, t.language FROM library_transcripts t
        WHERE ${theirs} AND t.source IN ('speech', 'translated')`;
    if (!kept) return whole;
    return sql`${whole}
      UNION SELECT t.owner, 'translated', l.language FROM library_transcripts t
        CROSS JOIN translated_lines l ON l.of = t.id WHERE ${theirs}`;
  };
  // The transcripts an owner has, its current one first.  `earlier`: a
  // translation of a text that is gone, or that another is read in place of.
  const listOf = (owner: string) =>
    Effect.map(
      sql<{
        source: string;
        language: string | null;
        in_spoken_language: number;
        made: number;
        current: number;
        times: Uint8Array;
        name: string | null;
        by_you: number | null;
        without: number | null;
        of_source: string | null;
        of_language: string | null;
        of_current: number | null;
      }>`SELECT t.source, t.language, t.in_spoken_language, t.made, t.current, t.times,
          t.made_by ->> '$.name' AS name, t.made_by ->> '$.byYou' AS by_you,
          t.made_by ->> '$.without' AS without, o.source AS of_source, o.language AS of_language,
          o.current AS of_current
        FROM library_transcripts t LEFT JOIN library_transcripts o ON o.id = t.of
        WHERE t.owner = ${owner} ORDER BY t.current DESC, t.made DESC, t.id DESC`,
      (rows) =>
        rows.map((r) => {
          const t = new DataView(r.times.buffer, r.times.byteOffset, r.times.byteLength);
          return {
            source: r.source as TranscriptSource,
            ...(r.language === null ? {} : { language: r.language }),
            ...(r.of_source === null
              ? {}
              : {
                  of: {
                    source: r.of_source as TranscriptSource,
                    ...(r.of_language === null ? {} : { language: r.of_language }),
                  },
                }),
            ...(r.by_you === 1 ? { byYou: true as const } : {}),
            ...(r.name === null ? {} : { madeWith: r.name }),
            ...(r.without === null ? {} : { untranslated: r.without }),
            ...(r.source === "translated" && r.of_current !== 1 && rows[0]!.source !== "translated"
              ? { earlier: true as const }
              : {}),
            inSpokenLanguage: r.in_spoken_language === 1,
            made: rfc3339(r.made as Micros),
            current: r.current === 1,
            duration: t.byteLength === 0 ? 0 : t.getInt32(t.byteLength - 4, true),
          };
        }),
    );

  // What a transcript is placed by: one on its own file's clock, by nothing.
  const heldFor = (t: { readonly timed_to: string | null }, held: Held): Held =>
    t.timed_to === null ? held : { chapters: held.chapters };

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
        SELECT id, owner, source, language, current, times, timed_to FROM library_transcripts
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
          const made = of(t, said, heldFor(t, held.get(t.owner)!));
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
          yield* sql`DELETE FROM library_transcript_checks WHERE result = ${result}`;
          yield* keepOne({ result }, outcome, at);
          yield* choose(result);
        }),
      ),

    // Keeps these as all a found file's own subtitles say, the last the best,
    // in place of what they said before; what was made of its sound, and every
    // translation, stays.
    keep: (found: string, texts: ReadonlyArray<Extract<Outcome, { _tag: "made" }>>, at: Micros) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const best = new Map(texts.map((t) => [t.language ?? null, t]));
          yield* sql`DELETE FROM library_transcripts WHERE found = ${found} AND source = 'file'
            AND NOT EXISTS (SELECT 1 FROM json_each(${JSON.stringify([...best.keys()])}) k
              WHERE k.value IS language)`;
          // Each later than the one before, since one that stays has its old id.
          let n = 0;
          for (const t of texts)
            if (best.get(t.language ?? null) === t)
              yield* keepOne({ found }, t, (at + n++) as Micros);
          yield* choose(found);
        }),
      ),

    // Keeps what was heard in an owner's sound, on the item's clock, else on
    // that of the file `timedTo`.
    heard: (
      o: Owner,
      made: Extract<Outcome, { _tag: "made" }>,
      at: Micros,
      timedTo: string | undefined,
    ) =>
      sql.withTransaction(
        Effect.andThen(
          keepOne(o, made, at, { timedTo: timedTo ?? null }),
          choose("result" in o ? o.result : o.found),
        ),
      ),
    // One of an owner's whole, on the clock it is kept by, with the `id` that
    // `translated` takes: another text in its place has another.
    whole: (owner: string, which?: Which) =>
      Effect.map(textOf(owner, which), (row) =>
        row === undefined
          ? undefined
          : {
              id: row.id,
              source: row.source as TranscriptSource,
              ...(row.language === null ? {} : { language: row.language }),
              inSpokenLanguage: row.in_spoken_language === 1,
              ...(row.name === null ? {} : { madeWith: row.name }),
              // A translation's: the `id` of what it was made from.
              ...(row.of === null ? {} : { of: row.of }),
              lines: linesOf(row.text, row.times),
            },
      ),
    // Keeps a translation of the transcript `of`, `texts` one for each of its
    // lines, "" for one that has none, with its times, and how many lines that
    // say something have none.  False, and nothing kept, where that transcript
    // is gone or was replaced meanwhile.
    translated: (
      o: Owner,
      of: number,
      language: string,
      texts: ReadonlyArray<string>,
      madeBy: { readonly name: string },
      at: Micros,
    ) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const owner = "result" in o ? o.result : o.found;
          const [from] = yield* sql<{ text: string; times: Uint8Array; timed_to: string | null }>`
            SELECT text, times, timed_to FROM library_transcripts
            WHERE id = CAST(${of} AS INTEGER) AND owner = ${owner}`;
          if (from === undefined) return false;
          if (from.times.byteLength !== texts.length * 8)
            return yield* Effect.die("a translation has a line for each of its original's");
          const without = from.text
            .split("\n")
            .filter((l, n) => l.trim() !== "" && texts[n]!.trim() === "").length;
          yield* keepOne(
            o,
            {
              _tag: "made",
              source: "translated",
              language,
              inSpokenLanguage: false,
              madeBy: { ...madeBy, ...(without === 0 ? {} : { without }) },
              lines: texts.map((text, n) => ({ ...timeAt(from.times, n), text })),
            },
            at,
            { of, timedTo: from.timed_to },
          );
          yield* choose(owner);
          return true;
        }),
      ),
    // Forgets one made here; `not_made_here` for any other, `none` for one an
    // owner hasn't.
    remove: (owner: string, which: Which, dryRun: boolean) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const has = yield* sql`SELECT 1 FROM library_transcripts WHERE owner = ${owner}
            AND source = ${which.source} AND language IS ${which.language ?? null}`;
          if (has.length === 0) return "none" as const;
          if (which.source !== "speech" && which.source !== "translated")
            return "not_made_here" as const;
          if (dryRun) return "removed" as const;
          yield* sql`DELETE FROM library_transcripts WHERE owner = ${owner}
            AND source = ${which.source} AND language IS ${which.language ?? null}`;
          yield* choose(owner);
          return "removed" as const;
        }),
      ),
    // How many texts of these owners were made here (`madeHere`), and whose they are.
    madeOf: (owners: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ n: number }>`SELECT count(*) AS n FROM (${madeHere(owners)})`,
        (rows) => rows[0]!.n,
      ),
    withMade: (owners: ReadonlyArray<string>) =>
      Effect.map(sql<{ owner: string }>`SELECT DISTINCT owner FROM (${madeHere(owners)})`, (rows) =>
        rows.map((r) => r.owner),
      ),

    // The first words of what each of these owners says, by its current transcript, in one line.
    begins: (owners: ReadonlyArray<string>) =>
      Effect.map(
        sql<{ owner: string; text: string }>`SELECT owner, substr(text, 1, ${BEGINS}) AS text
          FROM library_transcripts WHERE current = 1
            AND owner IN (SELECT value FROM json_each(${JSON.stringify(owners)}))`,
        (rows) =>
          new Map(
            rows.flatMap((r) => {
              const line = shown(r.text).replaceAll(/\s+/g, " ").trim();
              return line === "" ? [] : [[r.owner, line] as const];
            }),
          ),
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
    // where it came from; undefined for one it hasn't.  `under`: each line with
    // its translation into this language, undefined where there is none of it.
    text: (result: string, which: Which | undefined, held: Held = {}, under?: string) =>
      Effect.gen(function* () {
        const row = yield* textOf(result, which);
        if (row === undefined) return undefined;
        const its = under === undefined ? undefined : yield* translationOf(row.id, under);
        if (under !== undefined && its === undefined) return undefined;
        return {
          source: row.source as TranscriptSource,
          ...(row.language === null ? {} : { language: row.language }),
          inSpokenLanguage: row.in_spoken_language === 1,
          lines: placedLines(linesOf(row.text, row.times), heldFor(row, held).kept).map(
            ({ line, ...l }) => withUnder(l, its?.lines[line]),
          ),
        };
      }),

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
        /** Each with its lines, and `under` each its translation into this language. */
        readonly lines?: boolean | undefined;
        readonly under?: string | undefined;
      },
      ownerHolds: Held = {},
    ) =>
      Effect.gen(function* () {
        const row = yield* textOf(owner, where.transcript);
        if (row === undefined) return [];
        const held = heldFor(row, ownerHolds);
        const lines = placedLines(linesOf(row.text, row.times), held.kept);
        const translation =
          where.lines !== true || where.under === undefined
            ? undefined
            : yield* translationOf(row.id, where.under);
        const words = where.lines === true ? wordsByLine(row.words) : undefined;
        const lineOf = (l: (typeof lines)[number]) => {
          const its = (words?.get(l.line) ?? []).flatMap((w) => {
            const span =
              held.kept === undefined
                ? { start: w.at, end: w.end }
                : mapSpan(held.kept, w.at, Math.max(w.end, w.at + 1));
            return span === undefined ? [] : [{ ...w, at: span.start, end: span.end }];
          });
          return withUnder(
            {
              at: l.at,
              end: l.end,
              text: l.text,
              ...(its.length === 0 ? {} : { words: its }),
            },
            translation?.lines[l.line],
          );
        };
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
        const revision = `${row.id}.${(held.kept ?? []).reduce((n, k) => n + k.from * 2 + (k.to ?? 0), 0)}${
          where.lines === true ? `.${translation?.id ?? 0}` : ""
        }`;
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
                ...(where.lines === true
                  ? { lines: lines.slice(p.first, p.last + 1).map(lineOf) }
                  : {}),
                ...(marks === undefined ? {} : { matches }),
              };
            },
          }));
      }),
  };
};
export type Transcripts = ReturnType<typeof makeTranscripts>;
