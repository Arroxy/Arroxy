// What an order of tasks goes by where that takes a rule (calls.ts, `Sort`):
// the core orders its pages by these, and a client places a record its watch
// sends among the pages it read by the same rule, so the two never disagree.
// Node and browser safe.

// One fixed locale, whatever language the core or a window runs in, since
// each language orders some letters its own way; `und` names none, and falls
// back to the process's own.  Case and accents aside, and a number by its
// value, so Part 2 comes before Part 10.
const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Orders two names A to Z: negative when `a` comes first, 0 when they differ in case or accents alone. */
export const compareNames = (a: string, b: string): number => names.compare(a, b);

// Node and every browser have it; this package takes the types of neither.
declare const URL: { readonly parse: (link: string) => { readonly hostname: string } | null };
/** A link's host as a person reads it; none for a text that is no link. */
export const hostOf = (link: string): string | undefined => {
  const host = URL.parse(link)?.hostname.replace(/^www\./, "");
  return host === "" ? undefined : host;
};

/**
 * What `channel` goes by, as a row shows it: who made the item, as its site
 * names them; a link's own file (`file`) names no one, so the host it is from.
 */
export const channelOf = (s: {
  readonly by?: string | undefined;
  readonly file: boolean;
  readonly link?: string | undefined;
}): string | undefined => s.by ?? (s.file && s.link !== undefined ? hostOf(s.link) : undefined);

// Above any sound's bits a second.
const PICTURE = 1e9;
/**
 * What `quality` goes by, the better the larger: a picture by its size, above
 * every sound alone, which goes by its bitrate; none where neither is known.
 */
export const qualityRank = (q: {
  readonly height?: number | undefined;
  readonly audioBitrate?: number | undefined;
}): number | undefined => (q.height === undefined ? q.audioBitrate : PICTURE + q.height);
