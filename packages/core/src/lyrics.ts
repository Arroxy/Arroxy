// A song's words, as its own site serves them or looked up at lrclib.net, and
// kept in its own file: what is asked, which answer is the song's, and what is
// written.  Pure; the requests are Sites', and the files are Library's.
//
// Rules callers rely on:
// - Only the song's title, artist and length are sent, never its link, site,
//   file or album.
// - lrclib.net's answer is taken only for the same title and artist and a
//   length within two seconds of the song's, and no words with a time past its
//   end are: those of another recording are worse than none.

/** What a look-up knows of a song: the title and artist its tags are written with, and its length in seconds. */
export interface Song {
  readonly title: string;
  /** The line of its artists. */
  readonly artist: string;
  /** The first of them, where the site lists several apart. */
  readonly first?: string;
  readonly seconds: number;
}

/**
 * How a look-up ended.  `unreachable`: no answer within the time a song waits
 * for one.  `refused`: Arroxy asks lrclib.net for none now, as the signed
 * list says.  `unasked`: the song lacks a title, an artist or a length to ask
 * by, or is longer than any record.
 */
export type LyricsState =
  | "timed"
  | "plain"
  | "instrumental"
  | "none"
  | "unreachable"
  | "refused"
  | "unasked";

/** Who gave a song's words: lrclib.net, or the site the song came from. */
export type LyricsSource = "lrclib" | "site";

/** What a result keeps of its look-up; the words themselves are in its files alone. */
export interface LyricsRecord {
  readonly state: LyricsState;
  readonly source: LyricsSource;
  /** The source's own number for its record. */
  readonly id?: number;
  /** When it was looked up, in the core's time. */
  readonly at: number;
}

/** What a look-up found: `text`, the words as they are written, for `timed` and `plain`. */
export interface Lyrics {
  readonly state: LyricsState;
  readonly id?: number;
  readonly text?: string;
}

/** Whether a song in this state has words of its own to keep, show and take out. */
export const hasWords = (state: LyricsState | undefined): state is "timed" | "plain" =>
  state === "timed" || state === "plain";

// The containers whose tags hold a song's words, as Media writes them there.
const HOLD_WORDS: ReadonlySet<string> = new Set(["flac", "ogg", "opus", "mp3", "m4a"]);
/** Whether a song in this container has its words in its tags too. */
export const tagsHold = (container: string | undefined): boolean =>
  container !== undefined && HOLD_WORDS.has(container);

/** The ending of the file the words are written in. */
export const lyricsExtension = (state: "timed" | "plain"): "lrc" | "txt" =>
  state === "timed" ? "lrc" : "txt";

// The longest song lrclib.net takes, in seconds.
const LONGEST = 3600;
// How far a record's length may be from the song's, in seconds, as
// lrclib.net matches it.
const NEAR = 2;
// More words than any song has.
const MOST = 256 * 1024;

/** The requests that may find `song`, in order: by its whole line of artists, then by the first alone.  None for one that can't be asked for. */
export const asksOf = (
  song: Song,
): ReadonlyArray<{ readonly title: string; readonly artist: string; readonly seconds: number }> => {
  const title = song.title.trim();
  const seconds = Math.round(song.seconds);
  if (title === "" || !(seconds >= 1 && seconds <= LONGEST)) return [];
  // A name's own commas are written full-width in a line of several.
  const names = [song.artist, song.first ?? ""].map((a) => a.replaceAll("\uff0c", ",").trim());
  return [...new Set(names)].filter((a) => a !== "").map((artist) => ({ title, artist, seconds }));
};

/** The address that asks lrclib.net's API at `base` for one song. */
export const lyricsAddress = (base: string, ask: ReturnType<typeof asksOf>[number]): string =>
  `${base}/get?${new URLSearchParams({
    track_name: ask.title,
    artist_name: ask.artist,
    duration: String(ask.seconds),
  })}`;

// A name as lrclib.net compares it: no case, accents or punctuation.
const plain = (x: string) =>
  x
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
const same = (a: unknown, b: string) => typeof a === "string" && plain(a) === plain(b);

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const STAMPS = /^\s*(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*)+/;
// The time within a line that some give each word, and a header's line.
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>\s*/g;
const HEADER = /^\s*\[[a-z#]+:.*\]\s*$/i;
const secondsOf = ([, m, s, f = "0"]: ReadonlyArray<string | undefined>) =>
  Number(m) * 60 + Number(s) + Number(`0.${f}`);
// The last time of an LRC text, in seconds; undefined for one with none.
const lastTime = (lrc: string): number | undefined => {
  let last: number | undefined;
  for (const m of lrc.matchAll(STAMP)) last = Math.max(last ?? 0, secondsOf(m));
  return last;
};
// The text as it is written: whole lines, no control characters, one newline
// at its end; undefined where nothing is left, or more than any song has.
const written = (text: unknown): string | undefined => {
  if (typeof text !== "string" || text.length > MOST) return undefined;
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]+/gu, "")
    .trim();
  return clean === "" ? undefined : `${clean}\n`;
};

/** One line of a song: `at`, when it is sung, in ms, where the text says. */
export interface Line {
  readonly at?: number;
  readonly text: string;
}
/**
 * The lines of a song's words, whether its text is an LRC file's or plain: of
 * a timed one in the order they are sung, one sung several times there once
 * for each and one with no time after the line it follows, without the header
 * such a file may start with.
 */
export const linesOf = (text: string): ReadonlyArray<Line> => {
  const lines = text.replace(/\r\n?/g, "\n").trim().split("\n");
  if (lastTime(text) === undefined) return lines.map((l) => ({ text: l.trim() }));
  let after = 0;
  return lines
    .filter((l) => !HEADER.test(l))
    .flatMap((l): ReadonlyArray<{ readonly by: number; readonly line: Line }> => {
      const text = l.replace(STAMPS, "").replace(WORD_STAMP, "").trim();
      const at = [...(STAMPS.exec(l)?.[0] ?? "").matchAll(STAMP)].map((m) =>
        Math.round(secondsOf(m) * 1000),
      );
      if (at.length === 0) return [{ by: after, line: { text } }];
      after = at.at(-1)!;
      return at.map((t) => ({ by: t, line: { at: t, text } }));
    })
    .sort((a, b) => a.by - b.by)
    .map((x) => x.line);
};

/** The words of an LRC text without its times and its header, each line once; any other text as it is. */
export const wordsOf = (text: string): string =>
  lastTime(text) === undefined
    ? text.trim()
    : text
        .split("\n")
        .filter((l) => !HEADER.test(l))
        .map((l) => l.replace(STAMPS, "").replace(WORD_STAMP, ""))
        .join("\n")
        .trim();

// What a site writes in place of a song's words when it has no singing:
// "this is music without words, enjoy it".
const NO_SINGING = /纯音乐[，,\s]*请\S{0,2}欣赏/;
/**
 * The words in the file the song's own site serves, for a song of `seconds`
 * where that is known.  The site pairs them with the song, so nothing is
 * compared; undefined for a file with none, or with a time past the song's end.
 */
export const lyricsServed = (text: string, seconds?: number): Lyrics | undefined => {
  const words = written(text);
  if (words === undefined || wordsOf(words) === "") return undefined;
  if (NO_SINGING.test(words)) return { state: "instrumental" };
  const last = lastTime(words);
  if (last === undefined) return { state: "plain", text: words };
  return seconds !== undefined && last > seconds + NEAR
    ? undefined
    : { state: "timed", text: words };
};

/** What lrclib.net's answer to `ask` says of the song; undefined when it is no record of that song. */
export const lyricsIn = (
  body: unknown,
  ask: ReturnType<typeof asksOf>[number],
): Lyrics | undefined => {
  if (typeof body !== "object" || body === null) return undefined;
  const r = body as { readonly [k: string]: unknown };
  const length = r["duration"];
  if (
    !same(r["trackName"], ask.title) ||
    !same(r["artistName"], ask.artist) ||
    typeof length !== "number" ||
    Math.abs(length - ask.seconds) > NEAR
  )
    return undefined;
  const id = typeof r["id"] === "number" ? { id: r["id"] } : {};
  if (r["instrumental"] === true) return { state: "instrumental", ...id };
  const timed = written(r["syncedLyrics"]);
  const last = timed === undefined ? undefined : lastTime(timed);
  if (timed !== undefined && last !== undefined)
    return last > ask.seconds + NEAR ? undefined : { state: "timed", text: timed, ...id };
  const words = written(r["plainLyrics"]);
  return words === undefined ? undefined : { state: "plain", text: words, ...id };
};
