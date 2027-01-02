// What a web address says by its shape alone: whether it names one video, post
// or story, and whether two of them name the same.  No site's name is known here.

import { nameOf } from "./words.ts";

export type Address = Pick<URL, "hostname" | "pathname" | "search">;

/**
 * A word for a video or a post with a name after it.  `/videos/` alone is a
 * list of them, and `/reels/audio/…` a list of those with one sound.
 */
const WORD =
  /\/(?:watch|videos?|films?|movies?|v|reels?|p|status|shorts|clips?|live|embed|talks|comments|post|gag|gallery|details|view)\/(?!(?:audio|sounds?|music|tags?|topics?|categor(?:y|ies)|channels?|explore|all|latest|trending|popular|new|search)(?:\/|$))[^/?#]+/i;
/** A page that plays what its query names, such as `/view_video.php?viewkey=…`. */
const PLAYS = /(?:^|[/_-])(?:watch|video|play|player|clip|film|movie|embed|view)(?:\.\w+)?\/?$/i;
/** What a query calls the name of a video; an id of anything else, such as a user's or a channel's, names none. */
const ID =
  /^(?:v|vid|video|clip|film|movie|media|episode|id|key)$|(?:video|vid|vod|clip|film|movie|media|episode|content|asset|entry|item|story|post|view|play|stream|lesson)[_-]?(?:id|key)$/i;
/** What says where a link was pressed, and nothing of where it leads. */
const TRACKER = /^(?:utm_\w+|fbclid|gclid|igsh|igshid|mc_eid)$/i;
/** Words before someone's name or a subject: what stands there is no video. */
const PEOPLE =
  /^\/@[^/]+\/?$|\/(?:users?|u|profiles?|authors?|people|tags?|topics?|categor(?:y|ies)|channels?|c|r|creators?|artists?|models?|search|hashtag|audio|sounds?|music|places?|locations?|events?|groups?|lists?|playlists?|collections?)(?:\.\w+)?(?:\/|$)/i;
const LIST =
  /^\/?$|\/(?:videos?|reels?|shorts|clips?|watch|live|explore|feed|home|foryou|following|popular|trending|new|hot|top|all|search|newsroom|news)\/?$/i;

const wordsOf = (u: Address): ReadonlyArray<string> =>
  [...new URLSearchParams(u.search)].filter(([k]) => !TRACKER.test(k)).map((x) => x.join("="));
const idsOf = (u: Address): ReadonlyArray<string> =>
  [...new URLSearchParams(u.search)].filter(([k, x]) => ID.test(k) && x !== "").map(([, x]) => x);

/** Names one video or one post. */
export const names = (u: Address): boolean =>
  WORD.test(u.pathname) || (PLAYS.test(u.pathname) && idsOf(u).length > 0);
/** Is a film's own, and not a post's or a talk's, which may have words and pictures alone. */
export const isFilms = (u: Address): boolean =>
  /\/(?:watch|videos?|films?|movies?|v|reels?|shorts|clips?)\/[^/?#]/i.test(u.pathname)
    ? names(u)
    : PLAYS.test(u.pathname) && idsOf(u).length > 0;
/** An address that holds many things and is none of them. */
export const isList = (u: Address): boolean => !names(u) && LIST.test(u.pathname);
/** A site's own policy or terms, which name no film, however long their name; a story on the law may lie in such a folder too. */
export const isHouse = (u: Address): boolean =>
  /\/(?:legal|terms|privacy|policies|cookies?)\/(?:[^/]*-)?(?:policy|policies|notice|terms|conditions|statement|use|service)\/?$/i.test(
    u.pathname,
  );
/** Someone's page, or a subject's. */
export const isPeople = (u: Address): boolean => !names(u) && PEOPLE.test(u.pathname);
/** Folders of things that hold many, though what stands there has a code for a name. */
const HOLDS =
  /^(?:albums?|series|seasons?|shows?|boards?|folders?|teams?|sets?|spaces?|rooms?|pages?|publications?|help|account|login|auth)$/i;
/** A code no one chose, as a site gives each of its things: `dgF114eSgR86`. */
const isCode = (x: string): boolean =>
  /^[\w-]{8,}$/.test(x) && /\d/.test(x) && /[a-z]/.test(x) && /[A-Z]/.test(x);
/** A file that is one thing.  A page's own, such as `/about.html`, may be any page of the site's. */
const isFile = (last: string, alone: boolean): boolean =>
  /\.(?:webm|ogv|mp4|mov)$/i.test(last) ||
  (/\.html?$/i.test(last) &&
    !/^(?:index|default|home|main)\./i.test(last) &&
    (!alone || /\d|[-_]/.test(last)));
/** Names one thing: a video, a post, or what only one story or one film has for a name: several words, a long number or a code. */
export const isItem = (u: Address): boolean => {
  if (names(u)) return true;
  if (isList(u) || isPeople(u)) return false;
  const parts = u.pathname.split("/").filter(Boolean);
  const last = parts.at(-1) ?? "";
  // A person's name may have words too, and stands alone.
  return (
    last.split("-").length >= (parts.length > 1 ? 4 : 5) ||
    (parts.length > 1 ? /\d{6}/ : /^\d{6,}$/).test(last) ||
    /\/20\d\d\/\d\d?\//.test(u.pathname) ||
    (parts.length > 1 && isCode(last) && !HOLDS.test(parts.at(-2)!)) ||
    isFile(last, parts.length === 1)
  );
};
/** Leads to some one place of a site's, though its shape doesn't say of what sort: a folder's page, or what a query asks for. */
export const isPlace = (u: Address): boolean =>
  !isList(u) && !isPeople(u) && (/\/[^/]+\/[^/]/.test(u.pathname) || u.search.length > 1);

export const isOneSite = (a: Address, b: Address): boolean =>
  a.hostname.replace(/^www\./, "") === b.hostname.replace(/^www\./, "");
/**
 * Whether `part` is `whole`, or lies in it: its comments, a moment of it, or a
 * thing that a list's address is only the beginning of.  So where each is in
 * the other they name the same, and one way alone says no more than that.
 */
export const isIn = (part: Address, whole: Address): boolean => {
  const [a, b] = [whole, part].map((u) => u.pathname.replace(/\/$/, "")) as [string, string];
  const has = wordsOf(part);
  return (
    isOneSite(part, whole) &&
    (a === b || b.startsWith(`${a}/`)) &&
    wordsOf(whole).every((w) => has.includes(w))
  );
};
export const isSame = (a: Address, b: Address): boolean => isIn(a, b) && isIn(b, a);
/** Whether `to` stands where `u` does, as one video's address beside another's where neither has a word for it. */
export const isBeside = (u: Address, to: Address): boolean => {
  const folder = (x: Address) => x.pathname.replace(/[^/]*\/?$/, "");
  return folder(u) === folder(to) && !isList(to) && !isPeople(to);
};
/** One name for all the addresses of one thing: where its path names it, or an id in its query, the rest only says how it was found. */
export const keyOf = (u: Address): string => {
  const path = u.pathname.replace(/\/$/, "");
  const isNamed = isItem({ hostname: u.hostname, pathname: u.pathname, search: "" });
  const rest = isNamed ? "" : `?${(names(u) ? idsOf(u) : wordsOf(u)).join("&")}`;
  return `${u.hostname.replace(/^www\./, "")}${path}${rest}`;
};
/** What is shown of a video that has no name, by its address alone: a file's name, the words in it, or else the address itself, which claims to be no name. */
export const calls = (u: URL): string => {
  const last = nameOf(u.href).replace(/\.html?$/i, "");
  if (/\.\w+$/.test(last) && u.pathname.length > 1) return last;
  const words = last.split(/[-_]+/).filter((x) => /\p{L}/u.test(x));
  return words.length > 2
    ? words.join(" ")
    : u.href.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "");
};
/** What one item's address may have after it, and still mean that item. */
const FORM = /^(?:\/(?:video|photo|comments?|embed|amp|share)(?:\/\d+)?)?\/?$/i;
/** Whether both are forms of one item's address: a site may write it with its post's `/video/1`, or with words of where it was found. */
export const isOneItem = (a: Address, b: Address): boolean => {
  if (isSame(a, b)) return true;
  const isNamedBy = names(a) && idsOf(a).length > 0 && idsOf(a).join() === idsOf(b).join();
  if (isNamedBy && isOneSite(a, b) && a.pathname === b.pathname) return true;
  const [x, y] = a.pathname.length <= b.pathname.length ? [a, b] : [b, a];
  const path = x.pathname.replace(/\/$/, "");
  return (
    isOneSite(a, b) &&
    isItem({ hostname: x.hostname, pathname: x.pathname, search: "" }) &&
    y.pathname.startsWith(path) &&
    FORM.test(y.pathname.slice(path.length)) &&
    idsOf(a).join() === idsOf(b).join()
  );
};

// ---- What a frame shows, by its address.

/** Words of a path before the name of what is played.  `player` is none: what follows may be the player's own settings. */
const BEFORE =
  /^(?:embed|videos?|v|e|clips?|films?|movies?|watch|shorts|reels?|posts?|p|status|live|media|episodes?|play|talks|view)$/i;
/** Parts of a path that say how something is played. */
const HOW =
  /(?:^|[-_.])(?:player|iframe|frame|index|widget|default|config|settings|loader|template)(?:[-_.]|$)|^live[-_]?stream$|^v\d{1,2}$|^v?\d{1,2}(?:\.\d{1,3})+$/i;
/** A query's word that is switched on or off, and names nothing. */
const SWITCH = /^(?:true|false|yes|no|on|off|auto|[01])?$/i;
const isName = (x: string): boolean => {
  const word = x.replace(/\.(?:html?|php|aspx?)$/i, "");
  // With an ending it is a file of the player's own, but for one with a film's number.
  return !HOW.test(x) && (word === x ? /[\dA-Z_-]/ : /\d{4}/).test(word) && !x.startsWith("@");
};
const partsOf = (u: URL) => u.pathname.split("/").filter(Boolean);
/** The path names what is played, after a word for it; right after `player` it may be that player's own name. */
const isNamedIn = (parts: ReadonlyArray<string>): boolean => {
  const from = parts.findIndex((x) => BEFORE.test(x));
  return (
    from >= 0 &&
    parts.slice(from + 1).some((x, i, all) => isName(x) && !/player$/i.test(all[i - 1] ?? ""))
  );
};
/** `v` may be the version of a file, and `id` that of the player's own place in the page. */
const isPlayed = (u: URL, k: string, x: string): boolean =>
  ID.test(k) &&
  !SWITCH.test(x) &&
  !HOW.test(x) &&
  !(k === "v" && (/\.html?$/.test(u.pathname) || /^[\d.]{1,5}$/.test(x)));
/**
 * Whether the address of a player in a frame names what it plays.  One that is
 * told later, by a message, or that names a file of settings says only how.
 */
export const namesPlay = (u: URL): boolean => {
  if (!/^https?:$/.test(u.protocol)) return false;
  const inner = (x: string) => {
    const to = URL.parse(x);
    return to !== null && (names(to) || /\.(?:mp4|webm|m3u8|mpd)$/i.test(to.pathname));
  };
  return (
    isNamedIn(partsOf(u)) ||
    [...u.searchParams].some(
      ([k, x]) =>
        isPlayed(u, k, x) ||
        (k === "list" && x.length > 9) ||
        (/^(?:href|url|src|file)$/i.test(k) && inner(x)),
    ) ||
    (/^#[^=?/]{3,}$/.test(u.hash) && isName(u.hash.slice(1)))
  );
};
/**
 * Whether a page treats a frame as a player, where its address doesn't say so:
 * it lets it fill the screen and play what is protected or in a window of its
 * own, and gives it a film's shape.  A box of someone's posts is let as much,
 * and stands upright.
 */
export const isLetPlay = (f: HTMLIFrameElement, width: number, height: number): boolean => {
  const allow = f.getAttribute("allow") ?? "";
  const shape = width / height;
  return (
    (f.hasAttribute("allowfullscreen") || /\bfullscreen\b/.test(allow)) &&
    /\b(?:encrypted-media|picture-in-picture)\b/.test(allow) &&
    shape > 1.6 &&
    shape < 1.9
  );
};
/**
 * Whether a frame's address is a player's, by its path or by the video its
 * query names, never by its host: a site's `embeds.` may hold a form.
 * `/a-story/embed/` is the card of another page.
 */
export const isPlayerAt = (u: URL): boolean => {
  const parts = partsOf(u);
  if (/^embed$/i.test(parts.at(-1) ?? "") && parts.length > 1) return isNamedIn(parts);
  return (
    parts.some((x) => /^(?:embed|player|video)/i.test(x)) ||
    [...u.searchParams].some(
      ([k, x]) => /^(?:video|clip|film|movie)(?:_?id)?$/i.test(k) && isPlayed(u, k, x),
    )
  );
};
