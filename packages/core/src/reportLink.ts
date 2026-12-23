// What of a download's link a report may carry, once the person said yes to
// sending it.  A link can hold what they never meant to share: a password, a
// token that opens a private page, the address of a server at home.  The
// person sees the text this module gives and nothing else goes, but nobody
// can be asked to spot a key in a link.
//
// **It keeps what is known to be harmless,** never what merely shows no sign
// of a key: a random word can't be told from one.  Where a site's rule names
// the item or an account's page, that is the shortest link that names it; on
// a known site without a rule, a page whose address is a title of four words
// or more, after nothing but sections it knows (`SECTION`), less its
// parameters; and in any doubt, and on any other site, the site's main
// domain alone.

import { siteSaid } from "./knownSites.ts";
import { siteLabel } from "./reports.ts";

/** A link as the site rules read it. */
export interface ReadLink {
  // The link without its trackers.
  readonly u: URL;
  // What a site's rule says it names, the same text for each link of one
  // thing; none for a host no rule knows and for a guess.
  readonly names?: string;
  // Its site has a rule, whether or not that says what the link names.
  readonly ruled?: true;
  // What it names is only for those it was shared with, is the person's own
  // page, or holds what they typed: a share link, a private video's id, their
  // feed, a search.
  readonly private?: true;
  // It names a list, not one item.
  readonly list?: true;
}

// What stands before a key in a path, as a segment of its own, and names a
// key as a parameter.
const MARKS =
  /^(?:s|d|f|gp|sh|share|shared|sharing|invite|invited|guest|join|token|key|auth|login|access|pass|password|pwd|pin|code|reset|private|secret|unlisted|signed|sig|hmac|session|my|me|account|accounts)$/i;
const SIGNS =
  /token|secret|passw|^pwd?$|^pass$|auth|sign|^sig|hmac|^hash$|^h$|^md5$|key|credential|session|^sid$|policy|expir|^exp$|^e$|^st$|^x-(?:amz|goog|oss)-|invite|share|^code$|^access|^login$|^user/i;
// What stands in the path of a page that is the person's own or holds what
// they typed, as a segment of its own.
const OWN =
  /^(?:search|searches|find|results?|query|saved?|saves|likes?|liked|upvoted|downvoted|hidden|bookmarks?|favou?rites?|faves|watch-?later|history|messages?|direct|inbox|dm|dms|chat|joinchat|notifications|settings|preferences|dashboard|discover|hashtag|tags?|feed|FEmusic_\w+|(?:VL)?(?:LL|FL)[\w-]{20,}|following|subscriptions|library|purchases|home|my|me|mine|drafts?|drive|folders?|files?|work|manage|edit)$/i;
// YouTube's lists of the person's own: watch later, liked, favourites, saved.
const OWN_LIST = /^(?:WL|LL|FL|SE)/;
// What may stand before a title: a section, a language or a date.  Known
// words alone, since any other could be a key, a name or what they typed in
// some language.
const SECTION =
  /^(?:\d{1,4}|en|de|fr|es|it|pt|nl|pl|ru|uk|tr|ja|ko|zh|ar|cs|sv|da|fi|hu|ro|el|(?:live-)?(?:video|clip|movie|film|episode|song|podcast|article|post|game|wallpaper|image|photo|picture|program|programme|recipe|lecture|talk|event)s?|watch|shows|series|music|audio|news|story|stories|blog|sports?|anime|gallery|galleries|arts?|tv|category|categories|animals?|abstract|fantasy|landscape|lifestyle|nature|pixel-art|sci-fi|vehicles?|others?|culture|politics|science|tech|technology|entertainment|world|business)$/i;
// Listed sites where a title says nothing of who may see the page: a link is
// all that keeps a file, a picture, a recording or a meeting there to those
// it was given to, or it leads elsewhere, names a person or is a search.
const KEPT_BY_LINK: ReadonlySet<string> = new Set(
  `
  23video.com acidimg.cc app.box.com bbcollab.com bit.ly box.com brightcove.com bunkr.cr
  catbox.moe cda.pl clipchamp.com cloudflarestream.com clyp.it cyberdrop.cr cyberfile.me
  discord.com dropbox.com embed.vidyard.com ent.box.com erome.com fapello.com fappic.com
  fathom.video filester.me gameclips.io gofile.io goonbox.cr gopro.com gotostage.com
  hearthis.at href.li hubs.vidyard.com imagebam.com imagefap.com imagepond.net
  imageshack.com imagetwist.com imagevenue.com imgadult.com imgbb.com imgbox.com
  imgchest.com imgclick.net imgdrive.net imglike.com imgpile.com imgpv.com imgspice.com
  imgtaxi.com imgth.com imgwallet.com imx.bz imx.to issuu.com ivideon.com jpg7.cr
  jwplayer.com kaltura.com koofr.net ladigitale.dev lensdump.com linkedin.com lnk.lt
  loom.com medal.tv mediadelivery.net mixdrop.ag muse.ai mux.com myportfolio.com
  nsfwalbum.com on24.com panopto.com panopto.eu photobucket.com picstate.com pixeldrain.com
  pixhost.cc play.vidyard.com postimages.org putmega.com s3nd.pics screencast-o-matic.com
  screencast.com screencastify.com screenrec.com share-image.com share.vidyard.com
  sharepoint.com silverpic.net slickpic.com smugmug.com sproutvideo.com stream.new
  streamable.com t.co teachable.com telegra.ph tun.in turbo.cr turboimagehost.com
  twentythree.net uploadir.com urlgalleries.com ustudio.com veo.co vid.ly viddler.com
  videodelivery.net videopress.com vids.io vidyard.com vimeopro.com vipr.im voca.ro
  vocaroo.com webex.com webmshare.com wim.tv wistia.com wistia.net xboxclips.com yadi.sk
  zoom.us
  `
    .trim()
    .split(/\s+/),
);
// A word in a title that says it isn't for everyone, or that it was typed.
const TOLD = /^(?:private|unlisted|search|invitation)$/i;
const EXTENSION =
  /\.(?:html?|php|aspx?|jsp|mp4|m4v|mkv|webm|mov|avi|m3u8|mpd|mp3|m4a|ogg|opus|wav|flac|jpe?g|png|gif|webp|pdf|xml|rss|json)$/i;

// A word a person could have written: letters that can be said, a short
// number, or the two as `ep12`, `1080p` and `s01e05` hold them.
const reads = (word: string): boolean => {
  if (/^\d+$/.test(word)) return word.length <= 12;
  if (/^(?:\d{1,4}\p{L}{1,2}|\p{L}{1,8}\d{1,3}|s\d{1,2}e\d{1,3})$/iu.test(word)) return true;
  return (
    /^[\p{L}\p{M}]{1,18}$/u.test(word) &&
    (word.match(/\p{Ll}(?=\p{Lu})/gu)?.length ?? 0) <= 1 &&
    !/^\p{Lu}{5,}$/u.test(word) &&
    !/[bcdfghjklmnpqrstvwxz]{5}/i.test(word) &&
    !/^[bcdfghjklmnpqrstvwxz]{4,}$/i.test(word)
  );
};
const segmentReads = (s: string): boolean => s.split(/[-_.]+/).every((w) => w === "" || reads(w));

// Text as it reads once every `%` code is undone; none when one can't be, or
// when they nest deeper than any honest link's.
const decoded = (s: string): string | undefined => {
  let now = s;
  for (let n = 0; n < 4; n++) {
    let next: string;
    try {
      next = decodeURIComponent(now);
    } catch {
      return undefined;
    }
    if (next === now) return now;
    now = next;
  }
  return undefined;
};
const segmentsOf = (path: string) => path.split("/").filter((s) => s !== "");

// A path a rule read: its item's id may be any text, so only what never
// stands in one is a sign.
const namedPathHolds = (path: string): boolean => {
  const plain = decoded(path);
  if (plain === undefined || /[;=\\]|:\/|[^/]@|\/\+|\p{C}/u.test(plain)) return false;
  const segments = segmentsOf(plain);
  return !segments.some(
    (s, i) =>
      /^(?:s|sh|share|token|key|sig)[-_!]./i.test(s) || (i > 0 && MARKS.test(segments[i - 1]!)),
  );
};
// A list's page: an account's or an album, not what the person keeps or
// typed, nor a mix made for one person, whom SoundCloud names after `::`.
const listReads = (u: URL): boolean =>
  [...u.searchParams.keys()].every((k) => /^(?:list|id|v)$/.test(k)) &&
  !segmentsOf(decoded(u.pathname) ?? "search").some((s) => OWN.test(s) || s.includes("::"));
// Any other path on a known site.  Four words in a row are no key, code or
// phone number.
const titleReads = (path: string): boolean => {
  const segments = segmentsOf(decoded(path) ?? "");
  const parts = (segments.pop() ?? "").replace(EXTENSION, "").split(/[-_]+/);
  const numbers = parts.filter((p) => /^(?:\d{1,4}p?|s\d{1,2}e\d{1,3})$/i.test(p));
  const words = parts.filter((p) => /^\p{L}/u.test(p) && reads(p) && !numbers.includes(p));
  return (
    words.length >= 4 &&
    words.every((w) => !/\d/.test(w) && !SIGNS.test(w) && !TOLD.test(w)) &&
    numbers.length <= 2 &&
    words.length + numbers.length === parts.filter((p) => p !== "").length &&
    segments.every((s) => SECTION.test(s))
  );
};

// The shortest link that still names the same thing: its parameters, then
// its last segments, dropped one at a time.
const shortest = (u: URL, same: (link: string) => boolean): URL => {
  let now = u;
  const tries = (change: (next: URL) => void): boolean => {
    const next = new URL(now);
    change(next);
    if (next.href === now.href || !same(next.href)) return false;
    now = next;
    return true;
  };
  for (const k of new Set(u.searchParams.keys())) tries((n) => n.searchParams.delete(k));
  while (
    segmentsOf(now.pathname).length > 0 &&
    tries((n) => void (n.pathname = `/${segmentsOf(n.pathname).slice(0, -1).join("/")}`))
  );
  return now;
};

// Whether a part in the middle of the path, which reads as a key, names nothing.
const holdsMore = (u: URL, same: (link: string) => boolean): boolean => {
  const segments = segmentsOf(u.pathname);
  return segments.some((s, i) => {
    if (i === 0 || i === segments.length - 1 || segmentReads(s)) return false;
    const less = new URL(u);
    less.pathname = `/${segments.filter((_, j) => j !== i).join("/")}`;
    return same(less.href);
  });
};

// The longest link the reports' address takes.
const LONGEST = 2000;

/**
 * A link as a report may carry it; nothing for one that isn't a public
 * site's.  `read` is the site rules' reading of a link.
 */
export const makeLinkForReport =
  (read: (link: string) => ReadLink | undefined) =>
  (link: string): string | undefined => {
    const found = read(withoutOwnList(link));
    if (found === undefined || !/^https?:$/.test(found.u.protocol)) return undefined;
    const domain = siteLabel(found.u.host, false);
    if (domain === "private") return undefined;
    const site = `https://${domain}/`;
    const kept = keptOf(found, domain, read);
    return kept === undefined || kept.length > LONGEST ? site : kept;
  };

// A video opened from a list of the person's own, without that list.
const withoutOwnList = (link: string): string => {
  if (!URL.canParse(link)) return link;
  const u = new URL(link);
  if (u.pathname === "/playlist" || !OWN_LIST.test(u.searchParams.get("list") ?? "")) return link;
  u.searchParams.delete("list");
  return u.href;
};

// The link itself, less what it needn't hold; none when in doubt.
const keptOf = (
  found: ReadLink,
  domain: string,
  read: (link: string) => ReadLink | undefined,
): string | undefined => {
  const u = new URL(found.u);
  if (u.username !== "" || u.password !== "" || found.private === true) return undefined;
  if (found.ruled !== true && siteSaid(domain, false) === undefined) return undefined;
  u.hash = "";
  if (OWN_LIST.test(u.searchParams.get("list") ?? "")) return undefined;
  const signed = (l: URL) => [...l.searchParams.keys()].some((k) => SIGNS.test(k));
  if (found.names !== undefined) {
    const same = (l: string) => read(l)?.names === found.names;
    const least = shortest(u, same);
    // An id is never two parts, whose second may be its key.
    const parted = [...least.searchParams.values()].some(
      (v) => decoded(v)?.includes("/") !== false,
    );
    return signed(least) ||
      parted ||
      !namedPathHolds(least.pathname) ||
      holdsMore(least, same) ||
      (found.list === true
        ? !listReads(least)
        : OWN.test(segmentsOf(decoded(least.pathname) ?? "")[0] ?? ""))
      ? undefined
      : least.href;
  }
  // A site's own rule doesn't know the page, or one that signs the link says
  // that its path was made for one person.
  if (found.ruled === true || signed(u)) return undefined;
  if (
    !/^(?:www\.|m\.)?$/.test(u.hostname.slice(0, -domain.length)) ||
    KEPT_BY_LINK.has(domain) ||
    !titleReads(u.pathname)
  )
    return undefined;
  u.search = "";
  return u.href;
};
