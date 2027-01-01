// The engine interface's values (ARCHITECTURE.md, Engines, "The engine
// interface is a package of its own"), which Sites and Media map to the
// contract's types.  A downloader and a processor share only how a run
// reports itself (each call is an effect that ends with its outcome or an
// error and reports progress and notices through a report it is given),
// the error code's shape and the `Spawner`, with no common supertype.

import { Context, type Effect, type Option, type Scope, type Sink, type Stream } from "effect";
import type { HttpClient } from "effect/http";

import type { NamedFile } from "./files.ts";

export type Json =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<Json>
  | { readonly [k: string]: Json };

// A value a call reads, such as this step's share of the speed limit, which
// `changes` says as it changes; one Sites fixes for the attempt never does: a
// settings change reaches the step's next attempt.
export interface Live<A> {
  readonly get: Effect.Effect<A>;
  readonly changes: Stream.Stream<A>;
}

// ---- Spawning (ARCHITECTURE.md, Subprocesses and files, "Engines spawn only
// through Host's spawner").  No PID: Host records it with the scope.
// Closing the scope stops the tree: on POSIX it asks first (SIGINT), so a
// tool can finish what it was writing, and kills it after the grace; on
// Windows it kills the tree at once.  An adapter never counts on the ask:
// a tool's output counts only when the tool itself reports success.

export interface Command {
  readonly tool: ToolRef;
  readonly file?: string; // which of the tool's files; its only one when absent
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  // Added to Host's fixed environment, never the daemon's own.
  readonly env?: { readonly [k: string]: string };
  // The run needs no program of the computer's, so a tool that asks for one
  // by its name, as yt-dlp's verbose start does, isn't to find what a person
  // installed.  A tool that is the user's own file finds it all the same: it
  // may need it to start.
  readonly needsNoPrograms?: true;
}
export interface Running {
  readonly stdin: Sink.Sink<void, string>; // lines, for a warm tool fed links
  readonly stdout: Stream.Stream<string>; // lines
  readonly stderr: Stream.Stream<string>;
  // Fails when the system started the tool and then refused a part of it.
  readonly exit: Effect.Effect<number, SpawnError>;
}
export interface SpawnError {
  readonly _tag: "spawn_error";
  readonly tool: string;
  readonly reason: string;
  // The system won't run the tool, whose file is there.
  readonly refused?: true;
}
export class Spawner extends Context.Service<
  Spawner,
  { readonly spawn: (c: Command) => Effect.Effect<Running, SpawnError, Scope.Scope> }
>()("arroxy/engine/Spawner") {}

export type ToolName =
  | "yt-dlp"
  | "gallery-dl"
  | "ffmpeg"
  | "aria2-next"
  | "bgutils"
  | "js-runtime"
  | "tinyasr"
  | "tinytranslate"
  | "vibe-server";
// A tool as `ensureTool` readied it: the newest listed version, which Sites
// passes in, so the engine only runs it.  `files` maps each of the tool's
// executables to its path (FFmpeg has `ffmpeg` and `ffprobe`); `env` is
// added to every process the engine spawns with it, such as the JS
// runtime's Node mode.
export interface ToolRef {
  readonly tool: ToolName;
  readonly version: string;
  readonly dir: string;
  readonly files: { readonly [file: string]: string };
  readonly env?: { readonly [k: string]: string };
}

// ---- How a call ends when it doesn't succeed.

// An engine's own code with its parameters.  The module that runs it maps
// the code to a contract code; an unmapped one becomes `engine_error`
// carrying `raw`.
export interface Coded {
  readonly code: string;
  readonly params?: { readonly [k: string]: Json };
}

// Who spoke and what they said: the site's own answer, relayed by the tool,
// or the downloader's own failure, which says nothing sure about the site.
// An adapter reports only that; what comes next is the resolver's, and only
// Sites reads a class (ARCHITECTURE.md, Failures, "An error's class stays
// inside the module").
export type DownloaderClass =
  // The site's own word, relayed by the tool, that it serves this only to
  // a signed-in account that may see it, such as YouTube's playability
  // reason.  Never a tool's guess, which is `refused`.
  | { readonly _tag: "wall"; readonly reason: WallReason }
  // The site asks the signed-in account to confirm it's a person, which
  // only its owner does, at the site, the sign-in still good.
  | { readonly _tag: "account_check" }
  // This downloader couldn't, for `why`, which says nothing sure about the
  // item, even where the site answered (`answered`): another downloader, or
  // the other identity, may still read it.
  | {
      readonly _tag: "downloader";
      readonly why: Exclude<DownloaderWhy, "allowance" | "turned_away">;
    }
  // `bot`: the site asked to confirm the visitor isn't a bot.  `limit`: it
  // shows a network only so much without an account, as Facebook does, which
  // then answers with its sign-in page for a while.
  | {
      readonly _tag: "downloader";
      readonly why: "turned_away";
      readonly bot?: true;
      readonly limit?: true;
    }
  // Its own key's allowance, shared by everyone who uses the tool, is
  // spent until `until` (RFC 3339), never the site's limit on the user.
  | { readonly _tag: "downloader"; readonly why: "allowance"; readonly until?: string }
  // The site's answer that nothing Arroxy can try changes, as DRM, a
  // country block or a live stream.  Never an error its adapter has no rule
  // for, which is `downloader`: `answered` where the tool gave up on what the
  // site said, `unreadable` where it broke.
  | { readonly _tag: "final" }
  | { readonly _tag: "reprobe" } // the offer's data went stale
  // The folder holds bytes the fetch may not go on from, which it keeps:
  // the error's code says why, `another_file`, `cannot_continue` or `not_noted`.
  | { readonly _tag: "start_over" }
  // Try again later, after `after` ms when given.  `noAnswer`: the request
  // got no answer at all (the name didn't resolve, nothing listened, the
  // connection timed out or was cut), as when this computer is offline or
  // its network blocks the site, never a site's own answer such as a 503.
  // `unresolved`, only with `noAnswer`: the name didn't resolve, `host` when
  // the tool named it; a host that doesn't exist, or a computer whose
  // network is away, which only Sites, asking the name servers, tells apart.
  | {
      readonly _tag: "backoff";
      readonly after?: number;
      readonly noAnswer?: true;
      readonly unresolved?: { readonly host?: string };
    }
  | {
      readonly _tag: "cooldown";
      readonly after?: number; // ms
      // The limit's grain: the site on the route, the account, or one kind
      // of request the adapter knows the site limits apart.
      readonly on: "site" | "account" | { readonly request: string };
      // The host that gave it, where the adapter knows: a page's look-up may
      // go on to another site's video.  Sites says whose limit it is.
      readonly host?: string;
      // The site refused this network rather than asking it to slow down,
      // as a 403 or 412 to its own page, or the tool's own "your IP may be
      // blocked": only the site letting up or another route gets past it, or,
      // where the site shows the item only signed in, a sign-in.  Held as
      // any cooldown is, worded as a block.
      readonly blocked?: true;
      // Only with `blocked`: what it refused is a link that names a file and
      // that no reader made for its site reads, so the refusal may be that
      // link's alone, as an expired share link's.  Sites tells which, by the
      // site's answers to other links.
      readonly oneFile?: true;
    }
  // A premiere, an item the site serves later; `liveRecording`: an ended live
  // stream whose recording the site is still making.
  | { readonly _tag: "not_yet"; readonly at?: string; readonly liveRecording?: true };
// What the site said it serves only to some signed-in accounts: anyone
// signed in, one old enough, its members, those who pay the site for more,
// the accounts its owner lets in; `preview`, it gave only a short piece of
// the item, the whole being for those who pay.
export type WallReason = "sign_in" | "age" | "members" | "premium" | "private" | "preview";
// Why a downloader couldn't, as its adapter tells it, or Sites for a
// ceiling it stopped the probe at:
// - `no_reader`: it doesn't read this link, and no request went out;
// - `refused`: refused with no reason the site gave, as a bare 401 or 403,
//   a redirect to a sign-in page or a tool's "log in" on a guess;
// - `bot_check`: a challenge refusing the client, not the account, as
//   Cloudflare's, which a sign-in passes only with the user agent it came
//   with;
// - `turned_away`: the site turned this connection away, not the account,
//   as YouTube's "confirm you're not a bot", which any sign-in passes,
//   whatever user agent it came with, or as YouTube refusing every request,
//   which none may;
// - `nothing`: it read the page and found nothing it can download;
// - `answered`: it understood the site, which gave no item, for a reason no
//   other answer stands for: the error's `said` holds the words, where it
//   gave some.  Never an error of a fetch that may be the drive's, which is
//   `unreadable`: Sites trusts what a fetch wrote before its site refused it;
// - `unreadable`: it broke, as on a reply it couldn't parse, or a crash, a
//   reader of its own it marks broken or a client rule of its own, which a
//   newer version may mend, its output kept as the error's `raw`;
// - `allowance`: its own key's allowance is spent;
// - `too_many`, `too_slow`: Sites stopped its probe at a ceiling.
export type DownloaderWhy =
  | "no_reader"
  | "refused"
  | "bot_check"
  | "turned_away"
  | "nothing"
  | "answered"
  | "unreadable"
  | "allowance"
  | "too_many"
  | "too_slow";
export type ProcessorClass =
  | { readonly _tag: "final" }
  | { readonly _tag: "backoff"; readonly after?: number }; // ms;

export interface EngineError<Class> extends Coded {
  readonly _tag: "engine_error";
  readonly class: Class;
  readonly raw?: string; // the tool's own output, for an error it doesn't recognize or a line the code alone loses
  // Where a site refused or turned a downloader away or answered with an
  // error, or the downloader couldn't read its page or get its data, the
  // site's or the tool's own words for it as a
  // person reads them: one line, without the tool's prefixes or its advice
  // about its own flags and tracker.  A site's text,
  // which the core bounds and rids of secrets before any client sees it.
  readonly said?: string;
}
// Removed at its site: an outcome, never a class, so no fallback tries it.
export interface Gone {
  readonly _tag: "gone";
  readonly part?: string; // one part gone, the rest still served
  // What the tool answered, where it tells a removed item from one asked
  // for by an id the tool doesn't know it by, as the ids a list held.
  readonly raw?: string;
  // The site said the item is there but private, which an account its owner
  // lets in still sees: Sites asks for one for a link a person added, never
  // for each entry of a list.
  readonly private?: true;
}
// `stoppedAt`: the link a probe's tool was reading when the site answered so,
// where the tool goes from the link asked to others by itself, as from a page
// to the video it shows, whose site is then the one that answered; for a
// preview, the item's own page.  Absent where the tool didn't say, or the
// link can't be asked for without its page.  `format`: of a fetch of several
// formats, the one whose download ended so, where the tool takes them in turn.
// `fetched`: the files a fetch got whole before it ended so; they stay, and the
// next fetch is asked for the others alone.
export type DownloaderError =
  | ((EngineError<DownloaderClass> | Gone) & {
      readonly stoppedAt?: string;
      readonly format?: string;
      readonly fetched?: ReadonlyArray<Fetched>;
    })
  | SpawnError;
export type ProcessorError = EngineError<ProcessorClass> | SpawnError;

// ---- What a downloader attempt goes out as (ARCHITECTURE.md, Engines,
// "Each downloader call gets its attempt").

// Stable, so warm instances and fresh offers compare by it.
export type Identity =
  | { readonly _tag: "anonymous" }
  | { readonly _tag: "signed_in"; readonly site: string };
export type Route = { readonly _tag: "direct" } | { readonly _tag: "proxy"; readonly url: string };
export type RouteKind = "direct" | "http_proxy" | "socks_proxy";

/** How many connections one file may come over now, at least one: fewer as others download there. */
export interface Several extends Live<number> {
  /** Its site refused them, which ended a run, and then served the same file over one. */
  readonly refused: Effect.Effect<void>;
}

// What one run uses: its sign-in's fresh copy, scoped to the site's hosts
// and deleted after the run, the tools and the limits in force.
export interface Run {
  readonly cookies?: { readonly file: string; readonly userAgent?: string };
  // The user's own key for the attempt's site, where its downloader takes
  // one instead of the key it shares: a secret, written to the run's own
  // config file and never to a command line, a log or a record.
  readonly siteKey?: { readonly site: string; readonly key: string };
  // The tools this call declared, readied.  The JS runtime's one file is `node`.
  readonly tools: { readonly [T in ToolName]?: ToolRef };
  // The downloader's own cache, kept across calls and tasks (such as
  // yt-dlp's player scripts); no task's state goes there.
  readonly cacheDir: string;
  // An empty folder for this call alone, deleted after it: a probe's cwd.
  readonly scratch: string;
  // Requests the engine makes itself, on the attempt's route as its identity.
  readonly http: HttpClient.HttpClient;
  readonly spacing: Live<number | undefined>; // ms between the tool's own requests
  readonly rate: Live<number | undefined>; // bytes/s: this step's share of the speed limit
  // Pieces of one file fetched at once, read once per attempt; absent, the
  // tool's own default.
  readonly connections?: number;
  // Absent, one file may come over one connection alone, by the setting, the
  // site's rule or the sign-in.
  readonly several?: Several;
  // The language the user wants titles in, by YouTube's code, for a list's
  // rows on a site that keeps a title in several; absent, as the site gives
  // them.  A download's own probe is never given it: a file keeps the title
  // its uploader wrote.
  readonly titleLanguage?: string;
  // The site proof its site demands for `binding` (a visitor's or an
  // account's id, or an item's), which Sites makes and records the attempt
  // sending: given only to a downloader that declares `siteProofs`, where
  // the site's rule demands one, and only for an identity the rule's minter
  // serves; absent, the tool runs as it does alone (ARCHITECTURE.md,
  // Engines, "The resolver inside Sites owns every fallback").  None is an answer,
  // never an error: the engine goes on without one, as its tool would
  // alone.
  readonly siteProof?: (binding: string) => Effect.Effect<Option.Option<string>>;
}

// ---- An offer in Arroxy's terms, as an adapter maps its tool's fields.
//
// Each format says which parts it carries (ARCHITECTURE.md, Library,
// "Parts are what the item holds").  Part ids are stable keys the
// library compares across downloaders and releases; build them with
// `partId` (media.ts), never by hand.

// `file`: a file that is none of the others, such as a disk image or an app,
// saved as it is.
export type PartKind = "picture" | "sound" | "image" | "document" | "file" | "subtitle";
export interface Part {
  readonly id: string;
  readonly kind: PartKind;
  // BCP 47, under its current code (`languageNow`), whichever the site
  // lists; absent when the site doesn't say.
  readonly language?: string;
  readonly original?: boolean; // the site marks this sound track original
  readonly siteDefault?: true; // the sound track the site plays first, when it says
  readonly title?: string;
  readonly size?: number;
  // Set on every subtitle part, and only there: whether the site made the
  // track by speech recognition rather than its uploader.
  readonly automatic?: boolean;
  // A subtitle track the site machine-translated from another one, which
  // Arroxy never takes; an adapter may leave such tracks out of the offer.
  readonly translated?: boolean;
  // A subtitle track its downloader knows is in the language the item is
  // spoken in, as only a downloader can say: what a transcript is made from.
  readonly inSpokenLanguage?: true;
  // A sound track the site dubbed by AI, or one describing the picture for
  // blind and low-vision listeners: labels clients show.
  readonly aiDubbed?: true;
  readonly audioDescription?: true;
}
// One encoding the site offers, carrying one or more parts.  Picture fields
// describe its picture stream, sound fields its sound stream; codecs are
// in Arroxy's vocabulary (media.ts).  A subtitle format carries its one
// subtitle part, and its `container` is the file type as served (`vtt`,
// `srt`, `ass`, `ttml`, `srv3`, `json3`, …).  Its sizes, rates and measures
// are above zero, whole but for the frame rate; one the site doesn't know,
// or gives as nonsense, is left out.
export interface Format {
  readonly id: string; // the downloader's own, kept for its fetch
  readonly carries: ReadonlyArray<string>; // part ids
  readonly container?: string; // the file extension, as served
  readonly size?: number; // exact, when the site says
  readonly sizeApprox?: number; // an estimate, absent when `size` is
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly hdr?: boolean;
  readonly videoCodec?: VideoCodec;
  readonly audioCodec?: AudioCodec;
  readonly bitrate?: number; // bits/s of the whole format; a segmented one's may be its peak
  readonly audioBitrate?: number; // bits/s of its sound
  readonly channels?: number;
  readonly sampleRate?: number; // Hz, of its sound
  readonly drc?: boolean; // sound with its range compressed
  readonly aiUpscaled?: boolean; // a picture the site upscaled
  // How far the site ranks this format below the others for a flaw, such
  // as a damaged or watermarked copy, which any other format beats; absent,
  // not demoted.  Only its order among one offer's formats means anything.
  // Never sent to clients.
  readonly demoted?: number;
  // Labels clients show as the site marks the format; absent, not
  // marked or not known.
  readonly segmented?: true; // streamed in pieces (HLS, DASH), not one file
  // Set when only the whole of this format can be fetched, never a part of
  // it (a section of the item): it has no index of the pieces that hold a
  // given time, so a part would mean downloading all of it, which is never
  // done.  `no_index`: a single file the downloader doesn't expect an index
  // in (an MP4 that isn't fragmented, FLV, MP3); `unsupported`: a protocol or
  // a downloader that fetches no part.  A plan for a part leaves such a format out.
  readonly noPart?: "no_index" | "unsupported";
  readonly enhancedBitrate?: true; // the site's premium copy
  readonly flaw?: "damaged" | "watermarked";
  readonly spatialAudio?: true;
}
// A day as an RFC 3339 full-date, from a text that starts with one, written
// `YYYY-MM-DD` or `YYYYMMDD`; none for a day no calendar has, as some sites
// give for a date they don't know (`0000-00-00`, `20190000`).
export const dayOf = (text: string | undefined): string | undefined => {
  const m = /^(\d{4})(-?)(\d{2})\2(\d{2})(?!\d)/.exec(text ?? "");
  if (m === null || m[1] === "0000") return undefined;
  const day = `${m[1]}-${m[3]}-${m[4]}`;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? day : undefined;
};
// A format's size, rate or measure as the contract takes it: rounded, and
// absent when it is below zero or no safe integer, as an older core kept
// some.  Zero stays.
export const counted = (n: unknown): number | undefined =>
  typeof n === "number" && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? Math.round(n) : undefined;
// A format's size in bytes, exact or estimated, for sums that take either.
export const bytesOf = (f: Format | undefined): number | undefined =>
  counted(f?.size ?? f?.sizeApprox);
export type VideoCodec = "h264" | "hevc" | "vp9" | "av1" | "vp8" | "other";
export type AudioCodec =
  | "aac"
  | "opus"
  | "mp3"
  | "flac"
  | "vorbis"
  | "alac"
  | "ac3"
  | "eac3"
  | "pcm"
  | "other";
export type OutputKind = "media" | "subtitles" | "thumbnail" | "description" | "metadata";
// What an item or a list is, in Arroxy's terms: exactly the contract's
// catalog fields, which a core test checks, declared here so the engine
// depends only on Effect.  An adapter maps only what its site says to
// these fields, and nothing else.  **Catalog fields say what an item or a
// list is, in Arroxy's terms,** such as artist, album and track, and grow
// only by addition.  Each adapter maps its tool's fields to them, a file's
// tags fill them through Media, and the library keeps them.  Why: one
// vocabulary whichever engine ran.
export interface Catalog {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly track?: number; // an integer: the track's place in its album, never its title
  readonly show?: string; // a series, or a podcast's show
  readonly season?: number; // an integer
  readonly episode?: number; // an integer
  readonly year?: number; // an integer: the year the item was released
  readonly date?: string; // RFC 3339 full-date: the day the site got it
  readonly uploader?: string;
  readonly category?: string; // the site's own
  // Each artist by itself, only where the site lists several apart; one
  // line that may name several stays whole, as `artist`.
  readonly artists?: ReadonlyArray<string>;
  readonly albumArtist?: string;
  readonly releaseDate?: string; // RFC 3339 full-date: the day it was released
  readonly songTitle?: string; // the song the site names, without what `title` adds
  readonly genre?: string;
}
// One of the site's chapters, in ms from the item's start; `end` absent
// means the next chapter's start, or the item's end.
export interface Chapter {
  readonly start: number;
  readonly end?: number;
  readonly title: string;
}
// One picture the site offers for the item, fetched by its id.  `url`:
// where the site serves it, which Sites fetches itself, on the route, for
// the pictures clients show (see docs/adr/0011-every-request-on-the-users-route.md).
export interface Thumbnail {
  readonly id: string; // the downloader's own, kept for its fetch
  readonly ext?: string; // as served, such as `jpg` or `webp`
  readonly width?: number;
  readonly height?: number;
  readonly url?: string;
}
// What a signed-in account would get beyond an offer.
export type SignedInGives = "quality" | "original" | "files" | "formats";
export interface Offer {
  readonly link: string; // the item's own link, which Sites recognizes into its key
  // The site's own id for the item, where its link names it only by a name
  // the site lets change, as a SoundCloud track's slug: Sites keys it by
  // this id where its rule says the link names the item by name.
  readonly siteId?: string;
  readonly catalog: Catalog;
  readonly live?: "live" | "premiere";
  readonly availableAt?: string;
  // A post's images and files in the post's own order, which a result's
  // several files are numbered by.
  readonly parts: ReadonlyArray<Part>;
  // Among the formats that carry a part, in the site's own order, its best
  // last: the planner's last tie-break.
  readonly formats: ReadonlyArray<Format>;
  readonly outputs: ReadonlyArray<OutputKind>; // what the item can give
  // Set when the link leads straight to one file that is no media, a document
  // or any other (files.ts): the file by its own name, which it is saved
  // under.  Its one part is `partOfFile`'s.  `listed`: a list's entry leads
  // to it, not a person's own link (`asEntry`).
  // `restarts`: its site can't start in the middle, or gives nothing to tell
  // by whether it is still the same file, so a stopped download of it begins
  // again; absent where it can, or nobody asked.
  readonly file?: NamedFile & { readonly listed?: true; readonly restarts?: true };
  readonly vr?: true; // a 360° or VR picture, a label clients show
  // The post's files the downloader left out because it can make nothing of
  // their kind, each by its file name, in the post's order; absent when it
  // left none out.  Core says so on the task (`files_skipped`).
  readonly skipped?: ReadonlyArray<string>;
  // The downloader left out the sound the post plays beside its pictures,
  // which `skipped` then doesn't name.  Core says so on the task
  // (`sound_left_out`).
  readonly soundLeftOut?: true;
  // The downloader couldn't tell how many files the post has, so there may be
  // more than these.  Core says so on the task (`files_uncounted`).
  readonly uncounted?: true;
  // What a signed-in account would get beyond this offer, where the
  // downloader knows: it said so for this item (a higher quality, the
  // original file, more of a post's files, more formats).  Absent when it
  // knows of nothing, which is not the same as the site having nothing.
  readonly signedInGives?: ReadonlyArray<SignedInGives>;
  // What the downloader's tool said it left out of this offer for want of a
  // site proof it couldn't make, as YouTube's skipped formats and caption
  // tracks (the task's `site_proof_missing`); no sign-in changes it.
  readonly lost?: ReadonlyArray<"formats" | "captions">;
  // The site served this item's formats of some protocol only in a form the
  // downloader's tool can't read, as YouTube's SABR-only streaming or behind
  // a code challenge the tool didn't solve, so formats may be missing from
  // the offer (the task's `formats_streamed_only`); a later session or a
  // newer tool may get them.
  readonly streamedOnly?: true;
  readonly description?: string;
  readonly duration?: number; // whole ms, where the site says
  readonly views?: number; // where the site says
  // The stretch of the item its link names, as a clip's names a stretch of
  // its video: the plan takes it as the part, Arroxy's pick, unless a
  // person sets one.  `duration` and the formats are the whole item's.
  readonly section?: Range;
  readonly chapters?: ReadonlyArray<Chapter>; // in order, in whole ms
  readonly thumbnails?: ReadonlyArray<Thumbnail>; // the best last
  // The file the site itself serves a song's words in, by the format a pick
  // of no parts fetches it as; absent where the site gives none.  Never a
  // translation of them.
  readonly lyrics?: string;
  // Set when the link is a list: its header as the listing reported it.  A
  // list's item may have parts of its own too, such as a post with images
  // and an embedded video, and then `parts` and `formats` hold them.
  readonly list?: ListHeader;
  // A post's video as the downloader that listed the post serves it, where
  // it can name the link and id the site's video downloader finds it by
  // (ARCHITECTURE.md, Engines, "A post's video hosted at the post's own
  // site").
  readonly handOff?: HandOff;
}
// Where a site's video downloader finds one video: a link it takes, and the
// video's id at the site inside what that link answers (`Instance.probe`'s
// `item`).
export interface HandOff {
  readonly link: string;
  readonly id: string;
}

// What a list is, from its link or its listing, so every client names it
// alike.  `uploads` is a channel's uploads playlist, `tab` one of a
// channel's tabs, `feed` a podcast's or a site's feed.
export type ListKind =
  | "playlist"
  | "album"
  | "mix"
  | "uploads"
  | "liked"
  | "watch_later"
  | "channel"
  | "tab"
  | "search"
  | "show"
  | "feed"
  | "gallery"
  | "post";
export type Tab = "videos" | "shorts" | "streams" | "podcasts" | "releases" | "playlists";
// A list as its listing describes it, reported once before any of its rows.
export interface ListHeader {
  // The list's own link, which Sites recognizes into its key: by the site's
  // own id where it has one, as a channel's, never by a name that changes.
  readonly link: string;
  readonly kind: ListKind;
  // Whether the site lists its newest entries first, as a channel's tabs
  // and feeds do, so its first N are its newest N and an entry's position
  // shifts as the site adds more.
  readonly newestFirst: boolean;
  // Different at each listing, as a Mix is: never resumed from a cursor.
  readonly changes?: boolean;
  readonly total?: number; // how many entries, only when the site says
  // The site's own id for the account whose page the list is, as a
  // profile's or its tab's owner, where the site lets the account's name
  // change: Sites keys the list by it, never by the name its link shows
  // (see docs/adr/0010-items-keyed-by-site-id.md).
  readonly account?: string;
  readonly title?: string;
  readonly catalog?: Catalog;
  readonly tab?: Tab; // for a channel's tab
}

// What a probe learned that a fetch starts from.
export interface Probed {
  readonly offer: Offer;
  readonly data: Json; // the downloader's, kept unread
  readonly staleAt?: string; // when the data stops being fetchable
}

// One listed row: an entry of the list, leading to an item or to another
// list, with what the listing says of it.  A field the listing doesn't
// show is absent, never guessed; an entry probe fills it in.  `probed` when
// the listing gave the item's whole offer, as a gallery's does, so its
// entry probe and its task's probe need no request.
export interface Entry {
  // Sites recognizes it into an item or a list key; empty where the listing
  // gives none, so the row leads nowhere, which Sites counts.
  readonly link: string;
  // The list's own id for the row's item, where the listing gives one its
  // link doesn't carry, as a feed gives each item's GUID: the entry is
  // known by it within its list, so a link that changes, as a tracking
  // parameter does, still leads to the same entry.
  readonly id?: string;
  // The site's own id for the row's item, as `Offer.siteId`.
  readonly siteId?: string;
  readonly isList: boolean;
  // 1-based: the row's place in the whole list as the site lists it now,
  // counted from the list's top even when the listing began further down.
  readonly position: number;
  readonly listKind?: ListKind; // for a list entry: what it leads to
  readonly tab?: Tab; // for a channel's tab
  readonly siteNumber?: string; // the site's own number for it, such as an episode's
  readonly date?: string; // RFC 3339 full-date
  readonly title?: string;
  // The title in English, where `title` is in the language the person reads
  // titles in (`Run.titleLanguage`): a title filter reads both.
  readonly englishTitle?: string;
  readonly catalog?: Catalog;
  readonly duration?: number; // ms
  readonly views?: number;
  readonly live?: "live" | "upcoming" | "was_live";
  // The pictures the listing shows for the row, the best last, as an
  // offer's, so a client shows the entry before its probe.
  readonly thumbnails?: ReadonlyArray<Thumbnail>;
  readonly probed?: Probed;
  // A list row's whole listing, where the listing gave it, as a profile's
  // mixed post's (a list of kind `post`): its own offer, with its header,
  // its rows and the cursor after them, which the walk of that list in the
  // same task takes instead of listing it again, and nothing else.
  readonly listed?: {
    readonly probed: Probed;
    readonly entries: ReadonlyArray<Entry>;
    readonly cursor: Json;
  };
}

// A filter the downloader may apply at the site.  The engine package names
// the fields it understands; Sites maps the contract's filter choices to
// them.  `position` keeps the rows whose position lies in a range
// (`at_least`, `at_most` or `is` a number), as the listing stands now.
export interface Filter {
  readonly field: "date" | "length" | "kind" | "title" | "views" | "position";
  readonly op: "before" | "after" | "at_least" | "at_most" | "is" | "matches";
  readonly value: Json;
}
// A probe's request to list the link's entries when the link is a list
// (ARCHITECTURE.md, Lists).  A probe given none probes the link's item
// alone, even when the link also names a list.
export interface Walk {
  readonly filters: ReadonlyArray<Filter>;
  // What the downloader kept for its next listing of this list, such as an ETag.
  readonly since?: Json;
  // The cursor a batch of an earlier call reported, to list on right after
  // that batch's last row.  The downloader first checks that the row it
  // names is still at its place, and lists from the top otherwise; a list
  // that changes at each listing is always listed from the top.
  readonly cursor?: Json;
  // The list is an account's page, which Sites keys by the account's own
  // id (`ListHeader.account`): a listing that names none, as an empty
  // page's, asks the site for it, or fails with `nothing`, which leaves the
  // page to the next downloader.
  readonly account?: true;
}
// What the fetch is asked for, from its own probe's data: a format and the
// parts it is fetched for, a subtitle format naming its subtitle part
// among them.  A muxed format picked for both its parts is one pick,
// fetched once.
export interface Pick {
  readonly format: string;
  readonly parts: ReadonlyArray<string>;
}
// A thumbnail the fetch is asked for, by its id in the offer.
export interface ThumbnailPick {
  readonly thumbnail: string;
}
// The stretch of the item a fetch takes, in ms from its start; an end
// absent means the item's end.
export interface Range {
  readonly from?: number;
  readonly to?: number;
}
// One fetched file: the format it came from and the parts it holds.  A
// subtitle track lands as `<part>.<ext>` (`subtitle.en.vtt`), a thumbnail
// as `thumbnail.<ext>`, naming the thumbnail's id as `format` and holding
// no part.
export interface Fetched {
  readonly format: string;
  readonly parts: ReadonlyArray<string>;
  readonly path: string; // inside the work folder
  // The bytes the tool counted as it wrote the file, where nothing rewrites it
  // after: a shorter one lost some.  Never what the site said of its length.
  readonly bytes?: number;
  // A live recording's stretch: what it covers, so each gap is a notice.
  readonly covers?: { readonly from: string; readonly to: string };
  // Set on each part's file when the fetch was given a range: the item's
  // time, in ms, at the file's time 0, which each file says for itself: a
  // picture's first keyframe sits a frame or two after its 0, where its
  // B-frames put it, so a file may start before the item (negative) and a
  // sound and a picture start at times a few ms apart.  The file holds only a
  // stretch of the item, from a keyframe at or before the range's start;
  // Media cuts it as it cuts a whole file, the stretch shifted by this.
  // Absent, the file is the whole item.
  readonly starts?: number;
}

// Whether a downloader takes a link its site's rule doesn't route, in the
// order Sites walks them: `yes` (it reads the link, as gallery-dl a direct
// link to an image), then `maybe` (only its own probe can tell: where it
// can't read the link, the probe ends before any request with the error
// class `downloader` and why `no_reader`, and Sites goes on to the next one
// at once), then `catch_all` (a generic reader, which takes
// what no other does).  A site rule names its downloaders whatever they
// claim.  Pure: no request, no process; a downloader copies no site list of
// its tool, which knows its own sites.
export type Claim = "no" | "catch_all" | "maybe" | "yes";

// What a downloader declares, which Sites reads before any call.
export interface Declared {
  readonly id: string;
  readonly claims: (link: string) => Claim;
  readonly routes: ReadonlyArray<RouteKind>;
  // The tools each call runs, which Sites readies before the call starts.
  readonly tools: {
    readonly probe: ReadonlyArray<ToolName>;
    readonly fetch: ReadonlyArray<ToolName>;
    // Those a fetch is the better for: no step waits for one, and a call goes
    // without one that isn't ready.
    readonly fetchBetter?: ReadonlyArray<ToolName>;
  };
  readonly live: { readonly spacing: boolean };
  readonly seeds: boolean;
  // Its calls may ask for their site's proof (`Run.siteProof`).
  readonly siteProofs?: true;
  // Its instance implements `play` (`Instance.play`).
  readonly plays?: true;
  // The sites whose user's own key (the `site_key.<site>` setting) it takes,
  // in `Run.siteKey`; no other downloader is given the key.
  readonly ownKeys?: ReadonlyArray<string>;
  // The filter fields its listing applies at the site, so Sites knows
  // before a walk which ones the planner must still screen.
  readonly filtersAtSite: ReadonlyArray<Filter["field"]>;
}
