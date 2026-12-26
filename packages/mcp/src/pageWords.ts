// A page's own words in a form: a title, a channel, a list's or an entry's
// name.  A form speaks to the person in Arroxy's name, so what a site wrote
// stands in it in quotation marks, on one line and cut short, and can't pass
// for Arroxy's.  `Ask` cleans every text a form shows of what turns or hides
// letters, so a text no one quoted can't do that either.

/** A page's words as a form shows them, made by `pageWords` alone: what takes them can't be given a bare title. */
export type PageWords = string & { readonly PageWords: unique symbol };

// Longer than nearly every title, and short enough to leave the question in sight.
const LONGEST = 100;

// Without the controls and the marks that show nothing, those that turn
// text around among them, nor the two line breaks of Unicode's own.  What
// writing needs of them stays: the two joiners, of Persian, Indic scripts and
// emoji, and the letters that make a black flag England's, Scotland's or Wales's.
// Any other such letters show nothing, and could carry a hidden text.
const bare = (s: string) =>
  s.replace(
    /(\u{1f3f4}\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f})|(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    "$1",
  );

// The first `LONGEST` letters of `line`, no letter cut from its accents nor
// an emoji in two; of one letter longer than that, what fits.
const cutShort = (line: string): string => {
  let kept = "";
  let n = 0;
  for (const { segment } of new Intl.Segmenter("en").segment(line)) {
    n += [...segment].length;
    if (n > LONGEST) break;
    kept += segment;
  }
  return kept === "" ? [...line].slice(0, LONGEST).join("") : kept.trimEnd();
};

/** `words` on one line, for what a form shows whole, such as a link or a path. */
export const oneLine = (words: string): string => bare(words.replace(/\s+/gu, " "));

// Words' own quotation marks, or what looks like one, would end the quotation.
const quoted = (line: string) =>
  `“${line.replace(/["“”„‟«»″‶〝〞〟＂❝❞❠⹂\u02ba\u02dd\u02ee\u05f4]/gu, "'")}”`;

/** Words quoted for a form and whole, since they say which one is meant: a file's path, whose name a page's title gave, or a server's name. */
export const inQuotes = (words: string): string => quoted(oneLine(words));

/**
 * `words` a page wrote, quoted for a form; `none`, Arroxy's own words for the
 * thing, bare, where nothing is left of them.
 */
export const pageWords = (words: unknown, none: string): PageWords => {
  const line = oneLine(String(words ?? ""))
    .replace(/ +/g, " ")
    .trim();
  const cut = [...line].length > LONGEST ? `${cutShort(line)}…` : line;
  // One of nothing but letters that show nothing, such as a filler, is empty too.
  const empty = /^[\p{Default_Ignorable_Code_Point}\s]*$/u.test(line);
  return (empty ? none : quoted(cut)) as PageWords;
};

/** A form, or a part of one, with every text in it cleaned; line breaks stay. */
export const cleaned = <A>(v: A): A =>
  (typeof v === "string"
    ? v.split("\n").map(bare).join("\n")
    : Array.isArray(v)
      ? v.map(cleaned)
      : typeof v === "object" && v !== null
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleaned(x)]))
        : v) as A;
