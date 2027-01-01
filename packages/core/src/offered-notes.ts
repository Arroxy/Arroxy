// What an offered release brings: the words of its page on GitHub, which the
// running build can't ship.  GitHub lists a repository's newest releases as
// one Atom feed, each with its page as the HTML GitHub drew from the
// maintainer's Markdown, so a page edited after its release is told as it now
// reads.  That is a network's text: what comes out of here is plain lines
// within a size, with no markup and no address, or nothing at all.

import type { OfferedLine } from "@arroxy/contract/records";

/** One release's notes, a line at a time. */
export type OfferedLines = ReadonlyArray<typeof OfferedLine.strict.Type>;

/** The most bytes of GitHub's list read: about twenty times what it held for five releases. */
export const RELEASES_LIMIT = 4 << 20;

// The most characters of one release's notes, about four times what 1.2.0's took; a longer text ends there.
const NOTES_LIMIT = 16_000;

/**
 * The list of releases beside the feed in `folder`: GitHub's own of the
 * repository for its latest release's folder, else `releases.atom` in it.
 */
export const releasesBeside = (folder: string): string => {
  const latest = "/releases/latest/download/";
  return folder.endsWith(latest)
    ? `${folder.slice(0, -latest.length)}/releases.atom`
    : new URL("releases.atom", folder).href;
};

const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
// XML's and HTML's character references; one it doesn't know stays as written.
const unescaped = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-z]{2,4}));/g, (as, dec, hex, name) => {
    if (name !== undefined) return NAMED[name] ?? as;
    const code = dec === undefined ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : as;
  });
// Controls a terminal or a page would act on have no place in a line.
// oxlint-disable-next-line no-control-regex -- the controls are what it takes out
const plain = (s: string) => unescaped(s).replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ");

// The part of `s` between the first `open` and the next `close` after it.
const between = (s: string, open: string, close: string) => {
  const from = s.indexOf(open);
  if (from < 0) return undefined;
  const to = s.indexOf(close, from + open.length);
  return to < 0 ? undefined : s.slice(from + open.length, to);
};

// A heading's words with whatever stands before them, such as an emoji, off.
const titled = (heading: string) =>
  heading
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/^[^a-z]+/, "");

/**
 * The lines under a release page's What's new, or from its Fixed on where a
 * release of fixes alone has none, up to its folded list of commits or a part
 * headed Download: neither is news, wherever it stands.  A paragraph
 * that is little but links to other releases' pages, such as "New to 1.2?
 * What 1.2.0 brought", is left out, since without them it leads nowhere.
 */
const linesOf = (html: string): OfferedLines => {
  const lines: Array<OfferedLines[number]> = [];
  let room = NOTES_LIMIT;
  let news = false;
  // How deep the heading read is, and the one What's new stands at.
  let level = 0;
  let newsLevel = 0;
  // Within a folded part, whose Fixed is the list of commits'.
  let folded = false;
  let kind: OfferedLines[number]["kind"] = "paragraph";
  let lead = "";
  let text = "";
  let bold = false;
  // Whether the line has words that aren't its bold first ones.
  let begun = false;
  // Within a link to another release's page, and how much of the block is.
  let away = false;
  let leads = 0;
  // The block read so far is a line of its own.
  const end = () => {
    const [bolds, after] = [plain(lead), plain(text)];
    // What closes the bold words, as in "**Explore**: faster", goes with them;
    // a dot after a space, as in "**Subtitles** .srt files", starts a word.
    const closing = /\S$/.test(bolds) ? (/^[:.,;!?)]+(?!\S)/.exec(after)?.[0] ?? "") : "";
    const first = `${bolds.trim()}${closing}`;
    const rest = after.slice(closing.length).trim();
    const whole = [first, rest].filter((w) => w !== "").join(" ");
    const elsewhere = kind === "paragraph" && leads * 3 > whole.length;
    lead = text = "";
    leads = 0;
    begun = false;
    if (whole === "") return;
    if (kind === "heading") {
      const title = titled(whole);
      if (!news && title.startsWith("what's new")) {
        news = true;
        newsLevel = level;
        return;
      }
      if (!news && !folded && /^fix(ed|es)$/.test(title)) {
        news = true;
        newsLevel = level;
      }
      // Downloads is a screen of Arroxy's, whose news a part of that name tells.
      if (title === "download" && level <= newsLevel) news = false;
    }
    if (!news || elsewhere || room <= 0) return;
    if (whole.length > room) lines.push({ kind, text: `${whole.slice(0, room)}…` });
    else
      lines.push(
        kind === "heading" || first === "" || rest === ""
          ? { kind, text: whole }
          : { kind, lead: first, text: rest },
      );
    room -= whole.length;
  };
  // A tag's name ends where it does, so one never closed is read once and not once per letter.
  for (const [, closes, tag, inside, words] of html.matchAll(
    /<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?![a-zA-Z0-9])([^<>]*)>|([^<]+|<)/g,
  )) {
    if (words !== undefined) {
      if (away) leads += words.length;
      // Bold words at a line's start stand out, with the spaces between them; any later are words like the others.
      begun ||= !bold && /\S/.test(words);
      if (begun) text += words;
      else lead += words;
      continue;
    }
    const name = tag!.toLowerCase();
    if (name === "strong" || name === "b") bold = closes === "";
    else if (name === "a") away = closes === "" && inside!.includes("/releases/tag/");
    else if (name === "br") text += " ";
    else if (name === "details" && news) break;
    else if (/^(p|li|ul|ol|div|h[1-6]|blockquote|pre|table|tr|hr|details|summary)$/.test(name)) {
      // A list's item may hold a paragraph, which is still that point's.
      if (name === "p" && kind === "point") continue;
      end();
      if (name === "details") folded = closes === "";
      const heading = closes === "" ? /^h([1-6])$/.exec(name) : null;
      if (heading !== null) level = Number(heading[1]);
      kind = heading !== null ? "heading" : closes === "" && name === "li" ? "point" : "paragraph";
    }
  }
  end();
  return lines;
};

/** The notes of `version` in `atom`, GitHub's list of releases; none where the list or its page has none. */
export const offeredIn = (atom: string, version: string): OfferedLines | undefined => {
  const entry = atom
    .split(/<entry[\s>]/)
    .slice(1)
    .find((e) => between(e, "<link", ">")?.includes(`/releases/tag/v${version}"`));
  const content = entry === undefined ? undefined : between(entry, "<content", "</content>");
  if (content === undefined) return undefined;
  const lines = linesOf(unescaped(content.slice(content.indexOf(">") + 1)));
  return lines.length === 0 ? undefined : lines;
};
