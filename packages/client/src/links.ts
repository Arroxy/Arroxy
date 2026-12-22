// The links in pasted or copied text, or in a file of them, as a client reads
// them before the core says what each one leads to: what a user copies from an
// address bar, a chat, a note or a list, with or without its scheme, and
// magnet links, which the core answers for even while it downloads none.
// One reader serves every way in that takes text: `linksIn` for what a person
// pastes or copies, `linksFoundIn` for a text or file to gather links from.  A host
// with no path is a link only with `www.` (a bare `node.js` is a word), and a
// file path is never one: a pasted path names a file on the core's computer
// only when the client runs there, and a client adds files as files.
// Browser-safe.

import { topLevelDomains } from "./tlds.ts";

// A host and maybe its port, with no scheme, as an address bar shows it, in
// any script: "site.com", "site.test:8080", "новини.укр".  A label's letters
// may carry combining marks, as Devanagari's and Thai's vowel signs do.
const host = String.raw`[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*)*\.\p{L}[\p{L}\p{M}]+(?::\d{1,5})?`;
const bare = new RegExp(String.raw`^(?:(?=www\.)${host}(?:\/\S*)?|${host}\/\S*)$`, "iu");

// The names a home or office network gives its own computers, and Tor's,
// which IANA's list leaves out.
const localDomains = new Set([
  "corp",
  "home",
  "internal",
  "intranet",
  "lan",
  "local",
  "localdomain",
  "localhost",
  "onion",
  "private",
  "test",
]);

// Whether a word with no scheme is an address: `www.` or a port says so,
// else its host ends in a domain there is, since text has dots and slashes
// too: "St.Louis/MO", "вул.Шевченка/5", "My.Videos/clip.mp4".  A port no
// computer has makes it none, since no browser opens it.
const isAddress = (word: string) => {
  if (!bare.test(word)) return false;
  const [name = "", port] = word.split("/", 1)[0]!.split(":");
  if (port !== undefined) return Number(port) <= 65535;
  const top = name
    .slice(name.lastIndexOf(".") + 1)
    .normalize("NFC")
    .toLowerCase();
  return /^www\./i.test(name) || topLevelDomains.has(top) || localDomains.has(top);
};

const scheme = String.raw`https?:\/\/|magnet:\?`;
const schemed = new RegExp(String.raw`^(?:${scheme})\S`, "i");

// Where a link may start: at its scheme wherever it stands, and with no
// scheme only where a word does.
const start = String.raw`${scheme}|(?<![^\s"'<>\x60()[\]{}|,;*_~\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb])(?:(?=www\.)${host}|${host}(?=\/))`;
// The next link right after a comma, semicolon, `|` or opening bracket,
// which then only parts the two.
const nextLink = new RegExp(String.raw`^[\s"'<([{]*(?:${scheme}|www\.)`, "i");
// What no link holds as an address bar gives it: browsers encode these.
const never = /[\s"<>\x60\u201c\u201d\u201e\u00ab\u00bb]/;
const apostrophe = /['\u2018\u2019]/;
const openerOf: Readonly<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
  "\uff09": "\uff08",
  "\u300d": "\u300c",
  "\u300f": "\u300e",
  "\u3011": "\u3010",
  "\u300b": "\u300a",
};
const openers = new Set(Object.values(openerOf));
// The brackets a text opens and doesn't close, by opener.
type Open = Map<string, number>;
const bracketsIn = (text: string, open: Open): Open => {
  for (const [c] of text.matchAll(/[()[\]{}\uff08\uff09\u300a-\u300f\u3010\u3011]/g)) {
    const opener = openerOf[c];
    if (openers.has(c)) open.set(c, (open.get(c) ?? 0) + 1);
    else if (opener !== undefined && (open.get(opener) ?? 0) > 0)
      open.set(opener, open.get(opener)! - 1);
  }
  return open;
};
// What follows a closer that no bracket explains and that ends a link:
// nothing more of it, only the text's own punctuation, or the link of a
// Markdown `[…](…)`.
const textAfter = new RegExp(
  String.raw`^[)\]}.,;:!?'\u2019*_~]*(?:$|[\s"<>\x60|\u201c\u201d\u00ab\u00bb]|\((?:${scheme}|www\.))`,
  "i",
);
// A YouTube link other than a search: its ids never hold a `|`, nor end in
// `!` or `?`, though they stand in a query.
const youtubeId =
  /^(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)\/(?!(?:[^?#]*\/)?(?:results|search)\b)/i;

// Where the link that starts at `from` in `line` ends.  Commas, brackets,
// apostrophes and `|` are all valid in a link, so each ends one only where
// it plainly belongs to the text around it: a separator before the next
// link, a closer of the brackets `around` it, an apostrophe or a closer
// nothing opened with no more of the link after it, the closing tag of a
// forum's `[url]…[/url]`, and a `|`, as in a table or Slack's
// `<link|title>`.  A link that is `bounded`, alone on its line or in `<…>`
// or quotes, needs none of the brackets around it to end it, nor, but in
// `<…>`, a `|`, so it keeps those it holds.
const endOf = (line: string, from: number, bounded: boolean, around: Open): number => {
  const open: Open = new Map();
  const cells = !bounded || line[from - 1] === "<" || youtubeId.test(line.slice(from, from + 200));
  for (let i = from; i < line.length; i++) {
    const c = line[i]!;
    if (never.test(c)) return i;
    if (apostrophe.test(c)) {
      if (!/^[^\s"'<>\x60,;|)\]}\u201c\u201d\u2018\u2019]/.test(line.slice(i + 1, i + 2))) return i;
      continue;
    }
    if (/[,;|([{]/.test(c) && nextLink.test(line.slice(i + 1, i + 24))) return i;
    if (c === "|" && cells) return i;
    if (c === "[" && /^\/[a-z0-9]+\]/i.test(line.slice(i + 1, i + 20))) return i;
    if (openers.has(c)) open.set(c, (open.get(c) ?? 0) + 1);
    const opener = openerOf[c];
    if (opener === undefined) continue;
    const opened = open.get(opener) ?? 0;
    if (opened > 0) open.set(opener, opened - 1);
    else if (!bounded && (around.get(opener) ?? 0) > 0) return i;
    else if (textAfter.test(line.slice(i + 1, i + 40))) return i;
  }
  return line.length;
};

// Whether a link ends in its query's last value, as `?t=abc` does, where a
// `!` or `?` may be the value's own.
const endsInValue = (link: string) => {
  const query = link.indexOf("?");
  if (query < 0 || link.includes("#", query) || youtubeId.test(link)) return false;
  return link
    .slice(query + 1)
    .split(/[&;]/)
    .at(-1)!
    .includes("=");
};

// A link without what the sentence around it put on its end: punctuation, a
// possessive `'s` and the `marks` of bold or italics it stands in.  One that
// is `exact`, alone on its line or right after an opening quote or bracket,
// keeps an `'s`, and a `!` or `?` that ends a query value.
const trimmed = (run: string, marks: string, exact: boolean) => {
  const said = /[!?\uff01\uff1f]/;
  let end = run.length;
  for (;;) {
    const last = run[end - 1] ?? "";
    if (/[,.;:'\u2018\u2019\u3001\u3002\uff0c\uff1a\uff1b]/.test(last)) end--;
    else if (marks !== "" && run.endsWith(marks, end)) end -= marks.length;
    else if (!exact && /^['\u2019]s$/i.test(run.slice(Math.max(0, end - 2), end))) end -= 2;
    else if (said.test(last)) {
      let from = end;
      while (said.test(run[from - 1] ?? "")) from--;
      if (exact && endsInValue(run.slice(0, from))) return run.slice(0, end);
      end = from;
    } else return run.slice(0, end);
  }
};

// What stands between a link and the same one again when the first is shown
// as its own address: Markdown's `[https://…](https://…)` or a forum's
// `[url=https://…]https://…[/url]`.
const shownAs = /^[*_~>]*\](?:\(<?)?$/;

// The links in plain text, and the text left around them.  Repeats stay, but
// a link shown as its own address is one.
const read = (text: string): { readonly links: ReadonlyArray<string>; readonly rest: string } => {
  const links: Array<string> = [];
  const rest: Array<string> = [];
  for (const line of text.split(/[\r\n]+/)) {
    const only = /^\s*\S+\s*$/.test(line) ? line.search(/\S/) : -1;
    const find = new RegExp(start, "giu");
    const around: Open = new Map();
    let at = 0;
    let counted = 0;
    for (let m = find.exec(line); m !== null; m = find.exec(line)) {
      const from = m.index;
      const before = line[from - 1] ?? "";
      const bounded = from === only || /["<\x60\u201c\u201e\u00ab]/.test(before);
      const marks = /(?:\*+|_+|~+)$/.exec(line.slice(Math.max(0, from - 3), from))?.[0] ?? "";
      const exact = bounded || /['([{\u2018]/.test(before);
      bracketsIn(line.slice(counted, from), around);
      counted = from;
      const word = trimmed(line.slice(from, endOf(line, from, bounded, around)), marks, exact);
      if (!schemed.test(word) && !isAddress(word)) continue;
      const link = schemed.test(word) ? word : `https://${word}`;
      const between = line.slice(at, from);
      if (!shownAs.test(between) || links.at(-1) !== link) links.push(link);
      rest.push(between);
      at = from + word.length;
      counted = at;
      find.lastIndex = at;
    }
    rest.push(line.slice(at));
  }
  return { links, rest: rest.join("\n") };
};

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
const isPage = (text: string) => /<a\s[^>]*href\s*=|<!DOCTYPE NETSCAPE-Bookmark/i.test(text);
/**
 * Every link in a text a person pastes or copies, in order (in a page, its
 * tags' links before its text's), with `https://` added where it had none:
 * an address bar's link, a sentence's, lines or a comma list of links, one
 * in quotes, `<…>`, brackets or Markdown, a CSV, a saved page or a browser's
 * bookmarks export, where a tag's `href` and `src` values count and its
 * other attributes don't.  A link keeps the commas, brackets and apostrophes
 * it holds, and loses the punctuation of the text around it.  One pasted
 * twice comes twice, so the core can say which it repeats; a page gives each
 * once.
 */
export const linksIn = (text: string): string[] =>
  isPage(text)
    ? // A page's link and its words often name one address.
      [...new Set(read(decoded(pageText(text))).links)]
    : [...read(decoded(text)).links];

/**
 * The links `linksIn` reads, each once, where first found: what Several
 * links and the CLI's `--from` gather from a text or a file, of which the
 * core then says which site claims each (`InputPlan.unclaimed`).
 */
export const linksFoundIn = (text: string): string[] => [...new Set(linksIn(text))];

/**
 * One word typed as a link, such as a command's argument or what Explore's
 * address bar holds: as typed when it has a scheme (`…://` or `magnet:?`;
 * `site.test:8080` is a host and its port), else with `https://` when the
 * whole word is one, by the rule `linksIn` reads a link with no scheme by,
 * else undefined.  Typed, it is one link whatever commas or quotes it
 * holds, and keeps its last character, as `…/wiki/Apple_Inc.` does, where
 * text a person wrote around links ends a sentence there.
 */
export const typedLink = (word: string): string | undefined =>
  /^(?:[a-z][a-z0-9+.-]*:\/\/|magnet:\?)/i.test(word)
    ? word
    : isAddress(word.replace(/[,.;:!?]+$/, ""))
      ? `https://${word}`
      : undefined;

/**
 * The links in copied text that is nothing but links, else none: what the
 * clipboard watch offers (ARCHITECTURE.md, Adds and subscriptions, "The link
 * box holds one link"), so a copied sentence, a
 * password or a note that happens to hold a link is never offered.  Only
 * punctuation may stand around them, as in `<…>` or a comma list, so a
 * page's source never is one.  The hotkey's Download the copied link, which
 * a person asks for, takes every link in the text (`linksIn`).
 */
export const copiedLinks = (text: string): string[] => {
  const { links, rest } = read(decoded(text));
  return /[\p{L}\p{N}]/u.test(rest) ? [] : [...links];
};
