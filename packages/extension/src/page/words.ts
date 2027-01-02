// A site's text, as the page shows it.

/** What a site means by a character it wrote as code, such as `&#39;`; where it did so twice, the page still shows the code. */
const MEANT: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
const meant = (code: string, decimal?: string, hex?: string, name?: string): string => {
  if (name !== undefined) return MEANT[name]!;
  const n = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal);
  const x = n <= 0x10ffff ? String.fromCodePoint(n) : "";
  // One that shows nothing, or that turns the line round, stays as it is written.
  return /^[^\p{C}]$/u.test(x) ? x : code;
};
/** One line of it, as text: a character written as code is that character, and never the page's own code. */
export const one = (text: string | null | undefined): string =>
  (text ?? "")
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (code, d, h, n) =>
      meant(code, d, h, n?.toLowerCase()),
    )
    .replace(/\s+/g, " ")
    .trim();
/** A length as sites write one, such as 1:02:45. */
export const stamp = /^(?:\d{1,2}:)?\d{1,2}:\d\d$/;
export const secondsIn = (time: string): number =>
  time.split(":").reduce((n, x) => n * 60 + Number(x), 0);
/** What a site writes on what plays now. */
export const LIVE = /^live$/i;
/** Three letters in a row, or one of a script that writes words in one: more than a length or a mark. */
export const TEXT = /\p{L}{3}|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
/** A count, a length or a mark of the site's that lies on a card, such as `6.06K LIVE`. */
const BADGE = /[\d.,:]+\s*(?:[kmb]|views?|min)?(?!\p{L})|(?<!\p{L})(?:live|new|hd|4k)(?!\p{L})/giu;
/** What any video may be called, or a press on it. */
const ANY =
  /^(?:(?:play|watch|view|open|see|show|download)\s+)?(?:(?:the|this|full)\s+)?(?:videos?|files?|films?|clips?|movies?|media|images?|photos?|pictures?|gifs?|reels?|shorts?|stor(?:y|ies)|posts?|player|thumbnail|embed|untitled|now|more|play|watch)$/i;
/** What a player says of itself, or of what went wrong. */
const TELLS =
  /\b(?:(?:not|n[o’']t) support(?:ed)?|supports? html5|(?:enable|requires?) javascript|(?:update|upgrade) (?:your|to a) |(?:an|unknown) error|went wrong|try again|can[’']?t be played|not available)\b/i;
/** Whether these words call one thing by its name. */
export const isName = (words: string): boolean =>
  TEXT.test(words.replace(BADGE, "")) && !ANY.test(words) && !TELLS.test(words);
/** The last part of a link, as a person reads it. */
export const nameOf = (link: string): string => {
  const u = URL.parse(link);
  const last = u?.pathname.split("/").filter(Boolean).at(-1) ?? u?.hostname ?? link;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};
