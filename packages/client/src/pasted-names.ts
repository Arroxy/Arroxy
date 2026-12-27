// The names in a pasted text or a plain text file: one line, one name, such as
// a list of songs a person copied from a note, a chat or a video's
// description.  A name is what a search for one video or song goes by
// (`Input.search.match`).  Lines with a link in them are links' (links.ts).
// Browser-safe.
import { searchWordsOf } from "@arroxy/contract/values";
import { linksIn } from "./links.ts";

/** How many names one look-up asks for at most: each is a request of its own to the site. */
export const NAMES_AT_ONCE = 200;

/** One name, as words to search for, with its length (ms) where the list gave one. */
export interface PastedName {
  readonly words: string;
  readonly length?: number;
}

const time = String.raw`(?:\d{1,2}:)?\d{1,3}:[0-5]\d`;
const gap = String.raw`(?:\s*[-–—|]\s*|\s+)`;
// Where a tracklist starts one, and maybe where it ends.
const timeFirst = new RegExp(String.raw`^[([]?(${time})(?:\s*[-–—]\s*${time})?[)\]]?${gap}(?=\S)`);
const timeLast = new RegExp(String.raw`${gap}[([]?(${time})[)\]]?$`);
// One in brackets is a length even alone, as `nameLine` writes it.
const timeInBrackets = new RegExp(String.raw`${gap}[([](${time})[)\]]$`);
const bullet = /^(?:[-–—*+•·▪◦‣●○]\s+)?(?:\[[ xX]?\]\s+)?/;
// A list's number: one with a dot, a bracket or a colon after it.  Any other
// number may be the name's own ("1954", "7 lanterns", "99 - Ana Vale"), but where the
// lines are numbered by it.
const listNumber = /^(?:#?\d{1,4}[.):\]]\s+|\(\d{1,4}\)\s+|\[\d{1,4}\]\s+)(?=\S)/;
const counted = new RegExp(String.raw`^(\d{1,4})${gap}(?=\S)`);
const dashNumber = /^(\d{1,4})\s*[-–—]\s+(?=\S)/;
// Alone, only with a dash: "004 Lantern Theme" is a name.
const trackAlone = /^(0\d{1,3})\s*[-–—]\s+(?=\S)/;
const track = new RegExp(String.raw`^(0\d{1,3})${gap}(?=\S)`);

const msOf = (t: string) => t.split(":").reduce((sum, n) => sum * 60 + Number(n), 0) * 1000;

// `lines` without what `mark` matches in each, and what it matched, where at
// least two lines have it: one alone may be the name's own, as "6:52" is.
const without = (lines: ReadonlyArray<string>, mark: RegExp, alone?: RegExp) => {
  const several = lines.filter((l) => mark.test(l)).length > 1;
  return lines.map((line) => {
    const by = several ? mark : alone;
    const found = by?.exec(line)?.[1];
    return { line: found === undefined ? line : line.replace(by!, ""), mark: found };
  });
};

/**
 * The names in `text`, one a line and each once, in order, without what a list
 * puts around them: bullets, numbers, the time a tracklist starts each at, and
 * a length at the end, which is kept as the name's `length`.  A number stays
 * where it may be the name's own.  Lines that hold a link, or no letter or
 * digit, give none.
 */
export const namesIn = (text: string): ReadonlyArray<PastedName> => {
  let lines = text
    .split(/\r\n?|\n/)
    .filter((l) => linksIn(l).length === 0)
    .map((l) => searchWordsOf(searchWordsOf(l).replace(bullet, "")).replace(listNumber, ""))
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  // Numbers with a dash or nothing after them, as a copied table has, are the
  // list's when they count its lines, two from 1 ("7 lanterns" and "8 Rivers" are
  // names), or when those with a dash go up from 1, whatever stands between
  // them; and so are tracks' ("03 Harbour").
  const numbers = lines.map((l) => Number(counted.exec(l)?.[1]));
  // One far past the lines there are is a name's own ("1954 - Ana Vale").
  const dashOf = (l: string) => {
    const n = Number(dashNumber.exec(l)?.[1]);
    return n <= 4 * lines.length ? n : undefined;
  };
  const dashed = lines.flatMap((l) => dashOf(l) ?? []);
  if (
    lines.length > 1 &&
    (lines.length > 2 || numbers[0] === 1) &&
    numbers.every((n, i) => n === numbers[0]! + i)
  )
    lines = lines.map((l) => l.replace(counted, ""));
  else if (dashed.length > 1 && dashed[0] === 1 && dashed.every((n, i) => !i || n > dashed[i - 1]!))
    lines = lines.map((l) => (dashOf(l) === undefined ? l : l.replace(dashNumber, "")));
  else lines = without(lines, track, trackAlone).map((s) => s.line);
  const started = without(lines, timeFirst).map((s) => s.line);
  const ended = without(started, timeLast, timeInBrackets);
  // Times that begin at 0:00 say where each starts, not how long it runs.
  const starts = ended.find((e) => e.mark !== undefined)?.mark;
  const lengths = starts === undefined || msOf(starts) > 0;
  const names = new Map<string, PastedName>();
  for (const { line, mark } of ended) {
    const words = searchWordsOf(line);
    const length = mark === undefined || !lengths ? 0 : msOf(mark);
    if (words !== "" && !names.has(words))
      names.set(words, { words, ...(length > 0 ? { length } : {}) });
  }
  return [...names.values()];
};

/** A name as a line `namesIn` reads it back from. */
export const nameLine = ({ words, length }: PastedName): string => {
  if (length === undefined) return words;
  const s = Math.round(length / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const minutes = Math.floor(s / 60) % 60;
  return s < 3600
    ? `${words} (${minutes}:${two(s % 60)})`
    : `${words} (${Math.floor(s / 3600)}:${two(minutes)}:${two(s % 60)})`;
};
