// Which way a language reads, and what keeps what is put into a right-to-left
// line whole and in its place: a title, size or path that runs the other way,
// or starts with a number, else takes its neighbours' punctuation and changes
// places with them.  Each is isolated by U+2068 and U+2069, which nothing
// shows.  A left-to-right window needs none of it: its lines read in order.
import { IntlMessageFormat } from "intl-messageformat";

/** Right-to-left scripts the app ships or may ship. */
const rtl = new Set(["ar", "fa", "he", "ur", "ps", "sd", "yi"]);
export const dirOf = (lang: string): "rtl" | "ltr" =>
  rtl.has(lang.split("-")[0]!) ? "rtl" : "ltr";

// An isolate takes its direction from its first letter, so right-to-left words
// that start with a Latin one, such as an Arabic "1080p …", are led by U+200F,
// an unseen right-to-left letter, or they would read backwards.  So is a list
// of isolated parts alone, whose letters its own isolate doesn't look at.
const led = (value: string): string => {
  const own = value.replace(/\u2068[^\u2069]*\u2069/gu, "");
  const first = /\p{L}/u.exec(own)?.[0];
  const backwards =
    first === undefined ? own !== value : !rtlLetter.test(first) && rtlLetter.test(own);
  return backwards ? `\u200f${value}` : value;
};
/** Finds a letter of a script that reads right to left. */
export const rtlLetter = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

const whole = (lang: string) => (part: string) =>
  dirOf(lang) === "rtl" ? `\u2068${led(part)}\u2069` : part;

/** The values a sentence of `lang`'s is filled in with, as its isolates (`isolated`) need them. */
export const filledIn = <P extends object>(params: P, lang: string): P =>
  dirOf(lang) === "rtl"
    ? (Object.fromEntries(
        Object.entries(params).map(([k, v]) => [
          k,
          typeof v === "string" && !copied.has(k) ? led(v) : v,
        ]),
      ) as P)
    : params;

/** A text as it is without the marks above, to compare it or find it by its first letters. */
export const unmarked = (text: string): string => text.replace(/[\u2068\u2069\u200f]/gu, "");

/**
 * Lets text a person selects in `page` and copies go without the marks, which
 * another program would take for a part of a path or a command: the isolates,
 * U+2066 too, by which a path reads left to right in any line, and U+200F
 * where `led` put it.  Any other U+200F is the text's own, as in the name of a
 * file.  What they copy out of a field they typed in stays as it is there.  A
 * copy that had marks is plain text, without its links and looks.
 */
export const copiesUnmarked = (page: Document) =>
  page.addEventListener("copy", (e) => {
    const field = page.activeElement;
    if (e.defaultPrevented || field?.matches(typedIn)) return;
    const text = page.getSelection()?.toString() ?? "";
    const plain = text.replace(/\u2068\u200f?|[\u2066\u2069]/gu, "");
    if (plain === text) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", plain);
  });

/** The fields text is typed in, as a selector. */
export const typedIn = "input:not([type=checkbox], [type=radio]), textarea, [contenteditable]";

/** The parts there are on one line of `lang`'s, `between` them. */
export const joined = (
  lang: string,
  parts: ReadonlyArray<string | false | null | undefined>,
  between = " · ",
): string =>
  parts
    .filter((p) => typeof p === "string")
    .filter((p) => p !== "")
    .map(whole(lang))
    .join(between);

/**
 * `Intl.ListFormat`, for things of either direction, with something between
 * them in every language: a `unit` list, which has no "and", has nothing but
 * a space in Russian, Turkish, Korean, Japanese and Chinese, so there it
 * takes what stands between the first two of a conjunction, such as ", ".
 */
export const lists = (lang: string, options?: Intl.ListFormatOptions) => {
  const words = new Intl.ListFormat(lang, options);
  const between = /^a\s*b\s*c$/.test(words.format(["a", "b", "c"]))
    ? new Intl.ListFormat(lang).formatToParts(["a", "b", "c"])[1]!.value
    : undefined;
  return {
    format: (things: Iterable<string>) => {
      const parts = [...things].map(whole(lang));
      return between === undefined ? words.format(parts) : parts.join(between);
    },
  };
};

type Element = ReturnType<IntlMessageFormat["getAst"]>[number];

// An argument a person copies out of the sentence, where an isolate's
// unseen characters would come along and break it.
const copied = new Set(["command"]);

type Place = readonly [from: number, to: number];

// The places in `message` of the elements that stand for a value as it is
// given: `{name}`, not the number of a plural or the word a select chooses by;
// and of what `marked` finds in its own words, but beside such an element.
const placesIn = (ast: ReadonlyArray<Element>, message: string): ReadonlyArray<Place> =>
  ast.flatMap((e, n): ReadonlyArray<Place> => {
    if (e.type === 5 || e.type === 6)
      return Object.values(e.options).flatMap((o) => placesIn(o.value, message));
    if (e.type === 8) return placesIn(e.children, message);
    if (!e.location) return [];
    const [from, to] = [e.location.start.offset, e.location.end.offset];
    if (e.type === 1) return copied.has(e.value) ? [] : [[from, to]];
    if (e.type !== 0) return [];
    return [...message.slice(from, to).matchAll(marked)].flatMap((m) =>
      m.index === 0 && n > 0 ? [] : [[from + m.index, from + m.index + m[0].length] as const],
    );
  });

// Latin words of a sentence that start or end with marks, such as "--yes",
// ".download" or "https://", up to the next right-to-left word: a sentence
// lays such marks out its own way, as "yes--".  After Latin words they keep
// their place by themselves, and isolated alone would change places with them.
const marked =
  /(?<![A-Za-z0-9][^\p{L}\p{N}]*)(?:[-.]{1,2}[A-Za-z](?:[^\p{Script=Arabic}\p{Script=Hebrew}{}<>'()،؛]*[A-Za-z0-9])?|[A-Za-z]+:\/\/(?:[^\s{}<>'()،؛]*[A-Za-z0-9/=…])?)/gu;

/**
 * A sentence of `lang`'s with nothing left to fill in, such as a release note:
 * each option, file ending or address in it that starts or ends with marks is
 * isolated, as `isolated` has it.
 */
export const isolatedMarks = (text: string, lang: string): string =>
  dirOf(lang) === "rtl" ? text.replace(marked, "\u2068$&\u2069") : text;

/**
 * An ICU message of a right-to-left language with each `{name}` it fills in
 * isolated (U+2068, U+2069), so a title, size or path that runs the other
 * way, or starts with a number, stays whole and in its place in the
 * sentence, and so is each option, file ending or address of its own that
 * starts or ends with marks. A message that can't be parsed comes back as it
 * is.
 */
export const isolated = (message: string, lang: string): string => {
  if (!message.includes("{")) return isolatedMarks(message, lang);
  let ast;
  try {
    ast = new IntlMessageFormat(message, lang, undefined, { captureLocation: true }).getAst();
  } catch {
    return message;
  }
  return placesIn(ast, message)
    .toSorted(([a], [b]) => b - a)
    .reduce((text, [from, to]) => {
      // With the Latin letters and the "%" it touches, as in `{n}p`: a number isolated alone
      // lands on the other side of its unit.
      const start = from - /[A-Za-z0-9%]*$/.exec(text.slice(0, from))![0].length;
      const end = to + /^[A-Za-z0-9%]*/.exec(text.slice(to))![0].length;
      return `${text.slice(0, start)}\u2068${text.slice(start, end)}\u2069${text.slice(end)}`;
    }, message);
};

/** `isolated` over a catalog's words, however deep they lie. */
export const isolatedWords = (words: object, lang: string): object =>
  Object.fromEntries(
    Object.entries(words).map(([k, v]) => [
      k,
      typeof v === "string" ? isolated(v, lang) : isolatedWords(v as object, lang),
    ]),
  );
