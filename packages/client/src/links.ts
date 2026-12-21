// The links in pasted or copied text, as a client reads them before the
// core says what each one leads to: what a user copies from an address bar
// or a chat, with or without its scheme, and magnet links, which the core
// answers for even while it downloads none.  A host with no path is a link
// only with `www.` (a bare `node.js` is a word), and a file path is never one:
// a pasted path names a file on the core's computer only when the client
// runs there, and a client adds files as files.  Browser-safe.

// A host and maybe its port and a path, with no scheme: "www.site.com",
// "site.com/path", "site.test:8080/v", or a host in any script, as an
// address bar shows it, "новини.укр/відео".
// A label's letters may carry combining marks, as Devanagari's and Thai's
// vowel signs do.
const bare =
  /^(?:www\.)?[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*)*\.\p{L}[\p{L}\p{M}]+(?::\d{1,5})?(?:\/\S*)?$/iu;

/** Each word of `text` that is a link, in order, with `https://` added where it had none. */
export const linksIn = (text: string): string[] =>
  text
    .split(/\s+/)
    .map((w) => w.replace(/[,.;:!?]+$/, ""))
    .flatMap((w) =>
      /^(?:https?:\/\/|magnet:\?)\S+$/i.test(w)
        ? [w]
        : bare.test(w) && (/^www\./i.test(w) || w.includes("/"))
          ? [`https://${w}`]
          : [],
    );

/**
 * One word typed as a link, such as a command's argument or what Explore's
 * address bar holds: as typed when it has a scheme (`…://` or `magnet:?`;
 * `site.test:8080` is a host and its port), else with `https://` when it
 * has no space and `linksIn` reads one link in it, else undefined.  Typed,
 * an address keeps its last character, as `…/wiki/Apple_Inc.` does, where
 * text a person wrote around links ends a sentence there.
 */
export const typedLink = (word: string): string | undefined =>
  /^(?:[a-z][a-z0-9+.-]*:\/\/|magnet:\?)/i.test(word)
    ? word
    : !/\s/.test(word) && linksIn(word).length === 1
      ? `https://${word}`
      : undefined;

/**
 * The links in copied text that is nothing but links, else none: what the
 * clipboard watch offers the paste box (ARCHITECTURE.md, Adds and
 * subscriptions, "A look-up is an add marked so"), so a copied sentence, a
 * password or a note that happens to hold a link is never offered.  The
 * hotkey's Download the copied link, which a person asks for, takes every
 * link in the text (`linksIn`).
 */
export const copiedLinks = (text: string): string[] => {
  const words = text.split(/\s+/).filter(Boolean);
  const links = linksIn(text);
  return links.length === words.length ? links : [];
};

// Where a link starts, after which a comma, semicolon or opening bracket
// ends the word before it.
const linkStart = String.raw`(?=\s*(?:https?:\/\/|magnet:\?|www\.))`;
const separators = new RegExp(
  String.raw`[\s"'<>\x60\[\]{}|\u201c\u201d\u2018\u2019\u00ab\u00bb]+|[,;(]` + linkStart,
  "i",
);
// A page's text as its links read: its links' `href` and its players'
// `src` values (`embeds`), then
// the text between its tags, its scripts, styles and comments left out.
// Every other attribute goes, so a bookmarks export's icons (`ICON_URI`), a
// page's thumbnails (`data-src`) and the links in its code never count,
// while a link written in its text still does.  Only a real tag is one: a
// `<` that starts no tag name, as in "a < b" or a Markdown `<https://…>`,
// stays text.
// The tags whose `src` is something to download: what a page embeds to
// play, never its images, styles or scripts.
const embeds = new Set(["iframe", "embed", "video", "audio", "source"]);
const pageText = (html: string) => {
  const page = html.replace(
    /<(script|style)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/gi,
    " ",
  );
  const tag = /<\/?[a-z][a-z0-9-]*(?=[\s/>])[^>]*>/gi;
  return [
    ...[...page.matchAll(tag)].flatMap((t) => {
      const name = /^<([a-z][a-z0-9-]*)/i.exec(t[0])?.[1]?.toLowerCase() ?? "";
      const attr = name === "a" ? "href" : embeds.has(name) ? "src" : undefined;
      if (attr === undefined) return [];
      return [
        ...t[0].matchAll(
          new RegExp(`[\\s"']${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "gi"),
        ),
      ].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
    }),
    page.replace(tag, " "),
  ].join("\n");
};
// The entities a page's text writes around links, read as the characters
// they stand for, so `&lt;https://…&gt;` and `&nbsp;` part a link from its
// neighbours.
const entities: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return entities[e.toLowerCase()] ?? m;
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
// A word with what ends a sentence off its end, and a closing bracket it
// doesn't open, as in "(see https://a.b/c)."; one it opens stays, as in a
// Wikipedia title's "Foo_(bar)".
const trimmed = (word: string) => {
  let w = word;
  for (;;) {
    const before = w;
    w = w.replace(/[,.;:!?]+$/, "");
    if (w.endsWith(")") && w.split("(").length < w.split(")").length) w = w.slice(0, -1);
    if (w === before) return w;
  }
};

/**
 * Every link anywhere in a text or a file of links, each once, in the order
 * first found (in a page, its tags' links before its text's): lines of links, notes (Markdown included), a CSV, a saved
 * page or a browser's bookmarks export, where a tag's `href` and `src`
 * values count and its other attributes don't.  Each word between spaces, quotes and brackets, or a comma,
 * semicolon or opening bracket before the next link, is read as `linksIn`
 * reads a word.  What Several links and the CLI's `--from` read; the core
 * then says which site claims each (`InputPlan.unclaimed`).
 */
export const linksFoundIn = (text: string): string[] => {
  const html = /<a\s[^>]*href\s*=|<!DOCTYPE NETSCAPE-Bookmark/i.test(text);
  const seen = new Set<string>();
  for (const w of decoded(html ? pageText(text) : text).split(separators))
    for (const link of linksIn(trimmed(w))) seen.add(link);
  return [...seen];
};
