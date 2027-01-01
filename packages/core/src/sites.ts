// Sites: how sites serve media and how to ask without getting banned.
// Its calls: `recognize(link)` (in `rules`),
// the link cleaned, its site and what it names, or `ignored` with a reason
// code, with no request; `refuses(link)`, whether the manifest in force
// refuses it; `probe`, `fetch` and `segments`; and `thumbnail(item)`, an
// item's picture for a client.  A step's call gets its step's id and
// attempt epoch, _now_, `tryAt`, the work folder, which holds what a
// stopped call left (partial files and the downloader's resume notes
// beside them), and, for a list, its walk (`SitesWalk`): its filters, its
// listing handler, which decides from each batch whether to go on, and
// that list's cursor.
//
// It hides the site rules; the tracker rules (`withoutTrackers`), which
// clean a link before anything reads it, so a release whose rules strip
// more may key a generic site's re-pasted link apart from the item it
// stored, accepted as rare; the downloaders, one adapter package each, and
// the resolver that picks one and reads its errors' classes: gallery-dl
// and yt-dlp, and in a dev or test core the fixture site's (`siteRules`);
// each attempt on the route setting; the tools each call declares,
// readied by Host before the call takes a slot; the classes backoff,
// cooldown, reprobe, not yet and identity; which route an attempt takes and,
// once seeding is built, the incoming port; and the thumbnail cache.  Each
// site's pacing, and the cooldowns that hold every step they cover, are its
// gate's (`site-gates.ts`).  A backoff holds only its own step: a limit that is the site's is
// a cooldown.  Cooldowns and each step's backoff are kept in Sites' tables
// until they end (ARCHITECTURE.md, Waits, "A held step is offered again").
// An extra's subtitles and thumbnail are fetches of their own, which a
// cooldown may hold apart from the media's; SponsorBlock's segments are a
// request Sites makes itself, anonymous, under SponsorBlock's own site key
// (ARCHITECTURE.md, Failures, "A task's main output is required").  It
// keeps each item's fresh offer, which answers a later probe of the item
// with no request, and holds a probe whose item's probe already runs (see
// "Fresh offers" below).
// A probe given a walk lists the list it finds into the walk's handlers
// (`SitesWalk`), keying each row by what it leads to.

import { createHash, randomUUID } from "node:crypto";
import * as dns from "node:dns";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import { isAddress } from "@arroxy/contract/address";
import { failures, type SiteReason } from "@arroxy/contract/codes";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  type FileSystem,
  Latch,
  Layer,
  Option,
  Random,
  Schedule,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import { HttpClient, type HttpClientResponse } from "effect/http";
import type { SqlClient } from "effect/sql";
import type {
  Continues,
  Downloader,
  Instance,
  Playable,
  Probe,
  ProbeReport,
} from "@arroxy/engine/downloader";
import { fileOfLink } from "@arroxy/engine/files";
import type {
  DownloaderError,
  DownloaderWhy,
  Entry,
  Fetched,
  Filter,
  Identity,
  Json,
  ListHeader,
  ListKind,
  Offer,
  Tab,
  Pick,
  Probed as Learned,
  Range,
  RouteKind,
  Run,
  Thumbnail,
  ThumbnailPick,
  ToolName,
  ToolRef,
  Gone,
  WallReason,
} from "@arroxy/engine/values";
import { type Claim, Spawner } from "@arroxy/engine/values";
import { fixture, fixtureSites } from "@arroxy/engine-fixture/fixture";
import { overSeveral } from "@arroxy/engine-aria2/aria2";
import { gallerydl } from "@arroxy/engine-gallerydl/gallerydl";
import {
  browserProfiles,
  linuxBrowserNeeds,
  readBrowserCookies,
  straightFiles,
  ytdlp,
} from "@arroxy/engine-ytdlp/ytdlp";
import { type Flatpak, missingShare } from "@arroxy/os/flatpak";
import type {
  Comment,
  CommentSort,
  CommentsRead,
  Header,
  NoPage,
  PageFailure,
  PageKind,
  PageRead,
  Reader,
  Row,
} from "@arroxy/pages/reader";
import { fixturePages } from "@arroxy/pages/fixture";
import { youtubeReader } from "@arroxy/pages-youtube/reader";
import {
  isYoutubeListId,
  parseYoutubeLink,
  type YoutubeLink,
  youtubeListKind,
} from "@arroxy/youtube-links/links";
import {
  DRIVE_WAITS,
  folderFailure,
  slotKey,
  type Host,
  type Lease,
  type Resource,
  type ToolFailure,
} from "./host.ts";
import { type OrderFor, readOrders, type Shape } from "./orders.ts";
import { makeMinters, MINTER_TOOLS, type Minters, type MinterTools } from "./minter.ts";
import type { ItemKey, ListedRow } from "./library.ts";
import type { Log } from "./log.ts";
import { ChosenAt, type InLine } from "./dispatcher.ts";
import { makeFeed } from "./feed.ts";
import { type AccountWait, makeAccountTries } from "./account-tries.ts";
import { makeSiteAccounts } from "./site-accounts.ts";
import { type ListAccount, makeListAccounts } from "./list-accounts.ts";
import {
  type Account,
  type Answer,
  type Ask,
  type GateKey,
  type LineOf,
  makeSiteGates,
  type SiteGates,
  OTHER_SITES,
  type OwnLimits,
  type Pass,
  rebased,
  type Refused,
  refusedFor,
  type SiteAnswer,
  RESETS_FROM,
  type Rule,
  signedOut,
  type Standing,
  type Wait,
} from "./site-gates.ts";
import { makeTries, type Pace, untried, updated, type Versions } from "./site-tries.ts";
import { type GiveUpAfter, makeGivingUp, waitAfter } from "./giving-up.ts";
import { isOwnVersion, LOOK_KEY, toolKey } from "./tools.ts";
import {
  type Ended,
  type Failed,
  type Hold,
  type Progress,
  ownProbe,
  type StepRef,
  stepId,
  taskOfStepId,
} from "./model.ts";
import { asksOf, type Lyrics, lyricsAddress, lyricsIn, type Song } from "./lyrics.ts";
import type { Route } from "./settings.ts";
import {
  type BrowserRead,
  type BrowserSetting,
  BROWSER_RECHECK,
  copyFile,
  type Credential,
  keyOf as signInKey,
  saidKey,
  parseCookiesTxt,
  requestsAs,
  type SignInState,
} from "./signins.ts";
import { codeOf, dataFolderFiles as files, refusedByOs } from "./files.ts";
import { holdsIn } from "./holds.ts";
import { fetchInto, isSettling, settlesIn, settleAll } from "./partials.ts";
import {
  dispatcherFor,
  type QuietHold,
  ROUTE_KEY,
  routeKey,
  routeKind,
  toolsRoute,
} from "./routes.ts";
import { diedUnder, type Looks } from "./connections.ts";
import { unanswered } from "./http.ts";
import { endsAt } from "./progress.ts";
import { now, rfc3339, type Micros } from "./time.ts";
import { getDomain } from "tldts";
import { type Browser, decodedBody, decodedText, makeBrowser } from "./browsers.ts";
import { refusedTool, SpawnScope } from "./spawner.ts";
import { braveCatalog } from "@url-sanitize/brave";
import { clearurlsCatalog } from "@url-sanitize/clearurls";
import { compileSanitizer, mergeCatalogs } from "@url-sanitize/core";
import { firefoxCatalog } from "@url-sanitize/firefox";
import { saidOf } from "./redaction.ts";
import { makeLinkForReport } from "./reportLink.ts";

// ---- Site rules: which site a link belongs to and what it names, with no
// request, from the hosts each known site lists.  A link no known site
// claims belongs to the generic site keyed by its host without `www.`
// (`genericKey`).  Why: keying by host needs no public suffix list.

// What one link names, as its site's rule reads it: an item's id, a list's
// id and kind, both, or neither, as a page that names nothing Arroxy knows.
// `byName`: a list's id from a name the site lets change, such as a
// channel's handle, which its listing replaces by the site's own id.
// `forAccount`: a list of an account's own page, such as a profile or its
// tab, keyed from the account's own id its listing reports (see docs/adr/0010-items-keyed-by-site-id.md), never
// from a name its link shows.  `itemByName`: an item whose link names it
// by a name the site lets change, as a Bluesky post's names its author's
// handle: keyed only once its probe answers, by its offer's own link, or
// by the site's own id its downloader reports beside it (`Offer.siteId`).
// `byPath`: a list no rule names, keyed by its path (`orPath`).  `mine`: the
// signed-in account's own feed or list, such as its home (see docs/adr/0010-items-keyed-by-site-id.md) or YouTube's
// Watch Later, which goes out only as the site's sign-in.
// `share`: a share link, which names what it shares, an item unless it
// gives a list's kind, only once a probe follows its redirect; its own
// id is the sharer's, which keys nothing.
interface Named {
  readonly item?: string;
  readonly itemByName?: true;
  readonly list?: {
    readonly id: string;
    readonly kind: ListKind;
    readonly byName?: true;
    readonly forAccount?: (account: string) => string;
    readonly byPath?: true;
    readonly mine?: true;
  };
  readonly share?: { readonly list?: ListKind };
  // At a site whose videos have links of their own, a link that names none:
  // a post, a picture, or a page of them (`Shape`).
  readonly post?: true;
  // At a site whose items are posts, an item that is a video or a recording
  // of its own, which the site's video downloader reads and its lister can't.
  readonly video?: true;
  // The library type the link itself says, before its host's (`SiteRule.types`).
  readonly libraryType?: string;
  // A fallback's reading, since the link doesn't say whether it names an
  // item or a list: a path its site's rule doesn't know, or a host no rule
  // claims.  A rule that names nothing, `NONE` aside, guesses alike.
  readonly guessed?: true;
  // A page to find something on, such as a site's home, with nothing of its
  // own to download, though a downloader may claim it, as yt-dlp does
  // YouTube's home for the recommendations it changes at each visit.
  readonly browses?: true;
}
const namesSomething = (n: Named) =>
  n.item !== undefined || n.list !== undefined || n.share !== undefined;
// What a link names, as the order of its site's downloaders is kept by
// (`orders.ts`): an item, a list (a share link is followed before any
// downloader reads it), anything else, an item marked `video` included, or a
// site's `post`.
const shapeOf = (n: Named): Shape =>
  n.post === true
    ? "post"
    : n.item !== undefined && n.video !== true
      ? "item"
      : n.list !== undefined || n.share !== undefined
        ? "list"
        : "video";

// `names`: what a link on the site names.  `types`: the library type a
// host's links are, which the planner's type pick takes first
// (ARCHITECTURE.md, Library types).  `named`: how names show an item's id,
// when not as it is.  `sponsorBlock`: the base of the SponsorBlock API that
// covers the site's items, asked by the start of their ID's hash.
interface SiteRule {
  readonly site: string;
  // The site's name for people, which the core serves and its English
  // messages carry; records keep `site`.
  readonly name: string;
  readonly hosts: ReadonlyArray<string>;
  // `false` for a key no person visits, as SponsorBlock's API, which the
  // core serves no home for; a page, for a site whose home isn't its first
  // host's root over https; absent, that root.
  readonly home?: false | string;
  readonly names: (u: URL) => Named;
  readonly types?: { readonly [host: string]: string };
  // Hosts whose links' profile is a line of its own, apart from the site's
  // (link-profiles.ts), each by its name for people and its key, the host's.
  // Everything else about them, such as sign-in and pacing, is the site's.
  readonly profileHosts?: { readonly [host: string]: string };
  readonly pacing?: Pacing;
  readonly named?: (id: string) => string;
  // Whether an item's id, or the link that gives it, opens what its owner
  // shares with some people alone, so no report carries it.
  readonly privateId?: (id: string, u: URL) => boolean;
  readonly sponsorBlock?: string;
  // The base of the API asked for its songs' lyrics; absent, lrclib.net's.
  readonly lyrics?: string;
  // What the site calls what its lists hold, where it has one word for them
  // (`entryWordOf`); absent, a list's own kind says, else "items".
  readonly entries?: EntryWord;
  // How Arroxy uses the site's sign-in, or `false` for a key that has none,
  // as SponsorBlock's API (ARCHITECTURE.md, Sign-ins).
  readonly signIn?: SignInRule | false;
  // On a site that demands a site proof of every client: the page a
  // minter reads the site's challenge from, and the identities whose
  // attempts the anonymous minter's proof serves.  Anonymous always, which
  // the type requires, since Sites' only minter is anonymous; an attempt
  // of an identity left out is given no way to ask, as yt-dlp alone runs,
  // and its step never waits for the minter.  No rule serves `signed_in`
  // today.  No way to ask, rather than an answer of none: yt-dlp runs the
  // same either way, and an ask answered none would raise a notice of a
  // loss nobody saw.  Why no signed-in minter: a proof made anonymously,
  // sent signed in, is known to fail, which would come back as a misleading 403 and have the account
  // send proofs the site refuses.  Measured on YouTube, signed-in downloads
  // got the top picture with no proof: in 2026-11 none was asked, and from
  // yt-dlp 2026.11.23, which asks for its `web_embedded` client, a client
  // that needs none still served it (2026-12-01).  So a signed-in minter
  // waits until a signed-in download misses formats, which the real-site
  // suite's signed-in DASH download reports.
  readonly siteProof?: {
    readonly home: string;
    readonly identities: readonly ["anonymous", ...ReadonlyArray<Identity["_tag"]>];
  };
  // Its hosts' subdomains are the site's too, as a Tumblr blog's.
  readonly subdomains?: true;
  // Where a link of the site starts playing, as the query parameters it
  // reads say (YouTube's `t` and `start`); else the W3C media fragment
  // `#t=` any link to an item may carry, its start before any `,end`.
  readonly start?: ReadonlyArray<string>;
  // How its items' thumbnails are fetched for clients (see docs/adr/0011-every-request-on-the-users-route.md).
  readonly thumbnails?: ThumbnailRule;
  readonly searches?: ReadonlyArray<SearchRule>;
  // The length, in ms, of the preview the site gives in place of an item it
  // sells, where its search lists the item at that length and marks it in
  // no other way.
  readonly previewLength?: number;
}
// A site's search link: one search the site offers, by the key a search
// names it by, its name for people, its search page and that page's
// parameter for the words.  `names` reads the link they make back as a list
// of kind `search` keyed by those words as given, so a typed search and the
// same search pasted are one list.  A site with two searches keys the second apart, as YouTube
// Music's.  `also` is the path of another page of the site's that takes the
// words the same way and names the same search.  Only a site whose search a
// downloader on the signed list reads has one.
interface SearchRule {
  readonly key: string;
  readonly name: string;
  readonly page: string;
  readonly param: string;
  readonly also?: string;
}
// An input as stored or sent: the contract's `Input`, read loosely.
interface InputLike {
  readonly _tag?: unknown;
  readonly url?: unknown;
  readonly on?: unknown;
  readonly words?: unknown;
}
const searchAt = (key: string, name: string, page: string, param = "q"): SearchRule => ({
  key,
  name,
  page,
  param,
});
// What a site's lists hold, in the site's word, which clients only label.
// The list's own kind comes first where it says what the entries are (an
// album's are tracks, a gallery's posts), then a channel's tab whose entries
// aren't videos, then the site's one word, else "items", as for a site Arroxy
// has no rule for.
export type EntryWord = "videos" | "tracks" | "posts" | "items";
const entryWordFor = (
  rule: SiteRule | undefined,
  kind: ListKind | undefined,
  tab?: Tab,
): EntryWord => {
  if (kind === "album") return "tracks";
  if (kind === "tab" && (tab === "playlists" || tab === "releases")) return "items";
  if (rule?.entries !== undefined) return rule.entries;
  return kind === "gallery" || kind === "post" ? "posts" : "items";
};
// The generic site's key for a host no rule claims: the host itself, and
// for a host of one label, as on a home network, the host with its
// trailing dot (`nas.`), the same name written in full.  Why: a known
// site's key is one label with no dot, so a generic key never equals one
// and a link to `http://youtube/` never gets YouTube's pacing, sign-in or
// SponsorBlock.  `hostOfKey` reads the host back.
const genericKey = (host: string): string =>
  host.includes(".") || host.startsWith("[") ? host : `${host}.`;
const hostOfKey = (site: string): string => site.replace(/\.$/, "");
// The rule a host's links go by: one listing it, or one whose hosts it is
// a subdomain of where the rule says so.
const ruleOfHost = (rules: ReadonlyArray<SiteRule>, host: string): SiteRule | undefined =>
  rules.find((r) => r.hosts.includes(host)) ??
  rules.find((r) => r.subdomains === true && r.hosts.some((h) => host.endsWith(`.${h}`)));
// `stillSignedIn`: the plain request that asks the site whether a sign-in's
// cookies still sign in, read from its answer, `undefined` where the answer
// says neither, as a rate limit or an outage doesn't; absent where the site
// gives none.  `startSignedIn`: its downloads start signed in when it has a
// working sign-in, as on a site that serves nothing anonymous.
interface SignInRule {
  // The page a person signs in on, which a client opens for Sign in (in the
  // app, in Explore); absent: the site's home page.
  readonly page?: string;
  readonly stillSignedIn?: {
    readonly url: string;
    readonly signedIn: (status: number, body: string) => boolean | undefined;
  };
  readonly startSignedIn?: true;
  // A private item reads anonymously like one that never existed (YouTube's
  // private playlist: "does not exist", Instagram's stories to gallery-dl:
  // "could not be found"), so a gone in the task's own anonymous probe is one
  // downloader's answer (`endOf`): the next downloader has its turn, and with
  // none left the item is tried once more signed in, where the site has a
  // working sign-in that isn't Off, as an ordinary attempt under the account's
  // pacing that waits like any other.  The task ends gone only if the item is
  // still gone signed in, or every downloader that read it found it gone and
  // the site has no working sign-in; one that another downloader was refused,
  // couldn't read or found nothing in waits for a sign-in.  A list's entry
  // probes and the probes of the tasks a list added never retry, so a walk's
  // private or removed entries don't each spend the account.  A retry that
  // can't go out signed in (the credential lapses while it waits on pacing, or
  // the user turns the sign-in Off) waits for a sign-in like any signed-in
  // attempt, rather than ending gone.
  readonly privateLooksGone?: true;
  // The cookies that hold a signed-in session, which a site sets anew on
  // each sign-in and keeps while it lasts (ARCHITECTURE.md, Sign-ins, "A
  // source signs a site in only while it holds one"): a new value in one
  // is a new sign-in, another account's included.  Absent: only the
  // sign-in's state or source changes it.
  readonly session?: ReadonlyArray<string>;
  // An account that spans more hosts than the site's own, as Google's does
  // for every Google service: its `name` for people, and its `hosts` beside
  // the site's.  A site that names one lets a person sign in with another
  // account in Explore: its fix first clears the cookies of the site's
  // hosts and of these, so the sign-in page starts from no account, and
  // says so.
  readonly account?: { readonly name: string; readonly hosts: ReadonlyArray<string> };
}
// How hard Arroxy may ask a site by itself (ARCHITECTURE.md, Waits, "Sites
// paces each site's requests"); without an account's numbers, those of a site
// with no rule.
type Pacing = Omit<Rule, "account"> & { readonly account?: Rule["account"] };
// The allowance for a site's thumbnails, which Sites fetches itself for
// clients to show (see docs/adr/0011-every-request-on-the-users-route.md), apart from the site's pacing, so a picker's
// pictures never wait behind its downloads: how many at once, and the
// milliseconds between their starts.  `page`: the page the site shows its pictures on, which
// a thumbnail is asked for from; the home of its first host when unset, as
// pixiv's image host refuses a picture asked for from nowhere.  `http`: its
// own hosts may serve them over plain http, which only the fixture site's
// do.
interface ThumbnailRule {
  readonly requests: number;
  readonly spacing: readonly [min: number, max: number];
  readonly page?: string;
  readonly http?: true;
}
// A site with no thumbnail allowance of its own: its pictures usually come
// from a CDN, a few at a time.
const unruledThumbnails: ThumbnailRule = { requests: 4, spacing: [300, 900] };
// A site with no rule of its own.
const unruled: Rule = {
  atOnce: OTHER_SITES.atOnce,
  pause: [OTHER_SITES.pause - 200, OTHER_SITES.pause + 200],
  hour: OTHER_SITES.hour,
  connections: 4,
  account: { atOnce: 2, pause: [8500, 9500], hour: 40 },
};
// An id that is a link's path and query, as the generic site's are, shown
// as its last path segment without its extension: `clip` for
// `/media/clip.mp4?x=1`.  Empty when the path has no segment.
const lastSegment = (id: string) => {
  if (!id.startsWith("/")) return id;
  const raw =
    id
      .split("?")[0]!
      .split("/")
      .findLast((s) => s !== "") ?? "";
  let seg = raw;
  try {
    seg = decodeURIComponent(raw);
  } catch {}
  const dot = seg.lastIndexOf(".");
  return dot > 0 ? seg.slice(0, dot) : seg;
};

// The fixture site (fixture-site, site.ts): `/item/<id>` an item, which
// `?list=<id>` puts in a list too; `/list/<id>` a list; `/results?q=<words>`
// a search, as its page reader has it; `/media/<path>` the real media it
// serves, known by their path as the generic site's items are; `/share/<id>`
// a share link, which the site itself doesn't serve, for in-process tests to
// answer; `/v/<id>`, the fixture downloader's short link, is left unnamed on
// purpose, so only its probe finds it the same item as `/item/<id>`.  A
// list's id is its path, apart from the items' ids.  A `/list/` link
// doesn't say its list's kind, so it names a playlist, which the listing
// corrects.
const fixtureId = /^[A-Za-z0-9_-]+$/;
const fixtureNames = (u: URL): Named => {
  const inList = u.searchParams.get("list") ?? "";
  const list = (id: string) => ({ id: `/list/${id}`, kind: "playlist" as const });
  const item = /^\/item\/([A-Za-z0-9_-]+)$/.exec(u.pathname)?.[1];
  if (item !== undefined) return fixtureId.test(inList) ? { item, list: list(inList) } : { item };
  const listed = /^\/list\/([A-Za-z0-9_-]+)$/.exec(u.pathname)?.[1];
  if (listed !== undefined) return { list: list(listed) };
  const channel = /^\/channel\/([A-Za-z0-9_-]+)(?:\/videos)?$/.exec(u.pathname)?.[1];
  if (channel !== undefined)
    return { list: { id: `/channel/${channel}`, kind: "channel" as const } };
  const words = u.searchParams.get("q") ?? "";
  if (u.pathname === "/results" && words !== "")
    return {
      list: { id: `/results?${new URLSearchParams({ q: words })}`, kind: "search" as const },
    };
  if (/^\/share\/[A-Za-z0-9_-]+$/.test(u.pathname)) return { share: {} };
  const media = /^\/media\/[A-Za-z0-9_./-]+$/.exec(u.pathname)?.[0];
  return media === undefined ? {} : { item: media };
};

// YouTube, as its links name things (`@arroxy/youtube-links` reads the
// shapes, the yt-dlp adapter and YouTube's page reader read them the same
// way).  A video by its id: `watch?v=`, a short, a youtu.be, `/embed/` or
// `/live/` link; a clip by its own id, since its link doesn't say its
// video, and keyed so, never as its video; a channel's `/live` names the
// video it streams now, which it doesn't say.  A list by its id (`list=`,
// which a video link may carry too, a Mix included; `/playlist`,
// `/embed/videoseries`, YouTube Music's `/browse/VL<id>` and its page of a
// podcast): its kind from its id; an episode's page there names its video.
// A channel by its id (`/channel/UC…`, `/browse/UC…`), its handle (`/@…`, which YouTube matches in any case) or
// its old names (`/c/…`, `/user/…`), with a tab after it naming that tab,
// whose id is the channel's with the tab's segment, or a search of the
// channel's, with its query; a channel's listing keys it by the channel's id,
// which a handle or an old name doesn't say.  A search by its query and
// filter (`/results`, `/search`; YouTube Music's apart), and a hashtag's
// page, which YouTube matches in any case, as a playlist: its videos are what
// was asked for, never a search's one top result.  YouTube Music's
// album page (`/browse/MPRE…`) by that page's id, which may not be the id of
// the playlist it lists.  A link that says it is a podcast's is Podcasts,
// which goes before YouTube Music's own Music.
const youtubeNames = (u: URL): Named => {
  const link = parseYoutubeLink(u);
  if (link === undefined) return {};
  const named = youtubePageNames(link);
  // `/?v=<id>` is a video, which yt-dlp reads.
  if (u.pathname === "/" && !u.searchParams.has("v") && !namesSomething(named))
    return { browses: true };
  return link.podcast === true ? { ...named, libraryType: "podcasts" } : named;
};
const youtubePageNames = (link: YoutubeLink): Named => {
  const { page } = link;
  // A list by its id, the account's own where it is Watch later or liked
  // videos.
  const listOf = (id: string, kind: ListKind = youtubeListKind(id)) => ({
    id,
    kind,
    ...(kind === "watch_later" || kind === "liked" ? { mine: true as const } : {}),
  });
  const listed =
    link.list !== undefined && isYoutubeListId(link.list) ? listOf(link.list) : undefined;
  const of = (item: string | undefined): Named => ({
    ...(item === undefined ? {} : { item }),
    ...(listed === undefined ? {} : { list: listed }),
  });
  switch (page.page) {
    case "video":
      return of(page.video);
    case "videoseries":
    case "playlist":
      return of(undefined);
    case "search": {
      if (page.query === "") return {};
      const query = new URLSearchParams({
        q: page.query,
        ...(page.filter === undefined ? {} : { sp: page.filter }),
      }).toString();
      return { list: { id: `${link.music ? "music/" : ""}search?${query}`, kind: "search" } };
    }
    case "browse":
      if (!isYoutubeListId(page.id)) return {};
      return { list: page.show ? listOf(page.id, "show") : listOf(page.id) };
    case "hashtag":
      return {
        list: {
          id: `hashtag/${page.tag.toLowerCase()}${page.shorts ? "/shorts" : ""}`,
          kind: "playlist",
        },
      };
    case "clip":
      return { item: `clip/${page.id}` };
    case "channel": {
      const id =
        page.via === "handle"
          ? page.name.toLowerCase()
          : page.via === "channel"
            ? page.name
            : page.path;
      const byName = page.via === "channel" ? {} : { byName: true as const };
      if (page.tab === "live") return {};
      if (page.tab === "search") {
        if (page.query === "") return {};
        const q = new URLSearchParams({ query: page.query }).toString();
        return { list: { id: `${id}/search?${q}`, kind: "search", ...byName } };
      }
      return page.tab === undefined
        ? { list: { id, kind: "channel", ...byName } }
        : { list: { id: `${id}/${page.tab}`, kind: "tab", ...byName } };
    }
    case "other":
      return {};
  }
};

// Vimeo, as its links name things (yt-dlp's vimeo.py, 2026-11).  A video
// by its numeric id, the site's own: `vimeo.com/<id>`, an unlisted one's
// `vimeo.com/<id>/<hash>`, `player.vimeo.com/video/<id>` and a video
// linked in a channel, showcase, album or group, which names that list
// too; a review page names its video.  `vimeo.com/user<n>/<slug>` names a
// video by a slug its owner may change, so it is keyed only once its probe
// answers.  A showcase by its numeric id, an album being a showcase under
// its old name; a channel, a group and a user by the name their links
// show, in lower case, since yt-dlp's listings report no id for them, so a
// renamed one is a new list.  A user's page is their channel; a channel or
// a group, which gathers many users' videos, a playlist, as a showcase is.
// A user's likes are a list of their own; Watch Later the signed-in
// account's own.
const VIMEO_PAGES = [
  "channels",
  "album",
  "showcase",
  "groups",
  "ondemand",
  "watchlater",
  "home",
  "categories",
  "search",
  "features",
  "upload",
  "settings",
  "manage",
  "event",
];
const vimeoNames = (u: URL): Named => {
  const p = segments(u);
  const id = (s: string | undefined) => (s !== undefined && /^\d+$/.test(s) ? s : undefined);
  if (u.hostname === "player.vimeo.com")
    return p[0] === "video" && p.length === 2 && id(p[1]) ? { item: p[1]! } : {};
  const [a = "", b, c, d] = p;
  const showcase = (n: string) => ({ id: `showcase/${n}`, kind: "playlist" as const });
  const named = (kind: string, n: string, listKind: ListKind) => ({
    id: `${kind}/${n.toLowerCase()}`,
    kind: listKind,
  });
  // A video, alone or with its hash, or by `video/<id>`.
  if (id(a) && (b === undefined || /^[\da-f]{10}$/.test(b)) && c === undefined) return { item: a };
  if (id(a)) return {};
  if ((a === "video" || a === "videos") && id(b) && c === undefined) return { item: b! };
  if (a === "watchlater" || (a === "home" && b === "watchlater"))
    return { list: { id: "watchlater", kind: "watch_later", mine: true } };
  if ((a === "album" || a === "showcase") && id(b)) {
    if (c === undefined) return { list: showcase(b!) };
    return c === "video" && id(d) ? { item: d!, list: showcase(b!) } : {};
  }
  if (a === "channels" && b !== undefined && /^[\w-]+$/.test(b)) {
    const list = named("channels", b, "playlist");
    if (c === undefined) return { list };
    return id(c) && d === undefined ? { item: c, list } : {};
  }
  if (a === "groups" && b !== undefined && /^[\w-]+$/.test(b)) {
    const list = named("groups", b, "playlist");
    if (c === undefined || (c === "videos" && d === undefined)) return { list };
    return c === "videos" && id(d) ? { item: d!, list } : {};
  }
  if (a === "" || VIMEO_PAGES.includes(a) || !/^[\w-]+$/.test(a)) return {};
  // A review page names its video.
  if (b === "review" && id(c)) return { item: c! };
  const user = a.toLowerCase();
  if (b === undefined || (b === "videos" && c === undefined))
    return { list: { id: user, kind: "channel" } };
  if (b === "likes" && c === undefined) return { list: { id: `${user}/likes`, kind: "playlist" } };
  // `user<n>/<slug>`: a video by its slug.
  if (/^user\d+$/.test(user) && c === undefined && /^[\w-]+$/.test(b))
    return { item: `${user}/${b}`, itemByName: true };
  return {};
};

// SoundCloud, as yt-dlp's soundcloud.py reads its links (2026-11).  A
// track's link names it by its owner's name and its own slug, both of
// which the owner may change, so it is keyed only once its probe or entry
// answers, by the track's numeric id yt-dlp reports (`Offer.siteId`, which
// the yt-dlp adapter gives for SoundCloud); an API link names that id
// itself.  A user's page and its tabs, and a set, by the numeric id their
// listing reports, as an account's page elsewhere is, under `users/` and
// `sets/`, since users', sets' and tracks' ids are separate sequences that
// would otherwise meet.  A search by its words, whether of everything or of
// tracks, since the yt-dlp adapter lists the tracks either finds.  A track's
// related lists and every other page yt-dlp lists, as a station, by its path
// (`orPath`).  A short link (`on.soundcloud.com`), which Share gives for a
// track, a set and a user alike, by its path too: its probe follows it to
// what it shares, keyed by the link its offer reports.
const SOUNDCLOUD_TABS = ["tracks", "albums", "sets", "reposts", "likes", "spotlight", "comments"];
const SOUNDCLOUD_PAGES = ["discover", "stations", "search", "you", "upload", "charts", "pages"];
// What follows a track's slug that names a list of its own, never a
// private track's token (soundcloud.py's `SoundcloudRelatedIE`).
const SOUNDCLOUD_RELATED = ["albums", "sets", "recommended"];
const soundcloudNames = (u: URL): Named => {
  const p = segments(u);
  const [a = "", b, c, d] = p;
  const id = (s: string | undefined) => (s !== undefined && /^\d+$/.test(s) ? s : undefined);
  if (u.hostname === "on.soundcloud.com")
    return { item: `${u.hostname}${u.pathname}`, guessed: true };
  if (u.hostname === "api.soundcloud.com" || u.hostname === "api-v2.soundcloud.com") {
    if (a === "tracks" && id(b) && c === undefined) return { item: b! };
    if (a === "playlists" && id(b) && c === undefined)
      return { list: { id: `sets/${b}`, kind: "playlist" } };
    if (a === "users" && id(b) && c === undefined)
      return { list: { id: `users/${b}/tracks`, kind: "tab" } };
    return {};
  }
  const name = /^[\w-]+$/;
  if (!name.test(a)) return {};
  const user = a.toLowerCase();
  // A set, its private one's token after it.
  if (b === "sets" && c !== undefined && /^[:\w-]+$/.test(c) && (d === undefined || p.length === 4))
    return {
      list: {
        id: `${user}/sets/${c.toLowerCase()}`,
        kind: "playlist",
        byName: true,
        forAccount: (n) => `sets/${n}`,
      },
    };
  if (a === "search" && (b === undefined || (b === "sounds" && c === undefined))) {
    const q = queryOf(u, "q");
    return q === "" ? {} : search(`search?${q}`);
  }
  if (SOUNDCLOUD_PAGES.includes(user)) return {};
  if (b === undefined)
    return {
      list: { id: user, kind: "channel", byName: true, forAccount: (n) => `users/${n}` },
    };
  if (SOUNDCLOUD_TABS.includes(b) && c === undefined)
    return {
      list: {
        id: `${user}/${b}`,
        kind: "tab",
        byName: true,
        forAccount: (n) => `users/${n}/${b}`,
      },
    };
  // A track, a private one's token after it.
  if (name.test(b) && (c === undefined || (p.length === 3 && !SOUNDCLOUD_RELATED.includes(c))))
    return { item: `${user}/${b.toLowerCase()}`, itemByName: true };
  return {};
};
// Bandcamp, as yt-dlp's bandcamp.py reads its links (2026-11): each artist
// or label on a subdomain of its own (`<artist>.bandcamp.com`), which is
// the one Bandcamp site.  A track by its numeric id yt-dlp reports
// (`Offer.siteId`, which the yt-dlp adapter gives for Bandcamp), since its
// link names it by the artist's subdomain and its slug, which the artist
// may change.  An album and an artist's discography by the names their
// links show, since yt-dlp's listings give them no id, so a renamed one is
// a new list; the discography as `<artist>/music`, which no track's id can
// be.  Every other page by its path (`orPath`).
const bandcampNames = (u: URL): Named => {
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const artist = host === "bandcamp.com" ? undefined : host.split(".")[0];
  if (artist === undefined || host.split(".").length !== 3) return {};
  const [a, b, c] = segments(u);
  const slug = (s: string | undefined) => (s !== undefined && /^[\w-]+$/.test(s) ? s : undefined);
  if (a === "track" && slug(b) && c === undefined)
    return { item: `${artist}/track/${b!.toLowerCase()}`, itemByName: true };
  if (a === "album" && slug(b) && c === undefined)
    return { list: { id: `${artist}/album/${b!.toLowerCase()}`, kind: "album" } };
  if (a === undefined || (a === "music" && b === undefined))
    return { list: { id: `${artist}/music`, kind: "channel" } };
  return {};
};

// ---- Host-only rules: sites yt-dlp downloads that users commonly paste,
// picked by how many yt-dlp issues name each in their title (2026-11).  A
// rule says the site's hosts, its name and its word for its lists'
// entries, and keys an item by the site's own id wherever its links carry
// one (each site's forms from yt-dlp's extractor for it, 2026-11); a link
// that names an item only by a name its owner may change is keyed by the
// id yt-dlp reports (`Offer.siteId`, which the yt-dlp adapter gives for
// the extractors listed there).  Every other link is keyed by its path and
// query, as the generic site keys every link (`byPathItem`), so a list or
// a page these rules don't name keys as it did before its site had a rule;
// but a rule's `NONE` names nothing: a channel's own link where it is its
// live stream, as YouTube's `/live`, since each broadcast is an item of its
// own, and a site's sign-in page, which a share link may lead to signed
// out and which is never what it shares.
const NONE: Named = Object.freeze({});
const byPathItem =
  (names: (u: URL) => Named) =>
  (u: URL): Named => {
    const named = names(u);
    if (named === NONE) return NONE;
    return namesSomething(named)
      ? named
      : { ...named, item: `${u.pathname}${u.search}`, guessed: true };
  };
const digits = (s: string | undefined) => (s !== undefined && /^\d+$/.test(s) ? s : undefined);
// Facebook: a video by its numeric id (`watch?v=`, `video.php?v=`,
// `<page>/videos/[<x>/]<id>`, `reel/<id>`); a picture by its own, as
// `photos/<id>` (`photo?fbid=`, `<page>/photos/[<album>/]<id>`), whichever
// post or album the link opens it in; a post by the post's id, as
// `posts/<id>`, whoever's page or group links it, since a post's id isn't
// its video's, and so its set of pictures (`media/set?set=pcb.<id>`).  A
// post's `pfbid…` differs from link to link, so its look-up tells its number.
// A share link (`share/…`, `fb.watch`) names what it shares.  gallery-dl's
// adapter reads the same links (its facebook.ts, `facebookLink`): a new form
// goes in both.
const FB_POST = /^(?:pfbid[A-Za-z0-9]+|\d+)$/;
const facebookNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "fb.watch" || p[0] === "share") return { share: {} };
  if (["login", "login.php", "checkpoint", "recover"].includes(p[0] ?? "")) return NONE;
  const story = u.searchParams.get("story_fbid") ?? "";
  if ((p[0] === "permalink.php" || p[0] === "story.php") && FB_POST.test(story))
    return { item: `posts/${story}`, post: true };
  // A post may carry its first words or a hash before its id (`posts/<x>/<id>`).
  const postAt = p.findIndex((s, i) => i > 0 && (s === "posts" || s === "permalink"));
  const post = p.slice(postAt + 1);
  const postId = post.length <= 2 ? post.findLast((s) => FB_POST.test(s)) : undefined;
  if (postAt > 0 && postId !== undefined) return { item: `posts/${postId}`, post: true };
  const set = /^pcb\.(.+)$/.exec(u.searchParams.get("set") ?? "")?.[1];
  if (p[0] === "media" && p[1] === "set" && p.length === 2 && FB_POST.test(set ?? ""))
    return { item: `posts/${set}`, post: true };
  const photo =
    (p[0] === "photo" || p[0] === "photo.php") && p.length === 1
      ? digits(u.searchParams.get("fbid") ?? undefined)
      : p[1] === "photos"
        ? p.slice(2).findLast((s) => digits(s) !== undefined)
        : undefined;
  if (photo !== undefined) return { item: `photos/${photo}`, post: true };
  const v = digits(u.searchParams.get("v") ?? undefined);
  if (
    (p[0] === "watch" || ["video.php", "video/video.php", "photo.php"].includes(p.join("/"))) &&
    v
  )
    return { item: v };
  if (p[0] === "reel" && digits(p[1]) && p.length === 2) return { item: p[1]! };
  if (p[1] === "videos") {
    const id = p.slice(2).find((s) => digits(s) !== undefined);
    if (id !== undefined) return { item: id };
  }
  return { post: true };
};
// Pinterest's domains, a country's own among them, as yt-dlp's reader lists
// them (its pinterest.py, 2026.12.12).  gallery-dl's reads any host that begins
// with `pinterest.`, someone else's too.
const PINTEREST = (
  "com fr de ch jp cl ca it co.uk nz ru com.au at pt co.kr es com.mx dk ph th com.uy co nl info " +
  "kr ie vn com.vn ec mx in pe co.at hu co.in co.nz id com.ec com.py tw be uk com.bo com.pe"
)
  .split(" ")
  .map((end) => `pinterest.${end}`);
// Pinterest: a pin by its id, on any of these domains, with or without its
// title before it, whichever page of the pin the link opens; in the form most
// of its links have, since a pin was keyed by its link's path before.
const pinterestNames = (u: URL): Named => {
  const pin = /^\/pin\/(?:[^/]+--)?(\d+)(?:\/|$)/.exec(u.pathname)?.[1];
  return pin === undefined ? {} : { item: `/pin/${pin}/`, guessed: true };
};
// Bilibili: a video by its `BV` id, a part of it `?p=<n>` as `<BV>_p<n>`, as
// yt-dlp ids it (its last `p`, as a number); an `av` link by the `BV` id
// its number maps to (`bvOf`); an anime episode `ep<n>`, an audio track
// `au<n>`; a user's videos by the user's number.  A `b23.tv` short link is a share, which names what its redirect
// leads to.
// Bilibili's own mapping of an `av` number to its `BV` id (its public
// base-58 encoding, as the site's player converts them).
const BV_ALPHABET = "FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf";
const bvOf = (av: bigint): string => {
  const out = [..."BV1000000000"];
  let n = ((1n << 51n) | av) ^ 23442827791579n;
  for (let i = out.length - 1; n > 0n; i--, n /= 58n) out[i] = BV_ALPHABET[Number(n % 58n)]!;
  [out[3], out[9]] = [out[9]!, out[3]!];
  [out[4], out[7]] = [out[7]!, out[4]!];
  return out.join("");
};
const bilibiliNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "b23.tv") return p.length === 1 ? { share: {} } : {};
  // A live room is its live stream.
  if (u.hostname === "live.bilibili.com") return NONE;
  const ps = digits(u.searchParams.getAll("p").at(-1));
  const part = ps === undefined ? "" : `_p${Number(ps)}`;
  if (p[0] === "video" && p[1] !== undefined && p.length === 2) {
    if (/^BV[0-9A-Za-z]{10}$/.test(p[1])) return { item: `${p[1]}${part}` };
    const av = /^av(\d{1,15})$/i.exec(p[1])?.[1];
    if (av !== undefined && BigInt(av) < 1n << 51n) return { item: `${bvOf(BigInt(av))}${part}` };
  }
  if (p[0] === "bangumi" && p[1] === "play" && /^ep\d+$/.test(p[2] ?? "")) return { item: p[2]! };
  if (p[0] === "audio" && /^au\d+$/.test(p[1] ?? "")) return { item: p[1]! };
  const space = ["", "video", "upload/video"].includes(p.slice(1).join("/"));
  if (u.hostname === "space.bilibili.com" && digits(p[0]) && space)
    return { list: { id: `space/${p[0]}`, kind: "channel" } };
  return {};
};
// Twitch: a past broadcast by its number as `v<N>`, as yt-dlp ids it,
// so a bare number never means one (yt-dlp ids a live broadcast by a bare
// number); a clip by its slug, which Twitch makes and never changes; a
// collection by its id.  A channel's own link is its live stream, which
// names nothing: live downloads, once built, key each broadcast.
const TWITCH_PAGES = [
  "directory",
  "search",
  "settings",
  "subscriptions",
  "inventory",
  "drops",
  "wallet",
  "downloads",
  "jobs",
  "p",
  "turbo",
];
const twitchNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "player.twitch.tv") {
    const v = /^v?(\d+)$/.exec(u.searchParams.get("video") ?? "")?.[1];
    return v === undefined ? (u.searchParams.has("channel") ? NONE : {}) : { item: `v${v}` };
  }
  if (u.hostname === "clips.twitch.tv") {
    const clip = p[0] === "embed" ? u.searchParams.get("clip") : p.at(-1);
    return clip ? { item: `clip/${clip}` } : {};
  }
  if (p[0] === "videos" && digits(p[1]) && p.length === 2) return { item: `v${p[1]}` };
  if ((p[1] === "v" || p[1] === "video") && digits(p[2]) && p.length === 3)
    return { item: `v${p[2]}` };
  if (p[0] === "clip" && p[1] !== undefined && p.length === 2) return { item: `clip/${p[1]}` };
  if (p[1] === "clip" && p[2] !== undefined && p.length === 3) return { item: `clip/${p[2]}` };
  if (p[0] === "collections" && p[1] !== undefined && p.length === 2)
    return { list: { id: `collections/${p[1]}`, kind: "playlist" } };
  return p.length === 1 && !TWITCH_PAGES.includes(p[0]!) ? NONE : {};
};
// VK: a video or clip by its owner's and its own number,
// `<owner>_<id>`, however linked; a playlist by its owner's and its number;
// a user's or a community's videos by what their listing reports.
const vkNames = (u: URL): Named => {
  const p = segments(u);
  const of = (s: string | null | undefined) =>
    /^(?:video|clip)(-?\d+_\d+)$/.exec(s?.split("/")[0] ?? "")?.[1];
  const item = of(p[0]) ?? of(u.searchParams.get("z"));
  if (item !== undefined && (p.length === 1 || u.searchParams.has("z"))) return { item };
  if (p[0] === "video_ext.php") {
    const oid = u.searchParams.get("oid");
    const id = u.searchParams.get("id");
    return oid && id && /^-?\d+$/.test(oid) && digits(id) ? { item: `${oid}_${id}` } : {};
  }
  const playlist =
    p[0] === "video" && p[1] === "playlist" ? p[2] : p[0] === "playlist" ? p[1] : undefined;
  const pl = /^(-?\d+)_(-?\d+)$/.exec(playlist ?? "");
  if (pl) return { list: { id: `${pl[1]}_playlist_${pl[2]}`, kind: "playlist" } };
  // A user's or a community's videos by the handle the link shows, keyed
  // by the owner's number and the section yt-dlp's listing reports.
  // (`vk.com/@<name>` is an article, so only VK Video's own root names one.)
  const handle = (p[0] === "video" ? p[1] : u.hostname.endsWith("vkvideo.ru") ? p[0] : "") ?? "";
  const rest = p.slice(p[0] === "video" ? 2 : 1);
  if (/^@[\w.]+$/.test(handle) && (rest.length === 0 || (rest.length === 1 && rest[0] === "all")))
    return {
      list: {
        id: handle.toLowerCase(),
        kind: "channel",
        byName: true,
        forAccount: (n) => `videos/${n}`,
      },
    };
  return {};
};
// Niconico: a video by its prefixed id (`sm…`, `so…`, `nm…`); a bare
// number names it by its thread, keyed by the id yt-dlp reports; a live
// broadcast `lv…`; a mylist, a series and a user by their numbers.
const niconicoNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "nico.ms") {
    if (/^(?:[a-z]{2}\d+)$/.test(p[0] ?? "") && p.length === 1) return { item: p[0]! };
    if ((p[0] === "mylist" || p[0] === "series") && digits(p[1]))
      return { list: { id: `${p[0]}/${p[1]}`, kind: "playlist" } };
    return {};
  }
  if (
    (p[0] === "watch" || p[0] === "shorts" || p[0] === "gate") &&
    p[1] !== undefined &&
    p.length === 2
  ) {
    if (/^[a-z]{2}\d+$/.test(p[1])) return { item: p[1] };
    if (digits(p[1])) return { item: `thread/${p[1]}`, itemByName: true };
  }
  const listAt = p.findIndex((s) => s === "mylist" || s === "series");
  if (listAt >= 0 && digits(p[listAt + 1]))
    return { list: { id: `${p[listAt]}/${p[listAt + 1]}`, kind: "playlist" } };
  if (p[0] === "user" && digits(p[1]) && (p.length === 2 || (p.length === 3 && p[2] === "video")))
    return { list: { id: `user/${p[1]}`, kind: "channel" } };
  return {};
};
// Rumble: a video by the code its page link starts with (`v<code>-<slug>`),
// the slug its owner's; an embed by its embed code, Rumble's other id for
// the same video, which no page link shows.
const rumbleNames = (u: URL): Named => {
  const p = segments(u);
  if (p[0] === "embed" && p[1] !== undefined && p.length === 2) {
    const code = p[1].split(".").at(-1)!;
    return /^[0-9a-z]+$/.test(code) ? { item: `embed/${code}` } : {};
  }
  const page = /^(v[0-9a-z]+)(?:-|\.html$|$)/i.exec(p[0] ?? "")?.[1]?.toLowerCase();
  return page !== undefined && p.length === 1 && page !== "videos" ? { item: page } : {};
};
// Patreon: a post by its number, however its link spells it; a creator's
// posts by the campaign's number, from the link where it gives it, else
// from the listing.
const PATREON_PAGES = [
  "rss",
  "home",
  "login",
  "signup",
  "search",
  "explore",
  "settings",
  "messages",
  "notifications",
  "creation",
  "posts",
  "m",
  "api",
  "policy",
  "about",
];
const patreonNames = (u: URL): Named => {
  const p = segments(u);
  const hid = digits(u.searchParams.get("hid") ?? undefined);
  if (p[0] === "creation" && hid) return { item: hid };
  const at = p.indexOf("posts");
  const post = at >= 0 && p.length === at + 2 ? /(?:^|-)(\d+)$/.exec(p[at + 1]!)?.[1] : undefined;
  if (post !== undefined) return { item: post };
  if (p[0] === "m" && digits(p[1]) && (p.length === 2 || (p.length === 3 && p[2] === "posts")))
    return { list: { id: `campaigns/${p[1]}`, kind: "channel" } };
  // A creator by the name the link shows, keyed by the campaign's number
  // yt-dlp's listing reports.
  const vanity = p[0] === "c" || p[0] === "cw" ? p[1] : p[0];
  const rest = p.slice(p[0] === "c" || p[0] === "cw" ? 2 : 1);
  if (
    vanity !== undefined &&
    /^[\w-]+$/.test(vanity) &&
    !PATREON_PAGES.includes(vanity) &&
    (rest.length === 0 || (rest.length === 1 && rest[0] === "posts"))
  )
    return {
      list: {
        id: vanity.toLowerCase(),
        kind: "channel",
        byName: true,
        forAccount: (n) => `campaigns/${n}`,
      },
    };
  return {};
};
// Nebula: a video's link names it by its slug, keyed by the id yt-dlp
// reports.
const nebulaNames = (u: URL): Named => {
  const p = segments(u);
  return p[0] === "videos" && p[1] !== undefined && p.length === 2
    ? { item: `videos/${p[1]}`, itemByName: true }
    : {};
};
// Odysee: a video by its claim's whole id where its link gives it, else,
// as its name or a prefix of its id, by the claim id yt-dlp reports.
const odyseeNames = (u: URL): Named => {
  const p = segments(u);
  const claim = (s: string | undefined) => /[:#]([0-9a-f]{40})$/.exec(s ?? "")?.[1];
  if (p[0] === "$" && (p[1] === "embed" || p[1] === "download") && p.length === 4)
    return /^[0-9a-f]{40}$/.test(p[3]!) ? { item: p[3]! } : { item: p.join("/"), itemByName: true };
  if (p[0] === "$") return {};
  const last = p.at(-1);
  // A channel by the claim id its listing reports: a name alone, or a
  // prefix of its id, resolves to whichever claim holds that name now.
  if (p.length === 1 && last !== undefined && /^@[^:#]+(?:[:#][0-9a-f]{1,40})?$/.test(last))
    return {
      list: {
        id: last.toLowerCase(),
        kind: "channel",
        byName: true,
        forAccount: (n) => `channels/${n}`,
      },
    };
  if (last === undefined || last.startsWith("@") || p.length > 2) return {};
  return claim(last) !== undefined
    ? { item: claim(last)! }
    : { item: p.join("/"), itemByName: true };
};
// Dailymotion: a video by its id (`x…`, or a private `k…`), its slug after
// `_` dropped; a playlist by its id.
const dailymotionNames = (u: URL): Named => {
  const p = segments(u);
  const id = (s: string | null | undefined) => /^([0-9a-zA-Z]+)(?:_|$)/.exec(s ?? "")?.[1];
  if (u.hostname === "dai.ly") return p.length === 1 && id(p[0]) ? { item: id(p[0])! } : {};
  const at = p.indexOf("video");
  if (at >= 0 && at <= 2 && p.length === at + 2 && id(p[at + 1])) return { item: id(p[at + 1])! };
  if (p[0]?.startsWith("player") === true && id(u.searchParams.get("video")))
    return { item: id(u.searchParams.get("video"))! };
  if (p[0] === "playlist" && p.length === 2 && id(p[1]))
    return { list: { id: `playlist/${id(p[1])}`, kind: "playlist" } };
  return {};
};
// ARTE: a programme by ARTE's id for it, whichever language's page links
// it; a collection by its `RC-` id.
const arteNames = (u: URL): Named => {
  const p = segments(u);
  if (p[1] !== "videos" || p[2] === undefined) return {};
  if (/^\d{6}-\d{3}-[AF]$/.test(p[2])) return { item: p[2] };
  if (/^RC-\d{6}$/.test(p[2])) return { list: { id: p[2], kind: "playlist" } };
  return {};
};
// ZDF: a video by its canonical, the last segment of its `video/` or
// `play/` link or of an older `.html` one, which ZDF looks videos up by
// whatever section a link files it under.
const zdfNames = (u: URL): Named => {
  const p = segments(u);
  const last = p.at(-1);
  if (last === undefined) return {};
  if ((p[0] === "video" || p[0] === "play") && p.length >= 3) return { item: last };
  const html = /^(.+)\.html$/.exec(last)?.[1];
  return html !== undefined && p.length >= 2 ? { item: html } : {};
};
// BBC: an episode or a clip by its programme id, the BBC's own (`b0…`,
// `p0…`, `m0…`, `w…`), whether iPlayer, a programme page or Sounds links
// it.
const BBC_PID = /^(?:[pbml][0-9a-z]{7}|w[0-9a-z]{7,14})$/;
const bbcNames = (u: URL): Named => {
  const p = segments(u);
  const pid = (s: string | undefined) => (s !== undefined && BBC_PID.test(s) ? s : undefined);
  if (p[0] === "iplayer" && p[1] === "episode" && pid(p[2])) return { item: p[2]! };
  if (p[0] === "programmes" && pid(p[1]) && (p.length === 2 || p[2] === "player"))
    return { item: p[1]! };
  if (p[0] === "sounds" && p[1] === "play" && pid(p[2]) && p.length === 3) return { item: p[2]! };
  if (p[0] === "iplayer" && (p[1] === "episodes" || p[1] === "group") && pid(p[2]))
    return { list: { id: `${p[1]}/${p[2]}`, kind: "show" } };
  return {};
};
// Internet Archive: an item by its identifier, one of its files by the
// identifier and the file's name, as yt-dlp ids them.
const archiveNames = (u: URL): Named => {
  const p = segments(u);
  if ((p[0] !== "details" && p[0] !== "embed") || p[1] === undefined) return {};
  let rest: string;
  try {
    rest = decodeURIComponent(p.slice(1).join("/").replace(/\+/g, " "));
  } catch {
    return {};
  }
  return rest.startsWith("/") || rest.includes("#") ? {} : { item: rest };
};
// Kick: a past broadcast by its id, a clip by its id; a channel's own link
// is its live stream, which names nothing.
const KICK_PAGES = ["video", "categories", "search", "auth", "following", "browse", "dashboard"];
const kickNames = (u: URL): Named => {
  const p = segments(u);
  if (p[1] === "videos" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(p[2] ?? ""))
    return { item: p[2]! };
  const clip = p[1] === "clips" ? p[2] : (u.searchParams.get("clip") ?? undefined);
  if (clip !== undefined && /^clip_[\w-]+$/.test(clip)) return { item: clip };
  return p.length === 1 && !KICK_PAGES.includes(p[0]!) ? NONE : {};
};
// Douyin: a video by its number.
const douyinNames = (u: URL): Named => {
  const p = segments(u);
  return p[0] === "video" && digits(p[1]) && p.length === 2 ? { item: p[1]! } : {};
};
// The host-only rules, each a video host's Channels where its links are
// a creator's videos (ARCHITECTURE.md, Library types).
const hostOnly = (
  site: string,
  name: string,
  hosts: ReadonlyArray<string>,
  names: (u: URL) => Named,
  more: Partial<SiteRule> = {},
): SiteRule => ({ site, name, hosts, names: byPathItem(names), ...more });
const channels = (...hosts: ReadonlyArray<string>) => ({
  entries: "videos" as const,
  types: Object.fromEntries(hosts.map((h) => [h, "channels"])),
});
const commonSites: ReadonlyArray<SiteRule> = [
  hostOnly("facebook", "Facebook", ["facebook.com", "fb.watch"], facebookNames, {
    subdomains: true,
  }),
  hostOnly("bilibili", "Bilibili", ["bilibili.com", "b23.tv"], bilibiliNames, {
    subdomains: true,
    ...channels("bilibili.com", "space.bilibili.com"),
  }),
  hostOnly("twitch", "Twitch", ["twitch.tv"], twitchNames, {
    subdomains: true,
    ...channels("twitch.tv", "m.twitch.tv", "clips.twitch.tv", "player.twitch.tv"),
  }),
  hostOnly("vk", "VK", ["vk.com", "vk.ru", "vkvideo.ru"], vkNames, { subdomains: true }),
  hostOnly("niconico", "Niconico", ["nicovideo.jp", "nico.ms"], niconicoNames, {
    subdomains: true,
    ...channels("nicovideo.jp", "sp.nicovideo.jp"),
  }),
  hostOnly("rumble", "Rumble", ["rumble.com"], rumbleNames, channels("rumble.com")),
  hostOnly("patreon", "Patreon", ["patreon.com"], patreonNames, { entries: "posts" }),
  hostOnly("nebula", "Nebula", ["nebula.tv", "nebula.app", "watchnebula.com"], nebulaNames, {
    subdomains: true,
    ...channels("nebula.tv", "nebula.app", "watchnebula.com"),
  }),
  hostOnly(
    "odysee",
    "Odysee",
    ["odysee.com", "lbry.tv"],
    odyseeNames,
    channels("odysee.com", "lbry.tv"),
  ),
  hostOnly("dailymotion", "Dailymotion", ["dailymotion.com", "dai.ly"], dailymotionNames, {
    privateId: (id) => id.startsWith("k"),
    subdomains: true,
    ...channels("dailymotion.com", "dai.ly"),
  }),
  hostOnly("arte", "ARTE", ["arte.tv"], arteNames, { entries: "videos" }),
  hostOnly("zdf", "ZDF", ["zdf.de"], zdfNames, { entries: "videos" }),
  hostOnly("bbc", "BBC", ["bbc.co.uk", "bbc.com"], bbcNames, { subdomains: true }),
  hostOnly("archive", "Internet Archive", ["archive.org"], archiveNames),
  // Its key is its host, as it was before it had a rule.
  hostOnly("podcasts.apple.com", "Apple Podcasts", ["podcasts.apple.com"], () => ({}), {
    types: { "podcasts.apple.com": "podcasts" },
  }),
  hostOnly("kick", "Kick", ["kick.com"], kickNames, channels("kick.com")),
  hostOnly("douyin", "Douyin", ["douyin.com"], douyinNames, { entries: "videos" }),
  // Sites both gallery-dl and yt-dlp read (the real-tool check, "a host both
  // read, no rule settles", finds them), which yt-dlp keeps as it had them
  // before gallery-dl read every web link: a rule that names no downloader
  // leaves them to yt-dlp's claim, never a `maybe`.  A link shape gallery-dl
  // serves better is named here once it is measured, as the gallery sites'
  // rules do.  Their items are keyed by the rule's site and the page's path.
  ...[
    ["boosty", "Boosty", ["boosty.to"]],
    ["gofile", "Gofile", ["gofile.io"]],
    ["iwara", "Iwara", ["iwara.tv"]],
    ["motherless", "Motherless", ["motherless.com", "motherless.xxx"]],
    ["newgrounds", "Newgrounds", ["newgrounds.com"]],
    ["nitter", "Nitter", ["nitter.net"]],
    ["pornhub", "Pornhub", ["pornhub.com"]],
    ["redgifs", "RedGIFs", ["redgifs.com"]],
    ["skeb", "Skeb", ["skeb.jp"]],
    ["slideshare", "SlideShare", ["slideshare.net"]],
    ["snapchat", "Snapchat", ["snapchat.com"]],
    ["soundgasm", "Soundgasm", ["soundgasm.net"]],
    ["steamcommunity", "Steam Community", ["steamcommunity.com"]],
    ["whyp", "Whyp", ["whyp.it"]],
    ["xhamster", "xHamster", ["xhamster.com"]],
  ].map(([site, name, hosts]) =>
    hostOnly(site as string, name as string, hosts as ReadonlyArray<string>, () => ({}), {
      subdomains: true,
    }),
  ),
  // Their order gives them to gallery-dl (scripts/tools/orders.json).
  hostOnly("pinterest", "Pinterest", [...PINTEREST, "pin.it"], pinterestNames, {
    subdomains: true,
  }),
  ...[
    ["flickr", "Flickr", ["flickr.com", "flic.kr"]],
    ["scrolller", "Scrolller", ["scrolller.com"]],
  ].map(([site, name, hosts]) =>
    hostOnly(site as string, name as string, hosts as ReadonlyArray<string>, () => ({}), {
      subdomains: true,
    }),
  ),
];

// The sites gallery-dl serves posts of, each by its own links: a post
// an item, by the site's own id for it; a profile, a gallery or a manga a
// list.  On X, Instagram, Bluesky and TikTok, which let an account's name
// change, a profile and its tabs are keyed by the account's own id its
// listing reports (`forAccount`), and a Bluesky post by its author's DID;
// Tumblr, DeviantArt and Imgur, whose listings give no such id, key them by
// the name as the site's links show it, so an account renamed there is a
// new list.  Every
// other page gallery-dl walks there, such as a profile's tab, its likes,
// its pictures and people, the signed-in account's feeds, a tag, a search
// or a folder, is a list of its own under its own key, never its owner's
// (see docs/adr/0010-items-keyed-by-site-id.md), and a share link is what it shares: where the site's video
// downloader is gallery-dl, a link the rules don't name is one, keyed by
// its host, path and query (`orPath`); where it is yt-dlp, which takes
// every link the rules don't name (see docs/adr/0010-items-keyed-by-site-id.md), each listing is named here.
// Beyond these sites, a link no rule names reaches gallery-dl when its own
// patterns read it, and goes on to yt-dlp when they don't (`ladderFor`); a
// site both read, where the result differs, gets a rule of its own.
// Pacing: the default's, gentler where a site is known to block a busy
// client (Instagram).
const segments = (u: URL) => u.pathname.split("/").filter((p) => p !== "");
const gallery = (id: string): Named => ({ list: { id, kind: "gallery" } });
const search = (id: string): Named => ({ list: { id, kind: "search" } });
// A page of the account a link names by `name`: keyed from the account's
// own id as `of` builds it, once its listing reports it.
const ofAccount = (name: string, of: (account: string) => string): Named => ({
  list: { id: of(name), kind: "gallery", byName: true, forAccount: of },
});
// The same, where the link names the account by its own id already.
const ofAccountId = (id: string, of: (account: string) => string): Named => ({
  list: { id: of(id), kind: "gallery", forAccount: of },
});
const asIs = (account: string) => account;
const mine = (id: string): Named => ({ list: { id, kind: "gallery", mine: true } });
const idPart = /^[A-Za-z0-9_-]+$/;
// A site's names over its links cleaned first by `clean`, which puts each
// of the site's ways of linking one thing in one form: a user's name in
// lower case, a language prefix or a slug the site ignores dropped.  A
// link they name nothing at is a list keyed by its cleaned host, path and
// query (`www.` and a trailing slash dropped): never a rule's own id, none
// of which starts with a host.
const orPath =
  (clean: (u: URL) => URL, names: (u: URL) => Named) =>
  (link: URL): Named => {
    const u = clean(link);
    const named = names(u);
    if (namesSomething(named)) return named;
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    const id = `${host}${segments(u)
      .map((s) => `/${s}`)
      .join("")}${u.search}`;
    return { list: { id, kind: "gallery", byPath: true }, guessed: true };
  };
// `u` with its path made of `p`.
const withPath = (u: URL, p: ReadonlyArray<string>) => {
  const c = new URL(u);
  c.pathname = `/${p.join("/")}`;
  return c;
};
const lowerAt = (p: ReadonlyArray<string>, i: number) =>
  p.map((s, j) => (j === i ? s.toLowerCase() : s));
// A query's own parameters, in a fixed order, as a list's id carries them.
const queryOf = (u: URL, ...keys: ReadonlyArray<string>) => {
  const q = new URLSearchParams();
  for (const k of keys) {
    const v = u.searchParams.get(k);
    if (v !== null && v !== "") q.set(k, v);
  }
  return q.toString();
};
// Instagram's first segments that are its own pages, never a user.
const INSTAGRAM_PAGES = ["p", "reel", "reels", "tv", "explore", "stories", "accounts", "share"];
const INSTAGRAM_POSTS = ["p", "reel", "reels", "tv"];
// A profile's tabs gallery-dl walks, each a list of its own.
const INSTAGRAM_TABS = ["posts", "reels", "tagged", "highlights"];
// A post linked under its owner (`<user>/p/<code>`) as the post alone, and
// a user's name in lower case, where it is the first segment or follows
// `stories/`; a post's code keeps its case.
const instagramClean = (u: URL) => {
  const p = segments(u);
  if (p[0] === "share") return u;
  if (INSTAGRAM_POSTS.includes(p[1] ?? "") && p[2] !== undefined) return withPath(u, p.slice(1));
  if (p[0] === "stories") return withPath(u, lowerAt(p, 1));
  return INSTAGRAM_PAGES.includes(p[0] ?? "") ? u : withPath(u, lowerAt(p, 0));
};
const instagramNames = (u: URL): Named => {
  const p = segments(u);
  const [a = "", b] = p;
  // A share link (`share/[p/|reel/]<id>`), whatever follows `share/`, so
  // no share's id keys anything.
  if (a === "share") return { share: {} };
  if (INSTAGRAM_POSTS.includes(a) && b !== undefined && idPart.test(b)) return { item: b };
  const user = /^[a-z0-9_.]+$/.test(a) && !INSTAGRAM_PAGES.includes(a);
  // A profile and its tabs.
  if (user && b === undefined) return ofAccount(a, asIs);
  if (user && INSTAGRAM_TABS.includes(b ?? "") && p.length === 2)
    return ofAccount(a, (id) => `${id}/${b}`);
  // A user's stories; `stories/me`, the signed-in account's own tray, is
  // keyed by its path.
  if (a === "stories" && b !== undefined && b !== "me" && /^[a-z0-9_.]+$/.test(b) && p.length === 2)
    return ofAccount(b, (id) => `${id}/stories`);
  return {};
};
// TikTok, as gallery-dl's tiktok.py and yt-dlp's tiktok.py read its links
// (2026-11).  A video or photo post by its numeric id, whoever's name the
// link shows (`@<user>/video/<id>`, `@<user>/photo/<id>`, `share/video/<id>`,
// `embed/[v2/]<id>`, the old `m.tiktok.com/v/<id>.html`).  A short link
// (`vm.`, `vt.`, `tiktok.com/t/<code>`) is a share.  A user's profile, which
// gallery-dl walks as its posts, and their stories are keyed by the account's
// own id its listing reports, since a user may rename themself; their likes,
// reposts and saved posts, which are other users' posts and so report no
// owner, by the name the link shows (`orPath`).
const TIKTOK_SHORT = ["vm.tiktok.com", "vt.tiktok.com"];
const tiktokClean = (u: URL) => {
  const p = segments(u);
  return p[0]?.startsWith("@") === true ? withPath(u, lowerAt(p, 0)) : u;
};
const tiktokNames = (u: URL): Named => {
  const p = segments(u);
  const [a = "", b, c, d] = p;
  const id = (s: string | undefined) => (s !== undefined && /^\d+$/.test(s) ? s : undefined);
  if (TIKTOK_SHORT.includes(u.hostname) || (a === "t" && b !== undefined && c === undefined))
    return { share: {} };
  if ((a.startsWith("@") || a === "share") && (b === "video" || b === "photo") && id(c))
    return d === undefined ? { item: c! } : {};
  if (a === "embed") {
    const n = b === "v2" ? c : b;
    return id(n) ? { item: n! } : {};
  }
  if (u.hostname === "m.tiktok.com" && a === "v" && b !== undefined && c === undefined) {
    const n = /^(\d+)\.html$/.exec(b)?.[1];
    return n === undefined ? {} : { item: n };
  }
  if (!/^@[\w.-]+$/.test(a)) return {};
  const user = a.slice(1);
  if (b === undefined || (b === "posts" && c === undefined)) return ofAccount(user, asIs);
  if (b === "stories" && c === undefined) return ofAccount(user, (n) => `${n}/stories`);
  return {};
};
// A profile's tabs, likes, pictures and people, each a list of its own.
const X_TABS = [
  "media",
  "tweets",
  "posts",
  "timeline",
  "with_replies",
  "reposts",
  "highlights",
  "articles",
  "likes",
  "photo",
  "header_photo",
  "followers",
  "verified_followers",
  "followers_you_follow",
  "following",
  "info",
];
// The signed-in account's own pages, each a list of its own (see docs/adr/0010-items-keyed-by-site-id.md).
const X_OWN = [
  "home",
  "notifications",
  "i/bookmarks",
  "i/history",
  "i/history/likes",
  "i/communities",
];
// Another name for one of those tabs or pages, which gallery-dl 1.32.23 reads
// as the same list.
const X_SAME: { readonly [name: string]: string } = {
  all: "tweets",
  replies: "with_replies",
  "i/timeline": "notifications",
  "i/history/bookmarks": "i/history",
};
// The links that name a post by its id alone, as yt-dlp 2026.11.23 reads
// them (TwitterIE, TwitterCardIE): `/statuses/<id>`, the player's
// `/i/videos/<id>`, `/i/videos/tweet/<id>` and `/i/cards/tfw/v1/<id>`.
const X_POST_BY_ID =
  /^\/(?:statuses|i\/videos(?:\/tweet)?|i\/cards\/tfw\/v1)\/(\d+)(?:\/(?:video|photo)\/\d+)?\/?$/;
// A Space and a broadcast, by the site's id for each, in letters whose case
// counts, whatever page of it follows, as yt-dlp 2026.12.12 reads them
// (TwitterSpacesIE, TwitterBroadcastIE).
const X_RECORDING = /^\/i\/(spaces\/[0-9A-Za-z]{13,}|broadcasts\/\w+)(?:\/|$)/;
const xNames = (u: URL): Named => {
  const byId = X_POST_BY_ID.exec(u.pathname)?.[1];
  if (byId !== undefined) return { item: byId };
  const recording = X_RECORDING.exec(u.pathname)?.[1];
  if (recording !== undefined) return { item: recording, video: true };
  // `/i/web/status/<id>` names the post as `/i/status/<id>` does; yt-dlp
  // keeps it as the post's own link (`webpage_url`), which keys the post.
  const all = segments(u);
  const [a = "", b, c, d] =
    all[0] === "i" && all[1] === "web" && all[2] === "status" ? ["i", ...all.slice(2)] : all;
  // A post, or one of its photos or videos (`/photo/1`), which name the
  // post (`/i/status/<id>` too); its quotes are a list of their own.
  if (b === "status" && c !== undefined && /^\d+$/.test(c))
    return d === "quotes" ? gallery(`quotes/${c}`) : { item: c };
  const page = segments(u).join("/");
  const own = X_SAME[page] ?? page;
  // A folder of the account's bookmarks too, by its id.
  if (X_OWN.includes(own) || /^i\/history\/bookmarks\/\d+$/.test(own)) return mine(own);
  // A user by the site's own id for the account.
  if (a === "i" && b === "user" && c !== undefined && /^\d+$/.test(c) && d === undefined)
    return ofAccountId(c, asIs);
  if (a === "i" && (b === "lists" || b === "communities" || b === "events") && c !== undefined)
    return /^\d+$/.test(c) && (d === undefined || (b === "lists" && d === "members"))
      ? gallery(segments(u).join("/"))
      : {};
  if (a === "hashtag" && b !== undefined && c === undefined)
    return gallery(`hashtag/${b.toLowerCase()}`);
  if (a === "search" && b === undefined) {
    const q = queryOf(u, "q", "f");
    return q === "" ? {} : search(`search?${q}`);
  }
  if (
    !/^\w{1,15}$/.test(a) ||
    ["home", "explore", "search", "i", "hashtag", "notifications"].includes(a)
  )
    return {};
  const user = a.toLowerCase();
  if (b === undefined) return ofAccount(user, asIs);
  const tab = X_SAME[b] ?? b;
  // The Media tab's photos or videos alone, each a list of its own too, where
  // gallery-dl reads the filter: first in the query, else it walks the tab.
  const only = tab === "media" ? /^\?filter=(photo|video)/.exec(u.search) : null;
  return X_TABS.includes(tab) && c === undefined
    ? ofAccount(user, (id) => `${id}/${tab}${only === null ? "" : `/${only[1]}`}`)
    : {};
};
// A subreddit's sorts and search, and a user's listings (saved, upvoted,
// comments…), each a list.
const REDDIT_SORTS = ["hot", "new", "top", "rising", "controversial"];
const redditNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "redd.it" && p.length === 1 && idPart.test(p[0]!)) return { item: p[0]! };
  // A direct image, by its file's id, which no post id names: its
  // extension dropped, as Imgur's, so one image is one item however linked
  // (its preview host's too, which gallery-dl reads as the image's).
  if ((u.hostname === "i.redd.it" || u.hostname === "preview.redd.it") && p.length === 1) {
    const id = /^([A-Za-z0-9]+)\.[a-z0-9]+$/.exec(p[0]!)?.[1];
    if (id !== undefined) return { item: `i/${id}` };
  }
  const comments = p.indexOf("comments");
  if (comments >= 0 && p[comments + 1] !== undefined && idPart.test(p[comments + 1]!))
    return { item: p[comments + 1]! };
  // A gallery post's own link, which names the post as its comments do.
  if (p.length === 2 && p[0] === "gallery" && idPart.test(p[1]!)) return { item: p[1]! };
  // The signed-in account's home feed, by each of its sorts (see docs/adr/0010-items-keyed-by-site-id.md).
  if (
    /(^|\.)reddit\.com$/.test(u.hostname) &&
    (p.length === 0 || (p.length === 1 && [...REDDIT_SORTS, "best"].includes(p[0]!)))
  ) {
    const q = queryOf(u, "t");
    return mine(`home${p.length === 0 ? "" : `/${p[0]!}`}${q === "" ? "" : `?${q}`}`);
  }
  // A share link (`[r/<sub>/|u/<user>/|user/<user>/]s/<id>`).
  if (
    p.at(-2) === "s" &&
    idPart.test(p.at(-1)!) &&
    (p.length === 2 || (p.length === 4 && ["r", "u", "user"].includes(p[0]!)))
  )
    return { share: {} };
  const [a, name, listing, ...rest] = p;
  if (name === undefined || rest.length > 0) return {};
  if (a === "r") {
    const sub = `r/${name.toLowerCase()}`;
    if (listing === undefined) return gallery(sub);
    if (REDDIT_SORTS.includes(listing)) {
      const q = queryOf(u, "t");
      return gallery(`${sub}/${listing}${q === "" ? "" : `?${q}`}`);
    }
    if (listing === "search") {
      const q = queryOf(u, "q", "sort", "t");
      return u.searchParams.get("q") ? gallery(`${sub}/search?${q}`) : {};
    }
    return {};
  }
  if (a === "u" || a === "user") {
    const user = `u/${name.toLowerCase()}`;
    // A user's own page lists what they submitted, as gallery-dl reads it.
    if (listing === undefined || listing === "submitted") return gallery(user);
    return idPart.test(listing) ? gallery(`${user}/${listing.toLowerCase()}`) : {};
  }
  return {};
};
// A profile's tabs, likes, pictures, people, feeds and lists, each a list
// of its own.
const BLUESKY_TABS = [
  "posts",
  "media",
  "replies",
  "likes",
  "video",
  "avatar",
  "banner",
  "follows",
  "info",
];
const blueskyNames = (u: URL): Named => {
  const [a, handle, c, d, e] = segments(u);
  // The signed-in account's saved posts (see docs/adr/0010-items-keyed-by-site-id.md).
  if (a === "saved" && handle === undefined) return mine("saved");
  if (a === "hashtag" && handle !== undefined && c === undefined)
    return gallery(`hashtag/${handle.toLowerCase()}`);
  if (a === "search" && handle === undefined) {
    const q = queryOf(u, "q");
    return q === "" ? {} : search(`search?${q}`);
  }
  if (a !== "profile" || handle === undefined || e !== undefined) return {};
  // An account by its DID, its own id, or by its handle, a name it may
  // change (see docs/adr/0010-items-keyed-by-site-id.md).
  const did = handle.startsWith("did:");
  const h = did ? handle : handle.toLowerCase();
  const page = (of: (account: string) => string) => (did ? ofAccountId(h, of) : ofAccount(h, of));
  if (c === "post" && d !== undefined && idPart.test(d))
    return did ? { item: `${h}/${d}` } : { item: `${h}/${d}`, itemByName: true };
  if (c === undefined) return page(asIs);
  if (BLUESKY_TABS.includes(c) && d === undefined) return page((id) => `${id}/${c}`);
  if ((c === "feed" || c === "lists") && d !== undefined && idPart.test(d))
    return page((id) => `${id}/${c}/${d}`);
  return {};
};
// Every way Tumblr links a blog's page, `<blog>.tumblr.com/<path>` and
// `tumblr.com/[blog/[view/]]<blog>/<path>`, as `tumblr.com/<blog>/<path>`,
// the blog's name in lower case.  A host deeper than a blog's, as
// `64.media.tumblr.com`, stays as it is.
const tumblrClean = (u: URL) => {
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  const p = segments(u);
  if (host !== "tumblr.com") {
    if (host.split(".").length !== 3) return u;
    const c = withPath(u, [host.split(".")[0]!, ...p]);
    c.hostname = "tumblr.com";
    return c;
  }
  const rest = p[0] === "blog" ? (p[1] === "view" ? p.slice(2) : p.slice(1)) : p;
  const c = withPath(u, lowerAt(rest, 0));
  c.hostname = "tumblr.com";
  return c;
};
// On the cleaned form: `<blog>/[post/|image/]<id>[/<slug>]` is a post;
// `<blog>`, its `archive` and its pages (`page/<n>`) the blog's whole list,
// as gallery-dl walks them.
const tumblrNames = (u: URL): Named => {
  if (u.hostname !== "tumblr.com") return {};
  const [name, a, b, ...rest] = segments(u);
  if (a !== undefined && /^\d+$/.test(a)) return { item: a };
  if ((a === "post" || a === "image") && b !== undefined && /^\d+$/.test(b)) return { item: b };
  const whole =
    a === undefined ||
    (a === "archive" && b === undefined) ||
    (a === "page" && b !== undefined && /^\d+$/.test(b) && rest.length === 0);
  return name !== undefined && /^[a-z0-9-]+$/.test(name) && whole && name !== "search"
    ? gallery(name)
    : {};
};
// A language prefix (`/en/`) dropped, on the hosts that have one.
const pixivClean = (u: URL) => {
  const p = segments(u);
  return ["pixiv.net", "pixivision.net"].includes(u.hostname.replace(/^www\./, "")) &&
    /^[a-z]{2}$/.test(p[0] ?? "")
    ? withPath(u, p.slice(1))
    : u;
};
const pixivNames = (u: URL): Named => {
  const p = segments(u);
  // A short link to a user (`pixiv.me/<name>`), any of them, so no share's
  // name keys anything.
  if (u.hostname.replace(/^www\./, "") === "pixiv.me") return { share: { list: "gallery" } };
  if (u.hostname.replace(/^www\./, "") !== "pixiv.net") return {};
  if (p[0] === "artworks" && p[1] !== undefined && /^\d+$/.test(p[1]) && p.length === 2)
    return { item: p[1] };
  if (p[0] === "users" && p[1] !== undefined && /^\d+$/.test(p[1]) && p.length === 2)
    return gallery(`users/${p[1]}`);
  return {};
};
// First segments that are DeviantArt's own pages, never a user.
const DEVIANTART_PAGES = ["search", "tag", "watch", "stash", "daily-deviations", "topic"];
// A user's name in lower case.  A folder's or collection's title stays:
// gallery-dl finds the folder by it, so a renamed one is a new list.
const deviantartClean = (u: URL) => withPath(u, lowerAt(segments(u), 0));
const deviantartNames = (u: URL): Named => {
  const p = segments(u);
  if (p[1] === "art" && p[2] !== undefined) {
    const id = /-(\d+)$/.exec(p[2])?.[1] ?? (/^\d+$/.test(p[2]) ? p[2] : undefined);
    return id === undefined ? {} : { item: id };
  }
  // A user's whole gallery; a folder of it, its scraps or a search in it
  // is a list of its own.
  if (
    p[0] !== undefined &&
    /^[A-Za-z0-9-]+$/.test(p[0]) &&
    !DEVIANTART_PAGES.includes(p[0]) &&
    (p.length === 1 || (p.length === 2 && p[1] === "gallery")) &&
    u.search === ""
  )
    return gallery(p[0]);
  return {};
};
// A user's name in lower case, and a favorites folder's title dropped,
// which its id names whatever it is renamed.
const imgurClean = (u: URL) => {
  const p = segments(u);
  if (p[0] !== "user") return u;
  const q = lowerAt(p, 1);
  return withPath(
    u,
    q[2] === "favorites" && q[3] === "folder" && /^\d+$/.test(q[4] ?? "") ? q.slice(0, 5) : q,
  );
};
const imgurNames = (u: URL): Named => {
  const p = segments(u);
  if (u.hostname === "i.imgur.com" && p.length === 1) {
    const id = /^([A-Za-z0-9]+)\./.exec(p[0]!)?.[1];
    return id === undefined ? {} : { item: id };
  }
  if ((p[0] === "a" || p[0] === "gallery") && p[1] !== undefined) {
    const id = /([A-Za-z0-9]+)$/.exec(p[1])?.[1];
    return id === undefined ? {} : { item: `a/${id}` };
  }
  if (p[0] === "user" && p[1] !== undefined && p.length === 2 && p[1] !== "me")
    return gallery(`user/${p[1]}`);
  if (p.length === 1 && /^[A-Za-z0-9]{5,8}$/.test(p[0]!) && p[0] !== "search")
    return { item: p[0]! };
  return {};
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Its ids in lower case, and the slug after a title's, an author's or a
// list's id dropped, which the site and gallery-dl ignore.
const mangadexClean = (u: URL) => {
  const p = segments(u).map((s) => (uuid.test(s) ? s.toLowerCase() : s));
  const slugged = ["title", "author", "list"].includes(p[0] ?? "") && uuid.test(p[1] ?? "");
  return withPath(u, slugged ? p.slice(0, 2) : p);
};
const mangadexNames = (u: URL): Named => {
  const [a, b] = segments(u);
  if (a === "chapter" && b !== undefined && uuid.test(b)) return { item: b };
  // A manga's chapters; its other tabs, as its covers, are lists apart.
  const tab = u.searchParams.get("tab");
  if (a === "title" && b !== undefined && uuid.test(b) && (tab === null || tab === "chapters"))
    return gallery(b);
  // An author's works or a reading list, by its id.
  if ((a === "author" || a === "list") && b !== undefined && uuid.test(b) && u.search === "")
    return gallery(`${a}/${b}`);
  return {};
};
// Instagram's.  Its pause is three times gallery-dl's own default for
// Instagram (`request_interval`, 1.32.20), which the least of it replaces.
// yt-dlp's attempts get the same, and each video it's handed extracts the
// whole post again (a post with 3 videos is 4 fetches of it).
const wary: Pacing = {
  atOnce: 1,
  pause: [18_000, 36_000],
  hour: 0,
  connections: 1,
  account: { atOnce: 1, pause: [24_000, 45_000], hour: 30 },
};
// The gallery sites, whose posts and lists gallery-dl reads and whose
// videos, on X, Reddit, Bluesky, Instagram and TikTok, yt-dlp does, as their
// order says (scripts/tools/orders.json): on a site that mixes images and
// video only gallery-dl sees every file of a post, and yt-dlp picks a
// video's formats.
const gallerySites: ReadonlyArray<SiteRule> = [
  {
    site: "instagram",
    name: "Instagram",
    hosts: ["instagram.com"],
    names: orPath(instagramClean, instagramNames),
    // A private account's post has a longer code, its last part the key.
    privateId: (id) => id.length > 14,
    pacing: wary,
    // Its account settings page: 200 signed in, a 302 to its login page
    // signed out (anonymous, 2026-11-09; signed in, 2026-11-16).
    signIn: {
      page: "https://www.instagram.com/accounts/login/",
      session: ["sessionid"],
      // Its stories signed out, which gallery-dl answers "Requested user
      // could not be found" (gallery-dl 1.33.0-dev, 2026-12-01) and a
      // signed-in visitor sees.
      privateLooksGone: true,
      stillSignedIn: {
        url: "https://www.instagram.com/accounts/edit/",
        signedIn: (status) =>
          status === 200 ? true : status >= 300 && status < 400 ? false : undefined,
      },
    },
  },
  {
    site: "x",
    name: "X",
    hosts: ["x.com", "twitter.com", "mobile.twitter.com", "mobile.x.com"],
    names: xNames,
    entries: "posts",
    signIn: { session: ["auth_token"] },
    searches: [searchAt("x", "X", "https://x.com/search")],
  },
  {
    site: "reddit",
    name: "Reddit",
    hosts: ["reddit.com", "redd.it"],
    subdomains: true,
    names: redditNames,
    // Not measured; yt-dlp's Reddit extractor tells a signed-in session by
    // this cookie.  Every visitor gets `loid`, `csv` and `token_v2`.  With no
    // account it answers each page and post with its block (31 December 2026),
    // so to ask signed out first is in vain.
    signIn: { session: ["reddit_session"], startSignedIn: true },
  },
  {
    site: "tiktok",
    name: "TikTok",
    hosts: ["tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"],
    names: orPath(tiktokClean, tiktokNames),
    // Not measured: gentler than a site with no rule, since TikTok blocks
    // a busy client.
    pacing: {
      atOnce: 1,
      pause: [6000, 15_000],
      hour: 0,
      connections: 2,
      account: { atOnce: 1, pause: [18_000, 36_000], hour: 50 },
    },
    // Not measured; the cookie both tools send for a signed-in session.
    signIn: { session: ["sessionid"] },
  },
  {
    site: "bluesky",
    name: "Bluesky",
    hosts: ["bsky.app"],
    names: blueskyNames,
    entries: "posts",
    searches: [searchAt("bluesky", "Bluesky", "https://bsky.app/search")],
    // gallery-dl's Bluesky signs in to the API with an app password
    // (`createSession`), yt-dlp's has no sign-in, and neither reads a cookie
    // (read from their sources, gallery-dl 1.32.21), so no sign-in is offered.
    signIn: false,
  },
  {
    site: "tumblr",
    name: "Tumblr",
    hosts: ["tumblr.com"],
    subdomains: true,
    names: orPath(tumblrClean, tumblrNames),
    // gallery-dl takes OAuth tokens and reads no cookie (read from its
    // source, 1.32.21), so no sign-in is offered.  yt-dlp's password login
    // is carried by cookies, but Arroxy runs gallery-dl for Tumblr's video.
    signIn: false,
  },
  {
    site: "pixiv",
    name: "pixiv",
    // Its sketches and its magazine (see docs/adr/0010-items-keyed-by-site-id.md), and its short links.
    hosts: ["pixiv.net", "sketch.pixiv.net", "pixivision.net", "pixiv.me"],
    names: orPath(pixivClean, pixivNames),
    types: { "pixiv.net": "pictures", "pixiv.me": "pictures" },
    // Its image host (i.pximg.net) refuses a picture asked for from no page.
    thumbnails: { requests: 2, spacing: [1500, 3000], page: "https://www.pixiv.net/" },
    // gallery-dl's pixiv signs in with an OAuth refresh token and reads no
    // cookie, so no sign-in is offered for it.
    signIn: false,
  },
  {
    site: "deviantart",
    name: "DeviantArt",
    hosts: ["deviantart.com"],
    names: orPath(deviantartClean, deviantartNames),
    types: { "deviantart.com": "pictures" },
    // Not measured; gallery-dl's sign-in needs `auth`, `auth_secure` and
    // `userinfo` together, and `auth_secure` is the one a visit is least
    // likely to set.
    signIn: { session: ["auth_secure"] },
  },
  {
    site: "imgur",
    name: "Imgur",
    hosts: ["imgur.com", "i.imgur.com"],
    names: orPath(imgurClean, imgurNames),
    // Nobody finds a post or an album until its owner puts it in the gallery.
    privateId: (_id, u) => !u.pathname.startsWith("/gallery/"),
    // Not measured; gallery-dl asks for this cookie to list a person's own
    // uploads.
    signIn: { session: ["accesstoken"] },
  },
  {
    site: "mangadex",
    name: "MangaDex",
    hosts: ["mangadex.org"],
    names: orPath(mangadexClean, mangadexNames),
    types: { "mangadex.org": "manga" },
    entries: "items",
    // No session cookie to name: gallery-dl signs in to MangaDex's API with a
    // password or client for a bearer token, which no cookie holds.  Not
    // measured.
  },
];

const SPONSORBLOCK = "sponsorblock";
const LRCLIB = "lrclib";
const LRCLIB_API = "https://lrclib.net/api";
// What Arroxy says it is to lrclib.net, which asks every client to.
const LRCLIB_AGENT = `Arroxy/${APP_VERSION} (https://arroxy.com)`;
/**
 * The user agent a site-proof minter's requests go out as, which its page
 * reports too: a current desktop Chrome's, as YouTube's web player runs on.
 */
export const SITE_PROOF_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
// The engine code for a site's check that the client isn't a bot, which
// drops the minter whose proof the attempt carried.
const BOT_CHECK = "bot_check";
// A step's attempt as its record shows it (the contract's step `attempt`).
export interface AttemptView {
  readonly n: number; // the step's attempts in its epoch since the daemon started
  readonly engine: string;
  readonly identity: Identity["_tag"];
  readonly route: "direct" | "proxy";
  readonly strategy?: string;
  readonly siteProof?: "sent" | "none"; // absent: nothing asked for one
}
const ATTEMPTS_KEPT = 10_000;
// The fixture site and its siblings (engine-fixture, `fixtureSites`): one
// rule each, alike but for their keys, names and hosts, so a dev scenario
// meets many sites at once.  Only a dev or test core has them.
const FIXTURES: ReadonlySet<string> = new Set(fixtureSites.map((f) => f.site));
const fixtureRule = (f: (typeof fixtureSites)[number]): SiteRule => ({
  site: f.site,
  name: f.name,
  // The second is the same site under a name that reads as a real one's,
  // for the dev scenarios whose windows are shown to people (fixture-site,
  // `SHOWN_HOST`).
  hosts: [f.host, f.shown],
  // It serves only http.
  home: `http://${f.host}/`,
  names: fixtureNames,
  // The fixture site's own search; its siblings have none, so a dev core's
  // search picker stays short.
  ...(f.site === "fixture"
    ? { searches: [searchAt("fixture", f.name, `http://${f.host}/results`)] }
    : {}),
  start: ["t"],
  entries: "videos",
  // Out of the journeys' way: no pause, which only in-process tests on a
  // clock they set may exercise, and more at once than the default slots.
  pacing: {
    atOnce: 8,
    pause: [0, 0],
    hour: 0,
    connections: 4,
    account: { atOnce: 8, pause: [0, 0], hour: 1000 },
  },
  // Its own account page (fixture-site, site.ts): 200 signed in, 401 not.
  // The check reads its page as YouTube's rule does, so a page that says
  // `"signedOut": true` is signed out too.
  signIn: {
    page: `http://${f.host}/account`,
    session: ["fixture_session"],
    stillSignedIn: {
      url: `http://${f.host}/account`,
      signedIn: (status, body) =>
        status === 200 ? !/"signedOut"\s*:\s*true/.test(body) : status === 401 ? false : undefined,
    },
  },
  // Its own SponsorBlock, so the gate covers segments offline.
  sponsorBlock: `http://${f.host}/sponsorblock`,
  // And its own lrclib.net, whose songs are made up.
  lyrics: `http://${f.host}/lrclib`,
  thumbnails: { requests: 8, spacing: [0, 0], page: `http://${f.host}/home`, http: true },
});
// Every rule this build has (`siteRules`).
const everyRule: ReadonlyArray<SiteRule> = [
  ...fixtureSites.map(fixtureRule),
  {
    site: "youtube",
    name: "YouTube",
    hosts: ["youtube.com", "m.youtube.com", "youtu.be", "music.youtube.com"],
    names: youtubeNames,
    searches: [
      searchAt("youtube", "YouTube", "https://www.youtube.com/results", "search_query"),
      searchAt("youtube-music", "YouTube Music", "https://music.youtube.com/search"),
    ],
    start: ["t", "start"],
    entries: "videos",
    types: { "music.youtube.com": "music" },
    profileHosts: { "music.youtube.com": "YouTube Music" },
    // 300 videos an hour is what yt-dlp's wiki says a guest gets.  An account
    // is spaced past its advice (5–10 s) and stays well under the ~2000 an
    // hour it says gets one limited.  The files come from googlevideo.com.
    pacing: {
      atOnce: 2,
      pause: [3000, 9000],
      hour: 300,
      connections: 4,
      filesApart: true,
      account: { atOnce: 2, pause: [15_000, 30_000], hour: 100 },
    },
    sponsorBlock: "https://sponsor.ajay.app/api",
    // Signed in, YouTube refuses the anonymous minter's proof.
    siteProof: { home: "https://www.youtube.com/", identities: ["anonymous"] },
    // Served by its image CDN (i.ytimg.com), apart from its pages.
    thumbnails: { requests: 6, spacing: [150, 450], page: "https://www.youtube.com/" },
    // A signed-in page carries `"LOGGED_IN":true` in its config.
    signIn: {
      privateLooksGone: true,
      page: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
      // Google's session cookies, which it sets on YouTube's domain too;
      // their `…PSIDTS`/`…PSIDCC` siblings rotate on their own.
      session: ["SID", "__Secure-1PSID", "__Secure-3PSID"],
      // Google's sign-in page and its multi-login live on its own hosts,
      // where the account's cookies stay.
      account: { name: "Google", hosts: ["google.com"] },
      stillSignedIn: {
        url: "https://www.youtube.com/",
        signedIn: (status, body) =>
          status === 200 ? /"LOGGED_IN"\s*:\s*true/.test(body) : undefined,
      },
    },
  },
  {
    site: "vimeo",
    name: "Vimeo",
    hosts: ["vimeo.com", "player.vimeo.com"],
    names: vimeoNames,
    entries: "videos",
    types: { "vimeo.com": "channels", "player.vimeo.com": "channels" },
    // Not measured: YouTube's, as for another video host yt-dlp downloads
    // whole files from.
    pacing: {
      atOnce: 2,
      pause: [3000, 9000],
      hour: 300,
      connections: 4,
      filesApart: true,
      account: { atOnce: 2, pause: [15_000, 30_000], hour: 100 },
    },
  },
  {
    site: "soundcloud",
    name: "SoundCloud",
    hosts: [
      "soundcloud.com",
      "m.soundcloud.com",
      "on.soundcloud.com",
      "api.soundcloud.com",
      "api-v2.soundcloud.com",
    ],
    names: orPath((u) => u, soundcloudNames),
    entries: "tracks",
    searches: [
      {
        ...searchAt("soundcloud", "SoundCloud", "https://soundcloud.com/search/sounds"),
        also: "/search",
      },
    ],
    // Read from yt-dlp's answer to a search of 200 tracks, 2026-12: each of
    // the 6 SoundCloud plays only to its members was listed at exactly 30
    // seconds, and no other track was.  So a whole track of exactly 30
    // seconds reads as a preview in a search too, though its own link still
    // downloads it.  Nor are the filters of a pasted search link asked for,
    // since yt-dlp's search takes none.
    previewLength: 30_000,
    types: {
      "soundcloud.com": "music",
      "m.soundcloud.com": "music",
      "on.soundcloud.com": "music",
      "api.soundcloud.com": "music",
      "api-v2.soundcloud.com": "music",
    },
    // Not measured: a site with no rule's, which yt-dlp's many API calls
    // per track stay well within.
    pacing: unruled,
  },
  {
    site: "bandcamp",
    name: "Bandcamp",
    hosts: ["bandcamp.com"],
    subdomains: true,
    names: orPath((u) => u, bandcampNames),
    entries: "tracks",
    types: { "bandcamp.com": "music" },
    pacing: unruled,
  },
  ...gallerySites,
  ...commonSites,
  {
    // SponsorBlock's API: the key its requests go by, whichever site's
    // items they ask about.  Light requests, asked once per video.
    site: SPONSORBLOCK,
    name: "SponsorBlock",
    hosts: ["sponsor.ajay.app"],
    home: false,
    names: () => ({}),
    pacing: { atOnce: 2, pause: [600, 1500], hour: 0, connections: 1 },
    signIn: false,
  },
  {
    // lrclib.net, asked for songs of every site.  Its client library keeps to
    // some 90 requests a minute, one at a time; a look-up may take two
    // (`LYRICS_GAP`), and one that takes longer to answer goes slower still.
    site: LRCLIB,
    name: "lrclib.net",
    hosts: ["lrclib.net"],
    home: false,
    names: () => ({}),
    pacing: { atOnce: 1, pause: [4200, 4800], hour: 0, connections: 1 },
    signIn: false,
  },
];
// Download connections: the setting, capped by the site rule, and one signed
// in, so no setting can hammer a site or risk an account.
const connectionsOf = (setting: number, most: number, identity: Identity) =>
  identity._tag === "signed_in" ? 1 : Math.max(1, Math.min(setting, most));

// What a link is, with no request, so a share link's is what its rule says
// before its probe follows it.  `names`: an item, a list, or both, an
// item in a list, as YouTube's `watch?v=…&list=…` is.  A link names an item
// unless its site's rule says otherwise, so a link on a site without one
// names an item, whose probe may still find a list.  `item` is absent where
// the link doesn't say which item, as a YouTube clip's, and `list.key`
// where it doesn't say the list's own id, as a channel's handle doesn't.
// A probe keys what it finds by the link its downloader reports (see
// `listKeyOf`), so a list is matched to its input by its probe's header.
export type Recognized =
  | {
      readonly _tag: "link";
      readonly cleaned: string;
      readonly site: string;
      readonly names: "item" | "list" | "both";
      readonly item?: ItemKey;
      readonly list?: {
        readonly key?: ItemKey;
        readonly kind: ListKind;
        readonly entryWord: EntryWord;
      };
      readonly taken: boolean; // a downloader takes it
      readonly libraryType?: string; // the type the site rules give its links
      // The site whose line gives its profile: `site`, or a host of it with
      // a line of its own (`SiteRule.profileHosts`).
      readonly profileSite: string;
      readonly start?: number; // ms where the link starts playing (`linkStart`)
      // No known site claims it, the generic site's for its host, nor does its
      // ending say it is a file.
      readonly unclaimed?: true;
      // The link doesn't say whether it names an item or a list: `names`
      // is the core's reading until its probe finds out (`Named.guessed`).
      readonly guessed?: true;
    }
  | {
      readonly _tag: "ignored";
      readonly code:
        | "not_media"
        | "not_a_link"
        | "unsupported_scheme"
        | "site_refused"
        | "copy_protected";
      readonly params: object;
    };

// A time a link names, in ms: seconds (`90`, `90.5`, `90s`), a clock
// (`1:30`, `1:02:05`) or units (`1m30s`, `1h2m3s`); undefined for anything
// else, or no time past the start.
export const timeMs = (t: string | null | undefined): number | undefined => {
  const v = (t ?? "").trim().replace(/^npt:/, "");
  let s: number | undefined;
  if (/^\d+(\.\d+)?s?$/.test(v)) s = Number.parseFloat(v);
  else if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(v))
    s = v.split(":").reduce((a, x) => a * 60 + Number.parseFloat(x), 0);
  else {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
    if (m !== null && v !== "")
      s = (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0);
  }
  // Past a week is no start any video has, and keeps it a safe integer.
  const ms = s === undefined ? undefined : Math.round(s * 1000);
  return ms === undefined || !Number.isSafeInteger(ms) || ms <= 0 || ms > 7 * DAY_MS
    ? undefined
    : ms;
};
const DAY_MS = 86_400_000;
// Where a link starts playing by its site's own query parameters.
const linkStart = (u: URL, params: ReadonlyArray<string> = []): number | undefined => {
  for (const p of params) {
    const t = timeMs(u.searchParams.get(p));
    if (t !== undefined) return t;
  }
  return undefined;
};

// Trackers in links, by ClearURLs', Brave's and Firefox's rules through
// url-sanitize, never AdGuard's, whose rules are GPL-3.0; its domain
// blocking stays off, so no link is `blocked`.  Composed here until
// `@url-sanitize/merged` gives these three alone.
const trackerRules = compileSanitizer(
  mergeCatalogs(clearurlsCatalog, braveCatalog, firefoxCatalog),
);
// How many redirects one link may nest, a tracker's or a share link's,
// against a loop.
const MAX_REDIRECTS = 5;
// `link` without trackers: each tracker's redirect unwrapped to its target,
// as a search result's or a feed's out-link, then the target's tracking
// params stripped.  A link nesting more redirects than MAX_REDIRECTS, which
// only a crafted one does, is left at the last, as a link of its own.
// Worked out once per link, since it asks every rule and each offer of a step
// reads its link several times; emptied when full, as `recognized` is.
const withoutTrackers = (link: string): string => {
  const known = cleaned.get(link);
  if (known !== undefined) return known;
  let url = link;
  for (let hops = 0; hops < MAX_REDIRECTS; hops++) {
    const r = trackerRules(url);
    if (r.kind === "cleaned") url = r.url;
    if (r.kind !== "redirected") break;
    url = r.url;
  }
  if (cleaned.size >= 10_000) cleaned.clear();
  cleaned.set(link, url);
  return url;
};
const cleaned = new Map<string, string>();

// An item a list knows by an id of its own within it (`Entry.id`), as a
// feed's episode by its GUID or a post's video by its id at the site, keyed
// `<list id>#<own id>`; and back, the own id of a key within `outer`.  A
// post's video rows carry the post's own link, whose item is the post and
// its list, so a probe of that link for such a key asks the downloader for
// the own id alone (`Instance.probe`'s `item`).
const within = (list: ItemKey, own: string): ItemKey => ({
  site: list.site,
  id: `${list.id}#${own}`,
});
const ownWithin = (key: ItemKey, outer: ItemKey | undefined): string | undefined =>
  outer !== undefined && key.site === outer.site && key.id.startsWith(`${outer.id}#`)
    ? key.id.slice(outer.id.length + 1)
    : undefined;

// A path as a computer writes it, and the schemes a link names with no `//`.
const localPath = /^(?:~?[/\\]|\.{1,2}[/\\]|[a-z]:[/\\])/i;
const bareScheme =
  /^(?:(?:about|blob|data|file|javascript|magnet|mailto|spotify|tel):\S|https?:(?:\S|$))/i;
// Whether text given as a link holds none, nor an address without its
// scheme or a path, so it can only be words, as "Lanternman: Harbour trailer",
// "Ka:Nori" and "VE/LU" are.
const isWords = (text: string) => {
  const t = text.trim();
  return (
    t !== "" &&
    !t.includes("://") &&
    !localPath.test(t) &&
    !bareScheme.test(t) &&
    !t.split(/\s+/).some(isAddress)
  );
};

// The music service a link leads to that serves its songs with copy
// protection alone, by its name, so nothing is asked of it.
const protectedService = (link: string): string | undefined =>
  /^(?:https?:\/\/(?:open\.spotify\.com|play\.spotify\.com|spotify\.link)(?:[/?#]|$)|spotify:(?:track|album|artist|playlist|user|show|episode):\S)/i.test(
    link.trim(),
  )
    ? "Spotify"
    : undefined;

// What one core reads from its rules: Sites' own lookups and the ones
// `SiteRules` lets other modules make.
const readerOf = (o: { readonly fixture: boolean }) => {
  const rules = o.fixture ? everyRule : everyRule.filter((r) => !FIXTURES.has(r.site));
  const ruleOf = (site: string) => rules.find((r) => r.site === site);
  const searches = rules.flatMap((r) => r.searches ?? []);
  const searchPages = searches.map((q) => {
    const page = new URL(q.page);
    return {
      param: q.param,
      paths: [page.pathname, ...(q.also === undefined ? [] : [q.also])],
      rule: ruleOfHost(rules, page.hostname.replace(/^www\./, "")),
    };
  });
  // Whether SponsorBlock covers a site's items: the planner plans a
  // segments step only there, and is silent elsewhere.
  const sponsorBlockCovers = (site: string) => ruleOf(site)?.sponsorBlock !== undefined;
  const pacingOf = (site: string): Rule & { readonly shared?: true } => {
    const pacing = ruleOf(site)?.pacing;
    return pacing === undefined
      ? { ...unruled, shared: true }
      : { ...pacing, account: pacing.account ?? unruled.account };
  };
  const thumbnailRuleOf = (site: string) => ruleOf(site)?.thumbnails ?? unruledThumbnails;
  const signInRuleOf = (site: string) => {
    const r = ruleOf(site)?.signIn;
    return r === false ? undefined : r;
  };
  // Whether a site takes a sign-in at all: not SponsorBlock's API, nor pixiv,
  // whose downloader reads a token and no cookie.
  const takesSignIn = (site: string) => ruleOf(site)?.signIn !== false;
  // A site's hosts, whose cookies its sign-in holds: its rule's, or the
  // generic site's own host.
  const hostsOf = (site: string): ReadonlyArray<string> => ruleOf(site)?.hosts ?? [hostOfKey(site)];
  // A site's home: its rule's page, else its first host's root.
  const homeOf = (site: string): string => {
    const home = ruleOf(site)?.home;
    return typeof home === "string" ? home : `https://${hostsOf(site)[0] ?? site}/`;
  };
  // The page a sign-in's actions open: Get access the site's home,
  // where the signed-in account finds what it lacks; Sign in and Sign in
  // with another account the rule's sign-in page, else that home.
  const signInPageOf = (site: string, access = false): string =>
    access ? homeOf(site) : (signInRuleOf(site)?.page ?? homeOf(site));
  // What Explore clears before a person signs in with another account
  // (`SignInRule.account`): the account's name and the hosts whose cookies
  // go; nothing for a site whose rule names no such account.
  const otherAccountOf = (
    site: string,
  ): { readonly account: string; readonly clear: ReadonlyArray<string> } | undefined => {
    const account = signInRuleOf(site)?.account;
    return account === undefined
      ? undefined
      : { account: account.name, clear: [...hostsOf(site), ...account.hosts] };
  };
  // The cookies that hold a site's signed-in session (`SignInRule.session`).
  const sessionCookiesOf = (site: string): ReadonlyArray<string> =>
    signInRuleOf(site)?.session ?? [];
  // What a site that demands a site proof says of it (`SiteRule.siteProof`).
  const siteProofOf = (site: string) => ruleOf(site)?.siteProof;
  // The base of the SponsorBlock API that covers a site's items.
  const sponsorBlockOf = (site: string) => ruleOf(site)?.sponsorBlock;
  // The base of the API that knows the lyrics of a site's songs.
  const lyricsOf = (site: string): string => ruleOf(site)?.lyrics ?? LRCLIB_API;
  // An item's id as its names show it (`{id}`): what the site rule says, or
  // for one keyed by its link's path, at any site, that path's last segment.
  // Only the rendered field; the item is still known by its whole id.
  const namedId = (item: ItemKey) => (ruleOf(item.site)?.named ?? lastSegment)(item.id);
  // A catch-all extractor, such as yt-dlp's `generic`, is the ladder's last
  // rung (`ladderFor`): a link reaches it only when no other downloader
  // reads it; a ladder whose every downloader says it can't read the link
  // fails `unsupported_link` (`endOf`).  Why: a podcast's feed and a blog's
  // embedded video still download, and a known site never loses its link
  // to a catch-all.
  const downloaders: ReadonlyArray<Downloader> = o.fixture
    ? [fixture, gallerydl, overSeveral(ytdlp, straightFiles)]
    : [gallerydl, overSeveral(ytdlp, straightFiles)];
  // The site a host belongs to, as for a link on it.
  const siteOfHost = (host: string) => {
    const h = host.replace(/^www\./, "");
    return ruleOfHost(rules, h)?.site ?? genericKey(h);
  };
  // The site key a typed key names, or nothing: a rule's site is itself, a
  // host a rule claims is that rule's site, and any other dotted host or IP
  // literal is a generic site's key, in the form links store hosts in
  // (lowercase, punycode, no `www.`), as is a single label written with its
  // trailing dot (`genericKey`).  A bare single label no rule names is
  // none.
  const keyOf = (key: string): string | undefined => {
    const k = key.trim().toLowerCase();
    if (ruleOf(k) !== undefined) return k;
    if (k === "" || /[\s/?#@\\]/.test(k)) return undefined;
    const v6 = k.startsWith("[") && k.endsWith("]") && net.isIPv6(k.slice(1, -1));
    if (!v6 && k.includes(":")) return undefined;
    let host: string;
    try {
      host = new URL(`http://${k}`).hostname;
    } catch {
      return undefined;
    }
    host = host.replace(/^www\./, "");
    return v6 || host.includes(".") || ruleOfHost(rules, host) !== undefined
      ? siteOfHost(host)
      : undefined;
  };
  // A link's site and what its rule reads it to name, or why it names
  // nothing, read from the link without its trackers (`withoutTrackers`), so a
  // pasted link and the links downloaders report key alike.
  const readLink = (
    link: string,
  ):
    | {
        readonly u: URL;
        readonly host: string;
        readonly site: string;
        readonly rule: SiteRule | undefined;
        readonly named: Named;
        // The unwrapped link's media fragment `t=`, which keying drops.
        readonly fragment: string | null;
      }
    | Extract<Recognized, { _tag: "ignored" }> => {
    let u: URL;
    try {
      u = new URL(withoutTrackers(link));
    } catch {
      return { _tag: "ignored", code: isWords(link) ? "not_a_link" : "not_media", params: {} };
    }
    if (u.protocol !== "http:" && u.protocol !== "https:")
      return isWords(link)
        ? { _tag: "ignored", code: "not_a_link", params: {} }
        : {
            _tag: "ignored",
            code: "unsupported_scheme",
            params: { scheme: u.protocol.slice(0, -1) },
          };
    const fragment = new URLSearchParams(u.hash.replace(/^#/, "")).get("t");
    u.hash = "";
    const host = u.hostname.replace(/^www\./, "");
    const rule = ruleOfHost(rules, host);
    // A link no known site claims names an item of the generic site for its
    // host, known by its path and query.  One whose ending is a file's says it
    // is that file; any other doesn't say whether it is an item or a list.
    const named: Named =
      rule !== undefined
        ? rule.names(u)
        : {
            item: `${u.pathname}${u.search}`,
            ...(fileOfLink(u.href) === undefined ? { guessed: true as const } : {}),
          };
    return { u, host, site: rule?.site ?? genericKey(host), rule, named, fragment };
  };
  // A link as a report may carry it (reportLink.ts).
  const linkForReport = makeLinkForReport((link) => {
    const read = readLink(link);
    if ("_tag" in read) return undefined;
    const { u, site, rule, named } = read;
    if (rule === undefined) return { u };
    const own =
      named.share !== undefined ||
      named.list?.kind === "search" ||
      named.list?.mine === true ||
      (named.item !== undefined && rule.privateId?.(named.item, u) === true);
    if (own) return { u, ruled: true, private: true };
    return named.guessed === true || (named.item === undefined && named.list === undefined)
      ? { u, ruled: true }
      : {
          u,
          ruled: true,
          names: JSON.stringify([site, named.item, named.list?.kind, named.list?.id]),
          ...(named.item === undefined ? { list: true as const } : {}),
        };
  });
  // Whether a link names an account's own list, as Watch Later.
  const ownList = (link: string) => {
    const read = readLink(link);
    return !("_tag" in read) && read.named.list?.mine === true;
  };

  // Worked out once per link, since it depends on the link alone and the
  // core asks it of every task's link at each plan; emptied when full, so a
  // list of many links can't grow it without bound.
  const recognized = new Map<string, Recognized>();
  const recognize = (link: string): Recognized => {
    const known = recognized.get(link);
    if (known !== undefined) return known;
    if (recognized.size >= 10_000) recognized.clear();
    const r = recognizeOnce(link);
    recognized.set(link, r);
    return r;
  };
  // The lists a page of their site's called podcasts, by their keys, since
  // this core started; the latest, as many as `recognized` keeps.
  const podcasts = new Set<string>();
  const notePodcast = (link: string) => {
    const key = listKeyOf(link);
    if (key === undefined) return;
    if (podcasts.size >= 10_000) podcasts.delete(podcasts.values().next().value!);
    podcasts.add(`${key.site}\0${key.id}`);
  };
  const pageTypeOf = (list: ItemKey) =>
    podcasts.has(`${list.site}\0${list.id}`) ? "podcasts" : undefined;
  const typeOfList = (
    list: ItemKey,
    link: string,
    holders: ReadonlyArray<string>,
  ): string | undefined => {
    const typeOf = (l: string) => {
      const r = recognize(l);
      return r._tag === "link" ? r.libraryType : undefined;
    };
    // What a podcast's plain link doesn't say, a list of podcasts that
    // holds it or a page that showed it does.
    return (
      pageTypeOf(list) ??
      (holders.some((l) => typeOf(l) === "podcasts") ? "podcasts" : typeOf(link))
    );
  };
  const recognizeOnce = (link: string): Recognized => {
    const read = readLink(link);
    if ("_tag" in read) return read;
    const { u, host, site, rule, named } = read;
    // A subdomain's links, on a site whose subdomains are its own, are
    // typed as its rule's host's, as a Bandcamp artist's are.
    const libraryType =
      named.libraryType ??
      rule?.types?.[host] ??
      (rule?.subdomains === true
        ? rule.types?.[rule.hosts.find((h) => host.endsWith(`.${h}`)) ?? ""]
        : undefined);
    const shared = named.share?.list;
    const list: Extract<Recognized, { _tag: "link" }>["list"] =
      named.list === undefined
        ? shared === undefined
          ? undefined
          : { kind: shared, entryWord: entryWordFor(rule, shared) }
        : {
            kind: named.list.kind,
            entryWord: entryWordFor(rule, named.list.kind),
            ...(named.list.byName === true ? {} : { key: { site, id: named.list.id } }),
          };
    // A media fragment's start stays on the cleaned link, which a task
    // keeps as its input; it keys nothing.
    // Only a link naming an item starts somewhere in it.
    const names = list === undefined ? "item" : named.item === undefined ? "list" : "both";
    const fragment = names === "list" ? null : read.fragment;
    const kept = fragment !== null && timeMs(fragment.split(",")[0]) !== undefined;
    const start =
      names === "list"
        ? undefined
        : (linkStart(u, rule?.start) ?? (kept ? timeMs(fragment.split(",")[0]) : undefined));
    return {
      _tag: "link",
      cleaned: kept ? `${u.href}#t=${fragment}` : u.href,
      site,
      profileSite: rule?.profileHosts?.[host] === undefined ? site : host,
      names,
      ...(named.item === undefined || named.itemByName === true
        ? {}
        : { item: { site, id: named.item } }),
      ...(list === undefined ? {} : { list }),
      ...(libraryType === undefined ? {} : { libraryType }),
      ...(start === undefined ? {} : { start }),
      ...(rule === undefined && named.guessed === true ? { unclaimed: true as const } : {}),
      ...(named.guessed === true || (!namesSomething(named) && named !== NONE)
        ? { guessed: true as const }
        : {}),
      taken: named.browses !== true && downloaders.some((d) => d.claims(u.href) !== "no"),
    };
  };

  // The list a downloader's link for one names (a listing's header, a list
  // entry): the list the link names, or, where its site's rule names no list
  // there, the item it names, which turned out to have entries, as a generic
  // site's feed or a post with an embedded video does.  Absent when the link
  // says neither, as a clip's.  A list entry may name its list by a name,
  // such as a channel's handle; a header never does (`byName: false`), since
  // that would key one list twice: its listing names it by the site's id,
  // in its link or as the account it reports (`account`).
  const listKeyOf = (link: string, byName = true, account?: string): ItemKey | undefined => {
    const read = readLink(link);
    if ("_tag" in read) return undefined;
    const list = read.named.list;
    if (list?.forAccount !== undefined && account !== undefined)
      return { site: read.site, id: list.forAccount(account) };
    const named = list?.byName === true || (list === undefined && read.named.itemByName === true);
    if (named && !byName) return undefined;
    const id = list?.id ?? read.named.item;
    return id === undefined ? undefined : { site: read.site, id };
  };

  // What a link names, as its site's order of downloaders is kept by.
  const shapeOfLink = (link: string): Shape | undefined => {
    const read = readLink(link);
    return "_tag" in read ? undefined : shapeOf(read.named);
  };
  // Whether a link names an account's page, which its listing keys by the
  // account's own id (see docs/adr/0010-items-keyed-by-site-id.md).
  const ofAnAccount = (link: string) => {
    const read = readLink(link);
    return !("_tag" in read) && read.named.list?.forAccount !== undefined;
  };
  // The item a downloader's link names, as its offer's or an item entry's,
  // or, where the link names it only by a name the site lets change, the
  // site's own id the downloader reports beside it (`Offer.siteId`), so a
  // renamed SoundCloud track stays one item.
  const itemKeyOf = (link: string, siteId?: string): ItemKey | undefined => {
    const r = recognize(link);
    if (r._tag !== "link") return undefined;
    if (r.item !== undefined || siteId === undefined) return r.item;
    const read = readLink(link);
    return !("_tag" in read) && read.named.itemByName === true
      ? { site: read.site, id: siteId }
      : undefined;
  };
  // The failure a refused link ends its step with, naming its site.
  const refusedAt = (link: string) => {
    const r = recognize(link);
    return {
      _tag: "failed",
      failure: { code: "site_refused", params: { site: r._tag === "link" ? r.site : "" } },
    } as const;
  };
  // The sites with a rule of their own that take a sign-in, most popular
  // first (`popularSites`), then the rest by name.
  const rank = (site: string) => {
    const i = popularSites.findIndex((p) => siteOfHost(p.host) === site);
    return i < 0 ? popularSites.length : i;
  };
  const signInSites = rules
    .filter((r) => r.signIn !== false)
    .toSorted((a, b) => rank(a.site) - rank(b.site) || a.name.localeCompare(b.name, "en"))
    .map((r) => r.site);
  return {
    signInSites,
    known: rules.filter((r) => r.home !== false).map((r) => r.site),
    names: rules.flatMap((r): ReadonlyArray<SiteName> => [
      {
        site: r.site,
        name: r.name,
        ...(r.home === false ? {} : { home: homeOf(r.site) }),
      },
      ...Object.entries(r.profileHosts ?? {}).map(([host, name]) => ({
        site: host,
        name,
        home: `https://${host}/`,
      })),
    ]),
    popular: popularSites.map((p): Required<SiteName> => {
      const site = siteOfHost(p.host);
      return { site, name: ruleOf(site)?.name ?? p.name, home: homeOf(site) };
    }),
    downloaders,
    siteOfHost,
    keyOf,
    readLink,
    recognize,
    pageTypeOf,
    typeOfList,
    notePodcast,
    linkForReport,
    shapeOf: shapeOfLink,
    listKeyOf,
    ofAnAccount,
    ownList,
    itemKeyOf,
    refusedAt,
    sponsorBlockCovers,
    sponsorBlockOf,
    lyricsOf,
    pacingOf,
    thumbnailRuleOf,
    signInRuleOf,
    takesSignIn,
    siteProofOf,
    hostsOf,
    ruled: (site: string): boolean => ruleOf(site) !== undefined,
    entryWordOf: (site: string, kind?: ListKind, tab?: Tab) =>
      entryWordFor(ruleOf(site), kind, tab),
    listsPreview: (site: string, kind: string | undefined, length: number | undefined) =>
      kind === "search" && length !== undefined && ruleOf(site)?.previewLength === length,
    searches,
    linkOf: (input: InputLike): string | undefined => {
      if (input._tag === "link") return String(input.url ?? "");
      const x = input._tag === "search" ? searches.find((q) => q.key === input.on) : undefined;
      return x === undefined
        ? undefined
        : `${x.page}?${new URLSearchParams({ [x.param]: String(input.words ?? "") })}`;
    },
    wordsOf: (link: string): string | undefined => {
      const u = link.includes("?") ? URL.parse(link) : null;
      if (u === null) return undefined;
      const path = `/${segments(u).join("/")}`;
      // Any host of the search's site, such as its phone one.
      const x = searchPages.find(
        (p) =>
          p.paths.includes(path) &&
          p.rule !== undefined &&
          ruleOfHost(rules, u.hostname.replace(/^www\./, "")) === p.rule,
      );
      const words = x && u.searchParams.get(x.param);
      return words?.trim() ? words : undefined;
    },
    embeddedFrom: (pasted: string, media: string) => {
      const p = recognize(pasted);
      const m = recognize(media);
      if (p._tag !== "link" || m._tag !== "link" || p.site === m.site) return undefined;
      const host = new URL(p.cleaned).hostname.replace(/^www\./, "");
      const hosts = hostsOf(m.site);
      if (hosts.some((h) => host === h || host.endsWith(`.${h}`))) return undefined;
      return {
        site: m.site,
        host: hosts[0]!,
        entryWord: entryWordFor(ruleOf(m.site), undefined),
        page: host,
      };
    },
    homeOf,
    signInPageOf,
    otherAccountOf,
    sessionCookiesOf,
    namedId,
  };
};
// The sites Explore's Home offers a person past the ones they download
// from, in this order, which also leads the Sign-ins list: the sites people
// most often go to for what Arroxy downloads.  Kept by a host each and keyed as a link at it is, so a site
// that gains a rule keeps its place under its rule's key and name.
// `name` words a site that has no rule yet, whose generic name would be
// its host.
const popularSites: ReadonlyArray<{ readonly host: string; readonly name: string }> = [
  { host: "youtube.com", name: "YouTube" },
  { host: "tiktok.com", name: "TikTok" },
  { host: "instagram.com", name: "Instagram" },
  { host: "x.com", name: "X" },
  { host: "reddit.com", name: "Reddit" },
  { host: "soundcloud.com", name: "SoundCloud" },
  { host: "bandcamp.com", name: "Bandcamp" },
  { host: "vimeo.com", name: "Vimeo" },
];
/** A site as the schema serves it; `home` absent for a key no person visits. */
export interface SiteName {
  readonly site: string;
  readonly name: string;
  readonly home?: string;
}

// A site's name for people, by every rule this build has, not one
// core's `SiteRules`, so the core's English needs no core to word a
// message; a user's core never keys a site "fixture" but for a
// single-label host of that name.  The generic site, which has no
// rule, is known by its host (`hostOfKey`), which is its name.
export const siteName = (site: string): string =>
  everyRule.find((r) => r.site === site)?.name ?? hostOfKey(site);

const READER = Symbol("site rules' reader");
// The rules one core goes by: every rule this build ships, and the
// fixture site's, with its downloader, only in a dev or test core
// (`--fixture-site`), so no user's core has a test site.  Every answer
// about a site, by link, host or key, comes from these rules, so a core
// without the fixture site reads its links and its key as any other host's.
export interface SiteRules {
  // The sites that take a sign-in, most popular first (the order of `popular`,
  // then the rest by name): the order every list of sign-ins shows.
  readonly signInSites: ReadonlyArray<string>;
  /** The sites a rule names whose links a person may give: no service asked about their items. */
  readonly known: ReadonlyArray<string>;
  // Each of these rules' sites by its name for people, with the page a
  // client opens to visit it, as the core serves them.
  readonly names: ReadonlyArray<SiteName>;
  // The sites Explore's Home offers past the ones a person downloads from,
  // in order, each keyed as a link at its host is, with its name and home.
  readonly popular: ReadonlyArray<Required<SiteName>>;
  readonly recognize: (link: string) => Recognized;
  // The library type a page of the site's gave a list, known only until
  // this core stops; nothing where none did.
  readonly pageTypeOf: (list: ItemKey) => string | undefined;
  // The library type the site gives a list, by the link it was added by,
  // the links of the lists that hold it (`holders`) and what the site's
  // pages said of it; nothing where it gives none.
  readonly typeOfList: (
    list: ItemKey,
    link: string,
    holders: ReadonlyArray<string>,
  ) => string | undefined;
  // A link as a report may carry it, once the person said yes: the shortest
  // that names the same thing on a site with a rule, elsewhere a title's
  // page, and the site alone when in doubt.  Nothing for a link
  // that isn't a public site's.
  readonly linkForReport: (link: string) => string | undefined;
  // What a link names, as the order of its site's downloaders is kept by
  // (`orders.ts`); nothing for a link Sites can't read.
  readonly shapeOf: (link: string) => Shape | undefined;
  readonly listKeyOf: (link: string, byName?: boolean, account?: string) => ItemKey | undefined;
  // The item an offer's link names, by its `siteId` too where the site lets
  // the link's name for it change.
  readonly itemKeyOf: (link: string, siteId?: string) => ItemKey | undefined;
  readonly hostsOf: (site: string) => ReadonlyArray<string>;
  // Whether a site key is one a rule names, not a host no rule knows.
  readonly ruled: (site: string) => boolean;
  // What the site calls its lists' entries, given a list's kind and, for a
  // channel's tab, which one.
  readonly entryWordOf: (site: string, kind?: ListKind, tab?: Tab) => EntryWord;
  // Whether a list of `kind` at the site, listing an item at `length` (ms),
  // says it has only a preview of it.
  readonly listsPreview: (
    site: string,
    kind: string | undefined,
    length: number | undefined,
  ) => boolean;
  // The searches the rules' sites offer, in the rules' order.
  readonly searches: ReadonlyArray<SearchRule>;
  // The link of the page an input names: a link's own, or its search's for a
  // search; nothing for a file, a result or a key no search has.
  readonly linkOf: (input: InputLike) => string | undefined;
  // The words a search's link searches for; nothing for any other link.
  readonly wordsOf: (link: string) => string | undefined;
  // Where a pasted link's media came from when another site serves it, as
  // a page's embedded video is: that site, its host as a person reads it
  // and what it calls its media, and the page's own host (`page`).  Nothing where the media's own link is at
  // the pasted link's site, or where the pasted host is one of the media's
  // site's or under one, as a site's own short link is (`on.soundcloud.com`,
  // `v.redd.it`).
  readonly embeddedFrom: (
    pasted: string,
    media: string,
  ) =>
    | {
        readonly site: string;
        readonly host: string;
        readonly entryWord: EntryWord;
        readonly page: string;
      }
    | undefined;
  // The site key a typed key names, or nothing for a mistyped one.
  readonly keyOf: (key: string) => string | undefined;
  readonly signInPageOf: (site: string, access?: boolean) => string;
  readonly otherAccountOf: (
    site: string,
  ) => { readonly account: string; readonly clear: ReadonlyArray<string> } | undefined;
  readonly sessionCookiesOf: (site: string) => ReadonlyArray<string>;
  readonly takesSignIn: (site: string) => boolean;
  readonly namedId: (item: ItemKey) => string;
  readonly sponsorBlockCovers: (site: string) => boolean;
  // Sites' own reads, which only it makes.
  readonly [READER]: ReturnType<typeof readerOf>;
}
// A site as a person names it, by its key, a host, a link or its name for
// people, with the site's hosts: a link is read as `recognize` reads it, so
// an embed's page is its site; anything else as a typed key (`keyOf`), else
// as a rule's name, case aside, as messages and clients show it ("Ember
// Quay").  Nothing for a word that names no site.
export const siteOfWord = (
  rules: SiteRules,
  word: string,
): { readonly site: string; readonly hosts: ReadonlyArray<string> } | undefined => {
  const w = word.trim();
  const named = () =>
    rules.names.find((n) => rules.ruled(n.site) && n.name.toLowerCase() === w.toLowerCase())?.site;
  const site = /^[a-z][a-z0-9+.-]*:\/\//i.test(w)
    ? ((r) => (r._tag === "link" ? r.site : undefined))(rules.recognize(w))
    : (rules.keyOf(w) ?? named());
  return site === undefined ? undefined : { site, hosts: rules.hostsOf(site) };
};
// The site a person's word names where it is the profile of its links that is
// meant: as `siteOfWord`, but for a host with a line of its own
// (`SiteRule.profileHosts`), which its host, a link at it or its name names.
export const profileSiteOfWord = (
  rules: SiteRules,
  word: string,
): { readonly site: string; readonly hosts: ReadonlyArray<string> } | undefined => {
  const w = word.trim();
  const own = rules.names.find(
    (n) =>
      !rules.ruled(n.site) &&
      [n.site, n.name.toLowerCase()].includes(w.toLowerCase().replace(/^www\./, "")),
  )?.site;
  const r =
    own === undefined && /^[a-z][a-z0-9+.-]*:\/\//i.test(w) ? rules.recognize(w) : undefined;
  const site = own ?? (r?._tag === "link" ? r.profileSite : undefined);
  return site === undefined ? siteOfWord(rules, word) : { site, hosts: rules.hostsOf(site) };
};
// The key of the site a filter's word names (`siteOfWord`); a word that
// names none may be a generic site's host of one label, as messages name it
// (`genericKey`).
export const siteKeyOfWord = (rules: SiteRules, word: string): string =>
  siteOfWord(rules, word)?.site ?? genericKey(word.trim().toLowerCase());
// The site keys a site filter's words pick: each word as typed, and the
// site it names (`siteKeyOfWord`), so every record type's site filter takes
// a key, a host, a link or a name alike.
export const siteKeysOf = (rules: SiteRules, words: ReadonlyArray<string>): ReadonlySet<string> =>
  new Set(words.flatMap((w) => [w, siteKeyOfWord(rules, w)]));
export const siteRules = (o: { readonly fixture: boolean }): SiteRules => {
  const r = readerOf(o);
  return {
    signInSites: r.signInSites,
    known: r.known,
    names: r.names,
    popular: r.popular,
    recognize: r.recognize,
    pageTypeOf: r.pageTypeOf,
    typeOfList: r.typeOfList,
    linkForReport: r.linkForReport,
    shapeOf: r.shapeOf,
    listKeyOf: r.listKeyOf,
    itemKeyOf: r.itemKeyOf,
    hostsOf: r.hostsOf,
    ruled: r.ruled,
    entryWordOf: r.entryWordOf,
    listsPreview: r.listsPreview,
    searches: r.searches,
    linkOf: r.linkOf,
    wordsOf: r.wordsOf,
    embeddedFrom: r.embeddedFrom,
    keyOf: r.keyOf,
    signInPageOf: r.signInPageOf,
    otherAccountOf: r.otherAccountOf,
    sessionCookiesOf: r.sessionCookiesOf,
    takesSignIn: r.takesSignIn,
    namedId: r.namedId,
    sponsorBlockCovers: r.sponsorBlockCovers,
    [READER]: r,
  };
};

// ---- Probes and fetches.

// What a probe learned: the item, or for a list (`offer.list` set) the
// list, keyed by the item the probe was asked for, else as `recognize`
// names it from the offer's own link.
// An offer as Sites hands it on: the downloader's, with what only Sites
// knows: whether the item needed a sign-in (see `Who`), and, of an item with
// no part at all, the failure of a downloader whose turn came before this one
// and which the system wouldn't run: it may have read what this one didn't.
export type SiteOffer = Offer & {
  readonly signInNeeded?: true;
  readonly toolRefused?: Failed;
};
export interface Probed {
  readonly item: ItemKey;
  readonly offer: SiteOffer;
  // Kept unread by Tasks and handed back to the fetch.
  readonly fetchData: FetchData;
}
export interface FetchData {
  readonly downloader: string;
  readonly version: string; // of Sites' own envelope
  readonly tool?: string; // the main tool's version that made the data
  readonly route: string; // the route it was made on
  // The link that route was picked for, where it isn't `link`: with a host
  // sent around the computer's proxy the two may take different routes.
  readonly asked?: string;
  readonly staleAt?: string;
  // Who the probe went out as, which says who a fetch from this data does
  // (`fetchWho`), and the key the task keeps the item's identity by (`Who`):
  // the probe's own, or, for an offer a listing gave, its item's.
  readonly identity: Identity["_tag"];
  // The site whose sign-in the probe went out with, signed in: the page's or
  // the list's that gave the item.  Absent in data an older core made.
  readonly signedInAt?: string;
  readonly who: string;
  readonly link: string; // the item's own link, which the manifest may refuse
  readonly data: Json;
}

// A probe's request to walk the link's list, if it is one (ARCHITECTURE.md,
// Lists): the downloader lists it into these handlers as it pages through
// it, and they decide from each batch whether it goes on.  Absent, a probe
// gets the link's item alone, or a list link's own offer with nothing
// listed.
//
// The handlers are the core's: a defect in one ends the step as the core's
// failure, never as the downloader's error, so it is never retried as one.
// A batch may come again after a restarted attempt, or after a downloader
// that found the cursor's row moved listed from the top again; nothing
// here drops it.
export interface SitesWalk {
  // The engine filters asked for; the downloader applies at the site those
  // it can, which each batch names.
  readonly filters: ReadonlyArray<Filter>;
  // A batch's cursor from an earlier walk of this list, to list on right
  // after that batch's last row.
  readonly cursor?: Json;
  // The language its add was made in and the device it came from, which its
  // titles follow (`SitesSettings.titleLanguage`).
  readonly language?: string;
  readonly device?: string;
  // Once, before any rows: the list's key, from its header's own link.
  readonly list: (list: ItemKey, header: ListHeader) => Effect.Effect<void>;
  // Each batch in listing order, with the cursor right after its last row,
  // and the fields of `filters` the downloader applied at the site, which
  // the rows already meet.  A row whose link names nothing a key can be
  // made of is left out and counted in `unrecognized`, so a batch may come
  // empty, with its cursor.  `enough` stops the listing, and the probe ends
  // at once.  `last`: no row follows the batch, as `ProbeReport.entries`
  // says, so the listing reaches the list's end whatever the answer.
  readonly entries: (
    rows: ReadonlyArray<WalkRow>,
    cursor: Json,
    appliedAtSite: ReadonlyArray<Filter["field"]>,
    unrecognized: number,
    last?: boolean,
  ) => Effect.Effect<"more" | "enough">;
}
// One listed row with what it leads to recognized, the link its own task or
// walk goes to, and, where the listing gave the item's whole offer, what an
// entry probe would have learned (kept as a fresh offer too); but an offer
// the site's video downloader takes over is only kept, and the row gives
// the part kinds it holds (`holds`).
export interface WalkRow extends ListedRow {
  readonly link: string;
  readonly probed?: Probed;
}

// SponsorBlock's segments, in ms, as Sites gets them for a video.  `none`
// says why there are none: SponsorBlock has none for it yet, or couldn't be
// reached within `SEGMENTS_WAIT`; either way the video is delivered uncut.
export interface SkipSegment {
  readonly start: number;
  readonly end: number;
  readonly category: string;
}
export interface Segments {
  readonly segments: ReadonlyArray<SkipSegment>;
  readonly none?: "none_yet" | "unreachable";
}

const VERSION = "4"; // of the fetch data's envelope
// How long a segments step waits out an outage before it ends with none.
const SEGMENTS_WAIT = 15 * 60 * 1_000_000;
// The same of a lyrics step a song's download waits on: a song without its
// words is still the song, and a click asks for them later.
const LYRICS_WAIT = 2 * 60 * 1_000_000;
// Holds of a step given up on after such a wait (`upTo`): those that last past
// it, and those that say nothing of whether it would be answered.
const HELD_LONG: ReadonlySet<Hold["code"]> = new Set([
  "quota",
  "allowance",
  "sign_in",
  "account_check",
]);
const HELD_HERE: ReadonlySet<Hold["code"]> = new Set([
  "slot",
  "pacing",
  "tool_setup",
  "folder_offline",
  "folder_full",
]);
// How late a step given up on may be offered after its wait for that wait to
// count: later, it was paused or the computer slept, so it starts another.
const OFFERED_LATE = 60 * 1_000_000;
const COOLDOWN = 15 * 60 * 1_000_000; // when a site says slow down but not for how long
// How many different links to files a site refuses in a row before it is taken
// to refuse this network, not each link.
const FILES_REFUSED = 3;
// The longest wait a site may ask for.
const LONGEST_WAIT = 30 * 24 * 60 * 60 * 1_000_000;
// The wait a site asks for in milliseconds, whole, or `undefined` for one no
// site means, such as a date written out in digits where seconds go.
const waitAsked = (ms: number | undefined): Micros | undefined =>
  ms === undefined || !(ms * 1000 <= LONGEST_WAIT) ? undefined : Math.ceil(ms * 1000);
// How long until an item served later is asked for again, when the site gives
// no time or one that has passed.
const NOT_YET = 15 * 60 * 1_000_000;
const ACCOUNT_CHECK = 60 * 60 * 1_000_000; // until a held account is tried again unasked
// How long a step's retries outlive its last backoff when nothing ends
// them, as when its task is paused or its end came while no daemon ran: a
// step quiet that long starts its ladder over.
const FORGET = 24 * 60 * 60 * 1_000_000;
// The same for failures that count (`Failing.counted`): longer than a
// computer is off over a weekend, so a download that keeps failing gives up
// there too.
const FORGET_FAILING = 7 * FORGET;
// What fresh offers may hold at once, in characters of their JSON: a
// YouTube video's yt-dlp data is a few hundred kB, a post's a few.  Past it
// the oldest go, and their items are probed again.
const FRESH_BUDGET = 64 * 1024 * 1024;
// How long a fresh offer answers another probe, whatever its downloader
// says of its links' expiry: a post or video may change at its site, which
// only a new probe sees.
const FRESH_FOR = 60 * 60 * 1_000_000;
// Each downloader's main tool, whose version its fetch data records.
const mainTool = (d: Downloader): ToolName | undefined => d.tools.probe[0];

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const constant = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });

// Event keys Sites' holds wake on.  A cooldown and a backoff are bound to
// their route, so they also wake on the route setting changing.
/** Wakes what waits for a drive to take what a fetch left in this work folder (`savingIn`). */
export const savedKey = (folder: string) => `saved:${path.basename(folder)}`;
// How many of the downloads in line at a site its record names.
const IN_LINE_SHOWN = 100;
// Every hold a probe or fetch answers wakes on it too, so a step held at a
// site a newer manifest refuses is offered again and meets its refusal.
const REFUSALS_KEY = "refusals";
const wakesOnRefusal = <E extends { readonly _tag: string }>(e: E): E =>
  e._tag === "hold" && "hold" in e && !(e.hold as Hold).keys.includes(REFUSALS_KEY)
    ? ({ ...e, hold: { ...(e.hold as Hold), keys: [...(e.hold as Hold).keys, REFUSALS_KEY] } } as E)
    : e;

// How a downloader step ends beyond `Ended`: its data went stale or its
// offer changed, so the task probes again (ARCHITECTURE.md, Engines, "The
// resolver inside Sites").
export type SiteEnded<A> = Ended<A> | { readonly _tag: "reprobe" };

/**
 * How a step of a person's own link to one file ends beyond that, once bytes
 * of the file are here: the link leads to it no more (`stopped`), or the fetch
 * may not go on from what is here (`start_over`).
 */
export type OwnEnded<A> = (SiteEnded<A> | OwnEnd) & {
  // The fetch had finished, and its drive lost what it wrote.
  // How the system or Arroxy told of it.
  readonly lost?: string;
  // Of a fetch that waits or failed, the format it won't get past: its site
  // refused it with fresh links too, it ended the same way `STUCK_AFTER` times
  // in a row, or nothing more is tried.  Never for what its drive or folder
  // met, or a request that got no answer, which say nothing of the format.
  readonly stuck?: string;
  // Of a fetch that didn't finish, the files it got whole all the same.
  readonly got?: ReadonlyArray<Fetched>;
};
type OwnEnd =
  | { readonly _tag: "stopped" }
  | { readonly _tag: "start_over"; readonly why: Exclude<Continues, "yes"> };
// What `folderFailure` ends a step with.
const folderFailures: ReadonlySet<string> = new Set<ReturnType<typeof folderFailure>["code"]>([
  "file_too_big",
  "pick_folder",
  "folder_never_shared",
  "folder_not_shared",
]);
// The failures in a row that say it is the format: some 35 seconds.
const STUCK_AFTER = 3;
/** What looking a link up again says: its file now, and whether it continues. */
export type LookedAgain = Probed & { readonly continues: Continues };

/** A download's own speed limit, as its fetch follows it while it runs. */
export interface OwnLimit {
  /** Read as its call begins, and again once Sites is told that it changed. */
  readonly now: Effect.Effect<number | undefined>;
  /** Run once what `limitedLater` says of the running call may have changed. */
  readonly told: Effect.Effect<void>;
}

// `ended` when the step finished at once, as a link no downloader takes does.
export type Started =
  | { readonly _tag: "started" }
  | { readonly _tag: "hold"; readonly hold: Hold }
  | { readonly _tag: "ended" };

// What Sites reads of the core's settings, each read at an attempt's start,
// so a change applies from each step's next attempt.
export interface SitesSettings {
  // The route a request to `link` goes out on (settings.ts, `routeTo`).
  readonly routeTo: (link: string) => Effect.Effect<Route, unknown>;
  // A person's own limits of every site without a rule (`otherSitesChanged`).
  readonly otherSites: Effect.Effect<OwnLimits, unknown>;
  readonly connections: Effect.Effect<number | undefined, unknown>; // unset: each tool's own
  readonly giveUpAfter: Effect.Effect<GiveUpAfter, unknown>; // what the user set, else what it ships as
  // The language titles are asked in for a person at `device`, whose language is `asked`.
  readonly titleLanguage: (
    asked: string | undefined,
    device: string | undefined,
  ) => Effect.Effect<string, unknown>;
  // The user's own key for a site (`site_key.<site>`), never served or logged;
  // unset, the downloader's shared one.
  readonly siteKey: (site: string) => Effect.Effect<string | undefined, unknown>;
}

// The kind of request a step makes, which a cooldown may narrow to: a
// probe, the media's fetch, subtitles (an extra's, or a subtitles-only
// task's download), a thumbnail, SponsorBlock's segments, a song's lyrics or
// a page read.
export type Request =
  | "probe"
  | "fetch"
  | "subtitles"
  | "thumbnail"
  | "segments"
  | "lyrics"
  | "page";
// The slot a step's request takes: a probe, a service's answer and an
// extra (a thumbnail or subtitles beside the task's main output) take a
// look-up's slot and no share of the speed limit; the main output's fetch,
// a subtitles-only task's subtitles included, and a page read take a
// download's (ARCHITECTURE.md, Waits, "Each resource has slots of its own").
export const resourceOf = (request: Request, role: "main" | "extra"): Resource =>
  request === "probe" || request === "segments" || request === "lyrics" || role === "extra"
    ? "probe"
    : "network";
// What one attempt goes out as, which the gate's state is keyed by.
interface Attempt {
  readonly site: string;
  readonly route: string; // its key
  readonly identity: Identity["_tag"];
  readonly request: Request;
}
// What one attempt runs: a downloader's call, or a request Sites makes
// itself, as SponsorBlock's, on the attempt's route.
interface Runner<A> {
  readonly engine: string;
  readonly tools: ReadonlyArray<ToolName>;
  readonly better?: ReadonlyArray<ToolName>; // `Declared.tools.fetchBetter`
  readonly siteProofs: boolean; // its attempts may ask for one (`Run.siteProof`)
  readonly routes: ReadonlyArray<RouteKind>;
  readonly attempt: (
    run: Run,
    r: ProbeReport,
    route: Route,
    identity: Identity,
    // Sites' own requests in this attempt go as this browser.
    browser: Browser,
    credential: Credential | undefined, // signed in, with which sign-in
    // Run once it is through with the site for good, though it goes on: gives
    // back what it holds of the site's and the network's.
    offSite: Effect.Effect<void>,
  ) => Effect.Effect<A, DownloaderError, Scope.Scope | Spawner | FileSystem.FileSystem>;
}
// A work folder whose drive won't let what a stopped fetch left be made safe
// to go on from: tried again later, as the drive may answer then, but where
// the OS refuses the file, which no wait changes.
const unsafe = (e: unknown): DownloaderError => ({
  _tag: "engine_error",
  ...(refusedByOs(e)
    ? { code: "write_refused", class: { _tag: "final" }, raw: String(e) }
    : {
        code: "write",
        class: { _tag: "backoff" },
        raw: e instanceof Error ? String(e) : codeOf(e),
      }),
});
// Whether an error is the drive's, the core's own or as the adapters name
// it, which says nothing of the site.
const ofDrive = (e: DownloaderError): boolean =>
  e._tag === "engine_error" &&
  ["no_space", "write", "write_refused", "file_too_big"].includes(e.code);
// Whether a fetch failed at its site or the network, as a refusal, a limit
// or a cut connection, never at writing: an error the adapter didn't know
// may be the drive's.
const failedAtSite = (e: DownloaderError): boolean =>
  e._tag === "engine_error" &&
  !ofDrive(e) &&
  (e.class._tag !== "downloader" || e.class.why !== "unreadable");
const linkRefused: DownloaderError = {
  _tag: "engine_error",
  code: "media_url_refused",
  class: { _tag: "reprobe" },
};
// What an error says of a person's own link that led to a file (`OwnEnded`),
// or undefined for one met as any other: a wait, the site's own word that it
// wants a sign-in, or what may be the drive's.  `looking`: a look-up's, whose
// downloader writes nothing.
const ownEndOf = (e: DownloaderError, looking: boolean): OwnEnd | undefined => {
  if (e._tag === "gone") return { _tag: "stopped" };
  if (e._tag !== "engine_error" || e.code === "site_refused") return undefined;
  switch (e.class._tag) {
    case "start_over":
      return {
        _tag: "start_over",
        why: e.code === "another_file" ? "another" : e.code === "not_noted" ? "unnoted" : "cannot",
      };
    case "reprobe":
      return { _tag: "stopped" };
    // A bare 403, which of a link that worked is far more often its end than
    // a site refusing this network.
    case "cooldown":
      return e.class.blocked === true ? { _tag: "stopped" } : undefined;
    case "final":
      return looking ? { _tag: "stopped" } : undefined;
    case "downloader":
      switch (e.class.why) {
        case "allowance":
        case "too_many":
        case "too_slow":
          return undefined;
        // It broke, or may have: nothing the site said of the link.
        case "unreadable":
          return undefined;
        default:
          return { _tag: "stopped" };
      }
    default:
      return undefined;
  }
};
const isBare = (e: DownloaderError): boolean =>
  e._tag === "engine_error" && e.class._tag === "cooldown" && e.class.blocked === true;
const isOwnEnd = (v: object): v is OwnEnd =>
  "_tag" in v && (v._tag === "stopped" || v._tag === "start_over");
const endedOwn = (v: unknown): boolean => typeof v === "object" && v !== null && isOwnEnd(v);
const runnerOf = <A>(
  d: Downloader,
  call: "probe" | "fetch",
  attempt: (
    inst: Instance,
    run: Run,
    r: ProbeReport,
    route: Route,
    identity: Identity,
    credential: Credential | undefined,
    offSite: Effect.Effect<void>,
  ) => Effect.Effect<A, DownloaderError, Scope.Scope>,
): Runner<A> => ({
  engine: d.id,
  tools: d.tools[call],
  better: call === "fetch" ? (d.tools.fetchBetter ?? []) : [],
  siteProofs: d.siteProofs === true,
  routes: d.routes,
  attempt: (run, r, route, identity, _browser, credential, offSite) =>
    Effect.flatMap(d.open({ identity, route: toolsRoute(route) }), (inst) =>
      attempt(inst, run, r, route, identity, credential, offSite),
    ),
});

// A look at whether a link's file goes on from what is kept has the tools that would.
const lookerOf = <A>(d: Downloader, attempt: Parameters<typeof runnerOf<A>>[2]): Runner<A> => ({
  ...runnerOf(d, "probe", attempt),
  better: d.tools.fetchBetter ?? [],
});

// ---- A probe's ceilings.
//
// One downloader's probe is stopped, its scope closed with every process it
// started, when it has made more than PROBE_REQUESTS requests, a listing
// PROBE_REQUESTS_PER_ROW more for each row it has listed or reached
// (`ProbeReport.requests`), answering `too_many`; or when it has reported
// nothing for PROBE_SILENCE beyond the spacing it was told to keep between
// its requests, answering `too_slow`.  The time the core takes to take a
// report, such as a walk's batch, or to answer a site-proof ask is never
// the probe's silence, nor is a wait the tool announced
// (`ProbeReport.waiting`), such as gallery-dl's until a rate limit resets,
// which it then goes on from: ended there, a walk resumed later reads its
// rows before the cursor again and meets the same limit at the same place.
// But a probe that announces more than PROBE_WAITS of them in a row, longer
// than the spacing it keeps between requests, with no row listed or progress
// made between, is stopped as silent too
// (`too_slow`): gallery-dl's Facebook photo set waits a minute, announced,
// for each photo whose file it can't find, and without end otherwise.
// Why these numbers: the costliest item probe measured made 14 requests
// (Instagram's highlights), and a runaway about 270 (yt-dlp on a Reddit
// gallery post, signed in); a TikTok profile through gallery-dl costs 16
// requests a post, which a list's allowance must pass.  Silence rather
// than total time, since a tool's requests at Instagram are 18 s apart signed
// out and 24 s signed in, more where a person set a longer pause, so any
// honest total would be too long to catch a hang.  All four
// are starting values.
// A fetch has neither: a download is thousands of requests by nature, and
// a tool's own pass after one, such as yt-dlp's fixup of a large file,
// runs silent for minutes.
// Both are the downloader's answers (`too_many`, `too_slow`), which back off
// as a broken connection does, never final, so a stall on a dead route keeps
// backing off.
// Long before that, a probe silent for PROBE_QUIET beyond its spacing and
// any wait it announced is quiet (`quiet`, since its last report or its
// start) until it reports again or ends: a stalled listing, not a slow
// site, since a slow site still reports and a paced one is quiet only past
// its spacing.  Why 20 s: yt-dlp gives up on a request that gets no answer
// for that long, so a probe silent past it is waiting on a site that has
// stopped answering, which a person waiting on it is told.  A starting value.
const PROBE_REQUESTS = 40;
const PROBE_REQUESTS_PER_ROW = 20;
const PROBE_SILENCE: Micros = 2 * 60 * 1_000_000;
const PROBE_QUIET: Micros = 20 * 1_000_000;
const PROBE_WAITS = 5;
const ceilingHit = (why: "too_many" | "too_slow"): DownloaderError => ({
  _tag: "engine_error",
  code: why,
  class: { _tag: "downloader", why },
});
// When a probe goes quiet and when it reports again: `set` takes since when
// it is quiet (`undefined`, no longer), in the same synchronous turn as the
// watcher's own record of it, so no order of fibers leaves the two apart;
// `changed` then tells.
interface Quiet {
  readonly set: (since: Micros | undefined) => void;
  readonly changed: Effect.Effect<void>;
}
const unheard: Quiet = { set: () => {}, changed: Effect.void };
// Runs `probe` with `run` and `report` watched for the ceilings, telling
// `quiet` when the probe goes quiet and when it reports again.
const ceilinged = <A, R>(
  run: Run,
  report: ProbeReport,
  probe: (run: Run, report: ProbeReport) => Effect.Effect<A, DownloaderError, R>,
  quiet: Quiet = unheard,
): Effect.Effect<A, DownloaderError, R> =>
  Effect.gen(function* () {
    const spacing = ((yield* run.spacing.get) ?? 0) * 1000;
    const spacingMs = spacing / 1000;
    const hit = yield* Deferred.make<never, DownloaderError>();
    // The last report's time, and when silence starts counting unless the
    // probe reports again: past its spacing and any wait it announced.
    let heard = yield* now;
    let calm = heard + spacing;
    let quietSince: Micros | undefined;
    let taking = 0; // reports and asks the core is still taking
    // Wakes the watcher once a report is taken, since the probe may go
    // quiet sooner than the watcher's next wake.
    let poke = yield* Deferred.make<void>();
    let rows = 0;
    let waits = 0; // announced waits in a row, with no row or progress between
    let done = 0;
    const taken = <B>(e: Effect.Effect<B>, wait: Micros = 0) =>
      Effect.suspend(() => {
        taking++;
        if (quietSince === undefined) return e;
        quietSince = undefined;
        quiet.set(undefined);
        return Effect.andThen(quiet.changed, e);
      }).pipe(
        Effect.ensuring(
          Effect.flatMap(now, (t) => {
            taking--;
            heard = t;
            calm = Math.max(calm, t + wait + spacing);
            return Deferred.succeed(poke, undefined);
          }),
        ),
      );
    const watched: ProbeReport = {
      progress: (p) =>
        taken(
          Effect.suspend(() => {
            if ((p.done ?? 0) > done) waits = 0;
            done = Math.max(done, p.done ?? 0);
            return report.progress(p);
          }),
        ),
      notice: (n) => taken(report.notice(n)),
      strategy: (s) => taken(report.strategy(s)),
      list: (h) => taken(report.list(h)),
      entries: (es, cursor, last) =>
        taken(
          Effect.suspend(() => {
            rows += es.length;
            if (es.length > 0) waits = 0;
            return report.entries(es, cursor, last);
          }),
        ),
      requests: (n, reached) =>
        taken(
          Effect.suspend(() =>
            n > PROBE_REQUESTS + PROBE_REQUESTS_PER_ROW * Math.max(rows, reached ?? 0)
              ? Effect.asVoid(Deferred.fail(hit, ceilingHit("too_many")))
              : report.requests(n, reached),
          ),
        ),
      waiting: (ms) =>
        taken(
          Effect.suspend(() =>
            // The tool's own sleep between requests, the spacing it was told to
            // keep, is no wait it announces for the site.
            ms > spacingMs + 1 && ++waits > PROBE_WAITS
              ? Effect.asVoid(Deferred.fail(hit, ceilingHit("too_slow")))
              : report.waiting(ms),
          ),
          ms * 1000,
        ),
    };
    const ask = run.siteProof;
    const asked: Run = ask === undefined ? run : { ...run, siteProof: (b) => taken(ask(b)) };
    // Wakes as the probe would go quiet and as the silence would end, and
    // again while the core takes a report.
    const silence = Effect.gen(function* () {
      for (;;) {
        // Made before the state is read, so a report taken meanwhile wakes it.
        poke = yield* Deferred.make<void>();
        const t = yield* now;
        const due = calm + PROBE_SILENCE;
        if (taking === 0 && t >= due) return yield* Effect.fail(ceilingHit("too_slow"));
        if (taking === 0 && quietSince === undefined && t >= calm + PROBE_QUIET) {
          quietSince = heard;
          quiet.set(heard);
          yield* quiet.changed;
        }
        const next = taking > 0 ? Infinity : quietSince === undefined ? calm + PROBE_QUIET : due;
        yield* Effect.raceFirst(
          Deferred.await(poke),
          next === Infinity
            ? Effect.never
            : Effect.sleep(Duration.millis(Math.ceil(Math.max(next - t, 1) / 1000))),
        );
      }
    });
    return yield* Effect.raceFirst(
      probe(asked, watched),
      Effect.raceFirst(Deferred.await(hit), silence),
    );
  });

// What one downloader's probe of one link answered outside any task
// (`probeAlone`): the probe or its error, the requests its tool reported,
// the rows its listing gave, its longest silence in ms as the ceiling
// counts silence, and the ceilings that applied to it: the request one for
// the rows it gave or reached, the silence one with its spacing.
export interface AloneProbe {
  readonly outcome: Exit.Exit<Probe, DownloaderError>;
  readonly requests: number;
  readonly rows: number;
  readonly quietest: number;
  readonly ceiling: { readonly requests: number; readonly silence: number };
}
// The census's probe (`pnpm census`): downloader `engine` reads `link` as
// `identity`, with the tools and the run an attempt of Sites gets under the
// settings Arroxy ships (the site's spacing floor for the tool's own
// requests; its site proof where the
// rule demands one and `minters` is given; signed in, the account's
// cookies.txt, its `file` and its `text`) and the probe's ceilings, listing
// up to `rows` entries of a list.  Unlike a step's attempt it is never
// paced, held or recorded: the caller spaces its probes and keeps what they
// answered.
export const probeAlone = (a: {
  readonly rules: SiteRules;
  readonly engine: string;
  readonly link: string;
  readonly identity: Identity;
  readonly tools: Run["tools"];
  readonly cookies?: { readonly file: string; readonly text: string };
  readonly rows: number;
  // One item inside what the link answers, as a hand-off names it
  // (`Instance.probe`'s `own`): probed alone, never walked.
  readonly own?: string;
  readonly cacheDir: string;
  readonly scratch: string;
  readonly http: HttpClient.HttpClient;
  readonly minters?: Minters;
}): Effect.Effect<AloneProbe, never, Scope.Scope | Spawner | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const reader = a.rules[READER];
    const d = reader.downloaders.find((x) => x.id === a.engine);
    if (d === undefined) return yield* Effect.die(new Error(`no downloader ${a.engine}`));
    const r = reader.recognize(a.link);
    const site = r._tag === "link" ? r.site : undefined;
    const rule = site === undefined ? unruled : reader.pacingOf(site);
    const credential =
      a.cookies === undefined || site === undefined
        ? undefined
        : ({
            site,
            source: "file" as const,
            cookies: parseCookiesTxt(a.cookies.text),
            hash: "",
          } satisfies Credential);
    const floor = Math.max(rule.pause[0], credential === undefined ? 0 : rule.account.pause[0]);
    const proof =
      d.siteProofs === true && site !== undefined ? reader.siteProofOf(site) : undefined;
    const { bgutils, "js-runtime": js } = a.tools;
    const minting =
      a.minters !== undefined &&
      bgutils !== undefined &&
      js !== undefined &&
      proof?.identities.includes(a.identity._tag) === true;
    const run: Run = {
      tools: a.tools,
      http: credential === undefined ? a.http : requestsAs(credential)(a.http),
      ...(a.cookies === undefined ? {} : { cookies: { file: a.cookies.file } }),
      ...(minting
        ? {
            siteProof: (binding: string) =>
              Effect.map(
                aside(
                  a.minters!.proof({
                    site: site!,
                    route: routeKey({ _tag: "direct" }),
                    home: proof!.home,
                    client: a.http,
                    tools: { bgutils: bgutils!, js: js! },
                    binding,
                  }),
                ),
                (p) => p.proof,
              ),
          }
        : {}),
      spacing: floor === 0 ? unset : constant(floor),
      rate: unset,
      cacheDir: a.cacheDir,
      scratch: a.scratch,
    };
    let requests = 0;
    let rows = 0;
    let reached = 0;
    // The longest silence, and when the current one began, as the ceiling
    // counts them: a report ends one, a wait the tool announces and a site
    // proof being made push its start past their end.
    let quietest: Micros = 0;
    let quietFrom = yield* now;
    const quietAt = (t: Micros) => {
      quietest = Math.max(quietest, t - quietFrom);
      quietFrom = Math.max(quietFrom, t);
    };
    const heard = <B>(e: Effect.Effect<B>) => Effect.andThen(Effect.map(now, quietAt), e);
    const aside = <B>(e: Effect.Effect<B>) =>
      Effect.andThen(
        Effect.map(now, quietAt),
        Effect.ensuring(
          e,
          Effect.map(now, (t) => {
            quietFrom = Math.max(quietFrom, t);
          }),
        ),
      );
    const report: ProbeReport = {
      progress: () => heard(Effect.void),
      notice: () => heard(Effect.void),
      strategy: () => heard(Effect.void),
      list: () => heard(Effect.void),
      entries: (es) =>
        heard(
          Effect.sync(() => {
            rows += es.length;
            return rows >= a.rows ? ("enough" as const) : ("more" as const);
          }),
        ),
      requests: (n, at) =>
        heard(
          Effect.sync(() => {
            requests = Math.max(requests, n);
            reached = Math.max(reached, at ?? 0);
          }),
        ),
      waiting: (ms) =>
        Effect.map(now, (t) => {
          quietAt(t);
          quietFrom = Math.max(quietFrom, t + ms * 1000);
        }),
    };
    const outcome = yield* Effect.exit(
      ceilinged(run, report, (run, report) =>
        Effect.flatMap(d.open({ identity: a.identity, route: { _tag: "direct" } }), (inst) =>
          inst.probe({
            link: a.link,
            ...(a.own !== undefined
              ? { own: a.own }
              : {
                  walk: { filters: [], ...(reader.ofAnAccount(a.link) ? { account: true } : {}) },
                }),
            run,
            report,
          }),
        ),
      ),
    );
    quietAt(yield* now);
    return {
      outcome,
      requests,
      rows,
      quietest: Math.round(quietest / 1000),
      ceiling: {
        requests: PROBE_REQUESTS + PROBE_REQUESTS_PER_ROW * Math.max(rows, reached),
        silence: PROBE_SILENCE / 1000 + floor,
      },
    };
  });

// Who a step's attempt goes out as.  A downloader step starts anonymous, or
// signed in where the user chose that for its site or every site, or where
// the site's rule says so and the site has a working sign-in, but never
// while the site's sign-in is Off.  An account's own list, such as
// YouTube's Watch Later and liked videos or X's and Reddit's home feeds,
// goes out only as the site's sign-in from its first attempt, waiting for
// one where the site has none or its sign-in is Off, and neither its
// probe nor its fetch ever switches to anonymous; an item in it starts as
// any item does.  A probe whose ladder ends asking for a sign-in (`endOf`),
// or a fetch's error a sign-in may answer, switches the item to the other
// identity once, signed in from the top of the signed-in order, with why
// (`SignInWhy`), on a site whose sign-in is Off too, where the step then
// waits for a sign-in with turning it on as its fix.  What only another
// account gets past once no identity is left to try waits for one: an
// account the site refused or that can't see the item, or a refusal for a
// reason the contract names that an account may pass, an age gate
// (`age_restricted`) or a members-only item (`members_only`), with getting
// access or signing in with another account as its fixes; any other
// failure the contract names fails with it.  A probe goes on as it at once, in
// the same step, so the step waits only for what its next attempt meets,
// such as the "until a sign-in" hold where the site lacks one, which holds
// only steps that need the account and lifts on "site signed in".  An offer
// carries the identity it was probed as, and says the item needed a sign-in
// when it went out signed in only after its anonymous probe, or the
// anonymous follow of the share that led to it, was refused, or as an
// account's own list, or as a gone private item's retry
// (`SignInRule.privateLooksGone`), and says who every fetch from it goes
// out as (`fetchWho`); an identity error at a fetch
// switches the item and probes it again.  The switch stays with the task's
// later probes of the same item and their resumes, never with another
// item's, such as an entry probe or a task a list adds.  Why: the account
// goes out only when it's needed or chosen, which keeps it clear of
// signed-in limits and bans, a hold is only for what Arroxy expects to
// lift, which on an Off site only the user's mode change does, a Watch
// Later list's public entries don't all go out signed in, and an entry
// probe's offer answers the probe of its entry's task, which starts
// anonymous too; a fetch's data is what that identity saw, such as the
// listing gallery-dl's picks index.  A page's video that another site refused
// starts as its own link does, whoever the page was read as, so no request
// carries one site's account to the other.  An account's own list is the account's
// alone: a site tells an anonymous request it doesn't exist, as YouTube
// does Watch Later, which would read as removed at its site.
//
// `Who`, worked out before the attempt starts: `key` names the item (or the
// link, where it names none) in the task, which a switch is kept by;
// `switched`: the task's steps for it have no other identity to try, since
// an identity error already switched them, it is an account's own list or a
// gone item was retried signed in, so another error switches no more.
interface Who {
  readonly key: string;
  readonly identity: Identity["_tag"];
  readonly switched: boolean;
  /** Nothing is kept of how its item goes out: it follows the site's use. */
  readonly starts?: true;
}
// What `Effect.uninterruptibleMask` hands its body: the effect it wraps
// made interruptible again.
type Restore = <X, E, R>(effect: Effect.Effect<X, E, R>) => Effect.Effect<X, E, R>;
// An attempt ready to run in the step's own fiber (`start`'s `inFiber`),
// from a mask whose `restore` it is given.
interface InFiber {
  readonly _tag: "run";
  readonly runIn: (restore: Restore) => Effect.Effect<void>;
}
// What a step goes on to in its own fiber once an attempt ends: another
// attempt, the hold it meets, or how it ends, as an answer it found with no
// request, which `start` reports as every end from the fiber.
type Next<A> = Started | InFiber | { readonly _tag: "end"; readonly e: SiteEnded<A> };
// Whether the step is the probe of a link someone gave, not of a list's entry
// or for a task a list added (`fromList`, that list's task).
const givenLink = (step: StepRef, fromList: string | undefined) =>
  ownProbe(step) && fromList === undefined;
// How a step goes on after its attempt succeeded (`start`'s `goesOn`), as a
// probe hands an offer off: `prepare` runs first, interruptible, as a look
// at a sign-in that may read the browser does, then gives the step's next.
interface GoesOn<A> {
  readonly prepare: Effect.Effect<Effect.Effect<Next<A>>>;
}
// An attempt's end that offers its step again at once, as `who`, from the
// step's own fiber: a probe switching identity, or a sign-in replaced by
// another source's working one.  Never seen past `start`.
interface Again {
  readonly _tag: "again";
  readonly who: Who;
}
// An attempt's end that passes its step to the next downloader of the
// ladder, from the step's own fiber (`start`'s `elsewhere`): at once where
// the downloader sent no request (`sent` false), else after the site's
// spacing, as any attempt waits.  Never seen past `start`.
interface Elsewhere {
  readonly _tag: "elsewhere";
  readonly sent: boolean;
}
const identityOf = (tag: Identity["_tag"], site: string): Identity =>
  tag === "signed_in" ? { _tag: "signed_in", site } : { _tag: "anonymous" };
const HOUR = 60 * 60 * 1_000_000;
// How long a task keeps its steps' switched identity: a task quiet longer
// starts anonymous again.
const KEEP_IDENTITY = 30 * 24 * HOUR;

// What a service Arroxy asks about an item answers one request: its JSON, or
// undefined for a 404, which says it has none.  A 429 is the service's own
// limit, on every request to it.  An answer past `MOST_ANSWERED` bytes, far
// more than any holds, is read no further and counts as none given.
const MOST_ANSWERED = 4 * 1024 * 1024;
const serviceAnswer = <E, R>(
  asked: Effect.Effect<HttpClientResponse.HttpClientResponse, E, R>,
): Effect.Effect<unknown, DownloaderError, R> =>
  Effect.gen(function* () {
    const res = yield* asked.pipe(
      Effect.mapError((e) => coded("connection", { _tag: "backoff", noAnswer: true }, String(e))),
    );
    if (res.status === 404) return undefined;
    if (res.status === 429) {
      const after = Number(res.headers["retry-after"]);
      return yield* Effect.fail(
        coded("rate_limited", {
          _tag: "cooldown",
          on: "site",
          // At most a day: a longer wait is a server's mistake, and one long
          // enough is no time the core can store.
          ...(after >= 0 ? { after: Math.min(after, 86_400) * 1000 } : {}),
        }),
      );
    }
    if (res.status >= 500) return yield* Effect.fail(coded("unavailable", { _tag: "backoff" }));
    if (res.status !== 200)
      return yield* Effect.fail(
        coded("http_status", { _tag: "downloader", why: "unreadable" }, String(res.status)),
      );
    // A body that isn't JSON was an answer all the same.
    return yield* decodedBody(res, MOST_ANSWERED).pipe(
      Effect.flatMap((body) =>
        Effect.try({
          try: () => {
            if (body._tag !== "body") throw new Error(`unread: ${body._tag}`);
            const text = Buffer.from(body.bytes).toString("utf8");
            return text === "" ? null : (JSON.parse(text) as unknown);
          },
          catch: (e) => e,
        }),
      ),
      Effect.mapError((e) => coded("connection", { _tag: "backoff" }, String(e))),
    );
  });
// SponsorBlock's API (https://wiki.sponsor.ajay.app/w/API_Docs): the skip
// segments of the categories asked.  It is asked by the first characters of
// the SHA-256 of the video's ID, as many as its docs recommend, and answers
// for every video that shares them, so it isn't told which one this is.
const anyRoute: ReadonlyArray<RouteKind> = ["direct", "http_proxy", "socks_proxy"];
const sponsorBlock = (
  base: string,
  id: string,
  categories: ReadonlyArray<string>,
  duration: number | undefined,
): Runner<Segments> => ({
  engine: SPONSORBLOCK,
  tools: [],
  siteProofs: false,
  routes: anyRoute,
  attempt: (run) =>
    Effect.gen(function* () {
      const prefix = createHash("sha256").update(id).digest("hex").slice(0, 5);
      const url = `${base}/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(categories))}`;
      const body = yield* serviceAnswer(run.http.get(url));
      const own = (Array.isArray(body) ? body : []).find(
        (v: { readonly videoID?: unknown } | null) => v?.videoID === id,
      ) as { readonly segments?: unknown } | undefined;
      const segments = segmentsOf(own?.segments, categories, duration);
      return segments.length === 0
        ? ({ segments, none: "none_yet" } satisfies Segments)
        : ({ segments } satisfies Segments);
    }),
});
// lrclib.net's API (https://lrclib.net/docs): the record of one song, by its
// title, artist and length; 404 means it has none.  It asks that a client say
// what it is, and searching is never used.
const LYRICS_GAP = "700 millis"; // between the two requests a look-up may take
const lrclib = (base: string, song: Effect.Effect<Song | undefined>): Runner<Lyrics> => ({
  engine: LRCLIB,
  tools: [],
  siteProofs: false,
  routes: anyRoute,
  attempt: (run) =>
    Effect.gen(function* () {
      const of = yield* song;
      const asks = of === undefined ? [] : asksOf(of);
      if (asks.length === 0) return { state: "unasked" } satisfies Lyrics;
      for (const [i, ask] of asks.entries()) {
        if (i > 0) yield* Effect.sleep(LYRICS_GAP);
        const found = yield* serviceAnswer(
          run.http.get(lyricsAddress(base, ask), { headers: { "user-agent": LRCLIB_AGENT } }),
        );
        const lyrics = found === undefined ? undefined : lyricsIn(found, ask);
        if (lyrics !== undefined) return lyrics;
      }
      return { state: "none" } satisfies Lyrics;
    }),
});
type DownloaderClassOf = Extract<DownloaderError, { readonly _tag: "engine_error" }>["class"];
// Whether an engine's or Sites' own error code is a failure the contract
// names with no parameters, as `live_not_supported_yet`, or with the
// step's site alone, as `geo_restricted`, or one of the few that carry the
// engine's own parameters (`files_unsupported`) or one a ladder adds
// (`gone_or_closed`): a step ends with it in place of `engine_error`.
// Undefined for any other code.
const namedFailure = (
  code: string,
  site: string,
  params?: { readonly [k: string]: Json },
): Failed | undefined =>
  code === "files_unsupported" &&
  typeof params?.["names"] === "string" &&
  typeof params["count"] === "number"
    ? { code, params: { names: params["names"], count: params["count"] } }
    : isUnparamed(code)
      ? { code, params: {} }
      : isSiteOnly(code) || code === "gone_or_closed"
        ? { code, params: { site } }
        : undefined;
// The failure a wall's reason names, as the site gave it, which names the
// step's site and whether an account tried (`siteReasons`); a wall says it
// in its class, never in its code, so the two can't disagree.
const wallFailures: { readonly [R in WallReason]?: SiteReason } = {
  age: "age_restricted",
  members: "members_only",
};
// The failure the contract names for `x`: a wall's reason, else its code's.
const namedOf = (x: DownloaderError, site: string, signedIn: boolean): Failed | undefined => {
  if (x._tag !== "engine_error") return undefined;
  if (x.class._tag !== "wall") return namedFailure(x.code, site, x.params);
  const code = wallFailures[x.class.reason];
  return code === undefined ? undefined : { code, params: { site, signedIn } };
};

// Why a step's item went out signed in, kept with the switch: the site's
// wall's reason, the ladder's (`endOf`), or that it is an account's own
// list; and the turns before it.  Or a wait the site's answer to an
// account ended on, for another account or source: the sign-in it refused
// (`refused`), the account that can't see the item, one not old enough or
// not a member, or a source that doesn't know its browser.
// `refusedSignIn`: the account the site refused the item
// (`signInAccount`), kept with a switch either way, so the item never goes
// out with it again by itself: another account lifts the wait, and a Try now
// passes it (`triesRefused`).
export interface SignInWhy {
  readonly why:
    | HeldWall
    | "connection"
    | "unknown"
    | "own_list"
    | "chosen"
    | "refused"
    | "no_access"
    | "account_age"
    | "account_members"
    | "user_agent";
  readonly tried: ReadonlyArray<Tried>;
  readonly refusedSignIn?: string;
  // When it last refused the item, on the stamp clock: a Try now since then
  // is a new one.  None in a row an older core kept, whose own time stands in.
  readonly refusedAt?: Micros;
  // A Try now passed that refusal: the item goes out with the account until
  // the site answers, which keeps a refusal anew.
  readonly passed?: true;
  // The switch was a better file's upgrade of an item that already has its
  // signed-out offer, which stands when the sign-in can't give it
  // (`upgradeOf`), as after a restart or once the sign-in is gone.
  readonly upgrade?: true;
  // The switch of a list's missing Music track, whose signed-in answer says
  // whether the list goes on asking the account (`musicMisses`).
  readonly musicCheck?: true;
  // How the item ends with no sign-in (`LadderEnd`'s `or`), gone or with this
  // failure, where a read of the browser was still to say whether the site has
  // one: it ends so once that read brought none, and forgets this once it
  // brought one (`endWithoutSignIn`).
  readonly orGone?: true;
  readonly orFails?: Failed;
  // It went on with the account since the site asked whether this is a bot
  // signed out: without the account, or once that is asked so too, it goes
  // signed out again.
  readonly botCheck?: true;
  // How a list's entry the site refused by name ended signed out, for where
  // the account turns out to be no help to that list (`helplessFor`).
  readonly signedOut?: Failed;
  // The site refused the item signed out with no more than a status, at
  // `since` on the stamp clock, on `route`: each look-up with the account asks
  // `accountTurn` first, and where it may not be used, the item is signed out
  // again.  It stays through any wait after.
  // `file`: it refused a link to one file, which says little of its other
  // links, so where the account may not be tried this one waits, not the
  // site.  `third`: the one that made as many different files in a row as hold
  // the site (`judged`), which it does once the account is refused too, unless
  // the site has answered since.
  readonly bare?: {
    readonly since: Micros;
    readonly route: string;
    readonly file?: true;
    readonly third?: true;
  };
  // The item waits, or waited, as `Waiting` says: `held` until its next try
  // starts or a sign-in lifts it; `tools`, the versions tried for it, on
  // `route`; `rounds`, how many newer ones couldn't read its page either; and
  // `stamp`, when it began or last tried, on the stamp clock.  A wait an
  // older core kept has none: it held while its item was to go out signed in.
  readonly wait?: {
    readonly held: boolean;
    readonly tools: Versions;
    readonly route: string;
    readonly rounds: number;
    readonly stamp: Micros;
    // The core that kept it tells an answer of the site's from a downloader
    // that broke.  One without it waited on both alike.
    readonly answersApart?: true;
    // The account the site turned the connection away with
    // (`signInAccount`): another one is new to it.
    readonly account?: string;
    // The same by its id, which renewed cookies keep; none from an older core.
    readonly accountId?: Account;
    // `turned_away` alone: when it may ask again on each route its site refused
    // it on, none for one it went out on since; and how many such waits came
    // before.
    readonly untils?: { readonly [route: string]: Micros };
    readonly times?: number;
    // Its person has it go without a sign-in, as `why` said before (`chosen`).
    readonly chosen?: true;
    // Kept by an older core alone: it waited with an account the site had
    // turned away for another entry of its list, as if refused with it.
    readonly spared?: true;
    // The item was read, so nothing waits any more (`waitOver`).
    readonly over?: true;
    // `page_unread` alone: where the paces of those that wait as it does
    // (`triesKey`) stand, on each of them, so any one left tells the next
    // start.  One an older core kept for `turned_away` says when that one goes.
    readonly pace?: Pace & { readonly key: string };
  };
}
const endWithoutSignIn = (w: { readonly orGone?: true; readonly orFails?: Failed } | undefined) =>
  w?.orGone === true
    ? ({ _tag: "gone" } as const)
    : w?.orFails === undefined
      ? undefined
      : ({ _tag: "failed", failure: w.orFails } as const);
// What the turns kept with a wait say it waits for, beside a sign-in
// (ARCHITECTURE.md, Failures, "A wait a newer downloader or time may lift"):
// `page_unread`, a newer downloader, where every downloader that reads the
// link failed to read the page, but any that read it and found nothing;
// `turned_away`, a while, as the site refused it and didn't say why.  Read from the
// turns, so a wait an older core kept as one for a sign-in says the same.
type Waiting = "page_unread" | "turned_away";
const waitingOf = (w: {
  readonly why: SignInWhy["why"];
  readonly tried: ReadonlyArray<Tried>;
}): Waiting | undefined => {
  if (w.why === "connection") return "turned_away";
  const read = w.tried.filter((t) => t.answer !== "no_reader");
  return w.why === "unknown" &&
    read.some((t) => t.answer === "unreadable") &&
    read.every((t) => t.answer === "unreadable" || t.answer === "nothing")
    ? "page_unread"
    : undefined;
};
// How many newer sets of tools that can't read a page either end its wait
// as `not_read`: a yt-dlp comes every few weeks, so about two months.
const ROUNDS = 3;
// How long each wait in a row lasts before one download tries a page again
// that no downloader could read, with the tools it was tried with: most need a
// newer one, but a page the site served broken or half made passes by itself.
const UNREAD_PACES = [1, 3, 6, 12, 24].map((h) => h * 3_600 * 1_000_000);
// The same for an item its site turned away, which waits by itself.
const AWAY_PACES = [30, 60, 120, 240, 360].map((m) => m * 60 * 1_000_000);
// Whether its person has it go without a sign-in, a refusal since included.
const isChosen = (w: SignInWhy | undefined) => w?.why === "chosen" || w?.wait?.chosen === true;
// A wait that is over, without its group's paces.
const unpaced = ({ pace: _pace, ...wait }: NonNullable<SignInWhy["wait"]>) => wait;
// The why a `sites_identities` row kept, if a core wrote one.
const keptWhy = (kept: string | null | undefined): SignInWhy | undefined => {
  if (kept === null || kept === undefined) return undefined;
  try {
    const j = JSON.parse(kept) as SignInWhy;
    if (typeof j.why === "string" && Array.isArray(j.tried)) return j;
  } catch {
    // a row no core wrote: as if it kept nothing
  }
  return undefined;
};
// One downloader's turn at a step's probe and what it answered: its own
// `why`, or the site's word, a wall's reason or `gone`.  `until`: when an
// allowance resets, as the downloader said.
export interface Tried {
  readonly engine: string;
  readonly identity: Identity["_tag"];
  readonly answer: DownloaderWhy | WallReason | "gone" | TrialEnd;
  readonly until?: string;
  // The downloader's own words for it (`saidOf`).
  readonly said?: string;
  // The version of the downloader's tool that had the turn, which no client
  // is sent; none where it runs no tool, or an older core kept the turn.
  readonly version?: string;
  // The site asked to confirm the visitor isn't a bot, which the hold says.
  readonly bot?: true;
  // The site shows this network only so much without an account, which the
  // hold says.
  readonly limit?: true;
  // The downloader read the post and named its files, none of which Arroxy
  // can download: `nothing`, on a page that wasn't empty.
  readonly unusable?: true;
}
// How a Try now's trial past a cooldown or a backoff ended, which started
// the wait again: the site asked to slow down again, refused this network
// again, gave no answer, or answered with an error.
type TrialEnd = "slow_down" | "blocked" | "no_answer" | "server_error";
// Whether a look-up that failed says anything of the item: not where it got no
// answer or was told to come back later, was stopped at a ceiling, never ran,
// or met a check of who asks.  A reader that broke counts, so one that breaks
// on every item of a list doesn't go on asking.
const saysOfItem = (e: DownloaderError): boolean => {
  if (e._tag !== "engine_error") return e._tag === "gone";
  const c = e.class;
  if (c._tag === "downloader")
    return !["too_many", "too_slow", "bot_check", "turned_away", "allowance"].includes(c.why);
  return c._tag === "wall" || c._tag === "final";
};
// What a site's history says of a request that ended in `e`; undefined where the
// downloader sent none, as it has no reader for the link or never ran.
const answerIn = (e: DownloaderError): Answer | undefined => {
  if (e._tag === "gone") return "served";
  if (e._tag !== "engine_error") return undefined;
  if (e.class._tag === "cooldown") return refusedAs(e.class);
  if (asksIfBot(e)) return "bot_check";
  if (e.class._tag === "downloader")
    switch (e.class.why) {
      case "no_reader":
        return undefined;
      case "refused":
      case "turned_away":
        return "unclear";
    }
  return saysOfItem(e) ? "served" : "error";
};
// How an attempt's end settles what it tries for all at its site
// (`Pass.tries`), the one place a trial's end is decided: it got
// through, which ends each of them for every step; the site turned it
// back (`turns`: asked to slow down or refused this network, on any of
// its limits, or answered with an error or not at all, before its first
// bytes or after), which spends its Try now, each limit's stamp moving
// past the press and naming the site's answer; or it ended otherwise, a
// pause, an answer about the item or its step's next downloader, which
// frees the trial for the next step Try now lets through.
type Settled = "through" | "turned" | "stopped";
// What a sign-in hold says it waits for: what the switch kept, that the
// sign-in expired, or that the user chose signed-in downloads.
// The last two are worked out as the hold is made, never kept (`saidOfLink`).
export type HeldWhy = SignInWhy["why"] | "expired" | "link_refused" | "link_refused_signed_in";
// The same wait as said of a link a person gave (`given`): one to a file its
// site refused with no more than a status has expired more often than the site
// wants an account for it, or another than the one there (`account`).
const saidOfLink = <W extends { readonly why: HeldWhy; readonly bare?: SignInWhy["bare"] }>(
  why: W,
  given: boolean,
  account = false,
): Omit<W, "why"> & { readonly why: HeldWhy } =>
  given && why.bare?.file === true && (why.why === "unknown" || why.why === "refused")
    ? { ...why, why: account ? "link_refused_signed_in" : "link_refused" }
    : why;
// The waits Try now passes, by trying the item without a sign-in: the cause
// is Arroxy's inference, or the user's own choice.
const triable: ReadonlySet<HeldWhy> = new Set(["unknown", "link_refused", "connection", "chosen"]);
// The waits for another account that Try now passes by asking once more with
// the one the site refused: the person may have joined, or confirmed their
// age, since, which nothing tells Arroxy.
const accountRefusals: ReadonlySet<HeldWhy> = new Set([
  "refused",
  "no_access",
  "account_age",
  "account_members",
]);
// What such a wait says once that account is gone.
const withNoAccount: { readonly [why in HeldWhy]?: HeldWhy } = {
  no_access: "private",
  account_age: "age",
  account_members: "members",
};
// The failures that say what was tried before them; `site_answered` does too,
// made with its turns (`understood`).
const triedCodes: ReadonlySet<string> = new Set([
  "unsupported_link",
  "not_read",
  "age_restricted",
  "members_only",
]);
// An ended step as it is, a failure of `triedCodes` with the turns before it.
const withTried = <A>(e: SiteEnded<A>, turns: ReadonlyArray<Tried>): SiteEnded<A> =>
  e._tag === "failed" && triedCodes.has(e.failure.code) && turns.length > 0
    ? ({
        ...e,
        failure: {
          ...e.failure,
          params: { ...e.failure.params, tried: wireTried(turns) },
        },
      } as SiteEnded<A>)
    : e;
// The turns as a client lists them.
const wireTried = (turns: ReadonlyArray<Tried>) =>
  turns.map(({ engine, identity, answer, said }) => ({
    engine,
    identity,
    answer,
    ...(said === undefined ? {} : { said }),
  }));
// How a probe's ladder ends that no downloader read the link in, from its
// turns as the step's identity:
// - `unsupported_link`: every one said it doesn't read the link;
// - `allowance`: a downloader's own allowance is spent: a hold until it
//   resets, after which the ladder starts again from its top;
// - `sign_in`: signed out, at a site whose sign-in is on and was never
//   tried for the item, an answer a sign-in may change: the step goes on
//   signed in, waiting for a sign-in where the site has none; `why`, the
//   wall's reason where the site said one, `connection` where it turned the
//   connection away, else `unknown`; `or`: how it ends with no working
//   sign-in, where the downloaders understood the site and none was refused,
//   or it gave only a preview.
//   Only the task's own probe goes signed in for a page read empty, not read
//   or gone, or an answer no rule knows; an entry's probe, or a task a list
//   added, only for a refusal or the site's wall, so a downloader that
//   breaks never sends a whole list to the account;
// - `gone`: removed at its site, as every downloader that read it said;
// - `backoff`: only a probe's ceilings stopped it, which says nothing sure
//   about the page;
// - `failed`: a person must act: `refusal`, the account tried and was
//   refused, as before the ladder (a wait for another account, or a
//   wall's reason, unless the site turned away the connection alone);
//   `preview`, the site gave only a preview, to the account too where one
//   tried; `answered`, a downloader understood the site, which gave no item for a
//   reason no rule knows, and none was refused; `nothing`, every one read
//   the page and found nothing to download; `off`, the site's sign-in is
//   Off and a sign-in might have changed an answer; else `not_read`, or the
//   failure the last turn's code that names one named (Sites keeps it beside
//   the turns).
// `site.signIn`: `none` where the site takes no sign-in; `site.switched`:
// the step's item already went out as the other identity; `site.own`: the
// task's own probe, never an entry's or that of a task a list added.
export type LadderEnd =
  | { readonly _tag: "unsupported_link" | "allowance" | "gone" | "backoff" }
  | {
      readonly _tag: "sign_in";
      readonly why: HeldWall | "connection" | "unknown";
      readonly or?: "gone" | "preview" | "answered" | "nothing";
    }
  | {
      readonly _tag: "failed";
      readonly on: "refusal" | "preview" | "answered" | "nothing" | "off" | "not_read";
    };
const isWallReason = (a: Tried["answer"]): a is WallReason =>
  a === "sign_in" ||
  a === "age" ||
  a === "members" ||
  a === "premium" ||
  a === "private" ||
  a === "preview";
// The walls a wait for a sign-in names.  A preview's never waits: a person
// with no membership would have a wait nothing lifts.
type HeldWall = Exclude<WallReason, "preview">;
const isRefusal = (a: Tried["answer"]) =>
  a === "refused" || a === "turned_away" || a === "bot_check" || isWallReason(a);
// What a sign-in may change: a refusal, a page read empty or not read, an
// answer no rule knows, and a private item that reads as gone.  A judgment,
// kept here alone.
const signInMayChange = (a: Tried["answer"]) =>
  isRefusal(a) || a === "nothing" || a === "answered" || a === "unreadable" || a === "gone";
// Whether an answer is the site's own word on the item, or its limit, rather
// than what a downloader made of the page.
const siteAnswered = (a: Tried["answer"]) =>
  isRefusal(a) || a === "gone" || a === "answered" || a === "allowance";
// Whether a probe was stopped at one of its ceilings, which says nothing sure
// about the page.
const atCeiling = (a: Tried["answer"]) => a === "too_many" || a === "too_slow";
// Whether a site met the downloader with a check that it isn't a bot, in its
// own words or as an anti-bot challenge.
const asksIfBot = (e: DownloaderError) =>
  e._tag === "engine_error" &&
  e.class._tag === "downloader" &&
  (e.class.why === "bot_check" || (e.class.why === "turned_away" && e.class.bot === true));
// Whether a site shows this network no more without an account for a while.
const limitsNetwork = (e: DownloaderError) =>
  e._tag === "engine_error" &&
  e.class._tag === "downloader" &&
  e.class.why === "turned_away" &&
  e.class.limit === true;
// The holds a look-up meets between its requests and goes on from by itself:
// its site's spacing or hourly allowance, a slot, a tool being set up, another's
// look-up of the item, or a try again after an error.  Most pass in moments; a
// turn of the account's kept through a longer one lapses (`LEASE`).
const onTheWay: ReadonlySet<Hold["code"]> = new Set([
  "pacing",
  "slot",
  "looking_up",
  "tool_setup",
  "tool_retry",
  "backoff",
  "failing",
] as const);
// Why a ladder's answers ask for a sign-in: the wall's reason where the site
// said one, `connection` where it turned the connection away, else `unknown`.
const whyOfAnswers = (answers: ReadonlyArray<Tried["answer"]>) =>
  answers.find((a): a is HeldWall => isWallReason(a) && a !== "preview") ??
  (answers.some((a) => a === "bot_check" || a === "turned_away") ? "connection" : "unknown");
export const endOf = (
  trail: ReadonlyArray<Tried>,
  site: {
    readonly signIn: "none" | "off" | "on";
    readonly switched: boolean;
    readonly own: boolean;
  },
): LadderEnd => {
  const identity = trail.at(-1)?.identity ?? "anonymous";
  const turns = trail.filter((t) => t.identity === identity && t.answer !== "no_reader");
  const answers = turns.map((t) => t.answer);
  if (answers.length === 0) return { _tag: "unsupported_link" };
  if (answers.includes("allowance")) return { _tag: "allowance" };
  const refusal = answers.some(isRefusal);
  // Gone only where every downloader that read the link said so: one that
  // couldn't read it, found nothing or was refused is no evidence of a
  // removal, as signed out a real profile and a mistyped one read alike.
  const gone = answers.every((a) => a === "gone");
  const or = gone
    ? "gone"
    : answers.includes("preview")
      ? "preview"
      : refusal
        ? undefined
        : answers.includes("answered")
          ? "answered"
          : answers.every((a) => a === "nothing")
            ? "nothing"
            : undefined;
  // Where one was shown the post's files, the page wasn't empty for any, and
  // no sign-in makes those files ones Arroxy can take.
  const shown = turns.some((t) => t.unusable === true);
  const mayChange = answers.some(
    (a) => !(shown && a === "nothing") && (site.own ? signInMayChange : isRefusal)(a),
  );
  if (identity === "anonymous" && !site.switched && site.signIn === "on" && mayChange)
    return {
      _tag: "sign_in",
      why: whyOfAnswers(answers),
      ...(or === undefined ? {} : { or }),
    };
  if (or === "gone") return { _tag: "gone" };
  if (or !== undefined) return { _tag: "failed", on: or };
  if (answers.every(atCeiling)) return { _tag: "backoff" };
  return {
    _tag: "failed",
    on:
      refusal && (identity === "signed_in" || site.switched)
        ? "refusal"
        : site.signIn === "off" && mayChange
          ? "off"
          : "not_read",
  };
};
type Unparamed = {
  [C in keyof typeof failures]: keyof (typeof failures)[C]["params"] extends never ? C : never;
}[keyof typeof failures];
const isUnparamed = (code: string): code is Unparamed =>
  Object.hasOwn(failures, code) &&
  Object.keys(failures[code as keyof typeof failures].params).length === 0;
type SiteOnly = {
  [C in keyof typeof failures]: [keyof (typeof failures)[C]["params"]] extends ["site"]
    ? ["site"] extends [keyof (typeof failures)[C]["params"]]
      ? C
      : never
    : never;
}[keyof typeof failures];
const isSiteOnly = (code: string): code is SiteOnly => {
  if (!Object.hasOwn(failures, code)) return false;
  const keys = Object.keys(failures[code as keyof typeof failures].params);
  return keys.length === 1 && keys[0] === "site";
};
// An error of Sites' own requests, classed as a downloader's would be.
const coded = (code: string, cls: DownloaderClassOf, raw?: string): DownloaderError => ({
  _tag: "engine_error",
  code,
  class: cls,
  ...(raw === undefined ? {} : { raw }),
});
// A link at a site the manifest refuses (ARCHITECTURE.md, Engines, "The
// core refuses the sites its manifest names"), met inside an attempt: a
// share's hop, or a running attempt a newer manifest refuses.  Final, so
// no other identity or downloader is tried.
const refusal = (link: string): DownloaderError => coded("site_refused", { _tag: "final" }, link);
// Skip segments of the categories asked, in ms, in order; anything else the
// API answers is left out.  So is a segment timed on a video of another
// length, an older cut of it, by yt-dlp's rule (its SponsorBlock
// postprocessor): the video's `duration` (ms) and the one SponsorBlock
// recorded at least 1 s apart, unless under 5 s and 5% of the segment;
// and a `[0, 0]` one, which labels the whole video.
const segmentsOf = (
  body: unknown,
  categories: ReadonlyArray<string>,
  duration: number | undefined,
): ReadonlyArray<SkipSegment> =>
  (Array.isArray(body) ? body : [])
    .flatMap((x: unknown): ReadonlyArray<SkipSegment> => {
      if (typeof x !== "object" || x === null) return [];
      const o = x as { readonly [k: string]: unknown };
      const seg = o["segment"];
      const category = o["category"];
      const action = o["actionType"];
      if (
        !Array.isArray(seg) ||
        typeof seg[0] !== "number" ||
        typeof seg[1] !== "number" ||
        typeof category !== "string" ||
        !categories.includes(category) ||
        (action !== undefined && action !== "skip")
      )
        return [];
      const start = Math.round(seg[0] * 1000);
      const end = Math.round(seg[1] * 1000);
      if (end <= start) return [];
      const recorded = o["videoDuration"];
      if (duration !== undefined && typeof recorded === "number" && recorded > 0) {
        const gap = Math.abs(duration - recorded * 1000);
        if (gap >= 1000 && !(gap < 5000 && gap / (end - start) < 0.05)) return [];
      }
      return [{ start, end, category }];
    })
    .toSorted((a, b) => a.start - b.start);

// When a cooldown or a backoff holds: from `since` until `until` on the
// wall clock, and `stamp`, the core's stamp time as it began, which Try
// now's `tryAt` is compared with (ARCHITECTURE.md, Waits, "A held step is
// offered again").
interface Span {
  readonly since: Micros;
  readonly until: Micros;
  readonly stamp: Micros;
}
// Whether Try now lets an attempt through a hold: an anonymous one, or, where
// its file's own server refused it (`refused`), one as the person's account on
// their yes, with a Try now newer than the hold, and never through a limit that
// says when it resets (ARCHITECTURE.md, Waits, "Try
// now is `tryAt`").
const triesPast = (
  a: Attempt,
  press: { readonly tryAt: Micros | undefined; readonly accountOk?: true },
  held: Span,
  last: Failing | undefined,
) =>
  press.tryAt !== undefined &&
  last?.resets !== true &&
  (a.identity === "anonymous" || (last?.refused !== undefined && press.accountOk === true)) &&
  press.tryAt > held.stamp;

const refusedAs = (c: { readonly blocked?: boolean | undefined }) =>
  c.blocked === true ? "blocked" : "slow_down";
// A refusal, by the site that gave it, which may not be the step's own.
type SiteRefused = Refused & {
  readonly site: string;
  readonly why: "slow_down" | "blocked";
};
// `e` with `secret` left out of what the downloader said, which a log, a
// failure's words and a diagnostics record may carry.
const withoutSecret = (e: DownloaderError, secret: string): DownloaderError =>
  e._tag === "engine_error" && e.raw !== undefined && e.raw.includes(secret)
    ? { ...e, raw: e.raw.split(secret).join("<redacted>") }
    : e;
// A downloader's allowance, by site, route and downloader; the key a hold on
// it wakes on.
const allowanceKey = (site: string, route: string, engine: string) =>
  `${site}\0${route}\0${engine}`;
const allowanceWakeKey = (site: string, engine: string) => `allowance:${site}:${engine}`;

// A downloader's offer or header whose own link names nothing Sites can key:
// the adapter and the site rules disagree, which no retry, other downloader
// or sign-in mends, nor going back from the person's own tool to Arroxy's,
// which `engine_error` would offer: the tool answered.  `raw`, which only
// the log takes, says which of the two it is and its link.
const noKey = (of: "item" | "list", link: string): DownloaderError => ({
  _tag: "engine_error",
  code: "link_not_recognized",
  class: { _tag: "final" },
  raw: `${of} ${link}`,
});
// What a page's look-up answers where the video it shows is another site's,
// which refused it: that video's own link, to look up next.
interface LeadsOn {
  readonly _tag: "leads_on";
  readonly link: string;
}
// How far a share link was followed: the link it led to and its redirects.
interface Followed {
  readonly link: string;
  readonly hops: number;
}
// A share link as what it shares: its redirects followed as Firefox
// follows a link opened from its address bar, by `browser`, which goes on
// `share`'s route and as its probe's identity, until a link that isn't one,
// which it gives without trackers, or a share of the same site that `leaves`
// that route, for an attempt on its own.  A site that refuses the request may
// take another identity, one that answers it gone has removed
// what was shared, and one that answers with no redirect, as an expired
// sign-in may be answered too, takes the identity ladder and fails
// `share_not_followed` at its end.  A share that leads anywhere but to what
// it names, a post or a list of its kind that its own rules name on the
// share's site, fails that code at once: never a page they key only by its
// path, such as a sign-in page, nor the account's own feed, as Reddit sends
// a dead share to its subreddit.  A link that is no share link is given as
// it is.  Each hop is a navigation, as a site may refuse a client that
// names no browser and Instagram redirects nothing but a navigation; and
// as a share shown only to a site's members and an expired sign-in both
// get no redirect, the site's "still signed in?" request tells the two
// apart.
const followShare = (
  readLink: ReturnType<typeof readerOf>["readLink"],
  share: Followed,
  browser: Browser,
  leaves: (link: string) => Effect.Effect<boolean>,
  refuses: (link: string) => boolean,
): Effect.Effect<Followed, DownloaderError> =>
  Effect.gen(function* () {
    const first = readLink(share.link);
    if ("_tag" in first || first.named.share === undefined) return share;
    const shares = first.named.share;
    let at = share.link;
    for (let hops = share.hops; hops <= MAX_REDIRECTS; hops++) {
      if (refuses(at)) return yield* Effect.fail(refusal(at));
      const read = readLink(at);
      if ("_tag" in read || read.site !== first.site) break;
      if (read.named.share === undefined) {
        const list = read.named.list;
        const named =
          shares.list === undefined
            ? read.named.item !== undefined
            : list?.kind === shares.list && list.byPath !== true && list.mine !== true;
        if (!named) break;
        return { link: read.u.href, hops };
      }
      if (hops === MAX_REDIRECTS) break;
      if (hops > share.hops && (yield* leaves(at))) return { link: at, hops };
      const res = yield* browser
        .get(at, { _tag: "navigation" })
        .pipe(
          Effect.mapError((e) =>
            coded("connection", { _tag: "backoff", noAnswer: true }, String(e)),
          ),
        );
      yield* Effect.ignore(res.text);
      const location = res.headers["location"];
      if (res.status === 429)
        return yield* Effect.fail(coded("rate_limited", { _tag: "cooldown", on: "site" }));
      if (res.status >= 500) return yield* Effect.fail(coded("unavailable", { _tag: "backoff" }));
      if (challenged(res.status, res.headers))
        return yield* Effect.fail(
          coded("challenge", { _tag: "downloader", why: "bot_check" }, String(res.status)),
        );
      if (res.status === 401 || res.status === 403)
        return yield* Effect.fail(
          coded("refused", { _tag: "downloader", why: "refused" }, String(res.status)),
        );
      if (res.status === 404 || res.status === 410)
        return yield* Effect.fail<DownloaderError>({ _tag: "gone" });
      // No redirect, as a site may answer a share it shows only its
      // members, or an expired sign-in.
      if (res.status < 300 || res.status >= 400 || location === undefined)
        return yield* Effect.fail(
          coded("share_not_followed", { _tag: "downloader", why: "refused" }),
        );
      at = new URL(location, at).href;
    }
    return yield* Effect.fail(coded("share_not_followed", { _tag: "downloader", why: "nothing" }));
  });
// An anti-bot challenge, as Cloudflare marks one: the site refuses the
// client, not the account.
const challenged = (status: number, headers: { readonly [k: string]: string | undefined }) =>
  (status === 403 || status === 503) && headers["cf-mitigated"]?.toLowerCase() === "challenge";
// ---- Thumbnails for clients (see docs/adr/0011-every-request-on-the-users-route.md): every picture a client shows comes
// from the core, fetched on the route, so a user on a proxy never reaches a
// site outside it.

// The width a client's picture wants: the thumbnail nearest at or above it
// is taken, else the widest, since a client shows a few hundred at once and
// a full-size one costs ten times the bytes.
const THUMBNAIL_WIDTH = 480;
// The link of the thumbnail a client gets of those a site offers, the best
// last: the narrowest at least `THUMBNAIL_WIDTH` wide, else the widest;
// where none says its width, the best.
export const thumbnailLink = (offered: ReadonlyArray<Thumbnail> | undefined) => {
  const linked = (offered ?? []).filter((t) => t.url !== undefined);
  const sized = linked.filter((t) => t.width !== undefined);
  if (sized.length === 0) return linked.at(-1)?.url;
  const wide = sized.filter((t) => t.width! >= THUMBNAIL_WIDTH);
  const pick = (from: ReadonlyArray<Thumbnail>, better: (a: number, b: number) => boolean) =>
    from.reduce((best, t) => (better(t.width!, best.width!) ? t : best));
  return (wide.length > 0 ? pick(wide, (a, b) => a < b) : pick(sized, (a, b) => a > b)).url;
};
// The pictures a client may get, never SVG, which can carry script.
const THUMBNAIL_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
// One page's bytes at most, as a sign-in check reads it.
const PAGE_MAX = 8 * 1024 * 1024;
// One thumbnail's bytes at most: a 1280-px JPEG is a few hundred kB.
const THUMBNAIL_MAX = 4 * 1024 * 1024;
// What the cache in the data folder may hold, in bytes, past which the
// least recently served go.
const THUMBNAIL_BUDGET = 100 * 1024 * 1024;
// How many items' thumbnail links are kept, past which the oldest go.
const THUMBNAIL_ROWS = 100_000;
// How long a picture link that twice in a row got no answer, or a server's
// own error, isn't asked for again: the computer may have been offline.
const THUMBNAIL_RETRY = 10 * 60 * 1_000_000;
// The engine Sites' own thumbnail requests fail as.
const THUMBNAILS = "thumbnails";
// Addresses a thumbnail is never fetched from: this machine, its networks
// and every range not routed on the internet, so a link a site or a crafted
// listing gives can't reach a router, a NAS or a service on loopback.
const privateAddresses = (() => {
  const b = new net.BlockList();
  // The IPv4 ranges match an IPv4 address written as IPv6 (`::ffff:a.b.c.d`)
  // too; a `::ffff:0:0/96` range would match every IPv4 address.
  for (const [a, bits] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 3],
  ] as const)
    b.addSubnet(a, bits, "ipv4");
  for (const [a, bits] of [
    ["::", 127],
    ["fc00::", 7],
    ["fe80::", 10],
    ["ff00::", 8],
  ] as const)
    b.addSubnet(a, bits, "ipv6");
  return b;
})();
const isPrivate = (address: string): boolean => {
  const family = net.isIP(address);
  return family !== 0 && privateAddresses.check(address, family === 4 ? "ipv4" : "ipv6");
};
// Why a thumbnail's link is never asked for, or none: a scheme but https
// (plain http only to its site's own hosts, where its rule allows it, as
// the fixture site's), or a host that names this machine or a private
// address.  A name resolving to one is refused as the connection is made
// (`guardedLookup`), on a direct route; a proxy resolves names itself.
const thumbnailRefusal = (link: string, hosts: ReadonlyArray<string>, rule: ThumbnailRule) => {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return "not a link";
  }
  // A name's trailing dot, as in `localhost.`, names the same host.
  const host = u.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  const plain = rule.http === true && hosts.includes(host);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && plain))
    return `refused a ${u.protocol.slice(0, -1)} link`;
  if (host === "localhost" || host.endsWith(".localhost") || isPrivate(host))
    return "refused a private address";
  return undefined;
};
// The error a direct connection to a private address fails with.
const PRIVATE_ADDRESS = "ARROXY_PRIVATE_ADDRESS";
// Name resolution that refuses a name with any private address, so a link
// whose name resolves to one, now or by the time it connects, never reaches it.
export const guardedLookup: net.LookupFunction = (hostname, options, callback) =>
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err !== null) return callback(err, "", 0);
    const first = addresses[0];
    if (first === undefined || addresses.some((a) => isPrivate(a.address)))
      return callback(
        Object.assign(new Error(`${hostname} resolves to a private address`), {
          code: PRIVATE_ADDRESS,
        }),
        "",
        0,
      );
    if (options.all === true)
      return (callback as (e: null, a: Array<dns.LookupAddress>) => void)(null, addresses);
    return callback(null, first.address, first.family);
  });
// Whether a request failed refusing a private address, however deep its
// cause.
const refusedPrivate = (e: unknown): boolean => {
  for (let x = e, depth = 0; x !== null && typeof x === "object" && depth < 8; depth++) {
    if ((x as { readonly code?: unknown }).code === PRIVATE_ADDRESS) return true;
    x = (x as { readonly cause?: unknown }).cause;
  }
  return false;
};
// What a thumbnail asked of Sites answers (see docs/adr/0011-every-request-on-the-users-route.md): its bytes, with their
// content type and their SHA-256 as its revision; `absent` for an item no
// probe, listing or old Arroxy gave a thumbnail of; a hold Arroxy expects to lift, as a
// cooldown at its site or the route down; or a failure.
export type ThumbnailAnswer =
  | {
      readonly _tag: "thumbnail";
      readonly type: string;
      readonly bytes: Uint8Array;
      readonly revision: string;
    }
  | { readonly _tag: "absent" }
  | { readonly _tag: "hold"; readonly hold: Hold }
  | { readonly _tag: "failed"; readonly failure: Failed };

// A defect in a walk's handler, which is the core's: its step fails as the
// core's (engine `arroxy`), never classified as its downloader's error.
class CoreFault {
  readonly cause: Cause.Cause<unknown>;
  constructor(cause: Cause.Cause<unknown>) {
    this.cause = cause;
  }
}

// A step's own retries since it last got an answer: its backoffs in a row,
// which pick its next wait (`waitAfter`), the fresh probes it asked for,
// never more than one past its backoffs, and the backoff it last met, which holds it
// until `until` on `route` alone (its key): on another route the step
// goes, its ladder starting over there.  `drive`: the errors of its drive's
// own in a row, whose waits climb apart, 0 where that backoff is the site's;
// `driveFolder`: the folder it met them in, since another may be on another
// drive.  `failing`: how those since its last other end went.
interface Retries {
  readonly backoffs: number;
  readonly reprobes: number;
  readonly drive: number;
  readonly driveFolder?: string;
  readonly backoff?: Span & { readonly route: string };
  readonly failing?: Failing;
}
const noRetries: Retries = { backoffs: 0, reprobes: 0, drive: 0 };
// The most an attempt got: its bytes, or what it counts.
interface Most {
  readonly unit: Progress["unit"];
  readonly done: number;
}
// How a file's own server refused it, so its wait says what a site's would.
interface RefusedByFile {
  readonly refused?: "slow_down" | "blocked";
  // That server named a time over an hour off: a try sooner can only fail.
  readonly resets?: true;
}
// A step's attempts in a row that `engine` ended with the same error, one
// that may pass and isn't a missing answer: how many, and its words for the
// latest.  `counted`: those of them after which it may give up (giving-up.ts).
interface Failing extends RefusedByFile {
  readonly engine: string;
  readonly code: string;
  readonly times: number;
  readonly counted: number;
  // How long the step was held between them, a wait the user cut short left
  // out; absent in a row stored before it was kept.
  readonly waited?: Micros;
  readonly said?: string;
  // The most any of its attempts got (`report`), across a restart too.
  readonly most?: Most;
}
// The errors of a downloader that count toward giving up: those that may
// pass, or a run stopped at a ceiling.  Never a site that gives no answer or
// asks to slow down, which says how long, nor the drive's own, nor one that
// asks for fresh links, but where those met it too, which `backoff` in
// `outcomeAfter` counts.
const wearsOut = (e: DownloaderError, noAnswer: boolean) =>
  e._tag === "engine_error" &&
  !noAnswer &&
  !ofDrive(e) &&
  (e.class._tag === "backoff"
    ? e.class.after === undefined
    : e.class._tag === "downloader" && (e.class.why === "too_many" || e.class.why === "too_slow"));
// A key nobody wakes, which a step's own wait names beside others, so that it
// holds back no other step (`Hold.keys`).
const ownWait = (step: StepRef) => `own:${stepId(step)}`;
// A step that failed the same way this often in a row and was held at least
// this long between, as the first waits of its ladder make, is
// `Hold.lasting`.  Why both: Try now, pressed often, makes it no sooner.  Why
// the waits and no clock: one set back would keep it from lasting for hours.
const LASTING = { times: 4, over: 150 * 1_000_000 };
// `quiet`: the step's requests in a row that got no answer (`silent`); from
// the second the backoff holds as `no_answer`.
// `same`: its attempts in a row that ended the same way (`Failing`); from
// the second the backoff holds as `failing`, which says so and why.
// `tried`: the turn of the Try now that didn't get through, which started it.
// One its file's server refused holds as `cooldown`, `blocked` or `quota`, in no
// line.
const backoffHold = (
  step: StepRef,
  site: string,
  b: Span,
  a: Attempt,
  quiet: number,
  same: Failing | undefined,
  tried?: ReadonlyArray<Tried>,
): Hold => {
  const params = { site, ...(tried === undefined ? {} : { tried }) };
  const rest = {
    since: b.since,
    until: b.until,
    keys: [ownWait(step), ROUTE_KEY],
    startNow: false,
    tryNow: a.identity === "anonymous",
  };
  if (same?.resets === true)
    return {
      code: "quota",
      params: { site, at: rfc3339(b.until) },
      ...rest,
      tryNow: false,
    };
  if (same?.refused !== undefined)
    return {
      code: same.refused === "blocked" ? "blocked" : "cooldown",
      params,
      ...rest,
      ...(a.identity === "anonymous" ? {} : { tryAsAccount: true as const }),
    };
  if (same === undefined || same.times < 2)
    return { code: quiet >= 2 ? "no_answer" : "backoff", params, ...rest };
  const { engine: tool, times, said, waited = LASTING.over } = same;
  return {
    code: "failing",
    params: { ...params, tool, times, ...(said === undefined ? {} : { said }) },
    ...rest,
    ...(times >= LASTING.times && waited >= LASTING.over ? { lasting: true as const } : {}),
  };
};

// A step waiting to try again after an error of its drive's own.  `work`: its
// work folder.
const driveHold = (step: StepRef, work: string, b: Span, a: Attempt): Hold => ({
  code: "drive_error",
  params: { path: path.dirname(work) },
  since: b.since,
  until: b.until,
  keys: [ownWait(step), ROUTE_KEY],
  startNow: false,
  tryNow: a.identity === "anonymous",
});

// A step waiting on its quiet host (routes.ts, host liveness): `no_answer`
// until the host's next check, which Try now brings forward, or while
// another step is the host's trial, until that trial ends.
// `tried`: the turn of the Try now that got no answer, which brought it.
const quietHostHold = (
  site: string,
  q: QuietHold,
  a: Attempt,
  tried?: ReadonlyArray<Tried>,
): Hold => ({
  code: "no_answer",
  params: { site, ...(tried === undefined ? {} : { tried }) },
  since: q.since,
  ...(q.until === undefined ? {} : { until: q.until }),
  keys: q.keys,
  wakes: true,
  startNow: false,
  tryNow: a.identity === "anonymous",
  spends: true,
});
// The origin a step's link names, whose host liveness it shares.
const originOf = (link: string | undefined) => {
  if (link === undefined) return undefined;
  try {
    const o = new URL(link).origin;
    return o === "null" ? undefined : o;
  } catch {
    return undefined;
  }
};
// Whether an attempt's error is the site's own word, which only a host that
// answered gives: a removal, a wall, a refusal, a limit, a final answer or
// a site's error page.  A downloader that read nothing or stopped, a tool
// that never ran and an error of the drive's say nothing of the host.
const answeredBy = (e: DownloaderError) => {
  if (e._tag === "gone") return true;
  if (e._tag === "spawn_error" || ofDrive(e)) return false;
  const c = e.class;
  return (
    c._tag === "wall" ||
    c._tag === "account_check" ||
    c._tag === "final" ||
    c._tag === "cooldown" ||
    c._tag === "not_yet" ||
    (c._tag === "backoff" && c.noAnswer !== true) ||
    (c._tag === "downloader" && c.why === "refused")
  );
};

// What Sites asks Sign-ins (signins.ts): a site's sign-in as an attempt
// starting now uses it, which looks at its sources first; whether it has a
// working one, as its record shows it, which waits for no look; whether the
// user chose its downloads use the sign-in; every working sign-in a site has,
// whichever source holds it; and that the site signed a credential out,
// answered with the site's sign-in after.
export interface SitesSignIns {
  readonly credential: (site: string) => Effect.Effect<SignInState>;
  readonly signedIn: (site: string) => Effect.Effect<boolean>;
  readonly useOf: (site: string) => Effect.Effect<"needed" | "better" | "always">;
  readonly isOff: (site: string) => Effect.Effect<boolean>;
  readonly expire: (credential: Credential) => Effect.Effect<SignInState>;
  readonly lastSeen: (site: string) => Effect.Effect<Credential | undefined>;
  readonly standing: (site: string) => Effect.Effect<ReadonlyArray<Credential>>;
}

// A scratch folder of its own under `root`, in the data folder, named
// `prefix` and more, deleted with whatever it holds when the scope closes.
const scratchFolder = (root: string, prefix: string) =>
  Effect.acquireRelease(
    Effect.orDie(Effect.andThen(files.mkdir(root), files.mkdtemp(path.join(root, prefix)))),
    (dir) => Effect.ignore(files.remove(dir)),
  );

// A read of `b` inside the Flatpak that failed, or left out cookies it
// couldn't decrypt, marked as the Flatpak's, with what its sandbox must
// share for yt-dlp to read the browser that it doesn't yet; none
// where no share would help, as where yt-dlp takes the key from KWallet.
// `desktop`: the environment whose desktop session yt-dlp picks the
// keyring by, which the spawner passes it (`desktopSession`).
export const inFlatpak = (
  read: BrowserRead,
  flatpak: Flatpak,
  b: BrowserSetting,
  desktop: { readonly [k: string]: string | undefined },
): BrowserRead => {
  if (read._tag === "read" && read.undecrypted === undefined) return read;
  const needs = linuxBrowserNeeds(b, desktop);
  // Only a read that found no cookies database can lack a folder; any
  // other can lack only the keyring, else it gets yt-dlp's reason.
  const notFound = read._tag === "unreadable" && read.notFound === true;
  const share = needs === undefined ? undefined : missingShare(flatpak, needs, notFound);
  return { ...read, flatpak: share === undefined ? {} : { share } };
};

// The Browser source's read for Sign-ins: yt-dlp, which Host sets up and
// spawns (Sites hides the tools), exports the browser's store as
// cookies.txt text into a scratch folder under the data folder's `tmp`,
// which each start empties; Sign-ins parses it.  Inside the
// `flatpak`, yt-dlp looks for the browser under the host's config folder,
// since the sandbox's own XDG_CONFIG_HOME is Arroxy's folder under
// `~/.var/app`, and a read it keeps from the browser says what the sandbox
// must share (`inFlatpak`).
export const browserReader =
  (
    host: {
      readonly ensureTool: Host["ensureTool"];
      readonly inUse: Host["inUse"];
      readonly spawner: Host["spawner"];
    },
    dataFolder: string,
    flatpak?: Flatpak,
  ) =>
  (b: BrowserSetting): Effect.Effect<BrowserRead> =>
    Effect.gen(function* () {
      // No step waits on it, so its one call keeps the setup going.
      const tool = yield* host.ensureTool("yt-dlp", yield* now, undefined, { outsideSteps: true });
      if (tool._tag !== "ready")
        return {
          _tag: "unreadable",
          reason: "Arroxy is still setting up yt-dlp",
        } as const;
      yield* host.inUse([tool.ref]);
      const scratch = yield* scratchFolder(path.join(dataFolder, "tmp"), "browser-");
      const read = yield* readBrowserCookies(
        yield* Spawner,
        tool.ref,
        b,
        scratch,
        flatpak?.configHome,
      );
      return flatpak === undefined ? read : inFlatpak(read, flatpak, b, process.env);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(host.spawner, NodeFileSystem.layer)),
      Effect.provideService(SpawnScope, "sites:browser"),
    );

// The browser profiles on the core's computer the Browser source's read
// would find, for Sign-ins' picks: where yt-dlp looks, as the daemon's own
// environment places the user's folders, so a dev or test core looks under
// its own home (`daemonEnvironment`).
export const browserLook = Effect.suspend(() =>
  browserProfiles(process.platform, process.env, os.homedir()),
).pipe(Effect.provide(NodeFileSystem.layer));

// ---- Site pages (ARCHITECTURE.md, Site pages).
//
// What a site shows at an address, read through the site's reader.  `none`:
// the address has no page, a normal answer with its reason.  `problem`: the
// page is known but this read gave none.
export type PageProblem =
  | { readonly _tag: "comments_off" }
  | { readonly _tag: "unreadable"; readonly version: string }
  | { readonly _tag: "gone"; readonly text: string; readonly private: boolean }
  | { readonly _tag: "held"; readonly hold: Hold }
  | { readonly _tag: "empty" }
  | { readonly _tag: "route" };
export type PageRow = Row & { readonly item?: ItemKey };
export type PageAnswer =
  | { readonly _tag: "none"; readonly reason: NoPage }
  // `recognize` alone was asked: the address has a page, and no request was made.
  | { readonly _tag: "seen"; readonly kind: PageKind; readonly canonical: string }
  // A token no answer of this page gave, or one the daemon's start forgot.
  | { readonly _tag: "bad_token" }
  | {
      readonly _tag: "page";
      readonly kind: PageKind;
      readonly canonical: string;
      readonly header?: Header;
      /** The item a channel's page is of, which a person may follow. */
      readonly item?: ItemKey;
      /** The channel a video's page names, which a person may follow from it. */
      readonly channel?: ItemKey;
      readonly rows: ReadonlyArray<PageRow>;
      readonly next?: string;
      readonly unread: number;
    }
  | {
      readonly _tag: "problem";
      readonly kind: PageKind;
      readonly canonical: string;
      readonly problem: PageProblem;
    };
export type CommentsAnswer =
  // Not a video's page Arroxy reads.
  | { readonly _tag: "none" }
  | { readonly _tag: "bad_token" }
  | {
      readonly _tag: "comments";
      readonly canonical: string;
      readonly comments: ReadonlyArray<Comment>;
      readonly next?: string;
      // How many the site says the video has, replies counted: a first read's, where it shows one.
      readonly count?: number;
      readonly unread: number;
    }
  // `comments_off` among them: the video's channel turned its comments off.
  | { readonly _tag: "problem"; readonly canonical: string; readonly problem: PageProblem };
export type SuggestionsAnswer =
  // No reader for the site.
  | { readonly _tag: "none" }
  | { readonly _tag: "suggestions"; readonly suggestions: ReadonlyArray<string> }
  // A newer ask of the site's took this one's place before it went out.
  | { readonly _tag: "replaced" }
  | { readonly _tag: "problem"; readonly problem: PageProblem };
// Reads of one site's pages: at most two at once on a route, 750 ms apart.
const PAGE_RULE: ThumbnailRule = { requests: 2, spacing: [750, 750] };
// How long a page read is kept for Back, in memory, and how many are.
const PAGE_KEPT = 5 * 60 * 1_000_000;
const PAGES_KEPT = 200;
// How many page tokens are remembered, which a client holds the ids of, and
// how many tokens for the rest of a read cut short, each holding its read.
const PAGE_TOKENS = 2000;
const CUT_TOKENS = 200;
// An unmarked empty answer waits this long before its one more try.
const EMPTY_WAIT = 2_000_000;
/** How long one page read may take before it counts as an empty answer. */
const PAGE_STALL = "30 seconds";
/**
 * How long a site may send nothing, while asked for an answer or for more of
 * one, before a request of the core's own fails, in ms.  Long, since a dead
 * connection is found sooner (connections.ts): this ends only a request whose
 * host stays silent, or whose HTTP/1.1 connection died, which would hold its
 * place among the site's requests for good.
 */
const SITE_SILENCE = 60_000;
// The region of the OS's locale, which YouTube.js sends as `gl`.
const regionOfLocale = (locale: string) =>
  /[-_]([A-Za-z]{2})\b/.exec(locale)?.[1]?.toUpperCase() ?? "US";

// How long `signInStands` waits for a site's answer: someone who just said
// yes to the import is waiting for it.
const STANDS_LIMIT = Duration.seconds(10);

// `onKey` wakes the steps held on a key; `sql`, the core's database,
// whose `sites_*` tables Sites alone reads and writes; `stamp`, the core's
// stamp clock (Tasks' `stamp`), which Try now's `tryAt` is read on.
// `rules`, the site rules this core goes by; `engines`, downloaders that
// replace the rules' own, which tests set; `freshBudget`, what fresh offers may hold
// (`FRESH_BUDGET`), `thumbnailBudget`, what the thumbnail cache may
// (`THUMBNAIL_BUDGET`), and `looks`, how its connections are looked at
// (connections.ts), which tests replace.
export const makeSites = Effect.fn(function* (deps: {
  readonly host: Host;
  readonly settings: SitesSettings;
  readonly onProgress: (step: StepRef) => Effect.Effect<void>;
  // The step's probe went quiet or reported again (`quietOf`): a change of
  // its task's wait, never coalesced as progress is.
  readonly onQuiet: (step: StepRef) => Effect.Effect<void>;
  // A notice on the step's task, which its owner keeps once an epoch.
  readonly onNotice: (
    step: StepRef,
    code: string,
    params: { readonly [k: string]: Json },
  ) => Effect.Effect<void>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  // The ready steps held on a key, those readied first ahead, and the offer
  // of one of them again, whatever holds the others (Dispatcher).
  readonly heldOn: (key: string) => ReadonlyArray<StepRef>;
  /** What a person reads of what Arroxy did (log.ts); absent, nothing is told. */
  readonly log?: { readonly tell: Log["tell"] };
  /** What `gate` says of a site did change. */
  readonly gateChanged: (site: string) => Effect.Effect<void>;
  /** The steps that wait in a line, the next to go first. */
  readonly inLines: () => ReadonlyArray<InLine>;
  /** Offers again each step in a line `of` names, whatever holds it. */
  readonly offerLines: (of: (line: string) => boolean) => Effect.Effect<void>;
  /** Every step in this line (`Hold.line`) says something else now (`standing`). */
  readonly lineTold: (line: string) => Effect.Effect<void>;
  readonly reoffer: (step: StepRef) => Effect.Effect<void>;
  readonly dataFolder: string;
  readonly sql: SqlClient.SqlClient;
  readonly stamp: Effect.Effect<Micros, unknown>;
  readonly signIns: SitesSignIns;
  readonly rules: SiteRules;
  readonly engines?: ReadonlyArray<Downloader>;
  readonly freshBudget?: number;
  readonly thumbnailBudget?: number;
  readonly looks?: Looks;
  // The readers of sites' pages, which tests replace.
  readonly pageReaders?: ReadonlyArray<Reader>;
  // Told when a read changed what an item's record shows (a followed
  // channel's newest upload), so its watchers send it again.
  readonly itemChanged?: (item: ItemKey) => Effect.Effect<void>;
}) {
  const { host, settings, onProgress, onQuiet, onNotice, onKey, dataFolder, sql, stamp, signIns } =
    deps;
  const reader = deps.rules[READER];
  const {
    siteOfHost,
    readLink,
    recognize,
    embeddedFrom,
    listKeyOf,
    ofAnAccount,
    ownList,
    itemKeyOf,
    refusedAt,
    pacingOf,
    thumbnailRuleOf,
    homeOf,
    signInRuleOf,
    takesSignIn,
    siteProofOf,
    sponsorBlockOf,
    lyricsOf,
    hostsOf,
    ruled,
  } = reader;
  // Whether a link asks a site for words, by the rules or by its look, as a
  // search page no rule names does.
  const isSearch = (link: string) => {
    const r = recognize(link);
    const u = URL.parse(link);
    return (
      (r._tag === "link" && r.list?.kind === "search") ||
      (u !== null &&
        (segments(u).some((s) => /^search/i.test(s)) ||
          ["q", "query", "search", "search_query", "keyword", "s", "term", "text", "wd"].some((k) =>
            u.searchParams.has(k),
          )))
    );
  };
  const engines = deps.engines ?? reader.downloaders;
  // Which account a sign-in is, as a refused wait compares it: its session
  // cookies, so the site's other cookies rotating, as YouTube's do while a
  // page of it is open, is never another account; all its cookies where
  // the site names none.
  const signInAccount = (c: Credential) => {
    const names = signInRuleOf(c.site)?.session ?? [];
    if (names.length === 0) return c.hash;
    const session = c.cookies
      .filter((k) => names.includes(k.name))
      .map((k) => [k.domain, k.path, k.name, k.value])
      .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
    return createHash("sha256").update(JSON.stringify(session)).digest("hex");
  };
  const freshBudget = deps.freshBudget ?? FRESH_BUDGET;
  // The next stamp.  The clock writes each one it gives (clock.ts); where
  // the database takes no write, as on a full disk, it is told from the time
  // and the last one given here, so no step's end is lost for it.
  let lastStamp = 0;
  const written = Effect.tap(stamp, (s) => Effect.sync(() => void (lastStamp = s)));
  const stamped = Effect.catch(written, () =>
    Effect.map(now, (wall) => (lastStamp = Math.max(lastStamp + 1, wall))),
  );
  // Which downloaders have a turn at a site's links, in order (`orders.ts`).
  const orderFor: OrderFor = (site, shape, identity) =>
    readOrders(
      host.orders(),
      engines.map((d) => d.id),
    )(site, shape, identity);
  // The downloaders a probe of `link` as `identity` tries, in order: the
  // ladder (ARCHITECTURE.md, Engines, "The resolver inside Sites").  A link
  // at a site with an order goes down its order, but one of the shape `video`,
  // as X's Spaces are, goes first to a downloader that claims it as its own,
  // where one does.  Any other link goes down the claims: at a site
  // with a rule, the downloaders that claim it as their own, else the
  // catch-alls, as the fixture site's items are its own downloader's and
  // its media files yt-dlp's generic reader's; elsewhere those, then the
  // ones that may read it, then the catch-alls.  The kind picks no
  // downloader, so an item's offer never depends on it.
  const ladderFor = (link: string, identity: Identity["_tag"]): ReadonlyArray<Downloader> => {
    const read = readLink(link);
    const claimsOf = (c: Claim) => engines.filter((d) => d.claims(link) === c);
    const ruled = !("_tag" in read) && read.rule !== undefined;
    if (!("_tag" in read) && read.rule !== undefined) {
      const shape = shapeOf(read.named);
      const order = orderFor(read.rule.site, shape, identity);
      const own = shape === "video" ? claimsOf("yes")[0] : undefined;
      if (order !== undefined)
        return own !== undefined
          ? [own]
          : order.flatMap((id) => engines.filter((d) => d.id === id));
    }
    const own = claimsOf("yes");
    if (ruled) return own.length > 0 ? own : claimsOf("catch_all");
    return [...own, ...claimsOf("maybe"), ...claimsOf("catch_all")];
  };
  // Whether the manifest refuses `link`, read as it keys: without its
  // trackers, as `recognize` cleans it (ARCHITECTURE.md, Engines, "The core
  // refuses the sites its manifest names").  Asked before a probe, before
  // an attempt's hold, sign-in or slot, at each hop of a share and on the
  // probe's offer, so no engine starts for a refused link and none of
  // Arroxy's own requests reaches a refused site; a redirect an engine
  // follows inside its probe, such as a short link's, is met only at the
  // offer.
  const refused = (link: string) => {
    const read = readLink(link);
    return host.refuses("_tag" in read ? link : read.u.href);
  };
  // Whether the manifest refuses each lyrics API, kept until it changes
  // (`refusalsChanged`): every song's record asks, and a list of them many
  // times at once.
  const lyricsRefusals = new Map<string, boolean>();
  const scope = yield* Effect.scope;
  // Each attempt's fiber, by step, and the fibers that have begun
  // reporting their step's end.  A step runs while its fiber is in
  // `fibers` and not `reported`: from its start until just before its
  // owner's `onEnd`, the time its error takes to be classified included.
  // A fiber leaves `fibers` only once `onEnd` returns, so its owner would
  // otherwise see the step running there.
  const fibers = yield* FiberMap.make<string>();
  const reported = new WeakSet<Fiber.Fiber<unknown, unknown>>();
  // Each step's progress as its attempt last said it, kept past the
  // attempt without its speed, so a paused or waiting step still shows what
  // it has, until the step ends or its task does; its next attempt's first
  // line replaces it.  Only in memory: Tasks keeps the bytes a stopped
  // main download had for the next start (`keepBytes`), and any other step,
  // or one that counts in another unit, shows none after a restart until it
  // runs again.
  const progress = new Map<string, Progress>();
  // The running attempts whose own speed limit may change, until each ends.
  // `changed`: open once it may be another.  `later`: it holds from the next
  // start, as last told (`limitedLater`).
  interface Limited {
    readonly changed: Latch.Latch;
    later: boolean;
  }
  const limited = new Map<string, Limited>();
  // The most each step's attempts reported, in their unit, while the step
  // runs (see `progressOf`).
  const shownMost = new Map<string, { readonly unit: Progress["unit"]; readonly done: number }>();
  // The bytes `fetchInto` cut off an attempt's files, until the attempt ends.
  const cutBack = new Map<string, number>();
  // Since when each probe step running now has been quiet (`ceilinged`),
  // and the site it waits on.
  const quietSteps = new Map<string, { readonly since: Micros; readonly site: string }>();
  // The steps whose running attempt went out past the slots and the cap,
  // as Start now's and the question lane's do, until it is through with the
  // site or moves into its turn: its place at the site and its lease.
  // The steps Back in line moved into their turn (`intoTurn`): every later
  // attempt of their run, at the next downloader or as another identity,
  // goes in its turn too, until the run ends.
  const sentBack = new Set<string>();
  const runningPast = new Map<
    string,
    { readonly pass: Pass; readonly intoSlot: Lease["intoSlot"] }
  >();
  // The most each step's attempts got, by step, in the unit they said it
  // in, until the step ends (a step run again, as a fetch after its file
  // came corrupt, starts from nothing) or its task does: progress is the
  // site answering only past it.
  const reached = new Map<string, Most>();
  // Each fetch's size as its downloader last gave it, by step, marked an
  // estimate while it is the downloader's own and not the site's: kept past
  // the attempt, so the step's pass and delivery weigh by it, until its task
  // ends.
  const sized = new Map<string, { readonly bytes: number; readonly estimate?: true }>();
  // Each step's attempt, running or last ended, as the step's record shows
  // it, kept while the daemon runs; the oldest go past `ATTEMPTS_KEPT`.
  const attempts = new Map<string, AttemptView>();
  // Each step's probe's turns at its ladder (`Tried`), the step's record
  // beside its attempt, kept while the daemon runs as `attempts` are: open
  // while the ladder goes on, through its holds, so a step offered again
  // goes on at the next downloader; ended once the probe ends, or the
  // ladder ends on a hold, which starts it again from its top when it
  // lifts.  An ended ladder's turns stay to show until the next starts.
  // `named`, by identity: the last failure a turn's error code named
  // (`namedOf`), such as gallery-dl's files it can't use, which a ladder no
  // downloader read ends with, whoever answered last.
  // `link`: the one the ladder reads, which a hand-off leaves for another;
  // `nested`: it lists a list inside another.  `refused`: the downloaders whose
  // tool the system wouldn't run, which had no turn and get none in the step's
  // later ladders either, since Windows shows the person a message at each
  // start: until a Try now since (`at`, on the stamp clock), or where every
  // downloader is refused.
  type Trail = {
    link: string;
    nested: boolean;
    turns: Array<Tried>;
    open: boolean;
    named: { [I in Identity["_tag"]]?: Failed };
    // When each downloader's turn was refused without a why, by identity, on
    // the stamp clock.
    refusedAt: { [I in Identity["_tag"]]?: { readonly [engine: string]: Micros } };
    fileRefused?: true; // signed out, as a link to a file alone (`judged`)
    refused: Array<{ readonly engine: string; readonly failure: Failed; readonly at: Micros }>;
  };
  const trails = new Map<string, Trail>();
  // The step's open ladder's turns, a new ladder's where it has none.
  const trailOf = (id: string) => {
    const t = trails.get(id);
    if (t !== undefined && t.open) return t;
    const fresh: Trail = {
      link: t?.link ?? "",
      nested: t?.nested ?? false,
      turns: [],
      open: true,
      named: {},
      refusedAt: {},
      refused: t?.refused ?? [],
    };
    trails.set(id, fresh);
    return fresh;
  };
  // Adds a turn to the step's ladder, with the failure its error names,
  // and gives all its turns.
  const turned = (id: string, t: Tried, named?: Failed): ReadonlyArray<Tried> => {
    const trail = trailOf(id);
    trail.turns.push(t);
    if (named !== undefined) trail.named[t.identity] = named;
    return trail.turns;
  };
  // The main tool's version of each step's running attempt, which its turn's
  // answer is counted under (`countAnswer`).
  const versions = new Map<string, string>();
  // Tells Host a downloader's answer to the step's turn, `ok` or the
  // `TryAnswer`, for the day's usage report count, with what became of its
  // site proof where the turn could ask for one, which a user's own yt-dlp
  // may lack the provider for.  Never a fixture site's.
  const countAnswer = (id: string, a: Attempt, engine: string, answer: string) => {
    const attempt = attempts.get(id);
    const version = versions.get(id) ?? "unknown";
    const mayAsk =
      attempt !== undefined &&
      !version.startsWith("own:") &&
      siteProofOf(a.site)?.identities.includes(a.identity) === true &&
      engines.some((d) => d.id === engine && d.siteProofs === true);
    return FIXTURES.has(a.site)
      ? Effect.void
      : host.answered({
          site: a.site,
          ruled: ruled(a.site),
          downloader: engine,
          version,
          identity: a.identity,
          answer,
          ...(mayAsk ? { siteProof: attempt.siteProof ?? "not_asked" } : {}),
        });
  };
  const trailEnded = (id: string) => {
    const t = trails.get(id);
    if (t !== undefined) t.open = false;
  };
  // The minter whose proof each step's running attempt carried.
  const proofsFrom = new Map<string, number>();
  const minters = yield* makeMinters({
    spawner: host.spawner,
    inUse: host.inUse,
    refused,
    userAgent: SITE_PROOF_AGENT,
  });
  // An attempt's `Run.siteProof`, given only to an identity the site's
  // minter serves: each ask answered by the site's anonymous minter on the
  // attempt's route, and whether a proof was sent recorded on the attempt;
  // an ask answered none is the task's notice, which says why.
  // `mint.tools` absent: the minter couldn't be set up, so every ask gets
  // none and `site_proof_missing`, which a newer BgUtils may fix.
  const siteProofs =
    (
      step: StepRef,
      site: string,
      mint: {
        readonly route: Route;
        readonly client: HttpClient.HttpClient;
        readonly home: string;
        readonly tools: MinterTools | undefined;
      },
    ) =>
    (binding: string) =>
      Effect.gen(function* () {
        const tools = mint.tools;
        const { proof, minter } =
          tools === undefined
            ? { proof: Option.none<string>(), minter: undefined }
            : yield* minters.proof({
                site,
                route: routeKey(mint.route),
                home: mint.home,
                client: mint.client,
                tools,
                binding,
              });
        const id = stepId(step);
        if (Option.isSome(proof) && minter !== undefined) proofsFrom.set(id, minter);
        const a = attempts.get(id);
        if (a !== undefined && a.siteProof !== "sent") {
          attempts.set(id, { ...a, siteProof: Option.isSome(proof) ? "sent" : "none" });
          yield* onProgress(step);
        }
        if (Option.isNone(proof)) yield* onNotice(step, "site_proof_missing", { site });
        return proof;
      });
  // Each running attempt's link and the signal that ends it refused.
  const refusable = new Map<
    string,
    { readonly link: string; readonly refusedNow: Deferred.Deferred<never, DownloaderError> }
  >();
  // When each step given up on in time (`upTo`) first met an outage.
  const outages = new Map<string, Micros>();
  let draining = false;
  // Where each attempt's scratch folder, `<engine>-*`, goes: only Sites
  // writes there, and an attempt deletes its own as it ends.  A crash
  // leaves them, a sign-in's copy in one included, so each start deletes
  // them all, and a crash never leaves a live sign-in behind; one that
  // can't be deleted waits for the next start.
  const scratchRoot = path.join(dataFolder, "tmp");
  yield* Effect.ignore(files.remove(scratchRoot));

  // ---- What a step met before, which its next offer reads.
  // A step's retries live only in `sites_retries`, read as the step is
  // offered, so only steps that met an error cost a row.
  // The downloaders whose own allowance at a site is spent, each until it
  // resets, by site, route and downloader; written through to
  // `sites_cooldowns` with its `downloader`, so a restart reads it back.
  const spentAllowances = new Map<string, { readonly since: Micros; readonly until: Micros }>();
  {
    const at = yield* now;
    // A step's retries written while the clock ran ahead expire no later
    // than if they were written now, their backoff `rebased`, so they
    // still go; every hold itself is rebased as it is read.
    yield* sql`UPDATE sites_retries
      SET expires = max(${at}, coalesce(until - max(0, since - ${at}), ${at}))
        + iif(failing IS NULL, ${FORGET}, ${FORGET_FAILING})
      WHERE expires > max(${at}, coalesce(until - max(0, since - ${at}), ${at}))
        + iif(failing IS NULL, ${FORGET}, ${FORGET_FAILING})`.pipe(Effect.orDie);
    yield* sql`DELETE FROM sites_cooldowns WHERE until <= ${at} AND downloader IS NOT NULL`.pipe(
      Effect.orDie,
    );
    yield* sql`DELETE FROM sites_retries WHERE expires <= ${at}`.pipe(Effect.orDie);
    // One a download still waits on stays until that download ends.
    yield* sql`DELETE FROM sites_identities WHERE at <= ${at - KEEP_IDENTITY}
      AND json_extract(why, '$.wait.held') IS NOT 1`.pipe(Effect.orDie);
    const rows = yield* sql<{
      readonly site: string;
      readonly route: string;
      readonly downloader: string;
      readonly since: number;
      readonly until: number;
    }>`SELECT site, route, downloader, since, until FROM sites_cooldowns
      WHERE downloader IS NOT NULL`.pipe(Effect.orDie);
    for (const { site, route, downloader, since, until } of rows)
      spentAllowances.set(allowanceKey(site, route, downloader), { since, until });
  }
  // A write of what only a later try or the next start reads back, such as
  // a step's retries: what is in force now is in memory or in the hold its
  // owner is told.  Where the database takes no write, as on a full disk, it is
  // gone without, so it never keeps a step's end from its owner.
  const noted = (write: Effect.Effect<unknown, unknown>): Effect.Effect<void> =>
    write.pipe(
      Effect.catch((e) => Effect.logWarning("what Sites keeps for later couldn't be written", e)),
      Effect.asVoid,
    );
  // Whether a step runs, from its start until its end is reported (see `fibers`).
  const isRunning = (id: string) =>
    Option.match(FiberMap.getUnsafe(fibers, id), {
      onNone: () => false,
      onSome: (f) => !reported.has(f),
    });
  const accounts = yield* makeSiteAccounts({
    sql,
    noted,
    same: (site, from, to) => gates.sameAccount(site, from, to),
    standing: signIns.standing,
    works: signIns.signedIn,
    maybeAnother: (site, id) => gates.dropRaised(site, id),
  });
  // The site signed `credential` out.  Its sign-in after, as Sign-ins says it.
  const signedOutBySite = (credential: Credential) =>
    Effect.tap(signIns.expire(credential), () => accounts.ended(credential));
  const gates: SiteGates = yield* makeSiteGates({
    sql,
    stamped,
    noted,
    onKey,
    told: deps.lineTold,
    // Each, not the first alone: one that may not use the account keeps its place.
    goOn: ({ site, route }, as): Effect.Effect<void> =>
      Effect.gen(function* () {
        if (as === signedOut && (yield* signIns.credential(site))._tag !== "signed_in") return;
        yield* deps.offerLines((line) => {
          const of = gates.standing(line).of;
          return of.site === site && of.route === route && of.as === as;
        });
      }),
    changed: deps.gateChanged,
    log: (change) => deps.log?.tell({ of: "site", ...change }) ?? Effect.void,
    ruleOf: pacingOf,
  });
  const accountTries = yield* makeAccountTries({
    sql,
    now,
    stamped,
    running: isRunning,
    noted,
    onKey,
  });
  // The list task whose entry step `s` looks up: `fromList`, or the step's own
  // task, which walks it.  None for any other step.
  const listOf = (s: StepRef, fromList: string | undefined) =>
    s.on === undefined ? fromList : s.task;
  const listAccounts = makeListAccounts();
  // An album can list ordinary YouTube watch links.
  const albums = new Set<string>();
  // How many of a list's missing Music tracks in a row its walk and the tasks
  // it adds didn't get signed in either.  Four end the asking, so a list of
  // removed videos can't spend the account, while an album that plays only
  // for an account comes whole.  Those already out then still finish.
  const musicMisses = new Map<string, number>();
  const asksAccount = (list: string) => (musicMisses.get(list) ?? 0) < 4;
  // The account of the list step `s` is an entry of (`listOf`), if of one.
  const listAccountOf = (
    s: StepRef,
    fromList: string | undefined,
    on: { readonly site: string; readonly route: string },
    c: Credential,
  ): ListAccount | undefined => {
    const list = listOf(s, fromList);
    return list === undefined ? undefined : { list, ...on, account: signInAccount(c) };
  };
  // Every spent allowance `rebased` at `at`, as when the clock was set back
  // while this daemon ran.
  const rebaseAllowances = (at: Micros) =>
    Effect.gen(function* () {
      for (const [key, s] of spentAllowances)
        if (s.since > at) {
          const r = rebased(s, at);
          spentAllowances.set(key, r);
          const [site, route, engine] = key.split("\0");
          yield* noted(sql`UPDATE sites_cooldowns SET since = ${r.since}, until = ${r.until}
            WHERE site = ${site!} AND route = ${route!} AND downloader = ${engine!}`);
        }
    });
  // The downloader's allowance at the site if it still stands at `at`.
  const standingAllowance = (site: string, route: string, engine: string, at: Micros) => {
    const key = allowanceKey(site, route, engine);
    const had = spentAllowances.get(key);
    if (had === undefined) return undefined;
    if (had.until > at) return had;
    spentAllowances.delete(key);
    return undefined;
  };
  // A downloader's allowance at a site spent until `until`, kept for the
  // route it ran on; one that already stands keeps the later end.
  const recordAllowance = (site: string, route: string, engine: string, until: Micros) =>
    Effect.gen(function* () {
      const key = allowanceKey(site, route, engine);
      const at = yield* now;
      yield* rebaseAllowances(at);
      const end = Math.max(until, standingAllowance(site, route, engine, at)?.until ?? 0);
      spentAllowances.set(key, { since: at, until: end });
      yield* noted(sql`INSERT OR REPLACE INTO sites_cooldowns
        (site, route, identity, request, downloader, since, until, stamp)
        VALUES (${site}, ${route}, NULL, NULL, ${engine}, ${at}, ${end}, ${yield* stamped})`);
    });
  // The user's own key for a site, given to the downloader that takes it.
  const siteKeyOf = (site: string, engine: string) =>
    engines.some((d) => d.id === engine && d.ownKeys?.includes(site) === true)
      ? settings.siteKey(site).pipe(Effect.orDie)
      : Effect.succeed(undefined);
  // The wait for a downloader's allowance, until it resets or the user's own
  // key for the site is set (`siteKeyChanged`), with the turns of the
  // lookup's ladder that ended on it.
  const allowanceHold = (
    site: string,
    engine: string,
    at: Micros,
    until: Micros,
    tried?: ReadonlyArray<Tried>,
  ) =>
    Effect.gen(function* (): Effect.fn.Return<Hold> {
      return {
        code: "allowance",
        params: {
          site,
          engine,
          at: rfc3339(until),
          own: (yield* siteKeyOf(site, engine)) !== undefined,
          ...(tried === undefined || tried.length === 0 ? {} : { tried: wireTried(tried) }),
        },
        since: at,
        until,
        keys: [allowanceWakeKey(site, engine)],
        startNow: false,
        tryNow: false,
      };
    });

  // A step's retries at `at`, none once it got an answer or stayed quiet
  // past `expires`.  A step of a later epoch than its task's rows ends
  // them, as Retry's restart does.
  // A playback's steps keep retries of their own: a play or a caption fetch
  // that backs off or finds its data stale says nothing of the task's real
  // fetch or subtitles.
  // A list's look-up of one entry keeps its own, so one that fails neither
  // holds its siblings nor counts for them.
  const retryRowOf = (step: StepRef) =>
    step.playing === true
      ? `${step.kind}:play`
      : step.on === undefined
        ? step.kind
        : `${step.kind}.${step.on}`;
  const retriesOf = (step: StepRef, at: Micros) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        readonly epoch: number;
        readonly step: string;
        readonly backoffs: number;
        readonly reprobes: number;
        readonly drive: number;
        readonly drive_folder: string | null;
        readonly since: number | null;
        readonly until: number | null;
        readonly stamp: number | null;
        readonly route: string | null;
        readonly expires: number;
        readonly failing: string | null;
      }>`SELECT epoch, step, backoffs, reprobes, drive, drive_folder, since, until, stamp, route, expires, failing
        FROM sites_retries WHERE task = ${step.task}`.pipe(Effect.orDie);
      if (rows.some((r) => r.epoch < step.epoch))
        yield* sql`DELETE FROM sites_retries WHERE task = ${step.task} AND epoch < ${step.epoch}`.pipe(
          Effect.orDie,
        );
      const r = rows.find(
        (x) => x.epoch === step.epoch && x.step === retryRowOf(step) && x.expires > at,
      );
      if (r === undefined) {
        // The step's count of requests that got no answer lives no longer
        // than the retries it was kept with (`FORGET`).
        silent.delete(stepId(step));
        return noRetries;
      }
      const retries: Retries = {
        backoffs: r.backoffs,
        reprobes: r.reprobes,
        drive: r.drive,
        ...(r.drive_folder === null ? {} : { driveFolder: r.drive_folder }),
        ...(r.since === null || r.until === null || r.stamp === null || r.route === null
          ? {}
          : { backoff: { since: r.since, until: r.until, stamp: r.stamp, route: r.route } }),
        ...(r.failing === null ? {} : { failing: JSON.parse(r.failing) as Failing }),
      };
      if (retries.backoff === undefined || retries.backoff.since <= at) return retries;
      const moved: Retries = { ...retries, backoff: rebased(retries.backoff, at) };
      yield* keepRetries(step, moved, at);
      return moved;
    });
  const forgetRetries = (step: StepRef) =>
    noted(sql`DELETE FROM sites_retries
      WHERE task = ${step.task} AND epoch = ${step.epoch} AND step = ${retryRowOf(step)}`);
  // Writes a step's retries, and drops every step's whose time is up.
  const keepRetries = (step: StepRef, r: Retries, at: Micros) =>
    noted(
      Effect.andThen(
        sql`DELETE FROM sites_retries WHERE expires <= ${at}`,
        sql`INSERT INTO sites_retries
        (task, epoch, step, backoffs, reprobes, drive, drive_folder, since, until, stamp, route,
          expires, failing)
        VALUES (${step.task}, ${step.epoch}, ${retryRowOf(step)}, ${r.backoffs}, ${r.reprobes}, ${r.drive}, ${r.driveFolder ?? null},
          ${r.backoff?.since ?? null}, ${r.backoff?.until ?? null}, ${r.backoff?.stamp ?? null},
          ${r.backoff?.route ?? null}, ${Math.max(at, r.backoff?.until ?? at) + (r.failing === undefined ? FORGET : FORGET_FAILING)},
          ${r.failing === undefined ? null : JSON.stringify(r.failing)})
        ON CONFLICT (task, epoch, step) DO UPDATE SET backoffs = excluded.backoffs,
          reprobes = excluded.reprobes, drive = excluded.drive, drive_folder = excluded.drive_folder, since = excluded.since, until = excluded.until,
          stamp = excluded.stamp, route = excluded.route, expires = excluded.expires,
          failing = excluded.failing`,
      ),
    );
  // A step's end that leaves nothing to retry, done, failed or gone,
  // forgets its retries before its owner hears of it.
  const closing =
    <E extends { readonly _tag: string }>(step: StepRef, onEnd: (e: E) => Effect.Effect<void>) =>
    (e: E) =>
      e._tag === "done" || e._tag === "failed" || e._tag === "gone"
        ? Effect.andThen(
            Effect.andThen(
              Effect.sync(() => {
                handing.delete(stepId(step));
                followed.delete(stepId(step));
                accountChecks.delete(stepId(step));
                silent.delete(stepId(step));
                failedTries.delete(stepId(step));
                reached.delete(stepId(step));
                backToSignedOut.delete(stepId(step));
                progress.delete(stepId(step));
                shownMost.delete(stepId(step));
                trailEnded(stepId(step));
              }),
              forgetRetries(step),
            ),
            onEnd(e),
          )
        : onEnd(e);

  // What a step that goes out as `identity` waits for at the gate of `site`.
  // Never Try now on a limit that resets: a try sooner can only fail.  Nor on a signed-in step: a site that
  // told an account to stop gets no request from it until the time is up.
  // A block says only that the site refused this network, or, at a site
  // that demands a site proof, this network or the request: the tool's
  // words don't tell the two apart.
  // What holds a line, `now`, as each step in it says it: a wait that wakes,
  // since the gate wakes the line once its first may go.
  const lineHold = (line: string, of: LineOf, now: Standing): Hold => {
    const { site } = of;
    const identity = of.as === signedOut ? "anonymous" : "signed_in";
    const waits = {
      line,
      byLine: true,
      keys: [line, ROUTE_KEY],
      wakes: true,
      spends: true,
    } as const;
    switch (now._tag) {
      case "full":
        // No time: it lifts when one of the site's requests ends, which can
        // take as long as a download.
        return {
          code: "pacing",
          params: { site, cap: true },
          since: now.since,
          startNow: true,
          tryNow: false,
          ...waits,
        };
      case "pause":
      case "hour":
        return {
          code: "pacing",
          params: { site, cap: false, ...(now._tag === "hour" ? { hour: true } : {}) },
          since: now.since,
          until: now.until,
          startNow: false,
          tryNow: false,
          ...waits,
        };
      // It waits on the trial, and nothing passes it.
      case "trying":
        return {
          code: "after_trial",
          params: { site },
          since: now.since,
          startNow: false,
          tryNow: false,
          ...waits,
        };
      case "closed": {
        const pressable =
          identity === "anonymous" || now.resets
            ? { tryNow: !now.resets }
            : { tryNow: false, tryAsAccount: true as const };
        if (now.why === "bot_check" || now.why === "unclear") {
          // As an account it may be the sign-in that ended, where there is no
          // way to ask the site.
          const signIn =
            identity === "anonymous"
              ? takesSignIn(site)
              : signInRuleOf(site)?.stillSignedIn === undefined;
          return {
            code: "turned_away",
            params: {
              site,
              ...(now.why === "bot_check" ? { bot: true } : {}),
              ...(signIn ? { signIn: true } : {}),
              tried: wireTried(now.tried ?? []),
            },
            since: now.since,
            until: now.until,
            check: { last: now.since, next: now.until },
            startNow: false,
            ...pressable,
            ...waits,
          };
        }
        // Only a step as the one tried hears of the try: another, as one
        // signed in, wasn't.  Else a block names the tries, the account's
        // included, that led to it (`accountTries`).
        const tried = now.tried?.every((t) => t.identity === identity)
          ? now.tried
          : now.why === "blocked" && identity === "anonymous"
            ? accountTries.triedAt(of)
            : undefined;
        const params = { site, ...(tried === undefined ? {} : { tried }) };
        return {
          ...(now.resets
            ? { code: "quota" as const, params: { site, at: rfc3339(now.until) } }
            : now.why === "blocked"
              ? {
                  code: "blocked" as const,
                  params: { ...params, proof: siteProofOf(site) !== undefined },
                }
              : { code: "cooldown" as const, params }),
          since: now.since,
          until: now.until,
          startNow: false,
          ...pressable,
          ...waits,
        };
      }
    }
  };
  // The Try now of each task that its person let go out as their account, by its
  // stamp and epoch, with the account they risk at each site.  In memory alone:
  // one a restart finds unused asks them again.
  const asAccount = new Map<
    string,
    {
      readonly epoch: number;
      readonly tryAt: Micros;
      readonly at: ReadonlyMap<string, Account>;
    }
  >();
  // The yes that the step's Try now is at `site`, with the account it is for.
  const yesAt = (step: StepRef, site: string, tryAt: Micros | undefined) => {
    const yes = asAccount.get(step.task);
    const account = yes?.tryAt === tryAt ? yes?.at.get(site) : undefined;
    return account === undefined ? undefined : { account, epoch: yes!.epoch };
  };
  // The step's Try now as a request to `site` that goes out as `as` makes it:
  // one pressed for the account there is no press for anyone else, nor for the
  // task once it is started over.
  const pressOf = (step: StepRef, site: string, as: Account, tryAt: Micros | undefined) => {
    const yes = yesAt(step, site, tryAt);
    return yes === undefined
      ? { tryAt }
      : yes.account === as && yes.epoch === step.epoch
        ? { tryAt, accountOk: true as const }
        : { tryAt: undefined };
  };
  // The same as the account `site` has now, or signed out.  That account is
  // read only where a yes names it: reading a sign-in may have the system ask
  // the person to unlock their browser's.
  const pressAt = (step: StepRef, site: string, tryAt: Micros | undefined) =>
    Effect.suspend(() =>
      yesAt(step, site, tryAt) === undefined
        ? Effect.succeed({ tryAt })
        : Effect.map(accountAt(site, "signed_in"), (as) => pressOf(step, site, as, tryAt)),
    );
  const useOtherSites = Effect.flatMap(Effect.orDie(settings.otherSites), gates.setOthers);
  yield* useOtherSites;
  const inLine = (w: Wait): Hold => lineHold(w.line, gates.standing(w.line).of, w.standing);
  // Whom a request to `site` goes out as there.
  const accountAt = (site: string, identity: Identity["_tag"]): Effect.Effect<Account> =>
    identity === "anonymous"
      ? Effect.succeed(signedOut)
      : Effect.flatMap(signIns.credential(site), (st) =>
          st._tag === "signed_in" ? accounts.idOf(st.credential) : Effect.succeed("signed_in"),
        );
  // A page or a picture Arroxy shows, which has limits of its own elsewhere
  // and only stops while its site is closed.
  const shown: Ask = { kind: "play", as: signedOut };

  // Whether the site has no working sign-in, for good as far as Sign-ins
  // knows: never while a read of the browser is still to say.
  const withoutSignInNow = (site: string) =>
    Effect.map(signIns.credential(site), (s) => s._tag !== "signed_in" && s.pending !== true);

  // Who a probe goes out as: the identity its task's steps for the item
  // switched to, else signed in where the user chose that for the site or
  // every site, or where the site's rule says so and it has a working
  // sign-in; anonymous otherwise.  An anonymous row that kept `chosen` is the
  // user's own signed-in start given way to once (`withoutSignIn`): no account
  // was tried, so the item isn't switched.
  const whoFor = (step: StepRef, site: string, key: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<{
        readonly identity: string;
        readonly why: string | null;
      }>`SELECT identity, why FROM sites_identities
        WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${key}`.pipe(Effect.orDie);
      const row = rows[0]?.identity;
      // The account a bare refusal sent it on with is gone: signed out again,
      // but a link to a file waits for one, once refused so.
      const switched = row === "signed_in" ? keptWhy(rows[0]?.why) : undefined;
      const bare = switched?.bare;
      if (switched?.botCheck === true && (yield* withoutSignInNow(site)))
        return yield* signedOutAgain(step, site, key);
      if (
        bare !== undefined &&
        (yield* withoutSignInNow(site)) &&
        (bare.file !== true ||
          (yield* accountTries.openedSince({ task: step.task, item: key }, bare.since)))
      )
        return yield* signedOutAgain(step, site, key);
      // An upgrade for a better file whose sign-in is gone while the step
      // waited goes back to the offer made without it, never to a wait for a
      // sign-in the user was never asked for.
      if (
        row === "signed_in" &&
        rows[0]?.why?.includes('"upgrade":true') === true &&
        (yield* withoutSignInNow(site))
      ) {
        yield* keepWho(step, key, "anonymous", yield* now);
        return { key, identity: "anonymous", switched: true } satisfies Who;
      }
      // Nor is one that waited signed out, unless a site refused an account.
      const kept = row === "anonymous" ? keptWhy(rows[0]?.why) : undefined;
      if (kept?.why === "chosen" || (kept?.wait !== undefined && kept.refusedSignIn === undefined))
        return { key, identity: "anonymous", switched: false } satisfies Who;
      if (row === "signed_in" || row === "anonymous")
        return { key, identity: row, switched: true } satisfies Who;
      return yield* startsAs(site, key);
    });
  // Who an item that never switched goes out as.
  const startsAs = (site: string, key: string) =>
    Effect.gen(function* () {
      const signedIn =
        (yield* signIns.useOf(site)) === "always" ||
        (signInRuleOf(site)?.startSignedIn === true &&
          (yield* signIns.credential(site))._tag === "signed_in");
      return {
        key,
        identity: signedIn ? "signed_in" : "anonymous",
        switched: false,
        starts: true,
      } as Who;
    });
  // An item a bare refusal sent on to the account goes out signed out again,
  // from its ladder's top: as whom.  A row that can't be dropped, as on a full
  // disk, lets no account out: each try asks `accountTurn` first.
  const signedOutAgain = (step: StepRef, site: string, key: string) =>
    Effect.gen(function* () {
      yield* noted(dropWho(step, key));
      yield* accountTries.left((s) => s === stepId(step));
      trailEnded(stepId(step));
      return yield* startsAs(site, key);
    });
  // `Hold.followsUse` of a look-up of the item `key` at `site`, held by `h`,
  // which Try now passes only where the step went signed out (`lineHold`).  Who
  // it goes out as is read by `site`, so another site's block, as that of a
  // page's video, doesn't follow the use there; nor does one of an item that
  // kept an identity, which `whoFor` reads before any use.  A failed read
  // drops the mark: nothing may die on the way to the step's owner.
  // `starts`: what `whoFor` read of it in this offer, which one that only waits
  // for its turn left as it was.
  const refusalCodes = new Set<Hold["code"]>(["blocked", "cooldown", "quota"]);
  const followsUse = (step: StepRef, site: string, key: string, h: Hold, starts?: boolean) =>
    // One in a line may be blocked later, when nobody asks for it again.
    h.line === undefined
      ? h.code !== "blocked" || !h.tryNow || h.params.site !== site
        ? Effect.succeed(false)
        : unkept(step, key)
      : gates.standing(h.line).of.site !== site
        ? Effect.succeed(false)
        : refusalCodes.has(h.code) || starts === undefined
          ? unkept(step, key)
          : Effect.succeed(starts);
  // Whether nothing is kept of how the item goes out.
  const unkept = (step: StepRef, key: string) =>
    sql`SELECT 1 FROM sites_identities
          WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${key}`.pipe(
      Effect.map((rows) => rows.length === 0),
      Effect.orElseSucceed(() => false),
    );
  // The key a link's steps keep their identity by (`Who`): the item asked for
  // (`item`), else the item or list the link names, else the link.
  const whoKeyOf = (link: string, item?: ItemKey) => {
    const r = recognize(link);
    const named = item ?? (r._tag === "link" ? (r.item ?? r.list?.key) : undefined);
    return JSON.stringify(named === undefined ? ["link", link] : [named.site, named.id]);
  };
  // The site a probe that kept its identity by `key` asked, which data an
  // older core made says no other way.
  const siteOfWho = (key: string) => {
    const [site, id] = JSON.parse(key) as [string, string];
    if (site !== "link") return site;
    const r = recognize(id);
    return r._tag === "link" ? r.site : "";
  };
  // Whether two sites may share an account's cookies: one site, or hosts of
  // one domain, as a page's and its media host's.
  const oneAccount = (a: string, b: string) =>
    a === b ||
    hostsOf(a).some((x) => {
      const domain = getDomain(x, { allowPrivateDomains: true });
      return (
        domain !== null &&
        hostsOf(b).some((y) => getDomain(y, { allowPrivateDomains: true }) === domain)
      );
    });
  // Whose limit one `host` gave a step at `site` is: another site's, as a
  // page's video's, but the step's own for a host of its own domain that no
  // rule names, which its pages and its account share, or for one not known.
  const limitedSite = (site: string, host: string | undefined) => {
    const of = host === undefined ? site : siteOfHost(host);
    return !ruled(of) && oneAccount(site, of) ? site : of;
  };
  // Who a fetch at `site` goes out as: the identity its data was probed as,
  // whatever the task's steps for the item switched to since, which its data
  // never answers for; switched once the task's steps for the item have.
  // Data probed signed in at another site, as at the page or by the list that
  // shows a video of `site`'s, says nothing of an account at `site`: the
  // fetch goes out as a probe of its own link would, with an account only
  // where `site`'s use is `always` or once `site` refused.  Data probed
  // signed out is fetched signed out, `always` or not.
  const fetchWho = (step: StepRef, site: string, d: FetchData): Effect.Effect<Who> =>
    d.identity === "signed_in" && !oneAccount(d.signedInAt ?? siteOfWho(d.who), site)
      ? whoFor(step, site, whoKeyOf(d.link))
      : Effect.map(
          sql`SELECT 1 FROM sites_identities
            WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${d.who}`.pipe(
            Effect.orDie,
          ),
          (rows): Who => ({ key: d.who, identity: d.identity, switched: rows.length > 0 }),
        );
  // Who each task's last fetch of its main output went out as, while the core runs.
  const fetchedAs = new Map<string, Who["identity"]>();
  // The site a fetch of an item of `itemSite` asks.  Data its look-up got with
  // an account at its own link's site goes out there: an entry's item is its
  // list's, whichever site shows it.
  const fetchSite = (itemSite: string, d: FetchData): string => {
    const read = readLink(d.link);
    return "_tag" in read || read.site !== d.signedInAt ? itemSite : d.signedInAt;
  };
  // Switches the task's steps for an item to the other identity, once,
  // with why, where it is to the sign-in (`keepWho`); away from it, only an
  // account the site refused (`refusedSignIn`), so a wait the anonymous
  // attempt ends on never asks it again, after a reprobe or a restart too.
  const switchWho = (step: StepRef, who: Who, at: Micros, why?: SignInWhy) =>
    keepWho(
      step,
      who.key,
      who.identity === "signed_in" ? "anonymous" : "signed_in",
      at,
      who.identity === "signed_in" && why?.refusedSignIn === undefined ? undefined : why,
    );
  // Records that the task's steps for an item go out as `identity`, as a
  // switch does, with `why`, why it is the sign-in and the turns before it,
  // kept in `sites_identities.why`; a later switch replaces it.  The
  // sign-in's hold reads it to say why, after a restart too.
  const writeWho = (
    step: StepRef,
    key: string,
    identity: Identity["_tag"],
    at: Micros,
    why?: SignInWhy,
  ) =>
    sql`INSERT INTO sites_identities (task, epoch, item, identity, at, why)
      VALUES (${step.task}, ${step.epoch}, ${key}, ${identity}, ${at},
        ${why === undefined ? null : JSON.stringify(why)})
      ON CONFLICT (task, item) DO UPDATE SET epoch = excluded.epoch,
        identity = excluded.identity, at = excluded.at, why = excluded.why`;
  const keepWho = (...as: Parameters<typeof writeWho>) =>
    writeWho(...as).pipe(Effect.orDie, Effect.asVoid);
  // The fetches whose item was looked up again since a probe would go out
  // signed out, while the core runs and no bytes have come (`attemptAs`).
  const backToSignedOut = new Set<string>();
  // When each step's sign-in hold began, on the stamp clock Try now's `tryAt`
  // is read on, kept while the daemon runs: a Try now older than it is no
  // answer to this hold.
  const signInStamps = new Map<string, Micros>();
  // The why an item's row kept for the task's steps.
  const whyOf = (step: StepRef, key: string) =>
    Effect.map(
      sql<{ readonly why: string | null; readonly at: Micros }>`SELECT why, at
        FROM sites_identities
        WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${key}`.pipe(Effect.orDie),
      (rows) => {
        const why = keptWhy(rows[0]?.why);
        return why?.refusedSignIn === undefined ? why : { refusedAt: rows[0]!.at, ...why };
      },
    );
  // What a step's hold for a sign-in says it waits for: the reason kept with
  // the switch, else, for an item that never switched, that the user chose
  // signed-in downloads.
  const signInHeld = (step: StepRef, who: Who | undefined, st: SignInState) =>
    Effect.gen(function* (): Effect.fn.Return<{
      readonly why: HeldWhy;
      readonly tried: ReadonlyArray<Tried>;
      readonly refusedSignIn?: string;
      readonly refusedAt?: Micros;
      readonly passed?: true;
      readonly orGone?: true;
      readonly orFails?: Failed;
      readonly bare?: SignInWhy["bare"];
    }> {
      if (st._tag === "expired") return { why: "expired", tried: [] };
      const kept = yield* whyOf(step, who?.key ?? "");
      if (kept !== undefined) return kept;
      return { why: who?.switched === true ? "unknown" : "chosen", tried: [] };
    });
  // Forgets who the task's steps for an item go out as.
  const dropWho = (step: StepRef, key: string) => sql`DELETE FROM sites_identities
    WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${key}`;
  // Takes an item's signed-in identity away from its steps, once: a switch
  // Arroxy made leaves, so the item is signed out again; a signed-in start
  // the user chose gives way to an anonymous one.
  const withoutSignIn = (step: StepRef, who: Who, at: Micros) =>
    who.switched
      ? dropWho(step, who.key).pipe(Effect.orDie, Effect.asVoid)
      : keepWho(step, who.key, "anonymous", at, { why: "chosen", tried: [] });
  // The offers made without the sign-in whose step went on signed in
  // because the user chose a better file (`sign_in_use`): if the signed-in
  // attempt fails, the signed-out offer stands.
  const betterKept = new Map<string, Probed>();
  // Whether the site's sign-in is the account it refused the item.
  const refusedThis = (
    st: SignInState,
    why: { readonly refusedSignIn?: string; readonly passed?: true },
  ) =>
    st._tag === "signed_in" &&
    why.passed !== true &&
    why.refusedSignIn !== undefined &&
    why.refusedSignIn === signInAccount(st.credential);
  // Waiting for a sign-in to the site: only a person lifts it, by signing
  // in, which "site signed in" says; one only the browser could bring is
  // asked for again when Sign-ins says.
  // `why`: what the sign-in is for, with the turns before it, as the hold
  // says it to every client; `tryNow`: with no sign-in there, a hold whose
  // cause Arroxy only inferred (`unknown`, `connection`) or the user chose is
  // one Try now passes, by trying the item without the sign-in; with the
  // account the site refused there, by asking once more with it.
  const signInHold = (
    site: string,
    at: Micros,
    st: SignInState,
    why: {
      readonly why: HeldWhy;
      readonly tried: ReadonlyArray<Tried>;
      readonly refusedSignIn?: string;
      readonly passed?: true;
      readonly orGone?: true;
      readonly orFails?: Failed;
      readonly bare?: SignInWhy["bare"];
    },
    probing = false,
  ): Hold => ({
    code: "sign_in",
    params: {
      site,
      // With no account there, what it waits for is any that may see it.
      why: st._tag === "signed_in" ? why.why : (withNoAccount[why.why] ?? why.why),
      tried: wireTried(why.tried),
    },
    since: at,
    ...(st._tag !== "signed_in" && st.askAgainAt !== undefined ? { until: st.askAgainAt } : {}),
    keys: [
      signInKey(site),
      ...(endWithoutSignIn(why) === undefined ? [] : [saidKey(site)]),
      // What tells it from a wait the sign-in there would lift, which it says
      // nothing of (`spends`).
      ...(refusedThis(st, why) ? [`refused:${site}:${why.refusedSignIn}`] : []),
    ],
    startNow: false,
    tryNow: refusedThis(st, why) ? accountRefusals.has(why.why) : probing && triable.has(why.why),
    ...(refusedThis(st, why) ? { spends: true } : {}),
  });
  // Try now on an item that waits for another account than the one the site
  // refused, which is there still: the refusal is passed, so the item goes
  // out with that account from its ladder's top, as with a new one, and what
  // the site answers decides anew.
  const triesRefused = (step: StepRef, site: string, who: Who, tryAt: Micros | undefined) =>
    Effect.gen(function* () {
      if (tryAt === undefined || who.identity !== "signed_in") return;
      const kept = yield* whyOf(step, who.key);
      if (kept === undefined || !accountRefusals.has(kept.why)) return;
      if (!refusedThis(yield* signIns.credential(site), kept) || tryAt <= kept.refusedAt!) return;
      yield* keepWho(step, who.key, "signed_in", yield* now, { ...kept, passed: true });
      trailEnded(stepId(step));
    });
  // The main tool of a downloader by its id.
  const toolOf = (engine: string): ToolName | undefined => {
    const d = engines.find((x) => x.id === engine);
    return d === undefined ? undefined : mainTool(d);
  };
  // The downloaders a newer version of which may read what `turns`, those
  // the link had as `identity`, couldn't: the link's ladder's, and one that
  // had its turn by a hand-off.
  const readersOf = (link: string, identity: Identity["_tag"], turns: ReadonlyArray<Tried>) => [
    ...new Set([
      ...ladderFor(link, identity).map((d) => d.id),
      ...turns.filter((t) => t.identity === identity).map((t) => t.engine),
    ]),
  ];
  // Which of a site's downloads tries again first, by what they wait for and
  // who reads them: each set of downloaders has versions of its own.
  const tries = makeTries(UNREAD_PACES);
  // Each group's paces go on where its newest try left them, as long as one
  // of it still waits or was trying.
  {
    const rows = yield* sql<{ readonly why: string }>`SELECT why FROM sites_identities
      WHERE json_extract(why, '$.wait.pace.key') IS NOT NULL`.pipe(Effect.orDie);
    const waits = rows.flatMap(({ why }) => {
      const kept = keptWhy(why);
      const pace = kept?.wait?.pace;
      return kept === undefined || waitingOf(kept) !== "page_unread" || pace === undefined
        ? []
        : [{ pace, stamp: kept.wait!.stamp }];
    });
    for (const { pace } of waits.toSorted((a, b) => a.stamp - b.stamp))
      tries.resume(pace.key, pace);
  }
  // One group of downloads that wait for a newer downloader.
  const triesKey = (site: string, route: string, readers: ReadonlyArray<string>) =>
    `again:page_unread:${site}:${route}:${readers.join("+")}`;
  // The steps trying again now, until their probe ends or they wait again.
  // `hold`: the one the try is to get past.
  type Trying = {
    // Its group's, where others wait for how it ends.
    readonly key?: string | undefined;
    // A person's Try now sent it, which lengthens no wait.
    readonly pressed?: boolean | undefined;
  };
  const trying = new Map<string, Trying & { readonly hold: Hold }>();
  // What each step whose fetch is over waits for its folder's drive for, by step.
  const driveWaits = new Map<string, Hold>();
  // None waits by the paces of `key` any more.
  const unpace = (key: string) =>
    noted(sql`UPDATE sites_identities SET why = json_remove(why, '$.wait.pace')
      WHERE json_extract(why, '$.wait.pace.key') = ${key}`);
  // Tells the others `id`'s attempt ended, and how.
  const tryEnded = (id: string, t: Trying, how: "through" | "same" | "other") =>
    Effect.gen(function* () {
      trying.delete(id);
      if (t.key === undefined) return;
      const mine = tries.ended(t.key, id, how, yield* now, yield* stamped);
      if (!mine) return;
      // Through, the others go now, so a restart holds none to the gap.
      if (how === "through") yield* unpace(t.key);
      yield* onKey(t.key);
    });
  // Ended, a task keeps no group's paces, so none waits by them once the last
  // of the group is gone.
  const dropPaces = (task: string) =>
    Effect.gen(function* () {
      const kept = yield* sql<{ readonly key: string }>`
        SELECT DISTINCT json_extract(why, '$.wait.pace.key') AS key FROM sites_identities
        WHERE task = ${task} AND json_extract(why, '$.wait.pace.key') IS NOT NULL`;
      if (kept.length === 0) return;
      yield* sql`UPDATE sites_identities SET why = json_remove(why, '$.wait.pace')
        WHERE task = ${task} AND json_extract(why, '$.wait.pace.key') IS NOT NULL`;
      for (const { key } of kept) {
        const others = yield* sql`SELECT 1 FROM sites_identities
          WHERE json_extract(why, '$.wait.pace.key') = ${key} LIMIT 1`;
        if (others.length > 0) continue;
        tries.forget(key);
      }
    }).pipe(Effect.orDie);
  // Whether a downloader that couldn't read the page, as `tried` says, has a
  // newer version: another's says nothing of the page.
  const readerUpdated = (tried: ReadonlyArray<Tried>, had: Versions, now_: Versions) =>
    updated(
      had,
      now_,
      tried.filter((t) => t.answer === "unreadable").map((t) => t.engine),
    );
  // The versions `readers` run now; one whose tool isn't set up has none.
  const versionsNow = (readers: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const all: Record<string, string> = {};
      for (const id of readers) {
        const tool = toolOf(id);
        const version = tool === undefined ? "" : yield* host.versionSetUp(tool);
        if (version !== undefined) all[id] = version;
      }
      return all as Versions;
    });
  // Set up while Arroxy was closed, a version told no one.
  yield* gates.newerTools(yield* versionsNow(engines.map((d) => d.id)));
  // The account a site has now, if it has a working one.
  const accountNow = (site: string): Effect.Effect<Account | undefined> =>
    Effect.gen(function* () {
      const st = yield* signIns.credential(site);
      return st._tag === "signed_in" ? yield* accounts.idOf(st.credential) : undefined;
    });
  const notRead = (site: string, tried?: ReadonlyArray<Tried>) =>
    ({
      _tag: "failed",
      failure: {
        code: "not_read",
        params: { site, ...(tried === undefined ? {} : { tried: wireTried(tried) }) },
      },
    }) as const;
  // Whether the site's account is no help to an entry of a list, as others of
  // that list met with it (`helpless`): that account; undefined for any other
  // step, for one a person asked for since, or with no sign-in.  `entry`:
  // `Who.key`.
  const helplessFor = (
    step: StepRef,
    site: string,
    route: string,
    entry: string,
    of: {
      readonly fromList?: string;
      readonly retriedAt?: Micros;
      readonly tryAt?: Micros | undefined;
      // When its own try with the account began, if one has.
      readonly began?: Micros | undefined;
    },
  ) =>
    Effect.gen(function* () {
      const st = yield* signIns.credential(site);
      if (st._tag !== "signed_in") return undefined;
      const l = listAccountOf(step, of.fromList, { site, route }, st.credential);
      return l !== undefined &&
        listAccounts.helpless(l, entry, Math.max(of.tryAt ?? 0, of.retriedAt ?? 0, of.began ?? 0))
        ? l.account
        : undefined;
    });
  // What keeps an account from being asked at all now, but for a turn that is
  // its own to wait for: closed, tried by another, or out of its hour.
  const cantAsk = (at: GateKey, ask: Ask): { readonly until?: Micros } | undefined => {
    if (ask.accountOk === true && gates.closedNow(at, ask).length === 0) return undefined;
    const holds = gates.standing(gates.lineOf(at, ask)).now;
    return holds?._tag === "closed" || holds?._tag === "hour"
      ? { until: holds.until }
      : holds?._tag === "trying"
        ? {}
        : undefined;
  };
  // Who an item goes out as where a bot check keeps it from going signed out:
  // the site's account, unless something closes the site to that too, or the
  // item isn't to go out with it; undefined where it goes, or waits, as it is.
  const pastBotCheck = (
    step: StepRef,
    site: string,
    route: string,
    who: Who,
    ask: Omit<Ask, "as">,
    of: { readonly fromList?: string; readonly retriedAt?: Micros },
    // Whether an offer made a moment ago answers it, with nothing sent.
    fresh: Effect.Effect<boolean> = Effect.succeed(false),
  ) =>
    Effect.gen(function* () {
      const at = { site, route };
      if (
        who.identity !== "anonymous" ||
        who.switched ||
        !gates.closedNow(at, { ...ask, as: signedOut }).includes("bot_check") ||
        (yield* fresh)
      )
        return undefined;
      const st = yield* signIns.credential(site);
      if (st._tag !== "signed_in") return undefined;
      if (gates.closedNow(at, { ...ask, as: yield* accounts.idOf(st.credential) }).length > 0)
        return undefined;
      const kept = yield* whyOf(step, who.key);
      if (isChosen(kept) || kept?.refusedSignIn === signInAccount(st.credential)) return undefined;
      if (
        (yield* helplessFor(step, site, route, who.key, { ...of, tryAt: ask.tryAt })) !== undefined
      )
        return undefined;
      return { key: who.key, identity: "signed_in", switched: true } satisfies Who;
    });
  // Whether a bot check keeps a fetch of `d` from going out as its link was
  // looked up, signed out, while an account may go now: its link is looked up
  // again then, with that, and no request goes out before.  `list`: the task of
  // the list that added its own.
  const keptByBotCheck = (
    step: StepRef,
    site: string,
    d: FetchData,
    tryAt: Micros | undefined,
    list: Effect.Effect<string | undefined>,
  ) =>
    Effect.gen(function* () {
      if (d.identity !== "anonymous") return false;
      const engine = ladderFor(d.asked ?? d.link, "signed_in")[0]?.id;
      const who = yield* whoFor(step, site, d.who);
      const ask = { kind: "look_up", engine, ...(yield* pressAt(step, site, tryAt)) } as const;
      const at = { site, route: d.route };
      if (!gates.closedNow(at, { ...ask, as: signedOut }).includes("bot_check")) return false;
      const fromList = yield* list;
      const of = fromList === undefined ? {} : { fromList };
      if ((yield* pastBotCheck(step, site, d.route, who, ask, of)) === undefined) return false;
      const as = yield* accountNow(site);
      return as !== undefined && cantAsk(at, { ...ask, as }) === undefined;
    });
  const wentPastBotCheck = (tried: ReadonlyArray<Tried>): SignInWhy => ({
    why: "unknown",
    tried,
    botCheck: true,
  });
  // The wait of an item's own where its site turned it away and didn't say why
  // (`Pass.unclear`): when it began, and until when.
  const ownWait = (at: Micros, times: number) => ({
    until: at + AWAY_PACES[Math.min(times, AWAY_PACES.length - 1)]!,
    times,
  });
  // Whether an item that waits for a newer downloader, or since its site
  // turned it away, goes out now: `go` as `who`, the hold it
  // waits on, or its end once enough newer versions couldn't read its page;
  // undefined for an item that doesn't wait so, or that a sign-in to its site
  // now lets go out signed in.
  const triesAgain = (
    step: StepRef,
    link: string,
    site: string,
    route: string,
    who: Who,
    tryAt: Micros | undefined,
    // The probe's own, as `helplessFor` takes them.
    of: { readonly fromList?: string; readonly retriedAt?: Micros },
  ) =>
    Effect.gen(function* () {
      const id = stepId(step);
      let row = (yield* sql<{
        readonly identity: Identity["_tag"];
        readonly why: string | null;
        readonly at: Micros;
      }>`SELECT identity, why, at FROM sites_identities
        WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${who.key}`.pipe(
        Effect.orDie,
      ))[0];
      let kept = keptWhy(row?.why);
      const waiting = kept === undefined ? undefined : waitingOf(kept);
      if (row === undefined || kept === undefined || waiting === undefined) return undefined;
      // One on its way to the account that it is no help to any more, as the
      // rest of its list learned meanwhile: a try let go with others counts
      // what came since it began.
      const mine = trying.get(id);
      const began = mine === undefined ? undefined : kept.wait?.stamp;
      const helpless =
        waiting === "turned_away" &&
        row.identity === "signed_in" &&
        kept.tried.at(-1)?.identity !== "signed_in" &&
        kept.bare === undefined &&
        kept.wait?.over !== true
          ? yield* helplessFor(step, site, route, who.key, { ...of, tryAt, began })
          : undefined;
      if (helpless !== undefined && helpless !== kept.refusedSignIn) {
        if (mine !== undefined) yield* tryEnded(id, mine, "other");
        if (kept.signedOut !== undefined) {
          tries.leave(id);
          return { _tag: "end", e: { _tag: "failed", failure: kept.signedOut } } as const;
        }
        if (kept.wait?.held !== true) {
          const at = yield* now;
          kept = {
            ...kept,
            wait: {
              tools: {},
              rounds: 0,
              ...kept.wait,
              times: kept.wait?.times ?? 0,
              untils: {
                ...kept.wait?.untils,
                [route]: ownWait(at, kept.wait?.times ?? 0).until,
              },
              held: true,
              route,
              stamp: yield* stamped,
            },
          };
          yield* keepWho(step, who.key, row.identity, at, kept);
          row = { ...row, at };
        }
      }
      // One that ends without a sign-in has no try to wait for.
      if (endWithoutSignIn(kept) !== undefined) return undefined;
      const st = yield* signIns.credential(site);
      // One an older core switched to a sign-in that has expired since waits
      // for that sign-in.
      // One that went on with a sign-in gone since, before it had a turn with
      // it, waits as it did.
      const waited =
        kept.wait === undefined
          ? row.identity === "signed_in" && st._tag !== "expired"
          : kept.wait.held ||
            // Refused on this route, and out on another alone since.
            kept.wait.untils?.[route] !== undefined ||
            (row.identity === "signed_in" &&
              st._tag === "none" &&
              Object.keys(kept.wait.tools).length > 0 &&
              kept.tried.every((t) => t.identity === "anonymous"));
      if (!waited) return undefined;
      const signedIn = st._tag === "signed_in";
      const triedSignedIn =
        kept.wait?.spared === true || kept.tried.at(-1)?.identity === "signed_in";
      const lifts = row.identity === "signed_in" && !triedSignedIn;
      if (
        lifts &&
        helpless === undefined &&
        signedIn &&
        kept.refusedSignIn !== signInAccount(st.credential)
      ) {
        if (kept.wait !== undefined)
          yield* keepWho(step, who.key, row.identity, row.at, {
            ...kept,
            wait: { ...unpaced(kept.wait), held: false },
          });
        tries.leave(id);
        return undefined;
      }
      const at = yield* now;
      const identity = triedSignedIn && signedIn ? "signed_in" : "anonymous";
      const readers = readersOf(link, identity, kept.tried);
      const account =
        identity === "signed_in" && signedIn ? signInAccount(st.credential) : undefined;
      const versions = yield* versionsNow(readers);
      let had: Omit<NonNullable<SignInWhy["wait"]>, "held"> = kept.wait ?? {
        tools: {},
        route,
        rounds: 0,
        stamp: 0,
      };
      // One turned away with the account itself tries it again, too.
      const pressed = tryAt !== undefined && tryAt > (kept.wait?.stamp ?? row.at);
      const go = (hold: Hold, key?: string) =>
        Effect.gen(function* () {
          trying.set(id, { key, hold, pressed });
          // A post handed on is looked up again from its ladder's top.
          handing.delete(id);
          trailEnded(id);
          const { [route]: _, ...untils } = had.untils ?? {};
          yield* keepWho(step, who.key, identity, at, {
            ...kept!,
            wait: {
              ...had,
              held: false,
              stamp: yield* stamped,
              ...(had.untils === undefined ? {} : { untils }),
            },
          });
          return {
            _tag: "go",
            who: {
              key: who.key,
              identity,
              switched: identity === "signed_in" || kept!.refusedSignIn !== undefined,
            },
          } as const;
        });
      if (waiting === "turned_away") {
        // Another route, or another account but the one the site refused the
        // item, is as new to it as a newer downloader.
        const accountId =
          account !== undefined && signedIn ? yield* accounts.idOf(st.credential) : undefined;
        const another =
          had.accountId === undefined ? account !== had.account : accountId !== had.accountId;
        // An older core kept one time, or none: half an hour from the refusal.
        const said = had.untils ?? {
          [had.route ?? route]: had.pace?.at ?? ownWait(row.at, 0).until,
        };
        // Begun while the clock ran ahead, it begins now, on each route, and none
        // of its times is further off than any wait lasts.
        const ahead = Math.max(0, row.at - at);
        const since = row.at - ahead;
        const { held = true } = kept.wait ?? {};
        const untils = Object.fromEntries(
          Object.entries(said)
            .map(([on, t]) => [on, Math.min(t - ahead, at + AWAY_PACES.at(-1)!)] as const)
            .filter(([on, t]) => t > at || on === route),
        );
        had = { ...had, untils };
        if (ahead > 0 || Object.entries(untils).some(([on, t]) => t !== said[on]))
          yield* keepWho(step, who.key, row.identity, since, { ...kept, wait: { ...had, held } });
        const here = untils[route];
        const isNew =
          untried(had.tools, versions) ||
          (had.route !== route && here === undefined) ||
          (account !== undefined &&
            had.account !== undefined &&
            another &&
            account !== kept.refusedSignIn);
        // One that went on to an account it never asked waits from its refusal.
        const until = here ?? ownWait(since, 0).until;
        const hold = awayHold(site, readers, { tried: kept.tried, since, until, lifts });
        if (pressed || isNew || until <= at) return yield* go(hold);
        trying.delete(id);
        return { _tag: "hold", hold } as const;
      }
      const key = triesKey(site, route, readers);
      if (pressed) yield* host.lookForNewerTools;
      // One kept before cores told the two apart goes again once, as if
      // pressed, so one the site did answer ends saying so.
      const mixed = had.answersApart !== true;
      const w = { id, since: row.at, stamp: had.stamp, versions, pressed: pressed || mixed };
      const fresh = untried(had.tools, versions);
      const tools = { ...had.tools, ...versions };
      const hold = (until?: Micros) =>
        unreadHold(site, key, readers, { tried: kept.tried, since: row.at, lifts }, until);
      let turn = tries.turn(key, { ...w, fresh }, at);
      if (turn._tag === "passed_over") {
        const newer = readerUpdated(kept.tried, had.tools, versions);
        const rounds = had.rounds + (newer ? 1 : 0);
        if (rounds >= ROUNDS) return { _tag: "end", e: notRead(site, kept.tried) } as const;
        yield* keepWho(step, who.key, row.identity, row.at, {
          ...kept,
          wait: {
            ...had,
            held: true,
            tools,
            route,
            rounds,
            ...(account === undefined ? {} : { account }),
          },
        });
        turn = tries.turn(key, { ...w, fresh: false }, at);
      }
      if (turn._tag === "go") return yield* go(yield* hold(), key);
      return {
        _tag: "hold",
        hold: yield* hold(turn._tag === "wait" ? turn.until : undefined),
      } as const;
    });
  // The step's probe read its item, `key`: whatever it waited for is over, a
  // try a restart cut short included, so a later wait of it starts afresh.
  // A switch to a sign-in stays, and a row of it still says a newer core kept it.
  const waitOver = (step: StepRef, key: string) =>
    Effect.gen(function* () {
      tries.leave(stepId(step));
      const kept = yield* whyOf(step, key);
      if (kept?.wait === undefined) return;
      // Its person's choice stays.
      if (isChosen(kept))
        return yield* keepWho(step, key, "anonymous", yield* now, { why: "chosen", tried: [] });
      const { times: _t, untils: _u, ...wait } = unpaced(kept.wait);
      const over: SignInWhy = {
        ...kept,
        wait: { ...wait, held: false, tools: {}, rounds: 0, over: true },
      };
      yield* noted(sql`DELETE FROM sites_identities WHERE task = ${step.task} AND item = ${key}
        AND identity = 'anonymous' AND ${kept.refusedSignIn === undefined ? 1 : 0} = 1`);
      yield* noted(sql`UPDATE sites_identities SET why = ${JSON.stringify(over)}
        WHERE task = ${step.task} AND item = ${key}`);
    });
  // The keys a wait of an item's own wakes on: a sign-in, a newer version of
  // one of `readers`, and another route.
  const readerKeys = (site: string, readers: ReadonlyArray<string>, signIn: boolean) => [
    ...(signIn ? [signInKey(site)] : []),
    ...new Set(
      readers.flatMap((d) => {
        const of = toolOf(d);
        return of === undefined ? [] : [toolKey(of)];
      }),
    ),
    ROUTE_KEY,
  ];
  // What an item's own wait says: `tried`, the turns it had; `lifts`, a sign-in
  // to the site lifts it, as where the item goes out signed in next.
  type OwnWait = {
    readonly tried: ReadonlyArray<Tried>;
    readonly since: Micros;
    readonly lifts: boolean;
  };
  // An item its site turned away and didn't say why.  One turned away signed
  // in, at a site there is no way to ask whether it still knows the account,
  // offers a sign-in as well: the one it has may have ended.
  const awayHold = (
    site: string,
    readers: ReadonlyArray<string>,
    w: OwnWait & { readonly until: Micros },
  ): Hold => {
    const renews =
      w.tried.at(-1)?.identity === "signed_in" && signInRuleOf(site)?.stillSignedIn === undefined;
    return {
      code: "turned_away",
      params: {
        site,
        ...(w.lifts || renews ? { signIn: true } : {}),
        tried: wireTried(w.tried),
        // Kept by an older core: such a site closes to all now.
        ...(w.tried.some((t) => t.bot === true) ? { bot: true } : {}),
        ...(w.tried.some((t) => t.limit === true) ? { limit: true } : {}),
      },
      since: w.since,
      until: w.until,
      check: { last: w.since, next: w.until },
      // Another account may lift what the one it went out with met.
      keys: readerKeys(site, readers, true),
      startNow: false,
      tryNow: true,
    };
  };
  // A page no downloader could read.  `key`: its `triesKey`; `readers`: whose
  // newer version lifts it (`readersOf`).
  const unreadHold = (
    site: string,
    key: string,
    readers: ReadonlyArray<string>,
    w: OwnWait,
    until?: Micros,
  ) =>
    Effect.gen(function* (): Effect.fn.Return<Hold> {
      // The site's best downloader for the link: the first that had a turn.
      const engine = w.tried.find((t) => t.answer === "unreadable")?.engine ?? "";
      const tool = toolOf(engine);
      const own = tool !== undefined && isOwnVersion(yield* host.versionSetUp(tool));
      const looks = own ? undefined : host.toolLooks();
      return {
        code: "page_unread",
        params: {
          site,
          ...(w.lifts ? { signIn: true } : {}),
          tried: wireTried(w.tried),
          tool: tool ?? engine,
          ...(own ? { own: true } : {}),
        },
        since: w.since,
        ...(until === undefined ? {} : { until }),
        ...(looks === undefined
          ? {}
          : {
              check: {
                last: looks.last ?? w.since,
                ...(looks.now
                  ? { now: true as const }
                  : looks.next === undefined
                    ? {}
                    : { next: looks.next }),
              },
            }),
        keys: [key, ...(own ? [] : [LOOK_KEY]), ...readerKeys(site, readers, w.lifts)],
        startNow: false,
        tryNow: true,
      } as Hold;
    });
  // Whether the site has another sign-in now than `used`.
  const anotherThan = (site: string, used: Credential) =>
    Effect.map(
      signIns.credential(site),
      (st) => st._tag === "signed_in" && signInAccount(st.credential) !== signInAccount(used),
    );
  // Waiting while another download tries the site's sign-in: it follows if
  // that gets through.
  const accountWait = (site: string, at: Micros, w: AccountWait): Hold => ({
    code: "after_trial",
    params: { site },
    since: at,
    until: w.until,
    keys: [w.key, signInKey(site), ROUTE_KEY],
    startNow: false,
    tryNow: false,
  });
  // Waiting for the person, for a link to a file refused alone where the
  // account may not be tried: a sign-in, or Try now, which gives the account
  // fresh tries there.  One it wasn't refused for itself (`told`) goes on, too,
  // once it may be tried there again.  `given`: a person gave the link, not a
  // list; `account`: the site has one, refused or not to be tried now.
  const fileWait = (
    site: string,
    route: string,
    at: Micros,
    st: SignInState,
    why: Parameters<typeof signInHold>[3],
    told: boolean,
    given: boolean,
    account = false,
  ): Hold => {
    const hold = signInHold(site, at, st, saidOfLink(why, given, account));
    return {
      ...hold,
      keys: [...hold.keys, ...(told ? [] : [accountTries.keyOf({ site, route })])],
      tryNow: true,
    };
  };
  // Whether an item a bare refusal sent on to the account goes out with it
  // now: as `who`, or signed out again where the account may not be used, or
  // the hold it waits on, for another download's try or for the person.  Any
  // other item goes out as it was to.  `tryAt`: when a person last had the
  // item try now, which counts for a link to a file (`file`; one of a person's
  // own that stopped working too): a page's block offers to always use the
  // sign-in.  `given`: as `fileWait`'s.
  const accountTurn = (
    step: StepRef,
    site: string,
    route: string,
    who: Who,
    tryAt: Micros | undefined,
    given: boolean,
    file?: true,
  ) =>
    Effect.gen(function* (): Effect.fn.Return<
      { readonly _tag: "go"; readonly who: Who } | { readonly _tag: "hold"; readonly hold: Hold }
    > {
      const go = { _tag: "go", who } as const;
      if (who.identity !== "signed_in" || !who.switched) return go;
      const why = yield* whyOf(step, who.key);
      const bare = why?.bare;
      if (why === undefined || bare === undefined) return go;
      const again = Effect.map(
        signedOutAgain(step, site, who.key),
        (as) => ({ _tag: "go", who: as }) as const,
      );
      const st = yield* signIns.credential(site);
      if (st._tag !== "signed_in") {
        // Its start waits for the read of the browser, or ends as that says.
        if (st.pending === true || endWithoutSignIn(why) !== undefined) return go;
        if (bare.file !== true || (tryAt !== undefined && tryAt > bare.since)) return yield* again;
        const held = yield* signInHeld(step, who, st);
        return {
          _tag: "hold",
          hold: fileWait(site, route, yield* now, st, held, true, given),
        } as const;
      }
      // What it waits for is another account, as its start says.
      if (why.refusedSignIn === signInAccount(st.credential)) return go;
      if (bare.route !== route) return yield* again;
      const isFile = bare.file === true || file === true;
      const turn = yield* accountTries.turn({ site, route }, st.credential, {
        task: step.task,
        item: who.key,
        step: stepId(step),
        since: bare.since,
        page: !isFile,
        ...(isFile ? { pressed: tryAt } : {}),
      });
      switch (turn._tag) {
        case "go":
          return go;
        case "no":
          return bare.file === true
            ? ({
                _tag: "hold",
                hold: fileWait(
                  site,
                  route,
                  yield* now,
                  { _tag: "none" },
                  why,
                  turn.told,
                  given,
                  true,
                ),
              } as const)
            : yield* again;
        case "wait":
          return { _tag: "hold", hold: accountWait(site, yield* now, turn) } as const;
      }
    });
  // Waiting for the person to confirm at the site that the signed-in
  // account is theirs: confirming there changes the site's sign-in, which
  // lifts it, as does an hour passing; never Try now, since a try before the
  // person confirmed would only spend the account.  Any change of the sign-in lifts it,
  // so a step may meet the check once more before the person confirms.
  // `wait`: an hour, or for a sign-in the browser gives, which tells no one
  // it changed, the browser's 5 minutes doubling each time the step meets
  // the check again unanswered, up to the hour: a signed-in request
  // every few minutes for hours would spend the account.
  const accountCheckHold = (site: string, at: Micros, wait: Micros): Hold => ({
    code: "account_check",
    params: { site },
    since: at,
    until: at + wait,
    keys: [signInKey(site)],
    startNow: false,
    tryNow: false,
  });
  // "Still signed in?" tells an expired sign-in from an account without
  // access: whenever an attempt that went out signed in fails with an error
  // a sign-in may answer (`signInMayHelp`), and not one saying the site
  // refused the client, a plain request with the cookies asks the site,
  // before any switch.  Signed out makes Sites call `expire`, which every
  // client shows, and the step waits for a new sign-in; an answer that says
  // neither, such as a rate limit or an outage, backs the step off and
  // leaves the sign-in alone.  Where a probe's ladder says the site turned
  // the connection away, a sign-in that works, or no answer about it, leaves
  // the connection as the cause, and the step waits for the site to take it
  // again (`connectionAlone`).  Otherwise a step with no identity left to
  // switch to waits for another account: `no_access` where the site said
  // the sign-in works, `refused` where it has no such request or refused
  // the client, or a wall's age or members; it fails with any other
  // failure the contract names, such as `share_not_followed`.  Why: renewing an
  // expired sign-in releases every task waiting on it, and an account
  // without access is never asked again, its cookies' rotation included
  // (`signInAccount`), only another account.
  //
  // The request is the site's page opened as the credential's browser opens
  // it, on that page's own route.  `undefined`: the site has no such request,
  // or didn't answer it yes or no; `client`: it answered with an anti-bot
  // challenge, which says nothing of the account.
  const stillSignedIn = (site: string, credential: Credential) =>
    Effect.gen(function* () {
      const check = signInRuleOf(site)?.stillSignedIn;
      if (check === undefined) return undefined;
      const route = yield* settings.routeTo(check.url).pipe(Effect.orDie);
      if ((yield* host.routeGate(route, yield* now)) !== undefined) return undefined;
      const browser = makeBrowser(yield* clientFor(route), credential);
      return yield* browser.get(check.url, { _tag: "navigation" }).pipe(
        Effect.flatMap((res): Effect.Effect<boolean | "client" | undefined, unknown> =>
          challenged(res.status, res.headers)
            ? Effect.succeed("client")
            : Effect.map(decodedText(res, PAGE_MAX), (body) =>
                body === undefined ? undefined : check.signedIn(res.status, body),
              ),
        ),
        Effect.orElseSucceed(() => undefined),
      );
    });

  // A host's trial that ended with no word on the host.
  const hostEnded = (id: string) => host.hostEnded(id, { _tag: "none" });
  // Settles what an attempt holds at its site's gate, its `pass` there and the
  // scope that holds it, `place`, as `Settled` says.
  const settle = (id: string, place: Scope.Closeable, pass: Pass, end: Settled) =>
    Effect.gen(function* () {
      const tried = turns.get(id);
      turns.delete(id);
      const theirs = passToo.get(id)?.pass;
      passToo.delete(id);
      const says: SiteAnswer | undefined =
        end === "through"
          ? { _tag: "served" }
          : end === "turned" && tried !== undefined
            ? { _tag: "unanswered", tried }
            : undefined;
      if (says !== undefined) {
        yield* pass.answered(says);
        if (theirs !== undefined) yield* theirs.answered(says);
      }
      yield* Scope.close(place, Exit.void);
      // Its silence or its answer has already said so (`outcomeOf`), so this
      // frees only one that ended otherwise.
      if (end !== "through") yield* hostEnded(id);
    });

  // One client per route; every request a downloader makes goes out on it.
  // `thumbnails`: the direct route's client for thumbnails, which refuses a
  // name that resolves to a private address (`guardedLookup`).
  // A request whose connection died before its answer is sent again on a new
  // one, for another 10 s when that gets no answer either, as while another
  // network comes up: each only reads, a POST too, so asking twice changes
  // nothing.
  const clients = new Map<string, HttpClient.HttpClient>();
  const clientFor = (route: Route, thumbnails = false) =>
    Effect.gen(function* () {
      const key = thumbnails && route._tag === "direct" ? THUMBNAILS : routeKey(route);
      const have = clients.get(key);
      if (have !== undefined) return have;
      const dispatcher = dispatcherFor(
        route,
        thumbnails ? { connect: { lookup: guardedLookup } } : {},
        false,
        deps.looks,
      );
      // Destroyed, not closed: a drain aborts what is in flight, which resumes.
      yield* Scope.addFinalizer(
        scope,
        Effect.promise(() => dispatcher.destroy()),
      );
      // Set on each request, where Effect's client sets its own: an hour for
      // an answer, no limit between its bytes.
      const limited = dispatcher.compose(
        (dispatch) => (opts, handler) =>
          dispatch({ ...opts, headersTimeout: SITE_SILENCE, bodyTimeout: SITE_SILENCE }, handler),
      );
      const client = yield* Effect.gen(function* () {
        return yield* HttpClient.HttpClient;
      }).pipe(
        Effect.provide(
          NodeHttpClient.layerUndiciNoDispatcher.pipe(
            Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, limited)),
          ),
        ),
      );
      // Without the tracing headers Effect's client adds to every request
      // (`b3`, `traceparent`), which no browser sends.
      const untraced = HttpClient.transform(client, (sent) => {
        const plain = Effect.provideService(sent, HttpClient.TracerPropagationEnabled, false);
        return Effect.catch(plain, (e) =>
          diedUnder(e)
            ? Effect.retry(plain, {
                while: (again) => unanswered(again.cause),
                schedule: Schedule.spaced("2 seconds").pipe(
                  Schedule.upTo({ duration: "10 seconds" }),
                ),
              })
            : Effect.fail(e),
        );
      });
      clients.set(key, untraced);
      return untraced;
    });

  // `answered`: progress past the most any of the step's attempts got,
  // which means the site answers: the step's backoffs and its reprobes
  // start over (`Retries`).  An attempt that gets no further than an
  // earlier one, as one that fetches the same files again and meets the
  // same error, is no answer, so its ladder climbs.  The most is kept
  // while the core runs, and with the count of a step that keeps failing:
  // after a restart another step's first progress answers.
  // `came`: this attempt's first progress past where it began, on whatever an
  // earlier one had.
  // `asksAgain`: its tool sent another request after its first.
  const report = (
    step: StepRef,
    answered: Effect.Effect<void>,
    asksAgain: Effect.Effect<void>,
    came?: Effect.Effect<void>,
  ): ProbeReport => {
    let asked = 1;
    // The bytes, or what it counts, this attempt last had, and began with.
    let last: number | undefined;
    let began: number | undefined;
    let comes = came;
    return {
      progress: (p) =>
        Effect.flatMap(now, (at) => {
          const id = stepId(step);
          const most = reached.get(id);
          const done = p.done ?? 0;
          if (p.done !== undefined) began ??= done;
          const first = began !== undefined && done > began ? comes : undefined;
          if (first !== undefined) comes = undefined;
          const further = done > (most === undefined || most.unit !== p.unit ? 0 : most.done);
          if (further) {
            reached.set(id, { unit: p.unit, done });
            backToSignedOut.delete(id);
          }
          const { estimated, ...shown } = p;
          const estimate = estimated === true ? ({ estimate: true } as const) : {};
          progress.set(id, { ...shown, ...estimate, ...endsAt(shown, at) });
          // The most the step had, which a later attempt that goes on from
          // earlier keeps (`shownMost`).  What it had is gone, and its own
          // figure stands, where the total is below it, as another file's,
          // where this attempt steps back, as when it fetches the file whole
          // after all, and where it begins below half of it: one that goes on
          // is short by a piece at most.
          const high = shownMost.get(id);
          const had = high !== undefined && high.unit === shown.unit ? high.done : 0;
          const gone =
            (shown.total !== undefined && shown.total < had) ||
            (p.done !== undefined &&
              (last === undefined ? done > 0 && done * 2 < had : done < last));
          if (done >= had || gone) shownMost.set(id, { unit: shown.unit, done });
          if (done > 0) last = done;
          if (shown.unit === "bytes")
            if (shown.total !== undefined) sized.set(id, { bytes: shown.total, ...estimate });
            else sized.delete(id);
          const says = further ? Effect.andThen(answered, onProgress(step)) : onProgress(step);
          return first === undefined ? says : Effect.andThen(first, says);
        }),
      notice: () => Effect.void,
      strategy: (strategy) =>
        Effect.suspend(() => {
          const a = attempts.get(stepId(step));
          if (a === undefined || a.strategy === strategy) return Effect.void;
          attempts.set(stepId(step), { ...a, strategy });
          return onProgress(step);
        }),
      // A probe given no walk lists nothing (see `probeAttempt`).
      list: () => Effect.void,
      entries: () => Effect.succeed("enough"),
      requests: (n) =>
        Effect.suspend(() => {
          if (n <= asked) return Effect.void;
          asked = n;
          return asksAgain;
        }),
      // Read only for a probe's ceilings (`ceilinged`).
      waiting: () => Effect.void,
    };
  };

  // What an attempt's error becomes outside Sites: a hold, `gone`, a
  // failure, or a reprobe (ARCHITECTURE.md, Failures, "An error's class
  // stays inside").  The class, never the code, says what next: fail,
  // switch identity, try another downloader, probe again, retry after a
  // backoff, which holds only its own step, on its route (a limit that is
  // the site's is a cooldown), or start a cooldown, a limit that holds every
  // step its key covers: the site and route, narrowed to the identity when
  // the class says the limit is the account's, or to one kind of request
  // where the adapter knows the site limits it apart, such as YouTube's
  // subtitles.  Why: one rate limit holds back every task bound for the
  // site, and only those.  In a probe's ladder (`signed.ladder`), a
  // downloader's own answer, and an anonymous `gone` where a private item
  // reads as gone (`privateLooksGone`), is one turn (`Tried`): the next
  // downloader has its turn, and with none left, or after a wall, the
  // ladder ends as `endOf` says.  Elsewhere a downloader's own allowance
  // holds the site's steps as the site's cooldown does, and a probe stopped
  // at a ceiling backs off.  A fetch whose fresh data the site refuses too
  // backs off before it is probed again, so it is never asked again at once,
  // nor for long with links the site refused; a step beside the download, as
  // an extra's, asks for it once, since that takes the download's offer.  `retries`: the
  // step's, which a backoff or a reprobe adds to.
  const outcomeOf = (
    step: StepRef,
    a: Attempt,
    engine: string,
    e: DownloaderError,
    at: Micros,
    retries: Retries,
    signed: {
      // Its place at its site's gate.
      readonly pass: Pass;
      readonly ask: Ask;
      readonly who?: Who;
      readonly credential?: Credential;
      readonly route: Route;
      // The list task whose walk added the task, and when a person last sent
      // the task again.
      readonly fromList?: string;
      readonly retriedAt?: Micros;
      // The step makes an extra or plays the item, beside the download,
      // which never waits for it.
      readonly beside?: boolean;
      // A turn of a probe's ladder, and whether a downloader comes after it.
      readonly ladder?: { readonly next: boolean };
      // A look-up to play the item now (`probe`'s `watching`).
      readonly watching?: boolean;
      // `e` is what the site made of a link to a file alone (`judged`).
      readonly fileAlone?: true;
      readonly tryAt?: Micros | undefined; // the task's Try now stamp
      // The user's own key the run used, if it had one: an allowance a run
      // answers on a key that is no longer the setting's is no allowance of
      // the key now in use.
      readonly usedKey?: string;
      // The work folder the step writes to.
      readonly folder?: string;
      // The origin of the link the step asked for, whose host liveness its
      // answer or silence tells (routes.ts), and whose host a name that
      // didn't resolve is checked against.
      readonly origin?: string;
      // Whether the step asked for a search's link.
      readonly search?: boolean;
      // Try now let the step past its own backoff or a cooldown, a trial,
      // and no bytes have come yet.
      readonly trying?: () => boolean;
      // Where the step's failures count toward giving up (`wearsAt`).
      readonly wears?: string;
      // The version of the downloader's tool that ran.
      readonly version?: string;
    },
  ): Effect.Effect<SiteEnded<never> | Again | Elsewhere> =>
    Effect.andThen(
      Effect.suspend(() => {
        // Any other end, such as links refused, ends the step's requests in a
        // row that got no answer.
        if (e._tag !== "engine_error" || e.class._tag !== "backoff" || e.class.noAnswer !== true)
          silent.delete(stepId(step));
        return signed.origin === undefined || !answeredBy(e)
          ? Effect.void
          : host.hostEnded(stepId(step), {
              _tag: "answered",
              route: signed.route,
              origin: signed.origin,
            });
      }),
      outcomeAfter(step, a, engine, e, at, retries, signed),
    );
  const outcomeAfter = (
    step: StepRef,
    a: Attempt,
    engine: string,
    e: DownloaderError,
    at: Micros,
    retries: Retries,
    signed: Parameters<typeof outcomeOf>[6],
  ): Effect.Effect<SiteEnded<never> | Again | Elsewhere> => {
    const id = stepId(step);
    const site = a.site;
    const ended = (x: SiteEnded<never>) => Effect.succeed(x);
    // Whether the step's item may be probed again now for fresh data (the
    // header above), and that ask.
    const mayReprobe =
      a.request !== "probe" && retries.reprobes <= (signed.beside === true ? 0 : retries.backoffs);
    const reprobe = (kept: Retries, reprobes: number) =>
      Effect.as(keepRetries(step, { ...kept, reprobes }, at), {
        _tag: "reprobe",
      } satisfies SiteEnded<never>);
    // The step is a trial still: Try now let it past its backoff and no
    // bytes have come, or it tries for all at its site, bytes or not.
    const tryingNow = () =>
      signed.trying?.() === true ||
      signed.pass.pressed() ||
      passToo.get(id)?.pass.pressed() === true;
    // What Arroxy expects to lift is a hold, never a failure, until the same
    // error says otherwise (giving-up.ts): past the last step of the ladder
    // it keeps trying at the longest wait.  From its second request in a row
    // that got no answer, the step holds
    // `no_answer`, which says a VPN or proxy may be needed.
    // `fromSite`: the site's own error or silence brought it, which a trial's turn names.
    // `freshFailed`: the error asks for fresh links, which met it too: it
    // counts toward giving up.  Not an extra's, looked up again once alone:
    // its later tries go out with those same links, and its file's refusal
    // says nothing of the site's others.
    // `byFile`: the file's own server refused it, which never ends the download but
    // counts among those that make the others there wait (giving-up.ts).
    const backoff = (
      after?: number,
      noAnswer?: true,
      fromSite?: true,
      freshFailed?: true,
      byFile?: RefusedByFile,
    ) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never>> {
        const n = retries.backoffs;
        const quiet = noAnswer === true ? (silent.get(id) ?? 0) + 1 : 0;
        if (quiet === 0) silent.delete(id);
        else silent.set(id, quiet);
        const last = retries.failing;
        const most = reached.get(id);
        const said = saidOf(e._tag === "engine_error" ? e.said : undefined);
        // Where the last downloader had no reader for the link, its error isn't
        // what the attempt met.
        const unread =
          e._tag === "engine_error" && e.class._tag === "downloader" && e.class.why === "no_reader";
        // A try the user pressed for counts for nothing: pressing often ends
        // no download sooner.
        const pressed = tryingNow();
        const counts =
          signed.wears !== undefined &&
          !pressed &&
          ((freshFailed === true && signed.beside !== true) || wearsOut(e, noAnswer === true));
        const again =
          e._tag === "engine_error" && last?.engine === engine && last.code === e.code
            ? last
            : undefined;
        const same: Failing | undefined =
          e._tag !== "engine_error" || noAnswer === true || unread
            ? undefined
            : {
                engine,
                code: e.code,
                times: (again?.times ?? 0) + 1,
                counted: (again?.counted ?? 0) + (counts ? 1 : 0),
                waited:
                  again === undefined
                    ? 0
                    : (again.waited ?? LASTING.over) +
                      (pressed || retries.backoff === undefined
                        ? 0
                        : retries.backoff.until - retries.backoff.since),
                ...(said === undefined ? {} : { said }),
                ...(most === undefined ? {} : { most }),
                ...byFile,
              };
        const { failing: _, ...others } = retries;
        const kept: Retries = same === undefined ? others : { ...others, failing: same };
        const wait = waitAsked(after) ?? waitAfter(n + 1, same?.counted ?? 0);
        // Once its host is quiet, the step waits on it with every other
        // step bound there, never on a backoff of its own (routes.ts, host
        // liveness).
        const onHost =
          quiet === 0 || signed.origin === undefined
            ? undefined
            : yield* host.hostEnded(id, {
                _tag: "silent",
                route: signed.route,
                origin: signed.origin,
                inRow: quiet,
                at,
                stamp: yield* stamped,
              });
        // Where Try now let it past its backoff or a cooldown and the site
        // turned it back, the wait it starts says the try didn't get through
        // and how.
        const tried: ReadonlyArray<Tried> | undefined =
          tryingNow() && fromSite === true
            ? [
                {
                  engine,
                  identity: a.identity,
                  answer: noAnswer === true ? "no_answer" : (byFile?.refused ?? "server_error"),
                },
              ]
            : undefined;
        if (tried === undefined) failedTries.delete(id);
        else turns.set(id, tried);
        // The host's waits stand in for the step's own ladder, which goes
        // on where it was once the host answers.
        if (onHost !== undefined) {
          if (tried !== undefined) failedTries.set(id, { tried, since: onHost.since });
          const { backoff: _, ...rest } = kept;
          // The site answered a check just before, so what is silent may be
          // the server its links name, as one of YouTube's media servers:
          // new links may name another.
          if (onHost.answered === true && mayReprobe && signed.beside !== true)
            return yield* reprobe(rest, rest.reprobes + 1);
          yield* keepRetries(step, rest, at);
          return {
            _tag: "hold",
            hold: quietHostHold(site, onHost, a, tried),
          } satisfies SiteEnded<never>;
        }
        const span = { since: at, until: at + wait, stamp: yield* stamped, route: a.route };
        if (signed.wears !== undefined && pressed) givingUp.spent(signed.wears, span.stamp);
        if (signed.wears !== undefined && (counts || (byFile !== undefined && !pressed))) {
          const over = givingUp.failed(
            signed.wears,
            failerOf(step),
            {
              tries: counts ? (same?.counted ?? 0) : 0,
              ...(byFile === undefined ? {} : { refused: true as const }),
              before: again === undefined ? undefined : retries.backoff?.stamp,
              at,
              stamp: span.stamp,
            },
            counts ? yield* settings.giveUpAfter.pipe(Effect.orDie) : "never",
          );
          if (over !== undefined) {
            const { version } = signed;
            return {
              _tag: "failed",
              failure: {
                code: "kept_failing",
                params: {
                  site,
                  tool: engine,
                  times: same?.times ?? 1,
                  others: over === "own",
                  ...(said === undefined ? {} : { said }),
                  ...(version === undefined ? {} : { version }),
                },
              },
            } satisfies SiteEnded<never>;
          }
        }
        if (tried !== undefined) failedTries.set(id, { tried, since: span.since });
        yield* keepRetries(step, { ...kept, backoffs: n + 1, drive: 0, backoff: span }, at);
        return {
          _tag: "hold",
          hold: backoffHold(step, site, span, a, quiet, same, tried),
        } satisfies SiteEnded<never>;
      });
    // An error of the drive `work` is on: tried again after each wait of the
    // ladder, counted apart from the site's, then a failure, since a person
    // must see to the drive.  A Try now's own try climbs no step.
    const driveWait = (work: string) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never>> {
        silent.delete(id);
        failedTries.delete(id);
        const met = Math.max(0, retries.drive - (tryingNow() ? 1 : 0));
        const wait = DRIVE_WAITS[met];
        if (wait === undefined) return failedWith(e);
        const span = { since: at, until: at + wait, stamp: yield* stamped, route: a.route };
        const { failing: _, ...others } = retries;
        yield* keepRetries(
          step,
          { ...others, drive: met + 1, driveFolder: path.dirname(work), backoff: span },
          at,
        );
        return { _tag: "hold", hold: driveHold(step, work, span, a) } satisfies SiteEnded<never>;
      });
    // When an allowance the downloader said resets, a quarter hour on where it
    // gave no time.
    const untilOf = (until: string | undefined) => {
      const t = until === undefined ? NaN : Date.parse(until) * 1000;
      return Number.isNaN(t) ? at + COOLDOWN : Math.max(t, at);
    };
    // A downloader's spent allowance, kept for its site and route, and the
    // wait for it: only that downloader's turns are skipped meanwhile.
    const keyedNow = (downloader: string) =>
      Effect.map(siteKeyOf(site, downloader), (k) => k === signed.usedKey);
    const allowanceEnd = (downloader: string, until: Micros, tried?: ReadonlyArray<Tried>) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never>> {
        // The answer of this run's own downloader, on a key the user has since
        // changed, says nothing of the key now in use: the step tries again
        // shortly. A standing allowance of a skipped downloader was kept for
        // the key then in use, and a new key has already ended it.
        if (downloader === engine && !(yield* keyedNow(downloader))) return yield* backoffOnRoute();
        yield* recordAllowance(site, a.route, downloader, until);
        return { _tag: "hold", hold: yield* allowanceHold(site, downloader, at, until, tried) };
      });
    // The site of `l` closes, by this step's own request there or, where that
    // site is another's, by word of it.
    const closes = ({ site: on, ...l }: SiteRefused): Effect.Effect<Wait> => {
      const mine = l.account === undefined ? {} : { account: signed.ask.as };
      const too = passToo.get(id);
      if (on === site) return signed.pass.refused({ ...l, ...mine });
      // The page's own site showed it.
      return Effect.andThen(
        signed.pass.ended("served"),
        too?.site === on && l.account === undefined
          ? too.pass.refused(l)
          : Effect.flatMap(accountAt(on, a.identity), (as) =>
              signed.pass.refusedAt(
                { site: on, route: a.route },
                { ...signed.ask, as },
                { ...l, ...(l.account === undefined ? {} : { account: as }) },
              ),
            ),
      );
    };
    // The wait of a file whose own server refused it: no other's, until three
    // different ones were (`backoff`).
    const fileRefused = (why: NonNullable<Failing["refused"]>, after: number | undefined) => {
      const { failing: last, backoff: had } = retries;
      const before =
        had === undefined || last?.refused === undefined ? undefined : had.until - had.since;
      const asked = waitAsked(after);
      const resets = why !== "blocked" && asked !== undefined && asked > RESETS_FROM;
      const wait = refusedFor(asked, before);
      return Effect.andThen(
        signed.pass.fileRefused(at + wait, wait === asked),
        backoffOnRoute(wait / 1000, undefined, true, {
          refused: why,
          ...(resets ? { resets } : {}),
        }),
      );
    };
    const limited = (l: SiteRefused) => {
      const turn: Tried | undefined = tryingNow()
        ? { engine, identity: a.identity, answer: l.why }
        : undefined;
      if (turn !== undefined) turns.set(id, [turn]);
      return Effect.map(
        closes(turn === undefined ? l : { ...l, tried: [turn] }),
        (wait): SiteEnded<never> => ({
          _tag: "hold",
          hold: inLine(wait),
        }),
      );
    };
    // The wait of a link to a file the site refused (`fileWait`), after
    // `tried`; `told`: the account that was refused it too, or whether this
    // one was.
    const waitsAsFile = (who: Who, tried: ReadonlyArray<Tried>, told: boolean | Credential) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never>> {
        const w: SignInWhy = {
          why: "refused",
          tried,
          bare: { since: yield* stamped, route: a.route, file: true },
        };
        yield* keepWho(step, who.key, "signed_in", at, w);
        trailEnded(id);
        const hold = fileWait(
          site,
          a.route,
          at,
          { _tag: "none" },
          w,
          told !== false,
          givenLink(step, signed.fromList),
          true,
        );
        // One signed in to while the other was out told no one: it is due now.
        const late = typeof told === "object" && (yield* anotherThan(site, told));
        return { _tag: "hold", hold: late ? { ...hold, until: at } : hold };
      });
    // The end of this attempt's try of the account a bare refusal led to,
    // which got no further.  A page's: the site's block `l`, naming both
    // tries, in force before the downloads that waited wake; the item is
    // signed out from its next try on, from its ladder's top.  A file's: its
    // own wait, and the block only from the `third` in a row.  The refusal is
    // kept before the item's own row changes, so nothing cut short between
    // the two lets the account out again.  Undefined where this attempt tried
    // no account so.
    const accountRefused = (l: SiteRefused) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never> | undefined> {
        const { who, credential } = signed;
        if (who?.identity !== "signed_in" || credential === undefined) return undefined;
        const kept = yield* whyOf(step, who.key);
        if (kept?.bare === undefined) return undefined;
        const { file, third } = kept.bare;
        const mine = (trails.get(id)?.turns ?? []).filter((t) => t.identity === "signed_in");
        const turns = [...kept.tried, ...mine];
        const block = yield* accountTries.refused(
          { site, route: a.route },
          credential,
          {
            task: step.task,
            item: who.key,
            step: id,
            ...(file === true ? {} : { page: wireTried(turns) }),
          },
          file === true && !(third === true && isThird(a)) ? Effect.void : closes(l),
        );
        const waits = file === true ? yield* waitsAsFile(who, turns, credential) : undefined;
        if (block === undefined) return waits;
        if (file !== true) yield* signedOutAgain(step, site, who.key);
        // It waits signed out from here on.
        const wait = yield* gates.closedTo(
          { site: l.site, route: a.route },
          { ...signed.ask, as: signedOut },
        );
        return { _tag: "hold", hold: inLine(wait ?? block) };
      }).pipe(Effect.uninterruptible);
    // On to the account `st` in its turn, after the signed-out `tried`, or the
    // wait for that turn, or, for a link to a file refused alone, for the
    // person; undefined where any other may not use it, or where neither could
    // be written.
    const takesTurn = (
      who: Who,
      tried: ReadonlyArray<Tried>,
      st: Extract<SignInState, { readonly _tag: "signed_in" }>,
      as: { readonly file?: true; readonly third?: true },
    ) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never> | Again | undefined> {
        const bare = { since: yield* stamped, route: a.route, ...as };
        const turn = yield* accountTries.turn({ site, route: a.route }, st.credential, {
          task: step.task,
          item: who.key,
          step: id,
          since: bare.since,
          page: as.file !== true,
          ...(as.file === true ? { pressed: signed.tryAt } : {}),
        });
        const alone = as.file === true && as.third !== true;
        if (turn._tag === "no")
          return alone ? yield* waitsAsFile(who, tried, turn.told) : undefined;
        const account = yield* accounts.idOf(st.credential);
        const shut = yield* signed.pass.closedTo(account);
        if (shut !== undefined) {
          yield* accountTries.left((s) => s === id);
          return alone ? { _tag: "hold", hold: inLine(shut) } : undefined;
        }
        const t = trying.get(id);
        if (t !== undefined) yield* tryEnded(id, t, "other");
        tries.leave(id);
        yield* keepWho(step, who.key, "signed_in", at, { why: "unknown", tried: [...tried], bare });
        return turn._tag === "wait"
          ? { _tag: "hold", hold: accountWait(site, at, turn) }
          : { _tag: "again", who: { key: who.key, identity: "signed_in", switched: true } };
      }).pipe(
        // Where the database takes no write, as on a full disk, the refusal
        // is the block.
        Effect.catchDefect((e) => {
          trailEnded(id);
          return Effect.as(
            Effect.andThen(
              accountTries.left((s) => s === id),
              Effect.logWarning("a sign-in's try couldn't be written", e),
            ),
            undefined,
          );
        }),
        Effect.uninterruptible,
      );
    // A look-up that `l`, a site's refusal with no more than a status, met at
    // a site with no rule: on to the site's sign-in, or the wait for another
    // download's try of it, once.  Undefined where the refusal is only the
    // block (ARCHITECTURE.md, Failures, "A bare refusal tries the sign-in
    // once").
    // `third`: `judged`'s, a link to a file that would hold the site.
    const bareRefusal = (l: SiteRefused, third: boolean) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never> | Again | undefined> {
        const { who } = signed;
        if (
          who === undefined ||
          signed.ladder === undefined ||
          signed.watching === true ||
          l.site !== site ||
          ruled(site)
        )
          return undefined;
        const turn = { engine, identity: a.identity, answer: "refused" } as const;
        const kept = yield* whyOf(step, who.key);
        if (who.identity === "signed_in") {
          if (kept?.bare === undefined) return undefined;
          turned(id, turn);
          return yield* accountRefused(l);
        }
        // Not past the user's own choice to go without the sign-in, nor while
        // a block stands, which a Try now's trial went past signed out.
        if (who.switched || kept?.why === "chosen") return undefined;
        const st = yield* signIns.credential(site);
        if (st._tag !== "signed_in") return undefined;
        return yield* takesTurn(
          who,
          turned(id, turn),
          st,
          third ? { file: true, third: true } : {},
        );
      });
    // `signedIn`: whether an account tried in this step, which a site
    // reason records.
    // A drive's error, told by the folder it is about.
    const driveFailure = (x: DownloaderError): Failed | undefined =>
      x._tag !== "engine_error" || !ofDrive(x) || signed.folder === undefined
        ? undefined
        : {
            code: x.code === "file_too_big" ? "file_too_big" : "drive_failed",
            params: { path: path.dirname(signed.folder), output: x.raw ?? x.code },
          };
    const failedWith = (
      x: DownloaderError,
      signedIn = a.identity === "signed_in",
    ): SiteEnded<never> =>
      x._tag === "engine_error" && x.code === "site_refused"
        ? refusedAt(x.raw ?? "")
        : failedOther(x, signedIn);
    const failedOther = (x: DownloaderError, signedIn: boolean): SiteEnded<never> => ({
      _tag: "failed",
      failure: refusedTool(x) ??
        driveFailure(x) ??
        namedOf(x, site, signedIn) ?? {
          code: "engine_error",
          params: {
            engine,
            output:
              x._tag === "spawn_error" ? x.reason : x._tag === "gone" ? "gone" : (x.raw ?? x.code),
          },
        },
    });
    const who = signed.who;
    // `e` as a turn of a probe's ladder: a downloader's own answer, a
    // wall's reason, or what is gone where an account may still see it: the
    // site said it is private, or, signed out, its rule says a private item
    // reads as gone. Only a given link gets the full ladder. Missing
    // tracks in a music list have a separate limit below.
    const goneAnswer = (g: Gone) =>
      !givenLink(step, signed.fromList)
        ? undefined
        : g.private === true && takesSignIn(site)
          ? "private"
          : who?.identity === "anonymous" &&
              !who.switched &&
              signInRuleOf(site)?.privateLooksGone === true
            ? "gone"
            : undefined;
    const answer: Tried["answer"] | undefined =
      signed.ladder === undefined || who === undefined
        ? undefined
        : e._tag === "gone"
          ? goneAnswer(e)
          : e._tag !== "engine_error"
            ? undefined
            : e.class._tag === "downloader"
              ? e.class.why
              : e.class._tag === "wall"
                ? e.class.reason
                : undefined;
    // A gone the tool explained, as a post's videos by ids that matched none
    // asked for, is logged: only the log tells an id two tools disagree on
    // from a removed item.  So is a tool's output for an error it doesn't
    // recognize, which the turn doesn't keep.
    // So is an offer or header whose link Sites can't key (`noKey`): a site
    // rule and an adapter disagree, a bug the tool didn't report.
    // What a tool said of a search is left out whole: it names what the
    // person typed in more forms than could be found and taken out.
    const said = (raw: string) =>
      signed.search === true ? "its words are left out: a search" : raw;
    const logged =
      e._tag === "gone" && e.raw !== undefined
        ? Effect.logWarning(`${engine}: gone`, said(e.raw))
        : e._tag === "engine_error" &&
            e.raw !== undefined &&
            (answer === "unreadable" || answer === "answered" || e.code === "link_not_recognized")
          ? Effect.logWarning(`${engine}: ${e.code}`, said(e.raw))
          : Effect.void;
    // On a route found down, the step waits for it and costs no attempt.
    const backoffOnRoute = (
      after?: number,
      noAnswer?: true,
      fromSite?: true,
      byFile?: RefusedByFile,
    ) =>
      Effect.flatMap(host.routeDownAfter(signed.route, at), (hold) =>
        hold === undefined
          ? backoff(after, noAnswer, fromSite, undefined, byFile)
          : ended({ _tag: "hold", hold }),
      );
    // `stillSignedIn` for this attempt's account, asked at most once.
    let known: { readonly answer: boolean | "client" | undefined } | undefined;
    const knowsAccount = (credential: Credential) =>
      Effect.suspend(() =>
        known !== undefined
          ? Effect.succeed(known.answer)
          : Effect.tap(stillSignedIn(site, credential), (answer) =>
              Effect.sync(() => void (known = { answer })),
            ),
      );
    // Another identity may help: the site said so (`wall`), asked the
    // account to confirm it's a person (`account_check`), refused the
    // downloader with no reason, the client (`client`) or the account, or a
    // probe's ladder ended asking for a sign-in, with `why`.
    const signInMayHelp = (refusal?: "client" | "account_check", why?: SignInWhy) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never> | Again | Elsewhere> {
        const { who, credential } = signed;
        // SponsorBlock's requests have no identity to switch, nor has a site
        // whose rule takes no sign-in (pixiv's, Tumblr's and Bluesky's take a
        // token or a password), which no wait would bring.  A 401 or 403 is
        // a sign-in error to the downloader even from a blocked exit, so the
        // step fails with the downloader's words, not a cause Sites guessed.
        if (who === undefined || !takesSignIn(site)) return failedWith(e);
        // What only a sign-in, or another one, can get past is a wait for
        // it, never a failure (ARCHITECTURE.md, Failures): the step goes
        // out signed in from here, held until a sign-in comes, or, where
        // the site refused this one, a sign-in other than it.
        const waitFor = (w: SignInWhy) =>
          Effect.gen(function* () {
            const { bare, musicCheck } = (yield* whyOf(step, who.key)) ?? {};
            yield* keepWho(step, who.key, "signed_in", at, {
              ...w,
              ...(musicCheck ? { musicCheck } : {}),
              ...(w.refusedSignIn === undefined ? {} : { refusedAt: yield* stamped }),
              ...(bare === undefined ? {} : { bare }),
            });
            // A fetch goes out as its data's probe did, so one that went out
            // signed out never uses the sign-in it would wait for: its item
            // is probed again, and that probe waits.  One beside the download
            // waits as it is, since the download goes on without it.
            if (a.request !== "probe" && a.identity === "anonymous" && signed.beside !== true)
              return { _tag: "reprobe" } as const;
            const st = yield* signIns.credential(site);
            return { _tag: "hold", hold: signInHold(site, at, st, w) } as const;
          });
        // An account the site refused the item before, kept with the
        // switch away from it: a wait for a sign-in never asks it again.
        const before = (yield* whyOf(step, who.key))?.refusedSignIn;
        const refusedBefore = before === undefined ? {} : { refusedSignIn: before };
        const needsAgent = waitFor({
          why: "user_agent",
          tried: why?.tried ?? [],
          ...refusedBefore,
        });
        // A site refusing the client lets a sign-in through only with the
        // user agent it came with; it says nothing of the account.
        let clientBound = refusal === "client";
        if (clientBound && credential !== undefined && credential.userAgent === undefined)
          return yield* needsAgent;
        // A site asking the account to confirm it's a person says its
        // sign-in still works: the step waits for the person, keeping it.
        if (refusal === "account_check" && a.identity === "signed_in") {
          // An `account_check` hold on a browser sign-in is asked again
          // after 5 minutes, then 10, 20, and so on while it is ignored, up
          // to the hour, counted in memory apart from the step's network
          // backoffs and started over when the sign-in changes, so a
          // restart begins it again at 5 minutes.  It asks at all because a
          // browser tells no one it changed, and it backs off because a
          // signed-in request every few minutes for hours spends the
          // account against what pacing protects; an Explore or File
          // sign-in keeps its hour.
          const prior = accountChecks.get(id);
          const n = prior !== undefined && prior.hash === credential?.hash ? prior.n : 0;
          const browser = credential?.source === "browser";
          const wait = browser ? Math.min(BROWSER_RECHECK * 2 ** n, ACCOUNT_CHECK) : ACCOUNT_CHECK;
          if (browser) accountChecks.set(id, { n: n + 1, hash: credential.hash });
          return { _tag: "hold", hold: accountCheckHold(site, at, wait) } as const;
        }
        // An attempt that went out signed in asks the site first whether
        // its cookies still sign in: signed out, the sign-in expired, and
        // the step waits for a new one.  A site refusing the client isn't
        // asked, and one that answers the question with a challenge has
        // refused the client too.
        const asks = signInRuleOf(site)?.stillSignedIn !== undefined;
        if (a.identity === "signed_in" && credential !== undefined && !clientBound) {
          const check = yield* knowsAccount(credential);
          if (check === "client") {
            if (credential.userAgent === undefined) return yield* needsAgent;
            clientBound = true;
          }
          // A site that didn't answer is asked again shortly.
          if (asks && check === undefined) return yield* backoff();
          if (check === false) {
            const st = yield* signedOutBySite(credential);
            if (st._tag !== "signed_in")
              return {
                _tag: "hold",
                hold: signInHold(site, at, st, { why: "expired", tried: [] }),
              } as const;
            // Another source has a working one: the next attempt takes it.
            return { _tag: "again", who };
          }
        }
        // The account the site refused: this attempt's, unless the site
        // refused the client, else the one refused before.
        const account =
          credential === undefined || clientBound ? before : signInAccount(credential);
        const refusedNow = account === undefined ? {} : { refusedSignIn: account };
        // Nor does an anonymous one switch to a sign-in it would refuse
        // too, sending a request bound to fail.
        if (clientBound && who.identity === "anonymous" && !who.switched) {
          const st = yield* signIns.credential(site);
          if (st._tag === "signed_in" && st.credential.userAgent === undefined)
            return yield* needsAgent;
        }
        // A site whose sign-in is Off switches as any other: the switched
        // step waits at its next attempt's start for a sign-in, which only
        // the user's mode change brings (`sign_in`, with Turn on sign-in as
        // its fix), and a fetch probes again as it once one comes.
        // Once, the other identity.  A probe goes on as it at once, its
        // next attempt starting or waiting for a sign-in; a fetch's data
        // was made as this identity, so its item is probed again as the
        // other (ARCHITECTURE.md, Sign-ins).
        if (!who.switched) {
          const switchedFor: SignInWhy = why ?? {
            why:
              e._tag === "engine_error" && e.class._tag === "wall"
                ? whyOfAnswers([e.class.reason])
                : "unknown",
            tried: [],
          };
          const bare = (yield* whyOf(step, who.key))?.bare;
          yield* switchWho(step, who, at, {
            ...(bare === undefined ? {} : { bare }),
            ...switchedFor,
            ...refusedNow,
          });
          if (a.request !== "probe") return { _tag: "reprobe" };
          return {
            _tag: "again",
            who: {
              key: who.key,
              identity: who.identity === "signed_in" ? "anonymous" : "signed_in",
              switched: true,
            },
          };
        }
        // No identity left: a failure the contract names says more than
        // the ladder's own; otherwise the account can't see it, or, where
        // the site wasn't asked, it can't be told from a sign-in gone bad.
        // Both identities were tried.
        const tried = why?.tried ?? [];
        // Only an account another may be: a wall's age or members; any other
        // failure the contract names says more than the ladder's own.
        const named = namedOf(e, site, true);
        if (named?.code === "age_restricted" || named?.code === "members_only")
          return yield* waitFor({
            why: named.code === "age_restricted" ? "account_age" : "account_members",
            tried,
            ...refusedNow,
          });
        if (named !== undefined) return { _tag: "failed", failure: named } as const;
        return yield* waitFor({
          why: asks && !clientBound ? "no_access" : "refused",
          tried,
          ...refusedNow,
        });
      });
    // When each downloader's turn as this identity was refused, for `Pass.unclear`.
    const turnsRefusedAt = () => trails.get(id)?.refusedAt[a.identity] ?? {};
    // Whether a refusal without a why says something of who was refused now, as
    // what `Pass.unclear` takes: not signed out while the site's account may
    // still answer, but where that is closed or out of its hour, or is no help
    // to the item's list.
    const refusalStands = (at: GateKey, who: Who) =>
      Effect.gen(function* () {
        const siteAccount = yield* accountNow(at.site);
        if (a.identity === "signed_in" || siteAccount === undefined) return { siteAccount };
        const { tryAt: _, ...ask } = signed.ask;
        const holds = cantAsk(at, { ...ask, as: siteAccount });
        if (holds?.until !== undefined) return { siteAccount, until: holds.until };
        return (yield* helplessFor(step, at.site, at.route, who.key, signed)) === undefined
          ? undefined
          : { siteAccount };
      });
    // A probe's ladder that ended with no downloader reading the link, as
    // `endOf` says from its `turns`: a failure, `gone`, a hold, or the
    // sign-in, which `signInMayHelp` goes on to as for any refusal.  A hold
    // the ladder ends on starts it again from its top when it lifts.
    const ladderEnded = (turns: ReadonlyArray<Tried>, who: Who) =>
      Effect.gen(function* (): Effect.fn.Return<SiteEnded<never> | Again | Elsewhere> {
        // A downloader the system wouldn't run may have read what the others
        // couldn't, so it is why, unless one brought the site's own word.
        // Stopped at a probe's ceilings alone, the ladder backs off as ever.
        const trail = trailOf(id);
        const rungs = ladderFor(trail.link, a.identity);
        const refused = trail.refused.findLast((r) => rungs.some((d) => d.id === r.engine));
        const answers = turns.filter((t) => t.identity === a.identity).map((t) => t.answer);
        if (
          refused !== undefined &&
          !answers.some(siteAnswered) &&
          (answers.length === 0 || !answers.every(atCeiling))
        )
          return { _tag: "failed", failure: refused.failure };
        const own = givenLink(step, signed.fromList);
        const end = endOf(turns, {
          signIn: !takesSignIn(site) ? "none" : (yield* signIns.isOff(site)) ? "off" : "on",
          switched: who.switched,
          own,
        });
        const mine = turns.filter((t) => t.identity === a.identity);
        const client = mine.some((t) => t.answer === "bot_check") ? "client" : undefined;
        // Waits as the turns say, or, once enough newer tools couldn't read
        // the page either, ends.  `as`: who the item goes out as next, where
        // a sign-in lifts the wait.
        const why = { why: whyOfAnswers(mine.map((t) => t.answer)), tried: mine } as const;
        const waiting = waitingOf(why);
        const named = trails.get(id)?.named[a.identity];
        // The versions this ladder tried: those its turns had, and for a
        // downloader whose turn is none of them, as one that handed the item
        // to another, the one set up now.
        const readers = readersOf(trailOf(id).link, a.identity, mine);
        const triedNow = Effect.map(versionsNow(readers), (ready): Versions => ({
          ...ready,
          ...Object.fromEntries(
            mine.flatMap((t) => (t.version === undefined ? [] : [[t.engine, t.version]])),
          ),
        }));
        const account =
          a.identity === "signed_in" && signed.credential !== undefined
            ? signInAccount(signed.credential)
            : undefined;
        // Its wait so far, going on with what this ladder tried.
        const waitOf = (waiting: Waiting, held: boolean) =>
          Effect.gen(function* () {
            const kept = yield* whyOf(step, who.key);
            const had = kept !== undefined && waitingOf(kept) === waiting ? kept.wait : undefined;
            const tools = yield* triedNow;
            const newer =
              waiting === "page_unread" &&
              had !== undefined &&
              readerUpdated(kept?.tried ?? [], had.tools, tools);
            return {
              held,
              tools: { ...had?.tools, ...tools },
              route: a.route,
              rounds: (had?.rounds ?? 0) + (newer ? 1 : 0),
              answersApart: true as const,
              stamp: yield* stamped,
              ...(account === undefined ? {} : { account, accountId: signed.ask.as }),
              ...(had?.untils === undefined ? {} : { untils: had.untils }),
              ...(isChosen(kept) ? { chosen: true as const } : {}),
            };
          });
        // What each downloader the site turned the item away from ran.
        const refusers = Effect.map(triedNow, (tools) => {
          const by = new Set(mine.flatMap((t) => (t.answer === "turned_away" ? [t.engine] : [])));
          return Object.fromEntries(Object.entries(tools).filter(([d]) => by.has(d)));
        });
        // What a link to a file refused alone keeps with its wait for a sign-in
        // where the site has none that works, one that is Off included: that it
        // asks for its turn once one comes.
        const lateBare = Effect.gen(function* (): Effect.fn.Return<{
          readonly bare?: NonNullable<SignInWhy["bare"]>;
        }> {
          if (
            trails.get(id)?.fileRefused !== true ||
            ruled(site) ||
            signed.watching === true ||
            (yield* signIns.credential(site))._tag === "signed_in"
          )
            return {};
          return { bare: { since: yield* stamped, route: a.route, file: true } };
        });
        const waits = (waiting: Waiting, as: Identity["_tag"]) =>
          Effect.gen(function* (): Effect.fn.Return<SiteEnded<never>> {
            const asksLater = as === "signed_in" ? yield* lateBare : {};
            const away = waiting === "turned_away";
            const key = away ? undefined : triesKey(site, a.route, readers);
            const pressed = trying.get(id)?.pressed === true;
            trailEnded(id);
            const before = trying.get(id);
            if (before !== undefined && before.key !== key) yield* tryEnded(id, before, "other");
            if (away) tries.leave(id);
            const stood = key === undefined ? undefined : tries.pace(key);
            yield* tryEnded(id, { key }, "same");
            const stands = key === undefined ? undefined : tries.pace(key);
            const pace = stands === undefined ? undefined : { ...stands, key: key! };
            // Only a timed try moves them, so this is written seldom.
            if (pace !== undefined && stood !== undefined && stood.at !== pace.at)
              yield* noted(sql`UPDATE sites_identities
                SET why = json_set(why, '$.wait.pace', json(${JSON.stringify(pace)}))
                WHERE json_extract(why, '$.wait.pace.key') = ${pace.key}`);
            const was = (yield* whyOf(step, who.key))?.wait;
            // The third in a row closes the site, whose gate then says it all.
            const shut = away
              ? yield* signed.pass.unclear(who.key, yield* refusers, {
                  siteAccount: yield* accountNow(site),
                  tried: mine,
                  at: turnsRefusedAt(),
                })
              : undefined;
            if (shut !== undefined) {
              // One set up while it ran told no one.
              yield* gates.newerTools(yield* versionsNow(readers));
              const before = yield* whyOf(step, who.key);
              const { refusedSignIn, musicCheck } = before ?? {};
              const keeps = {
                ...(musicCheck ? { musicCheck } : {}),
                ...(refusedSignIn === undefined ? {} : { refusedSignIn }),
              };
              const wait = yield* waitOf(waiting, false);
              // Its waits on other routes stay, whoever was refused there; else
              // its person's choice does, and one refused with the account goes on
              // with it alone.
              yield* Object.values(wait.untils ?? {}).some((t) => t > at)
                ? keepWho(step, who.key, a.identity, at, { ...why, ...keeps, wait })
                : isChosen(before)
                  ? keepWho(step, who.key, "anonymous", at, { why: "chosen", tried: [] })
                  : a.identity === "signed_in" && who.switched
                    ? keepWho(step, who.key, "signed_in", at, {
                        why: "unknown",
                        tried: turns,
                        ...keeps,
                      })
                    : noted(dropWho(step, who.key));
              return { _tag: "hold", hold: inLine(shut) };
            }
            const wait = yield* waitOf(waiting, true);
            const { until, times } = ownWait(
              at,
              was?.times === undefined ? 0 : was.times + (pressed ? 0 : 1),
            );
            if (wait.rounds >= ROUNDS) return notRead(site);
            const { refusedSignIn, passed, bare, musicCheck } = (yield* whyOf(step, who.key)) ?? {};
            yield* keepWho(step, who.key, as, at, {
              ...why,
              ...(musicCheck ? { musicCheck } : {}),
              // One passed says nothing of this wait, which the same account's
              // next try may end.
              ...(refusedSignIn === undefined || passed === true ? {} : { refusedSignIn }),
              ...(bare === undefined ? asksLater : { bare }),
              wait: {
                ...wait,
                ...(away ? { times, untils: { ...wait.untils, [a.route]: until } } : {}),
                ...(pace === undefined ? {} : { pace }),
              },
            });
            // The fix may be out already.
            if (waiting === "page_unread") yield* host.lookForNewerTools;
            // A version set up while this ladder ran told no one: it is due now.
            const late = untried(wait.tools, yield* versionsNow(readers));
            const w = {
              tried: mine,
              since: at,
              lifts: as === "signed_in" && a.identity === "anonymous",
            };
            return {
              _tag: "hold",
              hold: away
                ? awayHold(site, readers, { ...w, until: late ? at : until })
                : yield* unreadHold(site, key!, readers, w, late ? at : pace?.at),
            };
          });
        // A refusal with a failure of its own is of the item, as TikTok's of
        // a post that may be removed: waiting for the connection would ask
        // for it forever.
        const refusedItem = answer === "turned_away" ? namedOf(e, site, true) : undefined;
        // Whether the site turned away the connection, not the account: it
        // still knows the account, doesn't answer that either, or gives no
        // way to ask.  There it may mean a stale sign-in too, which the wait
        // offers to renew (`awayHold`).
        const connectionAlone = Effect.gen(function* () {
          const { credential } = signed;
          if (waiting !== "turned_away" || client !== undefined || credential === undefined)
            return false;
          if (refusedItem !== undefined) return false;
          const check = yield* knowsAccount(credential);
          return check === true || check === undefined;
        });
        // On to the other identity, or a wait for one, which says nothing to
        // the downloads that wait as this one did: the next has its turn now.
        const otherwise = (refusal: "client" | undefined, w: SignInWhy) =>
          Effect.gen(function* () {
            const wait = waiting === undefined ? {} : { wait: yield* waitOf(waiting, false) };
            const t = trying.get(id);
            if (t !== undefined) yield* tryEnded(id, t, "other");
            tries.leave(id);
            return yield* signInMayHelp(refusal, { ...w, ...wait });
          });
        // The downloaders understood the site: its words, or that nothing is
        // there, with the sign-in offered where a Retry would try it (`endOf`,
        // `site.own`) and no account was.  A failure a turn named, such as the
        // files Arroxy can't make, says more than either.
        const noAccountTried = a.identity === "anonymous" && !who.switched && takesSignIn(site);
        const signedOutOnly = own && noAccountTried;
        type FailedEnd = { readonly _tag: "failed"; readonly failure: Failed };
        const understood = (how: "preview" | "answered" | "nothing"): FailedEnd => {
          if (how === "preview")
            return {
              _tag: "failed",
              failure: {
                code: "preview_only",
                params: {
                  site,
                  signedIn:
                    a.identity === "signed_in" || turns.some((t) => t.identity === "signed_in"),
                },
              },
            };
          const said = mine.findLast((t) => t.answer === "answered")?.said;
          return {
            _tag: "failed",
            failure:
              named !== undefined && named.code !== "no_files"
                ? named
                : how === "answered"
                  ? {
                      code: "site_answered",
                      params: {
                        site,
                        ...(said === undefined ? {} : { said }),
                        ...(signedOutOnly ? { signIn: true as const } : {}),
                        tried: wireTried(turns),
                      },
                    }
                  : signedOutOnly
                    ? { code: "nothing_signed_out", params: { site } }
                    : { code: "no_files", params: {} },
          };
        };
        // How an item refused by name (`refusedItem`) ends with no account to
        // try it, offering the sign-in to a list's download too, since a
        // refusal sends each of those to the account (`endOf`).
        const refusedEnd: FailedEnd | undefined =
          refusedItem === undefined
            ? undefined
            : {
                _tag: "failed",
                failure:
                  refusedItem.code === "gone_or_closed" && noAccountTried
                    ? { code: "gone_or_closed", params: { site, signIn: true } }
                    : refusedItem,
              };
        const signedOutEnd =
          refusedEnd === undefined || !noAccountTried ? {} : { signedOut: refusedEnd.failure };
        // The account's tries for the list this is an entry of.
        const forList =
          signed.credential === undefined
            ? undefined
            : listAccountOf(step, signed.fromList, { site, route: a.route }, signed.credential);
        // On to another sign-in, or its end, once the account was refused by
        // name, which its list's other entries learn from.
        const toldList = <E extends { readonly _tag: string }>(e: E) =>
          Effect.gen(function* () {
            if (forList === undefined || refusedItem === undefined || e._tag !== "failed") return e;
            // Those waiting for their turn with the account wait no more.
            if (listAccounts.refused(forList, who.key, yield* stamped))
              yield* gates.lookAgain(a, signed.ask.as);
            return e;
          });
        switch (end._tag) {
          case "unsupported_link":
            return { _tag: "failed", failure: { code: "unsupported_link", params: {} } } as const;
          case "allowance": {
            // Held until the allowance resets, after which the ladder starts
            // again from its top.
            trailEnded(id);
            const spent = mine.findLast((t) => t.answer === "allowance")!;
            return yield* allowanceEnd(spent.engine, untilOf(spent.until), turns);
          }
          case "backoff":
            trailEnded(id);
            return yield* backoffOnRoute();
          case "gone":
            return { _tag: "gone" } as const;
          case "sign_in":
            const without =
              end.or === undefined
                ? refusedEnd
                : end.or === "gone"
                  ? ({ _tag: "gone" } as const)
                  : understood(end.or);
            if (without !== undefined && (yield* withoutSignInNow(site))) return without;
            // A link to a file refused with no more than a status asks for the
            // account in its turn, as a page's refusal does (`bareRefusal`).
            if (trails.get(id)?.fileRefused === true && !ruled(site) && signed.watching !== true) {
              const st = yield* signIns.credential(site);
              if (st._tag === "signed_in")
                return (yield* takesTurn(who, turns, st, { file: true })) ?? (yield* backoff());
            }
            // Not where that account was no help to its list's other entries.
            if (
              waiting === "turned_away" &&
              (yield* helplessFor(step, site, a.route, who.key, signed)) !== undefined
            )
              return refusedEnd ?? (yield* waits("turned_away", "signed_in"));
            // With a sign-in there already, the item goes out with it.
            if (
              without === undefined &&
              waiting !== undefined &&
              (yield* signIns.credential(site))._tag !== "signed_in"
            )
              return yield* waits(waiting, "signed_in");
            // It goes on with an account that can't be asked now: until that
            // may answer for it, its refusal counts as it stands, else each
            // that waits would ask signed out in vain.
            if (waiting === "turned_away") {
              const counts = yield* refusalStands({ site, route: a.route }, who);
              if (counts !== undefined)
                yield* signed.pass.unclear(who.key, yield* refusers, {
                  ...counts,
                  tried: mine,
                  at: turnsRefusedAt(),
                });
            }
            return yield* otherwise(client, {
              why: end.why,
              tried: turns,
              ...(yield* lateBare),
              ...signedOutEnd,
              ...(without === undefined || (yield* signIns.credential(site))._tag === "signed_in"
                ? {}
                : without._tag === "gone"
                  ? { orGone: true as const }
                  : { orFails: without.failure }),
            });
          case "failed":
            if (end.on === "preview" || end.on === "answered" || end.on === "nothing")
              return understood(end.on);
            if (end.on === "off" && refusedEnd !== undefined) return refusedEnd;
            if (end.on === "off" && waiting !== undefined)
              return yield* waits(waiting, "signed_in");
            if (end.on === "refusal" && waiting !== undefined && (yield* connectionAlone))
              return yield* waits(waiting, a.identity);
            // A list inside another that can't be read ends, so the list
            // around it goes on without it.
            if (
              end.on === "not_read" &&
              waiting !== undefined &&
              named === undefined &&
              trails.get(id)?.nested !== true
            )
              return yield* waits(waiting, a.identity);
            if (end.on !== "not_read")
              return yield* toldList(
                yield* otherwise(client, {
                  why: whyOfAnswers(mine.map((t) => t.answer)),
                  tried: turns,
                  ...(yield* lateBare),
                }),
              );
            return named === undefined
              ? notRead(site)
              : ({ _tag: "failed", failure: named } as const);
        }
      });
    // The site asked whether this is a bot, in its own words, which is about who
    // asked, never the item: that account is closed there, signed out included.
    // A look-up goes on with the site's account where it may, and one sent there
    // so before goes by whichever opens first; a fetch, made as who its item was
    // looked up as, has it looked up again.
    const botChecked = Effect.gen(function* (): Effect.fn.Return<
      SiteEnded<never> | Again | Elsewhere
    > {
      const { credential } = signed;
      // A sign-in that has ended is asked the same: a new one lifts that.
      if (credential !== undefined && (yield* knowsAccount(credential)) === false)
        return yield* signInMayHelp();
      const { ask } = signed;
      const tool = toolOf(engine);
      const version = versions.get(id);
      const turn: Tried = { engine, identity: a.identity, answer: "turned_away", bot: true };
      const tried = tryingNow() ? [turn] : undefined;
      if (tried !== undefined) turns.set(id, tried);
      const wait = yield* signed.pass.refused({
        why: "bot_check",
        account: ask.as,
        tried,
        ...(version === undefined ? {} : { versions: { [engine]: version } }),
      });
      // One set up while it ran told no one.
      if (tool !== undefined) yield* gates.newerTools(yield* versionsNow([engine]));
      if (a.request !== "probe")
        return mayReprobe
          ? yield* reprobe(retries, retries.reprobes + 1)
          : { _tag: "hold", hold: inLine(wait) };
      const all = trails.get(id)?.turns ?? [turn];
      trailEnded(id);
      const t = trying.get(id);
      if (t !== undefined) yield* tryEnded(id, t, "other");
      tries.leave(id);
      if (who === undefined) return { _tag: "hold", hold: inLine(wait) };
      const past = yield* pastBotCheck(
        step,
        site,
        a.route,
        who,
        { ...ask, tryAt: undefined },
        signed,
      );
      if (past !== undefined) {
        yield* keepWho(step, who.key, "signed_in", at, wentPastBotCheck(all));
        return { _tag: "again", who: past };
      }
      if ((yield* whyOf(step, who.key))?.botCheck === true) {
        const as = yield* signedOutAgain(step, site, who.key);
        const out = yield* gates.closedTo({ site, route: a.route }, { ...ask, as: signedOut });
        return out === undefined ? { _tag: "again", who: as } : { _tag: "hold", hold: inLine(out) };
      }
      return { _tag: "hold", hold: inLine(wait) };
    });
    // What a downloader's own answer leads to outside a probe's ladder, as
    // at a fetch.
    const byWhy = (
      c: Extract<DownloaderClassOf, { readonly _tag: "downloader" }>,
    ): Effect.Effect<SiteEnded<never> | Again | Elsewhere> => {
      switch (c.why) {
        case "turned_away":
          return c.bot === true ? botChecked : signInMayHelp();
        case "refused":
          return signInMayHelp();
        case "bot_check":
          return signInMayHelp("client");
        case "no_reader":
          return ended({ _tag: "failed", failure: { code: "unsupported_link", params: {} } });
        // Its own key's allowance holds the site's steps on the route, as
        // the site's own limit would, until it resets.
        case "allowance":
          return allowanceEnd(engine, untilOf(c.until));
        case "too_many":
        case "too_slow":
          return backoffOnRoute();
        case "nothing":
        case "answered":
          return ended(failedWith(e));
        // An error the adapter doesn't recognize ends the step with the
        // tool's own words, as `engine_error`, where the contract names no
        // failure for its code.
        case "unreadable":
          return ended(failedWith(e));
      }
    };
    // A tool whose file went missing, as antivirus quarantine does: the next
    // attempt's `ensureTool` checks it again and reinstalls it.  One the system
    // refuses to run says nothing of the link, so in a probe's ladder the next
    // downloader has its turn.
    if (e._tag === "spawn_error") {
      if (e.reason.startsWith("missing")) return backoff();
      const refused = refusedTool(e);
      if (refused === undefined || signed.ladder === undefined || who === undefined)
        return ended(failedWith(e));
      const { next } = signed.ladder;
      return Effect.gen(function* () {
        const at = yield* stamped;
        const trail = trailOf(id);
        trail.refused = [
          ...trail.refused.filter((r) => r.engine !== engine),
          { engine, failure: refused, at },
        ];
        return next
          ? ({ _tag: "elsewhere", sent: false } satisfies Elsewhere)
          : yield* ladderEnded(trail.turns, who);
      });
    }
    if (answer !== undefined && who !== undefined && signed.ladder !== undefined) {
      const next = signed.ladder.next;
      return Effect.gen(function* () {
        yield* logged;
        const until =
          e._tag === "engine_error" && e.class._tag === "downloader" && e.class.why === "allowance"
            ? e.class.until
            : undefined;
        if (answer === "allowance" && (yield* keyedNow(engine)))
          yield* recordAllowance(site, a.route, engine, untilOf(until));
        const said = saidOf(e._tag === "engine_error" ? e.said : undefined);
        const version = toolOf(engine) === undefined ? undefined : versions.get(id);
        if (answer === "turned_away") {
          const { refusedAt } = trailOf(id);
          refusedAt[a.identity] = { ...refusedAt[a.identity], [engine]: yield* stamped };
        }
        const turns = turned(
          id,
          {
            engine,
            identity: a.identity,
            answer,
            ...(until === undefined ? {} : { until }),
            ...(said === undefined ? {} : { said }),
            ...(version === undefined ? {} : { version }),
            ...(asksIfBot(e) ? { bot: true as const } : {}),
            ...(limitsNetwork(e) ? { limit: true as const } : {}),
            ...(e._tag === "engine_error" && e.code === "files_unsupported"
              ? { unusable: true as const }
              : {}),
          },
          namedOf(e, site, a.identity === "signed_in"),
        );
        if (
          e._tag === "engine_error" &&
          e.class._tag === "downloader" &&
          e.class.why === "turned_away" &&
          e.class.bot === true
        ) {
          yield* countAnswer(id, a, engine, answer);
          return yield* botChecked;
        }
        if (signed.fileAlone === true && a.identity === "anonymous") trailOf(id).fileRefused = true;
        const goesOn = next && !isWallReason(answer);
        // Refused as an account, in whatever words.  A wall that says who may
        // see the item, or a page none of them reads, is about that item alone.
        const block =
          !goesOn &&
          turns.some(
            ({ identity, answer: x }) =>
              identity === "signed_in" && (x === "sign_in" || (isRefusal(x) && !isWallReason(x))),
          )
            ? yield* accountRefused({ site, why: "blocked" })
            : undefined;
        yield* countAnswer(id, a, engine, answer);
        if (block !== undefined) return block;
        // A wall is the site's word: no other downloader is asked.
        if (goesOn) {
          // While the next one is closed or tried by another, this refusal
          // counts as it stands, until that lets one in: else each link that
          // waits would meet it in vain.
          const rungs = ladderFor(trailOf(id).link, a.identity).map((d) => d.id);
          const then = rungs[rungs.indexOf(engine) + 1];
          const at = { site, route: a.route };
          if (answer === "turned_away" && then !== undefined && signed.pass.closedFor(then)) {
            const counts = yield* refusalStands(at, who);
            const ran = { [engine]: "", ...(yield* versionsNow([engine])) };
            if (version !== undefined) ran[engine] = version;
            if (counts !== undefined)
              yield* signed.pass.unclear(who.key, ran, {
                ...counts,
                tried: turns,
                at: turnsRefusedAt(),
                next: then,
              });
          }
          return { _tag: "elsewhere", sent: answer !== "no_reader" } satisfies Elsewhere;
        }
        return yield* ladderEnded(turns, who);
      });
    }
    if (e._tag === "gone")
      return Effect.gen(function* () {
        yield* logged;
        const gone = { _tag: "gone" } as const;
        const list = listOf(step, signed.fromList);
        if (
          list === undefined ||
          site !== "youtube" ||
          signed.ladder === undefined ||
          who?.identity !== "anonymous" ||
          who.switched ||
          e.part !== undefined ||
          e.private === true ||
          signed.watching === true
        )
          return gone;
        const track = parseYoutubeLink(trailOf(id).link);
        if (
          track?.page.page !== "video" ||
          track.page.video === undefined ||
          track.podcast ||
          (!track.music && !albums.has(list)) ||
          (yield* signIns.useOf(site)) !== "better" ||
          (yield* signIns.credential(site))._tag !== "signed_in"
        )
          return gone;
        if (!asksAccount(list)) return gone;
        return yield* signInMayHelp(undefined, {
          musicCheck: true,
          why: "unknown",
          tried: [{ engine, identity: "anonymous", answer: "gone" }],
        });
      });
    switch (e.class._tag) {
      // A name the tool couldn't resolve fails the step when the link's
      // host doesn't exist (`hostNames.ts`, asked of the link's origin);
      // otherwise, as for a computer offline, it is a request that got no
      // answer.
      case "backoff": {
        const { after, noAnswer, unresolved } = e.class;
        if (ofDrive(e) && signed.folder !== undefined) return driveWait(signed.folder);
        if (unresolved === undefined)
          return backoffOnRoute(after, noAnswer, ofDrive(e) ? undefined : true);
        return Effect.flatMap(
          host.linkHostMissing({
            ...(signed.origin === undefined ? {} : { link: signed.origin }),
            ...(unresolved.host === undefined ? {} : { named: unresolved.host }),
            direct: signed.route._tag === "direct",
          }),
          (missing) =>
            missing
              ? ended({ _tag: "failed", failure: { code: "host_not_found", params: { site } } })
              : backoffOnRoute(after, noAnswer, true),
        );
      }
      case "cooldown": {
        // The site of the host that gave it, which may not be the step's.
        const on = e.class.on;
        const { failing: ended_, ...rest } = retries;
        const unlike = ended_ === undefined ? Effect.void : keepRetries(step, rest, at);
        const by = limitedSite(site, e.class.host);
        // Servers that only keep a site's files say nothing of the site.
        const { kind } = signed.ask;
        const apart = on === "site" && pacingOf(by).filesApart === true;
        if (apart && (kind === "download" || kind === "play"))
          return fileRefused(refusedAs(e.class), e.class.after);
        const l: SiteRefused = {
          site: by,
          why: refusedAs(e.class),
          after: waitAsked(e.class.after),
          ...(on === "account" ? { account: a.identity } : {}),
          ...(typeof on === "object" || (apart && kind === "extra")
            ? { extras: true as const }
            : {}),
        };
        const oneFile = e.class.oneFile === true;
        return Effect.flatMap(
          Effect.andThen(
            unlike,
            l.why === "blocked" ? bareRefusal(l, oneFile) : Effect.succeed(undefined),
          ),
          (next) => (next === undefined ? limited(l) : Effect.succeed(next)),
        );
      }
      case "not_yet": {
        const given = e.class.at;
        const t = given === undefined ? NaN : Date.parse(given) * 1000;
        const passes = { since: at, keys: [], startNow: false, tryNow: false };
        // A start that has passed says no more of when than none does, and
        // would lift the hold at once, to ask again without end.  It may
        // start any minute, so a person may ask now (Try now).
        const timed = t > at;
        return ended({
          _tag: "hold",
          hold: !timed
            ? e.class.liveRecording === true
              ? // Only the site knows when the recording is ready, so a
                // person may ask now (Try now).
                {
                  code: "live_processing",
                  params: { site },
                  ...passes,
                  tryNow: true,
                  until: at + NOT_YET,
                }
              : {
                  code: "not_yet_untimed",
                  params: { site },
                  ...passes,
                  tryNow: t <= at,
                  until: at + NOT_YET,
                }
            : { code: "not_yet", params: { at: rfc3339(t) }, ...passes, until: t },
        });
      }
      case "reprobe": {
        // A probe can't be answered by probing again: it backs off.
        // Past every backoff it had, for other errors too, so the next waits.
        return mayReprobe
          ? reprobe(retries, retries.backoffs + 1)
          : backoff(undefined, undefined, undefined, a.request === "probe" ? undefined : true);
      }
      case "wall":
        return signInMayHelp();
      case "account_check":
        return Effect.flatMap(accountRefused({ site, why: "blocked" }), (block) =>
          block === undefined ? signInMayHelp("account_check") : ended(block),
        );
      case "downloader":
        return byWhy(e.class);
      case "final":
        return Effect.andThen(logged, ended(failedWith(e)));
      // Met before Sites hands an error on (`ownEndOf`); of any other fetch
      // it says no more than that the file changed: the item is probed again.
      case "start_over":
        return mayReprobe ? reprobe(retries, retries.backoffs + 1) : backoff();
    }
  };

  // The tools a call declares, readied, or the hold or failure that keeps
  // the call from starting.
  const ready = (
    names: ReadonlyArray<ToolName>,
    at: Micros,
    tryAt: Micros | undefined,
  ): Effect.Effect<
    | { readonly _tag: "ready"; readonly tools: { [T in ToolName]?: ToolRef } }
    | { readonly _tag: "hold"; readonly hold: Hold }
    | { readonly _tag: "failed"; readonly failure: ToolFailure }
  > =>
    Effect.gen(function* () {
      const tools: { [T in ToolName]?: ToolRef } = {};
      for (const name of names) {
        const r = yield* host.ensureTool(name, at, tryAt);
        if (r._tag !== "ready") return r;
        tools[name] = r.ref;
      }
      return { _tag: "ready", tools } as const;
    });

  // An error met while the step's folder is offline or full becomes that
  // hold and costs no attempt; a folder this machine can't use fails with
  // its own fix; only with the folder ready does the error's class decide
  // (ARCHITECTURE.md, Failures).  `left`: the bytes the attempt still had to
  // write, the room a full disk must get back.
  const viaFolder = <X>(
    folder: string,
    at: Micros,
    left: number,
    otherwise: () => Effect.Effect<SiteEnded<never> | X>,
  ): Effect.Effect<SiteEnded<never> | X> =>
    Effect.flatMap(
      host.runFolderState(folder, at, left),
      (state): Effect.Effect<SiteEnded<never> | X> => {
        if (state._tag === "hold")
          return Effect.succeed({ _tag: "hold", hold: state.hold } as const);
        if (state._tag === "failed")
          return Effect.succeed({
            _tag: "failed",
            failure: folderFailure(state),
          } as const);
        return otherwise();
      },
    );

  // Passes the gate, leases its slot and starts the attempt, or answers the
  // hold.  `extra`: how many past the network's slots it may run, for Start
  // now, which also lifts the site's request cap (ARCHITECTURE.md, Waits,
  // "Start now jumps the queue"); `tryAt`: the task's Try now stamp.  A
  // request takes the slot `resourceOf` names.  `folder`: where a fetch
  // writes, which a full disk holds.
  // `released` runs once a started step's fiber ends, however it ends,
  // after every attempt it went on to in that fiber (a switch of identity);
  // never when it didn't start.
  // `picked`: the route a caller already read for this attempt, as a probe
  // keys its fresh offer by, so both are the same.  `who`: who it goes out
  // as (`whoFor`); absent, anonymous with no identity to switch, as
  // SponsorBlock's requests.  Signed in, it takes the site's working
  // sign-in, whose fresh copy the run gets, or waits for one.
  // `R`: what the runner's attempt answers, which is the step's `A`
  // unless `goesOn` carries it on, as a share's target goes on to its probe,
  // or gives the `A` to end with, so the step never ends with an `R`.
  const start = <A, F extends boolean = false, R = A>(
    step: StepRef,
    site: string,
    runner: Runner<R>,
    request: Request,
    onEnd: (e: SiteEnded<A>) => Effect.Effect<void>,
    opts: {
      readonly extra: number;
      readonly tryAt: Micros | undefined;
      readonly folder?: string;
      readonly released?: Effect.Effect<void>;
      readonly who?: Who;
      readonly inFiber?: F;
      // The list task whose walk added the task, and when a person last sent
      // the task again.
      readonly fromList?: string;
      readonly retriedAt?: Micros;
      // A look-up's own probe, which a person waits on (`Ask.click`).
      readonly lookUp?: true;
      // The search for one name of a list.
      readonly named?: true;
      // Takes no slot and no share of the speed limit: a playback, which
      // plays in real time (ARCHITECTURE.md, Site pages).
      readonly noSlot?: true;
      // The download's own speed limit.
      readonly speedLimit?: OwnLimit;
      // An extra beside the task's main output (`resourceOf`), which its
      // delivery waits on: past the site's request cap
      // (`mayPassAsWaitedOn`).
      readonly role?: "extra";
      // A turn of a probe's ladder (`outcomeOf`'s `signed.ladder`).
      readonly ladder?: true;
      // A look-up to play the item now (`probe`'s `watching`).
      readonly watching?: boolean;
      // What goes on after the downloader's turn, when it didn't read the
      // link: the next downloader of the ladder's attempt, run in the step's
      // own fiber as a hand-off's is.  Absent on the ladder's last downloader.
      readonly elsewhere?: Effect.Effect<Effect.Effect<Next<A>>>;
      // How the ladder starts over at the top of `who`'s order once the
      // step switches identity; absent, the switch tries the same downloader.
      readonly restart?: (who: Who) => Effect.Effect<Effect.Effect<Next<A>>>;
      // `link`: where the attempt goes, which the manifest may refuse; its
      // route is the link's unless `picked`.
    } & (
      | { readonly link: string; readonly picked?: undefined }
      | { readonly picked: Route; readonly link?: string }
    ) &
      ([R] extends [A]
        ? { readonly goesOn?: (value: R) => GoesOn<A> | undefined }
        : { readonly goesOn: (value: R) => GoesOn<A> | { readonly answer: A } }),
  ): Effect.Effect<F extends true ? Started | InFiber : Started> => {
    const { tryAt, folder, who } = opts;
    const released = opts.released ?? Effect.void;
    const id = stepId(step);
    // Every end the step reports goes through here, from its fiber or
    // before it starts.  Nothing on the way from here to its owner may die,
    // so what is written there is `noted`: the fiber's guard (`fibers`' run)
    // takes the end for told.
    const ended = (e: SiteEnded<A>) =>
      Effect.withFiber((f) => {
        reported.add(f);
        return onEnd(withTried(e, trails.get(id)?.turns ?? []));
      });
    // Its end as a defect, `engine`'s or the core's own (`arroxy`).
    const died = (engine: string, cause: Cause.Cause<unknown>) =>
      ended({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine, output: Cause.pretty(cause) } },
      });
    // The step goes on in its own fiber, which Tasks sees running
    // throughout: `prepare` first, interruptible, then the next attempt
    // starts, or the step ends with the hold it meets or the answer found.
    // A stop waits out the gate, so a slot it leases always has its
    // attempt's cleanup in place; a hold or an answer is reported after,
    // unless a stop came meanwhile.
    // `midway`: on to its link's next downloader, whose turn soon comes where
    // no more than a pause or a slot holds it.
    const goOn = (prepare: Effect.Effect<Effect.Effect<Next<A>>>, midway = false) =>
      Effect.gen(function* () {
        const next = yield* prepare;
        const n = yield* Effect.uninterruptibleMask((again) =>
          Effect.flatMap(next, (n) =>
            n._tag === "run" ? Effect.as(n.runIn(again), undefined) : Effect.succeed(n),
          ),
        );
        if (n?._tag === "hold")
          yield* ended(
            midway && (n.hold.code === "pacing" || n.hold.code === "slot")
              ? { ...n, hold: { ...n.hold, midway: true } }
              : n,
          );
        else if (n?._tag === "end") yield* ended(n.e);
      });
    // One attempt as `who`, or the hold or end that keeps it from starting.
    // `inFiber`: offered again from the step's own fiber, after its last
    // attempt ended, as a switch of identity is, so the attempt runs on in
    // that fiber, which a stop still interrupts, and Tasks sees one step
    // running throughout.
    const attemptAs = (who: Who | undefined, inFiber: boolean): Effect.Effect<Started | InFiber> =>
      Effect.suspend(() => {
        const place = Scope.makeUnsafe();
        // A start that dies before its attempt runs gives its place back.
        return Effect.onError(attemptIn(place, who, inFiber), () => givesBack(place));
      });
    // What an attempt that doesn't go out held of its site and its host.
    const givesBack = (place: Scope.Closeable) =>
      Effect.andThen(Scope.close(place, Exit.void), hostEnded(id));
    // `place`: what it holds at the site's gate, its place there and a try for
    // the others.
    const attemptIn = (
      place: Scope.Closeable,
      who: Who | undefined,
      inFiber: boolean,
    ): Effect.Effect<Started | InFiber> =>
      Effect.gen(function* () {
        if (draining) return { _tag: "ended" } as const;
        // Before any hold, sign-in or slot: a refused site waits on nothing.
        if (opts.link !== undefined && refused(opts.link)) {
          yield* ended(refusedAt(opts.link));
          return { _tag: "ended" } as const;
        }
        const at = yield* now;
        const chosenAt = inFiber ? at : Math.min(at, (yield* ChosenAt).at ?? at);
        const route =
          opts.picked === undefined
            ? yield* settings.routeTo(opts.link).pipe(Effect.orDie)
            : opts.picked;
        if (!runner.routes.includes(routeKind(route))) {
          yield* ended({
            _tag: "failed",
            failure: { code: "no_downloader_on_route", params: { route: routeKind(route) } },
          });
          return { _tag: "ended" } as const;
        }
        const identity = identityOf(who?.identity ?? "anonymous", site);
        let credential: Credential | undefined;
        if (identity._tag === "signed_in") {
          const st = yield* signIns.credential(site);
          // No sign-in, the site's turned Off included, which only the
          // user's mode change brings back: the step waits for one.
          if (st._tag !== "signed_in") {
            // A fetch goes out as its data's probe did, so where a probe
            // would now go out signed out, as once signed-in downloads are no
            // longer chosen, its item is probed again.  An extra's would take
            // its download with it.
            if (
              request !== "probe" &&
              opts.role !== "extra" &&
              who !== undefined &&
              (yield* whoFor(step, site, who.key)).identity === "anonymous"
            ) {
              // Once until bytes come: a page of another site that embeds the
              // item is looked up as that site has it, signed in again.
              if (!backToSignedOut.has(id)) {
                backToSignedOut.add(id);
                yield* ended({ _tag: "reprobe" });
                return { _tag: "ended" } as const;
              }
            }
            const held = yield* signInHeld(step, who, st);
            if (!signInStamps.has(id)) signInStamps.set(id, yield* stamped);
            return {
              _tag: "hold",
              hold: signInHold(
                site,
                at,
                st,
                saidOfLink(held, givenLink(step, opts.fromList)),
                request === "probe",
              ),
            } as const;
          }
          // The account the site already refused this item waits for
          // another, a rotation of its cookies included, or for Try now; a
          // wait for a sign-in that knows its browser, for one with its user
          // agent.
          if (who !== undefined) yield* triesRefused(step, site, who, tryAt);
          const kept = yield* signInHeld(step, who, st);
          if (
            refusedThis(st, kept) ||
            (kept.why === "user_agent" && st.credential.userAgent === undefined)
          )
            return { _tag: "hold", hold: signInHold(site, at, st, kept) } as const;
          signInStamps.delete(id);
          // The read brought a sign-in, which may show an item a site hides:
          // with it gone again, the item waits for one, never ends gone.
          if (endWithoutSignIn(kept) !== undefined)
            yield* sql`UPDATE sites_identities SET why = json_remove(why, '$.orGone', '$.orFails')
              WHERE task = ${step.task} AND epoch = ${step.epoch} AND item = ${who?.key ?? ""}`.pipe(
              Effect.orDie,
            );
          credential = st.credential;
        }
        const a: Attempt = {
          site,
          route: routeKey(route),
          identity: identity._tag,
          request,
        };
        // The step's own backoff holds it, offered early or after a restart,
        // unless Try now passes it (ARCHITECTURE.md, Waits, "Try now is
        // `tryAt`"), on its route alone.  Read once: from here this attempt
        // alone changes them.
        let retries = yield* retriesOf(step, at);
        if (retries.backoff !== undefined && retries.backoff.route !== a.route) {
          // Its own object: the row stays until bytes come, which drop it.
          retries = { ...noRetries };
          silent.delete(stepId(step));
          failedTries.delete(stepId(step));
        }
        // Its files go to another folder since, which may be on a good drive.
        if (
          retries.drive > 0 &&
          folder !== undefined &&
          retries.driveFolder !== path.dirname(folder)
        )
          retries = { ...noRetries };
        const most = retries.failing?.most;
        if (most !== undefined && !reached.has(stepId(step))) reached.set(stepId(step), most);
        const b = retries.backoff;
        if (
          b !== undefined &&
          b.until > at &&
          !triesPast(a, yield* pressAt(step, site, tryAt), b, retries.failing)
        )
          return {
            _tag: "hold",
            hold:
              retries.drive > 0 && folder !== undefined
                ? driveHold(step, folder, b, a)
                : backoffHold(
                    step,
                    site,
                    b,
                    a,
                    silent.get(stepId(step)) ?? 0,
                    retries.failing,
                    triedOn(stepId(step), b),
                  ),
          } as const;
        // Try now let it past its backoff, a cooldown's gate or its quiet
        // host below: a trial, until bytes come, or past a cooldown until
        // its attempt ends (`tryingNow`).
        let trying = b !== undefined && b.until > at;
        // Where nothing at the site gets through, those that haven't tried
        // are let in one by one, but a look-up a person waits on goes.  What
        // they watch isn't counted, nor what a service is asked of an item,
        // which has a limit of its own (`fromService`).
        const wears =
          opts.watching === true ||
          opts.noSlot === true ||
          request === "segments" ||
          request === "lyrics"
            ? undefined
            : wearsAt(a, folder);
        const failer = failerOf(step);
        const let_ =
          wears === undefined ||
          opts.lookUp === true ||
          givingUp.mayTry(wears, failer, a.identity === "anonymous" ? tryAt : undefined, at);
        if (let_ === "by_press") trying = true;
        if (wears !== undefined && !let_) {
          yield* letIn(wears);
          return {
            _tag: "hold",
            hold: {
              code: "site_failing",
              params: { site },
              since: at,
              keys: [wears, ROUTE_KEY],
              startNow: false,
              tryNow: a.identity === "anonymous",
              spends: true,
            },
          } as const;
        }
        const routeDown = yield* host.routeGate(route, at, tryAt);
        if (routeDown !== undefined) return { _tag: "hold", hold: routeDown } as const;
        const origin = originOf(opts.link);
        // Its first bytes or any word from the site: the host answers, which
        // wakes every step waiting on it at once, not when this one ends.
        // The others at the site go on once it does.
        let flowing = false;
        const flows = Effect.suspend(() => {
          if (flowing || wears === undefined) return Effect.void;
          flowing = true;
          return givingUp.flows(wears, failer) ? onKey(wears) : Effect.void;
        });
        const finished = Effect.gen(function* () {
          if (wears !== undefined && givingUp.finished(wears, failer, yield* stamped))
            yield* onKey(wears);
        });
        const answered = Effect.suspend(() => {
          trying = false;
          refusedFiles.delete(refusedFilesKey(a));
          accountChecks.delete(stepId(step));
          silent.delete(stepId(step));
          const heard = Effect.andThen(
            flows,
            origin === undefined
              ? Effect.void
              : host.hostEnded(id, { _tag: "answered", route, origin }),
          );
          if (retries === noRetries) return heard;
          retries = noRetries;
          return Effect.andThen(heard, forgetRetries(step));
        });
        const release = givesBack(place);
        // How far past the slots and the cap it may first try; whether it
        // goes past them is decided just before it starts (below).
        const extra = sentBack.has(id) ? 0 : opts.extra;
        // A playback is no request in the site's cap: it holds no place in
        // it for as long as it plays, nor waits for the spacing.
        const as = credential === undefined ? signedOut : yield* accounts.idOf(credential);
        const ask: Ask = {
          by: step.task,
          kind:
            opts.noSlot === true
              ? "play"
              : request === "segments" || request === "lyrics"
                ? "look_up" // of an API of its own, apart from the item's site
                : opts.role === "extra" || request === "subtitles" || request === "thumbnail"
                  ? "extra"
                  : request !== "probe"
                    ? "download"
                    : opts.named === true
                      ? "search"
                      : "look_up",
          engine: runner.engine,
          as,
          chosenAt,
          ...pressOf(step, site, as, tryAt),
          ...(opts.lookUp === true ? { click: true } : {}),
          ...(extra > 0 ? { startNow: true } : {}),
        };
        // From here on it is in a line at the site, whatever holds it.
        const line = gates.lineOf(a, ask);
        // The site whose look-up slot it takes (host.ts, `lease`).
        const slotSite = resourceOf(request, opts.role ?? "main") === "probe" ? a.site : undefined;
        // Its Try now gets it past what closed the site, so it says what else
        // holds it, and is offered again for that.
        let past = false;
        const held = (hold: Hold) =>
          Effect.as(release, {
            _tag: "hold",
            hold:
              hold.line === undefined
                ? past
                  ? hold
                  : {
                      ...hold,
                      line,
                      ...(hold.code === "slot" && slotSite !== undefined
                        ? host.slotStands(step, slotSite)
                        : {}),
                    }
                : { ...hold, keys: [...hold.keys, ...host.askedKeys(step, slotSite)] },
          } as const);
        const shut = yield* gates.closedTo(a, ask);
        if (shut !== undefined) return yield* held(inLine(shut));
        const lineNow = gates.standing(line).now?._tag;
        past = lineNow === "closed" || lineNow === "trying";
        // Tools next, so a step waiting for FFmpeg to be set up holds no slot.
        const proofRule = runner.siteProofs ? siteProofOf(site) : undefined;
        const minting = proofRule?.identities.includes(identity._tag) === true;
        const tools = yield* ready(runner.tools, at, tryAt);
        if (tools._tag === "hold") return yield* held(tools.hold);
        if (tools._tag === "failed") {
          yield* release;
          yield* ended(tools);
          return { _tag: "ended" } as const;
        }
        for (const tool of runner.better ?? []) {
          const ref = yield* host.betterTool(tool);
          if (ref !== undefined) tools.tools[tool] = ref;
        }
        const main = toolOf(runner.engine);
        const version = main === undefined ? undefined : tools.tools[main]?.version;
        // The site proof's minter: a step whose identity it serves holds
        // while it is set up, and goes on without proofs when it can't be,
        // each ask then answered none.
        let minterTools: MinterTools | undefined;
        if (minting) {
          const b = yield* ready(MINTER_TOOLS, at, tryAt);
          if (b._tag === "hold") return yield* held(b.hold);
          const { bgutils, "js-runtime": js } = b._tag === "ready" ? b.tools : {};
          if (bgutils !== undefined && js !== undefined) minterTools = { bgutils, js };
        }
        const waits =
          origin === undefined || step.playing === true
            ? undefined
            : yield* host.hostWait(
                route,
                origin,
                at,
                stamped,
                id,
                a.identity === "anonymous" ? tryAt : undefined,
              );
        // A Try now that waits for its answer isn't the last one's.
        const lastTry = (q: QuietHold) => (q.trying ? undefined : triedOn(stepId(step), q));
        if (waits !== undefined) return yield* held(quietHostHold(site, waits, a, lastTry(waits)));
        const pass = yield* Scope.provide(gates.enter(a, ask), place);
        if (pass._tag === "wait") return yield* held(inLine(pass));
        // The start at the site of its page's videos, there as long as `place`.
        let sendingToo: Effect.Effect<Hold | undefined> = Effect.succeed(undefined);
        const too = request === "probe" ? asksToo.get(id) : undefined;
        if (too !== undefined) {
          const as = yield* accountAt(too.site, a.identity);
          const its = { by: step.task, as, ...pressOf(step, too.site, as, too.tryAt) };
          // It waits with the site's own look-ups.
          const waitsThere = (w: Wait) => {
            const ask: Ask = { ...its, kind: "look_up" };
            return Effect.gen(function* () {
              const mine = yield* gates.closedTo(too, ask);
              if (mine !== undefined) return inLine(mine);
              // Open again already: woken as it waits, it is offered once more.
              const line = gates.lineOf(too, ask);
              yield* gates.lookAgain(too, its.as);
              return inLine({ ...w, line });
            });
          };
          const theirs = yield* Scope.provide(
            gates.enter(too, { ...its, engine: runner.engine, kind: "page" }),
            place,
          );
          if (theirs._tag === "wait") return yield* held(yield* waitsThere(theirs));
          passToo.set(id, { site: too.site, pass: theirs });
          yield* Scope.addFinalizer(
            place,
            Effect.sync(() => {
              if (passToo.get(id)?.pass === theirs) passToo.delete(id);
            }),
          );
          sendingToo = Effect.flatMap(Effect.orDie(theirs.sending), (w) =>
            w === undefined ? Effect.succeed(undefined) : waitsThere(w),
          );
        }
        if (pass.pressed() || passToo.get(id)?.pass.pressed() === true) {
          turns.delete(id);
          trying = true;
        }
        const resource = resourceOf(request, opts.role ?? "main");
        const lease =
          opts.noSlot === true
            ? { release: Effect.void, intoSlot: Effect.succeed(true) }
            : yield* host.lease(resource, at, extra, step, slotSite);
        if ("code" in lease) return yield* held(lease);
        // Its host last, once nothing else holds it: a step a quiet host
        // lets out as its trial goes out at once, so no other hold passes
        // the trial from step to step.
        // Play is a person's press, as Try now is.
        let playedAt: Micros | undefined;
        const gateHost =
          origin === undefined
            ? Effect.succeed(undefined)
            : Effect.gen(function* () {
                // A start whose stamp the database refuses, as on a full
                // disk, isn't made: its site would be asked for what can't
                // be kept.  It gives back its slot, and Tasks starts it
                // again once the database takes a write.
                const stampNow = yield* Effect.onError(Effect.orDie(written), () => lease.release);
                if (step.playing === true) playedAt ??= stampNow;
                const tried = a.identity === "anonymous" ? (tryAt ?? playedAt) : playedAt;
                return yield* host.hostGate(route, origin, at, stampNow, id, tried);
              });
        let hostQuiet = yield* gateHost;
        // A playback's step isn't offered again, so it waits for the check:
        // for its own too, where one begun before Play was pressed failed.
        if (step.playing === true && origin !== undefined)
          for (let n = 0; n < 2 && typeof hostQuiet === "object"; n++) {
            yield* host.checkEnd(route, origin);
            hostQuiet = yield* gateHost;
          }
        if (hostQuiet === "tried") trying ||= playedAt === undefined;
        else if (hostQuiet !== undefined) {
          yield* lease.release;
          return yield* held(quietHostHold(site, hostQuiet, a, lastTry(hostQuiet)));
        }
        // Ended with its refusal when a newer manifest refuses its link
        // (`refusalsChanged`), from here on.
        const refusedNow = yield* Deferred.make<never, DownloaderError>();
        const link = opts.link;
        if (link !== undefined) refusable.set(id, { link, refusedNow });
        // A newer manifest taken since the check before any hold: it ends
        // refused, its request never counted toward any pacing, its engine
        // never started.
        if (link !== undefined && refused(link)) {
          refusable.delete(id);
          yield* lease.release;
          yield* release;
          yield* ended(refusedAt(link));
          return { _tag: "ended" } as const;
        }
        const before = attempts.get(id);
        attempts.delete(id);
        proofsFrom.delete(id);
        attempts.set(id, {
          n: (before?.n ?? 0) + 1,
          engine: runner.engine,
          identity: identity._tag,
          route: route._tag === "direct" ? "direct" : "proxy",
        });
        for (const old of attempts.keys()) {
          if (attempts.size <= ATTEMPTS_KEPT) break;
          attempts.delete(old);
          trails.delete(old);
        }
        // From here the attempt's fiber holds the slot, the place at the site
        // and any trial, and gives them back however it ends: whatever could
        // fail setting it up runs inside it.
        // Sent back while it got ready (`intoTurn`): it goes in its turn,
        // under the cap and into a slot, or waits for them.
        const pastCap = opts.noSlot !== true && extra > 0;
        if (pastCap && sentBack.has(id)) {
          const back = yield* pass.backInLine(lease.intoSlot);
          if (back !== true) {
            yield* lease.release;
            return yield* held(
              back === false
                ? {
                    code: "slot",
                    params: { resource },
                    since: at,
                    keys: [slotKey(resource)],
                    startNow: true,
                    tryNow: false,
                  }
                : inLine(back),
            );
          }
        } else if (pastCap) runningPast.set(id, { pass, intoSlot: lease.intoSlot });
        // Gives back, once, what the attempt holds of the site's and the
        // network's: as it ends, or before, when it is through with the site.
        let away = false;
        const leave = Effect.suspend(() => {
          if (away) return Effect.void;
          away = true;
          limited.delete(id);
          // A stopped attempt's bytes stay what the step has, without a
          // speed (see `progress`).
          const p = progress.get(id);
          if (p !== undefined) {
            const { rate: _rate, eta: _eta, ...kept } = p;
            progress.set(id, kept);
          }
          // A quiet attempt that ends is quiet no more, whatever comes next.
          const wasQuiet = quietSteps.delete(id);
          runningPast.delete(id);
          return Effect.andThen(
            Effect.andThen(pass.over, lease.release),
            wasQuiet ? onQuiet(step) : Effect.void,
          );
        });
        // Released however the attempt ends, an interruption included.
        const cleanup = Effect.suspend(() => {
          if (refusable.get(id)?.refusedNow === refusedNow) refusable.delete(id);
          cutBack.delete(id);
          if (wears !== undefined) givingUp.stops(wears, failer);
          return leave;
        });
        const sent = accountTries.asked();
        // The site gave all it was asked for: what a trial held goes on.  Said
        // once, since a site may fall silent while the attempt waits for its drive.
        let told = false;
        const readThrough = Effect.gen(function* () {
          if (credential === undefined) return yield* accountTries.readSignedOut(a, sent);
          // What an account opens is kept where it says something: of a link
          // that asked for it, or at a site that refused it others.
          if (
            who !== undefined &&
            (accountTries.wasRefused(a) || (yield* whyOf(step, who.key))?.bare !== undefined)
          )
            yield* accountTries.opened(a, credential, {
              task: step.task,
              item: who.key,
              step: id,
            });
        });
        const answeredAll = (end: Settled) =>
          Effect.suspend(() => {
            if (told) return Effect.void;
            told = true;
            if (end === "through") refusedFiles.delete(refusedFilesKey(a));
            return Effect.andThen(
              Effect.andThen(
                end === "through"
                  ? Effect.andThen(finished, settle(id, place, pass, end))
                  : settle(id, place, pass, end),
                // Never a fetch: a file's own server often takes what the
                // site refuses.
                end === "through" && request === "probe" && !ruled(site)
                  ? readThrough
                  : Effect.void,
              ),
              origin === undefined
                ? Effect.void
                : host.hostEnded(id, { _tag: "answered", route, origin }),
            );
          });
        // The account's hour is counted from what is written, so a start that
        // can't be written isn't made either.
        const since = yield* Effect.onError(Effect.orDie(pass.sending), () => cleanup);
        // The site of its page's videos may have closed since, too.
        const shutSince =
          since === undefined ? yield* Effect.onError(sendingToo, () => cleanup) : inLine(since);
        if (shutSince !== undefined) {
          if (since === undefined) yield* pass.answered({ _tag: "not_asked" });
          yield* cleanup;
          return yield* held(shutSince);
        }
        // The user's own key, for the downloader that takes one.
        const siteKey = yield* siteKeyOf(site, runner.engine);
        const work = Effect.gen(function* () {
          // The minter's too, which may start at any ask for a proof.
          yield* host.inUse([...Object.values(tools.tools), ...Object.values(minterTools ?? {})]);
          const connections = yield* settings.connections.pipe(Effect.orDie);
          const most = connectionsOf(connections ?? pass.connections, pass.connections, identity);
          // The engine's own requests go out as the attempt's identity.
          const routed = yield* clientFor(route);
          const http = credential === undefined ? routed : requestsAs(credential)(routed);
          const cacheDir = path.join(dataFolder, "cache", runner.engine);
          yield* Effect.orDie(files.mkdir(cacheDir));
          const scratch = yield* scratchFolder(scratchRoot, `${runner.engine}-`);
          // The run's fresh copy of its sign-in, deleted with the scratch
          // folder.
          const cookies =
            credential === undefined
              ? undefined
              : yield* Effect.orDie(copyFile(credential, scratch));
          const run: Omit<Run, "rate"> = {
            tools: tools.tools,
            http,
            ...(proofRule === undefined || !minting
              ? {}
              : {
                  siteProof: siteProofs(step, site, {
                    route,
                    client: routed,
                    home: proofRule.home,
                    tools: minterTools,
                  }),
                }),
            ...(cookies === undefined ? {} : { cookies }),
            ...(siteKey === undefined ? {} : { siteKey: { site, key: siteKey } }),
            spacing: pass.between === 0 ? unset : constant(pass.between),
            cacheDir,
            scratch,
            ...(connections === undefined ? {} : { connections: most }),
            ...(pass.several === undefined || most < 2
              ? {}
              : {
                  several: {
                    get: Effect.map(pass.several.get, (n) => Math.min(n, most)),
                    changes: Stream.map(pass.several.changes, (n) => Math.min(n, most)),
                    refused: pass.several.refused,
                  },
                }),
          };
          const { share } = lease;
          const own = opts.speedLimit;
          if (share !== undefined && own !== undefined) {
            // Known before its limit is read, so a change made meanwhile is told.
            const mine: Limited = { changed: Latch.makeUnsafe(false), later: false };
            limited.set(id, mine);
            yield* share.own(yield* own.now);
            yield* Effect.forkScoped(
              Effect.forever(
                Effect.gen(function* () {
                  yield* mine.changed.await;
                  mine.changed.closeUnsafe();
                  yield* share.own(yield* own.now);
                }),
              ),
            );
            yield* Effect.forkScoped(
              Stream.runForEach(share.rate.changes, () =>
                Effect.flatMap(share.stays, (later) => {
                  if (later === mine.later) return Effect.void;
                  mine.later = later;
                  return own.told;
                }),
              ),
            );
          }
          return yield* runner.attempt(
            { ...run, rate: share?.rate ?? unset },
            {
              // A site that sends a file lets it in, however long the file takes;
              // a look-up may be refused on its next page.
              ...report(
                step,
                answered,
                pass.asksAgain,
                request === "probe" ? undefined : pass.answered({ _tag: "served" }),
              ),
              ...(share === undefined ? {} : { used: share.used }),
            },
            route,
            identity,
            makeBrowser(routed, credential),
            credential,
            Effect.uninterruptible(
              Effect.andThen(Effect.andThen(leave, answeredAll("through")), onProgress(step)),
            ),
          );
        }).pipe(
          Effect.scoped,
          Effect.provide(Layer.merge(host.spawner, NodeFileSystem.layer)),
          Effect.provideService(SpawnScope, `sites:${id}`),
        );
        const guarded =
          link === undefined ? work : Effect.raceFirst(work, Deferred.await(refusedNow));
        // Run masked, so `cleanup` is in place before anything can stop
        // the attempt; the attempt and its end are interruptible as ever.
        const runIn = (restore: Restore) =>
          restore(guarded).pipe(
            // An error, with the bytes the attempt still had to write as it
            // last said, or an earlier attempt's when this one failed before its
            // first line, which is what its partial file still lacks; and those
            // cut off that file since.
            Effect.mapError((e0) => {
              // The key is a secret: no downloader's words carry it on.
              const e = siteKey === undefined ? e0 : withoutSecret(e0, siteKey);
              const p = progress.get(id);
              const left =
                p?.unit === "bytes" && p.total !== undefined
                  ? Math.max(1, p.total - (p.done ?? 0))
                  : 1;
              return { e, left: left + (cutBack.get(id) ?? 0) };
            }),
            Effect.ensuring(cleanup),
            Effect.matchCauseEffect({
              onSuccess: (value) =>
                restore(
                  Effect.andThen(
                    Effect.andThen(
                      // A person's own link that led nowhere, or elsewhere,
                      // says nothing sure of the site's limits, nor of an
                      // account it refused.
                      answeredAll(endedOwn(value) ? "stopped" : "through"),
                      opts.ladder === true ? countAnswer(id, a, runner.engine, "ok") : Effect.void,
                    ),
                    () => {
                      const on = opts.goesOn?.(value);
                      // No `goesOn` answer: `R` is `A`, as `opts`' type rules.
                      if (on === undefined)
                        return ended({ _tag: "done", value: value as unknown as A });
                      return "answer" in on
                        ? ended({ _tag: "done", value: on.answer })
                        : goOn(on.prepare);
                    },
                  ),
                ),
              onFailure: (cause) =>
                restore(
                  Effect.suspend(() => {
                    // Interrupted: a pause, a cancel or a drain, whose owner
                    // decides; a trial passes to the next step Try now lets through.
                    if (Cause.hasInterruptsOnly(cause)) return settle(id, place, pass, "stopped");
                    const fail = cause.reasons.find((r) => r._tag === "Fail");
                    if (fail !== undefined)
                      return Effect.gen(function* () {
                        const at = yield* now;
                        const { e, left } = fail.error as { e: DownloaderError; left: number };
                        // A bot check met with a proof: the next attempt's
                        // comes from a fresh BotGuard run.
                        const minter = proofsFrom.get(id);
                        if (
                          e._tag === "engine_error" &&
                          e.code === BOT_CHECK &&
                          minter !== undefined
                        )
                          yield* minters.drop(site, routeKey(route), minter);
                        // A better file asked for signed in that the account
                        // couldn't read: the offer made without it stands,
                        // the item kept going out signed out; with the offer
                        // lost to a restart, it is read signed out again.
                        const upgraded = () =>
                          Effect.gen(function* () {
                            // A probe's alone: a fetch that fails after the upgrade
                            // succeeded goes on signed in, as it was probed.
                            if (
                              step.kind !== "probe" ||
                              who?.identity !== "signed_in" ||
                              !who.switched
                            )
                              return undefined;
                            const kept = betterKept.get(id);
                            betterKept.delete(id);
                            const rows = yield* sql<{ readonly why: string | null }>`
                              SELECT why FROM sites_identities WHERE task = ${step.task}
                                AND epoch = ${step.epoch} AND item = ${who.key}`.pipe(Effect.orDie);
                            if (
                              kept === undefined &&
                              rows[0]?.why?.includes('"upgrade":true') !== true
                            )
                              return undefined;
                            yield* keepWho(step, who.key, "anonymous", at);
                            return kept === undefined
                              ? ({
                                  _tag: "again",
                                  who: { key: who.key, identity: "anonymous", switched: true },
                                } satisfies Again)
                              : ({ _tag: "done", value: kept } as unknown as SiteEnded<never>);
                          });
                        const otherwise = () =>
                          Effect.flatMap(upgraded(), (back) => {
                            if (back !== undefined) return Effect.succeed(back);
                            const says = judged(a, link, e);
                            return outcomeOf(step, a, runner.engine, says, at, retries, {
                              pass,
                              ask,
                              ...(says === e ? {} : { fileAlone: true as const }),
                              tryAt,
                              ...(who === undefined ? {} : { who }),
                              ...(credential === undefined ? {} : { credential }),
                              ...(siteKey === undefined ? {} : { usedKey: siteKey }),
                              route,
                              ...(folder === undefined ? {} : { folder }),
                              ...(origin === undefined ? {} : { origin }),
                              search: link !== undefined && isSearch(link),
                              trying: () => trying,
                              ...(wears === undefined ? {} : { wears }),
                              ...(version === undefined ? {} : { version }),
                              ...(opts.fromList === undefined ? {} : { fromList: opts.fromList }),
                              ...(opts.retriedAt === undefined
                                ? {}
                                : { retriedAt: opts.retriedAt }),
                              ...(opts.role === "extra" || opts.noSlot === true
                                ? { beside: true }
                                : {}),
                              ...(opts.ladder === true
                                ? { ladder: { next: opts.elsewhere !== undefined } }
                                : {}),
                              ...(opts.watching === true ? { watching: true } : {}),
                            });
                          });
                        // What the site says is gone is gone, wherever it was going.
                        const outcome =
                          folder === undefined ||
                          e._tag === "gone" ||
                          (e._tag === "engine_error" && e.code === "site_refused")
                            ? yield* otherwise()
                            : yield* viaFolder(folder, at, left, otherwise);
                        // The site turned the trial back, or the trial
                        // passes on, its step's next downloader included.
                        const came = answerIn(e);
                        if (came !== undefined) yield* pass.ended(came);
                        yield* settle(id, place, pass, turns.has(id) ? "turned" : "stopped");
                        // The next downloader's turn.  A link the downloader
                        // didn't read, which made no request, costs its site
                        // no spacing, so the next starts at once; any other
                        // answer made one, so the next waits the site's
                        // spacing as any attempt does.
                        if (outcome._tag === "elsewhere" && opts.elsewhere !== undefined) {
                          if (!outcome.sent) yield* pass.answered({ _tag: "not_asked" });
                          return yield* goOn(opts.elsewhere, true);
                        }
                        if (outcome._tag === "elsewhere")
                          return yield* Effect.die("no next downloader");
                        if (outcome._tag !== "again") return yield* ended(outcome);
                        // A ladder's switch of identity: the top of the
                        // other identity's order, signed in or asking for a
                        // sign-in.
                        if (opts.restart !== undefined) {
                          const restart = opts.restart;
                          return yield* goOn(
                            Effect.flatMap(
                              outcome.who.identity === "signed_in"
                                ? signIns.credential(site)
                                : Effect.void,
                              () => restart(outcome.who),
                            ),
                          );
                        }
                        // Offered again at once, as `outcome.who`, its
                        // sign-in looked at first, outside the mask.
                        yield* goOn(
                          Effect.as(
                            outcome.who.identity === "signed_in"
                              ? signIns.credential(site)
                              : Effect.void,
                            attemptAs(outcome.who, true),
                          ),
                        );
                      });
                    // A defect is an engine's bug, a data folder the attempt
                    // can't write to, or the core's own in a walk's handler:
                    // final, with what it said, naming whose it was.
                    const core = cause.reasons.flatMap((r) =>
                      r._tag === "Die" && r.defect instanceof CoreFault ? [r.defect] : [],
                    )[0];
                    return Effect.andThen(
                      settle(id, place, pass, "stopped"),
                      core === undefined ? died(runner.engine, cause) : died("arroxy", core.cause),
                    );
                  }),
                ),
            }),
            // Stopped from outside, as a pause stops it, the handlers above
            // don't run: the trial passes on here.
            Effect.onInterrupt(() => settle(id, place, pass, "stopped")),
          );
        if (inFiber)
          return {
            _tag: "run",
            runIn: (restore: Restore) => Effect.ensuring(runIn(restore), released),
          } as const;
        // `released` once the fiber ends, after every attempt it went on to.
        yield* FiberMap.run(
          fibers,
          id,
          Effect.ensuring(
            // What dies before the step's end is reported is the core's own
            // fault: its owner hears that it failed, since a step whose end
            // no one hears of would stand still for good.
            Effect.uninterruptibleMask(runIn).pipe(
              Effect.catchCause((cause) =>
                Effect.withFiber((f) =>
                  Cause.hasInterruptsOnly(cause) || reported.has(f)
                    ? Effect.failCause(cause)
                    : Effect.andThen(settle(id, place, pass, "stopped"), died("arroxy", cause)),
                ),
              ),
            ),
            Effect.andThen(
              Effect.sync(() => sentBack.delete(id)),
              released,
            ),
          ),
        );
        return { _tag: "started" } as const;
      });
    return (
      opts.inFiber === true
        ? attemptAs(who, true)
        : Effect.map(attemptAs(who, false), (s) =>
            s._tag === "run" ? ({ _tag: "started" } as const) : s,
          )
    ) as Effect.Effect<F extends true ? Started | InFiber : Started>;
  };

  // The downloader that can read a probe's data, however old.
  const readerOf = (fetchData: FetchData) =>
    fetchData.version === VERSION ? engines.find((x) => x.id === fetchData.downloader) : undefined;
  // The downloader that can still fetch from a probe's data from now, or
  // none when the data is stale: made in this envelope's version, by a
  // downloader this core has, by the tool version a fetch would run, on
  // the route in force for the link its probe asked, and not past when the
  // downloader said it goes stale.  Stale data is probed again (Fresh
  // offers, below).
  const freshFor = (fetchData: FetchData) =>
    Effect.gen(function* () {
      const d = readerOf(fetchData);
      if (d === undefined) return undefined;
      const route = yield* settings.routeTo(fetchData.asked ?? fetchData.link).pipe(Effect.orDie);
      if (fetchData.route !== routeKey(route)) return undefined;
      if (fetchData.staleAt !== undefined && Date.parse(fetchData.staleAt) * 1000 <= (yield* now))
        return undefined;
      const tool = mainTool(d);
      if (tool === undefined || fetchData.tool === undefined) return d;
      const r = yield* host.ensureTool(tool, yield* now);
      return r._tag !== "ready" || r.ref.version === fetchData.tool ? d : undefined;
    });

  // ---- Fresh offers.  A fresh offer Sites holds for an item answers that
  // item's probe at once, with no slot, whichever task or walk got it, when
  // it was made as the same identity on the same route, until the
  // downloader says its data goes stale, and for an hour at most whatever
  // it says; the fetch starts from that data, kept unread.  Each item probe
  // that succeeds is kept, in memory, under its `FreshKey`: a later probe of
  // the item that would go out the same way is answered from it with no
  // request, until `freshFor` judges its data stale or `FRESH_FOR` after it
  // was kept.  A list's own offer never answers another task's probe and is
  // never kept across its task's restart, so each check lists afresh; an
  // item's whole offer a listing gave is kept under the key its row leads to
  // when the row has an id of its own, else under the item its offer's link
  // names (`Offer.link`), else again under its row's.  A listing that gives one of its list rows
  // whole, as a profile's listing gives a mixed post's images and videos,
  // hands that list's listing to its walk in the same task and epoch, once,
  // with no request, as a fresh offer (`listingKey`): as the same identity
  // on the same route, and only while fresh; another task, or a restart,
  // lists it afresh.  Why: the site is asked once per item, even across a
  // 10,000-post gallery; only the downloader knows when its links expire,
  // though how long an offer may stand in for a new probe is Sites' to say,
  // since a post may change at its site; and an anonymous step never starts
  // from what an account was shown.  A probe is matched
  // before it runs by the item it is for: the one it names inside its link,
  // else the one its link names (`recognize`), so a link that names no
  // item, such as a list's, always runs, and so does a walk of the list a
  // link names with an item; the result is kept by that item, else by the
  // one its offer's own link names, which only the probe learns.  An offer
  // from a probe without a walk is only what the link's item holds of its
  // own, which may be less than a walk would find, as a post's images
  // without its videos: it answers no probe with a walk.
  //
  // While a probe of an item runs, it leads: another probe of that item
  // holds on the leader's key instead of asking the site the same thing
  // twice, taking no slot.  However the leader's attempt ends, done, held,
  // failed or stopped, its key is emitted, and the held probe, offered
  // again, is answered from what the leader kept or runs itself.

  // An item, as one downloader probes it, as one identity, on one route (its
  // key): what a fresh offer is kept by; signed in, as one sign-in
  // (`account`, its cookies' hash), since another account may be shown the
  // item otherwise.  A leader leads for the item, the
  // downloader and the route alone (`leadKey`), whatever identity it goes
  // out as: a probe switches identity in its own step, and the probes
  // held on it read what it kept by their own identity's key.
  type FreshKey = string;
  const freshKey = (
    item: { readonly site: string; readonly id: string },
    downloader: string,
    identity: Identity,
    route: string,
    account: string | undefined,
  ): FreshKey =>
    JSON.stringify([
      item.site,
      item.id,
      downloader,
      identity,
      route,
      ...(identity._tag === "signed_in" ? [account ?? null] : []),
    ]);
  const leadKey = (
    item: { readonly site: string; readonly id: string },
    downloader: string,
    route: string,
  ): FreshKey => JSON.stringify([item.site, item.id, downloader, route]);
  // The key a leader's end emits, which the probes held on it wake on.
  const leaderKey = (key: FreshKey) => `probe:${key}`;
  // Where a listing a walk carries is kept: apart from the offer a
  // probe of the same item keeps, so neither replaces the other.
  const listingKey = (key: FreshKey): FreshKey => `listing:${key}`;

  // Kept results, oldest first, each with its size, the length of its
  // offer's and fetch data's JSON; `keptSize` is their sum, never over
  // `freshBudget`.  Dropped when found stale, when a sweep finds them past
  // their `staleAt` or kept `FRESH_FOR` ago, or oldest first to make room.
  // `whole`: whether it is all its item holds, as a walk's row is, or one
  // item asked for inside its link; a walkless probe's may be only part of
  // what its link holds, as a post's images without its videos, so it never
  // answers a probe that walks.  `at`: when it was kept.  `listing`: a list
  // a walk's listing gave whole, as a profile's mixed post, with its
  // header, rows and cursor: it answers no probe but its own walk in the
  // task and epoch that listed it (`scope`), once.
  interface Listing {
    readonly scope: string;
    readonly header: ListHeader;
    readonly rows: ReadonlyArray<WalkRow>;
    readonly unrecognized: number; // rows left out, as `SitesWalk.entries` counts them
    readonly cursor: Json;
  }
  const scopeOf = (step: StepRef) => `${step.task}.${step.epoch}`;
  const fresh = new Map<
    FreshKey,
    {
      readonly probed: Probed;
      readonly size: number;
      readonly whole: boolean;
      readonly listing?: Listing;
      readonly at: Micros;
    }
  >();
  // Whether a kept result may no longer answer a probe at `at`: past its
  // data's `staleAt`, or kept `FRESH_FOR` ago.
  const expired = (v: { readonly probed: Probed; readonly at: Micros }, at: Micros) => {
    const staleAt = v.probed.fetchData.staleAt;
    return at - v.at >= FRESH_FOR || (staleAt !== undefined && Date.parse(staleAt) * 1000 <= at);
  };
  let keptSize = 0;
  // How many results were kept since the last sweep: a sweep runs once as
  // many were kept as `fresh` held, so its cost is spread over the keeps.
  let keptSinceSweep = 0;
  // The step leading each item's running probe.
  const leaders = new Map<FreshKey, string>();

  // ---- The hand-off (ARCHITECTURE.md, Engines, "A post's video hosted at
  // the post's own site").  An item's offer that names where the site's
  // video downloader finds it, from another downloader, is that one's to
  // probe: the step's next rung on the ladder across downloaders, kept for
  // the step (`handing`) from the offer that named it until the step ends,
  // as the identity ladder keeps its rung, so a hold on the video
  // downloader's attempt never sends the step back to the lister.  The
  // lister's offer makes the hand-off at once, in the step's own fiber, as
  // a switch of identity goes on; so does a fresh offer that names one.
  // The video downloader's attempt has its own lease and pacing, and the
  // probe ends with that downloader's offer, keyed as the item.  An entry's
  // probe and its task's ask for that item, which the downloader answers
  // alone (`ownWithin`).
  // Every kind hands off, so an item's offer never depends on its kind.
  //
  // A post's video keeps three accepted gaps.  A pasted X link to one
  // video of a post (`/status/<id>/video/<n>`, or `/photo/<n>`) names the
  // whole post: on a post with only that video it is that video, and on a
  // mixed post the user gets more than they named, never less.  A carousel
  // that drops to one video between two adds downloads that video again,
  // since it was keyed `<post id>#<id>` and is now the post's own item.  A
  // post's videos follow the list question's quality answers, as every
  // list's entries do, so an exact-formats question on a `post` list never
  // reaches their formats, which on X, Reddit and Bluesky exist only after
  // each video's hand-off.  Why: each fix would break a rule that holds
  // everywhere else (every link has a key before its probe, one keying
  // rule in one module, no `post`-only path in the questions) for a rare
  // case whose result is never less than asked.

  // The site's video downloader that takes `p` over from `from`, if any:
  // the first of its order for a video, as the identity `p` was probed as.
  const handsOff = (p: Probed, from: string): Downloader | undefined => {
    const to = p.offer.handOff;
    if (to === undefined || p.offer.list !== undefined) return undefined;
    const read = readLink(to.link);
    const video =
      "_tag" in read || read.rule === undefined
        ? undefined
        : orderFor(read.rule.site, "video", p.fetchData.identity)?.[0];
    return video === undefined || video === from ? undefined : engines.find((d) => d.id === video);
  };
  // The offer each step hands off, by step, until it ends (`closing`) or its
  // task does (`taskEnded`); a paused step keeps it to resume from.
  const handing = new Map<string, Probed>();
  // A step's account checks in a row, and the sign-in (its hash) they met,
  // which sets how long the browser's hold waits.
  const accountChecks = new Map<string, { readonly n: number; readonly hash: string }>();
  // A step's requests in a row that got no answer, in memory alone: after a
  // restart the step says `no_answer` again from its second such request.
  const silent = new Map<string, number>();
  // Which downloads that keep failing give up (giving-up.ts), and where:
  // `wearsAt` names those that would fail alike, a fetch by the folder it
  // writes beside others in too.
  const givingUp = makeGivingUp();
  const wearsAt = (a: Attempt, folder: string | undefined) =>
    `failing:${JSON.stringify([a.site, a.route, a.identity, a.request, ...(folder === undefined ? [] : [path.dirname(folder)])])}`;
  // The step's name there, one for all its epochs: a download started over
  // three times is no three downloads.
  const failerOf = (step: StepRef) => stepId({ ...step, epoch: 0 });
  // Calls one of those held at `key`, where none gets through, each time the
  // next is let in, and another where that one doesn't try, as one that waits
  // for a slot, until none is held there.  Each one held asks for it.  Called
  // by itself, never by a key of its own: a woken key offers one step and
  // spares the rest the same hold only while they all name the same keys.
  const lettingIn = new Set<string>();
  const letIn = (key: string) =>
    Effect.gen(function* () {
      if (lettingIn.has(key)) return;
      lettingIn.add(key);
      yield* Effect.forkIn(
        Effect.gen(function* () {
          for (;;) {
            // From a second, for the hold that asked to land, to a minute,
            // since that time moves as one fails, and for the one called to
            // try.
            const left = givingUp.nextIn(key, yield* now) || 60_000_000;
            yield* Effect.sleep(
              Duration.micros(BigInt(Math.max(1_000_000, Math.min(left, 60_000_000)))),
            );
            const held = deps.heldOn(key);
            if (held.length === 0) break;
            if (givingUp.nextIn(key, yield* now) !== 0) continue;
            yield* deps.reoffer(givingUp.turnOf(key, held)!);
          }
          lettingIn.delete(key);
        }),
        scope,
      );
    });
  // The links to files each site refused, by site and route, since an attempt
  // there last got bytes or got through.
  const refusedFiles = new Map<string, Set<string>>();
  const refusedFilesKey = (a: Attempt) => `${a.site}\0${a.route}`;
  // Whether that many different ones in a row are still refused there.
  const isThird = (a: Attempt) =>
    (refusedFiles.get(refusedFilesKey(a))?.size ?? 0) >= FILES_REFUSED;
  // `e`, or, where it refused a link to a file (`oneFile`), that link's own
  // refusal, but for the one that makes `FILES_REFUSED` different ones in a row
  // (ARCHITECTURE.md, Waits, "A refused link to a file counts").
  const judged = (a: Attempt, link: string | undefined, e: DownloaderError): DownloaderError => {
    if (
      link === undefined ||
      e._tag !== "engine_error" ||
      e.class._tag !== "cooldown" ||
      e.class.oneFile !== true
    )
      return e;
    const links = refusedFiles.get(refusedFilesKey(a)) ?? new Set();
    const known = links.has(link);
    refusedFiles.set(refusedFilesKey(a), links.add(link));
    return !known && links.size === FILES_REFUSED
      ? e
      : { ...e, class: { _tag: "downloader", why: "refused" } };
  };
  // The turn of each step's Try now that didn't get through, which started
  // its backoff again or its wait on the quiet host, in memory alone: after
  // a restart its hold says only that it tries again.  Kept with the start
  // of the wait it describes, its backoff's or its quiet host's spell
  // (`since`), so a later wait never names it.
  const failedTries = new Map<
    string,
    { readonly tried: ReadonlyArray<Tried>; readonly since: Micros }
  >();
  const triedOn = (id: string, wait: { readonly since: Micros }) => {
    const f = failedTries.get(id);
    return f !== undefined && f.since === wait.since ? f.tried : undefined;
  };
  // The turn the site gave a step's trial in its attempt now ending, which
  // `settle` names on the limits it spends.
  const turns = new Map<string, ReadonlyArray<Tried>>();
  // The link each step's own led to, by step, until it ends, so a step held
  // after going on to it starts from there (see `probe`): what its share link
  // shares, or, with `fromPage`, the video its page shows, which another site
  // refused (`refusedElsewhere`).
  const followed = new Map<string, Followed & { readonly fromPage?: true }>();
  // A share link's redirects followed, in an attempt of Sites' own.
  const shareRunner = (share: Followed): Runner<Followed> => ({
    engine: "share",
    tools: [],
    siteProofs: false,
    routes: anyRoute,
    attempt: (_run, _r, route, _identity, browser) =>
      followShare(
        readLink,
        share,
        browser,
        (link) =>
          Effect.map(
            settings.routeTo(link).pipe(Effect.orDie),
            (its) => routeKey(its) !== routeKey(route),
          ),
        refused,
      ),
  });

  const drop = (key: FreshKey) => {
    const had = fresh.get(key);
    if (had === undefined) return;
    fresh.delete(key);
    keptSize -= had.size;
  };
  // Keeps a probe's result, replacing any under its key.  A result larger
  // than the whole budget isn't kept.
  const keep = (key: FreshKey, probed: Probed, whole: boolean, listing?: Listing) =>
    Effect.gen(function* () {
      drop(key);
      yield* notePicture(probed);
      const size = JSON.stringify(probed.offer).length + JSON.stringify(probed.fetchData).length;
      // An offer that may be missing formats says to try again later,
      // which a kept offer would answer with the same formats missing.  A
      // live offer is a watch's alone (`probe`'s `watching`): any other
      // probe of a live stream fails, so it asks the site.  One with nothing
      // in it for want of a downloader the system wouldn't run would answer
      // in its place once it runs again.
      if (
        size > freshBudget ||
        probed.offer.streamedOnly === true ||
        probed.offer.live === "live" ||
        probed.offer.toolRefused !== undefined
      )
        return;
      const at = yield* now;
      if (++keptSinceSweep > fresh.size) {
        keptSinceSweep = 0;
        for (const [k, v] of fresh) if (expired(v, at)) drop(k);
      }
      for (const k of fresh.keys()) {
        if (keptSize + size <= freshBudget) break;
        drop(k);
      }
      fresh.set(key, { probed, size, whole, ...(listing === undefined ? {} : { listing }), at });
      keptSize += size;
    });
  // A fetch the site answered as needing a fresh probe: every result kept
  // of the item its data came from goes, under every key, so the probe it
  // asks for asks the site.
  const forget = (fetchData: FetchData) => {
    const data = JSON.stringify(fetchData);
    const items = new Set(
      [...fresh.values()]
        .filter((v) => JSON.stringify(v.probed.fetchData) === data)
        .map((v) => JSON.stringify([v.probed.item.site, v.probed.item.id])),
    );
    for (const [k, v] of fresh)
      if (items.has(JSON.stringify([v.probed.item.site, v.probed.item.id]))) drop(k);
  };
  // The result kept under a key, if its data is still fresh, and whole
  // when a walk asks; dropped if stale.
  const freshOf = (key: FreshKey, walk: boolean) =>
    Effect.gen(function* () {
      const had = fresh.get(key);
      if (had === undefined || (walk && !had.whole)) return undefined;
      if (!expired(had, yield* now) && (yield* freshFor(had.probed.fetchData)) !== undefined)
        return had.probed;
      drop(key);
      return undefined;
    });
  // Whether an offer still fresh answers a look-up of `item` going out as `who`.
  const keptFresh = (
    item: ItemKey | undefined,
    link: string,
    site: string,
    route: string,
    who: Who,
    walk: boolean,
  ) =>
    Effect.gen(function* () {
      if (item === undefined) return false;
      const st = who.identity === "signed_in" ? yield* signIns.credential(site) : undefined;
      const hash = st?._tag === "signed_in" ? st.credential.hash : undefined;
      for (const d of ladderFor(link, who.identity)) {
        const key = freshKey(item, d.id, identityOf(who.identity, site), route, hash);
        if ((yield* freshOf(key, walk)) !== undefined) return true;
      }
      return false;
    });
  // The listing kept under a key for its own walk in `scope`, if its data is
  // still fresh.  The walk that lists by it takes it, so none does twice.
  const listingOf = (key: FreshKey, scope: string) =>
    Effect.gen(function* () {
      const had = fresh.get(key);
      if (had?.listing === undefined || had.listing.scope !== scope) return undefined;
      if (!expired(had, yield* now) && (yield* freshFor(had.probed.fetchData)) !== undefined)
        return { probed: had.probed, ...had.listing };
      drop(key);
      return undefined;
    });
  // Ends a step's lead, waking the probes held on it; nothing if it no
  // longer leads.
  const unlead = (key: FreshKey, id: string) =>
    Effect.suspend(() => {
      if (leaders.get(key) !== id) return Effect.void;
      leaders.delete(key);
      return onKey(leaderKey(key));
    });
  // A probe held on its item's running probe.  It also wakes on the route
  // changing, after which it would go out on another route, which that
  // probe doesn't lead for.  Neither Start now nor Try now passes it: the
  // leader's end answers it sooner than a request of its own would.
  const onLeader = (key: FreshKey, site: string, at: Micros): Hold => ({
    code: "looking_up",
    params: { site },
    since: at,
    keys: [leaderKey(key), ROUTE_KEY],
    startNow: false,
    tryNow: false,
  });

  // ---- Thumbnails for clients (see docs/adr/0011-every-request-on-the-users-route.md).  An item's thumbnail link is the
  // one `thumbnailLink` picks from the newest probe or listing that showed
  // it, else the one old Arroxy kept (`noteOldThumbnails`), kept in the database (`sites_thumbnail_links`) so a restart, which
  // forgets fresh offers, keeps it.  The picture is cached in the data folder's `thumbnails`
  // folder, one file per item, and served from there until the item's link
  // changes or the cache's budget evicts it; no time ends it.  A fetch is
  // one anonymous GET, never with a sign-in, on the route in force, through
  // the gate (the route down, a cooldown at the item's site on the route
  // that covers thumbnails), then the site's thumbnail allowance, which
  // waits its turn rather than answering a hold, so a picker's pictures
  // arrive one after another.
  const thumbnailsDir = path.join(dataFolder, "thumbnails");
  const thumbnailBudget = deps.thumbnailBudget ?? THUMBNAIL_BUDGET;
  // A file a crash left behind, or one no row names any more, goes at start.
  {
    yield* Effect.orDie(files.mkdir(thumbnailsDir));
    const named = new Set(
      (yield* sql<{ readonly file: string }>`SELECT file FROM sites_thumbnails`.pipe(
        Effect.orDie,
      )).map((r) => r.file),
    );
    for (const name of yield* Effect.orDie(files.readdir(thumbnailsDir)))
      if (!named.has(name)) yield* Effect.ignore(files.remove(path.join(thumbnailsDir, name)));
  }
  // The thumbnail links a probe or a listing's rows showed, by their items.
  const noteThumbnails = (pictured: ReadonlyArray<readonly [ItemKey, string]>) =>
    noted(
      Effect.gen(function* () {
        if (pictured.length === 0) return;
        const at = yield* now;
        for (const [item, url] of pictured)
          yield* sql`INSERT INTO sites_thumbnail_links (site, id, url, at)
          VALUES (${item.site}, ${item.id}, ${url}, ${at})
          ON CONFLICT (site, id) DO UPDATE SET url = excluded.url, at = excluded.at`;
        yield* sql`DELETE FROM sites_thumbnail_links WHERE at < (
        SELECT at FROM sites_thumbnail_links ORDER BY at DESC LIMIT 1 OFFSET ${THUMBNAIL_ROWS})`;
      }),
    );
  // The thumbnail link a probe's own offer showed, a list's as an item's.
  const notePicture = (probed: Probed) => {
    const pictured = thumbnailLink(probed.offer.thumbnails);
    return pictured === undefined
      ? Effect.void
      : Effect.andThen(
          noteThumbnails([[probed.item, pictured]]),
          Effect.suspend(() => forgetPictureless(pictured)),
        );
  };
  // The links old Arroxy kept of its downloads' pictures, each as old as its
  // download: any link learned here is newer and stays, and past the cap
  // these go first.  Older releases kept plain http links, which are
  // refused (`thumbnailRefusal`), of hosts that serve https too.
  const noteOldThumbnails = (
    pictured: ReadonlyArray<{ readonly item: ItemKey; readonly url: string; readonly at: Micros }>,
  ) =>
    Effect.forEach(
      pictured,
      ({ item, url, at }) => {
        const asked =
          thumbnailRuleOf(item.site).http === true ? url : url.replace(/^http:/i, "https:");
        return sql`INSERT INTO sites_thumbnail_links (site, id, url, at)
          VALUES (${item.site}, ${item.id}, ${asked}, ${at}) ON CONFLICT (site, id) DO NOTHING`;
      },
      { discard: true },
    ).pipe(Effect.orDie);
  // The item's thumbnail link as last learned, by a probe or a listing, or
  // as old Arroxy kept it.
  const thumbnailLinkOf = (item: ItemKey) =>
    Effect.map(
      sql<{ readonly url: string }>`SELECT url FROM sites_thumbnail_links
        WHERE site = ${item.site} AND id = ${item.id}`.pipe(Effect.orDie),
      (rows) => rows[0]?.url,
    );
  // Each site's thumbnail requests: how many may run, and when the next may
  // start.  A request takes its start only as it goes out, so one that
  // `unless` says is no longer wanted leaves its turn without spending a
  // start, answering `unless.instead`.
  const allowances = new Map<
    string,
    { readonly permits: Semaphore.Semaphore; last: Micros; gap: Micros }
  >();
  const inTurn = <A, E, R, B = never>(
    site: string,
    rule: ThumbnailRule,
    request: Effect.Effect<A, E, R>,
    unless?: { readonly wanted: () => boolean; readonly instead: B },
  ): Effect.Effect<A | B, E, R> =>
    Effect.suspend(() => {
      let a = allowances.get(site);
      if (a === undefined) {
        a = { permits: Semaphore.makeUnsafe(rule.requests), last: 0, gap: 0 };
        allowances.set(site, a);
      }
      const turn = a;
      return turn.permits.withPermits(1)(
        Effect.gen(function* () {
          const [min, max] = rule.spacing;
          const gap = Math.round((yield* Random.nextBetween(min, max)) * 1000);
          for (;;) {
            if (unless !== undefined && !unless.wanted()) return unless.instead;
            const at = yield* now;
            // A start the clock has since gone back past counts as made now.
            if (turn.last > at) turn.last = at;
            const start = turn.last + turn.gap;
            if (start <= at) {
              turn.last = at;
              turn.gap = gap;
              return yield* request;
            }
            yield* Effect.sleep(Duration.micros(BigInt(start - at)));
          }
        }),
      );
    });
  // The pictures a site refused, by site and route: it says nothing of the
  // site's downloads, whose own pictures ask it apart.
  const picturesAway = new Map<string, { readonly since: Micros; readonly until: Micros }>();
  const picturesKey = (a: Attempt) => `${a.site}\0${a.route}`;
  const picturesHold = (a: Attempt, at: Micros): Hold | undefined => {
    const had = picturesAway.get(picturesKey(a));
    const away = had === undefined ? undefined : rebased(had, at);
    if (away === undefined || away.until <= at) {
      picturesAway.delete(picturesKey(a));
      return undefined;
    }
    picturesAway.set(picturesKey(a), away);
    const params = { site: a.site };
    return { code: "cooldown", params, ...away, keys: [], startNow: false, tryNow: true };
  };
  // The route's hold, or its site's, on a thumbnail request going out now.
  const thumbnailGate = (a: Attempt, route: Route) =>
    Effect.gen(function* () {
      const at = yield* now;
      const down = yield* host.routeGate(route, at);
      if (down !== undefined) return down;
      const shut = yield* gates.closedTo(a, shown);
      return shut === undefined ? picturesHold(a, at) : inLine(shut);
    });
  // The links that last gave no picture, each with the routes it was asked
  // on, by link, its redirects' included, its failure and when it may be
  // asked for again: never while this core runs where the site's answer was
  // no picture, so a row scrolled in and out of view asks once.  Another
  // route, or a probe that shows the link again (`forgetPictureless`), asks
  // anew.
  const pictureless = new Map<
    string,
    {
      readonly routes: ReadonlyMap<string, string>;
      readonly until: Micros;
      readonly answer: ThumbnailAnswer & { readonly _tag: "failed" };
    }
  >();
  const forgetPictureless = (link: string) => Effect.sync(() => void pictureless.delete(link));
  // One thumbnail's bytes and content type from the site, following its
  // redirects, each checked as the link was and on its own route; or why not.
  const fetchThumbnail = (site: string, link: string) =>
    Effect.gen(function* () {
      const rule = thumbnailRuleOf(site);
      const route = yield* settings.routeTo(link).pipe(Effect.orDie);
      const known = pictureless.get(link);
      const same = yield* Effect.forEach(known?.routes ?? [], ([at, on]) =>
        Effect.map(settings.routeTo(at).pipe(Effect.orDie), (r) => routeKey(r) === on),
      );
      const last = same.every((s) => s) ? known : undefined;
      const routes = new Map([[link, routeKey(route)]]);
      if (last !== undefined && (yield* now) < last.until) return last.answer;
      // `passing`: a failure a later try may not meet, so the first is
      // forgiven, as one broken connection is.
      const failed = (output: string, passing = false) =>
        Effect.map(now, (at) => {
          const answer = {
            _tag: "failed",
            failure: { code: "engine_error", params: { engine: THUMBNAILS, output } },
          } as const;
          pictureless.set(link, {
            routes,
            until: !passing
              ? Number.POSITIVE_INFINITY
              : last === undefined
                ? at
                : at + THUMBNAIL_RETRY,
            answer,
          });
          return answer;
        });
      const a: Attempt = {
        site,
        route: routeKey(route),
        identity: "anonymous",
        request: "thumbnail",
      };
      const before = yield* thumbnailGate(a, route);
      if (before !== undefined) return { _tag: "hold", hold: before } as const;
      return yield* inTurn(
        site,
        rule,
        Effect.gen(function* () {
          const page = rule.page ?? homeOf(site);
          let at = link;
          for (let hops = 0; ; hops++) {
            const why = thumbnailRefusal(at, hostsOf(site), rule);
            if (why !== undefined) return yield* failed(why);
            if (refused(at)) return refusedAt(at);
            const on = hops === 0 ? route : yield* settings.routeTo(at).pipe(Effect.orDie);
            routes.set(at, routeKey(on));
            const asked: Attempt = { ...a, route: routeKey(on) };
            const held = yield* thumbnailGate(asked, on);
            if (held !== undefined) return { _tag: "hold", hold: held } as const;
            const browser = makeBrowser(yield* clientFor(on, true), undefined);
            const sent = yield* Effect.result(browser.get(at, { _tag: "image", page }));
            if (sent._tag === "Failure") {
              if (refusedPrivate(sent.failure))
                return yield* failed("refused a private address", true);
              const hold = yield* host.routeDownAfter(on, yield* now);
              return hold === undefined
                ? yield* failed(String(sent.failure), true)
                : ({ _tag: "hold", hold } as const);
            }
            const res = sent.success;
            const location = res.headers["location"];
            if (res.status >= 300 && res.status < 400 && location !== undefined) {
              yield* Effect.ignore(decodedBody(res, 0));
              if (hops === MAX_REDIRECTS) return yield* failed("too many redirects");
              at = new URL(location, at).href;
              continue;
            }
            if (res.status === 429) {
              yield* Effect.ignore(decodedBody(res, 0));
              const after = waitAsked(Number(res.headers["retry-after"]) * 1000);
              const at = yield* now;
              const wait = after === undefined || after <= 0 ? COOLDOWN : after;
              picturesAway.set(picturesKey(asked), { since: at, until: at + wait });
              return { _tag: "hold", hold: picturesHold(asked, at)! } as const;
            }
            const type = (res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
            if (res.status !== 200 || !THUMBNAIL_TYPES.has(type)) {
              yield* Effect.ignore(decodedBody(res, 0));
              return yield* failed(
                res.status !== 200 ? `HTTP ${res.status}` : `not a picture: ${type || "no type"}`,
                res.status >= 500,
              );
            }
            const body = yield* decodedBody(res, THUMBNAIL_MAX).pipe(
              Effect.orElseSucceed(() => null),
            );
            if (body === null) return yield* failed("the connection broke", true);
            if (body._tag === "over") return yield* failed(`larger than ${THUMBNAIL_MAX} bytes`);
            if (body._tag === "encoding") return yield* failed(`not decoded: ${body.encoding}`);
            yield* forgetPictureless(link);
            return { _tag: "fetched", type, bytes: body.bytes } as const;
          }
        }),
      );
    });
  // Past the cache's budget, the least recently served go, never `keep`.
  const evict = (keep: ItemKey) =>
    Effect.gen(function* () {
      const total =
        (yield* sql<{ readonly total: number | null }>`
        SELECT sum(size) AS total FROM sites_thumbnails`)[0]?.total ?? 0;
      if (total <= thumbnailBudget) return;
      let left = total;
      const rows = yield* sql<{
        readonly site: string;
        readonly id: string;
        readonly file: string;
        readonly size: number;
      }>`SELECT site, id, file, size FROM sites_thumbnails ORDER BY served`;
      for (const r of rows) {
        if (left <= thumbnailBudget) break;
        if (r.site === keep.site && r.id === keep.id) continue;
        yield* sql`DELETE FROM sites_thumbnails WHERE site = ${r.site} AND id = ${r.id}`;
        yield* Effect.ignore(files.remove(path.join(thumbnailsDir, r.file)));
        left -= r.size;
      }
    }).pipe(Effect.orDie);
  // Writes an item's thumbnail into the cache, replacing its last; one that
  // can't be written is still served, only not kept.
  const keepThumbnail = (item: ItemKey, url: string, type: string, bytes: Uint8Array) =>
    Effect.gen(function* () {
      const revision = createHash("sha256").update(bytes).digest("hex");
      const file = createHash("sha256")
        .update(JSON.stringify([item.site, item.id]))
        .digest("hex");
      const dest = path.join(thumbnailsDir, file);
      const part = `${dest}.${yield* Random.nextIntBetween(0, 2 ** 31)}.part`;
      const written = yield* Effect.result(
        Effect.gen(function* () {
          yield* files.mkdir(thumbnailsDir);
          const w = yield* files.writer(part, false);
          yield* Effect.ensuring(w.write(bytes), w.close);
          yield* files.rename(part, dest);
        }),
      );
      if (written._tag === "Failure") {
        yield* Effect.ignore(files.remove(part));
        yield* Effect.logWarning("a thumbnail couldn't be kept", written.failure);
        return revision;
      }
      yield* sql`INSERT INTO sites_thumbnails (site, id, url, file, type, size, revision, served)
        VALUES (${item.site}, ${item.id}, ${url}, ${file}, ${type}, ${bytes.length}, ${revision},
          ${yield* stamped})
        ON CONFLICT (site, id) DO UPDATE SET url = excluded.url, file = excluded.file,
          type = excluded.type, size = excluded.size, revision = excluded.revision,
          served = excluded.served`.pipe(Effect.orDie);
      yield* evict(item);
      return revision;
    });
  const thumbnail = (item: ItemKey): Effect.Effect<ThumbnailAnswer> =>
    Effect.gen(function* () {
      const url = yield* thumbnailLinkOf(item);
      const cached = (yield* sql<{
        readonly url: string;
        readonly file: string;
        readonly type: string;
        readonly size: number;
        readonly revision: string;
      }>`SELECT url, file, type, size, revision FROM sites_thumbnails
        WHERE site = ${item.site} AND id = ${item.id}`.pipe(Effect.orDie))[0];
      if (cached !== undefined && (url === undefined || url === cached.url)) {
        const bytes = yield* files
          .read(path.join(thumbnailsDir, cached.file))
          .pipe(Effect.orElseSucceed(() => undefined));
        if (bytes !== undefined && bytes.length === cached.size) {
          yield* sql`UPDATE sites_thumbnails SET served = ${yield* stamped}
            WHERE site = ${item.site} AND id = ${item.id}`.pipe(Effect.orDie);
          return {
            _tag: "thumbnail",
            type: cached.type,
            bytes,
            revision: cached.revision,
          } as const;
        }
        // Gone from the folder: fetched again where its link is known.
        yield* sql`DELETE FROM sites_thumbnails
          WHERE site = ${item.site} AND id = ${item.id}`.pipe(Effect.orDie);
      }
      if (url === undefined) return { _tag: "absent" } as const;
      // One fetch of an item's picture at a time: a second ask waits for
      // the first's answer, and asks again itself only if the first was
      // stopped.
      const key = JSON.stringify([item.site, item.id, url]);
      const fetched = Effect.gen(function* () {
        const got = yield* fetchThumbnail(item.site, url);
        if (got._tag !== "fetched") return got;
        const revision = yield* keepThumbnail(item, url, got.type, got.bytes);
        return { _tag: "thumbnail", type: got.type, bytes: got.bytes, revision } as const;
      });
      // The look for one going, its entry and its end go in together, so no
      // stop between them leaves the item's next ask waiting on an answer
      // that never comes, and no two asks both fetch.
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const going = thumbnailsGoing.get(key);
          if (going !== undefined)
            return yield* restore(Deferred.await(going)).pipe(
              Effect.catchCause((c) =>
                Cause.hasInterruptsOnly(c) ? restore(thumbnail(item)) : Effect.failCause(c),
              ),
            );
          const answer = Deferred.makeUnsafe<ThumbnailAnswer>();
          thumbnailsGoing.set(key, answer);
          return yield* restore(fetched).pipe(
            Effect.onExit((exit) =>
              Effect.andThen(
                Effect.sync(() => {
                  if (thumbnailsGoing.get(key) === answer) thumbnailsGoing.delete(key);
                }),
                Exit.isSuccess(exit)
                  ? Deferred.succeed(answer, exit.value)
                  : Cause.hasInterruptsOnly(exit.cause)
                    ? Deferred.interrupt(answer)
                    : Deferred.failCause(answer, exit.cause),
              ),
            ),
          );
        }),
      );
    });
  const thumbnailsGoing = new Map<string, Deferred.Deferred<ThumbnailAnswer>>();

  // ---- Site pages: a read, never an add (see docs/adr/0016-a-site-page-is-a-read.md).  Reads go on the
  // user's route through the reader's own client, under the site's pacing
  // and cooldown, anonymous; what comes back is kept in memory for a few
  // minutes per address and token, so Back is instant.
  const pageReaders = deps.pageReaders ?? [
    youtubeReader(regionOfLocale(Intl.DateTimeFormat().resolvedOptions().locale)),
    // A dev or test core has the fixture site's pages too.
    ...(siteOfHost("fixture.test") === "fixture" ? [fixturePages] : []),
  ];
  const pagesKept = new Map<string, { readonly until: Micros; readonly answer: PageAnswer }>();
  // What a client holds is an id this core made, of the page it came from;
  // the reader's own token stays here, so an id is no other page's and no
  // restart's, and no client ever hands the site a token of its own making.
  // A cut's id stands instead for one read from its `from`th record on,
  // where an answer gave fewer than the read holds (`cutTo`): the read
  // itself, held by the id, so the id never goes on into another read.
  // Cuts hold whole reads, so fewer of them are remembered, one per read
  // and place in it.
  type PageId = {
    readonly canonical: string;
    readonly token?: string;
    readonly cut?: { readonly read: object; readonly from: number };
  };
  const pageTokens = new Map<string, PageId>();
  const cutTokens = new Map<string, PageId>();
  const cutIds = new WeakMap<object, Map<number, string>>();
  const tokenOf = (after: string | undefined) =>
    after === undefined ? undefined : (cutTokens.get(after) ?? pageTokens.get(after));
  const rowOf = (row: Row): PageRow => {
    const r = recognize(row.link);
    const item = r._tag !== "link" ? undefined : (r.item ?? r.list?.key);
    return item === undefined ? row : { ...row, item };
  };
  // A page a person opens, which the site answers as it does a look-up.
  const opened: Ask = { kind: "page", as: signedOut };
  // The reader of the site at `address`, and what the address is to it.
  const readerAt = (address: string) => {
    const linkHost = (() => {
      try {
        return new URL(address).hostname.replace(/^www\./, "").toLowerCase();
      } catch {
        return undefined;
      }
    })();
    const site = linkHost === undefined ? undefined : siteOfHost(linkHost);
    const reading = pageReaders.find((r) => r.site === site);
    if (site === undefined || reading === undefined) return { none: "no_page" as NoPage };
    const known = reading.recognize(address);
    if (!known.viewable) return { none: known.reason };
    return { site, reading, known };
  };
  // One read of `site`'s, on the user's route under the site's pacing and
  // cooldown, as every page read goes: its value, or the problem that
  // stopped it.  An empty answer the site didn't mark backs off that read
  // alone, once.  `wanted`, asked while the read waits for its turn: false
  // sends nothing, spends no start, and answers `stale`.  `link`: the
  // address the read asks, whose route all its requests go out on, as a
  // step's do.
  const readPaced = <A>(
    site: string,
    link: string,
    read: (http: HttpClient.HttpClient) => Effect.Effect<A, PageFailure>,
    wanted: () => boolean = () => true,
  ): Effect.Effect<
    { readonly ok: A } | { readonly problem: PageProblem } | { readonly stale: true }
  > =>
    Effect.gen(function* () {
      const route = yield* settings.routeTo(link).pipe(Effect.orDie);
      const a: Attempt = { site, route: routeKey(route), identity: "anonymous", request: "page" };
      const gated = Effect.gen(function* () {
        const at = yield* now;
        const down = yield* host.routeGate(route, at);
        if (down !== undefined) return down;
        const shut = yield* gates.closedTo(a, opened);
        return shut === undefined ? undefined : { ...inLine(shut), tryNow: false };
      });
      const before = yield* gated;
      if (before !== undefined) return { problem: { _tag: "held", hold: before } } as const;
      const once = Effect.gen(function* () {
        const held = yield* gated;
        if (held !== undefined) return { held } as const;
        const http = yield* clientFor(route);
        const pass = yield* gates.enter(a, opened);
        if (pass._tag === "wait") return { held: { ...inLine(pass), tryNow: false } } as const;
        const result = yield* Effect.result(
          // A site that stalls is one that isn't answering for now.
          read(http).pipe(
            Effect.timeoutOrElse({
              duration: PAGE_STALL,
              orElse: () => Effect.fail({ _tag: "empty" } as PageFailure),
            }),
          ),
        );
        if (result._tag === "Success") {
          yield* pass.answered({ _tag: "served" });
          return { ok: result.success } as const;
        }
        const { failure } = result;
        if (failure._tag === "gone") yield* pass.answered({ _tag: "served" });
        if (failure._tag === "refused") {
          const { after } = failure;
          const shut = yield* pass.refused({
            why: "slow_down",
            after:
              after === undefined ? undefined : Math.min(Math.ceil(after * 1_000_000), RESETS_FROM),
          });
          return { held: { ...inLine(shut), tryNow: false } } as const;
        }
        yield* pass.ended(failure._tag === "unreadable" ? "served" : "error");
        return { failure } as const;
      }).pipe(Effect.scoped);
      const attempt = inTurn(`pages:${site}`, PAGE_RULE, once, {
        wanted,
        instead: { stale: true } as const,
      });
      let went = yield* attempt;
      if ("failure" in went && went.failure._tag === "empty") {
        yield* Effect.sleep(Duration.micros(BigInt(EMPTY_WAIT)));
        went = yield* attempt;
      }
      if ("stale" in went) return { stale: true } as const;
      if ("held" in went) return { problem: { _tag: "held", hold: went.held } } as const;
      if (went.failure === undefined) return { ok: went.ok } as const;
      const { failure } = went;
      const problem = (p: PageProblem) => ({ problem: p }) as const;
      switch (failure._tag) {
        case "empty":
          return problem({ _tag: "empty" });
        case "gone":
          return problem({
            _tag: "gone",
            text: failure.text,
            private: signInRuleOf(site)?.privateLooksGone === true,
          });
        case "unreadable":
          yield* Effect.logWarning(
            `${site}: a page couldn't be read (${failure.version}): ${failure.why}`,
          );
          return problem({ _tag: "unreadable", version: failure.version });
        case "network": {
          const hold = yield* host.routeDownAfter(route, yield* now);
          return problem(hold === undefined ? { _tag: "route" } : { _tag: "held", hold });
        }
      }
    });
  // A token a client can hold for `place` (a page, or its comments in one
  // order), standing for the reader's own `token`.
  const tokenFor = (place: string, token: string | undefined) => {
    if (token === undefined) return undefined;
    const id = randomUUID();
    if (pageTokens.size >= PAGE_TOKENS) pageTokens.delete(pageTokens.keys().next().value!);
    pageTokens.set(id, { canonical: place, token });
    return id;
  };
  // The id of `read` of `place` from its `from`th record, the same one each
  // time that place is cut again while it is remembered.
  const cutFor = (place: string, read: object, from: number) => {
    const ids = cutIds.get(read) ?? new Map<number, string>();
    cutIds.set(read, ids);
    const had = ids.get(from);
    if (had !== undefined && cutTokens.has(had)) return had;
    const id = randomUUID();
    if (cutTokens.size >= CUT_TOKENS) cutTokens.delete(cutTokens.keys().next().value!);
    cutTokens.set(id, { canonical: place, cut: { read, from } });
    ids.set(from, id);
    return id;
  };
  // At most `limit` of a read's records from its `from`th: past them, a
  // token of this core's for the rest of that read, which asks the site
  // nothing; at its end, the read's own token for the site's next read.
  const cutTo = <R>(
    place: string,
    read: object,
    records: ReadonlyArray<R>,
    next: string | undefined,
    from: number,
    limit: number | undefined,
  ) => {
    const end = limit === undefined ? records.length : Math.min(records.length, from + limit);
    const after = end < records.length ? cutFor(place, read, end) : next;
    return { records: records.slice(from, end), next: after };
  };
  const pageCut = (answer: PageAnswer, from: number, limit: number | undefined) => {
    if (answer._tag !== "page" || (from === 0 && limit === undefined)) return answer;
    const { next: _, ...rest } = answer;
    const cut = cutTo(answer.canonical, answer, answer.rows, answer.next, from, limit);
    return { ...rest, rows: cut.records, ...(cut.next === undefined ? {} : { next: cut.next }) };
  };
  const pageOf = (
    address: string,
    titles: string,
    after?: string,
    only?: "recognize",
    limit?: number,
  ): Effect.Effect<PageAnswer> =>
    Effect.gen(function* () {
      const found = readerAt(address);
      if ("none" in found) return { _tag: "none", reason: found.none } as const;
      const { site, reading, known } = found;
      // A channel's key, as the site rules read its link.
      const keyOf = (link: string): ItemKey | undefined => {
        const r = recognize(link);
        return r._tag !== "link" ? undefined : (r.item ?? r.list?.key);
      };
      const { kind, canonical } = known;
      if (only === "recognize") return { _tag: "seen", kind, canonical } as const;
      const given = tokenOf(after);
      if (after !== undefined && given?.canonical !== canonical)
        return { _tag: "bad_token" } as const;
      if (given?.cut !== undefined)
        return pageCut(given.cut.read as PageAnswer, given.cut.from, limit);
      const at0 = yield* now;
      const token = given?.token;
      const key = `${canonical}\0${after ?? ""}\0${titles}`;
      const kept = pagesKept.get(key);
      if (kept !== undefined && kept.until > at0) return pageCut(kept.answer, 0, limit);
      const went = yield* readPaced(site, canonical, (http) =>
        reading.read(canonical, token, http, titles),
      );
      if ("stale" in went) return yield* Effect.die("a page read is always wanted");
      if ("problem" in went)
        return { _tag: "problem", kind, canonical, problem: went.problem } as const;
      const read: PageRead = went.ok;
      if (read.unknown.length > 0)
        yield* Effect.logDebug(
          `${site}: page nodes not mapped: ${[...new Set(read.unknown)].join(", ")}`,
        );
      for (const r of read.rows) if (r.podcast === true) reader.notePodcast(r.link);
      const rows = read.rows.map(rowOf);
      yield* noteThumbnails(
        rows.flatMap((r) =>
          r.item === undefined || r.thumbnail === undefined ? [] : [[r.item, r.thumbnail] as const],
        ),
      );
      const id = tokenFor(canonical, read.next);
      const answer: PageAnswer = {
        _tag: "page",
        kind,
        canonical,
        ...(read.header === undefined ? {} : { header: read.header }),
        ...(read.header?.kind === "channel"
          ? (() => {
              const item = keyOf(read.header.link);
              return item === undefined ? {} : { item };
            })()
          : read.header?.kind === "watch" && read.header.channel?.link !== undefined
            ? (() => {
                const channel = keyOf(read.header.channel.link);
                return channel === undefined ? {} : { channel };
              })()
            : {}),
        rows,
        ...(id === undefined ? {} : { next: id }),
        unread: read.unread,
      };
      if (pagesKept.size >= PAGES_KEPT) pagesKept.delete(pagesKept.keys().next().value!);
      pagesKept.set(key, { until: (yield* now) + PAGE_KEPT, answer });
      return pageCut(answer, 0, limit);
    });
  // A video's comments, read only when asked, as its page is: kept a few
  // minutes per order and token, their tokens this core's own.
  const commentsKept = new Map<
    string,
    { readonly until: Micros; readonly answer: CommentsAnswer }
  >();
  const commentsOf = (
    address: string,
    sort: CommentSort,
    after?: string,
    limit?: number,
  ): Effect.Effect<CommentsAnswer> =>
    Effect.gen(function* () {
      const found = readerAt(address);
      if ("none" in found || found.known.kind !== "watch") return { _tag: "none" } as const;
      const { site, reading } = found;
      const { canonical } = found.known;
      const place = `${canonical}\0comments\0${sort}`;
      const given = tokenOf(after);
      if (after !== undefined && given?.canonical !== place) return { _tag: "bad_token" } as const;
      // The site's count is on a read's first part alone.
      const commentsCut = (answer: CommentsAnswer, from: number) => {
        if (answer._tag !== "comments" || (from === 0 && limit === undefined)) return answer;
        const { next: _, count, ...rest } = answer;
        const cut = cutTo(place, answer, answer.comments, answer.next, from, limit);
        return {
          ...rest,
          comments: cut.records,
          ...(cut.next === undefined ? {} : { next: cut.next }),
          ...(from === 0 && count !== undefined ? { count } : {}),
        };
      };
      if (given?.cut !== undefined)
        return commentsCut(given.cut.read as CommentsAnswer, given.cut.from);
      const key = `${place}\0${after ?? ""}`;
      const kept = commentsKept.get(key);
      if (kept !== undefined && kept.until > (yield* now)) return commentsCut(kept.answer, 0);
      const went = yield* readPaced(site, canonical, (http) =>
        reading.comments(canonical, sort, given?.token, http),
      );
      if ("stale" in went) return yield* Effect.die("a comments read is always wanted");
      if ("problem" in went) return { _tag: "problem", canonical, problem: went.problem } as const;
      const read: CommentsRead = went.ok;
      if (read.unknown.length > 0)
        yield* Effect.logDebug(
          `${site}: comment nodes not mapped: ${[...new Set(read.unknown)].join(", ")}`,
        );
      const id = tokenFor(place, read.next);
      const answer: CommentsAnswer = read.off
        ? { _tag: "problem", canonical, problem: { _tag: "comments_off" } }
        : {
            _tag: "comments",
            canonical,
            comments: read.comments,
            ...(id === undefined ? {} : { next: id }),
            ...(read.count === undefined ? {} : { count: read.count }),
            unread: read.unread,
          };
      if (commentsKept.size >= PAGES_KEPT) commentsKept.delete(commentsKept.keys().next().value!);
      commentsKept.set(key, { until: (yield* now) + PAGE_KEPT, answer });
      return commentsCut(answer, 0);
    });
  // What a site's search box suggests for the words typed so far, kept a
  // few minutes per words.  A person types faster than the site's pacing
  // lets reads go, so one ask per site is wanted at a time, whoever asks: a
  // newer ask, even one the kept answers serve, replaces one still waiting
  // for its turn, which sends nothing and spends none of the site's pacing.
  const suggestionsKept = new Map<
    string,
    { readonly until: Micros; readonly answer: SuggestionsAnswer }
  >();
  const newestAsk = new Map<string, number>();
  const suggestionsOf = (site: string, words: string): Effect.Effect<SuggestionsAnswer> =>
    Effect.gen(function* () {
      const reading = pageReaders.find((r) => r.site === site);
      if (reading === undefined) return { _tag: "none" } as const;
      const typed = words.trim();
      if (typed === "") return { _tag: "suggestions", suggestions: [] } as const;
      const mine = (newestAsk.get(site) ?? 0) + 1;
      newestAsk.set(site, mine);
      const key = `${site}\0${typed}`;
      const kept = suggestionsKept.get(key);
      if (kept !== undefined && kept.until > (yield* now)) return kept.answer;
      const went = yield* readPaced(
        site,
        reading.suggestionsFrom,
        (http) => reading.suggestions(typed, http),
        () => newestAsk.get(site) === mine,
      );
      if ("stale" in went) return { _tag: "replaced" } as const;
      if ("problem" in went) return { _tag: "problem", problem: went.problem } as const;
      const answer: SuggestionsAnswer = { _tag: "suggestions", suggestions: went.ok };
      if (suggestionsKept.size >= PAGES_KEPT)
        suggestionsKept.delete(suggestionsKept.keys().next().value!);
      suggestionsKept.set(key, { until: (yield* now) + PAGE_KEPT, answer });
      return answer;
    });

  // The link of the video a page's look-up stopped at, where another site, one
  // with a rule, refused it for who asks, which only an account there may get
  // past: a wall, a refusal, a bot check or a private video.
  const refusedElsewhere = (
    page: string,
    exit: Exit.Exit<unknown, DownloaderError>,
  ): string | undefined => {
    if (Exit.isSuccess(exit)) return undefined;
    const e = exit.cause.reasons.find((r) => r._tag === "Fail")?.error;
    if (e === undefined || e._tag === "spawn_error" || e.stoppedAt === undefined) return undefined;
    const asksWho =
      e._tag === "gone"
        ? e.private === true
        : e.class._tag === "wall" ||
          e.class._tag === "account_check" ||
          (e.class._tag === "downloader" &&
            ["refused", "bot_check", "turned_away"].includes(e.class.why));
    if (!asksWho || embeddedFrom(page, e.stoppedAt) === undefined) return undefined;
    const read = readLink(e.stoppedAt);
    return "_tag" in read || read.rule === undefined || read.named.item === undefined
      ? undefined
      : read.u.href;
  };

  // The site whose videos a page shows, where it asked for a break at such a
  // page's look-up, and when it last did (stamp clock): by the pages' site and
  // their list, or the page's own task.  The page, and its list's next ones,
  // would ask that site again, though each is a link to another; a page that
  // reads forgets it.
  const videosAt = new Map<
    string,
    { readonly site: string; readonly route: string; readonly stamp: Micros }
  >();
  const videosKey = (s: StepRef, fromList: string | undefined, site: string) =>
    `${listOf(s, fromList) ?? s.task}.${site}`;
  // Step `id` waits for another site, so the next that waits for its own goes.
  const givesUpTry = (id: string) =>
    Effect.suspend(() => {
      const t = trying.get(id);
      return t === undefined ? Effect.void : tryEnded(id, t, "other");
    });
  // The site each page's look-up, by step, asks for its videos as well: while
  // it is closed, that look-up tries it for all who wait there too.
  const asksToo = new Map<
    string,
    { readonly site: string; readonly route: string; readonly tryAt: Micros | undefined }
  >();
  // The pass each such look-up has there while it runs.
  const passToo = new Map<string, { readonly site: string; readonly pass: Pass }>();
  // The hold of such a page while that limit stands, unless Try now since the
  // site last asked passes it.
  const videoHold = (
    step: StepRef,
    id: string,
    key: string,
    route: string,
    identity: Identity["_tag"],
    tryAt: Micros | undefined,
  ): Effect.Effect<Hold | undefined> => {
    asksToo.delete(id);
    const to = videosAt.get(key);
    if (to === undefined || to.route !== route) return Effect.succeed(undefined);
    const pressed = tryAt !== undefined && tryAt > to.stamp ? tryAt : undefined;
    return Effect.gen(function* () {
      const as = yield* accountAt(to.site, identity);
      const w = yield* gates.closedTo(
        { site: to.site, route },
        { kind: "look_up", as, ...pressOf(step, to.site, as, pressed) },
      );
      if (w !== undefined) return inLine(w);
      asksToo.set(id, { site: to.site, route, tryAt: pressed });
      return undefined;
    });
  };

  // A probe's attempt, through `start`, which keeps what it learned of an
  // item (see "Fresh offers") and, given a walk, lists the list it finds
  // into the walk's handlers.  `released`: `start`'s.  `item`: the item
  // inside the link it is for, which keys its offer, and `ownId` its id at
  // the site, which the downloader answers alone.
  const probeAttempt = <F extends boolean = false>(
    step: StepRef,
    link: string,
    item: ItemKey | undefined,
    ownId: string | undefined,
    downloader: Downloader,
    site: string,
    onEnd: (e: Ended<Probed>) => Effect.Effect<void>,
    extra: number,
    tryAt: Micros | undefined,
    // The probe's own.
    {
      fromList,
      retriedAt,
      named,
    }: {
      readonly fromList?: string;
      readonly retriedAt?: Micros;
      readonly named?: boolean;
    },
    // The probe's `watching`: a live stream answers with its live offer.
    watching: boolean,
    lookUp: boolean,
    released: Effect.Effect<void>,
    walk: SitesWalk | undefined,
    // The probe's route and the link it was picked for: `link`, or, handed
    // to another downloader, the one the offer handed over was asked by.
    on: { readonly route: Route; readonly link: string },
    who: Who,
    inFiber: F | undefined,
    goesOn: (value: Probed | LeadsOn) => GoesOn<Probed> | { readonly answer: Probed },
    // Whether a video another site refuses is answered as one to go on to.
    mayLead: boolean,
    elsewhere?: Effect.Effect<Effect.Effect<Next<Probed>>>,
    restart?: (who: Who) => Effect.Effect<Effect.Effect<Next<Probed>>>,
    // Where the walk lists on from: its cursor as offered, then the last
    // batch's, so an attempt the step goes on to after a switch of identity
    // never lists again what an earlier one listed.  The downloader's own,
    // since another downloader reads no other's cursor.
    resume: { cursor: Json | undefined } = { cursor: walk?.cursor },
  ) => {
    return start<Probed, F, Probed | LeadsOn>(
      step,
      site,
      runnerOf(downloader, "probe", (inst, run, r, route, identity, credential) =>
        Effect.gen(function* () {
          const tool = mainTool(downloader);
          const toolVersion = tool === undefined ? undefined : run.tools[tool]?.version;
          if (toolVersion !== undefined) versions.set(stepId(step), toolVersion);
          // The probe's own offer needed a sign-in when it went out signed
          // in as the item's switch says, after a refusal, as an account's
          // own list or as a gone item's retry, never by
          // choice; a listed row's says nothing of its item.
          const needed =
            identity._tag === "signed_in" && (who.identity === "anonymous" || who.switched);
          // `whoKey`: the probe's own (`Who`), or a listed row's item's.
          // The files the post's lister left out, which the video downloader
          // it handed the post's video to knows nothing of.
          const handedFrom = handing.get(stepId(step))?.offer.skipped;
          const rungs = ladderFor(link, identity._tag).map((d) => d.id);
          const before = rungs.slice(0, Math.max(0, rungs.indexOf(downloader.id)));
          const refused = trails
            .get(stepId(step))
            ?.refused.findLast((r) => before.includes(r.engine))?.failure;
          const enveloped = (item: ItemKey, p: Learned, whoKey = who.key): Probed => ({
            item,
            offer: {
              ...(needed && whoKey === who.key ? { ...p.offer, signInNeeded: true } : p.offer),
              ...(handedFrom === undefined || p.offer.skipped !== undefined
                ? {}
                : { skipped: handedFrom }),
              ...(refused === undefined || p.offer.parts.length > 0 || p.offer.list !== undefined
                ? {}
                : { toolRefused: refused }),
            },
            fetchData: {
              downloader: downloader.id,
              version: VERSION,
              ...(toolVersion === undefined ? {} : { tool: toolVersion }),
              route: routeKey(route),
              ...(p.staleAt === undefined ? {} : { staleAt: p.staleAt }),
              identity: identity._tag,
              ...(identity._tag === "signed_in" ? { signedInAt: site } : {}),
              who: whoKey,
              link: p.offer.link,
              // A row's own link is probed by its entry, on its own route.
              ...(whoKey !== who.key || p.offer.link === on.link ? {} : { asked: on.link }),
              data: p.data,
            },
          });
          const kept = (item: ItemKey) =>
            freshKey(item, downloader.id, identity, routeKey(route), credential?.hash);

          // What stopped the listing that isn't the downloader's: a defect
          // in a handler, or a header whose link names no list.  Either
          // unwinds the downloader, and its outcome, whatever it is, is
          // replaced by this one.
          let fault: Cause.Cause<unknown> | undefined;
          let unkeyed: string | undefined;
          const halt = Effect.die("the walk stopped the listing");
          const guarded = <A>(handler: Effect.Effect<A>) =>
            Effect.catchCause(handler, (cause) => {
              if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);
              fault = cause;
              return halt;
            });
          const applied =
            walk === undefined
              ? []
              : [...new Set(walk.filters.map((f) => f.field))].filter((f) =>
                  downloader.filtersAtSite.includes(f),
                );
          // The list being walked, which its header names before any row
          // (`ProbeReport.list`).
          let walked: ItemKey | undefined;
          // A row the listing knows by an id of its own, as a feed's item
          // by its GUID, leads to that id within its list (`inList`).  A
          // list row its listing gave whole carries that listing on
          // (`nested`).  `thumbnail`: the link of the picture its
          // listing shows, which Sites keeps for clients (see docs/adr/0011-every-request-on-the-users-route.md).
          type Row = WalkRow & {
            readonly thumbnail?: string;
            readonly keptOnly?: Probed;
            readonly nested?: {
              readonly header: ListHeader;
              readonly rows: ReadonlyArray<Row>;
              readonly unrecognized: number;
              readonly cursor: Json;
              readonly probed: Probed;
            };
          };
          const rowOf = (e: Entry, inList: ItemKey | undefined = walked): Row | undefined => {
            const {
              link: rowLink,
              id: own,
              isList,
              position,
              probed: learned,
              listed,
              thumbnails: pictures,
              ...shown
            } = e;
            const thumbnail = thumbnailLink(pictures);
            const leadsTo =
              own !== undefined && inList !== undefined && !isList
                ? within(inList, own)
                : isList
                  ? listKeyOf(rowLink)
                  : itemKeyOf(rowLink, e.siteId);
            if (leadsTo === undefined) return undefined;
            const header = listed?.probed.offer.list;
            const inner =
              listed === undefined
                ? []
                : listed.entries.flatMap((x) => {
                    const r = rowOf(x, leadsTo);
                    return r === undefined ? [] : [r];
                  });
            const nested =
              listed === undefined || header === undefined || !isList
                ? undefined
                : {
                    header,
                    rows: inner,
                    unrecognized: listed.entries.length - inner.length,
                    cursor: listed.cursor,
                    probed: enveloped(leadsTo, listed.probed),
                  };
            // Kept under its own id's key where it has one: rows sharing a
            // link, as a post's videos, are items apart.
            const probed =
              learned === undefined || isList
                ? undefined
                : (() => {
                    const k =
                      own !== undefined
                        ? leadsTo
                        : (itemKeyOf(learned.offer.link, learned.offer.siteId) ?? leadsTo);
                    // Its entry task keeps the item's identity by the item's
                    // own key, never the list's.
                    return enveloped(k, learned, JSON.stringify([k.site, k.id]));
                  })();
            // An offer the site's video downloader takes over is kept for
            // the entry's probe to hand off, and never the row's own, so
            // its task's offer is the video downloader's; the row says the
            // part kinds it holds, which judge a binding kind.
            const handed = probed !== undefined && handsOff(probed, downloader.id) !== undefined;
            return {
              ...shown,
              leadsTo,
              isList,
              position,
              link: rowLink,
              ...(thumbnail === undefined ? {} : { thumbnail }),
              ...(nested === undefined ? {} : { nested }),
              ...(probed === undefined
                ? {}
                : handed
                  ? {
                      keptOnly: probed,
                      holds: [...new Set(probed.offer.parts.map((p) => p.kind))],
                    }
                  : { probed }),
            };
          };
          const report: ProbeReport =
            walk === undefined
              ? r
              : {
                  ...r,
                  list: (header) =>
                    Effect.suspend(() => {
                      const key = listKeyOf(header.link, false, header.account);
                      walked = key;
                      if (key !== undefined) return guarded(walk.list(key, header));
                      unkeyed = header.link;
                      return halt;
                    }),
                  entries: (es, cursor, last) =>
                    Effect.gen(function* () {
                      if (fault !== undefined || unkeyed !== undefined) return yield* halt;
                      const listed = es.flatMap((e) => {
                        const row = rowOf(e);
                        return row === undefined ? [] : [row];
                      });
                      const unrecognized = es.length - listed.length;
                      // An item's whole offer from the listing answers its
                      // probes as any probe's does.
                      const rows: Array<WalkRow> = [];
                      const pictured: Array<readonly [ItemKey, string]> = [];
                      const keepRow = (r: Row) =>
                        Effect.gen(function* () {
                          const { keptOnly, nested: _, thumbnail, ...row } = r;
                          if (thumbnail !== undefined) pictured.push([row.leadsTo, thumbnail]);
                          const p = keptOnly ?? row.probed;
                          if (p !== undefined && p.offer.list === undefined)
                            yield* keep(kept(p.item), p, true);
                          return row;
                        });
                      for (const { nested, ...row } of listed) {
                        if (nested !== undefined) {
                          const nestedRows: Array<WalkRow> = [];
                          for (const r of nested.rows) nestedRows.push(yield* keepRow(r));
                          yield* keep(listingKey(kept(nested.probed.item)), nested.probed, true, {
                            scope: scopeOf(step),
                            header: nested.header,
                            rows: nestedRows,
                            unrecognized: nested.unrecognized,
                            cursor: nested.cursor,
                          });
                        }
                        rows.push(yield* keepRow(row));
                      }
                      yield* noteThumbnails(pictured);
                      resume.cursor = cursor;
                      // Its entries may wait for what this list learns of the account.
                      if (credential !== undefined && accountTries.tries(stepId(step)))
                        yield* accountTries.opened(
                          { site, route: routeKey(on.route) },
                          credential,
                          { task: step.task, item: who.key, step: stepId(step) },
                        );
                      return yield* guarded(
                        walk.entries(rows, cursor, applied, unrecognized, last === true),
                      );
                    }),
                };

          const titleLanguage =
            walk === undefined
              ? undefined
              : yield* settings.titleLanguage(walk.language, walk.device).pipe(Effect.orDie);
          const checked =
            site === "youtube" &&
            identity._tag === "signed_in" &&
            (yield* whyOf(step, who.key))?.musicCheck === true
              ? listOf(step, fromList)
              : undefined;
          // Others may have ended the asking while this one waited its turn.
          if (checked !== undefined && !asksAccount(checked))
            return yield* Effect.fail({ _tag: "gone" } as const);
          const exit = yield* Effect.exit(
            ceilinged(
              titleLanguage === undefined ? run : { ...run, titleLanguage },
              report,
              (run, report) =>
                inst.probe({
                  link,
                  run,
                  report,
                  ...(ownId === undefined ? {} : { own: ownId }),
                  ...(watching ? { watching: true as const } : {}),
                  ...(givenLink(step, fromList) ? { given: true as const } : {}),
                  ...(walk === undefined
                    ? {}
                    : {
                        walk: {
                          filters: walk.filters,
                          ...(resume.cursor === undefined ? {} : { cursor: resume.cursor }),
                          ...(ofAnAccount(link) ? { account: true as const } : {}),
                        },
                      }),
                }),
              {
                set: (since) =>
                  void (since === undefined
                    ? quietSteps.delete(stepId(step))
                    : quietSteps.set(stepId(step), { since, site })),
                changed: onQuiet(step),
              },
            ),
          );
          if (fault !== undefined) return yield* Effect.die(new CoreFault(fault));
          if (unkeyed !== undefined) return yield* Effect.fail(noKey("list", unkeyed));
          if (checked !== undefined)
            yield* Effect.match(exit, {
              onSuccess: () => void musicMisses.delete(checked),
              onFailure: (e) => {
                if (saysOfItem(e)) musicMisses.set(checked, (musicMisses.get(checked) ?? 0) + 1);
              },
            });
          // One of the post's own videos asked for by its id leads nowhere else,
          // nor does a try for a better file, whose signed-out offer stands.
          const to =
            mayLead && walked === undefined && ownId === undefined && !betterKept.has(stepId(step))
              ? refusedElsewhere(link, exit)
              : undefined;
          if (to !== undefined) return { _tag: "leads_on", link: to } satisfies LeadsOn;
          const videos = videosKey(step, fromList, site);
          const p = yield* Effect.tapError(exit, (e) =>
            Effect.gen(function* () {
              if (e._tag !== "engine_error" || e.class._tag !== "cooldown") return;
              const of = limitedSite(site, e.class.host);
              if (of === site) return;
              videosAt.set(videos, { site: of, route: routeKey(route), stamp: yield* stamped });
              yield* givesUpTry(stepId(step));
            }),
          );
          if (p._tag === "unchanged")
            return yield* Effect.die("a link's probe was answered unchanged");
          // A list is keyed by its header's link, an item by the one it was
          // asked for, else by its offer's link.
          const header = p.probed.offer.list;
          const own = header === undefined ? p.probed.offer.link : header.link;
          // A page that showed none of the videos it was to try their site for
          // says nothing of that site: the next one tries it.
          const read = readLink(own);
          const too = passToo.get(stepId(step));
          if (too === undefined || (!("_tag" in read) && read.site === too.site))
            videosAt.delete(videos);
          else passToo.delete(stepId(step));
          const key =
            header !== undefined
              ? listKeyOf(own, false, header.account)
              : (item ?? itemKeyOf(own, p.probed.offer.siteId));
          if (key === undefined)
            return yield* Effect.fail(noKey(header === undefined ? "item" : "list", own));
          const probed = enveloped(key, p.probed);
          if (credential !== undefined) {
            const l = listAccountOf(step, fromList, { site, route: routeKey(route) }, credential);
            if (l !== undefined) {
              listAccounts.opened(l, who.key);
            }
          }
          // Kept before the attempt gives its lead up, so the probes held
          // on it find it when they wake.
          // Asked for one item inside its link, the answer is that item
          // whole, as a walk's is.
          if (header === undefined)
            yield* keep(kept(key), probed, walk !== undefined || ownId !== undefined);
          else yield* notePicture(probed);
          return probed;
        }),
      ),
      "probe",
      // A probe never ends asking to be probed again: `outcomeOf` backs it off.
      (e) => (e._tag === "reprobe" ? Effect.die("a probe ended asking for a probe") : onEnd(e)),
      {
        extra,
        tryAt,
        ...(fromList === undefined ? {} : { fromList }),
        ...(retriedAt === undefined ? {} : { retriedAt }),
        ...(lookUp ? { lookUp: true as const } : {}),
        ...(named === true ? { named: true as const } : {}),
        released,
        picked: on.route,
        who,
        link,
        ...(inFiber === undefined ? {} : { inFiber }),
        goesOn,
        ladder: true,
        watching,
        ...(elsewhere === undefined ? {} : { elsewhere }),
        ...(restart === undefined ? {} : { restart }),
      },
    );
  };

  // A step that is given up on: what `ask` asks not answering, or this computer
  // not reaching it, holds the step for up to `wait` from the first time, then
  // it is asked once more and ends `without`, as it does at once where only a
  // person or a long time helps (`HELD_LONG`), a turn further off than `wait`
  // included.  A wait that passed with the step paused, or the computer asleep,
  // starts over (`OFFERED_LATE`).  Its turn, a tool being set up and its folder
  // it waits for as any step does (`HELD_HERE`).
  const upTo = <E extends OwnEnded<unknown>>(
    step: StepRef,
    wait: number,
    without: E,
    onEnd: (e: E) => Effect.Effect<void>,
    ask: (onEnd: (e: E) => Effect.Effect<void>) => Effect.Effect<Started>,
  ): Effect.Effect<Started> =>
    Effect.gen(function* () {
      const end = closing(step, onEnd);
      const id = stepId(step);
      const over = Effect.andThen(
        Effect.sync(() => outages.delete(id)),
        end(without),
      );
      const at = yield* now;
      const first = outages.get(id);
      if (first !== undefined && at > first + wait + OFFERED_LATE) outages.delete(id);
      // An outage's hold lifts by the end of the wait at the latest.
      const outage = (hold: Hold, at: Micros): Hold | undefined => {
        // A sign-in the browser is to be read for again may be there yet.
        const read = hold.code === "sign_in" && hold.until !== undefined;
        if (HELD_LONG.has(hold.code) && !read) return undefined;
        if (HELD_HERE.has(hold.code))
          return hold.code === "pacing" && (hold.until ?? 0) > at + wait ? undefined : hold;
        const since = outages.get(id) ?? at;
        outages.set(id, since);
        const until = since + wait;
        if (at >= until) return undefined;
        // Its end is this step's own, so no other step asks for it.
        const { wakes: _, ...own } = hold;
        return { ...own, until: Math.min(hold.until ?? until, until) };
      };
      const started = yield* ask((e) =>
        Effect.gen(function* () {
          const told: OwnEnded<unknown> = e;
          if (told._tag !== "hold") {
            outages.delete(id);
            return yield* end(e);
          }
          const hold = outage(told.hold, yield* now);
          return yield* hold === undefined ? over : end({ ...e, hold });
        }),
      );
      if (started._tag !== "hold") return started;
      const hold = outage(started.hold, at);
      return hold === undefined
        ? yield* Effect.as(over, { _tag: "ended" } as const)
        : ({ _tag: "hold", hold } as const);
    });

  // One request to a service about an item, as a step of its own, in the
  // service's own pacing and on the route to its address, given up on after
  // `wait` (`upTo`).
  const fromService = <A>(
    step: StepRef,
    onEnd: (e: SiteEnded<A>) => Effect.Effect<void>,
    of: {
      readonly base: string;
      readonly runner: Runner<A>;
      readonly request: Request;
      readonly wait: number;
      readonly without: A;
      readonly extra: number;
      readonly tryAt: Micros | undefined;
    },
  ): Effect.Effect<Started> =>
    upTo<SiteEnded<A>>(step, of.wait, { _tag: "done", value: of.without }, onEnd, (ended) =>
      // Paced and limited as the site whose host answers: the service's own,
      // or the fixture site in a dev or test core.
      start<A>(step, siteOfHost(new URL(of.base).host), of.runner, of.request, ended, {
        extra: of.extra,
        tryAt: of.tryAt,
        link: of.base,
      }),
    );

  return {
    // Every tool a download may run here: each downloader's probe and
    // fetch, and the minter's where a downloader asks for site proofs.  A
    // download's link, which picks its downloader, is known only once it
    // is added, so Host sets them all up ahead.
    tools: [
      ...new Set<ToolName>([
        ...engines.flatMap((d) => [
          ...d.tools.probe,
          ...d.tools.fetch,
          ...(d.tools.fetchBetter ?? []),
        ]),
        ...(engines.some((d) => d.siteProofs === true) ? MINTER_TOOLS : []),
      ]),
    ] as ReadonlyArray<ToolName>,
    // A link's probe: started, held, or `ended` once `onEnd` has the
    // outcome, as when a fresh offer answers it (see "Fresh offers").
    // `extra`: Start now's (see `start`); `tryAt`: the task's Try now stamp.
    // `walk`: list the link's list through it, if the link is one (see
    // `SitesWalk`); the probe then ends with the list's offer, never kept
    // as a fresh offer, or with the item's when the link turns out to be
    // an item.  Without one, the link's item alone: a link naming an item
    // in a list gives the item, a list's link the list's offer with nothing
    // listed.  `item`: the item inside the link the probe is for, such as
    // an entry's that a list knows by an id of its own, which keys its
    // offer and its lead in place of the link's.  Where the link is a page
    // whose video another site refuses for who asks, the video is probed next
    // as by its own link, so its site's sign-in is the one asked for.
    probe: (
      step: StepRef,
      what: {
        readonly link: string;
        readonly walk?: SitesWalk;
        readonly item?: ItemKey;
        // The list task whose walk added the task, if one did.
        readonly fromList?: string;
        // When a person last sent the task again, as with Retry: an account
        // that didn't help its list's entries before that is tried anew.
        readonly retriedAt?: Micros;
        // The look-up is for playing the item now, a watch look-up's: a
        // live stream answers with its live offer (the downloader's probe's
        // `watching`), which is never kept as a fresh offer, so no other
        // probe of the item is answered with it.
        readonly watching?: boolean;
        // The search for one name of a list (the contract's
        // `Input.search.match`), of which hundreds may come at once: the site
        // takes only so many an hour (`Kind`), Start now and Try now included.
        readonly named?: boolean;
        // A look-up's own probe, which a person waits on (`Ask.click`).  Never
        // a list's entries': a person waits on none of them alone.
        readonly lookUp?: boolean;
      },
      onEnd_: (e: Ended<Probed>) => Effect.Effect<void>,
      extra = 0,
      tryAt?: Micros,
    ): Effect.Effect<Started> =>
      Effect.gen(function* () {
        const { link } = what;
        // The site it asks and the item it asks for, as `sites_identities`
        // keys it, once known.
        let asked: { readonly site: string; readonly key: string; starts?: boolean } | undefined;
        // The item that goes on as the account past a bot check, kept once it is
        // out: held till then, that is worked out anew at each offer.
        let onAccount: string | undefined;
        // Every hold it answers leaves through here.
        const leaving = <E extends { readonly _tag: string }>(e: E): Effect.Effect<E> =>
          e._tag !== "hold" || !("hold" in e) || asked === undefined
            ? Effect.succeed(wakesOnRefusal(e))
            : Effect.andThen(
                // Its try of the account gives its turn up on a hold that
                // isn't on the way to its answer, as one on a network that is
                // gone, so none waits for an answer that may never come.
                onTheWay.has((e.hold as Hold).code)
                  ? Effect.void
                  : accountTries.left((s) => s === stepId(step)),
                Effect.map(
                  followsUse(step, asked.site, asked.key, e.hold as Hold, asked.starts),
                  (follows) =>
                    wakesOnRefusal(
                      follows ? { ...e, hold: { ...(e.hold as Hold), followsUse: true } } : e,
                    ),
                ),
              );
        const onEnd = (e: Ended<Probed>) => Effect.flatMap(leaving(e), onEnd_);
        // An offer, however it came (an attempt, a hand-off, a fresh
        // offer), whose own link the manifest refuses ends refused.
        const close = closing(step, onEnd);
        const end = (e: Ended<Probed>) => {
          const own = e._tag === "done" ? (e.value.offer.list?.link ?? e.value.offer.link) : "";
          const t = trying.get(stepId(step));
          const read = e._tag === "done";
          return Effect.gen(function* () {
            // A hold met on the way, as the site's spacing, is no end.
            if (t !== undefined && e._tag !== "hold")
              yield* tryEnded(stepId(step), t, read ? "through" : "other");
            // So does its try of the account, where no answer ended it.
            if (e._tag !== "hold") yield* accountTries.left((s) => s === stepId(step));
            if (read && asked !== undefined) yield* waitOver(step, asked.key);
            yield* close(read && refused(own) ? refusedAt(own) : e);
          });
        };
        if (refused(link)) {
          yield* end(refusedAt(link));
          return { _tag: "ended" } as const;
        }
        const id = stepId(step);
        // A turn the task's earlier epoch held, as before a Retry, is over.
        yield* accountTries.left(
          (s) => s.startsWith(`${step.task}.`) && !s.startsWith(`${step.task}.${step.epoch}.`),
        );
        // The probe of `link`, not a share link, from its own fiber when
        // `inFiber`, as after following a share, answering what it found;
        // `carried`: who the share was followed as after a switch, which
        // the item's own switch then is.  `fromPage`: it is the video a page
        // shows, looked up as its own link alone would be: neither the item
        // nor the list asked for is its, nor who the page was read as.
        const from = (
          link: string,
          inFiber: boolean,
          carried?: Identity["_tag"],
          fromPage = false,
        ): Effect.Effect<Next<Probed>> =>
          Effect.gen(function* () {
            const walk = fromPage ? undefined : what.walk;
            const within = fromPage ? undefined : what.item;
            const route = yield* settings.routeTo(link).pipe(Effect.orDie);
            const known = recognize(link);
            const site = known._tag === "link" ? known.site : "";
            if (
              walk !== undefined &&
              step.on === undefined &&
              known._tag === "link" &&
              known.site === "youtube" &&
              known.list?.kind === "album"
            )
              albums.add(step.task);
            // The item the probe asks for, which a fresh offer may answer and
            // a running probe of it leads for: the one given, else none when it
            // walks the list of a link that names an item in one.
            const item =
              within ??
              (known._tag !== "link" || (walk !== undefined && known.names === "both")
                ? undefined
                : known.item);
            // Who it goes out as, kept by the item asked for, else the one the
            // link names, or by the link where it names none, as a list's: the
            // key its data keeps, so a fetch's switch reaches its next probe.
            const whoKey = whoKeyOf(link, within);
            asked = { site, key: whoKey };
            let who = yield* whoFor(step, site, whoKey);
            asked.starts = who.starts === true;
            const named = what.named === true;
            // Waiting for a newer downloader, or since its site turned it away:
            // it tries again when its turn comes.
            const again = yield* triesAgain(step, link, site, routeKey(route), who, tryAt, what);
            if (again?._tag === "hold") return again;
            if (again?._tag === "end") {
              if (inFiber) return again;
              yield* end(again.e);
              return { _tag: "ended" } as const;
            }
            if (again !== undefined) who = again.who;
            // While one download tries the site's sign-in, no other asks a
            // site that may refuse this network.
            const waits =
              who.identity === "anonymous" && what.watching !== true
                ? yield* accountTries.waitOf({ site, route: routeKey(route) }, id)
                : undefined;
            if (waits !== undefined)
              return { _tag: "hold", hold: accountWait(site, yield* now, waits) } as const;
            const turn = yield* accountTurn(
              step,
              site,
              routeKey(route),
              who,
              tryAt,
              givenLink(step, what.fromList),
            );
            if (turn._tag === "hold") return turn;
            who = turn.who;
            const kind = named ? "search" : "look_up";
            const press = yield* pressAt(step, site, tryAt);
            // Sent on with the account by a bot check, it goes as whichever may
            // first, where the account can't be asked now.
            if (
              who.switched &&
              who.identity === "signed_in" &&
              cantAsk(
                { site, route: routeKey(route) },
                {
                  kind,
                  engine: ladderFor(link, who.identity)[0]?.id,
                  as: yield* accountAt(site, who.identity),
                  ...press,
                },
              ) !== undefined &&
              (yield* whyOf(step, whoKey))?.botCheck === true
            )
              who = yield* signedOutAgain(step, site, whoKey);
            const past = yield* pastBotCheck(
              step,
              site,
              routeKey(route),
              who,
              {
                kind,
                engine: ladderFor(link, who.identity)[0]?.id,
                ...press,
              },
              what,
              keptFresh(item, link, site, routeKey(route), who, walk !== undefined),
            );
            onAccount = past?.key;
            who = past ?? who;
            yield* triesRefused(step, site, who, tryAt);
            // Try now past a wait for a sign-in Arroxy only guessed at, or the
            // user chose: the item goes out without it, once, its signed-out
            // ladder starting again from its top.
            const waitStamp = signInStamps.get(id);
            if (who.identity === "signed_in" && tryAt !== undefined && waitStamp !== undefined) {
              const st = yield* signIns.credential(site);
              if (
                tryAt > waitStamp &&
                st._tag !== "signed_in" &&
                triable.has((yield* signInHeld(step, who, st)).why)
              ) {
                signInStamps.delete(id);
                yield* withoutSignIn(step, who, yield* now);
                trailEnded(id);
                who = { key: who.key, identity: "anonymous", switched: false };
              }
            }
            // Read to its end while the browser's read was still to say.
            const e =
              who.identity === "signed_in"
                ? endWithoutSignIn(yield* whyOf(step, whoKey))
                : undefined;
            if (e !== undefined && (yield* withoutSignInNow(site))) {
              if (inFiber) return { _tag: "end", e } as const;
              yield* end(e);
              return { _tag: "ended" } as const;
            }
            // An account's own list, not an item in it, goes out only as the
            // site's sign-in, kept as a switch is, so no identity error or
            // fetch of it switches it away.
            if (
              item === undefined &&
              ownList(link) &&
              !(who.switched && who.identity === "signed_in")
            ) {
              yield* keepWho(step, whoKey, "signed_in", yield* now, { why: "own_list", tried: [] });
              who = { key: whoKey, identity: "signed_in", switched: true };
            } else if (carried !== undefined && !who.switched) {
              yield* keepWho(step, whoKey, carried, yield* now);
              who = { key: whoKey, identity: carried, switched: true };
            }
            // The ladder as `as`: its order's downloaders that had no turn
            // yet in the step's open ladder, so a step offered again, as
            // after the spacing between two downloaders, goes on at the
            // next.  One that every downloader had its turn in starts again
            // from its top.
            const rungsAs = (as: Who): ReadonlyArray<Downloader> => {
              const every = ladderFor(link, as.identity);
              const trail = trailOf(id);
              const runs = every.filter((d) => !trail.refused.some((r) => r.engine === d.id));
              const left = runs.filter(
                (d) => !trail.turns.some((t) => t.identity === as.identity && t.engine === d.id),
              );
              if (left.length > 0) return left;
              trailEnded(id);
              return runs.length > 0 ? runs : every;
            };
            if (tryAt !== undefined) {
              const trail = trailOf(id);
              trail.refused = trail.refused.filter((r) => r.at >= tryAt);
            }
            let rungs = rungsAs(who);
            Object.assign(trailOf(id), {
              link,
              nested: walk !== undefined && step.on !== undefined,
            });
            let downloader = rungs[0];
            if (downloader === undefined) {
              const e = {
                _tag: "failed",
                failure: { code: "unsupported_link", params: {} },
              } as const;
              if (inFiber) return { _tag: "end", e } as const;
              yield* end(e);
              return { _tag: "ended" } as const;
            }
            // Signed in, the fresh offer read is the sign-in's own.
            const keyOf_ = (forItem: ItemKey | undefined, d: Downloader, w: Who = who) =>
              Effect.gen(function* () {
                if (forItem === undefined) return undefined;
                const st = w.identity === "signed_in" ? yield* signIns.credential(site) : undefined;
                return freshKey(
                  forItem,
                  d.id,
                  identityOf(w.identity, site),
                  routeKey(route),
                  st?._tag === "signed_in" ? st.credential.hash : undefined,
                );
              });
            // Each downloader's place in the walk, across the step's attempts
            // in this fiber (`probeAttempt`'s `resume`).
            const resumes = new Map<string, { cursor: Json | undefined }>();
            const resumeOf = (d: Downloader, w: SitesWalk | undefined) => {
              const had = resumes.get(d.id);
              if (had !== undefined) return had;
              const r = { cursor: w?.cursor };
              resumes.set(d.id, r);
              return r;
            };
            // An attempt with `d` at `at` as `w`, leading for `leads` unless a
            // running probe of it leads (see "Fresh offers"), and keeping its
            // offer under `forItem` where one is given.  `inFiber`: in the
            // step's running fiber, as a hand-off goes on.
            const attempt = <F extends boolean = false>(
              d: Downloader,
              at: string,
              leads: ItemKey | undefined,
              forItem: ItemKey | undefined,
              own: string | undefined,
              w: SitesWalk | undefined,
              as: Who,
              inFiber?: F,
              elsewhere?: Effect.Effect<Effect.Effect<Next<Probed>>>,
              restart?: (who: Who) => Effect.Effect<Effect.Effect<Next<Probed>>>,
            ) =>
              Effect.gen(function* () {
                const key = leads === undefined ? undefined : leadKey(leads, d.id, routeKey(route));
                if (key !== undefined) {
                  const leader = leaders.get(key);
                  if (leader !== undefined && leader !== id)
                    return { _tag: "hold", hold: onLeader(key, site, yield* now) } as const;
                  // Leads from before it starts, so no probe of the item slips
                  // in while it does; a probe that doesn't start gives the lead up.
                  leaders.set(key, id);
                }
                const unled = key === undefined ? Effect.void : unlead(key, id);
                return yield* probeAttempt(
                  step,
                  at,
                  forItem,
                  own,
                  d,
                  site,
                  end,
                  extra,
                  tryAt,
                  what,
                  what.watching === true,
                  what.lookUp === true && what.fromList === undefined,
                  unled,
                  w,
                  { route, link },
                  as,
                  inFiber,
                  goesOn(d, as),
                  !fromPage,
                  elsewhere,
                  restart,
                  resumeOf(d, w),
                ).pipe(
                  // Started, or running on in this fiber: `released` gives the
                  // lead up once it ends.
                  Effect.onExit((exit) =>
                    Exit.isSuccess(exit) &&
                    (exit.value._tag === "started" || exit.value._tag === "run")
                      ? Effect.void
                      : unled,
                  ),
                );
              });
            // An item inside the post its link names, as one of its videos,
            // which the downloader answers alone.
            const own =
              within === undefined
                ? undefined
                : ownWithin(within, known._tag === "link" ? known.item : undefined);
            // The ladder: the next downloader's attempt is offered once the
            // one before had its turn and didn't read the link.
            // A downloader whose own allowance at the site stands is skipped
            // without starting its tool, its turn recorded as spent; with none
            // left the ladder ends held on the allowance.
            const climb = (
              list: ReadonlyArray<Downloader>,
              i: number,
              as: Who,
              inFiber_: boolean,
            ): Effect.Effect<Next<Probed>> =>
              Effect.gen(function* () {
                const d = list[i]!;
                const at = yield* now;
                yield* rebaseAllowances(at);
                const videos = fromPage
                  ? undefined
                  : yield* videoHold(
                      step,
                      id,
                      videosKey(step, what.fromList, site),
                      routeKey(route),
                      as.identity,
                      tryAt,
                    );
                if (videos !== undefined) {
                  yield* givesUpTry(id);
                  return { _tag: "hold", hold: videos } as const;
                }
                const spent = standingAllowance(site, routeKey(route), d.id, at);
                if (spent === undefined)
                  return yield* attempt(
                    d,
                    link,
                    item,
                    within,
                    own,
                    own === undefined ? walk : undefined,
                    as,
                    inFiber_,
                    i + 1 < list.length ? Effect.succeed(climb(list, i + 1, as, true)) : undefined,
                    restart,
                  );
                const turns = turned(id, {
                  engine: d.id,
                  identity: as.identity,
                  answer: "allowance",
                  until: new Date(spent.until / 1000).toISOString(),
                });
                if (i + 1 < list.length) return yield* climb(list, i + 1, as, inFiber_);
                trailEnded(id);
                return {
                  _tag: "hold",
                  hold: yield* allowanceHold(site, d.id, at, spent.until, turns),
                } as const;
              });
            // The ladder started over at the top of `as`'s order, once the
            // step switched identity.
            const restart = (as: Who) =>
              Effect.sync(() => {
                const trail = trailOf(id);
                trail.turns = trail.turns.filter((t) => t.identity !== as.identity);
                delete trail.named[as.identity];
                return climb(rungsAs(as), 0, as, true);
              });
            // `from`'s offer handed to `to`, as who the step's switches of the
            // item say now, which a fresh offer of `to`'s answers.
            const handOff = <F extends boolean = false>(
              from: Probed,
              to: Downloader,
              as: Who,
              inFiber?: F,
            ) =>
              Effect.gen(function* () {
                const kept = yield* freshOf((yield* keyOf_(from.item, to, as))!, false);
                if (kept !== undefined)
                  return { _tag: "end", e: { _tag: "done", value: kept } } as const;
                const at = from.offer.handOff!;
                return yield* attempt(
                  to,
                  at.link,
                  from.item,
                  from.item,
                  at.id,
                  undefined,
                  as,
                  inFiber,
                );
              });
            // On to the video this page shows, at the site that refused it.  The
            // page was read, so whatever waited on that is over, and what its
            // ladder kept of the step says nothing of the video.
            const leadOn = (to: string, as: Who): GoesOn<Probed> => ({
              prepare: Effect.gen(function* () {
                trailEnded(id);
                handing.delete(id);
                const t = trying.get(id);
                if (t !== undefined) yield* tryEnded(id, t, "through");
                yield* waitOver(step, as.key);
                followed.set(id, { link: to, hops: 0, fromPage: true });
                return from(to, true, undefined, true);
              }),
            });
            // An offer `d` found that names the site's video downloader goes on
            // to it in the step's own fiber (see "The hand-off"), as who the
            // step goes out as by then, a switch of identity included, read
            // outside the mask with its sign-in.
            const goesOn =
              (d: Downloader, as: Who) =>
              (value: Probed | LeadsOn): GoesOn<Probed> | { readonly answer: Probed } => {
                if ("_tag" in value) return leadOn(value.link, as);
                const to = handsOff(value, d.id);
                if (to === undefined) {
                  if (as.identity === "signed_in") betterKept.delete(id);
                  return upgradeOf(value, as) ?? { answer: value };
                }
                return {
                  prepare: Effect.gen(function* () {
                    handing.set(id, value);
                    const as = yield* whoFor(step, site, who.key);
                    if (as.identity === "signed_in") yield* signIns.credential(site);
                    return handOff(value, to, as, true);
                  }),
                };
              };
            // A better file: an offer made without the sign-in that says a
            // signed-in account would get more goes on signed in when the
            // user chose that for the site and it has a working sign-in, the
            // ladder starting at the top of the signed-in order, under the
            // account's pacing.  Only the item of a link someone gave, which is
            // looked up with a walk, as it may turn out to be a list: for a
            // better file a list, its entries and a video opened to watch never
            // spend the account.  With the browser's read still waiting on the
            // OS's prompt, the offer stands as it is: a better file is worth no
            // wait on someone who may be away.
            const mayBeBetter = (value: Probed, as: Who) =>
              as.identity === "anonymous" &&
              !as.switched &&
              givenLink(step, what.fromList) &&
              what.watching !== true &&
              value.offer.list === undefined &&
              (value.offer.signedInGives?.length ?? 0) > 0;
            // Switches the item to the sign-in for it, or answers false.
            const goesBetter = (value: Probed, as: Who) =>
              Effect.gen(function* () {
                if (
                  (yield* signIns.useOf(site)) !== "better" ||
                  (yield* signIns.credential(site))._tag !== "signed_in"
                )
                  return false;
                betterKept.set(id, value);
                yield* keepWho(step, as.key, "signed_in", yield* now, {
                  why: "chosen",
                  tried: [],
                  upgrade: true,
                });
                return true;
              });
            const upgradeOf = (value: Probed, as: Who): GoesOn<Probed> | undefined =>
              mayBeBetter(value, as)
                ? {
                    prepare: Effect.gen(function* () {
                      if (!(yield* goesBetter(value, as)))
                        return Effect.succeed({
                          _tag: "end",
                          e: { _tag: "done", value },
                        } as const);
                      return yield* restart({ key: as.key, identity: "signed_in", switched: true });
                    }),
                  }
                : undefined;
            // A saved offer or listing is kept under the downloader that
            // answered, which may not be the first rung (a link the first
            // could not read), so the one holding it is asked first.
            if (item !== undefined && !handing.has(id) && rungs.length > 1) {
              for (const d of rungs) {
                const k = yield* keyOf_(item, d);
                if (k === undefined) continue;
                const saved =
                  (yield* freshOf(k, walk !== undefined)) !== undefined ||
                  (walk !== undefined &&
                    within === undefined &&
                    (yield* listingOf(listingKey(k), scopeOf(step))) !== undefined);
                if (!saved) continue;
                rungs = [d, ...rungs.filter((x) => x !== d)];
                downloader = d;
                break;
              }
            }
            const key = yield* keyOf_(item, downloader!);
            // A list another walk of this task's listing gave whole: its
            // walk takes it, as the same identity on the same route, with no
            // request.  A defect in the walk's handlers is the core's.
            const listing =
              walk !== undefined && within === undefined && key !== undefined
                ? yield* listingOf(listingKey(key), scopeOf(step))
                : undefined;
            if (walk !== undefined && listing !== undefined) {
              drop(listingKey(key!));
              const listed = yield* Effect.exit(
                Effect.andThen(
                  walk.list(listing.probed.item, listing.header),
                  listing.rows.length > 0 || listing.unrecognized > 0
                    ? walk.entries(listing.rows, listing.cursor, [], listing.unrecognized, true)
                    : Effect.void,
                ),
              );
              const e: SiteEnded<Probed> =
                listed._tag === "Success"
                  ? { _tag: "done", value: listing.probed }
                  : {
                      _tag: "failed",
                      failure: {
                        code: "engine_error",
                        params: { engine: "arroxy", output: Cause.pretty(listed.cause) },
                      },
                    };
              if (listed._tag === "Failure" && Cause.hasInterruptsOnly(listed.cause))
                return yield* Effect.failCause(listed.cause);
              if (inFiber) return { _tag: "end", e } as const;
              yield* end(e);
              return { _tag: "ended" } as const;
            }
            const kept =
              handing.has(id) || key === undefined
                ? undefined
                : yield* freshOf(key, walk !== undefined);
            if (kept !== undefined && handsOff(kept, downloader.id) !== undefined)
              handing.set(id, kept);
            const rung = handing.get(id);
            const to = rung === undefined ? undefined : handsOff(rung, downloader.id);
            if (rung !== undefined && to !== undefined) {
              const n = yield* handOff(rung, to, yield* whoFor(step, site, who.key), inFiber);
              if (n._tag !== "end" || inFiber) return n;
              yield* end(n.e);
              return { _tag: "ended" } as const;
            }
            if (kept !== undefined) {
              if (mayBeBetter(kept, who) && (yield* goesBetter(kept, who)))
                return yield* from(link, inFiber, undefined, fromPage);
              if (who.identity === "signed_in") betterKept.delete(id);
              const e = { _tag: "done", value: kept } as const;
              if (inFiber) return { _tag: "end", e } as const;
              yield* end(e);
              return { _tag: "ended" } as const;
            }
            return yield* climb(rungs, 0, who, inFiber);
          });
        // A share link is followed first, in an attempt of its own on its
        // route and as the probe's identity, and the step goes on in its
        // fiber to the probe of what it leads to, keyed, led and answered
        // as that item's; held after following, it starts there.  Led to a
        // share on another route, it follows that one in an attempt there,
        // so a refusal or a silence is that route's and host's.
        const follow = (
          share: Followed,
          inFiber: boolean,
          carried?: Identity["_tag"],
        ): Effect.Effect<Next<Probed>> =>
          Effect.gen(function* () {
            const read = readLink(share.link);
            if ("_tag" in read || read.named.share === undefined)
              return yield* from(share.link, inFiber, carried);
            const shareKey = JSON.stringify(["link", share.link]);
            asked = { site: read.site, key: shareKey };
            let who = yield* whoFor(step, read.site, shareKey);
            if (carried !== undefined && !who.switched) {
              yield* keepWho(step, shareKey, carried, yield* now);
              who = { key: shareKey, identity: carried, switched: true };
            }
            return yield* start<Probed, boolean, Followed>(
              step,
              read.site,
              shareRunner(share),
              "probe",
              (e) =>
                e._tag === "reprobe" ? Effect.die("a share ended asking for a probe") : end(e),
              {
                extra,
                tryAt,
                who,
                link: share.link,
                inFiber,
                goesOn: (to) => ({
                  prepare: Effect.gen(function* () {
                    followed.set(id, to);
                    const as = yield* whoFor(step, read.site, shareKey);
                    return follow(to, true, as.switched ? as.identity : undefined);
                  }),
                }),
              },
            );
          });
        const led = followed.get(id);
        const n = yield* led?.fromPage === true
          ? from(led.link, false, undefined, true)
          : follow(led ?? { link, hops: 0 }, false);
        // Out of its fiber it reports its own end: it goes on in no fiber.
        if (n._tag === "run" || n._tag === "end")
          return yield* Effect.die("a probe went on in a fiber it doesn't have");
        // It runs already, so a row that can't be written is gone without.
        if (n._tag === "started" && onAccount !== undefined)
          yield* noted(writeWho(step, onAccount, "signed_in", yield* now, wentPastBotCheck([])));
        return yield* leaving(n);
      }),

    // Looks a person's own link to one file up again, for a download that
    // holds bytes of it: with `downloader`, the one that fetched them, alone,
    // as whoever any look-up of the link would go out as.  `continues` says
    // whether the link's file is the one `folder` holds of `picks`.  `stopped`:
    // it leads to no file any more, whatever the refusal says but the site's
    // own word that it wants a sign-in, which waits for one as any look-up
    // does; a sign-in at hand is tried first, and one that has expired waits
    // for a new one.
    // Never answered from a fresh offer: the link may lead elsewhere by now.
    lookAgain: (
      step: StepRef,
      what: {
        readonly link: string;
        readonly item: ItemKey; // the download's, whatever the link names now
        readonly downloader: string;
        readonly picks: ReadonlyArray<Pick>;
        readonly folder: string;
        readonly newLink: boolean; // not the one the bytes came from (`Instance.continues`)
        readonly readSignedIn: boolean; // the account read this link for the download
      },
      onEnd_: (e: OwnEnded<LookedAgain>) => Effect.Effect<void>,
      extra = 0,
      tryAt?: Micros,
    ): Effect.Effect<Started> =>
      Effect.gen(function* () {
        const { link } = what;
        const downloader = engines.find((d) => d.id === what.downloader);
        const known = recognize(link);
        // What the link waits for where it isn't the link's end: another's try
        // of the account, or the person.
        let waits: Hold | undefined;
        const ending = (e: SiteEnded<LookedAgain | OwnEnd>) =>
          closing(step, (e: SiteEnded<LookedAgain | OwnEnd>) =>
            onEnd_(
              wakesOnRefusal<OwnEnded<LookedAgain>>(
                e._tag === "done" && isOwnEnd(e.value)
                  ? e.value
                  : e._tag === "gone" ||
                      (e._tag === "failed" && e.failure.code === "host_not_found")
                    ? { _tag: "stopped" }
                    : (e as SiteEnded<LookedAgain>),
              ),
            ),
          )(e);
        const end = (e: SiteEnded<LookedAgain | OwnEnd>) =>
          Effect.gen(function* () {
            const w = waits;
            waits = undefined;
            const over = e._tag === "gone" || (e._tag === "done" && isOwnEnd(e.value));
            if (w !== undefined && over) return yield* ending({ _tag: "hold", hold: w });
            if (e._tag !== "hold" || !onTheWay.has(e.hold.code))
              yield* accountTries.left((s) => s === stepId(step));
            // Looked at again, it goes out signed out first, as any.
            const stopped =
              e._tag === "gone" ||
              (e._tag === "done" && isOwnEnd(e.value) && e.value._tag === "stopped");
            if (stopped && known._tag === "link")
              yield* noted(sql`DELETE FROM sites_identities WHERE task = ${step.task}
                AND item = ${whoKeyOf(link)} AND json_type(why, '$.bare') = 'object'`);
            return yield* ending(e);
          });
        // One an older core used, or a link no downloader takes.
        if (downloader === undefined || known._tag !== "link") {
          yield* end({ _tag: "done", value: { _tag: "stopped" } });
          return { _tag: "ended" } as const;
        }
        const { site } = known;
        const asked = yield* accountTurn(
          step,
          site,
          routeKey(yield* settings.routeTo(link).pipe(Effect.orDie)),
          yield* whoFor(step, site, whoKeyOf(link)),
          tryAt,
          true,
          true,
        );
        if (asked._tag === "hold") return asked;
        const { who } = asked;
        const its = { task: step.task, item: who.key, step: stepId(step) };
        // Whether an account may change the answer a link got as `identity`:
        // one not tried yet, or the one tried, signed out since.
        const accountMayHelp = (identity: Identity) =>
          Effect.gen(function* () {
            if (!takesSignIn(site)) return false;
            const st = yield* signIns.credential(site);
            if (st._tag !== "signed_in") return false;
            return identity._tag === "signed_in"
              ? (yield* stillSignedIn(site, st.credential)) === false
              : !(yield* whoFor(step, site, who.key)).switched;
          });
        // Whether the step goes on with an account after the site refused the
        // link on `route` with no more than its status, at a site with no rule:
        // in its turn alone (`accountTries`), `waits` saying what it waits for
        // where that isn't now.  A link the account read for the download
        // before never ends for want of a turn or a sign-in: it waits.
        const goesOnBare = (used: Credential | undefined, route: string) =>
          Effect.gen(function* () {
            const at = yield* now;
            if (used !== undefined) {
              // Read as kept: with the sign-in Off since, `whoFor` drops it.
              if ((yield* whyOf(step, who.key)) === undefined) return false;
              yield* accountTries.refused({ site, route }, used, its, Effect.void);
              // One signed in to meanwhile has its turn next.
              if (yield* anotherThan(site, used))
                waits = accountWait(site, at, {
                  _tag: "wait",
                  key: accountTries.keyOf({ site, route }),
                  until: at,
                });
              return false;
            }
            if ((yield* whoFor(step, site, who.key)).switched) return false;
            const st = yield* signIns.credential(site);
            const since = yield* stamped;
            const read = what.readSignedIn || (yield* accountTries.openedSince(its, 0));
            const asks = (file: boolean) =>
              keepWho(step, who.key, "signed_in", at, {
                why: "unknown",
                tried: [{ engine: downloader.id, identity: "anonymous", answer: "refused" }],
                bare: { since, route, ...(file ? { file: true as const } : {}) },
              });
            const personHas = (as: SignInState, told: boolean, account = false) =>
              Effect.map(whyOf(step, who.key), (why) => {
                waits = fileWait(site, route, at, as, why!, told, true, account);
                return false;
              });
            if (st._tag !== "signed_in") {
              if (!read && st.pending !== true) return false;
              yield* asks(read);
              return st.pending === true || (yield* personHas(st, true));
            }
            const turn = yield* accountTries.turn({ site, route }, st.credential, {
              ...its,
              since,
              page: false,
              pressed: tryAt,
            });
            if (turn._tag === "no" && !read) return false;
            yield* asks(turn._tag === "no");
            if (turn._tag === "go") return true;
            if (turn._tag === "no") return yield* personHas({ _tag: "none" }, turn.told, true);
            waits = accountWait(site, at, turn);
            return false;
          });
        // The link's end, or, while an account may help, the wall that has
        // the step go on with one.  `bare`: the refusal said no more than its
        // status, on that route.
        // `used`: the sign-in it went out with.
        const stopped = (
          identity: Identity,
          used: Credential | undefined,
          bare?: string,
        ): Effect.Effect<OwnEnd, DownloaderError> =>
          Effect.gen(function* (): Effect.fn.Return<OwnEnd, DownloaderError> {
            const over = { _tag: "stopped" } as const;
            const goesOn = yield* bare !== undefined && !ruled(site)
              ? goesOnBare(used, bare)
              : accountMayHelp(identity);
            if (!goesOn) return over;
            return yield* Effect.fail<DownloaderError>({
              _tag: "engine_error",
              code: "sign_in",
              class: { _tag: "wall", reason: "sign_in" },
            });
          });
        const begun = yield* start<LookedAgain | OwnEnd>(
          step,
          site,
          lookerOf(downloader, (inst, run, r, route, identity, credential) =>
            Effect.gen(function* () {
              const tool = mainTool(downloader);
              const toolVersion = tool === undefined ? undefined : run.tools[tool]?.version;
              const p = yield* inst.probe({ link, run, report: r });
              if (p._tag === "unchanged")
                return yield* Effect.die("a link's probe was answered unchanged");
              const { offer, data, staleAt } = p.probed;
              if (offer.file === undefined || offer.file.listed === true)
                return yield* stopped(identity, credential);
              const continues =
                inst.continues === undefined
                  ? "cannot"
                  : yield* inst.continues({
                      data,
                      picks: what.picks,
                      folder: what.folder,
                      newLink: what.newLink,
                      holds: holdsIn(host.files, what.folder),
                      run,
                    });
              return {
                item: what.item,
                offer,
                fetchData: {
                  downloader: downloader.id,
                  version: VERSION,
                  ...(toolVersion === undefined ? {} : { tool: toolVersion }),
                  route: routeKey(route),
                  ...(staleAt === undefined ? {} : { staleAt }),
                  identity: identity._tag,
                  ...(identity._tag === "signed_in" ? { signedInAt: site } : {}),
                  who: who.key,
                  link: offer.link,
                  ...(offer.link === link ? {} : { asked: link }),
                  data,
                },
                continues,
              } satisfies LookedAgain;
            }).pipe(
              Effect.catch((e) => {
                const own = ownEndOf(e, true);
                return own === undefined
                  ? Effect.fail(e)
                  : own._tag === "stopped"
                    ? stopped(identity, credential, isBare(e) ? routeKey(route) : undefined)
                    : Effect.succeed(own);
              }),
            ),
          ),
          "probe",
          end,
          // The folder it reads: trouble there is the drive's, never the site's.
          { extra, tryAt, who, link, folder: what.folder },
        );
        // As a look-up's own (`probe`): no other waits for an answer that may
        // never come.
        if (begun._tag === "hold" && !onTheWay.has(begun.hold.code))
          yield* accountTries.left((s) => s === stepId(step));
        return begun;
      }).pipe(Effect.map(wakesOnRefusal)),

    // `folder`: the step's work folder, in the one its files go to.
    // `more.request`: an extra's subtitles or thumbnail, a fetch of its own
    // that a cooldown on that kind of request holds apart from the media's;
    // `more.range`: a section, which the downloader takes alone where it can.
    fetch: (
      step: StepRef,
      itemSite: string,
      fetchData: FetchData,
      picks: ReadonlyArray<Pick | ThumbnailPick>,
      folder: string,
      onEnd_: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      extra = 0,
      tryAt?: Micros,
      more: {
        readonly request?: "subtitles" | "thumbnail";
        // Fetched from the data as it is, however old: for what is worth a
        // try but no new probe, such as a song's words.
        readonly stale?: true;
        readonly range?: Range;
        // An extra beside the task's main output, a download's thumbnail or
        // subtitles or a list's own picture, which takes a look-up's slot
        // (`resourceOf`) and, as its delivery waits on it, passes the site's
        // request cap as a look-up's probe does (`Ask.kind`).
        readonly role?: "extra";
        // The file of a person's own link, which may end as `OwnEnded` says
        // once bytes of it are here: `kept`, from an earlier fetch, or come
        // with this one.  `fresh`: it begins again (`Instance.fetch`), but only
        // once its link just answered, however long it waited until then: a
        // link that leads to no file any more ends it `stopped` with nothing
        // deleted, and one that can go on by now does.
        // `came` runs as the fetch's first new bytes come, told whether the
        // file was begun again, and, where its site had it so unasked
        // (`DownloaderReport.beganAgain`), why.
        readonly own?: {
          readonly kept: Effect.Effect<boolean>;
          readonly fresh: boolean;
          readonly came: (
            begunAgain: boolean,
            bySite?: "another" | "cannot",
          ) => Effect.Effect<void>;
        };
        readonly speedLimit?: OwnLimit;
        // The list whose task added this one, read only where it matters.
        readonly list?: Effect.Effect<string | undefined>;
      } = {},
    ) => {
      const site = fetchSite(itemSite, fetchData);
      type Got = ReadonlyArray<Fetched>;
      const { own } = more;
      // Stale data is probed again before any request goes out with it;
      // data the site refused as stale is forgotten with its item's offers.
      const ended = (e: SiteEnded<Got | OwnEnd>) => {
        const told = (e._tag === "done" && isOwnEnd(e.value) ? e.value : e) as OwnEnded<Got>;
        // What it holds stays what the step has, as a stopped attempt's does.
        const had = progress.get(stepId(step));
        return Effect.andThen(
          Effect.sync(() =>
            told._tag === "reprobe" || told._tag === "stopped" ? forget(fetchData) : undefined,
          ),
          closing(step, () =>
            Effect.suspend(() => {
              if (had !== undefined && isOwnEnd(told)) progress.set(stepId(step), had);
              const stuck = stuckOn(told);
              const got = met !== undefined && "fetched" in met ? met.fetched : undefined;
              return onEnd_(
                wakesOnRefusal({
                  ...told,
                  ...(lost === undefined ? {} : { lost }),
                  ...(stuck === undefined ? {} : { stuck }),
                  ...(got === undefined || told._tag === "done" ? {} : { got }),
                }),
              );
            }),
          )(e),
        );
      };
      // What ended this attempt at one of its formats (`OwnEnded`'s `stuck`).
      let met: DownloaderError | undefined;
      const stuckOn = (told: OwnEnded<Got>) => {
        if (met === undefined || met._tag !== "engine_error" || ofDrive(met)) return undefined;
        const { class: cls, format } = met;
        if (cls._tag === "backoff" && cls.noAnswer === true) return undefined;
        if (told._tag === "failed")
          return folderFailures.has(told.failure.code) ? undefined : format;
        if (told._tag !== "hold") return undefined;
        const { code, params } = told.hold;
        // Any other hold is the folder's, the site's or a sign-in's.
        const over =
          (cls._tag === "reprobe" && code === "backoff") ||
          (code === "failing" &&
            (cls._tag === "reprobe" ||
              ((params as { readonly times?: number }).times ?? 0) >= STUCK_AFTER));
        return over ? format : undefined;
      };
      // Why a finished fetch's drive lost what it wrote, once it did.
      let lost: string | undefined;
      // Whether bytes of the file came with this fetch.
      let came = false;
      let begunAgain = false;
      let bySite: "another" | "cannot" | undefined;
      const first = (r: ProbeReport): ProbeReport =>
        own === undefined
          ? r
          : {
              ...r,
              beganAgain: (why) =>
                Effect.sync(() => {
                  came = false;
                  begunAgain = true;
                  bySite = why;
                }),
              progress: (p) =>
                came || (p.done ?? 0) === 0
                  ? r.progress(p)
                  : Effect.andThen(
                      Effect.suspend(() => {
                        came = true;
                        return own.came(begunAgain, bySite);
                      }),
                      r.progress(p),
                    ),
            };
      // Asks the link of a file about to begin again, whose kept bytes go then.
      const holds = holdsIn(host.files, folder);
      const askedFirst = (inst: Instance, run: Run, report: ProbeReport) =>
        Effect.gen(function* () {
          const p = yield* inst.probe({ link: fetchData.asked ?? fetchData.link, run, report });
          if (p._tag === "unchanged" || p.probed.offer.file === undefined)
            return yield* Effect.fail(linkRefused);
          const { data } = p.probed;
          const kept = picks.filter((x): x is Pick => "format" in x);
          const is =
            inst.continues === undefined
              ? "cannot"
              : // Never unchecked, though it may be the download's own link: it
                // begins again since what is here is known, or was said, not to
                // be this file's.
                yield* inst.continues({ data, picks: kept, folder, newLink: true, holds, run });
          // With nothing kept, whatever comes is begun again.
          return { data, fresh: is !== "yes" || (own !== undefined && !(yield* own.kept)) };
        }).pipe(
          // What ends a look-up as the link's end does so here.
          Effect.mapError((e) => (ownEndOf(e, true)?._tag === "stopped" ? linkRefused : e)),
        );
      // A file nobody is asked about, as a list's entry, begins again by itself.
      const beganAgain = <R>(
        fetch: (fresh: boolean) => Effect.Effect<Got, DownloaderError, R>,
      ): Effect.Effect<Got, DownloaderError, R> =>
        own !== undefined
          ? fetch(own.fresh)
          : Effect.catch(fetch(false), (e) =>
              e._tag === "engine_error" && e.class._tag === "start_over"
                ? fetch(true)
                : Effect.fail(e),
            );
      const ownEnds = <R>(
        fetch: Effect.Effect<Got, DownloaderError, R>,
      ): Effect.Effect<Got | OwnEnd, DownloaderError, R> =>
        own === undefined
          ? fetch
          : Effect.flatMap(own.kept, (kept) =>
              Effect.catch(fetch, (e): Effect.Effect<OwnEnd, DownloaderError> => {
                const x = kept || came ? ownEndOf(e, false) : undefined;
                return x === undefined ? Effect.fail(e) : Effect.succeed(x);
              }),
            );
      // Its files are in the work folder; the one a person knows holds that.
      const drive = host.driveWait(folder, path.dirname(folder), (hold) => {
        if (hold === undefined) driveWaits.delete(stepId(step));
        else driveWaits.set(stepId(step), hold);
        return onProgress(step);
      });
      const from =
        more.stale === true
          ? Effect.succeed(readerOf(fetchData))
          : Effect.gen(function* () {
              const d = yield* freshFor(fetchData);
              // An extra goes out with what its download's own look-up brings.
              const kept =
                d !== undefined &&
                more.role !== "extra" &&
                (yield* keptByBotCheck(
                  step,
                  site,
                  fetchData,
                  tryAt,
                  more.list ?? Effect.succeed(undefined),
                ));
              return kept ? undefined : d;
            });
      return Effect.flatMap(from, (downloader) =>
        downloader !== undefined
          ? Effect.flatMap(fetchWho(step, site, fetchData), (who) =>
              start<Got | OwnEnd>(
                step,
                site,
                runnerOf(
                  downloader,
                  "fetch",
                  (inst, run, r, _route, identity, _credential, offSite) => {
                    let through = false;
                    return Effect.ensuring(
                      Effect.sync(() => (through = true)).pipe(Effect.andThen(drive.over)),
                    )(
                      ownEnds(
                        fetchInto(
                          {
                            files: host.files,
                            folder,
                            // Apart by what is fetched alone, so Start now or a
                            // later turn finds the same note.
                            name: step.kind,
                            marks: path.join(dataFolder, "failed-writes"),
                            leaves: downloader.leaves({
                              data: fetchData.data,
                              picks,
                              connections: run.connections ?? 1,
                            }),
                            unsafe: (e, finished) => {
                              lost = finished === true ? String(e) : undefined;
                              return unsafe(e);
                            },
                            atSite: failedAtSite,
                            fetched: Effect.andThen(offSite, drive.begin),
                            waiting: (wait) =>
                              drive.begin.pipe(Effect.andThen(wait), Effect.ensuring(drive.over)),
                            settled: onKey(savedKey(folder)),
                            wrote: (files) => files,
                            cutBack: (bytes) =>
                              Effect.sync(() => {
                                if (!through) cutBack.set(stepId(step), bytes);
                              }),
                          },
                          beganAgain((fresh) =>
                            Effect.scoped(
                              Effect.gen(function* () {
                                const now_ =
                                  own?.fresh === true
                                    ? yield* askedFirst(inst, run, r)
                                    : { data: fetchData.data, fresh };
                                begunAgain = now_.fresh;
                                // Only as the site is asked: a run may end on a file that an
                                // earlier one's save left whole, which came as that run asked.
                                if (more.role !== "extra" && step.playing !== true)
                                  fetchedAs.set(step.task, identity._tag);
                                met = undefined;
                                return yield* inst
                                  .fetch({
                                    data: now_.data,
                                    picks,
                                    folder,
                                    ...(more.range === undefined ? {} : { range: more.range }),
                                    ...(now_.fresh ? { fresh: true as const } : {}),
                                    ...(more.role === "extra" ? {} : { holds }),
                                    run,
                                    ending: Effect.never,
                                    report: first(r),
                                  })
                                  .pipe(Effect.tapError((e) => Effect.sync(() => void (met = e))));
                              }),
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
                more.request ?? "fetch",
                ended,
                {
                  extra,
                  tryAt,
                  folder,
                  who,
                  link: fetchData.link,
                  ...(more.role === undefined ? {} : { role: more.role }),
                  ...(more.speedLimit === undefined ? {} : { speedLimit: more.speedLimit }),
                },
              ),
            )
          : Effect.as(ended({ _tag: "reprobe" }), { _tag: "ended" } as const),
      ).pipe(Effect.map(wakesOnRefusal));
    },

    // Plays an item: the picked formats' indexes and reads, from the probe's
    // data, handed to `ready` once the downloader has them, and kept
    // readable until the step is stopped (`stop`) or the run's scope ends.
    // The step takes no slot and is outside the speed limit; its holds and
    // failures end it as a fetch's would, through `onEnd`.  `step` names
    // the playback (`on`), apart from the task's own fetch.
    play: (
      step: StepRef,
      site: string,
      fetchData: FetchData,
      picks: ReadonlyArray<Pick>,
      ready: (ps: ReadonlyArray<Playable>) => Effect.Effect<void>,
      onEnd: (e: SiteEnded<never>) => Effect.Effect<void>,
    ) =>
      Effect.flatMap(freshFor(fetchData), (downloader) =>
        downloader !== undefined
          ? Effect.flatMap(fetchWho(step, site, fetchData), (who) =>
              start<never>(
                step,
                site,
                runnerOf(downloader, "probe", (inst, run) =>
                  inst.play === undefined
                    ? Effect.fail<DownloaderError>({
                        _tag: "engine_error",
                        code: "play_unsupported",
                        class: { _tag: "downloader", why: "nothing" },
                      })
                    : Effect.flatMap(inst.play({ data: fetchData.data, picks, run }), (ps) =>
                        Effect.andThen(ready(ps), Effect.never),
                      ),
                ),
                "fetch",
                (e) => onEnd(wakesOnRefusal(e)),
                { extra: 0, tryAt: undefined, who, link: fetchData.link, noSlot: true },
              ),
            )
          : Effect.as(onEnd({ _tag: "reprobe" } as SiteEnded<never>), { _tag: "ended" } as const),
      ).pipe(Effect.map(wakesOnRefusal)),

    // SponsorBlock's segments for a video of `item`'s site (`sponsorBlock`),
    // those timed on another cut of it dropped where its `duration` (ms) is
    // known; anonymous, on the route, in a probe slot, under SponsorBlock's own key
    // and pacing.  An outage (its cooldown, a backoff) holds the step for
    // up to `SEGMENTS_WAIT` from the first, then the step ends with none,
    // `unreachable`, so the video is delivered uncut.  A site
    // SponsorBlock doesn't cover ends with none at once.  A manifest that
    // refuses SponsorBlock's address ends it `site_refused`, nothing sent.
    segments: (
      step: StepRef,
      item: { readonly site: string; readonly id: string; readonly duration?: number },
      categories: ReadonlyArray<string>,
      onEnd: (e: SiteEnded<Segments>) => Effect.Effect<void>,
      extra = 0,
      tryAt?: Micros,
    ): Effect.Effect<Started> =>
      Effect.suspend(() => {
        const base = sponsorBlockOf(item.site);
        if (base === undefined)
          return Effect.as(
            Effect.andThen(
              Effect.sync(() => outages.delete(stepId(step))),
              closing(step, onEnd)({ _tag: "done", value: { segments: [] } }),
            ),
            { _tag: "ended" } as const,
          );
        return fromService<Segments>(step, onEnd, {
          base,
          runner: sponsorBlock(base, item.id, categories, item.duration),
          request: "segments",
          wait: SEGMENTS_WAIT,
          without: { segments: [], none: "unreachable" },
          extra,
          tryAt,
        });
      }),

    // The words of a song of `site`, looked up at lrclib.net, or at the
    // fixture site for its songs: `song` says what to ask by, read once the
    // look-up has its turn, and `undefined` from it, or a song nothing can be
    // asked by, ends `unasked` with nothing sent.  Anonymous, on the route, in
    // a probe slot, under lrclib.net's own key and pacing.  An outage holds
    // the step for up to `LYRICS_WAIT` from the first, or `SEGMENTS_WAIT` when
    // `patient`, as where no download waits on it; then it ends `unreachable`.
    // A manifest that refuses lrclib.net ends it `site_refused`, nothing sent.
    lyrics: (
      step: StepRef,
      site: string,
      song: Effect.Effect<Song | undefined>,
      patient: boolean,
      onEnd: (e: SiteEnded<Lyrics>) => Effect.Effect<void>,
      extra = 0,
      tryAt?: Micros,
    ): Effect.Effect<Started> =>
      Effect.suspend(() => {
        const base = lyricsOf(site);
        return fromService<Lyrics>(step, onEnd, {
          base,
          runner: lrclib(base, song),
          request: "lyrics",
          wait: patient ? SEGMENTS_WAIT : LYRICS_WAIT,
          without: { state: "unreachable" },
          extra,
          tryAt,
        });
      }),
    // The words of a song the song's own site serves: `fetch` gets their file
    // (this object's own) from the look-up's data, however old, given up on as
    // `lyrics` is, and then ends with none.  So does one its site refuses, never
    // `reprobe`: looking the whole song up again could fail a download that is
    // well.
    lyricsServed: (
      step: StepRef,
      onEnd: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      fetch: (
        onEnd: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      ) => Effect.Effect<Started>,
    ): Effect.Effect<Started> =>
      upTo<OwnEnded<ReadonlyArray<Fetched>>>(
        step,
        LYRICS_WAIT,
        { _tag: "done", value: [] },
        (e) => onEnd(e._tag === "reprobe" ? { _tag: "done", value: [] } : e),
        fetch,
      ),
    // Whether the manifest refuses lrclib.net now, as it is asked for songs of
    // `site`: no look-up would be sent.
    lyricsRefused: (site: string): boolean => {
      const base = lyricsOf(site);
      const known = lyricsRefusals.get(base) ?? refused(base);
      lyricsRefusals.set(base, known);
      return known;
    },

    // Stops a running step; its end is never reported, so its owner decides.
    // A segments step offered again after a stop waits out an outage afresh.
    stop: (step: StepRef) =>
      Effect.andThen(
        FiberMap.remove(fibers, stepId(step)),
        Effect.andThen(
          Effect.gen(function* () {
            outages.delete(stepId(step));
            // Stopped in the middle of its try, it gives the turn up.
            const t = trying.get(stepId(step));
            if (t !== undefined) yield* tryEnded(stepId(step), t, "other");
            yield* accountTries.left((s) => s === stepId(step));
          }),
          // A playback's step stopped is over: nothing resumes its retries.
          step.playing === true ? forgetRetries(step) : Effect.void,
        ),
      ),
    // Whether the downloader that made the data can play it.
    plays: (fetchData: FetchData) =>
      engines.find((x) => x.id === fetchData.downloader)?.plays === true,
    // The item's fresh offers go, under every key, so its next probe asks
    // the site: what a playback does when the site refused its data as stale.
    forget: (fetchData: FetchData) => Effect.sync(() => forget(fetchData)),
    /**
     * The person said yes to the task's Try now of `tryAt` going out as the
     * account they have now at each of `at`, though that site is closed to it:
     * called before its steps are offered.  It counts for no other account, nor
     * at another site, and a later Try now, or the task started over, needs a
     * yes of its own.
     */
    tryAsAccount: (
      { task, epoch }: { readonly task: string; readonly epoch: number },
      tryAt: Micros,
      at: ReadonlyArray<string>,
    ): Effect.Effect<void> =>
      Effect.map(
        Effect.forEach(at, (site) =>
          Effect.map(accountAt(site, "signed_in"), (as) => [site, as] as const),
        ),
        (its) => void asAccount.set(task, { epoch, tryAt, at: new Map(its) }),
      ),
    // The step's progress: its running attempt's, else, without a speed,
    // its last attempt's until the step or its task ends.
    // As the step had it at most: an attempt that goes on from earlier
    // than the step had, as HLS from its last whole piece, shows the
    // step's bytes until it passes them, since nothing was lost; Tasks
    // forgets them for other picks (`forgetRun`).
    progressOf: (step: StepRef) => {
      const p = progress.get(stepId(step));
      const most = shownMost.get(stepId(step));
      return p !== undefined &&
        most !== undefined &&
        most.unit === p.unit &&
        most.done > (p.done ?? 0)
        ? { ...p, done: most.done }
        : p;
    },
    // Since when the step's probe, running now, has been quiet, silent past
    // its spacing and its announced waits (`ceilinged`), and its site.
    quietOf: (step: StepRef) => quietSteps.get(stepId(step)),
    // The bytes a fetch's downloader last said, while it runs and once it
    // ended (see `sized`): `estimate` while they are its own estimate.
    sizeOf: (step: StepRef) => sized.get(stepId(step)),
    // A downloader's total, and the bytes it last had, cover the picks one
    // run fetched: Tasks forgets them when the next run fetches others,
    // until that run's first line.
    forgetRun: (step: StepRef) => {
      sized.delete(stepId(step));
      progress.delete(stepId(step));
      shownMost.delete(stepId(step));
    },
    // The step's attempt, running or last ended since the daemon started.
    attemptOf: (step: StepRef) => attempts.get(stepId(step)),
    // The hold the step tries again to get past, while it does.
    // Of one whose fetch is over, the wait for its drive to take the file.
    againOf: (step: StepRef) => driveWaits.get(stepId(step)) ?? trying.get(stepId(step))?.hold,
    // Forgets what sites' accounts answered, and a person's own limits of them.
    forgetAccounts: Effect.all([accountTries.forget, gates.forgetAccountLimits, accounts.forget], {
      discard: true,
    }),
    /**
     * What holds a line of downloads (`Hold.line`) now: undefined where its
     * first may go.  `shut`: its site is closed to them, which nothing else
     * that holds one of them outlasts.
     */
    standing: (line: string): { readonly hold: Hold | undefined; readonly shut: boolean } => {
      const { of, now } = gates.standing(line);
      return {
        hold: now === undefined ? undefined : lineHold(line, of, now),
        shut: now?._tag === "closed" || now?._tag === "trying",
      };
    },
    /** `tool` has another version: what refused an older one may let it in. */
    toolReplaced: (tool: ToolName): Effect.Effect<void> =>
      Effect.flatMap(
        versionsNow(engines.flatMap((d) => (mainTool(d) === tool ? [d.id] : []))),
        gates.newerTools,
      ),
    siteOfLine: (line: string) => gates.standing(line).of.site,
    /** Whom and what for a line waits, as contract `Hold.line` says it. */
    lineOf: (line: string) => {
      const { kind, as } = gates.standing(line).of;
      return { kind, account: as };
    },
    /** The sites a rule names. */
    known: deps.rules.known,
    /** The sites with something closed, under way or waiting. */
    gates: (): ReadonlyArray<string> => [
      ...new Set([
        ...gates.sites(),
        ...[...new Set(deps.inLines().map((w) => w.line))].map(
          (line) => gates.standing(line).of.site,
        ),
      ]),
    ],
    /** What a site answered lately (`SiteGates.history`), on which connection as a record says it. */
    history: (site: string, most: number, before?: number) =>
      Effect.map(gates.history(site, most, before), (rows) =>
        rows.map(({ route, ...r }) => ({
          ...r,
          route: route === "direct" ? ("direct" as const) : ("proxy" as const),
        })),
      ),
    /** A site's gate as its record says it (contract `GateRecord`). */
    gate: (site: string) =>
      Effect.gen(function* () {
        const current = routeKey(yield* settings.routeTo(homeOf(site)).pipe(Effect.orDie));
        const signedIn = yield* signIns.lastSeen(site);
        const {
          total,
          closed,
          accounts: named,
          lines,
        } = gates.view(
          { site, route: current },
          signedIn === undefined ? undefined : yield* accounts.idOf(signedIn),
        );
        const waiting = new Map<string, { n: number; readonly next: string }>();
        const here = new Set(lines.map((l) => l.key));
        const queued = new Set<string>();
        for (const { step, line } of deps.inLines()) {
          if (!here.has(line)) continue;
          queued.add(step.task);
          const had = waiting.get(line);
          if (had === undefined) waiting.set(line, { n: 1, next: step.task });
          else had.n++;
        }
        const shut = (c: (typeof closed)[number]) => ({
          why: c.why,
          since: rfc3339(c.since),
          until: rfc3339(c.until),
          named: c.named,
          ...(c.tries === undefined ? {} : { tries: c.tries }),
        });
        // Those who wait for the same but for how they go past the cap or after
        // whom are one line to a person, held as the one with the most is.
        const shown = new Map<
          string,
          { line: string; of: LineOf; most: number; waiting: number; next: string }
        >();
        for (const [line, { n, next }] of waiting) {
          const l = lines.find((x) => x.key === line)!;
          if (l.kind === "play") continue;
          const key = JSON.stringify([l.route, l.kind, l.as]);
          const had = shown.get(key);
          // `waiting` has the line of the next to go first.
          if (had === undefined) shown.set(key, { line, of: l, most: n, waiting: n, next });
          else {
            had.waiting += n;
            if (n > had.most) [had.line, had.most] = [line, n];
          }
        }
        const routes = new Set([
          current,
          ...closed.map((c) => c.route),
          ...[...shown.values()].map((l) => l.of.route),
        ]);
        return {
          waiting: [...shown.values()].reduce((n, l) => n + l.waiting, 0),
          ...total,
          inLine: { count: queued.size, first: [...queued].slice(0, IN_LINE_SHOWN) },
          ...(pacingOf(site).shared === true ? { shared: true as const } : {}),
          accounts: named,
          connections: [...routes].map((route) => {
            const here = closed.filter((c) => c.route === route);
            const all = here.find((c) => c.account === undefined && !c.extras);
            const extras = here.find((c) => c.extras);
            return {
              // Never the route itself: a proxy's holds its password.
              route: route === "direct" ? ("direct" as const) : ("proxy" as const),
              current: route === current,
              ...(all === undefined ? {} : { closed: shut(all) }),
              closedAccounts: here.flatMap((c) =>
                c.account === undefined || c.extras
                  ? []
                  : [
                      {
                        account: c.account,
                        ...(c.engine === undefined ? {} : { downloader: c.engine }),
                        closed: shut(c),
                      },
                    ],
              ),
              ...(extras === undefined ? {} : { extrasClosed: shut(extras) }),
              lines: [...shown.values()]
                .filter((l) => l.of.route === route)
                .map((l) => {
                  const { now: held } = gates.standing(l.line);
                  return {
                    kind: l.of.kind as Exclude<LineOf["kind"], "play">,
                    account: l.of.as,
                    waiting: l.waiting,
                    next: l.next,
                    ...(held === undefined
                      ? {}
                      : {
                          held: {
                            by: held._tag,
                            since: rfc3339(held.since),
                            ...("until" in held ? { until: rfc3339(held.until) } : {}),
                          },
                        }),
                  };
                }),
            };
          }),
        };
      }),
    /** The same for one more that waits in it from here on, so its key wakes for it. */
    joinLine: (line: string): Effect.Effect<Hold | undefined> =>
      Effect.map(gates.join(line), (w) => (w === undefined ? undefined : inLine(w))),
    taskRemoved: (task: string) =>
      Effect.andThen(
        Effect.sync(() => void fetchedAs.delete(task)),
        Effect.andThen(accountTries.removed(task), gates.taskRemoved(task)),
      ),
    // Whether other downloads wait for how this step's try ends: one that
    // leaves its line stops, so the next has its turn.
    othersWaitOn: (step: StepRef) =>
      trying.get(stepId(step))?.key !== undefined || accountTries.tries(stepId(step)),
    // Whether the step's running attempt went out past the slots and the
    // cap, as Start now's and the question lane's do: it holds no slot.
    runsPast: (step: StepRef) => runningPast.has(stepId(step)),
    // Moves the step's attempt that runs past the slots and the cap into
    // its turn, under the cap and into a slot, while both have room, a
    // request someone waits on into a slot alone while it may stay past the
    // cap as such: true once it runs in its turn, false when it still
    // runs past them.
    intoTurn: (step: StepRef) =>
      Effect.gen(function* () {
        const id = stepId(step);
        const r = runningPast.get(id);
        // Between two attempts of its run, or in its turn already: its next
        // attempts go in its turn.
        if (r === undefined) {
          if (Option.isSome(FiberMap.getUnsafe(fibers, id))) sentBack.add(id);
          return true;
        }
        if ((yield* r.pass.backInLine(r.intoSlot)) !== true) return false;
        runningPast.delete(id);
        sentBack.add(id);
        return true;
      }),
    // The turns the step's probe's ladder had, as its attempt, kept with it.
    // The user set, changed or unset their own key for a site: the shared
    // key's spent allowances are over, and every step held on one goes on.
    siteKeyChanged: (site: string) =>
      Effect.gen(function* () {
        const gone = [...spentAllowances.keys()].filter((k) => k.split("\0")[0] === site);
        for (const k of gone) spentAllowances.delete(k);
        yield* sql`DELETE FROM sites_cooldowns WHERE site = ${site} AND downloader IS NOT NULL`.pipe(
          Effect.orDie,
        );
        for (const k of new Set(gone.map((x) => x.split("\0")[2]!)))
          yield* onKey(allowanceWakeKey(site, k));
      }),
    // The version downloader `engine` runs now, where it runs a tool: what a
    // download it kept failing is tried again by.
    versionOf: (engine: string) => {
      const tool = toolOf(engine);
      return tool === undefined ? Effect.succeed(undefined) : host.versionSetUp(tool);
    },
    triedOf: (step: StepRef) => wireTried(trails.get(stepId(step))?.turns ?? []),
    // Call when a task ends, done, failed or cancelled, or goes: its steps'
    // saved retries, and what they go on from (an offer handed off, the
    // link its own led to), go at once, since no step of its epoch is offered again
    // (a restart starts a new epoch), where a paused task keeps them.
    taskEnded: (task: string) =>
      Effect.andThen(
        Effect.gen(function* () {
          // One that goes in the middle of its try gives the turn up.
          for (const [id, t] of trying)
            if (id.startsWith(`${task}.`)) yield* tryEnded(id, t, "other");
          yield* accountTries.left((s) => s.startsWith(`${task}.`));
          tries.taskEnded(task);
          asAccount.delete(task);
          yield* dropPaces(task);
          for (const map of [
            handing,
            followed,
            accountChecks,
            silent,
            sized,
            versions,
            betterKept,
            reached,
            progress,
            backToSignedOut,
            shownMost,
            videosAt,
          ])
            for (const id of map.keys()) if (id.startsWith(`${task}.`)) map.delete(id);
        }),
        Effect.andThen(
          sql`DELETE FROM sites_retries WHERE task = ${task}`,
          sql`DELETE FROM sites_identities WHERE task = ${task}
            AND json_extract(why, '$.wait.held') = 1`,
        ).pipe(Effect.orDie, Effect.asVoid),
      ),
    // An entry whose probe, a step of task `from`, ended waiting is now task
    // `to`'s item: what the wait kept goes with it, so it doesn't try again
    // as if it never had, nor ask signed out again a site that refused it so.
    // What the site's account answered it goes along, however its probe ended.
    itemMoves: (from: string, to: string, epoch: number, item: ItemKey) =>
      sql`UPDATE sites_identities SET task = ${to}, epoch = ${epoch}
        WHERE task = ${from} AND item = ${JSON.stringify([item.site, item.id])}
          AND (json_extract(why, '$.wait.held') = 1
            OR json_type(why, '$.bare') = 'object')`.pipe(
        Effect.orDie,
        Effect.andThen(
          accountTries.moves({ task: from, item: JSON.stringify([item.site, item.id]) }, to),
        ),
        // A turn its look-up held as the list's is given up, to be taken again.
        Effect.andThen(accountTries.left((s) => s.startsWith(`${from}.`) && !isRunning(s))),
      ),
    // Get it signed in: the task's steps for `item` go out signed in from
    // `epoch` on, once, whether or not the site has a sign-in yet (without
    // one, the step waits for it).
    goSignedIn: (task: string, epoch: number, item: ItemKey) =>
      Effect.flatMap(now, (at) =>
        keepWho(
          { task, epoch, kind: "probe" },
          JSON.stringify([item.site, item.id]),
          "signed_in",
          at,
          {
            why: "chosen",
            tried: [],
          },
        ),
      ),
    // Stops every running step, reporting no end, and starts no new one: a
    // drain, after which each resumes from what it wrote at the next start.
    drain: Effect.suspend(() => {
      draining = true;
      // What a download stopped before left has as long as a running one's.
      return Effect.all([FiberMap.clear(fibers), settleAll], {
        concurrency: "unbounded",
        discard: true,
      });
    }),
    // Whether the drive still takes what a stopped fetch left in this work
    // folder: its next fetch has nothing else to do, and `savedKey` wakes it.
    savingIn: (folder: string) => isSettling({ files: host.files, folder, name: "fetch" }),
    // The same of a work folder of this name, wherever it is and whichever of its
    // fetches left it, without asking a drive, which may give no answer now.
    savesIn: (name: string) => settlesIn(name),
    // The own speed limit of these tasks' downloads may be another now.  Never
    // waits: each reads it anew by itself.
    speedLimitsChanged: (tasks: ReadonlySet<string>) =>
      Effect.sync(() => {
        for (const [id, l] of limited) if (tasks.has(taskOfStepId(id))) l.changed.openUnsafe();
      }),
    // Whether a running fetch goes on at the speed limit it began with, since
    // what fetches it can't follow another.
    limitedLater: (step: StepRef): boolean => limited.get(stepId(step))?.later === true,
    running: (step: StepRef) => isRunning(stepId(step)),
    // The tasks with a step running.
    runningTasks: (): ReadonlyArray<string> =>
      [...fibers].flatMap(([id, f]) => (reported.has(f) ? [] : [taskOfStepId(id)])),
    // What a result of an item of `itemSite` that `step`'s task fetched from
    // `fetchData` was made by: its downloader, and the identity the fetch
    // went out as, which its look-up's may differ from (`fetchWho`), or
    // would by now for a fetch an earlier run of the core made.
    madeBy: (step: StepRef, itemSite: string, fetchData: FetchData) =>
      Effect.gen(function* () {
        const identity =
          fetchedAs.get(step.task) ??
          (yield* fetchWho(step, fetchSite(itemSite, fetchData), fetchData)).identity;
        return { engine: fetchData.downloader, identity };
      }),
    // Those of `names`, the files in a work folder, that hold what a fetch of
    // these picks from `fetchData` would go on from.
    goesOnFrom: (
      fetchData: FetchData,
      picks: ReadonlyArray<Pick>,
      names: ReadonlyArray<string>,
    ): ReadonlyArray<string> =>
      (readerOf(fetchData)?.leaves({ data: fetchData.data, picks, connections: 1 })(names) ?? [])
        .filter((l) => l.state !== "note")
        .map((l) => l.file),
    slotKey: slotKey("network"),
    // Whether the manifest in force refuses `link`: a site Arroxy doesn't
    // download from (see `refused`).
    refuses: refused,
    // Asks a site now whether the sign-in Explore gave it still stands: no
    // once the site says it signed it out, which every client then shows
    // (`expire`); yes where the site has no such question, reads another
    // source or doesn't answer in `STANDS_LIMIT`.
    signInStands: (site: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const st = yield* signIns.credential(site);
        const url = signInRuleOf(site)?.stillSignedIn?.url;
        if (st._tag !== "signed_in" || st.credential.source !== "explore" || url === undefined)
          return true;
        const answer = yield* stillSignedIn(site, st.credential).pipe(
          Effect.timeoutOption(STANDS_LIMIT),
        );
        if (Option.getOrUndefined(answer) !== false) return true;
        yield* signedOutBySite(st.credential);
        return false;
      }),
    // Whether the site would give only a preview of an item its list of
    // `kind` shows at `length` (ms): never where it has a working sign-in,
    // whose account may get the whole of it.
    previewOnly: (site: string, kind: string | undefined, length: number | undefined) =>
      deps.rules.listsPreview(site, kind, length)
        ? Effect.map(signIns.signedIn(site), (signedIn) => !signedIn)
        : Effect.succeed(false),
    // The rules this core goes by (`siteRules`).
    rules: deps.rules,
    // An input's link as an add and a plan read it: `recognize`'s answer,
    // except that a link at a refused site is `ignored`, `site_refused`, and
    // so is one of a music service nobody can download from, `copy_protected`.
    asInput: (link: string): Recognized => {
      const r = recognize(link);
      const service = protectedService(r._tag === "link" ? r.cleaned : link);
      if (service !== undefined)
        return { _tag: "ignored", code: "copy_protected", params: { service } };
      return r._tag === "link" && refused(r.cleaned)
        ? { _tag: "ignored", code: "site_refused", params: { site: r.site } }
        : r;
    },
    // Call when a newer manifest changes the sites it refuses: each running
    // attempt whose link it now refuses ends refused, its tool stopped, and
    // every step Sites holds is offered again, to meet its refusal.
    refusalsChanged: Effect.andThen(
      Effect.suspend(() => {
        lyricsRefusals.clear();
        return Effect.forEach(
          [...refusable.values()].filter((r) => refused(r.link)),
          (r) => Deferred.fail(r.refusedNow, refusal(r.link)),
          { discard: true },
        );
      }),
      Effect.andThen(
        onKey(REFUSALS_KEY),
        // Their links differ, so the first of a line doesn't answer for all.
        deps.offerLines(() => true),
      ),
    ),
    // Call when the route setting changes: wakes the steps held by a
    // cooldown or a backoff on the old route, which the new one isn't under.
    /** Call when the limits of all other sites change. */
    otherSitesChanged: useOtherSites,
    /** A person's own limits of a site, or of an account there (contract `gate`'s edit). */
    setLimits: gates.setLimits,
    ownLimits: gates.ownLimits,
    limitsWith: gates.limitsWith,
    limitsChanged: gates.limitsChanged,
    limitsSet: gates.limitsSet,
    /** Whether `account` is one of the site's that Arroxy knows. */
    knowsAccount: accounts.knows,
    routeChanged: Effect.andThen(
      Effect.andThen(
        onKey(ROUTE_KEY),
        // Each may wait in a line of the old route's.
        deps.offerLines(() => true),
      ),
      Effect.suspend(() => Effect.forEach(gates.sites(), deps.gateChanged, { discard: true })),
    ),
    // Call when a site's sign-in changes, or whether it is used (`use`), for
    // every site without one: those in line as an account that is no longer
    // the site's go on as they would now, and those a bot check keeps from
    // going signed out go on with one it has now.
    signInChanged: (site: string | undefined, use: boolean) =>
      Effect.andThen(
        site === undefined ? Effect.void : accounts.changed(site),
        Effect.gen(function* () {
          // Its gate names the account signed in as.
          if (site !== undefined) yield* deps.gateChanged(site);
          for (const on of gates.sites()) {
            const as = site === undefined || on === site ? yield* accountNow(on) : undefined;
            if (as !== undefined) yield* gates.accountCame(on, as);
          }
          const now_ = new Map<string, Account | undefined>();
          for (const line of new Set(deps.inLines().map((w) => w.line))) {
            const { site: on } = gates.standing(line).of;
            if ((site !== undefined && on !== site) || now_.has(on)) continue;
            now_.set(on, yield* accountNow(on));
          }
          yield* deps.offerLines((line) => {
            const { of, now: holds } = gates.standing(line);
            const { site: on, as } = of;
            if (!now_.has(on) || use) return now_.has(on);
            return as === signedOut
              ? now_.get(on) !== undefined && holds?._tag === "closed" && holds.why === "bot_check"
              : as !== now_.get(on);
          });
        }).pipe(Effect.forkIn(scope), Effect.asVoid),
      ),
    // An item's thumbnail for a client (see docs/adr/0011-every-request-on-the-users-route.md), from the cache or fetched
    // on the route; see `ThumbnailAnswer`.  The front's `get` of a
    // thumbnail ref.
    thumbnail,
    // Call with the picture links old Arroxy kept of its downloads:
    // `thumbnail` then fetches one when a client asks, and none before.
    noteOldThumbnails,
    // What a site shows at an address, read through the site's reader (see
    // `PageAnswer`).  The front's `get` of a site page ref, and `find` of its
    // rows with a page's token, at most `limit` of them, its titles in the
    // language `titles` (`titleLanguage`).
    page: pageOf,
    // A video's comments, read only when asked (see `CommentsAnswer`): the
    // front's `find` of a page's comments, at most `limit` of them.
    comments: commentsOf,
    // What a site's search box suggests (see `SuggestionsAnswer`): the
    // front's `get` of a search's suggestions.
    suggestions: suggestionsOf,
    // Following's feed: the newest videos of the channels a person follows,
    // from Sites' cache of each, refreshed within a budget (`feed.ts`).
    ...(() => {
      const feed = makeFeed({
        sql,
        now,
        page: (address, titles) => pageOf(address, titles),
        touched: deps.itemChanged ?? (() => Effect.void),
      });
      return { feed: feed.read, newestUpload: feed.newestOf };
    })(),
  };
});
export type Sites = Effect.Success<ReturnType<typeof makeSites>>;
