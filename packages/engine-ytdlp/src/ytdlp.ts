// The yt-dlp downloader: the catch-all for every http(s) link, and the
// video and sound downloader the site rules route known sites to.  Each call
// runs one yt-dlp process: the probe dumps the item's info (`-J`), which is
// kept as the offer's data, holding no sign-in; the fetch feeds that info
// back (`--load-info-json`) and downloads each picked format to its own
// file, never merging, since merging is Media's pass, with a run of its own
// for the subtitle tracks and one for the thumbnail.  yt-dlp resumes on its
// own from the `.part` and `.ytdl` files a stopped run left in the folder,
// which count only as far as the core knows them flushed (`leavesOf`);
// the adapter keeps beside them only `sizes.json`, what the site said of
// each unfinished whole file as it was begun: its size, or that it sent
// none, from yt-dlp's own progress, and its version tag and date, which
// yt-dlp shows nowhere, from one small request of the adapter's own.  By
// them a `.part` is compared with the site's file before a run goes on from
// it, and a finished file once more, since yt-dlp also goes on by itself
// after a dropped connection (`engine/src/sameFile.ts`).  A file that
// changed at its site starts over, and so does one the site can't continue
// or gives nothing to tell by, and a `.part` left before its size was noted,
// by a run stopped before its first progress line: it is deleted first, and
// one its drive won't give up keeps the fetch waiting.  Where the site serves
// yt-dlp and never the adapter, yt-dlp goes on under a condition the site itself
// holds it to (`If-Range`), by the version tag the site gave the adapter before,
// or by the date it gave yt-dlp's look-up of a link straight to the file.
//
// What passes for one version and may be two, since nothing shows it: a file
// that changed, keeping its size,
// - while it was stopped, at a site that refuses the adapter and gives no such
//   tag or date, doesn't heed the condition, or had the file begun again for one
//   already;
// - within one run, in a drop yt-dlp went on from, where the site refuses the
//   adapter or gives neither a word nor a size;
// - before the adapter's request was answered.
//
// Facts this module depends on, checked against yt-dlp 2026.12.12:
// - `-J` prints the info as one JSON line on stdout, with `_version` set;
//   everything else, ERROR lines included, goes to stderr.
// - On Windows it writes stdout and stderr in the ANSI code page and drops
//   a letter that page lacks, unless `--encoding utf-8` says otherwise; the
//   frozen Windows build ignores PYTHONUTF8 and PYTHONIOENCODING (Windows
//   11 x64, console OEM 437, 2026-12-09).
// - A whole file's download resumes from its `.part` with a bare `Range`,
//   and `If-Range` only where a format's `http_headers` hold one, and appends
//   whatever the site serves from there; answered with the whole file (200),
//   it writes that over what is there.  The generic extractor's `timestamp` is
//   the link's `Last-Modified`, and it shows no `ETag`.  While
//   it transfers (`downloading`), it reports `total_bytes` as the whole
//   size the site gave this request.  A fixup, such as for a DASH `.m4a`,
//   then rewrites the file, so its size on disk differs.
// - `-O` implies `--quiet`, so `--progress` brings the progress template
//   back; it prints on stdout, one line per update with `--newline`.
// - A bare `-f mp4` means "the best mp4", not the format whose id is `mp4`,
//   and the generic extractor names a direct link's format by its MIME
//   subtype; so formats are selected by an exact `format_id` filter.
// - `--download-sections` hands every format FFmpeg can download to FFmpeg,
//   whatever `--downloader` says, which ignores the speed limit, reports no
//   progress, and leaves an `https://` or SOCKS proxy: a part is never
//   fetched that way.  yt-dlp's own HLS downloader takes a playlist from an
//   info format's `hls_media_playlist_data`, byte ranges (`#EXT-X-BYTERANGE`)
//   included, which is how a part's pieces are fetched (`fetchPart`).
// - yt-dlp hands a stream its own HLS downloader can't take to FFmpeg, on the
//   stream's own URL, and takes its exit code for whether all came, though
//   FFmpeg goes on after a piece it lost and exits 0 (`whileWhole`).  Only
//   `--ffmpeg-location` at a path that is no file makes it fail instead, and
//   stops yt-dlp looking for one on the PATH.
// - YouTube lists, under `automatic_captions`, its speech recognition's
//   track twice (as `<lang>-orig` and `<lang>`) and a machine translation
//   into every language, each translation's URL carrying `tlang`; a
//   translation of an uploaded track is keyed `<to>-<from>`.
// - A subtitle that fails is an ERROR (`Unable to download video subtitles
//   for '<lang>': …`); a thumbnail that fails is only a WARNING, or nothing
//   for a 404, and yt-dlp tries the next best thumbnail.  Both are written
//   with `--skip-download`, named from the output template with the
//   template's extension replaced: `<stem>.<lang>.<ext>` and
//   `<stem>.<ext>`.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  Deferred,
  Duration,
  Effect,
  Exit,
  FiberSet,
  FileSystem,
  Latch,
  Option,
  type PlatformError,
  Result,
  type Scope,
  Semaphore,
  Stream,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import {
  type Continues,
  type Downloader,
  type Leaves,
  type Left,
  type DownloaderReport,
  type Instance,
  type Playable,
  type PlayableFile,
  type PlayableList,
  type PlayIndex,
  type ProbeReport,
  type RequestCount,
  requestCount,
  type StraightFiles,
  subtitlePartId,
} from "@arroxy/engine/downloader";
import { instantOf, staleAtOfUrls } from "@arroxy/engine/expiry";
import { ONLY_ITSELF } from "@arroxy/engine/formats";
import { fileOfLink, fileServed, nameInHeader, partOfFile } from "@arroxy/engine/files";
import {
  type Asked,
  cameWhole,
  continues,
  isEmpty,
  look as lookAt,
  textOf,
  type Looked,
  see,
  type Seen,
} from "@arroxy/engine/sameFile";
import { writeLinks, writePrivate } from "@arroxy/engine/privateFile";
import { following, shareAddOn } from "@arroxy/engine/share";
import { unresolvedIn, unresolvedWords } from "@arroxy/engine/unresolved";
import { audioCodec, languageNow, languageTag, partId, videoCodec } from "@arroxy/engine/media";
import {
  HEAD_BYTES,
  finalUrl,
  hlsPlan,
  wholePlaylist,
  hopOf,
  mp4Index,
  nominalCover,
  nominalStarts,
  parseMedia,
  rangesPlan,
  fragmentsPlan,
  webmIndex,
  type Fragment,
  type Hop,
  type Media,
  type NoIndex,
  type None,
  type Plan,
} from "./pieces.ts";
import { elapsed, firstDecodeTime, firstTimestamp, locate, since, timescalesOf } from "./clock.ts";
import {
  dayOf,
  type Catalog,
  type Chapter,
  type Command,
  type DownloaderClass,
  type DownloaderError,
  type Entry,
  type Fetched,
  type Format,
  type Json,
  type ListHeader,
  type ListKind,
  type Offer,
  type OutputKind,
  type Part,
  type Pick,
  type Probed,
  type Range,
  type Route,
  type Run,
  type SignedInGives,
  type Running,
  type SpawnError,
  Spawner,
  type Tab,
  type Thumbnail,
  type ThumbnailPick,
  type ToolRef,
  type Walk,
} from "@arroxy/engine/values";
import { parseYoutubeLink, youtubeListKind } from "@arroxy/youtube-links/links";

type Obj = { readonly [k: string]: Json };

// ---- Errors.

// One row of the error table: an ERROR line yt-dlp printed, and who spoke
// (`DownloaderClass`).  `gone` is the item removed at its site, and `private`
// one the site says is there but private (`Gone`); every other outcome is
// the class of an engine error with the row's code.  A row is
// the site's word (`wall`, `final`) only where yt-dlp relays the site's own
// answer, such as YouTube's playability reason; yt-dlp's own "log in" is
// often a guess from a status or a page it couldn't parse, so `refused`.
export interface ErrorRule {
  readonly match: RegExp;
  // The row holds only for a line of the extractor this matches, by the name
  // yt-dlp puts before it: one site's words may mean another thing at another.
  readonly from?: RegExp;
  // The row holds only where a warning of the run matches this too, for an
  // ERROR line that says nothing of its cause.
  readonly warned?: RegExp;
  // The row holds for a probe alone.
  readonly probing?: true;
  readonly code: string;
  readonly outcome: "gone" | "private" | DownloaderClass;
  // The matched ERROR line is the error's `raw`, without yt-dlp's advice
  // about its own flags, where the code alone loses what the site said, such
  // as which status, or its own words for turning a run away.
  readonly keepsLine?: true;
  // The kept line tells a person why yt-dlp came back with nothing, such as
  // the site's words for turning a run away: the error's `said`.
  readonly said?: true;
}

const final = { _tag: "final" } as const;
const refused = { _tag: "downloader", why: "refused" } as const;
const botCheck = { _tag: "downloader", why: "bot_check" } as const;
const turnedAway = { _tag: "downloader", why: "turned_away" } as const;
const nothing = { _tag: "downloader", why: "nothing" } as const;
const siteAnswered = { _tag: "downloader", why: "answered" } as const;
const notReadable = { _tag: "downloader", why: "unreadable" } as const;
const backoff = { _tag: "backoff" } as const;
const noAnswer = { _tag: "backoff", noAnswer: true } as const;
const membersWall = { _tag: "wall", reason: "members" } as const;
const privateWall = { _tag: "wall", reason: "private" } as const;
const reprobe = { _tag: "reprobe" } as const;
const startsOver = { _tag: "start_over" } as const;
const cooldown = { _tag: "cooldown", on: "site" } as const;
const blocked = { ...cooldown, blocked: true } as const;

// A subtitle track's own link refused, which its other tracks' may not be.
const SUBTITLE_REFUSED = "subtitle_url_refused";
// A site that refused this many tracks in a row refuses the rest too: those
// count as refused with them, though nothing asked for them in this run.
const SUBTITLES_REFUSED = 5;

// Read top to bottom; the first row matching any ERROR line wins, so a
// specific message sits above the general one it also matches ("Sign in
// to confirm your age" is an age gate, not a bot check; a 429 while
// downloading a webpage is a rate limit, not a network error).  One site's
// rows come first and so win over every row below them, limits included: a
// new line that one site alone words goes there, with `from`.
export const errorTable: ReadonlyArray<ErrorRule> = [
  // Python's words for ENOSPC on POSIX and ERROR_DISK_FULL on Windows.
  // Sites holds the step on its folder while the disk is still full, so
  // what reaches the class is a disk that had room again by then.
  {
    match: /No space left on device|Errno 28\b|WinError 112\b|not enough space on the disk/i,
    code: "no_space",
    outcome: backoff,
    keepsLine: true,
    said: true,
  },
  // A file larger than its drive takes, as one over 4 GB on FAT32.
  {
    match: /(?:unable to write data|Unable to download video): \[Errno 27\]/i,
    code: "file_too_big",
    outcome: final,
    keepsLine: true,
  },
  // The OS refusing yt-dlp its own file, as in a folder it may not write to
  // or on a read-only drive: no wait changes that.  Only of a line about a
  // file, since a refused connection has the same numbers.
  {
    match:
      /unable to write data: \[(?:Errno (?:1|13|30)|WinError (?:5|19))\]|\[(?:Errno (?:1|13|30)|WinError (?:5|19))\] [^:]*: <file>$/i,
    code: "write_refused",
    outcome: final,
    keepsLine: true,
  },
  // Any other error of the drive's own: of a write, or one yt-dlp raises as
  // the video's (YoutubeDL.py's `UnavailableVideoError`), where a network error
  // is one of its "video data"; above the site's rows, since a share that stalls
  // also says "timed out", and a piece that wasn't written is then "not found".
  // Not the refusals above, which may be a connection's.
  {
    match:
      /unable to write data: \[|Unable to download video: \[(?:Errno (?!(?:1|13|30)\])|WinError (?!(?:5|19)\]))\d+\]/i,
    code: "write",
    outcome: backoff,
    keepsLine: true,
  },
  { match: /DRM protected/i, code: "drm", outcome: final },
  // ---- One site's own words, each row held to its site by `from`.

  // Bilibili.  Its 404 page reads the same for a removed video and one not
  // shown in this country: its words say both.
  {
    from: /^bili/i,
    match: /may be deleted or geo-restricted/,
    code: "removed_or_geo",
    outcome: siteAnswered,
    keepsLine: true,
    said: true,
  },
  {
    from: /^bili/i,
    match: /exceeded the rate limit/,
    code: "rate_limited",
    outcome: cooldown,
  },
  {
    from: /^bili/i,
    match: /Request is rejected by server/,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  { from: /^bili/i, match: /Streamer is not live/, code: "not_live", outcome: final },
  {
    from: /^bili/i,
    match: /episode is not yet available/,
    code: "upcoming",
    outcome: { _tag: "not_yet" },
  },
  { from: /^bili/i, match: /supporter-only video/, code: "members_only", outcome: membersWall },
  {
    from: /^bili/i,
    match: /private (?:favorites list|playlist)\. You need to/,
    code: "private",
    outcome: privateWall,
  },
  {
    from: /^bili/i,
    match: /No valid video URL found/,
    probing: true,
    code: "no_video",
    outcome: nothing,
  },
  // Pornhub refusing this network, which it answers 410 for videos that are
  // up (yt-dlp issues 16729 and 16744): on the page, or on every quality's
  // manifest; or with a challenge yt-dlp needs another program to pass.
  {
    from: /^PornHub/,
    match: /Unable to download webpage: HTTP Error 410/,
    code: "page_refused",
    outcome: blocked,
  },
  {
    from: /^PornHub/,
    match: /No video formats found/,
    warned: /Failed to download m3u8 information: HTTP Error 410/,
    code: "page_refused",
    outcome: blocked,
  },
  // Its page with no title: what a country it closed in for its age checks
  // gets (yt-dlp issues 9889 and 16450), or a page it changed.  Another
  // network passes the first, a newer yt-dlp the second, and this waits for
  // either.
  {
    from: /^PornHub/,
    match: /Unable to extract title/,
    code: "page_turned_away",
    outcome: turnedAway,
  },
  {
    from: /^PornHub/,
    match: /PhantomJS not found/,
    code: "page_turned_away",
    outcome: turnedAway,
  },
  {
    from: /^PornHub/,
    match: /said: (?:This video has been disabled|Video has been flagged)/,
    code: "removed",
    outcome: "gone",
  },
  // X.  An 18+ post and a protected account's, which its reason for hiding
  // the post says; and its Spaces and broadcasts.
  {
    from: /^twitter/,
    match: /NSFW tweet requires/,
    code: "age_restricted",
    outcome: { _tag: "wall", reason: "age" },
    keepsLine: true,
    said: true,
  },
  {
    from: /^twitter/,
    match: /view this protected tweet/,
    code: "private",
    outcome: privateWall,
    keepsLine: true,
    said: true,
  },
  {
    from: /^twitter/,
    match: /Space not started yet|broadcast is scheduled to start at|broadcast has not yet started/,
    code: "upcoming",
    outcome: { _tag: "not_yet" },
  },
  {
    from: /^twitter/,
    match: /Space ended but not downloadable yet/,
    code: "live_processing",
    outcome: { _tag: "not_yet", liveRecording: true },
  },
  { from: /^twitter/, match: /Space not found|: Suspended$/, code: "removed", outcome: "gone" },
  // TikTok.  A status yt-dlp has no reading of, which it asks a report of
  // though the site did answer, ends in its words; but 0, which yt-dlp also
  // says of a page it found none in.
  {
    from: /^tiktok/i,
    match: /may not be comfortable for some audiences/,
    code: "age_restricted",
    outcome: { _tag: "wall", reason: "age" },
    keepsLine: true,
    said: true,
  },
  {
    from: /^tiktok/i,
    match: /do not have permission to view this post/,
    code: "private",
    outcome: privateWall,
    keepsLine: true,
    said: true,
  },
  { from: /^tiktok/i, match: /This livestream has ended/, code: "not_live", outcome: final },
  {
    from: /^tiktok/i,
    match: /Video not available, status code [1-9]/,
    code: "status_code",
    outcome: siteAnswered,
    keepsLine: true,
    said: true,
  },
  // Reddit refusing the network, which yt-dlp says only signed in.
  {
    from: /^Reddit/i,
    match: /Your IP address is unable to access the Reddit API/,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  // Instagram's and Reddit's, for what only the people let in may see.
  {
    from: /^Instagram/i,
    match: /registered users who follow this account/,
    code: "private",
    outcome: privateWall,
    keepsLine: true,
    said: true,
  },
  {
    from: /^Reddit/i,
    match: /Private subreddit/,
    code: "private",
    outcome: privateWall,
    keepsLine: true,
    said: true,
  },
  // Twitch and Kick.  A stream that ended as yt-dlp read it has no manifest
  // any more.
  {
    from: /^(?:twitch:stream|kick:live)$/,
    match: /Failed to download m3u8 information: HTTP Error 404/,
    code: "not_live",
    outcome: final,
  },
  {
    from: /^(?:twitch|kick)/,
    match: /subscriber-only content|requires a channel subscription/,
    code: "members_only",
    outcome: membersWall,
  },
  { from: /^twitch/, match: /Channel "[^"]*" not found/, code: "removed", outcome: "gone" },
  { from: /^kick/, match: /Clip not found|NOT_FOUND: /, code: "removed", outcome: "gone" },
  // Patreon.
  {
    from: /^patreon/,
    match: /do not have (?:access to this post|permission to view post)/,
    code: "members_only",
    outcome: membersWall,
  },
  {
    from: /^patreon/,
    match: /No supported media found in this post/,
    probing: true,
    code: "no_video",
    outcome: nothing,
  },
  // SoundCloud, whose API is asked for the track, the user or the set alone,
  // so its 404 is the item's.
  {
    from: /^soundcloud(?::user)?$/,
    match: /Unable to download JSON metadata: HTTP Error 404/,
    code: "removed",
    outcome: "gone",
  },
  {
    from: /^soundcloud:set$/,
    match: /unable to download video webpage: 404/,
    code: "removed",
    outcome: "gone",
  },
  // Facebook, where yt-dlp finds no video by the link's id in a post's page,
  // though the post is there, and an older address it then asks answers 404:
  // as sure as its "No video found", which a sign-in can mend.
  {
    from: /^facebook/,
    match: /Unable to download webpage: HTTP Error 404/,
    code: "sign_in",
    outcome: refused,
  },
  // Its owner lets it play only on sites they chose (`tiedToSites`).
  {
    from: /^vimeo/,
    match: /Cannot download embed-only video without embedding URL/,
    code: "embedded_only",
    outcome: final,
  },
  // Vimeo, whose API is asked for the event alone, and whose key for signed-in
  // requests a refused network doesn't get.
  { from: /^vimeo:event$/, match: /HTTP Error 404/, code: "removed", outcome: "gone" },
  {
    from: /^vimeo:event$/,
    match: /has not been made available to anyone/,
    code: "private",
    outcome: "private",
  },
  {
    from: /^vimeo/,
    match: /Failed to download web token info: HTTP Error 403/,
    code: "page_refused",
    outcome: blocked,
  },
  // VK, whose removals yt-dlp relays in Russian.
  {
    from: /^vk\b/,
    match: /Unable to solve JS challenge: HTTP Error 403/,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  {
    from: /^vk\b/,
    match: /log in from an unusual location/,
    code: "account_check",
    outcome: { _tag: "account_check" },
  },
  {
    from: /^vk\b/,
    match: /Sign up to watch videos/,
    code: "sign_in",
    outcome: refused,
    keepsLine: true,
    said: true,
  },
  {
    from: /^vk\b/,
    match: /restricted by the community.s managers|Access denied to video/,
    code: "private",
    outcome: "private",
  },
  {
    from: /^vk\b/,
    match: /автор был заблокирован|изъята из публичного доступа/,
    code: "removed",
    outcome: "gone",
  },
  // Dailymotion, in the language of the country it is asked from.
  {
    from: /^dailymotion/,
    match: /said: Contenu privé/,
    code: "private",
    outcome: "private",
  },
  // Bandcamp's radio, whose API is asked for the show alone; and a release
  // with no tracks, as a record sold alone, which yt-dlp asks a report of.
  { from: /^Bandcamp:weekly$/, match: /HTTP Error 404/, code: "removed", outcome: "gone" },
  {
    from: /^Bandcamp/,
    match: /The page doesn't contain any tracks/,
    code: "no_tracks",
    outcome: siteAnswered,
    keepsLine: true,
    said: true,
  },
  // Commons' API, whose answer for a missing file yt-dlp takes for a reply it
  // couldn't read: no word that it's removed, since an odd reply reads alike.
  {
    from: /^wikimedia\.org$/,
    match: /Unable to extract video info/,
    code: "no_video_info",
    outcome: siteAnswered,
    keepsLine: true,
    said: true,
  },

  // ---- Rows held to no site: the general ones, and older ones of one site
  // whose words no other uses.

  // The provider or the network answering in the site's place
  // (extractor/common.py, `__check_blocked`): another network gets through,
  // as past one that gives no answer.
  {
    match: /Access to this webpage has been blocked by /i,
    code: "network",
    outcome: noAnswer,
  },
  // YouTube's own message says how long it lasts.
  {
    match: /rate-limited by YouTube for up to an hour/i,
    code: "rate_limited",
    outcome: { ...cooldown, after: 3_600_000 },
  },
  {
    match: /HTTP Error 429|rate-limited|Too Many Requests/i,
    code: "rate_limited",
    outcome: cooldown,
  },
  { match: /captcha/i, code: "captcha", outcome: cooldown },
  // A password of the item's own, in any site's words: yt-dlp ends each with
  // the option that takes one.
  { match: /--video-password/, code: "password_needed", outcome: final },
  // A country block, in any site's words: yt-dlp ends each it knows for one
  // with its advice on a VPN (`GEO_ADVICE`).
  {
    match:
      /not (?:made this video )?available (?:from|in) your (?:location|country|region)|geo[- ]?restrict|use a VPN or a proxy server \(with --proxy\) to workaround/i,
    code: "geo_restricted",
    outcome: final,
  },
  // YouTube's Restricted Mode, which a network's or an account's
  // administrator turns on: it says "Video unavailable" too, but the video
  // is up elsewhere.  The second is how YouTube's own player words it, not
  // yet seen from yt-dlp.
  {
    match: /network administrator restrictions|Restricted Mode enabled/i,
    code: "restricted_here",
    outcome: final,
  },
  // TikTok's status 10204 (tiktok.py, 2026.12.12) for a post it refuses this
  // network and, as gallery-dl words it, for one that isn't available.  So of
  // the item alone: a cooldown would let one dead link hold the whole site.
  // The code names what a download the account was refused too ends with,
  // where a code the contract doesn't name asks for another sign-in.
  {
    match: /Your IP address is blocked from accessing this post/i,
    code: "gone_or_closed",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  // No request to YouTube's player API got an answer for the video, and a
  // refusal of one is only warned of (`_video.py`, 2026.12.12); or each was
  // answered with another video: it turned this connection away.
  {
    match: /Failed to extract any player response/i,
    warned: /Unable to download API page: HTTP Error (?:403|429)\b/,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  {
    match: /Your IP is likely being blocked/i,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  // Instagram sending a signed-out visitor to its login page, which yt-dlp
  // reads as too many posts opened signed out (instagram.py, 2026.12.12):
  // time lifts it, as a sign-in does.
  {
    match: /exceeded the rate-limit for accessing posts anonymously/i,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  // YouTube's country block on a rights holder's claim, which says
  // "copyright" but leaves the video up elsewhere.
  { match: /blocked it in your country/i, code: "blocked_in_country", outcome: final },
  // YouTube's answers for a live stream that has ended while it makes the
  // recording (live_status post_live), which it gives no time for.
  {
    match: /live stream recording is not available|This live event has ended/i,
    code: "live_processing",
    outcome: { _tag: "not_yet", liveRecording: true },
  },
  // A channel's live link while nobody is live (`UserNotLive`).
  { match: /channel is not currently live/i, code: "not_live", outcome: final },
  {
    match: /Premieres? (?:in|will begin)|live event will begin/i,
    code: "upcoming",
    outcome: { _tag: "not_yet" },
  },
  {
    match: /confirm your age|age[- ]restricted/i,
    code: "age_restricted",
    outcome: { _tag: "wall", reason: "age" },
  },
  // Cloudflare's anti-bot challenge, which its generic extractor names: it
  // refuses the client, which a run as a browser didn't pass either, so
  // only a sign-in with its user agent may.
  {
    match: /caused by Cloudflare anti-bot challenge/i,
    code: "challenge",
    outcome: botCheck,
    keepsLine: true,
    said: true,
  },
  // Bandcamp's own challenge page, met after its extractor already went
  // out as a browser (bandcamp.py's `_download_webpage`), refuses the client
  // as Cloudflare's does.
  {
    match: /Got client challenge webpage response/i,
    code: "challenge",
    outcome: botCheck,
    keepsLine: true,
    said: true,
  },
  {
    match: /members[- ]only|Join this channel/i,
    code: "members_only",
    outcome: { _tag: "wall", reason: "members" },
  },
  {
    match: /only available to Music Premium members/i,
    code: "premium_only",
    outcome: { _tag: "wall", reason: "premium" },
    keepsLine: true,
    said: true,
  },
  // YouTube's refusal of the connection, which a sign-in passes whatever
  // user agent it came with, so not `bot_check`.
  {
    match: /Sign in to confirm you.?re not a bot/i,
    code: "bot_check",
    outcome: { ...turnedAway, bot: true },
    keepsLine: true,
    said: true,
  },
  // Reddit's, for the page that answers its API with a block, which an
  // anonymous visitor meets from any address (2026-11-29); a signed-in
  // session passes.  And "You need to log in", as Instagram's stories say
  // signed out (2026-12-01): its extractors' guess from a status or a page.
  // And Vimeo's web client, which answers every vimeo.com page signed out
  // with "only works when logged-in" (2026-12-02).
  // And X's API, once the cookies it was sent no longer sign in.
  {
    match:
      /Sign in to confirm|only available for registered users|login required|Account authentication is required|You need to log in|only works when logged-in|Could not authenticate you/i,
    code: "sign_in",
    outcome: refused,
    keepsLine: true,
    said: true,
  },
  // YouTube's own reason for a video it plays only signed in, alone: after
  // another, as a private video's, that one decides.
  {
    match: /\[youtube[^\]]*\] [^\s:]+: Please sign in\b/i,
    code: "sign_in",
    outcome: { _tag: "wall", reason: "sign_in" },
    keepsLine: true,
    said: true,
  },
  {
    match: /Unsupported URL/i,
    code: "unsupported_url",
    outcome: { _tag: "downloader", why: "no_reader" },
  },
  { match: /Private video|This video is private/i, code: "private", outcome: "private" },
  {
    match: /has been terminated|closed their (?:YouTube )?account/i,
    code: "account_closed",
    outcome: "gone",
  },
  { match: /copyright/i, code: "copyright", outcome: "gone" },
  { match: /has been removed|been taken down/i, code: "removed", outcome: "gone" },
  {
    match:
      /Video unavailable|is unavailable|no longer available|does not exist|Unable to download webpage: HTTP Error (?:404|410)/i,
    code: "unavailable",
    outcome: "gone",
  },
  // A probe's warning that YouTube served a client's formats only by SABR,
  // read where the item came with no media (`reasonOf`): a download never
  // decides by it, since it warns of what yt-dlp then works around.  A newer
  // yt-dlp may read them, and another session may get others: the code is
  // none the contract names, as a named one fails a list's entry.
  {
    match: /formats have been skipped as they are missing a URL/i,
    code: "sabr_only",
    outcome: notReadable,
  },
  {
    match: /Requested format is not available/i,
    warned: /formats have been skipped as they are missing a URL/,
    probing: true,
    code: "sabr_only",
    outcome: notReadable,
  },
  // One of YouTube's two code challenges, the signature's or `n`, went
  // unsolved and left no media, which a newer yt-dlp solves; a download
  // whose links came from a probe asks for new ones first, as below.
  {
    match: /Requested format is not available/i,
    warned: /(?:n challenge|Signature) solving failed/,
    probing: true,
    code: "challenge_unsolved",
    outcome: notReadable,
  },
  { match: /Requested format is not available/i, code: "format_unavailable", outcome: reprobe },
  // A subtitle URL that expired with the rest of the info.
  {
    match: /Unable to download video subtitles[^:]*: HTTP Error (?:403|404|410)/i,
    code: SUBTITLE_REFUSED,
    outcome: reprobe,
  },
  {
    // The first is a whole-file download, the second a fragment that
    // `--abort-on-unavailable-fragments` gave up on.
    match:
      /unable to download video data: HTTP Error (?:403|404|410)|Got error: HTTP Error (?:403|404|410)/i,
    code: "media_url_refused",
    outcome: reprobe,
    keepsLine: true,
    said: true,
  },
  // The site turning this connection away while it isn't signed in: a 412
  // to its page, which yt-dlp calls "blocked by server" (bilibili.py,
  // 2026.11.23) and which Bilibili's cookies pass (yt-dlp issue 14830), so
  // the ladder asks for a sign-in, saying the connection was turned away.
  {
    match:
      /Unable to download (?![^:]*(?:video data|manifest))[^:]*: HTTP Error 412|Request is blocked by server/i,
    code: "page_turned_away",
    outcome: turnedAway,
    keepsLine: true,
    said: true,
  },
  // The site refusing this network: its own page or API answering 403, as a
  // site that blocks VPN, proxy or data-centre addresses answers every page
  // (Rumble, 2026-12-18), or yt-dlp saying so of a 403 (vimeo.py,
  // 2026.11.23: "If you are using a data center IP or VPN/proxy, your IP
  // may be blocked"), not its TLS-fingerprint advice.  A manifest's 403
  // is the network's, below, as its 401 and other 4xx are.
  {
    match:
      /Unable to download (?![^:]*(?:video data|manifest))[^:]*: HTTP Error 403|Got HTTP Error 403\b.*your IP may be blocked/i,
    code: "page_refused",
    outcome: blocked,
  },
  // A 401 on a page or an API with no reason: the site wants credentials,
  // which a sign-in may give.
  {
    match: /Unable to download (?![^:]*(?:video data|manifest))[^:]*: HTTP Error 401/i,
    code: "http_status",
    outcome: refused,
    keepsLine: true,
  },
  // A YouTube channel or playlist that isn't there, whose tab the API
  // answers 404.
  {
    match: /\[youtube:tab\] [^\s:]+: Unable to download API page: HTTP Error 404/i,
    code: "no_files",
    outcome: final,
  },
  // YouTube's API refusing how yt-dlp asked, which a newer one mends: a
  // video, a search, or any page of a list.
  {
    match: /\[youtube[^\]]*\] .*Unable to download API page: HTTP Error 400/i,
    code: "http_status",
    outcome: notReadable,
    keepsLine: true,
    said: true,
  },
  // Any other refusal of yt-dlp's request for a page or an API's data, a
  // 404 included: the site's answer, which says nothing sure about the
  // item, since yt-dlp's call for a real post can 404 too (Scrolller's
  // API, an Imgur user page read as an image id, 2026-12-02) and Bluesky
  // answers a missing post 400; the next downloader has its turn.  The
  // page's own 404 is gone above; a manifest's, as f4m's "Unable to download
  // f4m manifest", is its media's link, and a 408 is a request that timed
  // out: both stay the network's below.
  {
    match: /Unable to download (?![^:]*(?:video data|manifest))[^:]*: HTTP Error (?!408)4\d\d/i,
    code: "http_status",
    outcome: siteAnswered,
    keepsLine: true,
    said: true,
  },
  // The site answered that it can't now: no VPN helps.
  {
    match: /HTTP Error 5\d\d/i,
    code: "unavailable",
    outcome: backoff,
    keepsLine: true,
    said: true,
  },
  // Any other status a download got, as a 408 or a manifest's 404.
  {
    match: /Unable to download[^:]*: HTTP Error \d{3}/i,
    code: "network",
    outcome: backoff,
    keepsLine: true,
    said: true,
  },
  // A name that didn't resolve (`@arroxy/engine/unresolved`): a host that
  // doesn't exist, or no network.
  {
    match: unresolvedWords,
    code: "unresolved",
    outcome: { _tag: "backoff", noAnswer: true, unresolved: {} },
  },
  // Any other request that got no answer: no listener, no connection, one
  // cut short, a TLS handshake signed by a root the computer doesn't know,
  // or a proxy that refused the tunnel, as a network that blocks the site
  // does.  A site's own TLS fault, such as an expired certificate, is no
  // sign of the network.
  {
    match:
      /timed out|Connection (?:reset|refused|aborted)|Remote end closed|IncompleteRead|name resolution|Network is unreachable|EOF occurred|UNEXPECTED_EOF_WHILE_READING|self-signed certificate in certificate chain|unable to get local issuer certificate|ProxyError|<urlopen error/i,
    code: "network",
    outcome: noAnswer,
  },
  // Any other trouble getting the data, which may follow the site's own
  // answers, as fragments a CDN answered 503 to, or one connection cut short.
  {
    match:
      /Unable to download|Giving up after|\[download\] Got error: |fragment \d+ not found|Did not get any data blocks/i,
    code: "network",
    outcome: backoff,
    keepsLine: true,
    said: true,
  },
  // An extractor that read the post and found no video in it, as X's,
  // Reddit's, Tumblr's and Imgur's say of one of text or pictures, which the
  // next downloader may read.  Not one yt-dlp asks a report of, whose page it
  // couldn't make out.  A code the contract doesn't name, so the files another
  // downloader found and named still say more.
  {
    match:
      /^(?!.*please report this issue on\s)ERROR:\s*\[[^\]]+\] .*(?:\bno (?:video|media)s?(?:\/audio)?(?: content)? (?:could be |was |were )?found\b|\bthere(?:'s| is) no video\b|\bnot a video\b|\bdoes(?: not|n't) (?:have|contain) (?:a|any) videos?\b)/i,
    probing: true,
    code: "no_video",
    outcome: nothing,
  },
  // Any other error yt-dlp ends with how to pass it a sign-in
  // (extractor/common.py, `_login_hint`), as every extractor does at a wall
  // it met or guesses at: last, so a reason of its own decides first.  A
  // newer yt-dlp reads none of them, so none waits for one.
  {
    match: /\buse --(?:cookies|username)\b|\brequire login\b/i,
    code: "sign_in",
    outcome: refused,
    keepsLine: true,
    said: true,
  },
];

const engineError = (
  code: string,
  cls: DownloaderClass,
  extra: { readonly params?: Obj; readonly raw?: string; readonly said?: string } = {},
): DownloaderError => ({ _tag: "engine_error", code, class: cls, ...extra });
// `e` as the end of one format's download, where it is known which.
const ofFormat = (e: DownloaderError, format: Json | undefined): DownloaderError =>
  typeof format !== "string" || e._tag !== "engine_error" ? e : { ...e, format };

// yt-dlp's advice at a country block (`GeoRestrictedError`), on a line of its
// own after the error's, or after the countries that may watch (YoutubeDL.py).
const GEO_ADVICE = "You might want to use a VPN or a proxy server";
// yt-dlp's ERROR lines, whole.  A download error starts with a carriage
// return (`ERROR: \r[download] Got error: …`), which a line splitter may
// have taken for a line end, leaving `ERROR: ` alone on its line; a country
// block's advice joins the error it is about.
const errorLines = (stderr: ReadonlyArray<string>): ReadonlyArray<string> => {
  const lines = stderr.map((l) => l.replace(/\r/g, ""));
  return lines.flatMap((l, i) => {
    if (!l.startsWith("ERROR:")) return [];
    if (l.trim() === "ERROR:") return [`ERROR: ${lines[i + 1] ?? ""}`];
    const advice = lines.slice(i + 1, i + 3).find((n) => n.startsWith(GEO_ADVICE));
    return [advice === undefined ? l : `${l} ${advice}`];
  });
};

// Python's words for an error about a file end with its path, quoted
// (`[Errno 13] Permission denied: '/a/b'`), which the rows never read: a
// folder named "Copyright free music" says nothing of the video.
const FILE_ERROR = /(\[(?:Errno|WinError) \d+\] [^:]*: (?=['"])|Cannot write .*? file ).*$/;

// What a failed run means, from its stderr's ERROR lines; warnings never
// decide it alone, since yt-dlp warns about what it then works around (the
// probe reads one warning as an error: why an item has no media, see
// `probe`): they only tell apart the causes of one ERROR line (`warned`).
// An error the table doesn't know is, for a probe, the site's answer
// (`answered`) where yt-dlp expected it, else `unreadable`, as a download's,
// which may be the drive's (`DownloaderWhy`), and as a run that died
// without one is, with the tool's last lines as `raw`: its warnings left out, but the
// lines of a program it runs, such as FFmpeg's reason for stopping, which
// come before its own `ERROR:` and never start with one, kept.
const RAW_LINES = 8;
// A line is cut to this, since FFmpeg prints a whole signed media URL on its
// "Error opening input file" line, which must not push the reason out.
const RAW_LINE_CHARS = 300;
// yt-dlp ends a sign-in error with advice about its own command-line flags
// ("Use --cookies-from-browser or --cookies for the authentication", or
// Vimeo's longer list of them) and wiki, and Cloudflare's challenge with how
// to install its impersonation and pass a flag, none of which is an Arroxy
// command: `raw` is what it said without it.
const FLAG_ADVICE =
  /\s*(?:If it is not, then )?[Uu]se --(?:cookies|username|netrc)[^.]*\.(?:\s*See\s+\S+\s+for how to manually pass cookies\.?)?(?:\s*Also see\s+\S+\s+for tips on effectively exporting YouTube cookies\.?)?|\s*\(with --proxy\)|;\s*see\s+\S+\s+for how to install the required impersonation dependency[\s\S]*$/g;
// Whether yt-dlp raised the ERROR line on purpose, as its extractor's reading
// of the site's answer: it names its extractor before one, and asks for a
// report after one it didn't expect (utils/_utils.py, `ExtractorError`),
// while a crash is Python's words alone.
const expected = (line: string) =>
  /^ERROR:\s*\[(?!download\])[^\]]+\] /.test(line) && !/please report this issue on\s/i.test(line);
// An ERROR line's words for a person: without `ERROR:`, the extractor's
// `[name]`, the item's id and "X said:" before them, and, after them, Python's cause and
// yt-dlp's plea to report the error to its own tracker (`bug_reports_message`).
const wordsOf = (line: string): { readonly said?: string } => {
  const said = line
    .replace(/^ERROR:\s*(?:\[[^\]]*\]\s*)?(?:[^\s:]+:\s+)?/, "")
    .replace(/^\S+ (?:API )?sa(?:id|ys): /, "")
    .replace(/[;.]?\s*please report this issue on\s[\s\S]*$/i, "")
    .replace(/\s*\(caused by [\s\S]*$/, "")
    // A link's query may carry its signature, under any name.
    .replace(/(\burl: [^\s?]*|\bhttps?:\/\/[^\s?'"]*)\?[^\s'")]*/g, "$1")
    .trim();
  return said === "" ? {} : { said };
};
// The extractor an ERROR line names, such as `kick:clip`; none reads as "".
const extractorOf = (line: string) => /^ERROR:\s*\[([^\]]+)\]/.exec(line)?.[1] ?? "";
export const classify = (stderr: ReadonlyArray<string>, probing = false): DownloaderError => {
  // A run that couldn't read its proxy's file or its links' (`writeRoute`,
  // `linkArgs`), as one held for a moment, or found the links' empty.
  const unread = stderr.find((l) => UNREAD.test(l.trimEnd()));
  if (unread !== undefined) return engineError("write", backoff, { raw: unread });
  const errors = errorLines(stderr);
  const read = errors.map((l) => l.replace(FILE_ERROR, "$1<file>"));
  const warned = (r: RegExp) => stderr.some((l) => l.startsWith("WARNING:") && r.test(l));
  const rule = errorTable.find(
    (r) =>
      read.some((l) => r.match.test(l) && (r.from === undefined || r.from.test(extractorOf(l)))) &&
      (r.warned === undefined || warned(r.warned)) &&
      (r.probing !== true || probing),
  );
  if (rule === undefined) {
    // FFmpeg ends each progress update with a bare `\r`, so one of its
    // lines can hold hundreds; an `ERROR:` line holds its own, which a
    // download error starts with one (`errorLines`).
    const lines = stderr
      .flatMap((l) => (l.startsWith("ERROR:") ? [l.replace(/\r/g, "")] : l.split("\r")))
      .filter((l) => l.trim() !== "" && l.trim() !== "ERROR:");
    // A bare `ERROR:` is the first half of a line `errorLines` joined.
    // A run that said only warnings before it died shows them.
    const said = lines.filter((l) => !l.startsWith("WARNING:"));
    const kept = said.length > 0 ? said : lines;
    const last = errors.at(-1) ?? "";
    return engineError("yt_dlp_error", probing && expected(last) ? siteAnswered : notReadable, {
      raw: kept
        .slice(-RAW_LINES)
        .map((l) => l.replace(FLAG_ADVICE, ""))
        .map((l) => (l.length > RAW_LINE_CHARS ? `${l.slice(0, RAW_LINE_CHARS)}…` : l))
        .join("\n"),
      ...wordsOf(last.replace(FLAG_ADVICE, "")),
    });
  }
  if (rule.outcome === "gone") return { _tag: "gone" };
  if (rule.outcome === "private") return { _tag: "gone", private: true };
  if (rule.outcome._tag === "backoff" && rule.outcome.unresolved !== undefined) {
    const named = errors.map(unresolvedIn).find((c) => c?.unresolved?.host !== undefined);
    return engineError(rule.code, named ?? rule.outcome);
  }
  const line = rule.keepsLine
    ? errors.find((_, i) => rule.match.test(read[i]!))?.replace(FLAG_ADVICE, "")
    : undefined;
  if (line === undefined) return engineError(rule.code, rule.outcome);
  return engineError(rule.code, rule.outcome, { raw: line, ...(rule.said ? wordsOf(line) : {}) });
};

// ---- Running yt-dlp.

// FFmpeg tunnels only through a proxy whose URL starts with a lowercase
// `http://` (libavformat/http.c): on any other, SOCKS, `https://` or
// `HTTP://`, it connects straight to the site and warns of nothing, outside
// the route.
const beyondFfmpeg = (route: Route) => route._tag === "proxy" && !route.url.startsWith("http://");

// A word as yt-dlp splits a value or a config file into words, like a shell's line.
const quoted = (v: string) => (/^[\w@%+=:,./-]+$/.test(v) ? v : `'${v.replace(/'/g, `'"'"'`)}'`);

// The config file every run of a proxied call reads its proxy from, in its
// scratch folder and deleted with it: a proxy's address may hold an account,
// which belongs on no command line.  yt-dlp goes on without a config file it
// can't open, as one a virus scanner on Windows holds, or finds empty, and so
// beside the route; the option the file defines last (`--alias`), which the
// command line then needs, ends such a run before it asks for anything.
const ROUTE_READ = "--arroxy-route";
const UNREAD = new RegExp(
  `no such option: ${ROUTE_READ}$|^ERROR: batch file .* could not be read$|error: You must provide at least one URL\\.$`,
);
const routeFile = (run: Run) => `${run.scratch}/route.conf`;
// Written before the call's first run, and whole even where the call ends meanwhile.
const writeRoute = (route: Route, run: Run) =>
  route._tag === "direct"
    ? Effect.void
    : writePrivate(
        routeFile(run),
        [
          "# coding: utf-8",
          `--proxy ${quoted(route.url)}`,
          `--alias ${ROUTE_READ} --no-update`,
          "",
        ].join("\n"),
      ).pipe(Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })));

// The arguments that give a run its `links`, in a file of the run's own: a
// link says what the person downloads, and may carry a key its site gave them.
// yt-dlp ends a run whose file it can't read, or finds empty.
const linkArgs = (run: Run, links: ReadonlyArray<string>) =>
  writeLinks(run.scratch, links).pipe(
    Effect.map((file) => ["--batch-file", file]),
    Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })),
  );

interface Tools {
  readonly ytdlp: ToolRef;
  readonly js: ToolRef;
  readonly node: string; // the JS runtime's executable
  readonly ffmpeg?: ToolRef;
}

const missingTool = (tool: string): SpawnError => ({
  _tag: "spawn_error",
  tool,
  reason: "not readied for this call",
});

const toolsOf = (run: Run, ffmpeg: boolean): Effect.Effect<Tools, SpawnError> => {
  const { "yt-dlp": ytdlp, "js-runtime": js, ffmpeg: ff } = run.tools;
  if (ytdlp === undefined) return Effect.fail(missingTool("yt-dlp"));
  if (js === undefined) return Effect.fail(missingTool("js-runtime"));
  const node = js.files["node"];
  if (node === undefined) return Effect.fail(missingTool("js-runtime"));
  if (ffmpeg && ff === undefined) return Effect.fail(missingTool("ffmpeg"));
  return Effect.succeed(ff === undefined ? { ytdlp, js, node } : { ytdlp, js, node, ffmpeg: ff });
};

/**
 * What keeps a run to the yt-dlp the manifest names: no config, plugin or
 * update of the user's, and no code from the internet.  A `--plugin-dirs`
 * after it loads only the folder it names.
 */
export const ISOLATION: ReadonlyArray<string> = [
  "--ignore-config",
  "--no-plugin-dirs",
  "--no-update",
  "--no-remote-components",
];
// Output in UTF-8 on Windows too (the facts above).
const UTF8_OUTPUT: ReadonlyArray<string> = ["--encoding", "utf-8"];
// The info whose streams have certificate checks among the input options of the
// FFmpeg yt-dlp may hand each to (`downloader_options.ffmpeg_args`).  FFmpeg 8.1
// and older check none unless told to (9.0 does), and the build macOS ships is
// 8.1, so the option is given whatever the build, with the certificate
// authorities yt-dlp trusts where its tool carries them (an own yt-dlp's, the
// build's or the OS's), as FFmpeg finds none of its own on macOS.  Only to a
// stream at an `https://` address: at any other FFmpeg knows no such option, and
// ends before it asks for anything.
const withChecks = (tools: Tools, info: Obj): Obj => {
  if (tools.ffmpeg === undefined) return info;
  const roots = tools.ytdlp.files["ca-certificates"];
  const checks = ["-tls_verify", "1", ...(roots === undefined ? [] : ["-ca_file", roots])];
  const checked = (f: Obj): Obj => {
    const url = str(f, "url") ?? "";
    // One with no protocol, as a subtitle, yt-dlp takes for a playlist by its name.
    const playlist = isPlaylist(f) || (!str(f, "protocol") && /\.m3u8(?:[?#]|$)/i.test(url));
    if (!playlist || !/^https:/i.test(url)) return f;
    // A format's own options take the place of the info's.
    const given = f["downloader_options"] ?? info["downloader_options"];
    const options = isObj(given) ? given : {};
    const args = options["ffmpeg_args"];
    return {
      ...f,
      downloader_options: {
        ...options,
        ffmpeg_args: [...(Array.isArray(args) ? args : []), ...checks],
      },
    };
  };
  const subtitles = info["subtitles"];
  return {
    ...info,
    ...(info["formats"] === undefined ? {} : { formats: objs(info, "formats").map(checked) }),
    ...(isObj(subtitles)
      ? {
          subtitles: Object.fromEntries(
            Object.keys(subtitles).map((tag) => [tag, objs(subtitles, tag).map(checked)]),
          ),
        }
      : {}),
  };
};

// The arguments every call starts with.  They shut out everything on the
// machine that could change what yt-dlp does (config files, plugins,
// self-update, components fetched at run time, other JS runtimes) and make
// its output plain lines.  Every call but a listing takes a link that also
// names a list as its item alone (`--no-playlist`).
const baseArgs = (a: {
  readonly route: Route;
  readonly run: Run;
  readonly tools: Tools;
  readonly spacing: number | undefined;
  readonly listing?: boolean;
  /** The language the run asks YouTube in (`titlesBeside`); left out, yt-dlp's own, English. */
  readonly titles?: string | undefined;
}): ReadonlyArray<string> => [
  ...ISOLATION,
  ...UTF8_OUTPUT,
  ...pluginArgs(a.run, a.tools.ytdlp),
  ...(a.listing === true ? [] : ["--no-playlist"]),
  ...(a.route._tag === "proxy"
    ? ["--config-locations", routeFile(a.run), ROUTE_READ]
    : ["--proxy", ""]),
  ...(a.titles === undefined ? [] : ["--extractor-args", `youtube:lang=${a.titles}`]),
  // yt-dlp hands some streams to FFmpeg, which can't use the route's proxy
  // (`beyondFfmpeg`); forced native, it keeps HLS and DASH to itself.  A
  // stream it hands over anyway, such as a manifest its own downloader
  // refuses, must fail rather than go out directly: FFmpeg's own proxy
  // option takes precedence over the environment variable yt-dlp sets, and
  // names loopback, never the site.
  ...(beyondFfmpeg(a.route)
    ? ["--downloader", "native", "--downloader-args", "ffmpeg_i:-http_proxy http://127.0.0.1:9"]
    : []),
  "--cache-dir",
  a.run.cacheDir,
  "--no-js-runtimes",
  "--js-runtimes",
  `node:${a.tools.node}`,
  // Without an FFmpeg of Arroxy's, a location that is no file: yt-dlp then uses
  // none, warning so (`NO_FFMPEG`), where with no location it looks for one.
  "--ffmpeg-location",
  a.tools.ffmpeg === undefined
    ? path.join(a.run.scratch, "no-ffmpeg")
    : (a.tools.ffmpeg.files["ffmpeg"] ?? a.tools.ffmpeg.dir),
  ...(a.run.cookies === undefined ? [] : ["--cookies", a.run.cookies.file]),
  ...(a.run.cookies?.userAgent === undefined ? [] : ["--user-agent", a.run.cookies.userAgent]),
  ...(a.spacing === undefined ? [] : ["--sleep-requests", String(a.spacing / 1000)]),
  "--color",
  "never",
  "--newline",
];

/**
 * The folder `--plugin-dirs` takes for Arroxy's site-proof provider
 * (`plugin/`), if `ytdlp` carries one: the tool carries it as its
 * `site-proof` file, in yt-dlp's plugin layout
 * (`<dir>/<package>/yt_dlp_plugins/extractor/<module>.py`).
 */
export const siteProofPlugins = (ytdlp: ToolRef): string | undefined => {
  const plugin = ytdlp.files["site-proof"];
  return plugin === undefined ? undefined : path.resolve(plugin, "../../../..");
};
// The provider, loaded only for a run that can answer it, since it waits
// on stdin for each answer.
const pluginArgs = (run: Run, ytdlp: ToolRef): ReadonlyArray<string> => {
  const plugins = siteProofPlugins(ytdlp);
  return run.siteProof === undefined || plugins === undefined ? [] : ["--plugin-dirs", plugins];
};
/**
 * What starts each line the provider asks on stderr, followed by its ask
 * as JSON (`{id, binding}`); the answer, `{id, proof?}`, goes to its stdin
 * as one line.
 */
export const SITE_PROOF = "[arroxy:site-proof] ";
const answerProof = (run: Run | undefined, running: Running, line: string) =>
  Effect.gen(function* () {
    let ask: { readonly id?: unknown; readonly binding?: unknown } = {};
    try {
      ask = JSON.parse(line.slice(SITE_PROOF.length)) as typeof ask;
    } catch {
      // Answered none all the same, so the provider never waits forever.
    }
    const proof =
      run?.siteProof === undefined || typeof ask.binding !== "string"
        ? Option.none()
        : yield* run.siteProof(ask.binding);
    const answer = Option.match(proof, {
      onNone: () => ({ id: ask.id }),
      onSome: (p) => ({ id: ask.id, proof: p }),
    });
    yield* Stream.run(Stream.make(JSON.stringify(answer)), running.stdin);
  });

// yt-dlp by name: its tool also carries the site-proof provider, and the
// certificate authorities it trusts (`ca-certificates`, certifi's file) when
// the build has them.  The FFmpeg yt-dlp starts for a part of a video, or an
// HLS stream it can't download itself, inherits its environment, and a
// download gives it `-tls_verify 1` and the same file (`withChecks`): the
// shipped build finds no certificate authorities on macOS, nor on a Linux
// without `ca-certificates`, so given the file in `SSL_CERT_FILE` as well it
// trusts what yt-dlp does, as does any OpenSSL FFmpeg of a user's own.
// Those options reach only the first URL FFmpeg opens: the playlists, keys
// and segments an HLS or DASH stream names are opened with a short list of
// copied options, TLS's not among them.  A build that checks nothing by
// default (FFmpeg 8.1, macOS's) carries an OpenSSL configuration in its
// pin's environment (`OPENSSL_CONF`) that makes every connection check, and
// it is passed on, and no more of that environment.
const commandOf = (tools: Tools, args: ReadonlyArray<string>, cwd: string): Command => {
  const roots = tools.ytdlp.files["ca-certificates"];
  const checks = tools.ffmpeg?.env?.["OPENSSL_CONF"];
  return {
    tool: tools.ytdlp,
    file: "yt-dlp",
    args,
    cwd,
    env: {
      ...(roots === undefined ? {} : { SSL_CERT_FILE: roots }),
      ...(checks === undefined ? {} : { OPENSSL_CONF: checks }),
      ...tools.js.env,
      ...tools.ytdlp.env,
    },
  };
};

// The sites whose extractors run `phantomjs`, by name, on some of their pages
// (yt-dlp 2026.12.12: `PhantomJSwrapper` in pornhub.py, iqiyi.py, douyutv.py).
const PHANTOMJS_SITES =
  /^https?:\/\/(?:[^/?#]+\.)?(?:pornhub(?:premium)?\.(?:com|net|org)|thumbzilla\.com|iq\.com|douyu(?:tv)?\.com)(?:[:/?#]|$)/i;
// The command of a look-up of `link` (`PROBING`).  Its verbose start asks for
// `rtmpdump` and `phantomjs` by name, only to say their versions, and at any
// other site a look-up uses no program but the JS runtime, which it is given
// by its path.
const lookUpOf = (
  tools: Tools,
  args: ReadonlyArray<string>,
  cwd: string,
  link: string,
): Command => ({
  ...commandOf(tools, args, cwd),
  ...(PHANTOMJS_SITES.test(link) ? {} : { needsNoPrograms: true as const }),
});

// What `--print-traffic` prints: not what a run has printed of its own.
const TRAFFIC = /^(?:send|reply|header): /;
// The note a probe's verbose run prints as its extractor asks the site for
// something (`[generic] hrrh23: Downloading webpage`), but yt-dlp's own
// `[info]` and `[download]` lines.  Not every request prints one, so their
// count is a lower bound, which is enough to catch a loop.
const REQUEST_NOTE = /^\[(?!info\]|download\])[^\]]+\] [^:]+: Downloading /;
// What a probe's run passes: verbose, so its request notes print; one
// retry at most of a request its HTTP downloader makes (`--retries`), which
// a probe seldom does, and of a page its extractor couldn't read
// (`--extractor-retries`), since Sites backs off itself; and 30 s, a little
// looser than yt-dlp's default 20 s, before it gives up on a connection
// that sends nothing, well inside Sites' silence ceiling.  yt-dlp sleeps
// inside a probe only for `--sleep-requests`, the spacing Sites allows for,
// and briefly between retries: it waits out no rate limit.
const PROBING = ["-v", "--retries", "1", "--extractor-retries", "1", "--socket-timeout", "30"];

// The link a verbose run's last extractor read, and that extractor.
interface Reading {
  readonly extractor: string;
  readonly link: string;
}
// YouTube's player for other sites' pages, which it serves from a host of its
// own: the same videos, by the same service.
const NOCOOKIE = /^https?:\/\/(?:www\.)?youtube-nocookie\.com\//i;
// What a failed probe means (`classify`), with where it stopped, if the
// extractor that failed is the one whose link the run named last: one that
// fails while it is set up has named none.  A link yt-dlp packed more into for
// its next extractor (`smuggle_url`), as the page a Vimeo video may be played
// on, is none to ask for alone, but its host is still who asked to slow down.
// A 403 to a link that names a file and that no extractor of its site's reads
// says so (`oneFile`): it may be that link's alone.
export const probeFailed = (ran: {
  readonly stderr: ReadonlyArray<string>;
  readonly reading: Reading | undefined;
}): DownloaderError => {
  const e = classify(ran.stderr, true);
  const { reading } = ran;
  if (
    e._tag === "spawn_error" ||
    reading === undefined ||
    extractorOf(errorLines(ran.stderr).at(-1) ?? "") !== reading.extractor
  )
    return e;
  const link = reading.link.replace(NOCOOKIE, "https://www.youtube.com/");
  const packed = link.includes("#__youtubedl_smuggle");
  const stopped = packed ? {} : { stoppedAt: link };
  if (e._tag !== "engine_error" || e.class._tag !== "cooldown") return { ...e, ...stopped };
  const host = URL.canParse(link) ? new URL(link).hostname : "";
  const oneFile =
    !packed && e.class.blocked === true && reading.extractor === "generic" && namesFile(link);
  return {
    ...e,
    class: { ...e.class, ...(oneFile ? { oneFile } : host === "" ? {} : { host }) },
    ...stopped,
  };
};

// `requests`: the probe's, raised by each request note.  `said`: given each line
// of stderr, answers what is kept of it, if anything.
const runOnce = <E>(
  spawner: Spawner["Service"],
  command: Command,
  onLine: (line: string) => Effect.Effect<void, E>,
  run?: Run,
  requests?: RequestCount,
  said: (line: string) => Effect.Effect<string | undefined, E> = Effect.succeed,
) =>
  Effect.gen(function* () {
    const p = yield* spawner.spawn(command);
    const stderr: Array<string> = [];
    let printed = false;
    // Inside a Python traceback, which verbose output (`-v`) prints after an
    // `ERROR:` line.
    let trace = false;
    // What verbose output holds that is no one's error: the tool's own account
    // of the run, with its command line and proxy, and the traceback of each
    // error, which would push the error out of a failure's last lines.
    // The link a verbose run names as each extractor starts, which may
    // carry a key the site gave its owner, is left out too, and the last one
    // kept apart (`reading`).
    let reading: Reading | undefined;
    const own = (l: string) => {
      if (l.startsWith("[debug] ") || NO_FFMPEG.test(l)) return true;
      const starts = /^\[([^\]]+)\] Extracting URL: (.+)$/.exec(l);
      if (starts !== null) {
        reading = { extractor: starts[1]!, link: starts[2]! };
        return true;
      }
      if (l.startsWith("Traceback (most recent call last):")) return (trace = true);
      if (/^(?:During handling of the above exception|The above exception was)/.test(l))
        return true;
      if (!trace) return false;
      if (l !== "" && !/^\s/.test(l)) trace = false;
      return true;
    };
    const [, , exit] = yield* Effect.all(
      [
        Stream.runForEach(p.stdout, (l) =>
          Effect.suspend(() => {
            if (!TRAFFIC.test(l)) printed = true;
            return onLine(l);
          }),
        ),
        Stream.runForEach(p.stderr, (l) =>
          l.startsWith(SITE_PROOF)
            ? answerProof(run, p, l)
            : own(l)
              ? Effect.void
              : Effect.andThen(
                  requests !== undefined && REQUEST_NOTE.test(l) ? requests.one : Effect.void,
                  Effect.map(said(l), (kept) => {
                    if (kept !== undefined) stderr.push(kept);
                  }),
                ),
        ),
        p.exit,
      ],
      { concurrency: "unbounded" },
    );
    return { exit, stderr, printed, reading: reading as Reading | undefined };
  });
// What yt-dlp says of the location `baseArgs` gives a call that needs no FFmpeg.
const NO_FFMPEG =
  /^WARNING: ffmpeg-location .*[\\/]no-ffmpeg does not exist! Continuing without ffmpeg/;
const CHALLENGE = /caused by Cloudflare anti-bot challenge/i;
// How the generic extractor goes out as a browser: its TLS fingerprint and
// headers, through the curl_cffi every pinned build bundles.
const IMPERSONATE = ["--extractor-args", "generic:impersonate"];
// Reddit's own extractor impersonates only its session request; the whole
// probe of a Reddit link goes out as a browser, through the curl_cffi every
// pinned build bundles, since gallery-dl's and yt-dlp's maintainers report
// Reddit blocking a client without a browser's TLS fingerprint (a signed-in
// probe of one video passed without it on 2026-11-29).
const REDDIT_HOST = /(?:^|\.)(?:reddit\.com|redd\.it)$/i;
// As the browser the sign-in came from, Firefox's or else Chrome's, so the
// fingerprint and the user agent it sends agree.
const impersonationFor = (link: string, run: Run): ReadonlyArray<string> => {
  try {
    if (!REDDIT_HOST.test(new URL(link).hostname)) return [];
  } catch {
    return [];
  }
  return ["--impersonate", /Firefox\//.test(run.cookies?.userAgent ?? "") ? "firefox" : "chrome"];
};

// Runs yt-dlp to its exit, handing each stdout line to `onLine`, and
// answers its exit code and stderr.  Given its attempt's `run`, one that
// goes out anonymous and meets an anti-bot challenge before it printed
// anything runs once more as a browser, after the run's spacing; a
// challenge met again, which then reads as a plain 403, is reported as the
// first, the client's.  A signed-in run never does: its sign-in's clearance
// is bound to the user agent it came with.
const runYtdlp = <E>(
  spawner: Spawner["Service"],
  command: Command,
  onLine: (line: string) => Effect.Effect<void, E>,
  run?: Run,
  requests?: RequestCount,
  said?: (line: string) => Effect.Effect<string | undefined, E>,
) =>
  Effect.gen(function* () {
    const first = yield* runOnce(spawner, command, onLine, run, requests, said);
    if (
      run === undefined ||
      run.cookies !== undefined ||
      first.exit === 0 ||
      first.printed ||
      !errorLines(first.stderr).some((l) => CHALLENGE.test(l))
    )
      return first;
    const spacing = yield* run.spacing.get;
    if (spacing !== undefined) yield* Effect.sleep(Duration.millis(spacing));
    const again = yield* runOnce(
      spawner,
      // The impersonating client prints its traffic in another form, with
      // the cookies among it: the redirect is then not learned.
      {
        ...command,
        args: [...IMPERSONATE, ...command.args.filter((a) => a !== "--print-traffic")],
      },
      onLine,
      run,
      requests,
      said,
    );
    return again.exit !== 0 && errorLines(again.stderr).some((l) => /HTTP Error 403/.test(l))
      ? first
      : again;
  });

// ---- The offer.

const isObj = (j: Json | undefined): j is Obj =>
  typeof j === "object" && j !== null && !Array.isArray(j);
const str = (o: Obj, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" && v !== "" ? v : undefined;
};
const num = (o: Obj, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
// What a format measures, above zero: a site that doesn't know says 0, or -1
// as Wikimedia does of its streams' bitrates, from which yt-dlp works out a
// size below zero.
const measure = (o: Obj, k: string): number | undefined => {
  const v = num(o, k);
  return v !== undefined && v > 0 ? v : undefined;
};
const int = (o: Obj, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isSafeInteger(v) ? v : undefined;
};
const objs = (o: Obj, k: string): ReadonlyArray<Obj> => {
  const v = o[k];
  return Array.isArray(v) ? v.filter(isObj) : [];
};

// Endings of files that hold sound alone, and of the other media files.
const soundOnly =
  /^(?:3ga|aac|ac3|aif|aiff|alac|ape|au|dts|f4a|f4b|flac|m4a|m4b|m4r|mka|mp2|mp3|mpga|oga|opus|spx|wav|weba|wma)$/;
const pictured =
  /^(?:3g2|3gp|asf|avi|divx|f4v|flv|m2t|m2ts|m2v|m4v|mk3d|mkv|mov|mp4|mpe|mpeg|mpg|mxf|ogg|ogm|ogv|ogx|qt|rm|ts|vob|webm|wmv)$/;
const isMedia = (ext: string) => soundOnly.test(ext) || pictured.test(ext);
// The ending of the file a link's path names, never its host's (`https://a.mov`).
const endingOf = (link: string) =>
  /^[^/?#]+\/\/[^/?#]+\/[^?#]*\.([a-z0-9]+)(?:[?#]|$)/i.exec(link)?.[1]?.toLowerCase();
const namesFile = (link: string) => fileOfLink(link) !== undefined || isMedia(endingOf(link) ?? "");
// What an answer tells of the item, never of its file.  yt-dlp lays the format
// it fetches over the item, so a list left in the format would undo a change
// made to the item's own, as the one thumbnail a fetch asks for.
const ofItem = new Set([
  "automatic_captions",
  "chapters",
  "description",
  "subtitles",
  "thumbnails",
]);
// A line of JSON yt-dlp printed, each item in it with its formats listed.  An
// extractor that found one address gives it as the item's own `url`, with no
// list, and yt-dlp takes the item itself as its one format, yet leaves that
// out of what it prints (YoutubeDL.py, `process_video_result`, yt-dlp
// 2026.10.26).  So does the generic one, as `direct`, for any bytes that are no
// page and that the site gives no media type: they are media where the address
// ends as a media file's does, in capitals too (`GX010001.MP4`), which yt-dlp
// doesn't know; a file (`directFileOf`) or unknown where yt-dlp knows no such
// ending; and nothing to fetch where it knows one of another kind, as a
// subtitle's.
const answerOf = (line: string): Json => withFormats(JSON.parse(line) as Json);
const withFormats = (j: Json): Json => {
  if (!isObj(j)) return j;
  if (Array.isArray(j["entries"])) return { ...j, entries: j["entries"].map(withFormats) };
  const url = str(j, "url");
  const named = str(j, "ext");
  const ending = endingOf(url ?? "");
  const ext = named === "unknown_video" && ending !== undefined && isMedia(ending) ? ending : named;
  if (
    (str(j, "_type") ?? "video") !== "video" ||
    j["formats"] !== undefined ||
    url === undefined ||
    ext === undefined ||
    (j["direct"] === true && ext !== "unknown_video" && !isMedia(ext))
  )
    return j;
  const unsaid = j["vcodec"] === undefined || j["vcodec"] === null;
  return {
    ...j,
    formats: [
      {
        ...Object.fromEntries(Object.entries(j).filter(([k]) => !ofItem.has(k))),
        format_id: str(j, "format_id") ?? "0",
        ext,
        ...(unsaid && soundOnly.test(ext) ? { vcodec: "none" } : {}),
      },
    ],
  };
};

// Drops the keys whose value is undefined, as exact optional properties want.
const compact = <T extends object>(o: { [K in keyof T]: T[K] | undefined }): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const kbits = (v: number | undefined) => (v === undefined ? undefined : Math.round(v * 1000));
const whole = (v: number | undefined) => (v === undefined ? undefined : Math.round(v));
// A format's approximate size, only where yt-dlp gives no exact one: its
// estimate, else, as for YouTube's HLS streams, its bitrate (kbit/s) over
// the item's length (s).  An HLS bitrate is often the manifest's peak, so
// that may run high.
const approxOf = (f: Obj, seconds: number | undefined) => {
  if (measure(f, "filesize") !== undefined) return undefined;
  const tbr = measure(f, "tbr");
  return (
    measure(f, "filesize_approx") ??
    (tbr === undefined || seconds === undefined ? undefined : (tbr * 1000 * seconds) / 8)
  );
};
const flag = (b: boolean) => (b ? true : undefined);
const yearOf = (d: string | undefined) => {
  const m = d === undefined ? null : /^(\d{4})\d{4}$/.exec(d);
  return m === null ? undefined : Number(m[1]);
};

// YouTube's preference for the track it marks original, and for the
// default one (yt-dlp's youtube/_video.py).
const ORIGINAL_PREFERENCE = 10;
const DEFAULT_PREFERENCE = 5;

// The protocols yt-dlp fetches over HTTP itself (or, for `m3u8` on an
// `http://` proxy, through FFmpeg, which honors that proxy).  Any other, such as
// RTMP, RTSP or MMS, goes to rtmpdump or FFmpeg outside the proxy.
const OVER_HTTP = new Set([
  "http",
  "https",
  "m3u8",
  "m3u8_native",
  "http_dash_segments",
  "http_dash_segments_generator",
  "ism",
  "f4m",
]);
// What the site holds against a format: the flaw its note names, and its
// demotion from yt-dlp's `preference`, which extractors set below zero for
// a worse copy (YouTube −10 for damaged, −2 for the 3GP stream 17; TikTok
// −2 watermarked against −1).
const flawOf = (
  f: Obj,
  note: string,
): { readonly flaw?: Format["flaw"]; readonly demoted?: number } => {
  const preference = num(f, "preference") ?? 0;
  return compact<{ readonly flaw?: Format["flaw"]; readonly demoted?: number }>({
    flaw: /\bDAMAGED\b/.test(note)
      ? ("damaged" as const)
      : /watermark/i.test(note)
        ? ("watermarked" as const)
        : undefined,
    demoted: preference < 0 ? -preference : undefined,
  });
};

// The protocols that fetch a format in pieces rather than as one file.
const SEGMENTED = new Set([
  "m3u8",
  "m3u8_native",
  "http_dash_segments",
  "http_dash_segments_generator",
  "ism",
  "f4m",
]);
const protocolOf = (f: Obj) =>
  str(f, "protocol") ?? /^([a-z][\w+.-]*):/i.exec(str(f, "url") ?? "")?.[1]?.toLowerCase();

// Whether a format is an HLS playlist's.
const isPlaylist = (f: Obj) => protocolOf(f)?.startsWith("m3u8") === true;

// Whether the attempt fetches a format yt-dlp lists: not a storyboard, not
// one the site serves only with DRM, and, on a proxy route, not one whose
// protocol would leave the proxy.
const fetchable = (route: Route) => (f: Obj) =>
  f["has_drm"] !== true &&
  !/storyboard/i.test(str(f, "format_note") ?? "") &&
  !(f["vcodec"] === "none" && f["acodec"] === "none") &&
  (route._tag === "direct" || OVER_HTTP.has(protocolOf(f) ?? ""));

// A format that is a short piece of the item: SoundCloud's 30 seconds of a
// Go+ track, which yt-dlp marks in its id alone and downloads as if whole.
const isPreview = (info: Obj) => {
  const soundcloud = /^soundcloud/i.test(str(info, "extractor") ?? "");
  return (f: Obj) => soundcloud && /(?:^|_)preview(?:-\d+)?$/.test(str(f, "format_id") ?? "");
};
// Whether the site gave only a preview of the item: every format is one, or
// yt-dlp warned so, as of Bilibili's supporter-only videos and its episodes
// for premium members (bilibili.py, 2026.12.12).
const onlyPreview = (info: Obj, stderr: ReadonlyArray<string>) => {
  const formats = objs(info, "formats");
  return (
    (formats.length > 0 && formats.every(isPreview(info))) ||
    stderr.some((l) =>
      /^WARNING: \[Bili.*(?:only the preview will be extracted|Only preview format is available)/i.test(
        l,
      ),
    )
  );
};

// The extractors that read each artist from a field or a separator of the
// site's own.  Any other's `artists` may be a line cut at its commas, by
// yt-dlp (`_deprecated_multivalue_fields`) or by the extractor, as TikTok's
// and JioSaavn's.
const LISTS_ARTISTS: ReadonlySet<string> = new Set([
  "Youtube",
  "IdagioTrack",
  "MonsterSirenHypergryphMusic",
]);
// The site's artists one by one, where it lists several and `artist`, the
// line shown, is made of the same names (yt-dlp joins them with `, `, a
// name's own commas full-width).
const artistsOf = (info: Obj): ReadonlyArray<string> | undefined => {
  const listed = info["artists"];
  if (!Array.isArray(listed) || !LISTS_ARTISTS.has(str(info, "extractor_key") ?? ""))
    return undefined;
  const names = listed.filter((a): a is string => typeof a === "string" && a.trim() !== "");
  const line = names.map((a) => a.replaceAll(",", "\uff0c")).join(", ");
  return names.length > 1 && (str(info, "artist") ?? line) === line ? names : undefined;
};
// A field yt-dlp gives both as a list and as a line: the one value as the
// site wrote it, since the line has its commas full-width, else the line.
const lineOf = (info: Obj, line: string, list: string): string | undefined => {
  const values = info[list];
  const only = Array.isArray(values) && values.length === 1 ? values[0] : undefined;
  return typeof only === "string" && only !== "" ? only : str(info, line);
};

// The catalog from yt-dlp's own fields: `track` is the track's title, so
// the number is `track_number`; a show is yt-dlp's `series`; the year is
// the release's, never the upload's.  A SoundCloud playlist's rows name its
// maker as the album's artist, which is no fact of the song's.
const catalogOf = (info: Obj): Catalog => {
  const artists = info["artists"];
  const category = Array.isArray(info["categories"]) ? info["categories"][0] : undefined;
  return compact<Catalog>({
    title: str(info, "title"),
    uploader: str(info, "uploader"),
    date: dayOf(str(info, "upload_date")),
    artist:
      str(info, "artist") ??
      (Array.isArray(artists) && artists.length > 0 ? artists.join(", ") : undefined),
    album: str(info, "album"),
    track: int(info, "track_number"),
    show: str(info, "series"),
    season: int(info, "season_number"),
    episode: int(info, "episode_number"),
    year: int(info, "release_year") ?? yearOf(str(info, "release_date")),
    category: typeof category === "string" && category !== "" ? category : undefined,
    artists: artistsOf(info),
    albumArtist:
      info["album_type"] === "playlist" ? undefined : lineOf(info, "album_artist", "album_artists"),
    releaseDate: dayOf(str(info, "release_date")),
    songTitle: str(info, "track"),
    genre: lineOf(info, "genre", "genres"),
  });
};

// yt-dlp's `determine_ext`: the URL path's last dot-suffix when it is
// alphanumeric, which is what yt-dlp names a thumbnail's file by.
const extOf = (url: string | undefined, fallback: string): string => {
  const guess = (url ?? "").split("?")[0]!.split(".").pop() ?? "";
  return /^[A-Za-z0-9]+$/.test(guess) ? guess : fallback;
};

// A subtitle key as yt-dlp lists it: a BCP 47 language (its primary,
// script and region subtags) and the site's own name for a further track
// of it after them, such as YouTube's `en-nP7-2PuUl7o`; some extractors
// join the subtags with `_` (`en_US`).  `-orig` marks YouTube's speech
// recognition in the spoken language.
const SUBTITLE_KEY = /^([a-z]{2,3})((?:-[a-z]{4})?)((?:-(?:[a-z]{2}|\d{3}))?)(?:-(.+))?$/i;
interface SubtitleTrack {
  readonly key: string; // yt-dlp's
  readonly automatic: boolean;
  readonly part: Part;
  readonly entries: ReadonlyArray<Obj>; // its files, one per type
}
const subtitleOf = (key: string, automatic: boolean): Part | undefined => {
  const m = SUBTITLE_KEY.exec(key.replace(/_/g, "-").replace(/-orig$/, ""));
  if (m === null) return undefined; // not a language: `live_chat`, `danmaku`
  const language = `${m[1]}${m[2]}${m[3]}`.toLowerCase();
  return {
    id: subtitlePartId({ language, automatic, ...(m[4] === undefined ? {} : { variant: m[4] }) }),
    kind: "subtitle",
    language: languageNow(language),
    automatic,
  };
};

// The language the item is spoken in, as yt-dlp knows it, or undefined.
// On YouTube only its `-orig` speech recognition says it; elsewhere the
// item's `language`, unless the extractor fills it in whatever the item
// says (`und`; PeerTube's and Reddit's `en`).
const spokenLanguageOf = (info: Obj): string | undefined => {
  if (str(info, "extractor_key") === "Youtube") {
    const auto = info["automatic_captions"];
    const orig = isObj(auto) ? Object.keys(auto).find((k) => k.endsWith("-orig")) : undefined;
    return orig === undefined ? undefined : subtitleOf(orig, true)?.language;
  }
  const said = str(info, "language")?.toLowerCase();
  if (said === undefined || said === "und") return undefined;
  if (said === "en" && ["PeerTube", "Reddit"].includes(str(info, "extractor_key") ?? ""))
    return undefined;
  return subtitleOf(said, false)?.language;
};
const primary = (language: string) => language.split("-")[0];

// The item's subtitle tracks: every uploaded one, and of the automatic
// ones only those in the spoken language, never a machine translation
// (any whose URL asks for one with `tlang`).  On a proxy route, only files
// fetched over HTTP.  Two keys naming one track keep the first: YouTube's
// `-orig` one over its plain alias.  A track in the spoken language
// (`spokenLanguageOf`), its primary subtag compared, says so.
const subtitlesOf = (info: Obj, route: Route): ReadonlyArray<SubtitleTrack> => {
  const tracks = new Map<string, SubtitleTrack>();
  const spoken = spokenLanguageOf(info);
  const add = (from: string, automatic: boolean) => {
    const byKey = info[from];
    if (!isObj(byKey)) return;
    const keys = Object.keys(byKey);
    const ordered = automatic
      ? [...keys.filter((k) => k.endsWith("-orig")), ...keys.filter((k) => !k.endsWith("-orig"))]
      : keys;
    for (const key of ordered) {
      const list = byKey[key];
      const entries = (Array.isArray(list) ? list.filter(isObj) : []).filter(
        (e) =>
          str(e, "ext") !== undefined &&
          (route._tag === "direct" || OVER_HTTP.has(protocolOf(e) ?? "")),
      );
      if (entries.length === 0 || entries.some((e) => /[?&]tlang=/.test(str(e, "url") ?? "")))
        continue;
      const found = subtitleOf(key, automatic);
      if (found === undefined || tracks.has(found.id)) continue;
      const part =
        spoken !== undefined && primary(found.language!) === primary(spoken)
          ? { ...found, inSpokenLanguage: true as const }
          : found;
      const name = entries.map((e) => str(e, "name")).find((n) => n !== undefined);
      tracks.set(part.id, {
        key,
        automatic,
        part: name === undefined ? part : { ...part, title: name },
        entries,
      });
    }
  };
  add("subtitles", false);
  add("automatic_captions", true);
  return [...tracks.values()];
};
const subtitleFormatId = (t: SubtitleTrack, ext: string) =>
  `${t.automatic ? "auto" : "sub"}:${t.key}:${ext}`;

// A song's words, which yt-dlp's music extractors list among the subtitles,
// under a key that names no language: `lyrics` at NetEase Cloud Music,
// `origin` at QQ Music, ZingMP3 and Bilibili's audio.  NetEase's
// `lyrics_translated` and `lyrics_merged` hold a translation, so are never
// taken.  On a proxy route, only a file fetched over HTTP, or words the
// answer itself holds.
const LYRICS_KEYS = ["lyrics", "origin"];
const lyricsOf = (info: Obj, route: Route): Obj | undefined => {
  const byKey = info["subtitles"];
  if (!isObj(byKey)) return undefined;
  return LYRICS_KEYS.flatMap((key) => objs(byKey, key)).find(
    (e) =>
      str(e, "ext") === "lrc" &&
      (str(e, "data") !== undefined ||
        route._tag === "direct" ||
        OVER_HTTP.has(protocolOf(e) ?? "")),
  );
};
const LYRICS_FORMAT = "lyrics:lrc";

const ms = (seconds: number | undefined) =>
  seconds === undefined ? undefined : Math.round(seconds * 1000);

const chaptersOf = (info: Obj): ReadonlyArray<Chapter> | undefined => {
  const list = objs(info, "chapters").flatMap((c) => {
    const start = ms(num(c, "start_time"));
    return start === undefined
      ? []
      : [compact<Chapter>({ start, end: ms(num(c, "end_time")), title: str(c, "title") ?? "" })];
  });
  return list.length === 0 ? undefined : list;
};

// The thumbnails in yt-dlp's order, the best last, each with an id: one
// yt-dlp gave, else its place, as yt-dlp numbers them.
const thumbnailsOf = (info: Obj): ReadonlyArray<Obj & { readonly id: string }> =>
  objs(info, "thumbnails")
    .map((t, i) => ({ ...t, id: str(t, "id") ?? String(i) }))
    .filter((t) => str(t, "url") !== undefined);
const thumbnailExt = (t: Obj) => str(t, "ext") ?? extOf(str(t, "url"), "jpg");
// The thumbnails an offer lists, an item's or a list's.
const offeredThumbnails = (info: Obj): ReadonlyArray<Thumbnail> =>
  thumbnailsOf(info).map((t) =>
    compact<Thumbnail>({
      id: t.id,
      ext: thumbnailExt(t),
      width: whole(num(t, "width")),
      height: whole(num(t, "height")),
      url: str(t, "url"),
    }),
  );

// An Instagram post's pictures, as yt-dlp's extractor reads the post signed
// out: it makes a format of a video alone, so a picture is an entry with no
// format and no duration (a video that came with no format has one), whose
// `thumbnails` hold its sizes, the last the original, as yt-dlp's own
// `thumbnail` is: it sorts them by their links, and the original's link,
// with no size in it, sorts last.  A post
// of pictures is one item whose parts are its images, as gallery-dl offers
// it signed in; a post that holds videos too is a list of kind `post`, its
// images the list's own parts and its videos its entries
// (ARCHITECTURE.md, Engines, "A post's video hosted at the post's own site").
const INSTAGRAM_POST =
  /^https?:\/\/(?:[^/]+\.)?instagram\.com\/(?:[^/]+\/)?(?:p|reels?|tv)\/[^/?#]+/i;
interface Still {
  // Its place among the post's entries from 1, as gallery-dl numbers a
  // file, which its format's id is.
  readonly index: number;
  readonly id: string;
  readonly thumbnail: Obj & { readonly id: string };
}
const stillsOf = (info: Obj): ReadonlyArray<Still> =>
  (str(info, "_type") === "playlist" ? objs(info, "entries") : [info]).flatMap((row, at) => {
    const thumbnail =
      str(row, "extractor_key") === "Instagram" &&
      objs(row, "formats").length === 0 &&
      num(row, "duration") === undefined
        ? thumbnailsOf(row).at(-1)
        : undefined;
    return thumbnail === undefined
      ? []
      : [{ index: int(row, "playlist_index") ?? at + 1, id: str(row, "id") ?? "", thumbnail }];
  });
// What an item of pictures keeps, which a fetch loads: each picture's id and
// its original size, under the post's own fields.
const stillsData = (info: Obj, stills: ReadonlyArray<Still>, dump: Dump): Obj => {
  const first = objs(info, "entries")[0] ?? info;
  const post = compact<Obj>({
    _type: "playlist",
    extractor_key: "Instagram",
    id: str(info, "id") ?? str(first, "id"),
    webpage_url: str(info, "webpage_url"),
    title: str(info, "title"),
    uploader: str(first, "uploader"),
    uploader_id: str(first, "uploader_id"),
    channel: str(first, "channel"),
    description: str(first, "description"),
    timestamp: num(first, "timestamp"),
    upload_date: str(first, "upload_date"),
    entries: stills.map((s) => ({
      id: s.id,
      extractor_key: "Instagram",
      // Its place among the post's entries, which `stillsOf` reads back.
      playlist_index: s.index,
      thumbnails: [s.thumbnail],
    })),
  });
  return keptData(post, dump);
};
const stillsOffer = (info: Obj, link: string, stills: ReadonlyArray<Still>): Offer => {
  const first = objs(info, "entries")[0] ?? info;
  const description = str(first, "description");
  const ids = stills.map((_, i) => partId("image", { n: i + 1 }));
  return compact<Offer>({
    link: str(info, "webpage_url") ?? link,
    catalog: catalogOf({ ...first, ...info }),
    parts: ids.map((id) => ({ id, kind: "image" as const })),
    formats: stills.map((s, i) =>
      compact<Format>({
        id: String(s.index),
        carries: [ids[i]!],
        container: thumbnailExt(s.thumbnail),
        width: whole(num(s.thumbnail, "width")),
        height: whole(num(s.thumbnail, "height")),
      }),
    ),
    outputs: description === undefined ? ["media"] : ["media", "description"],
    description,
  });
};

// One sound track as its formats mark it, each mark from any of them.
interface SoundTrack {
  readonly language: string;
  readonly original: boolean;
  readonly isDefault: boolean;
  readonly aiDubbed: boolean;
  readonly audioDescription: boolean;
}
// YouTube lists its streamed sound 233 and 234 with no codec or bitrate.
// A capture (yt-dlp 2026.10.26, 2026-11-18, ffprobe of the downloads)
// found them the direct 139's HE-AAC and 140's AAC-LC, each at a bitrate
// just below its direct twin's.  So each takes its codec from that capture
// and its bitrate from the twin it lists, never more: the planner keeps the
// direct file first, as an equal rate falls to the site's order, which
// lists the twin after.  With no twin listed, the bitrate stays unknown.
const YOUTUBE_HLS_SOUND = new Map([
  ["233", { twin: "139", acodec: "mp4a.40.5" }],
  ["234", { twin: "140", acodec: "mp4a.40.2" }],
]);
const itagOf = (f: Obj) => (str(f, "format_id") ?? "").split("-");
const filledSound = (info: Obj): ((f: Obj) => Obj) => {
  if (str(info, "extractor_key") !== "Youtube") return (f) => f;
  const all = objs(info, "formats");
  return (f) => {
    const fill = YOUTUBE_HLS_SOUND.get(itagOf(f)[0] ?? "");
    if (fill === undefined || str(f, "acodec") !== undefined || !SEGMENTED.has(protocolOf(f) ?? ""))
      return f;
    // The twin is the same track's copy, by its language: yt-dlp numbers a
    // repeated id (`233-0`, `139-0`) after its own sort, so one number can
    // name another language in each itag.  Never a DRC or upscaled copy.
    const rates = all
      .filter((t) => {
        const [itag, ...rest] = itagOf(t);
        return (
          itag === fill.twin &&
          !rest.some((r) => r === "drc" || r === "sr") &&
          str(t, "language") === str(f, "language")
        );
      })
      .flatMap((t) => num(t, "abr") ?? []);
    const rate = rates.length === 0 ? undefined : Math.min(...rates);
    return { ...f, acodec: fill.acodec, ...(rate === undefined ? {} : { abr: rate, tbr: rate }) };
  };
};

// What YouTube says a sound format's track is, from the content tags on
// its link: `original`, `dubbed`, `dubbed-auto` for an AI dub, or
// `descriptive` for one with the picture described.  A direct
// copy's link has them in its query (`xtags=acont%3Ddubbed-auto%3Alang%3Dde-DE`),
// a streamed copy's among the `;`-joined params of a path segment
// (`sgoap/…%3Bxtags%3Dacont%3Ddubbed-auto:lang%3Dde-DE`).  yt-dlp 2026.11.23
// copies none of it into a field.
const contentOf = (f: Obj): string | undefined => {
  let link: URL;
  try {
    link = new URL(str(f, "url") ?? "");
  } catch {
    return undefined;
  }
  const tags =
    link.searchParams.get("xtags") ??
    link.pathname
      .split("/")
      .flatMap((segment) => {
        try {
          return decodeURIComponent(segment).split(";");
        } catch {
          return [];
        }
      })
      .find((p) => p.startsWith("xtags="))
      ?.slice("xtags=".length);
  return tags
    ?.split(":")
    .find((t) => t.startsWith("acont="))
    ?.slice("acont=".length);
};

// A file of an archive.org item by its own link, as a link to it names it:
// archiveorg.py gives its files none of their own and the id
// `<identifier>/<file>`, and yt-dlp hands each the item's page as its
// `webpage_url`, so an offer of the file would name the item.
const archivedLink = (info: Obj): string | undefined => {
  const id = str(info, "id");
  return str(info, "extractor_key") === "ArchiveOrg" && id?.includes("/") === true
    ? `https://archive.org/details/${id.split("/").map(encodeURIComponent).join("/")}`
    : undefined;
};

// The file a link leads straight to, where it is no media.  For bytes that are
// no page and that the site gives no media type, yt-dlp's generic extractor
// answers `direct` with the address alone (`answerOf`), its ending
// `unknown_video` where the address's isn't on yt-dlp's own list (generic.py and
// `_UnsafeExtensionError`, yt-dlp 2026.10.26), and passes on neither the site's
// type nor its file name.  A real video served as bare bytes answers the same
// way, so an address makes one only by an ending known to be a file's: that of
// the address the link led to, else the link's.  Once its site was asked
// (`askedFile`), what it said goes first (`fileServed`).
const barely = (info: Obj): Obj | undefined => {
  const [format, ...others] = objs(info, "formats");
  return info["direct"] === true &&
    others.length === 0 &&
    format !== undefined &&
    str(format, "ext") === "unknown_video"
    ? format
    : undefined;
};
const directFileOf = (info: Obj, link: string): NonNullable<Offer["file"]> | undefined => {
  const format = barely(info);
  if (format === undefined) return undefined;
  const said = info[SAID];
  return isObj(said)
    ? (said as unknown as NonNullable<Offer["file"]>)
    : (fileOfLink(str(format, "url") ?? "") ?? fileOfLink(link));
};
// The field an info keeps its file's name in, as its site was asked for it.
const SAID = "arroxy_file";

// The info of a link that leads straight to bytes yt-dlp can't name, with what
// one small request of the adapter's own learns of them: the file's name, its
// sort and size, and whether a stopped download of it can go on; or that the
// site's own name for them is a video's or a sound's.  Of a site that doesn't
// answer it, only what the link names.
const askedFile = (info: Obj, link: string, run: Run): Effect.Effect<Obj> => {
  const format = barely(info);
  const from = format === undefined ? undefined : askedOf(run, format);
  if (info[SAID] !== undefined || format === undefined || from === undefined)
    return Effect.succeed(info);
  return lookAt(from).pipe(
    Effect.map((l) => fileSaid(info, format, l, [from.url, link])),
    // Asked once more: a passing refusal would take the file for a video.
    Effect.retry({
      times: 1,
      while: (e) => (e._tag === "NoAnswer" ? e.reached : !usedUp(e.status)),
    }),
    // What the link itself names, kept with the info, which holds no link.
    Effect.orElseSucceed((): Obj => {
      const file = fileOfLink(from.url) ?? fileOfLink(link);
      return file === undefined ? info : { ...info, [SAID]: { ...file } };
    }),
  );
};
// The info of a link straight to a video or a sound, whose size yt-dlp's generic
// extractor leaves out (`direct`, yt-dlp 2026.12.12), with the size its site
// says; as it was where the site says none, or answers with a page (`isPage`).
const sizedFile = (info: Obj, run: Run): Effect.Effect<Obj> => {
  const [format, ...others] = objs(info, "formats");
  const from =
    info["direct"] !== true ||
    format === undefined ||
    others.length > 0 ||
    measure(format, "filesize") !== undefined ||
    !/^https?$/.test(str(format, "protocol") ?? "")
      ? undefined
      : askedOf(run, format);
  if (format === undefined || from === undefined) return Effect.succeed(info);
  return lookAt(from).pipe(
    Effect.map((l) =>
      l.size === undefined || isPage(l)
        ? info
        : { ...info, formats: [{ ...format, filesize: l.size }] },
    ),
    Effect.orElseSucceed(() => info),
  );
};
// The info with what its site's answer says of the file at its one format.
const fileSaid = (info: Obj, format: Obj, l: Looked, links: ReadonlyArray<string>): Obj => {
  const name = l.name === undefined ? undefined : nameInHeader(l.name);
  const file = fileServed(
    compact<Parameters<typeof fileServed>[0]>({
      name,
      type: l.type,
      start: l.start,
      links,
      media: isMedia,
    }),
  );
  const ending = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1]?.toLowerCase();
  const media = file === undefined && ending !== undefined && isMedia(ending);
  return {
    ...info,
    formats: [
      compact<{ [k: string]: Json }>({
        ...format,
        filesize: l.size,
        ...(media ? { ext: ending } : {}),
        ...(media && soundOnly.test(ending) ? { vcodec: "none" } : {}),
      }),
    ],
    ...(file === undefined
      ? {}
      : { [SAID]: { ...file, ...(l.restarts === true ? { restarts: true } : {}) } }),
  };
};

// The most of a file's first bytes read to tell what it is: as many as `look` gives.
const FIRST = 4096;
// A file's first bytes as text, those of UTF-16 too where its mark says so: other files
// hold NULs of their own, such as an MP4's first four bytes.
const firstText = (bytes: Uint8Array) => {
  const text = Buffer.from(bytes.subarray(0, FIRST)).toString("latin1");
  return /^(?:\u00ff\u00fe|\u00fe\u00ff)/.test(text)
    ? text.slice(2).replaceAll("\0", "")
    : text.replace(/^\u00ef\u00bb\u00bf/, "");
};
// Whether a file that begins so is a web page: its first tag says so, whatever its XML
// declaration and comments before it.  Of one its site gave no type (`typed`) and that doesn't
// call itself XML, any tag a bare page begins with counts, by the WHATWG's list for telling a
// page by its bytes (MIME Sniffing, "identifying a resource with an unknown MIME type") and a few
// more, and so does a comment that doesn't end within the bytes, which hides that tag.  With a
// type, such as a README's, those may begin a text.
const isWebPage = (text: string, typed: boolean) =>
  /^(?:\s|<!--(?:(?!-->).)*-->|<\?(?:(?!\?>).)*\?>)*<(?:!doctype\s+html|html)[\s>]/is.test(text) ||
  (!typed &&
    /^(?:\s|<!--(?:(?!-->).)*-->)*<(?:!--(?!.*?-->)|(?:head|script|iframe|h[1-6]|div|font|table|a|style|title|b|body|br|p|meta|link|center|form|pre|span|img|noscript)[\s/>])/is.test(
      text,
    ));
// Whether its site gave the type of it, and not only that it is bytes.
const isTyped = ({ type = "" }: Looked) =>
  !/^\s*(?:$|;|application\/octet-stream|binary\/)/i.test(type);
// Whether what the site answered is a web page, by its type or its first bytes.
const isPage = (l: Looked) =>
  /^\s*(?:text\/html|application\/xhtml\+xml)/i.test(l.type ?? "") ||
  isWebPage(firstText(l.start), isTyped(l));
// The field an info says in that its file begins as a page does, and is none: `typed` or
// `untyped`, as its site gave it (`isWebPage`).
const MARKUP = "arroxy_markup";
// The info of a file that yt-dlp's generic extractor took for a page and could
// read nothing from, as it does with any bytes that begin with `<` (`is_html`
// in its utils, yt-dlp 2026.12.12): a Mac's link file, a track of places.  Its site
// is asked once for its first bytes, and it is one only where the site sends it as a
// file, by name, or the link names one, and neither its type nor those bytes are a
// web page's, which is never saved as if it were the file.  A picture stays the next
// downloader's.
const fileNotPage = (link: string, run: Run): Effect.Effect<Obj | undefined> => {
  const format: Obj = { format_id: "0", url: link, ext: "unknown_video" };
  const from = askedOf(run, format);
  if (from === undefined) return Effect.succeed(undefined);
  return lookAt(from).pipe(
    Effect.map((l) => {
      const name = l.name === undefined ? undefined : nameInHeader(l.name);
      if (name === undefined && fileOfLink(link) === undefined) return undefined;
      if (/^\s*image\//i.test(l.type ?? "") || isPage(l)) return undefined;
      const info: Obj = {
        id: name ?? link,
        title: name ?? link,
        direct: true,
        formats: [format],
        webpage_url: link,
        extractor: "generic",
        extractor_key: "Generic",
        ext: "unknown_video",
        _type: "video",
        [MARKUP]: isTyped(l) ? "typed" : "untyped",
      };
      const said = fileSaid(info, format, l, [link]);
      return said[SAID] === undefined ? undefined : said;
    }),
    Effect.orElseSucceed(() => undefined),
  );
};
// Its offer, under the link asked for: the address that link leads to may be
// signed anew each time, and the item is known by its link.
const fileOffer = (info: Obj, link: string, file: NonNullable<Offer["file"]>): Offer => {
  const format = objs(info, "formats")[0]!;
  const size = whole(measure(format, "filesize"));
  const part = partOfFile(file, size);
  return {
    link,
    file,
    catalog: { title: file.name },
    parts: [part],
    formats: [
      compact<Format>({
        id: str(format, "format_id") ?? "0",
        carries: [part.id],
        container: file.ending.toLowerCase(),
        size,
      }),
    ],
    outputs: ["media"],
  };
};

/**
 * The offer of an info dict that names one item.  A codec yt-dlp leaves
 * unset is unknown, not absent, as its own format selection reads it, so a
 * direct link's one format carries a picture and a sound part until
 * Media's inspect says what the file holds.  The formats keep yt-dlp's
 * order, its default sort with the extractor's own fields, best last, which
 * is the site's order the planner reads: a probe never passes `-S`.
 */
export const offerOf = (info: Obj, link: string, route: Route): Offer => {
  const file = directFileOf(info, link);
  if (file !== undefined) return fileOffer(info, link, file);
  const formats: Array<Format> = [];
  const sounds = new Map<string, SoundTrack>();
  let picture = false;
  let vr = false;
  const preview = isPreview(info);
  const fetched = objs(info, "formats").filter((f) => !preview(f) && fetchable(route)(f));
  for (const f of fetched.map(filledSound(info))) {
    const id = str(f, "format_id");
    if (id === undefined) continue;
    const note = str(f, "format_note") ?? "";
    const hasPicture = f["vcodec"] !== "none";
    const hasSound = f["acodec"] !== "none";
    const carries: Array<string> = [];
    if (hasPicture) {
      picture = true;
      carries.push(partId("picture"));
      // YouTube's note names a 360° picture's projection (`equi…`, `mesh`).
      vr ||= /\b(?:equi|mesh)/i.test(note);
    }
    if (hasSound) {
      const content = contentOf(f);
      const said = languageTag(str(f, "language"));
      // yt-dlp names a described track's language `<code>-desc` by its
      // English name, and a streamed copy's by its spoken language alone, or
      // as the original (yt-dlp issue 16414).  Its link's tag says it too, so
      // it is never merged into the spoken track.
      const describes = content === "descriptive" || said.endsWith("-desc");
      const language = describes && !said.endsWith("-desc") ? `${said}-desc` : said;
      const sound = partId("sound", { language });
      const preference = num(f, "language_preference") ?? 0;
      const seen: SoundTrack = sounds.get(sound) ?? {
        language,
        original: false,
        isDefault: false,
        aiDubbed: false,
        audioDescription: false,
      };
      // A track's labels from any of its formats: YouTube tags an AI dub on
      // its copies' links (`contentOf`), older yt-dlp noted it only on the
      // streamed copies.
      sounds.set(sound, {
        language,
        original:
          !describes &&
          (seen.original || preference >= ORIGINAL_PREFERENCE || /\boriginal\b/i.test(note)),
        isDefault: seen.isDefault || preference === DEFAULT_PREFERENCE || /\(default\)/i.test(note),
        aiDubbed: seen.aiDubbed || /dubbed-auto/i.test(note) || content === "dubbed-auto",
        audioDescription: describes,
      });
      carries.push(sound);
    }
    const range = str(f, "dynamic_range");
    formats.push(
      compact<Format>({
        id,
        carries,
        // yt-dlp's word for an ending it doesn't know, which names nothing.
        container: str(f, "ext") === "unknown_video" ? undefined : str(f, "ext"),
        size: whole(measure(f, "filesize")),
        sizeApprox: whole(approxOf(f, measure(info, "duration"))),
        width: hasPicture ? whole(measure(f, "width")) : undefined,
        height: hasPicture ? whole(measure(f, "height")) : undefined,
        frameRate: hasPicture ? measure(f, "fps") : undefined,
        hdr: hasPicture && range !== undefined ? range !== "SDR" : undefined,
        videoCodec: hasPicture ? videoCodec(str(f, "vcodec")) : undefined,
        audioCodec: hasSound ? audioCodec(str(f, "acodec")) : undefined,
        bitrate: kbits(measure(f, "tbr")),
        audioBitrate: hasSound ? kbits(measure(f, "abr")) : undefined,
        channels: hasSound ? whole(measure(f, "audio_channels")) : undefined,
        sampleRate: hasSound ? whole(measure(f, "asr")) : undefined,
        drc: flag(/(?:^|-)drc(?:-|$)/.test(id) || /\bDRC\b/.test(note)),
        aiUpscaled: flag(/(?:^|-)sr(?:-|$)/.test(id) || /AI-upscaled/i.test(note)),
        segmented: flag(SEGMENTED.has(protocolOf(f) ?? "")),
        noPart: noPartOf(f),
        enhancedBitrate: flag(/\bPremium\b/.test(note)),
        ...flawOf(f, note),
        spatialAudio: flag(hasSound && /ambisonic|spatial/i.test(note)),
      }),
    );
  }

  // The track the site marks original, and the one it plays first.
  const soundParts: Array<Part> = [...sounds.entries()]
    .map(([id, s]) =>
      compact<Part>({
        id,
        kind: "sound",
        // yt-dlp tags a described track `<language>-desc`: its id keeps the
        // tag, its language is the spoken one.
        language: /^und(-desc)?$/.test(s.language)
          ? undefined
          : languageNow(s.language.replace(/-desc$/, "")),
        original: flag(s.original),
        siteDefault: flag(s.isDefault && !s.original),
        aiDubbed: flag(s.aiDubbed),
        audioDescription: flag(s.audioDescription),
      }),
    )
    .sort(
      (a, b) =>
        Number(b.original ?? false) - Number(a.original ?? false) ||
        Number(b.siteDefault ?? false) - Number(a.siteDefault ?? false) ||
        a.id.localeCompare(b.id),
    );
  const subtitles = subtitlesOf(info, route);
  for (const t of subtitles)
    for (const e of t.entries) {
      const ext = str(e, "ext")!;
      formats.push({ id: subtitleFormatId(t, ext), carries: [t.part.id], container: ext });
    }
  const parts: Array<Part> = [
    ...(picture ? [{ id: partId("picture"), kind: "picture" as const }] : []),
    ...soundParts,
    ...subtitles.map((t) => t.part),
  ];
  const thumbnails = offeredThumbnails(info);
  const description = str(info, "description");
  const outputs: ReadonlyArray<OutputKind> = [
    ...(picture || soundParts.length > 0 ? (["media"] as const) : []),
    ...(subtitles.length > 0 ? (["subtitles"] as const) : []),
    ...(thumbnails.length > 0 ? (["thumbnail"] as const) : []),
    ...(description === undefined ? [] : (["description"] as const)),
  ];

  return compact<Offer>({
    link: archivedLink(info) ?? linkFrom(str(info, "webpage_url") ?? link),
    siteId: siteIdOf(info),
    catalog: catalogOf(info),
    parts,
    formats,
    outputs,
    description,
    duration: ms(measure(info, "duration")),
    views: int(info, "view_count"),
    chapters: chaptersOf(info),
    thumbnails: thumbnails.length === 0 ? undefined : thumbnails,
    vr: flag(vr),
    lyrics: lyricsOf(info, route) === undefined ? undefined : LYRICS_FORMAT,
  });
};

// A request header that carries a credential: a cookie, an authorization,
// or a token or key by its name.
const credential =
  /^(?:cookie|authorization|proxy-authorization)$|(?:^|-)(?:auth|token|api-?key|secret|csrf|xsrf)/i;

// What made a -J dump: the yt-dlp version that wrote it, and whether its
// run carried a sign-in, which decides what of it may be kept.
export interface Dump {
  readonly version: string;
  readonly signedIn: boolean;
}
const dumpBy = (ytdlp: ToolRef, run: Run): Dump => ({
  version: ytdlp.version,
  signedIn: run.cookies !== undefined,
});

// The info as a fetch loads it again, which never holds a sign-in: every
// credential header the requests send is removed, and so is every `cookies`
// field, wherever it is, where the run carried a sign-in, since yt-dlp's
// cookie jar then mixes the account's cookies with the site's.  A run
// without one keeps them: they are what the site set on the probe's own
// requests, for each format's host, and some sites' media servers refuse a
// request without them (TikTok's video CDN checks the `tt_chain_token` its
// pages set), so the fetch sends them as yt-dlp does when it downloads in
// the probe's own run (yt-dlp 2026.11.23, `YoutubeDL._calc_headers`, which
// writes them and loads them back under `--load-info-json`, after the
// cookies file).  Keeping them relies on the core fetching data probed
// signed out only signed out (`fetchWho` in core's
// `sites.ts`), so they never join a sign-in's.  The info carries the yt-dlp
// version that wrote it, which `--load-info-json` reads to know the info is
// its own.  It never holds a stretch for yt-dlp to cut (`section_start`,
// `section_end`), which it cuts only with the FFmpeg the fetch keeps from
// it: a part is Arroxy's to cut (`unclipped`).
export const keptData = (info: Obj, dump: Dump): Obj => {
  const strip = (j: Json, key: string | undefined): Json => {
    if (Array.isArray(j)) return j.map((v) => strip(v, undefined));
    if (!isObj(j)) return j;
    const out: { [k: string]: Json } = {};
    for (const [k, v] of Object.entries(j)) {
      if (k === "cookies" && dump.signedIn) continue;
      if (k === "section_start" || k === "section_end") continue;
      if (key === "http_headers" && credential.test(k)) continue;
      out[k] = strip(v, k);
    }
    return out;
  };
  const kept = strip(info, undefined) as Obj;
  return "_version" in kept ? kept : { ...kept, _version: { version: dump.version } };
};

// The player client that served YouTube's format `id`, by the short name
// yt-dlp ends the format's note with under `-v` (extractor/youtube/_video.py:
// `TV-S`, `VISI`, ...), where the info holds one.
const playerClientOf = (info: Obj, id: string): string | undefined => {
  if (str(info, "extractor_key") !== "Youtube") return undefined;
  const note = str(
    objs(info, "formats").find((f) => str(f, "format_id") === id) ?? {},
    "format_note",
  );
  const last = note?.split(", ").at(-1);
  // `DRC` and `DAMAGED` are notes of their own kind, which an info read without `-v` ends with.
  return last !== undefined &&
    !["DRC", "DAMAGED", "BROKEN"].includes(last) &&
    /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/.test(last)
    ? last
    : undefined;
};

// What yt-dlp's own words, on stderr, say a signed-in account would get
// beyond the item it read, and the offer lacks:
// - YouTube, age-restricted or asking to sign in: "some (or all) formats
//   may be missing without authentication", which a yt-dlp before
//   2026.12.12, as a person's own may be, words without "(or all)";
// - SoundCloud's original file, "only available for registered users";
// - Bilibili's higher qualities, which "are missing".
// Read from yt-dlp 2026.12.12's extractors (youtube/_video.py,
// soundcloud.py, bilibili.py).
export const signedInGivesOf = (stderr: ReadonlyArray<string>): ReadonlyArray<SignedInGives> => {
  const gives = new Set<SignedInGives>();
  for (const raw of stderr) {
    const l = raw.replace(/\r/g, "");
    if (
      /(?:This video is age-restricted|player clients are being asked to sign in); some (?:\(or all\) )?formats may be missing without authentication/.test(
        l,
      )
    )
      gives.add("formats");
    if (/Original download format is only available for registered users/.test(l))
      gives.add("original");
    if (/Format\(s\) .+ are missing; you have to become a premium member/.test(l))
      gives.add("quality");
  }
  return [...gives];
};

// Whether a player client served a picture format of `proto` (yt-dlp's
// words for a skipped client's formats: https, hls or dash).  Over https
// only a picture without sound counts: the one file with both, at 360p, is
// often all that is left when the rest went missing.
const servedPictureOver = (info: Obj, proto: string): boolean => {
  const protocols: { readonly [p: string]: string } = { https: "https", hls: "m3u8", dash: "dash" };
  return objs(info, "formats").some(
    (f) =>
      str(f, "vcodec") !== "none" &&
      (proto !== "https" || str(f, "acodec") === "none") &&
      str(f, "protocol")?.includes(protocols[proto]!) === true,
  );
};

// What YouTube's player clients' skipped formats and caption tracks, for
// want of a site proof (a PO token) yt-dlp had none for, leave out of the
// offer: formats only where no other client served a format of that
// protocol, caption tracks only where the item has none at all.  No
// sign-in changes it.
export const lostOf = (
  stderr: ReadonlyArray<string>,
  info: Obj,
  route: Route,
): ReadonlyArray<"formats" | "captions"> => {
  const lost = new Set<"formats" | "captions">();
  for (const raw of stderr) {
    const l = raw.replace(/\r/g, "");
    const po = /client (https|hls|dash) formats require a GVS PO Token which was not provided/.exec(
      l,
    );
    if (po !== null && !servedPictureOver(info, po[1]!)) lost.add("formats");
    if (
      /client subtitles require a PO Token which was not provided/.test(l) &&
      subtitlesOf(info, route).length === 0
    )
      lost.add("captions");
  }
  return [...lost];
};

// Whether yt-dlp couldn't read a client's formats and no other player
// client served an https format: YouTube gave them only by SABR, its own
// streaming protocol, which yt-dlp skips for want of a URL (it says so only
// of https formats), or one of its code challenges went unsolved, which
// drops the formats that need it.  Then the offer may be missing formats,
// which a later session or a newer yt-dlp may get (yt-dlp issues 12482 and
// 17934).
export const streamedOnlyOf = (stderr: ReadonlyArray<string>, info: Obj): boolean =>
  stderr.some((l) =>
    /client https formats have been skipped as they are missing a URL|(?:n challenge|Signature) solving failed/.test(
      l,
    ),
  ) && !servedPictureOver(info, "https");

// When the info's media URLs stop working: the earliest expiry among the
// fetchable formats' and subtitle tracks' URLs.
const staleAtOf = (info: Obj, route: Route): string | undefined => {
  const files = [
    ...objs(info, "formats").filter(fetchable(route)),
    ...subtitlesOf(info, route).flatMap((t) => t.entries),
  ];
  return staleAtOfUrls(
    files.flatMap((f) => ["url", "manifest_url", "fragment_base_url"].map((k) => str(f, k))),
  );
};

// The one item a probe asked for by its id: a list's entry of that id, or
// `gone` naming the ids it held, so an id the two tools disagree on can be
// told from a removed item; an item, whatever its id, since a link to one
// video may id it otherwise, as Reddit's video post by its `v.redd.it` id
// (RedditIE in yt-dlp 2026.10.26).
const askedItemOf = (info: Obj, own: string): Effect.Effect<Obj, DownloaderError> => {
  const type = str(info, "_type");
  if (type !== "playlist" && type !== "multi_video") return Effect.succeed(info);
  const entries = Array.isArray(info["entries"]) ? info["entries"].filter(isObj) : [];
  const found = entries.find((e) => str(e, "id") === own);
  if (found !== undefined) return Effect.succeed(found);
  const ids = entries.map((e) => str(e, "id") ?? "?").join(", ");
  return Effect.fail({ _tag: "gone", raw: `no entry ${own}; the list held: ${ids || "none"}` });
};

// What one -J dump means: an item's offer, a list's own offer with nothing
// listed, or an error for what this release doesn't download yet.  A live
// stream is an offer only when `watching` (the probe's), its offer marked
// live.  `stderr`, what the run said, tells of a preview alone, and of what
// the offer lacks: what a sign-in would give, what was lost for want of a site
// proof, and formats this yt-dlp can't read.
const probedOf = (
  info: Obj,
  link: string,
  dump: Dump,
  route: Route,
  run: Run,
  watching: boolean,
  stderr: ReadonlyArray<string>,
): Effect.Effect<Probed, DownloaderError> => {
  const type = str(info, "_type");
  if (type === "playlist" || type === "multi_video")
    return Effect.succeed(listOffer(unlistedHeaderOf(info, link), [], info).probed);
  const live = str(info, "live_status");
  if (live === "is_live" && !watching)
    return Effect.fail(engineError("live_not_supported_yet", final));
  if (live === "is_upcoming") {
    const starts = num(info, "release_timestamp");
    const at = starts === undefined ? undefined : instantOf(starts);
    return Effect.fail(
      engineError("upcoming", at === undefined ? { _tag: "not_yet" } : { _tag: "not_yet", at }),
    );
  }
  if (onlyPreview(info, stderr)) {
    // Not the page asked, where that shows another site's item.
    const own = str(info, "webpage_url");
    return Effect.fail({
      ...engineError("preview_only", { _tag: "wall", reason: "preview" }),
      ...(own === undefined ? {} : { stoppedAt: own }),
    });
  }
  const { whole: read, section } = unclipped(info);
  const gives = signedInGivesOf(stderr);
  const lost = lostOf(stderr, info, route);
  return Effect.map(askedFile(read, link, run), (whole) => {
    const staleAt = staleAtOf(whole, route);
    const offer = {
      ...offerOf(whole, link, route),
      ...(section === undefined ? {} : { section }),
      ...(gives.length === 0 ? {} : { signedInGives: gives }),
      ...(lost.length === 0 ? {} : { lost }),
      ...(streamedOnlyOf(stderr, info) ? { streamedOnly: true as const } : {}),
    };
    return compact<Probed>({
      offer: live === "is_live" ? { ...offer, live: "live" } : offer,
      data: keptData(whole, dump),
      staleAt,
    });
  });
};

// What a -J info is, less a stretch yt-dlp would cut (`section_start`,
// `section_end`, in seconds), which `keptData` never keeps.  Given both
// ends, yt-dlp overwrote `duration` with the stretch's length (YoutubeDL's
// `_fill_common_fields`), so `whole` takes the item's length back from its
// storyboard's pieces or its heatmap's end, never short of the stretch's end
// (the storyboard counts whole seconds), or has none.  A clip as yt-dlp
// 2026.11.23 gives one (youtube/_clip.py, `media_type` `clip`: its video's
// info) names its stretch as `section`, which the offer gives the plan to
// take as its part; any other stretch (Onsen's, Omny.fm's `t`, Digiview's)
// is dropped, so the whole item downloads and only a part a person sets is
// cut, by Arroxy's own part machinery.
const unclipped = (info: Obj): { readonly whole: Obj; readonly section?: Range } => {
  const from = num(info, "section_start");
  const to = num(info, "section_end");
  const whole = from !== undefined && to !== undefined ? lengthened(info, to) : info;
  return str(info, "media_type") === "clip" && (from !== undefined || to !== undefined)
    ? { whole, section: compact<Range>({ from: ms(from), to: ms(to) }) }
    : { whole };
};
const lengthened = (info: Obj, end: number): Obj => {
  const { duration: _stretch, ...rest } = info;
  const storyboard = Math.max(
    0,
    ...objs(info, "formats")
      .filter((f) => str(f, "protocol") === "mhtml")
      .map((f) => objs(f, "fragments").reduce((sum, p) => sum + (num(p, "duration") ?? 0), 0)),
  );
  const known = storyboard > 0 ? storyboard : num(objs(info, "heatmap").at(-1) ?? {}, "end_time");
  return known === undefined ? rest : { ...rest, duration: Math.max(known, end) };
};

// ---- The fetch's own output lines.

const jsonString = String.raw`"(?:[^"\\]|\\.)*"`;
const fileLine = new RegExp(String.raw`^ARXFILE (${jsonString}) (${jsonString})$`);
const progressLine = new RegExp(String.raw`^ARXPROG (\{.*\}) (${jsonString})$`);

const FILE_PRINT = "after_move:ARXFILE %(format_id)j %(filepath)j";
const PROGRESS_TEMPLATE =
  "download:ARXPROG %(progress.{status,downloaded_bytes,total_bytes,speed,eta,fragment_index,fragment_count})j %(info.format_id)j";

// An exact-id selector for each format, so an id that is also a selector
// word (`mp4`, `best`) still means that format.
const selector = (ids: ReadonlyArray<string>) =>
  ids.map((id) => `b*[format_id="${id.replace(/["\\]/g, (c) => `\\${c}`)}"]`).join(",");

type Sized = { total: number; estimated: boolean };

// What the offer says each format weighs, exact or approximate.
const offeredSizes = (data: Obj): ReadonlyMap<string, Sized> => {
  const known = new Map<string, Sized>();
  for (const f of objs(data, "formats").map(filledSound(data))) {
    const id = str(f, "format_id");
    const exact = measure(f, "filesize");
    const size = exact ?? approxOf(f, measure(data, "duration"));
    if (id !== undefined && size !== undefined)
      known.set(id, { total: size, estimated: exact === undefined });
  }
  return known;
};

// The whole fetch's progress, summed over its formats, which yt-dlp
// downloads one after another.  A format not started yet counts its size
// from `sizes`, so the total is known from the first line when every format
// has one: the offer's for a whole format, the pieces' for a part, whose
// formats' whole sizes weigh nothing of it.  yt-dlp's own count of a
// fragmented download moves at every fragment and is never taken, so the total
// holds still: a format whose size is neither the offer's, the pieces' nor
// yt-dlp's exact one leaves the total unknown.
// The total is `estimated` while any format's size is an estimate, a bitrate's
// or an approximate size, and never below what is downloaded.
const progressTracker = (
  ids: ReadonlyArray<string>,
  report: DownloaderReport,
  sizes: ReadonlyMap<string, Sized>,
) => {
  const state = new Map(
    ids.map((id) => [
      id,
      {
        done: 0,
        total: sizes.get(id)?.total,
        estimated: sizes.get(id)?.estimated ?? false,
      },
    ]),
  );
  return (p: Obj, id: string) => {
    const entry = state.get(id);
    if (entry === undefined) return Effect.void;
    const exact = num(p, "total_bytes");
    const sized =
      exact !== undefined
        ? { total: exact, estimated: false }
        : { total: entry.total, estimated: entry.estimated };
    // A file yt-dlp finds already there says it is finished with its size
    // alone (its FileDownloader.download), which counts all of it.
    const done =
      num(p, "downloaded_bytes") ??
      (str(p, "status") === "finished" ? exact : undefined) ??
      entry.done;
    state.set(id, {
      done,
      estimated: sized.estimated,
      total:
        sized.estimated && sized.total !== undefined ? Math.max(sized.total, done) : sized.total,
    });
    const all = [...state.values()];
    const sum = all.every((e) => e.total !== undefined)
      ? all.reduce((s, e) => s + (e.total ?? 0), 0)
      : undefined;
    const going = str(p, "status") === "downloading";
    const speed = going ? num(p, "speed") : undefined;
    return report.progress(
      compact({
        done: all.reduce((s, e) => s + e.done, 0),
        total: sum,
        unit: "bytes" as const,
        rate: speed,
        estimated: sum !== undefined && all.some((e) => e.estimated) ? (true as const) : undefined,
        // yt-dlp's own exact figure is the length its site's answer named.
        served: going && ids.length === 1 && done > 0 ? exact : undefined,
      }),
    );
  };
};

// ---- The fetch's runs.

// What every run of one fetch shares.
interface Call {
  readonly spawner: Spawner["Service"];
  readonly fs: FileSystem.FileSystem;
  readonly route: Route;
  readonly tools: Tools;
  readonly data: Obj;
  readonly folder: string;
  readonly run: Run;
  readonly report: DownloaderReport;
}

// A write of the adapter's own that failed: one the system refused, no wait
// changes.
const unwritten = (e: PlatformError.PlatformError) =>
  ["EPERM", "EACCES", "EROFS"].includes(
    String((e.cause as { readonly code?: unknown } | undefined)?.code),
  )
    ? engineError("write_refused", final, { raw: String(e) })
    : engineError("write", backoff, { raw: String(e) });

// Writes the info a run loads into the folder, as `info.json` or
// `info.<name>.json`, for its user alone: it holds the item's page, its files'
// addresses and the cookies its site set, and the folder can lie where others read.
const writeInfo = (c: Call, info: Obj, name?: string) => {
  const file = `${c.folder}/info${name === undefined ? "" : `.${name}`}.json`;
  // One there keeps the rights it was made with.
  return c.fs
    .remove(file, { force: true })
    .pipe(
      Effect.andThen(c.fs.writeFileString(file, JSON.stringify(info), { mode: 0o600 })),
      Effect.as(file),
      Effect.mapError(unwritten),
    );
};

// The arguments every run of a fetch starts with, loading `infoFile`.
const fetchArgs = (c: Call, infoFile: string, spacing: number | undefined) => [
  ...baseArgs({ route: c.route, run: c.run, tools: c.tools, spacing }),
  // A file another program holds for a moment, as a virus scanner on Windows
  // does, is refused in the words of a folder that may not be written to.
  "--file-access-retries",
  "10",
  "--retry-sleep",
  "file_access:0.5",
  "--load-info-json",
  infoFile,
];

// The speed limit and connections a run passes, given whether it fetches in
// pieces, and the add-on that holds all its connections together to its share
// as that changes (`shareAddOn`).  For a yt-dlp with no add-on, or one it
// doesn't fit, `--limit-rate` holds it to the share it began at: yt-dlp holds
// each of a format's concurrent fragment downloads to that on its own (its
// downloader/fragment.py and common.py's `slow_down`), so a run fetching in
// pieces splits its share among its connections, and one fetching each format
// as a single file uses one connection and the whole share.  Where one of its
// formats is fetched in pieces, a single-file format beside it then gets the
// split share, and fewer pieces than connections, as at a download's end, run
// below the share for that while.  A stream only
// FFmpeg can read (`readByYtdlp`) keeps to no limit at all.
const rateArgs = (c: Call, pieces: boolean, rate: number | undefined) => {
  const connections =
    c.run.connections === undefined ? undefined : Math.max(1, Math.floor(c.run.connections));
  const perConnection = rate === undefined ? undefined : rate / (pieces ? (connections ?? 1) : 1);
  const addOn = shareAddOn(c.tools.ytdlp);
  return [
    ...(addOn === undefined ? [] : ["--plugin-dirs", addOn]),
    ...(perConnection === undefined
      ? []
      : ["--limit-rate", String(Math.max(1, Math.floor(perConnection)))]),
    ...(connections === undefined ? [] : ["--concurrent-fragments", String(connections)]),
  ];
};
// Whether any of the formats `ids` is fetched in pieces, as `info` gives them.
const inPieces = (info: Obj, ids: ReadonlyArray<string>) =>
  objs(info, "formats").some(
    (f) => ids.includes(str(f, "format_id") ?? "") && SEGMENTED.has(protocolOf(f) ?? ""),
  );

// How long a file waits after its connection dropped, ms.
const DROPPED = 1000;
// What `sizes.json` notes for a file whose site sent no length.
const NO_LENGTH = -1;

// The cookies an info keeps for one format, `name=value` pairs among their
// attributes, as yt-dlp writes them (its utils' `LenientSimpleCookie`).
const COOKIE_ATTRIBUTE = /^(?:domain|path|expires|max-age|secure|httponly|samesite|version|port)$/i;
const cookiesOf = (f: Obj): string | undefined => {
  const pairs = (str(f, "cookies") ?? "")
    .split(/;\s*/)
    .filter((p) => p.includes("=") && !COOKIE_ATTRIBUTE.test(p.slice(0, p.indexOf("=")).trim()));
  return pairs.length === 0 ? undefined : pairs.join("; ");
};
// A format's file, as the adapter asks its site about it: at the address and
// with the headers yt-dlp fetches it with.
const askedOf = (run: Run, f: Obj): Asked | undefined => {
  const url = str(f, "url");
  if (url === undefined) return undefined;
  const given = isObj(f["http_headers"]) ? f["http_headers"] : {};
  const cookie = cookiesOf(f);
  return {
    http: run.http,
    url,
    headers: {
      ...Object.fromEntries(
        Object.entries(given).filter(
          (e): e is [string, string] =>
            typeof e[1] === "string" && !/^(?:range|accept-encoding)$/i.test(e[0]),
        ),
      ),
      ...(cookie === undefined ? {} : { cookie }),
    },
  };
};

// What is noted of the unfinished whole files in a work folder, by their
// format's id, `keep`, which writes it down, and `keepOwed`, which does where
// the last write was refused.
const notesIn = (fs: FileSystem.FileSystem, folder: string) =>
  Effect.gen(function* () {
    const sizesFile = `${folder}/${SIZES}`;
    const sizes: Record<string, number> = {};
    // What the site answered the adapter's own request, of each file it did.
    const seen: Record<string, Seen> = {};
    // What yt-dlp's look-up said of a file's date as it was begun (`dateOf`),
    // and the address that said it, as `Seen`'s.
    const dates: Record<string, { readonly at: string; readonly date: string }> = {};
    // The files whose last check didn't get through (`goesOn`).
    const tried = new Set<string>();
    // The files known to be of two versions, until they are gone: no
    // comparison is asked of one, since it may miss the seam.  Its length on
    // disk says nothing: yt-dlp rewrites a finished file, as a DASH `.m4a`.
    const mixed = new Set<string>();
    // The files whose link serves yt-dlp alone, or a single request: from then
    // on each is yt-dlp's alone to use (`goesOn`).
    const spent = new Set<string>();
    // The links whose site said, when last compared, that a file can't go on
    // there, by the file (`linksOf`).
    const differs = new Map<string, Set<string>>();
    // The files that their site's word alone called another version, and those
    // begun again for that, by the site itself too: once for each download,
    // since a site whose servers each give their own word would start it over at
    // every pause.
    const doubted = new Set<string>();
    const unsure = new Set<string>();
    // The streams FFmpeg began and wasn't yet heard to end with no piece lost: it
    // may go on after Arroxy dies, and its file then says nothing of a hole.
    const unproven = new Set<string>();
    const read = yield* Effect.result(fs.readFileString(sizesFile));
    // Why it can't be read though it is there, as while antivirus holds it.
    const unread =
      Result.isFailure(read) && read.failure.reason._tag !== "NotFound"
        ? String(read.failure)
        : undefined;
    const text = Result.isSuccess(read) ? read.success : "{}";
    let noted: Json = {};
    try {
      noted = JSON.parse(text) as Json;
    } catch {
      // Cut off by a crash: as none.
    }
    for (const [id, v] of Object.entries(isObj(noted) ? noted : {})) {
      // A number is the size alone, as an older Arroxy noted it.
      const o = isObj(v) ? v : { size: v };
      const size = num(o, "size");
      if (size === undefined) continue;
      sizes[id] = size;
      if (o["tried"] === true) tried.add(id);
      if (o["mixed"] === true) mixed.add(id);
      if (o["spent"] === true) spent.add(id);
      const no = o["differs"];
      if (Array.isArray(no)) differs.set(id, new Set(no.filter((l) => typeof l === "string")));
      if (o["doubted"] === true) doubted.add(id);
      if (o["unsure"] === true) unsure.add(id);
      if (o["unproven"] === true) unproven.add(id);
      const looked = isObj(o["looked"]) ? o["looked"] : {};
      const [from, date] = [str(looked, "at"), str(looked, "date")];
      if (from !== undefined && date !== undefined) dates[id] = { at: from, date };
      const at = str(o, "at");
      if (at !== undefined)
        seen[id] = compact<Seen>({
          at,
          size: size === NO_LENGTH ? undefined : size,
          tag: str(o, "tag"),
          date: str(o, "date"),
          page: o["page"] === true ? true : undefined,
        });
    }
    const forget = (id: string) => {
      delete sizes[id];
      delete seen[id];
      delete dates[id];
      tried.delete(id);
      mixed.delete(id);
      spent.delete(id);
      differs.delete(id);
      doubted.delete(id);
      unsure.delete(id);
      unproven.delete(id);
    };
    // Written beside it and renamed over it, so a crash mid-write never
    // loses a note made before.  A refused rename, as Windows refuses one
    // while antivirus holds the file just written
    // (packages/core/src/files.ts), writes it in place instead; a drive with
    // no room for it leaves the note before.  A refused write is owed: a file
    // nothing is noted of can't be gone on from.
    let owed = false;
    const keep = Effect.suspend(() => {
      const ids = Object.keys(sizes);
      if (ids.length === 0)
        return unread !== undefined
          ? Effect.void
          : fs.remove(sizesFile, { force: true }).pipe(Effect.ignore);
      const text = JSON.stringify(
        Object.fromEntries(
          ids.map((id) => [
            id,
            {
              ...seen[id],
              size: sizes[id],
              ...(tried.has(id) ? { tried: true } : {}),
              ...(mixed.has(id) ? { mixed: true } : {}),
              ...(spent.has(id) ? { spent: true } : {}),
              ...((differs.get(id)?.size ?? 0) > 0 ? { differs: [...differs.get(id)!] } : {}),
              ...(doubted.has(id) ? { doubted: true } : {}),
              ...(unsure.has(id) ? { unsure: true } : {}),
              ...(unproven.has(id) ? { unproven: true } : {}),
              ...(dates[id] === undefined ? {} : { looked: dates[id] }),
            },
          ]),
        ),
      );
      owed = true; // so one a pause stops midway is too
      return fs
        .writeFileString(`${sizesFile}.new`, text)
        .pipe(
          Effect.andThen(
            Effect.catch(fs.rename(`${sizesFile}.new`, sizesFile), () =>
              fs.writeFileString(sizesFile, text),
            ),
          ),
          Effect.andThen(Effect.sync(() => void (owed = false))),
          Effect.ignore,
        );
    }).pipe(Semaphore.makeUnsafe(1).withPermits(1));
    const keepOwed = Effect.suspend(() => (owed ? keep : Effect.void));
    return {
      sizes,
      seen,
      dates,
      tried,
      mixed,
      spent,
      differs,
      doubted,
      unsure,
      unproven,
      unread,
      forget,
      keep,
      keepOwed,
    };
  });
type Notes = Effect.Success<ReturnType<typeof notesIn>>;

// The info with each stream of `ids` an extractor marks for FFmpeg (`m3u8`)
// marked as one yt-dlp reads itself.  It asks again for a piece that was lost and
// fails when it stays so, goes on from the pieces it has after a pause, and keeps
// a sign-in's cookies off a command line, where FFmpeg does none of it.  Only a
// stream whose playlist yt-dlp's own downloader can take (`playlistFor`), which it
// is given as it was read, since some sites give one once; or one it has pieces of
// already (`held`) whose playlist Arroxy isn't given.  Any other stays FFmpeg's,
// and so does one FFmpeg must cut or map (`ffmpeg_args`, `ffmpeg_args_out`), since
// a download that fails would cost more.  A stream yt-dlp reads of its own accord
// and has pieces of is given its playlist too (`playlistToGoOn`).
const readByYtdlp = (
  run: Run,
  info: Obj,
  ids: ReadonlySet<string>,
  held: (format: Obj) => boolean,
) => {
  const cut = (o: Obj) => {
    const options = o["downloader_options"];
    return isObj(options) && Object.keys(options).some((k) => k.startsWith("ffmpeg_args"));
  };
  const read = (f: Obj): Effect.Effect<Obj, DownloaderError> =>
    Effect.gen(function* () {
      if (!ids.has(str(f, "format_id") ?? "")) return f;
      if (protocolOf(f) === "m3u8_native" && held(f)) {
        const playlist = yield* playlistToGoOn(run, f);
        return playlist === undefined ? f : { ...f, hls_media_playlist_data: playlist };
      }
      if (protocolOf(f) !== "m3u8" || cut(info) || cut(f)) return f;
      const playlist = yield* playlistFor(run, f);
      if (typeof playlist !== "string" && !playlist.fits) return { ...f, [LACKS]: playlist.lacks };
      if (playlist === "not given" || playlist === "unfinished") {
        if (!held(f)) return f;
        // What yt-dlp would take for the whole stream, and end there.
        if (playlist === "unfinished")
          return yield* Effect.fail(
            engineError("network", backoff, { raw: "the stream's playlist came without its end" }),
          );
      }
      return {
        ...f,
        protocol: "m3u8_native",
        // `m4a_dash` would have yt-dlp mend as an MP4 what may be sound with no
        // container of its own (`repaired`).
        container: null,
        ...(typeof playlist === "string" ? {} : { hls_media_playlist_data: playlist.playlist }),
      };
    });
  return Effect.map(Effect.forEach(objs(info, "formats"), read), (formats) =>
    info["formats"] === undefined ? info : { ...info, formats },
  );
};
// The playlist for yt-dlp to go on with a stream `f` it began on its site's own:
// after a pause it would join wrong segments (`wholePlaylist`).  Asked for in place
// of yt-dlp, which then asks for none.  Absent where Arroxy isn't given it, or not to
// its end: yt-dlp then asks by itself, and may join wrong ones.
const playlistToGoOn = (run: Run, f: Obj) =>
  Effect.gen(function* () {
    const given = str(f, "hls_media_playlist_data");
    const url = str(f, "url");
    const asked = askedOf(run, f);
    const got =
      given !== undefined && url !== undefined
        ? { text: given, at: url }
        : asked === undefined
          ? undefined
          : yield* textOf(asked);
    return got !== undefined && /^\s*#EXT-X-ENDLIST/m.test(got.text)
      ? wholePlaylist(got.text, got.at, true).playlist
      : undefined;
  });
// The sequence numbers of the segments a stream's playlist says it lacks.
const LACKS = "arroxy_lacks";
// The playlist of the stream `f` for yt-dlp's own downloader (`wholePlaylist`), and
// whether that takes it: it stops at an init that comes after a segment, and joins
// fragmented MP4 whose clock starts over as if it hadn't.  `unfinished`: with no
// end, as of a stream still live, or a page or part of a playlist in its place.
const playlistFor = (run: Run, f: Obj) =>
  Effect.gen(function* () {
    const asked = askedOf(run, f);
    const got = asked === undefined ? undefined : yield* textOf(asked);
    if (got === undefined) return "not given" as const;
    const m = parseMedia(got.text, got.at);
    if (m._tag === "none" && m.reason === "live" && !got.text.includes("#EXT-X-STREAM-INF"))
      return "unfinished" as const;
    const whole = wholePlaylist(got.text, got.at);
    if (m._tag === "none") return { ...whole, fits: false };
    const has = (tag: string) => m.segments.some((s) => s.tags.some((t) => t.startsWith(tag)));
    const fits =
      m.segments.length > whole.lacks.length &&
      !has("#EXT-X-MAP") &&
      (got.text.match(/^\s*#EXT-X-MAP/gm) ?? []).length <= 1 &&
      !(m.segments[0]!.map !== undefined && has("#EXT-X-DISCONTINUITY"));
    return { ...whole, fits };
  });

// What FFmpeg says where the file it makes lacks a stretch of the stream, though
// it ends as if all came (FFmpeg 8.1 and 9.1, `http.c`, `hls.c` and
// `ffmpeg_demux.c`): a piece that ended before the length its site gave; a piece,
// or its key, that couldn't be had, after which it goes on with the next; an init,
// after which it ends there, as at any other error in reading; and pieces a live
// playlist dropped before it came to them.  Others may come with a whole file, such
// as `keepalive request failed`, after which it asks again, or a corrupt
// packet where a stream was joined from several.  A length of 2^64-1 is none
// given: FFmpeg 8.1 says so at the end of every such piece.  It says nothing sure
// where a piece with no length was cut short, or a connection was reset.
const LOST =
  /^(?:Stream ends prematurely at \d+, should be (?!18446744073709551615\b)\d+|Segment \d+ of playlist \d+ failed too many times, skipping|Failed to open an initialization section in playlist \d+|Error during demuxing: |skipping \d+ segments ahead, expired from playlists)/;
// A line of FFmpeg's at the log level `level+info`: where in it, how bad, and
// its words.
const OF_FFMPEG = /^((?:\[[^\]]* @ [^\]]*\] )*)\[(info|warning|error|fatal|panic)\] (.*)$/;
// For the stderr of one run: fails it at the first piece lost, and keeps no more
// than FFmpeg's errors, since it may warn at every packet.  Of a stream in several
// qualities (`Program`) or sound tracks FFmpeg first opens each, and only then
// says which it takes (`Stream mapping:`), so a piece lost before that may be of
// one it leaves out.  `lacks`: the pieces the playlist of the stream it is at says
// aren't there, which FFmpeg asks for all the same.  `begins`: run as it starts on
// a stream; `ends`: once it has written one with none lost (`video:`).
const whileWhole = (on: {
  readonly lacks: () => ReadonlyArray<Json>;
  readonly begins: Effect.Effect<void>;
  readonly ends: Effect.Effect<void>;
}) => {
  const none = { begun: false, qualities: 0, sounds: 0, mapped: false };
  let at = { ...none };
  let lost: string | undefined;
  return (line: string): Effect.Effect<string | undefined, DownloaderError> => {
    const [, where, level, words] = OF_FFMPEG.exec(line) ?? [];
    if (words === undefined) return Effect.succeed(line);
    // What it says once it has ended, as its last progress, comes from no part of it;
    // FFmpeg 6.0 and older end a stream so too.
    const first = !at.begun && (where !== "" || words.startsWith("video:"));
    if (first) at.begun = true;
    if (!at.mapped && /^\s*Program \d/.test(words)) at.qualities++;
    if (!at.mapped && /^\s*Stream #\d+:\d+.*: Audio: /.test(words)) at.sounds++;
    const skipped = /^Segment (\d+) of playlist 0 /.exec(words)?.[1];
    if (LOST.test(words) && !(skipped !== undefined && on.lacks().includes(Number(skipped))))
      lost ??= `${where}${words}`;
    if (words.startsWith("Stream mapping:")) {
      at.mapped = true;
      if (at.qualities > 1 || at.sounds > 1) lost = undefined;
    }
    if (at.mapped && lost !== undefined)
      return Effect.fail(engineError("network", backoff, { raw: lost }));
    const ended = words.startsWith("video:");
    if (ended) at = { ...none };
    return (first ? on.begins : Effect.void).pipe(
      Effect.andThen(ended ? on.ends : Effect.void),
      Effect.as(level === "info" || level === "warning" ? undefined : `${where}${words}`),
    );
  };
};

const formatIn = (info: Obj, id: string): Obj =>
  objs(info, "formats").find((x) => str(x, "format_id") === id) ?? {};
// The files a format has in a work folder, of its `names`: finished or not, and
// yt-dlp's note of the pieces a part of a stream holds.
const heldOf = (names: ReadonlyArray<string>, id: string, format: Obj) => {
  const name = named(`${id}.${str(format, "ext")}`);
  const at = (end: string) => names.find((n) => named(n) === `${name}${end}`);
  return compact<{ readonly file?: string; readonly part?: string; readonly pieces?: string }>({
    file: at(""),
    part: at(".part"),
    pieces: at(".ytdl"),
  });
};
// The info of a link straight to one file, with the ending that file has in the
// folder already: what the site says of its name may differ from one look-up to
// the next, and yt-dlp goes on only from a file of the same name.
const withEndingHeld = (info: Obj, names: ReadonlyArray<string>): Obj => {
  const [format, ...others] = objs(info, "formats");
  if (info["direct"] !== true || format === undefined || others.length > 0) return info;
  const id = `${named(str(format, "format_id") ?? "")}.`;
  const endings = names.flatMap((n) => {
    const [, ending] = named(n).startsWith(id)
      ? (/^([^.]+)(?:\.part)?$/.exec(n.slice(id.length)) ?? [])
      : [];
    return ending === undefined ? [] : [ending];
  });
  const [ending] = endings;
  return ending === undefined || endings.includes(str(format, "ext") ?? "")
    ? info
    : { ...info, formats: [{ ...format, ext: ending }] };
};
const keptAs = (fs: FileSystem.FileSystem, file: string) =>
  Effect.map(fs.stat(file), (i) => ({
    size: Number(i.size),
    read: (from: number, length: number) =>
      Stream.runCollect(fs.stream(file, { offset: from, bytesToRead: length })).pipe(
        Effect.map((chunks) => new Uint8Array(Buffer.concat([...chunks]))),
      ),
  }));

// Removes a file yt-dlp would go on from, or keep as finished, and may not.
// Windows refuses while another program has it open, as antivirus does for a
// moment: the fetch then waits, since the file is still there.
const clear = (fs: FileSystem.FileSystem, file: string) =>
  fs.remove(file, { force: true }).pipe(
    Effect.andThen(fs.exists(file)),
    Effect.flatMap((still) => (still ? Effect.fail("still there") : Effect.void)),
    Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })),
  );

// What tells the link of a format from another: the one that was looked up,
// and the file's address, which one that leads elsewhere may share.  Hashed,
// since either may hold a key.
const linksOf = (data: Obj, format: Obj) =>
  [str(data, "original_url"), str(format, "url")].flatMap((l) =>
    l === undefined ? [] : [createHash("sha256").update(l).digest("hex").slice(0, 16)],
  );

// Whether the format's unfinished `file` may be gone on from.  A check that
// doesn't get through says nothing of the file, and deletes nothing.  The first
// time, the link is looked up again, which fails by itself on a network that
// lets nothing through.  The second time in a row the site serves yt-dlp alone,
// or lets nobody ask much, so the file goes on unchecked from then on (`spent`),
// as does one whose link serves a single request, which the check used up.
// Then its size tells of a change, which yt-dlp reports, the site where it holds
// yt-dlp to a condition (`conditionOf`), and the check at its end, where that
// gets through.  A web page in the place of a file its link
// leads straight to is never gone on past.  `asking`: `again`, that look-up of
// the link it came from, just answered, so the file goes on unchecked at once;
// `new`, a link that may lead to another file, which is never gone on from
// unchecked: where its site refuses the check, it `cannot`.  Nor is the file
// at a link whose site said before that it can't go on there (`differs`),
// whatever asks; what one link's site said counts against no other link.
const goesOn = (
  c: { readonly fs: FileSystem.FileSystem; readonly run: Run; readonly data: Obj },
  { sizes, seen, tried, mixed, spent, differs, doubted, unsure, keep }: Notes,
  id: string,
  format: Obj,
  file: string,
  asking: "fetch" | "again" | "new" = "fetch",
): Effect.Effect<Continues, DownloaderError> => {
  const links = linksOf(c.data, format);
  const saidNo = links.some((l) => differs.get(id)?.has(l) === true);
  const passing = (error: DownloaderError, then: "yes" | "cannot" = "yes") =>
    Effect.suspend(() => {
      // A busy site says no more of a new link than that it is to be asked later.
      if (asking === "new" || saidNo)
        return error._tag === "engine_error" && error.class._tag === "reprobe"
          ? Effect.succeed("cannot" as const)
          : Effect.fail(error);
      if (asking === "fetch" && !tried.has(id)) {
        tried.add(id);
        return Effect.andThen(keep, Effect.fail(error));
      }
      if (then === "yes") spent.add(id);
      return Effect.as(keep, then);
    });
  return Effect.gen(function* () {
    // A mix tells nothing of a new link, which may well be the same file's.
    if (mixed.has(id)) return "mixed";
    if (spent.has(id) && asking !== "new" && !saidNo) return "yes";
    const from = askedOf(c.run, format);
    const kept = yield* keptAs(c.fs, file);
    if (sizes[id] === undefined) return "unnoted";
    if (from === undefined) return "cannot";
    if (kept.size === 0) return "yes";
    const size = sizes[id] === NO_LENGTH ? undefined : sizes[id];
    const {
      is,
      byWord,
      seen: now,
    } = yield* continues(
      from,
      kept,
      (unsure.has(id) ? undefined : seen[id]) ?? compact<Seen>({ at: "", size }),
      asking === "new",
    );
    tried.delete(id);
    const no = differs.get(id) ?? new Set();
    for (const l of links)
      if (is === "yes") no.delete(l);
      else no.add(l);
    differs.set(id, no);
    if (byWord === true) doubted.add(id);
    if (is === "yes") doubted.delete(id);
    if (is === "yes" && now !== undefined && seen[id] === undefined) {
      seen[id] = now;
      yield* keep;
    }
    return is;
  }).pipe(
    Effect.catchTag("NotServed", ({ status, page, agreed }) => {
      const refused = refusedWith(status);
      // Given the page too, yt-dlp would write it over what is there.
      if (page === true && straight(c.data)) return Effect.fail(refused);
      if (agreed !== true) return passing(refused);
      // All it told was the kept file's, and the link still serves it.
      if (!usedUp(status)) return Effect.succeed("yes" as const);
      spent.add(id);
      return Effect.andThen(
        keep,
        asking === "fetch" ? Effect.fail(refused) : Effect.succeed("yes" as const),
      );
    }),
    Effect.catchTag("NoAnswer", ({ reason, reached, packed }) =>
      reached
        ? // What a site packs can't be gone on from.
          passing(
            engineError("network", reprobe, { raw: reason }),
            packed === true ? "cannot" : "yes",
          )
        : Effect.fail(engineError("network", noAnswer, { raw: reason })),
    ),
    // The drive's own error reading it: another program may hold it.
    Effect.catchTag("PlatformError", (e) =>
      Effect.fail(engineError("write", backoff, { raw: String(e) })),
    ),
  );
};

// Whether the link led straight to a file's bytes, with no page of a site's.
const straight = (info: Obj) => info["direct"] === true;

// The date its site gave a file the link leads straight to, as yt-dlp's look-up
// read it, in the words of a header; none where it is the time of the answer, as
// a script that forbids caching sends, by this computer's clock.
const dateOf = (info: Obj): string | undefined => {
  const date = num(info, "timestamp");
  if (!straight(info) || str(info, "extractor_key") !== "Generic") return undefined;
  if (date === undefined || date <= 0) return undefined;
  const asked = num(info, "epoch");
  return asked !== undefined && asked - date < 60 ? undefined : new Date(date * 1000).toUTCString();
};

// What the site is told of the version kept as yt-dlp asks for the rest
// unchecked, so that it sends the whole file where that is another now: its
// strong tag, else its date, else the look-up's, each only to the address that
// gave it, since a mirror has its own for the same file.  None once the file was begun again for its site's word.
const conditionOf = (
  { seen, dates, unsure }: Notes,
  id: string,
  format: Obj,
): string | undefined => {
  if (unsure.has(id)) return undefined;
  const at = addressOf(format);
  const said = seen[id]?.at === at ? seen[id] : undefined;
  const looked = dates[id]?.at === at ? dates[id] : undefined;
  return (said?.tag?.startsWith('"') === true ? said.tag : said?.date) ?? looked?.date;
};
const straightFileOf: StraightFiles["of"] = (data, picks, run) => {
  const [pick, ...others] = picks;
  if (pick === undefined || others.length > 0 || !("format" in pick)) return undefined;
  if (!isObj(data) || !straight(data) || run.cookies !== undefined) return undefined;
  if (objs(data, "formats").length !== 1) return undefined;
  const format = formatIn(data, pick.format);
  const from = askedOf(run, format);
  const ending = str(format, "ext");
  if (from === undefined || ending === undefined || cookiesOf(format) !== undefined)
    return undefined;
  if (!/^https?$/.test(protocolOf(format) ?? "")) return undefined;
  return {
    format: pick.format,
    from,
    as: named(`${pick.format}.${ending}`),
  };
};
// What a site's refusal of a file with this status is.
const refusedWith = (status: number): DownloaderError =>
  classify([`ERROR: unable to download video data: HTTP Error ${status}: refused`]);
/** The links yt-dlp finds lead straight to a file. */
export const straightFiles: StraightFiles = {
  of: straightFileOf,
  isOwn: (data) => isObj(data) && directFileOf(data, "") !== undefined,
  refusedWith,
  authorities: (run) => run.tools["yt-dlp"]?.files["ca-certificates"],
};

// A format's address as `Seen` has it, without its query.
const addressOf = (format: Obj) => str(format, "url")?.replace(/[?#].*$/s, "");
// The info with those conditions in the requests of its formats, by their ids.
const withConditions = (info: Obj, conditions: ReadonlyMap<string, string>): Obj =>
  conditions.size === 0
    ? info
    : {
        ...info,
        formats: objs(info, "formats").map((f) => {
          const condition = conditions.get(str(f, "format_id") ?? "");
          if (condition === undefined) return f;
          // yt-dlp sends a format's own headers in place of the info's.
          const headers = f["http_headers"] ?? info["http_headers"];
          return {
            ...f,
            http_headers: { ...(isObj(headers) ? headers : {}), "If-Range": condition },
          };
        }),
      };

// Whether a format has a picture or a sound, as far as yt-dlp says.
const hasTracks = (f: Obj) => str(f, "vcodec") !== "none" || str(f, "acodec") !== "none";

// Whether what came begins as a page does.  No picture or sound does, and yt-dlp
// takes a link's bytes for a file only where they don't, so of either it is no
// file, but what the site says of a link that stopped working since.  A file that
// was known to begin so (`fileNotPage`) is one still, unless a web page came.
const cameAsPage = (fs: FileSystem.FileSystem, file: string, info: Obj) =>
  keptAs(fs, file).pipe(
    Effect.flatMap((f) => f.read(0, Math.min(f.size, FIRST))),
    Effect.map((bytes) => {
      const text = firstText(bytes);
      const markup = info[MARKUP];
      return markup === undefined ? /^\s*</.test(text) : isWebPage(text, markup === "typed");
    }),
    // Whoever takes the file next says so.
    Effect.orElseSucceed(() => false),
  );

// Whether a refusal is the link's, not a busy site's.
const usedUp = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

// yt-dlp's repairs of a file it fetched, but the one `repaired` makes: each
// starts FFmpeg on it, which reads it as itself alone.
const REPAIRS = ["M4a", "Stretched", "DuplicateMoov", "Timestamp", "Duration"].flatMap((name) => [
  "--postprocessor-args",
  `Fixup${name}+ffmpeg_i:${ONLY_ITSELF.join(" ")}`,
]);

// Runs one of FFmpeg's programs on files in `c`'s folder: its exit, its errors
// and the lines it printed.
const runTool = (c: Call, tool: ToolRef, file: string, args: ReadonlyArray<string>) => {
  const out: Array<string> = [];
  return Effect.map(
    Effect.scoped(
      runOnce(
        c.spawner,
        {
          tool,
          file,
          args,
          cwd: c.folder,
          ...(tool.env === undefined ? {} : { env: tool.env }),
        },
        (l) => Effect.sync(() => void out.push(l)),
      ),
    ),
    (r) => ({ ...r, out }),
  );
};

// Whether a file is AAC sound alone, with no container, as some HLS streams'
// pieces are: its first frame's sync, past the ID3 tags such a piece begins with.
// FFprobe goes by the file's name there, and the tags between its frames make it
// doubt what it finds.
const isBareAac = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const { read } = yield* keptAs(fs, file);
    for (let at = 0; ;) {
      const b = yield* read(at, 10);
      if (b.length < 10) return false;
      if (Buffer.from(b.subarray(0, 3)).toString("latin1") !== "ID3")
        return b[0] === 0xff && (b[1]! & 0xf6) === 0xf0;
      // Its length, seven bits a byte, without its header and its footer.
      at += 10 + b.subarray(6, 10).reduce((n, x) => n * 128 + (x & 0x7f), 0);
      if ((b[5]! & 0x10) !== 0) at += 10;
    }
  }).pipe(Effect.orElseSucceed(() => false));

// Makes the file of a playlist's format the MP4 its name says where its pieces
// are MPEG-TS, or sound with no container, joined as they came; and, of a stream
// marked for FFmpeg (`forFfmpeg`), the one FFmpeg would have made, since
// fragmented MP4 keeps the clock its site gave it, which may start hours on.
// yt-dlp makes the first repair too, but looks at the file with an FFprobe that
// can't be told to read it as itself alone, so that one is off
// (`--hls-use-mpegts`).  A file FFprobe can't read stays as it is: whoever takes
// it next says so.
const repaired = (c: Call, id: string, file: string, forFfmpeg: boolean) =>
  Effect.gen(function* () {
    const ffmpeg = c.tools.ffmpeg;
    const [, stem, ending] = /^(.*)\.(mp4|m4a)$/i.exec(file) ?? [];
    if (ffmpeg === undefined || ending === undefined) return;
    if (!isPlaylist(formatIn(c.data, id))) return;
    const bare = yield* isBareAac(c.fs, file);
    const { out } = bare
      ? { out: ["aac"] }
      : yield* runTool(c, ffmpeg, "ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "format=format_name",
          "-of",
          "csv=p=0",
          ...ONLY_ITSELF,
          `file:${file}`,
        ]);
    const from = out.join("").trim();
    const packed = from.split(",").includes("mp4");
    if (!(packed ? forFfmpeg : ["mpegts", "aac", "mp3", "ac3", "eac3"].includes(from))) return;
    const made = `${stem}.temp.${ending}`;
    const ran = yield* runTool(c, ffmpeg, "ffmpeg", [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...ONLY_ITSELF,
      "-f",
      packed ? "mp4" : from,
      "-i",
      `file:${file}`,
      // What yt-dlp's own repair takes; else what FFmpeg takes of a stream it reads.
      ...(forFfmpeg ? [] : ["-map", "0", "-dn", "-ignore_unknown"]),
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      `file:${made}`,
    ]);
    // In yt-dlp's words for its own, which say a full disk too.
    if (ran.exit !== 0) {
      yield* c.fs.remove(made, { force: true }).pipe(Effect.ignore);
      return yield* Effect.fail(classify(ran.stderr.map((l) => `ERROR: Postprocessing: ${l}`)));
    }
    yield* c.fs
      .rename(made, file)
      .pipe(Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })));
  });

// `running`, a run that may have yt-dlp hand a stream to FFmpeg, stopped as a
// failure once it was silent for QUIET_LOOKS looks in a row: no progress
// (`lines`, the lines it printed), and nothing written in its folder.  yt-dlp's
// own requests have a time limit, but that FFmpeg waits on a silent site
// without end.  FFmpeg's own limit (`-rw_timeout`) can't be used: it
// takes a stretch cut off by it for one that ended, goes on with the next and
// exits 0, with a hole in the file (FFmpeg 9.1); and `-xerror` ends as well a
// good stream whose stretches were joined from several, as around an ad.
// Looks are counted, not time, so that a computer that slept isn't taken for a
// silent site.  Ten minutes, a starting value: FFmpeg writes nothing until it
// has read up to 5 MB, which a slow line takes minutes for.  A run that keeps a
// pause between its requests may take several in a row unseen, as when it looks
// up a link that expired, so it is given PAUSES of them more.  A folder that
// can't be read tells nothing.  It counts toward giving up, unlike a site that
// gives no answer: each try of such a stream starts over, which could go on without end.
const LOOK = Duration.seconds(30);
const QUIET_LOOKS = 20;
const PAUSES = 10;
const unlessSilent = <A, E, R>(
  c: Call,
  running: Effect.Effect<A, E, R>,
  spacing: number | undefined,
  lines: () => number = () => 0,
) => Effect.raceFirst(running, silence(c, spacing, lines));
const silence = (c: Call, spacing: number | undefined, lines: () => number) =>
  Effect.gen(function* () {
    const looks = QUIET_LOOKS + Math.ceil((PAUSES * (spacing ?? 0)) / Duration.toMillis(LOOK));
    const written = c.fs.readDirectory(c.folder).pipe(
      Effect.flatMap((names) =>
        Effect.forEach(names, (n) =>
          Effect.map(c.fs.stat(`${c.folder}/${n}`), (i) => [
            n,
            String(i.size),
            Option.match(i.mtime, { onNone: () => 0, onSome: Number }),
          ]),
        ),
      ),
      Effect.map((files) => JSON.stringify([lines(), files])),
      Effect.option,
    );
    let last = yield* written;
    for (let quiet = 0; quiet < looks;) {
      yield* Effect.sleep(LOOK);
      const now = yield* written;
      const same = Option.isSome(now) && Option.isSome(last) && now.value === last.value;
      quiet = same ? quiet + 1 : 0;
      last = now;
    }
    return yield* Effect.fail(engineError("network", backoff, { raw: "the stream went silent" }));
  });

// The picked media formats, each whole, one file each, `<format_id>.<ext>`.
// `fresh`: begun again, whatever is there.
const fetchFormats = (call: Call, picks: ReadonlyArray<Pick>, fresh: boolean) =>
  Effect.gen(function* () {
    const names = call.fs
      .readDirectory(call.folder)
      .pipe(Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })));
    const here = yield* names;
    const c: Call = {
      ...call,
      data: yield* readByYtdlp(
        call.run,
        withEndingHeld(call.data, here),
        new Set(picks.map((p) => p.format)),
        (f) => heldOf(here, str(f, "format_id") ?? "", f).pieces !== undefined,
      ),
    };
    const parts = new Map<string, Set<string>>();
    for (const p of picks) {
      const set = parts.get(p.format) ?? new Set<string>();
      for (const id of p.parts) set.add(id);
      parts.set(p.format, set);
    }
    const ids = [...parts.keys()];

    const rate = yield* c.run.rate.get;
    const spacing = yield* c.run.spacing.get;
    const argsOf = (infoFile: string) => [
      ...fetchArgs(c, infoFile, spacing),
      "-f",
      selector(ids),
      // A fragment that stays unavailable fails the run rather than
      // leaving a hole in a file recorded complete.
      "--abort-on-unavailable-fragments",
      "--no-mtime",
      "-o",
      `${c.folder.replace(/%/g, "%%")}/${"%(format_id)s"}.%(ext)s`,
      ...rateArgs(c, inPieces(c.data, ids), rate),
      // After a dropped connection yt-dlp asks for the rest by itself, and
      // writes an answer that isn't the rest, as the page a link expired into,
      // over what is there (yt-dlp 2026.12.12, `downloader/http.py`).  A link
      // straight to a file often expires so: each drop ends its run, and what
      // is there is compared before the next (`goesOn`).  So it does where a
      // condition holds, which each of yt-dlp's own tries would send again, for
      // the version before.
      ...(once ? ["--retries", "0"] : []),
      // `-O` makes yt-dlp quiet, and it starts FFmpeg with `-loglevel quiet`;
      // FFmpeg's arguments given after win, so its reason for stopping,
      // such as a certificate it can't verify, reaches stderr, and so does what
      // it left out (`whileWhole`), each line with its level.
      // Of a playlist it still makes an MP4, whatever `--hls-use-mpegts` says.
      "--downloader-args",
      `ffmpeg:-loglevel repeat+level+info -nostats${ids.some((id) => isPlaylist(formatIn(c.data, id))) ? " -f mp4" : ""}`,
      "--hls-use-mpegts",
      ...REPAIRS,
      "-O",
      FILE_PRINT,
      "--progress",
      "--progress-template",
      PROGRESS_TEMPLATE,
    ];

    // The formats yt-dlp downloads whole over plain HTTP, whose size it
    // reports and the finished file has: not a fragmented one.
    const whole = new Set(
      ids.filter((id) => {
        const f = objs(c.data, "formats").find((x) => str(x, "format_id") === id);
        return f !== undefined && /^https?$/.test(protocolOf(f) ?? "");
      }),
    );
    const notes = yield* notesIn(c.fs, c.folder);
    // Without them a good part would read as one that can't be gone on from.
    if (notes.unread !== undefined && !fresh)
      return yield* Effect.fail(engineError("write", backoff, { raw: notes.unread }));
    const { sizes, seen, dates, mixed, spent, doubted, unsure, unproven, forget } = notes;
    const looks = yield* FiberSet.make<void>();
    const asked = (id: string) => askedOf(c.run, formatIn(c.data, id));
    // A person's own file is never begun again unsaid: the fetch fails with
    // why, and the core calls it `fresh`.
    const own = directFileOf(c.data, "") !== undefined;
    const at = (name: string) => `${c.folder}/${name}`;
    // Whether bytes that were kept are gone, so that this fetch began a file
    // again from its start.
    let lost = false;
    // Everything of a file that may not be gone on from, or kept as finished,
    // goes before it is fetched again, whatever comes of that: only so can no
    // tool join the two.  It is marked first and forgotten last, so a crash in
    // between, or a file the drive won't give up, is met again.
    const drop = (id: string) =>
      Effect.gen(function* () {
        const there = Object.values(heldOf(yield* names, id, formatIn(c.data, id)));
        if (there.length > 0) {
          lost = true;
          mixed.add(id);
          sizes[id] ??= NO_LENGTH;
          yield* notes.keep;
          for (const name of there) yield* clear(c.fs, at(name));
        }
        const doubt = doubted.has(id) || unsure.has(id);
        forget(id);
        if (!doubt) return;
        unsure.add(id);
        sizes[id] = NO_LENGTH;
      });
    // The files whose link answered the comparison, and those of which this
    // fetch then brought something.
    const answered = new Set<string>();
    const came = new Set<string>();
    // The lengths gone on from.  What the site says of such a file later is no
    // word of the version it was begun as.
    const had = new Map<string, number>();
    // What the site is held to for those that go on unchecked.
    const conditions = new Map<string, string>();
    const left = yield* names;
    // Noted before FFmpeg can finish its file.
    const suspect = (id: string) => {
      unproven.add(id);
      sizes[id] ??= NO_LENGTH;
    };
    // yt-dlp and FFmpeg may take turns at a stream, as it is fetched signed in and
    // out, and neither goes on from the other's: of a part with no note of its
    // pieces, FFmpeg's, yt-dlp would write its own after it; and with a note left
    // beside what FFmpeg writes next, it would take that for its own.
    for (const id of ids) {
      const format = formatIn(c.data, id);
      const { part, pieces } = heldOf(left, id, format);
      const protocol = protocolOf(format);
      if (protocol === "m3u8_native" && part !== undefined && pieces === undefined) {
        lost = true;
        yield* clear(c.fs, at(part));
      } else if (protocol === "m3u8" && !beyondFfmpeg(c.route) && pieces !== undefined) {
        lost = true;
        // The note last, so a crash in between is met again.
        const names = left.filter((n) => part !== undefined && n.startsWith(part));
        for (const name of [...names, pieces]) yield* clear(c.fs, at(name));
      }
      const { file } = heldOf(left, id, format);
      if (unproven.has(id) && file !== undefined) {
        lost = true;
        yield* clear(c.fs, at(file));
      }
      if (protocol === "m3u8" && !beyondFfmpeg(c.route) && (file === undefined || unproven.has(id)))
        suspect(id);
      else if (unproven.has(id)) forget(id);
    }
    for (const id of whole) {
      const format = formatIn(c.data, id);
      const { file, part } = heldOf(left, id, format);
      if (file === undefined && part === undefined) {
        yield* drop(id);
        continue;
      }
      if (part === undefined && !mixed.has(id) && !fresh) continue;
      let is: Continues = "another";
      if (part !== undefined && !mixed.has(id) && !fresh) {
        const http = HttpClient.tap(c.run.http, (res) =>
          Effect.sync(() => void (res.status < 300 && answered.add(id))),
        );
        const run = { ...c.run, http };
        const size = yield* c.fs.stat(at(part)).pipe(
          Effect.map((i) => Number(i.size)),
          Effect.orElseSucceed(() => 0),
        );
        is = yield* goesOn({ fs: c.fs, run, data: c.data }, notes, id, format, at(part));
        if (is === "yes") {
          had.set(id, size);
          const condition = spent.has(id) ? conditionOf(notes, id, format) : undefined;
          if (condition !== undefined && size > 0) conditions.set(id, condition);
          continue;
        }
      }
      if (own && !fresh) {
        yield* notes.keep;
        return yield* Effect.fail(
          engineError(
            is === "another" ? "another_file" : is === "unnoted" ? "not_noted" : "cannot_continue",
            startsOver,
          ),
        );
      }
      yield* drop(id);
    }
    yield* notes.keep;
    const once = straight(c.data) || conditions.size > 0;

    // A file transferred as another size than its download started at, or
    // whose site says at its end that it is another version, was stitched
    // from two: one more run fetches it whole; a person's own stays, known as
    // mixed, until the core begins it again.
    const infoFile = yield* writeInfo(c, withChecks(c.tools, withConditions(c.data, conditions)));
    // Of a link straight to a file, those a run of this fetch brings from their
    // first byte: over a single connection, so of a single version, whatever
    // the site has by their end.
    const single = new Set<string>();
    for (let run = 0; ; run++) {
      // How long yt-dlp says each file is that it wrote, of a link straight to
      // one, which no fixup rewrites.
      const wrote = new Map<string, number>();
      const progress = progressTracker(ids, c.report, offeredSizes(c.data));
      const files = new Map<string, string>();
      // The site is asked what it says of a file as its transfer begins, once
      // it is seen to serve it: a link that works once is yt-dlp's to use.
      const looking = new Set(Object.keys(seen));
      const look = (id: string, total: number) => {
        const from = asked(id);
        if (looking.has(id) || from === undefined || (had.get(id) ?? 0) > 0) return Effect.void;
        looking.add(id);
        return see(from).pipe(
          Effect.flatMap(({ restarts: _restarts, ...s }) => {
            // It says nothing of the file yt-dlp was given.
            if (s.page === true) return Effect.void;
            // Another size already: another version than the one transferring.
            if (s.size !== undefined && total !== NO_LENGTH && s.size !== total) return Effect.void;
            seen[id] = s;
            return notes.keep;
          }),
          Effect.ignore,
        );
      };
      const onLine = (l: string): Effect.Effect<void> => {
        const file = fileLine.exec(l);
        if (file !== null) {
          const id = JSON.parse(file[1]!) as string;
          files.set(id, JSON.parse(file[2]!) as string);
          came.add(id);
          return Effect.void;
        }
        const prog = progressLine.exec(l);
        if (prog === null) return Effect.void;
        const p = JSON.parse(prog[1]!) as Json;
        if (!isObj(p)) return Effect.void;
        const id = JSON.parse(prog[2]!) as string;
        const done = num(p, "downloaded_bytes");
        if (straight(c.data) && whole.has(id) && str(p, "status") === "finished" && done)
          wrote.set(id, done);
        if (!whole.has(id) || str(p, "status") !== "downloading") return progress(p, id);
        // The site served it from its start after all: another one is begun,
        // or a web page in its place.  Its noted size stays, which tells them
        // apart from the file.
        let again: Effect.Effect<void> = Effect.void;
        if ((num(p, "downloaded_bytes") ?? Infinity) < (had.get(id) ?? 0)) {
          lost = true;
          delete seen[id];
          delete dates[id];
          looking.delete(id);
          had.delete(id);
          const changed = conditions.delete(id);
          // Another version's by the site's own word, so its size is the one noted.
          if (changed) {
            unsure.add(id);
            sizes[id] = num(p, "total_bytes") ?? NO_LENGTH;
          }
          again = Effect.andThen(
            notes.keep,
            c.report.beganAgain?.(changed ? "another" : "cannot") ?? Effect.void,
          );
        }
        if (straight(c.data) && !had.has(id)) single.add(id);
        // A run that sends no length can't be checked, and a length first
        // sent for a resume's range, as some sites send, is the one noted.
        const total = num(p, "total_bytes") ?? NO_LENGTH;
        const noted = sizes[id];
        const first = noted === undefined || (noted === NO_LENGTH && total !== NO_LENGTH);
        const other = !first && total !== NO_LENGTH && total !== noted && !mixed.has(id);
        if (first) sizes[id] = total;
        const date = noted === undefined && !had.has(id) ? dateOf(c.data) : undefined;
        const from = addressOf(formatIn(c.data, id));
        if (date !== undefined && from !== undefined) dates[id] = { at: from, date };
        if (other) mixed.add(id);
        const note = first || other;
        came.add(id);
        return (note ? notes.keep : notes.keepOwed).pipe(
          Effect.andThen(again),
          Effect.andThen(progress(p, id)),
          Effect.andThen(looking.has(id) ? Effect.void : FiberSet.run(looks, look(id, total))),
          Effect.asVoid,
        );
      };
      let lines = 0;
      const heard = (l: string) => Effect.suspend(() => (lines++, onLine(l)));
      // The one FFmpeg is at, and those it wrote whole.
      let current: string | undefined;
      const written = new Set<string>();
      const running = Effect.scoped(
        runYtdlp(
          c.spawner,
          commandOf(c.tools, argsOf(infoFile), c.folder),
          heard,
          c.run,
          undefined,
          whileWhole({
            // Its formats come in turn, so the first without a file is the one.  One
            // yt-dlp hands over by itself is known only now.
            lacks: () => {
              const lacks = formatIn(c.data, current ?? "")[LACKS];
              return Array.isArray(lacks) ? lacks : [];
            },
            begins: Effect.suspend(() => {
              current = ids.find((id) => !files.has(id) && !written.has(id));
              if (current === undefined || unproven.has(current)) return Effect.void;
              suspect(current);
              return notes.keep;
            }),
            ends: Effect.suspend(() => {
              if (current === undefined) return Effect.void;
              written.add(current);
              forget(current);
              return notes.keep;
            }),
          }),
        ),
      );
      const ran = yield* (
        ids.every((id) => whole.has(id)) ? running : unlessSilent(c, running, spacing, () => lines)
      ).pipe(
        // The first without a file, as below.
        Effect.mapError((e) =>
          ofFormat(
            e,
            ids.find((id) => !files.has(id)),
          ),
        ),
        Effect.ensuring(notes.keepOwed), // Stopped by a pause too.
      );
      // One still waiting would note a file already done with.
      yield* FiberSet.clear(looks);
      if (ran.exit !== 0) {
        // Its formats come in turn, so the first without a file is the one.
        const at = ids.find((id) => !files.has(id));
        const error = ofFormat(classify(ran.stderr), at);
        // An empty file ends as a cut connection does; its site tells them
        // apart, but for one it ever gave a size or a byte of, which is only
        // empty for now.
        const from = at === undefined ? undefined : asked(at);
        const size = at === undefined ? undefined : measure(formatIn(c.data, at), "filesize");
        if (
          straight(c.data) &&
          at !== undefined &&
          from !== undefined &&
          !had.has(at) &&
          size === undefined &&
          !((sizes[at] ?? 0) > 0) &&
          ran.stderr.some((l) => /Did not get any data blocks/i.test(l)) &&
          (yield* isEmpty(from))
        )
          return yield* Effect.fail(engineError("no_files", final));
        // Whatever else went wrong goes first, as a write that failed beside it.
        const refused = error._tag === "engine_error" && error.code === "media_url_refused";
        if (refused && at !== undefined && answered.has(at) && !came.has(at)) {
          spent.add(at);
          yield* notes.keep;
        }
        // A drop of a run that got further, which yt-dlp was given no retry for:
        // the site answers, so the next needs no long wait.  Where kept bytes
        // were lost, as at a site that can't continue a file, each try is the
        // whole file again, so the waits between them grow.
        if (
          once &&
          at !== undefined &&
          came.has(at) &&
          error._tag === "engine_error" &&
          error.code === "network" &&
          error.class._tag === "backoff"
        )
          return yield* Effect.fail({
            ...error,
            class: lost ? backoff : { ...backoff, after: DROPPED },
          });
        return yield* Effect.fail(error);
      }

      // yt-dlp found a file there that a run Arroxy didn't hear to its end made
      // meanwhile: the next try clears it.
      if (ids.some((id) => unproven.has(id) && protocolOf(formatIn(c.data, id)) === "m3u8"))
        return yield* Effect.fail(
          engineError("network", backoff, { raw: "a stream's file came from an earlier run" }),
        );
      const missing = ids.filter((id) => !files.has(id));
      if (missing.length > 0)
        return yield* Effect.fail(
          ofFormat(
            engineError("files_missing", notReadable, {
              params: { formats: missing },
              raw: ran.stderr.slice(-5).join("\n"),
            }),
            missing[0],
          ),
        );
      const pages: Array<string> = [];
      for (const id of ids)
        if (
          (straight(c.data) || hasTracks(formatIn(c.data, id))) &&
          (yield* cameAsPage(c.fs, files.get(id)!, c.data))
        )
          pages.push(id);
      if (pages.length > 0) {
        for (const id of pages) yield* drop(id);
        yield* notes.keep;
        return yield* Effect.fail(ofFormat(engineError("media_url_refused", reprobe), pages[0]));
      }
      const stitched: Array<string> = [];
      for (const id of ids) {
        // One that went on unchecked is held to every size it was ever said to have.
        const got = spent.has(id) && had.has(id) ? wrote.get(id) : undefined;
        const lengths = [sizes[id], measure(formatIn(c.data, id), "filesize")];
        if (
          got !== undefined &&
          lengths.some((n) => n !== undefined && n !== NO_LENGTH && n !== got)
        )
          mixed.add(id);
        const from = asked(id);
        const then = seen[id];
        const is = mixed.has(id)
          ? "another"
          : from === undefined || then === undefined || single.has(id)
            ? "one"
            : yield* keptAs(c.fs, files.get(id)!).pipe(
                Effect.flatMap((file) => cameWhole(from, file, then, unsure.has(id))),
                // Its file can't be read back: whoever takes it next says so.
                Effect.orElseSucceed(() => "one" as const),
              );
        if (is === "unsure") doubted.add(id);
        if (is !== "one") stitched.push(id);
      }
      if (stitched.length === 0) {
        for (const id of ids) {
          const marked = protocolOf(formatIn(call.data, id)) === "m3u8";
          const read = protocolOf(formatIn(c.data, id)) !== "m3u8";
          yield* repaired(c, id, files.get(id)!, marked && read);
        }
        ids.forEach(forget);
        yield* notes.keep;
        return ids.map((id): Fetched => ({
          format: id,
          parts: [...(parts.get(id) ?? [])],
          path: files.get(id)!,
          ...compact<{ readonly bytes?: number }>({ bytes: wrote.get(id) }),
        }));
      }
      for (const id of stitched) mixed.add(id);
      if (own) {
        yield* notes.keep;
        return yield* Effect.fail(engineError("another_file", startsOver));
      }
      yield* notes.keep;
      // Changed again while it was fetched whole: try later.
      if (run > 0)
        return yield* Effect.fail(
          ofFormat(
            engineError("changed_at_site", backoff, { params: { formats: stitched } }),
            stitched[0],
          ),
        );
      for (const id of stitched) {
        yield* drop(id);
        had.delete(id);
      }
      yield* notes.keep;
    }
  });

// ---- A part of an item.

// How a format's pieces are found: a single file from the index at its start
// (MP4 and M4A's `sidx`, WebM's Cues), a segment list from its playlist
// (HLS) or its fragment list (DASH).  Any other format has no index.
type Source = "file" | "hls" | "dash";
const INDEXED_FILES = new Set(["mp4", "m4a", "webm", "weba"]);
/**
 * A span's body as exactly `n` bytes, however its chunks come: one that runs
 * past them is cut there, and one that ends short fails with `short`, as a
 * dropped connection does, rather than passing for the span's clean end.
 */
export const exactly = <E>(
  body: Stream.Stream<Uint8Array, E>,
  n: number,
  short: E,
): Stream.Stream<Uint8Array, E> =>
  Stream.suspend(() => {
    let got = 0;
    return body.pipe(
      // Each chunk says whether it ends the span, since a pull may carry
      // several and the count runs ahead of the ones still to be taken.
      Stream.map((chunk) => {
        const kept = chunk.subarray(0, Math.max(0, n - got));
        got += kept.length;
        return { kept, ends: got >= n };
      }),
      Stream.takeUntil((c) => c.ends),
      Stream.map((c) => c.kept),
      Stream.filter((chunk) => chunk.length > 0),
      Stream.concat(Stream.suspend(() => (got < n ? Stream.fail(short) : Stream.empty))),
    );
  });

const sourceOf = (f: Obj): Source | NoIndex => {
  const protocol = protocolOf(f) ?? "";
  if (protocol === "m3u8" || protocol === "m3u8_native") return "hls";
  if (protocol === "http_dash_segments")
    return Array.isArray(f["fragments"]) ? "dash" : "unsupported";
  if (/^https?$/.test(protocol))
    return INDEXED_FILES.has(str(f, "ext") ?? "") ? "file" : "no_index";
  return "unsupported";
};

// Why a part of a format can't be fetched, from what the probe says of it,
// or undefined when it can be expected to be.  A segment list always has its
// index.  A single file has one where the site serves it fragmented, which
// the probe knows only of DASH's own (`*_dash`: YouTube's), so any other is
// taken to have none; the fetch still reads it as it finds it.
const noPartOf = (f: Obj): "no_index" | "unsupported" | undefined => {
  const source = sourceOf(f);
  if (source === "hls" || source === "dash") return undefined;
  if (source === "file")
    return (str(f, "container") ?? "").endsWith("_dash") ? undefined : "no_index";
  return source === "no_index" ? "no_index" : "unsupported";
};

// What yt-dlp's own HLS and DASH downloaders take for a part: the info fields
// that put the pieces in place of the whole, and what the pieces add up to.
interface PartPlan {
  readonly patch: Obj;
  readonly startsAt: number; // seconds into the item
  readonly seconds: number;
  readonly bytes?: number;
}

// What would make yt-dlp pick another downloader for a format, or chunk its
// request, which a read of a plain file drops.
const plain = (o: Obj): Obj => {
  const { downloader_options: _o, fragments: _f, hls_aes: _a, ...rest } = o;
  return rest;
};
// The info a run that asks for byte ranges loads, a read of plain files or a
// part's pieces: yt-dlp downloads each format as the info under that format
// (YoutubeDL's `process_video_result`), and a -J repeats its best format's
// own fields at its top level, YouTube's chunk size among them, so the top
// drops what each format does.  A chunked read of a `Range` reads to its
// end, then asks on from past it and fails "Conflicting range"
// (downloader/http.py), and from yt-dlp 2026.12.12 each piece is read in
// the info's chunks too (downloader/fragment.py).
const readableInfo = (data: Obj, formats: ReadonlyArray<Obj>): Obj => ({
  ...plain(data),
  formats,
});
// A format as yt-dlp reads it for its index, as a plain file: the first
// `bytes` of it, or all of it (a playlist).
const readableAs = (
  f: Obj,
  id: string,
  bytes: number | undefined,
  at: { readonly url: string; readonly offset: number } | undefined,
): Obj => {
  const rest = plain(f);
  const headers = isObj(rest["http_headers"]) ? rest["http_headers"] : {};
  const offset = at?.offset ?? 0;
  return {
    ...rest,
    ...(at === undefined ? {} : { url: at.url }),
    format_id: id,
    protocol: "https",
    ext: "bin",
    http_headers:
      bytes === undefined
        ? headers
        : { ...headers, Range: `bytes=${offset}-${offset + bytes - 1}` },
  };
};

// What each of `files` printed, by format.
const printedTo =
  <E>(files: Map<string, string>, rest: (line: string) => Effect.Effect<void, E>) =>
  (line: string): Effect.Effect<void, E> => {
    const file = fileLine.exec(line);
    if (file === null) return rest(line);
    files.set(JSON.parse(file[1]!) as string, JSON.parse(file[2]!) as string);
    return Effect.void;
  };

// How far past what a format's pieces add up to yt-dlp may download before
// the run stops: a server that ignores `Range` sends the whole file, in a
// response with no length that yt-dlp's own `--max-filesize` can't judge.
const OVERRUN = 1024 * 1024;
// How much of an MPEG-TS segment is read for its first timestamp: far enough
// in to hold a PES start of the picture and of the sound.
const CLOCK_BYTES = 128 * 1024;
const overrun =
  (allowed: ReadonlyMap<string, number>, format: (id: string) => string) =>
  (line: string): Effect.Effect<void, DownloaderError> => {
    const prog = progressLine.exec(line);
    if (prog === null) return Effect.void;
    const id = JSON.parse(prog[2]!) as string;
    const p = JSON.parse(prog[1]!) as Json;
    const max = allowed.get(id);
    const done = isObj(p) ? num(p, "downloaded_bytes") : undefined;
    return max !== undefined && done !== undefined && done > max + OVERRUN
      ? Effect.fail(
          engineError("section_range_ignored", notReadable, { params: { format: format(id) } }),
        )
      : Effect.void;
  };

// The picked media formats for one stretch of the item, each fetched as only
// the pieces that cover it, by yt-dlp's own downloader, so the limit, the
// route, the site's proofs and the progress hold as for any download; then
// FFmpeg cuts each local file (it makes no request), every file from the
// same keyframe, the picture's at or before the start, so the files stay in
// step; each says where it starts (`Fetched.starts`), and Media cuts the rest.
// A format with no index fails (`section_no_index`): the whole is never
// downloaded to cut a part from it.  Files are named
// `<format_id>.<from>-<to>.<starts>.<ext>`, in ms, `to` `end` when open; the
// pieces, before the cut, `<format_id>.<from>-<to>.<hash>.pieces.<ext>`.
const fetchPart = (c: Call, picks: ReadonlyArray<Pick>, range: Range) =>
  Effect.gen(function* () {
    const parts = new Map<string, Set<string>>();
    for (const p of picks) {
      const set = parts.get(p.format) ?? new Set<string>();
      for (const id of p.parts) set.add(id);
      parts.set(p.format, set);
    }
    const ids = [...parts.keys()];
    const ffmpeg = c.tools.ffmpeg;
    if (ffmpeg === undefined) return yield* Effect.fail(missingTool("ffmpeg"));
    const from = (range.from ?? 0) / 1000;
    const to = range.to === undefined ? undefined : range.to / 1000;
    const stem = (id: string) => `${id}.${range.from ?? 0}-${range.to ?? "end"}`;
    const formats = new Map<string, Obj>();
    for (const id of ids) {
      const f = objs(c.data, "formats").find((x) => str(x, "format_id") === id);
      if (f === undefined)
        return yield* Effect.fail(engineError("bad_pick", notReadable, { params: { format: id } }));
      formats.set(id, f);
    }
    const format = (id: string) => formats.get(id)!;
    const ext = (id: string) => str(format(id), "ext") ?? "mp4";
    const finalOf = (id: string, starts: number) => `${c.folder}/${stem(id)}.${starts}.${ext(id)}`;
    const noIndex = (id: string, reason: NoIndex) =>
      Effect.fail(engineError("section_no_index", notReadable, { params: { format: id, reason } }));

    // A format whose cut an earlier attempt finished needs nothing, unless
    // another is yet to be cut: every file starts at the picture's keyframe,
    // which a finished file's name doesn't give.
    const names = yield* c.fs.readDirectory(c.folder).pipe(Effect.orElseSucceed(() => []));
    const finished = new Map<string, number>();
    for (const id of ids) {
      const head = `${stem(id)}.`;
      const tail = `.${ext(id)}`;
      for (const n of names) {
        const middle =
          n.startsWith(head) && n.endsWith(tail) ? n.slice(head.length, -tail.length) : "";
        if (/^-?\d+$/.test(middle)) finished.set(id, Number(middle));
      }
    }
    const hasPicture = (id: string) => parts.get(id)?.has("picture") === true;
    const left: Array<string> = ids.filter((id) => !finished.has(id));
    if (left.length > 0)
      for (const [id, starts] of finished) {
        yield* c.fs.remove(finalOf(id, starts), { force: true }).pipe(Effect.ignore);
        finished.delete(id);
        left.push(id);
      }
    const sources = new Map(left.map((id) => [id, sourceOf(format(id))] as const));
    for (const [id, source] of sources)
      if (source !== "file" && source !== "hls" && source !== "dash")
        return yield* noIndex(id, source);

    const rate = yield* c.run.rate.get;
    const spacing = yield* c.run.spacing.get;
    // yt-dlp may not start FFmpeg itself: a stream its own downloader can't
    // take is handed to it, and it connects outside the route, with no limit.
    // It goes without FFmpeg (`baseArgs`), and that stream fails.
    const { ffmpeg: _ffmpeg, ...bare } = c.tools;
    const base = (infoFile: string) => [
      ...baseArgs({ route: c.route, run: c.run, tools: bare, spacing }),
      "--fixup",
      "never",
      "--load-info-json",
      infoFile,
      "--no-mtime",
    ];

    // Where each playlist read ended up, after its redirects.
    const finals = new Map<string, string>();
    // What a read that failed left in the folder.
    const dropRead = (name: string) =>
      c.fs.readDirectory(c.folder).pipe(
        Effect.flatMap((names) =>
          Effect.forEach(
            names.filter((n) => n.startsWith(`${name}.r`) && n.endsWith(".bin")),
            (n) => c.fs.remove(`${c.folder}/${n}`, { force: true }),
          ),
        ),
        Effect.ignore,
      );
    // Each wanted format's first `bytes` (or its playlist, with none) as yt-dlp
    // downloads them, read from the folder.  A wanted file is a format's own,
    // or (with `at`) a piece of it at its own address, such as one segment;
    // `key` tells several of a format apart.
    const read = (
      wanted: ReadonlyArray<{
        readonly id: string;
        readonly bytes: number | undefined;
        readonly key?: string;
        readonly at?: { readonly url: string; readonly offset: number };
      }>,
      name: string,
    ) =>
      Effect.gen(function* () {
        const out = new Map<string, Uint8Array>();
        if (wanted.length === 0) return out;
        const named = wanted.map((w, i) => ({ ...w, name: `r${i}` }));
        const infoFile = yield* writeInfo(
          c,
          readableInfo(
            c.data,
            named.map((w) => readableAs(format(w.id), w.name, w.bytes, w.at)),
          ),
          name,
        );
        const printed = new Map<string, string>();
        const hops: Array<Hop> = [];
        const playlists = named.some((w) => w.bytes === undefined);
        const ofName = new Map(named.map((w) => [w.name, w.id]));
        const guard = overrun(
          new Map(named.flatMap((w) => (w.bytes === undefined ? [] : [[w.name, w.bytes]]))),
          (n) => ofName.get(n) ?? n,
        );
        const ran = yield* Effect.scoped(
          runYtdlp(
            c.spawner,
            commandOf(
              c.tools,
              [
                ...base(infoFile),
                "-f",
                selector(named.map((w) => w.name)),
                "--no-part",
                "--force-overwrites",
                // A playlist's names are relative to where its request ends
                // up, which only the traffic shows.
                ...(playlists ? ["--print-traffic"] : []),
                // A server that ignores `Range` sends the whole file, which
                // yt-dlp refuses from its length before it reads any of it
                // when it has one (`overrun` stops the rest).
                ...(named.every((w) => w.bytes !== undefined)
                  ? ["--max-filesize", String(Math.max(...named.map((w) => w.bytes!)))]
                  : []),
                "-o",
                `${c.folder.replace(/%/g, "%%")}/${name}.%(format_id)s.%(ext)s`,
                "-O",
                FILE_PRINT,
                "--progress",
                "--progress-template",
                PROGRESS_TEMPLATE,
              ],
              c.folder,
            ),
            printedTo(printed, (l) => {
              const hop = playlists ? hopOf(l) : undefined;
              if (hop !== undefined) hops.push(hop);
              return guard(l);
            }),
            c.run,
          ),
        );
        if (ran.exit !== 0)
          return yield* Effect.fail(
            ofFormat(classify(ran.stderr), named.find((w) => !printed.has(w.name))?.id),
          );
        for (const w of named)
          if (w.bytes === undefined)
            finals.set(w.id, finalUrl(hops, str(format(w.id), "url") ?? ""));
        for (const w of named) {
          const file = printed.get(w.name);
          const bytes =
            file === undefined
              ? undefined
              : yield* c.fs.readFile(file).pipe(Effect.orElseSucceed(() => undefined));
          if (file !== undefined) yield* c.fs.remove(file, { force: true }).pipe(Effect.ignore);
          // No file, or more than asked for: the site ignored the range.
          if (bytes === undefined || (w.bytes !== undefined && bytes.length > w.bytes))
            return yield* Effect.fail(
              engineError("section_range_ignored", notReadable, { params: { format: w.id } }),
            );
          out.set(w.key ?? w.id, bytes);
        }
        return out;
      }).pipe(Effect.ensuring(dropRead(name)));

    // What each format's index says to download.
    // Reading what each format's pieces are comes first and is the same
    // whatever the start; what to download of them is then planned from a
    // start (below), which the sound's and the picture's differ in.
    const plans = new Map<string, PartPlan>();
    const planners = new Map<
      string,
      (start: number) => Effect.Effect<Plan | None | undefined, DownloaderError>
    >();
    const ofSource = (source: Source) => left.filter((id) => sources.get(id) === source);

    // A playlist the site's extractor already gave (with an advertisement
    // left out, say) is the one to trim; any other is read.
    const given = (id: string) => str(format(id), "hls_media_playlist_data");
    const playlists = new Map<string, Media | None>();
    for (const id of ofSource("hls")) {
      const text = given(id);
      if (text !== undefined) playlists.set(id, parseMedia(text, str(format(id), "url") ?? ""));
    }
    for (const [id, text] of yield* read(
      ofSource("hls")
        .filter((id) => given(id) === undefined)
        .map((id) => ({ id, bytes: undefined })),
      "playlist",
    ))
      playlists.set(
        id,
        parseMedia(new TextDecoder().decode(text), finals.get(id) ?? str(format(id), "url") ?? ""),
      );

    // The item's time at each segment of a playlist of MPEG-TS or fMP4 segments
    // is how far its first timestamp is past the earliest of the streams being
    // fetched (`clock.ts`); a playlist that has none, or whose first bytes
    // carry none, goes by its own lengths.  A read of first bytes that fails
    // for any reason leaves the playlist to its lengths too: the pieces' own
    // run fails for a reason that matters, and says it.
    const unreadable = Effect.catch(() => Effect.succeed(new Map<string, Uint8Array>()));
    // The first bytes of a segment, asked as yt-dlp's own downloader asks for
    // the whole: the site's extra query on every segment's URL included.
    const withExtra = (id: string, address: string) => {
      const extra = str(format(id), "extra_param_to_segment_url");
      if (extra === undefined) return address;
      try {
        const u = new URL(address);
        for (const [k, v] of new URLSearchParams(extra)) u.searchParams.set(k, v);
        return u.href;
      } catch {
        // an address that is no URL is the pieces' run to refuse
        return address;
      }
    };
    const headOf = (id: string, media: Media, i: number) => {
      const seg = media.segments[i]!;
      return {
        bytes: Math.min(CLOCK_BYTES, seg.range?.size ?? CLOCK_BYTES),
        at: { url: withExtra(id, seg.uri), offset: seg.range?.start ?? 0 },
      };
    };
    // How each clocked playlist's segment bytes say where they start: a
    // fragmented MP4's by the timescales of its init, read first.
    const clocked = [...playlists].flatMap(([id, m]) =>
      m._tag === "media" && m.clock !== undefined ? [id] : [],
    );
    const stampOf = new Map<string, (bytes: Uint8Array) => number | undefined>();
    for (const id of clocked) {
      const m = playlists.get(id) as Media;
      if (m.clock === "ts") stampOf.set(id, firstTimestamp);
    }
    const inits = clocked.filter((id) => (playlists.get(id) as Media).clock === "fmp4");
    for (const [id, bytes] of yield* read(
      inits.map((id) => {
        const init = (playlists.get(id) as Media).init!;
        return {
          id,
          bytes: Math.min(CLOCK_BYTES, init.range?.size ?? CLOCK_BYTES),
          at: { url: withExtra(id, init.uri), offset: init.range?.start ?? 0 },
        };
      }),
      "clockinit",
    ).pipe(unreadable)) {
      const scales = timescalesOf(bytes);
      if (scales !== undefined) stampOf.set(id, (b) => firstDecodeTime(b, scales));
    }
    const firsts = new Map<string, number>();
    const readable = clocked.filter((id) => stampOf.has(id));
    for (const [id, bytes] of yield* read(
      readable.map((id) => ({ id, ...headOf(id, playlists.get(id) as Media, 0) })),
      "clock",
    ).pipe(unreadable)) {
      const t = stampOf.get(id)!(bytes);
      if (t !== undefined) firsts.set(id, t);
    }
    // Every playlist's zero is the same instant, so a picture and a sound in
    // playlists of their own keep the offset their streams have.
    let zero: number | undefined;
    for (const t of firsts.values()) zero = zero === undefined || elapsed(zero, t) < 0 ? t : zero;

    const trimmed = (id: string, start: number) =>
      Effect.gen(function* () {
        const media = playlists.get(id)!;
        if (media._tag === "none") return media;
        const clock = zero;
        const found =
          clock === undefined || !firsts.has(id)
            ? nominalCover(media, start, to)
            : ((yield* locate(
                nominalStarts(media),
                (indices) =>
                  Effect.map(
                    read(
                      indices.map((i) => ({ id, key: String(i), ...headOf(id, media, i) })),
                      "clock",
                    ).pipe(unreadable),
                    (heads) => {
                      const times = new Map<number, number>();
                      for (const [key, bytes] of heads) {
                        const t = stampOf.get(id)!(bytes);
                        if (t !== undefined)
                          times.set(Number(key), since(clock, t, media.clock === "ts"));
                      }
                      return times;
                    },
                  ),
                start,
                to,
              )) ?? nominalCover(media, start, to));
        return found === undefined || found === "past"
          ? undefined
          : hlsPlan(media, found.first, found.last, found.startsAt);
      });
    for (const id of ofSource("hls")) planners.set(id, (start) => trimmed(id, start));

    // A single file's index may run past the bytes first read: once more,
    // with as many as it needs.
    let want = ofSource("file").map((id) => ({ id, bytes: HEAD_BYTES as number | undefined }));
    for (let round = 0; want.length > 0; round++) {
      const again: typeof want = [];
      for (const [id, head] of yield* read(want, `index${round}`)) {
        const f = format(id);
        const index = ["webm", "weba"].includes(ext(id))
          ? webmIndex(head, measure(f, "filesize"), measure(c.data, "duration"))
          : mp4Index(head);
        if (index._tag === "none") return yield* noIndex(id, index.reason);
        if (index._tag === "more") {
          if (round > 0) return yield* noIndex(id, "unsupported");
          again.push({ id, bytes: index.bytes });
        } else
          planners.set(id, (start) =>
            Effect.succeed(rangesPlan(str(f, "url") ?? "", index, start, to)),
          );
      }
      want = again;
    }

    for (const id of ofSource("dash")) {
      const f = format(id);
      planners.set(id, (start) =>
        Effect.succeed(
          fragmentsPlan(
            objs(f, "fragments") as ReadonlyArray<Fragment>,
            str(f, "fragment_base_url") ?? str(f, "url") ?? "",
            start,
            to,
          ),
        ),
      );
    }

    // The picture is planned first. Its cut starts at a keyframe at or after
    // where its first piece starts, which is before the range's start, and
    // every other file starts at that keyframe too, so the others' pieces
    // reach back to where the picture's do.
    const plan = (id: string, start: number) =>
      Effect.gen(function* () {
        const p = yield* planners.get(id)!(start);
        if (p === undefined) return yield* noIndex(id, "uncovered");
        if (p._tag === "none") return yield* noIndex(id, p.reason);
        plans.set(id, {
          patch: {
            protocol: "m3u8_native",
            hls_media_playlist_data: wholePlaylist(p.playlist, str(format(id), "url") ?? "", true)
              .playlist,
          },
          startsAt: p.startsAt,
          seconds: p.seconds,
          ...(p.bytes === undefined ? {} : { bytes: p.bytes }),
        });
      });
    const lead = left.find(hasPicture);
    if (lead !== undefined) yield* plan(lead, from);
    for (const id of left)
      if (id !== lead)
        yield* plan(id, lead === undefined ? from : Math.min(from, plans.get(lead)!.startsAt));

    if (left.length > 0) {
      // A joined file is named by what it joins, so a run that resumes a
      // `.part` never continues one built from another list of pieces (the
      // file changed at its site, or the signed URLs did): the list without
      // its URLs' queries, which expire.
      const joined = new Map(
        left.map((id) => {
          const list = JSON.stringify(plans.get(id)!.patch).replace(/\?[^\s"\\]*/g, "");
          return [
            id,
            `${stem(id)}.${createHash("sha256").update(list).digest("hex").slice(0, 10)}`,
          ] as const;
        }),
      );
      const names = yield* c.fs.readDirectory(c.folder).pipe(Effect.orElseSucceed(() => []));
      for (const id of left)
        for (const name of names)
          if (
            name.startsWith(`${stem(id)}.`) &&
            name.includes(".pieces.") &&
            !name.startsWith(`${joined.get(id)}.pieces.`)
          )
            yield* c.fs.remove(`${c.folder}/${name}`, { force: true }).pipe(Effect.ignore);
      // The pieces, in one run.
      const infoFile = yield* writeInfo(
        c,
        readableInfo(
          c.data,
          left.map((id) => {
            const {
              downloader_options: _o,
              filesize: _s,
              filesize_approx: _p,
              ...rest
            } = format(id);
            return { ...rest, ...plans.get(id)!.patch, arx_stem: joined.get(id)! };
          }),
        ),
        "pieces",
      );
      // The total each format's pieces add up to, which yt-dlp's own count of
      // a fragmented download only guesses: exact for byte ranges, the
      // bitrate's for segments.
      const totals = new Map<string, Sized>();
      for (const id of left) {
        const plan = plans.get(id)!;
        const tbr = measure(format(id), "tbr");
        if (plan.bytes !== undefined) totals.set(id, { total: plan.bytes, estimated: false });
        else if (tbr !== undefined)
          totals.set(id, {
            total: Math.round((tbr * 1000 * plan.seconds) / 8),
            estimated: true,
          });
      }
      const progress = progressTracker(left, c.report, totals);
      const printed = new Map<string, string>();
      const guard = overrun(
        new Map(
          left.flatMap((id) =>
            plans.get(id)!.bytes === undefined ? [] : [[id, plans.get(id)!.bytes!]],
          ),
        ),
        (n) => n,
      );
      const onLine = printedTo(printed, (l) => {
        const prog = progressLine.exec(l);
        if (prog === null) return Effect.void;
        const p = JSON.parse(prog[1]!) as Json;
        return Effect.andThen(
          guard(l),
          isObj(p) ? progress(p, JSON.parse(prog[2]!) as string) : Effect.void,
        );
      });
      const ran = yield* Effect.scoped(
        runYtdlp(
          c.spawner,
          commandOf(
            c.tools,
            [
              ...base(infoFile),
              "-f",
              selector(left),
              // A fragment that stays unavailable fails the run rather than
              // leaving a hole in the file.
              "--abort-on-unavailable-fragments",
              // A server that ignores a byte range sends the file whole:
              // `guard` stops a format that downloads more than its pieces.
              "-o",
              `${c.folder.replace(/%/g, "%%")}/%(arx_stem)s.pieces.%(ext)s`,
              // A part's every format is a byte-range playlist (`plan`): in pieces.
              ...rateArgs(c, true, rate),
              "-O",
              FILE_PRINT,
              "--progress",
              "--progress-template",
              PROGRESS_TEMPLATE,
            ],
            c.folder,
          ),
          onLine,
          c.run,
        ),
      );
      const missing = left.filter((id) => !printed.has(id));
      if (ran.exit !== 0) return yield* Effect.fail(ofFormat(classify(ran.stderr), missing[0]));
      if (missing.length > 0)
        return yield* Effect.fail(
          ofFormat(
            engineError("files_missing", notReadable, {
              params: { formats: missing },
              raw: ran.stderr.slice(-5).join("\n"),
            }),
            missing[0],
          ),
        );

      // The cut: FFmpeg reads the local files, never the site.  Every file
      // starts at the keyframe of the picture at or before the range's start,
      // which the picture's own packets say, so the files stay in step; with
      // no picture, at the start.
      const startedAt = new Map(left.map((id) => [id, plans.get(id)!.startsAt] as const));
      // The times of a file's picture keyframes, from the file's own start
      // when `relative` (as Media reads them), else the packets' own.
      const keyframesOf = (file: string, stream: "v:0" | "a:0", window: number, relative = false) =>
        Effect.gen(function* () {
          const probed = yield* runTool(c, ffmpeg, "ffprobe", [
            "-v",
            "error",
            "-select_streams",
            stream,
            // Only the file's first `window` seconds: a long part holds
            // far more packets than the start needs.
            "-read_intervals",
            `%+${window.toFixed(3)}`,
            "-show_entries",
            "format=start_time:packet=pts_time,flags",
            "-of",
            "json",
            ...ONLY_ITSELF,
            file,
          ]);
          const j = (() => {
            try {
              return JSON.parse(probed.out.join("\n")) as Json;
            } catch {
              return undefined;
            }
          })();
          const first = Number(isObj(j) && isObj(j["format"]) ? j["format"]["start_time"] : NaN);
          const keys = (isObj(j) && Array.isArray(j["packets"]) ? j["packets"] : [])
            .filter(isObj)
            .filter((p) => str(p, "flags")?.startsWith("K") === true)
            .map((p) => Number(p["pts_time"]) - (relative && Number.isFinite(first) ? first : 0))
            .filter(Number.isFinite)
            .sort((x, y) => x - y);
          if (probed.exit !== 0)
            return yield* Effect.fail(
              engineError("ffmpeg_error", notReadable, { raw: probed.stderr.slice(-5).join("\n") }),
            );
          return keys;
        });
      const streamOf = (id: string) => (hasPicture(id) ? "v:0" : "a:0");
      let at = from;
      if (lead !== undefined) {
        // No keyframe packet: no picture in it, so it starts at the start.
        const keys = yield* keyframesOf(
          printed.get(lead)!,
          "v:0",
          Math.max(0, from - startedAt.get(lead)!) + 1,
          true,
        );
        const wanted = Math.max(0, from - startedAt.get(lead)!);
        if (keys.length > 0)
          at = startedAt.get(lead)! + Math.max(0, ...keys.filter((k) => k <= wanted + 0.001));
      }
      // Each file's cut starts at its own packet at or before `at` (a sound's
      // packets are a few dozen milliseconds long), and the file's 0 is not
      // that packet's time but where the cut put it: a picture's first keyframe
      // is a frame or two on, where its B-frames' delay puts it. `starts` is
      // the item's time at the file's 0, so each file says it for itself.
      const cuts: Array<readonly [string, string, number]> = [];
      for (const id of lead === undefined ? left : [lead, ...left.filter((x) => x !== lead)]) {
        const pieces = printed.get(id)!;
        const cutFile = `${c.folder}/${stem(id)}.cut.${ext(id)}`;
        const keys =
          id === lead
            ? []
            : yield* keyframesOf(
                pieces,
                streamOf(id),
                Math.max(0, at - startedAt.get(id)!) + 1,
                true,
              );
        const wanted = Math.max(0, at - startedAt.get(id)!);
        const landed =
          id === lead
            ? at
            : startedAt.get(id)! + Math.max(0, ...keys.filter((k) => k <= wanted + 0.001));
        const cut = yield* runTool(c, ffmpeg, "ffmpeg", [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-y",
          // A millisecond past the keyframe: the seek lands on it, never on the one before.
          "-ss",
          (Math.max(0, at - startedAt.get(id)!) + 0.001).toFixed(3),
          ...(to === undefined ? [] : ["-t", Math.max(0, to - at).toFixed(3)]),
          ...ONLY_ITSELF,
          "-i",
          pieces,
          "-c",
          "copy",
          // No negative time to hide in an edit list: the file starts at its 0
          // as a whole one does, its first keyframe a frame or two on.
          "-avoid_negative_ts",
          "make_zero",
          cutFile,
        ]);
        if (cut.exit !== 0)
          return yield* Effect.fail(
            engineError("ffmpeg_error", notReadable, { raw: cut.stderr.slice(-5).join("\n") }),
          );
        // In the file's own time, as Media reads it: a picture without sound
        // starts at its first keyframe, which is then this file's 0.
        const first = (yield* keyframesOf(cutFile, streamOf(id), 2, true)).at(0) ?? 0;
        yield* c.fs.remove(pieces, { force: true }).pipe(Effect.ignore);
        // Rounded up: a cut from the item's time then lands at or after a
        // frame that starts on the very millisecond, never a frame early.
        cuts.push([id, cutFile, Math.ceil((landed - first) * 1000 - 1e-6) + 0]);
      }
      for (const [id, cutFile, starts] of cuts) {
        yield* c.fs.rename(cutFile, finalOf(id, starts)).pipe(Effect.mapError(unwritten));
        finished.set(id, starts);
      }
    }
    return ids.map((id): Fetched => ({
      format: id,
      parts: [...(parts.get(id) ?? [])],
      path: finalOf(id, finished.get(id)!),
      starts: finished.get(id)!,
    }));
  });

// A song's words (`LYRICS_FORMAT`) are fetched as a subtitle track is.
const SUBTITLE_FORMAT = /^(?:(?:sub|auto):.+:[^:]+|lyrics:lrc)$/;
// What a song's words are fetched under, in place of a track's part.
const LYRICS = "subtitle:lyrics";

// The picked subtitle tracks, in one run.  The info it loads holds only
// them, each under its part's tag (`en-x-auto`), so yt-dlp names each
// `subtitle.<tag>.<ext>`, which is `<part>.<ext>`, and takes them in that
// order.  A track is whole whatever the range.  YouTube limits subtitles apart
// from the rest (sites.ts, "What an attempt's error becomes outside Sites"),
// so its rate limit there holds only them.
//
// yt-dlp stops at the first track it can't get.  Where the site refused that
// one's own link, the others may still come, so another run asks for them; any
// other error, a rate limit above all, asks for no more.  Two things yt-dlp
// would do by itself are kept from it, since it then asks for every track the
// page has: look the item up again from `webpage_url` when a loaded info
// fails, and go on past the error without printing it (`--abort-on-error`).
const fetchSubtitles = (c: Call, picks: ReadonlyArray<Pick>) =>
  Effect.gen(function* () {
    // Only a track the offer offers: never a machine translation.
    const offered = new Map(
      subtitlesOf(c.data, c.route).flatMap((t) =>
        t.entries.map((e) => [subtitleFormatId(t, str(e, "ext")!), { part: t.part.id, entry: e }]),
      ),
    );
    const words = lyricsOf(c.data, c.route);
    if (words !== undefined) offered.set(LYRICS_FORMAT, { part: LYRICS, entry: words });
    const chosen = new Map<string, { readonly format: string; readonly entry: Obj }>();
    for (const p of picks) {
      const track = offered.get(p.format);
      if (track === undefined)
        return yield* Effect.fail(
          engineError("bad_pick", notReadable, { params: { format: p.format } }),
        );
      if (!chosen.has(track.part)) chosen.set(track.part, { format: p.format, entry: track.entry });
    }
    const tagOf = (part: string) => part.slice("subtitle:".length);
    const tracks = [...chosen].map(([part, s]) => ({
      tag: tagOf(part),
      entry: s.entry,
      file: {
        format: s.format,
        parts: part === LYRICS ? [] : [part],
        path: `${c.folder}/subtitle.${tagOf(part)}.${str(s.entry, "ext")}`,
      } satisfies Fetched,
    }));
    const { webpage_url: _, ...item } = c.data;
    const runFor = (these: typeof tracks) =>
      Effect.gen(function* () {
        const info: Obj = {
          ...item,
          subtitles: Object.fromEntries(these.map((t) => [t.tag, [t.entry]])),
          automatic_captions: {},
        };
        // The words' run may go beside the subtitles' own, in the same folder.
        const infoFile = yield* writeInfo(
          c,
          withChecks(c.tools, info),
          chosen.has(LYRICS) ? "lyrics" : "subtitles",
        );
        const spacing = yield* c.run.spacing.get;
        const args = [
          ...fetchArgs(c, infoFile, spacing),
          "--skip-download",
          "--ignore-no-formats-error",
          "--abort-on-error",
          // `--sleep-requests` is for its pages alone, never a subtitle.  It
          // waits before the first too, which only a lone track needn't.
          ...(tracks.length > 1 && spacing !== undefined
            ? ["--sleep-subtitles", String(spacing / 1000)]
            : []),
          "--write-subs",
          "--sub-langs",
          "all",
          "-o",
          `${c.folder.replace(/%/g, "%%")}/subtitle.%(ext)s`,
        ];
        const running = Effect.scoped(
          runYtdlp(c.spawner, commandOf(c.tools, args, c.folder), () => Effect.void, c.run),
        );
        return yield* unlessSilent(c, running, spacing);
      });
    const isHere = (t: (typeof tracks)[number]) =>
      c.fs.exists(t.file.path).pipe(Effect.orElseSucceed(() => false));
    const missingOf = (these: typeof tracks) =>
      Effect.filter(these, (t) => Effect.map(isHere(t), (is) => !is));
    // One a power cut left half written would pass for one that came.
    for (const t of tracks) yield* c.fs.remove(t.file.path, { force: true }).pipe(Effect.ignore);
    let asked = tracks;
    let refused: DownloaderError | undefined;
    let inARow = 0;
    let stderr: ReadonlyArray<string> = [];
    let error: DownloaderError | undefined;
    for (;;) {
      const ran = yield* Effect.result(runFor(asked));
      if (Result.isFailure(ran)) {
        // What came before it went silent, or its tool failed, stays.
        error = ran.failure;
        break;
      }
      stderr = ran.success.stderr;
      error = ran.success.exit === 0 ? undefined : classify(stderr);
      if (error?._tag !== "engine_error" || error.code !== SUBTITLE_REFUSED) break;
      refused ??= error;
      const missing = yield* missingOf(asked);
      inARow = missing.length < asked.length ? 1 : inARow + 1;
      asked = missing.slice(1);
      if (asked.length === 0 || inARow === SUBTITLES_REFUSED) break;
    }
    error ??= refused;
    const here = yield* Effect.filter(tracks, isHere);
    const fetched = here.map((t) => t.file);
    if (here.length === tracks.length) return fetched;
    const came = fetched.length === 0 ? {} : { fetched };
    if (error !== undefined)
      return yield* Effect.fail(
        error._tag === "engine_error" &&
          error.class._tag === "cooldown" &&
          error.class.on === "site" &&
          error.class.blocked !== true &&
          str(c.data, "extractor_key") === "Youtube"
          ? { ...error, ...came, class: { ...error.class, on: { request: "subtitles" as const } } }
          : { ...error, ...came },
      );
    return yield* Effect.fail({
      ...engineError("files_missing", notReadable, {
        params: { formats: tracks.filter((t) => !here.includes(t)).map((t) => t.file.format) },
        raw: stderr.slice(-5).join("\n"),
      }),
      ...came,
    });
  });

// The picked thumbnail, in a run of its own.  The info it loads lists it
// and the worse ones before it, so when the site no longer serves it yt-dlp
// takes the next best, as it does on its own, dropping each it couldn't
// get from the list; so the list's last is the one saved, which the run
// prints and the fetch reports.  The file is `thumbnail.<ext>`.  A
// thumbnail yt-dlp couldn't get is only a warning, read here as the error
// it is: the site refusing it or having lost it is a missing thumbnail,
// and a limit holds only thumbnails, which a CDN serves apart from the
// site's media.
const THUMB_PRINT = "after_video:ARXTHUMB %(thumbnails.-1.id)j";
const thumbLine = new RegExp(String.raw`^ARXTHUMB (${jsonString})$`);
// The thumbnail `id` of `info` saved as `<stem>.<ext>`: `thumbnail` for a
// thumbnail output, the format's id for a picture that is the item's media.
// `alone`: no other thumbnail is tried when this one fails, since a smaller
// one would pass for the picture.
const saveThumbnail = (c: Call, info: Obj, id: string, stem: string, alone: boolean) =>
  Effect.gen(function* () {
    const all = thumbnailsOf(info);
    const at = all.findIndex((t) => t.id === id);
    if (at < 0)
      return yield* Effect.fail(
        engineError("bad_pick", notReadable, { params: { thumbnail: id } }),
      );
    const tried = alone ? [all[at]!] : all.slice(0, at + 1);
    // A file an earlier attempt left would pass for this one's.
    const left = yield* c.fs.readDirectory(c.folder).pipe(Effect.orElseSucceed(() => []));
    for (const name of left)
      if (name.startsWith(`${stem}.`) && /^[^.]+\.[^.]+$/.test(name))
        yield* c.fs.remove(`${c.folder}/${name}`).pipe(Effect.ignore);
    // A list's pictures are loaded as a video's with no formats, which
    // `--ignore-no-formats-error` takes: a playlist's info would list its
    // entries again.
    const own = str(info, "_type") === "playlist" ? { _type: "video", formats: [] } : {};
    const infoFile = yield* writeInfo(c, { ...info, ...own, thumbnails: tried }, "thumbnail");
    const spacing = yield* c.run.spacing.get;
    const args = [
      ...fetchArgs(c, infoFile, spacing),
      "--skip-download",
      "--ignore-no-formats-error",
      "--write-thumbnail",
      "-o",
      `${c.folder.replace(/%/g, "%%")}/${stem}.%(ext)s`,
      "-O",
      THUMB_PRINT,
    ];
    let saved: string | undefined;
    const ran = yield* runYtdlp(
      c.spawner,
      commandOf(c.tools, args, c.folder),
      (l) =>
        Effect.sync(() => {
          const m = thumbLine.exec(l);
          if (m !== null) saved = JSON.parse(m[1]!) as string;
        }),
      c.run,
    );
    const narrowed = (error: DownloaderError): DownloaderError =>
      error._tag === "engine_error" &&
      error.class._tag === "cooldown" &&
      error.class.on === "site" &&
      error.class.blocked !== true
        ? { ...error, class: { ...error.class, on: { request: "thumbnail" } } }
        : error;
    if (ran.exit !== 0) return yield* Effect.fail(narrowed(classify(ran.stderr)));
    const got = tried.find((t) => t.id === saved);
    if (got !== undefined) {
      const path = `${c.folder}/${stem}.${thumbnailExt(got)}`;
      if (yield* c.fs.exists(path).pipe(Effect.orElseSucceed(() => false)))
        return { id: got.id, path };
    }
    const warned = ran.stderr
      .filter((l) => /^WARNING: Unable to download .*thumbnail/i.test(l))
      .map((l) => l.replace(/^WARNING:/, "ERROR:"));
    // A picture that is the item's media, whose link the site no longer
    // serves, is probed again, as a video's is.
    if (alone && warned.some((l) => /HTTP Error (?:403|404|410)\b/.test(l)))
      return yield* Effect.fail(engineError("media_url_refused", reprobe));
    const others = warned.filter((l) => !/HTTP Error (?:403|404|410)\b/.test(l));
    const error = others.length === 0 ? undefined : classify(others);
    return yield* Effect.fail(
      error === undefined ||
        (error._tag === "engine_error" &&
          (error.code === "yt_dlp_error" || error.code === "http_status"))
        ? engineError("thumbnail_missing", notReadable, {
            params: { thumbnail: id },
            raw: ran.stderr.slice(-5).join("\n"),
          })
        : narrowed(error),
    );
  });

const fetchThumbnail = (c: Call, id: string) =>
  Effect.map(saveThumbnail(c, c.data, id, "thumbnail", false), (saved): Fetched => ({
    format: saved.id,
    parts: [],
    path: saved.path,
  }));
// One of an Instagram post's pictures (`stillsOf`), the image its format's
// number names, saved as `<number>.<ext>` from the original size alone: the
// post is not extracted again.
const fetchStill = (c: Call, pick: Pick) =>
  Effect.gen(function* () {
    const still = stillsOf(c.data).find((s) => String(s.index) === pick.format);
    if (still === undefined)
      return yield* Effect.fail(
        engineError("bad_pick", notReadable, { params: { format: pick.format } }),
      );
    const { entries: _entries, ...post } = c.data;
    const saved = yield* saveThumbnail(
      c,
      { ...post, id: still.id, thumbnails: [still.thumbnail] },
      still.thumbnail.id,
      pick.format,
      true,
    );
    return { format: pick.format, parts: pick.parts, path: saved.path } satisfies Fetched;
  });

// ---- Listing.
//
// A probe given a walk lists the link with `--flat-playlist
// --lazy-playlist -j`: yt-dlp prints one JSON line per row as each page of
// the list arrives, without probing any entry, each with the list's own
// fields (`playlist_id`, `playlist_title`, `playlist_webpage_url`,
// `playlist_count`, …) and its position in the whole list
// (`playlist_index`), counted from the top even under `--playlist-items`
// (YoutubeDL.py's `__process_playlist` and `_playlist_infodict`).  A row
// is what the extractor's listing held: on YouTube, a `url` result with
// the title, length, view count and live status, and no date; in a feed,
// a `url_transparent` result with its date and length.  A link that turns
// out to be an item prints its whole info instead, with no
// `playlist_index`.  The list's own fields print once more at its end
// (`-O playlist:`), which gives the header of a list with no rows.
//
// Facts this section depends on, read from yt-dlp 2026.12.12's source:
// - YouTube's tab extractor lists a channel's root as one playlist per tab,
//   each listed whole before the next, so the adapter lists a root as its
//   tabs itself, each a list entry with its own link (`<root>/<tab>`), and
//   asks yt-dlp only for the channel's name (`-J -I 0`, which lists no
//   entry).  A tab the channel lacks fails `This channel does not have a
//   <tab> tab`: an empty list.
// - `--playlist-items N:` still pages through the rows before N on YouTube,
//   whose continuation pages can't be skipped, but probes none of them.
// - A feed's row carries its GUID smuggled in its URL's fragment
//   (`#__youtubedl_smuggle=`), which is yt-dlp's own hint; the entry's link
//   is the enclosure's.

// Rows reported to the core at a time.
const BATCH = 50;

// A channel tab's path segment, as YouTube names it.
const TABS: { readonly [segment: string]: Tab } = {
  videos: "videos",
  shorts: "shorts",
  streams: "streams",
  podcasts: "podcasts",
  releases: "releases",
  playlists: "playlists",
};
// The tabs a channel's root lists, in the order YouTube shows them.
const ROOT_TABS: ReadonlyArray<Tab> = [
  "videos",
  "shorts",
  "streams",
  "releases",
  "podcasts",
  "playlists",
];

// What a YouTube link's list is, from the link alone: a list id (`list=`,
// which a Mix's `watch?v=…&list=RD…` link carries too), a channel's root,
// one of its tabs or a search of its own (`/@handle`, `/channel/UC…`,
// `/c/…`, `/user/…`), a search, or a YouTube Music browse or show page.  A
// channel's `/live` is the video it streams, no list.  `root` is a
// channel's link without its tab; `channel` its id, where the link gives
// it; `under` the tab's own part of the link, its query included, which a
// tab's link by the channel's id ends with.
interface YoutubeList {
  readonly kind: ListKind;
  readonly tab?: Tab;
  readonly root?: string;
  readonly channel?: string;
  readonly under?: string;
}
const youtubeListOf = (link: string): YoutubeList | undefined => {
  const parsed = parseYoutubeLink(link);
  // youtu.be's links name a video, with a list or none: the walk is for
  // YouTube's own hosts.
  if (parsed === undefined || parsed.short) return undefined;
  if (parsed.list !== undefined) return { kind: youtubeListKind(parsed.list) };
  const { page } = parsed;
  if (page.page === "channel") {
    const root = `https://www.youtube.com/${page.path}`;
    const channel =
      page.via === "channel" && page.name.startsWith("UC") ? { channel: page.name } : {};
    if (page.tab === undefined) return { kind: "channel", root, ...channel };
    if (page.tab === "live") return undefined;
    if (page.tab === "search") {
      const query = new URLSearchParams({ query: page.query });
      return { kind: "search", root, under: `search?${query.toString()}`, ...channel };
    }
    const tab = TABS[page.tab];
    return {
      kind: "tab",
      root,
      under: page.tab,
      ...(tab === undefined ? {} : { tab }),
      ...channel,
    };
  }
  if (page.page === "search") return { kind: "search" };
  if (page.page === "hashtag") return { kind: "playlist" };
  if (page.page === "browse") {
    if (page.show) return { kind: "show" };
    const kind = youtubeListKind(page.id);
    // YouTube Music's page of a channel: the channel's root, as its
    // `/channel/` link is.
    if (kind === "channel")
      return { kind, root: `https://www.youtube.com/channel/${page.id}`, channel: page.id };
    return { kind };
  }
  return undefined;
};
// A SoundCloud search as yt-dlp is asked for it, before its words, and the
// words such a search's link looks for, of everything or of tracks: on one
// line, as yt-dlp takes them (`writeLinks`) and a title shows them.
const SOUNDCLOUD_SEARCH = "scsearchall:";
const soundcloudWords = (link: string): string | undefined => {
  const u = URL.parse(link);
  return u !== null &&
    /^(?:www\.|m\.)?soundcloud\.com$/i.test(u.hostname) &&
    /^\/+search(?:\/+sounds)?\/*$/.test(u.pathname)
    ? u.searchParams
        .get("q")
        ?.replace(/\p{Cc}+/gu, " ")
        .trim() || undefined
    : undefined;
};
// What yt-dlp is asked for in a link's place.  A SoundCloud search as
// yt-dlp's own search for tracks, since it (2026.12.12) reads no search page
// of SoundCloud's; `all` lists on for as long as the walk wants, 200 tracks
// a request.  YouTube Music's page of a podcast or an episode as the
// playlist or the video it shows.  yt-dlp (2026.12.12) reads
// `/podcast/<id>` as an empty list and fails on `/browse/MPED<id>` and
// `/show/VL<id>`; it does read `/browse/MPSP<id>`, as that same playlist.
// And a Vimeo video with the page it plays on (`linkFor`).
const askedLink = (link: string): string => {
  const words = soundcloudWords(link);
  if (words !== undefined) return `${SOUNDCLOUD_SEARCH}${words}`;
  const parsed = parseYoutubeLink(link);
  if (parsed?.podcast !== true) return linkFor(link);
  const { page, list } = parsed;
  if (page.page === "video" && page.video !== undefined)
    return `https://www.youtube.com/watch?${new URLSearchParams({
      v: page.video,
      ...(list === undefined ? {} : { list }),
    }).toString()}`;
  return page.page === "browse"
    ? `https://www.youtube.com/playlist?${new URLSearchParams({ list: page.id }).toString()}`
    : link;
};
const newestFirstOf = (kind: ListKind) =>
  kind === "tab" || kind === "uploads" || kind === "feed" || kind === "liked";
// A creator's own uploads at a site other than YouTube, which yt-dlp lists
// newest first, by the list's link as its extractor reads it (read from
// yt-dlp's source, 2026-12): Twitch's `/<login>/videos` or `/profile`
// (twitch.py's `TwitchVideosIE`, sorted by time unless `sort=` asks
// otherwise; its clips and collections filters are other extractors'
// lists), a Vimeo user's `/<user>[/videos]` (vimeo.py's `VimeoUserIE`,
// which pages the user's videos in Vimeo's own default order, newest
// first; a channel's or a group's videos are other users' too, and
// core's sites.ts `VIMEO_PAGES` names the paths that are no user's), a
// Bilibili space's `space.bilibili.com/<mid>[/video|/upload/video]`
// (bilibili.py's `BilibiliSpaceVideoIE`, by `pubdate` unless `order=` asks
// otherwise), and a Niconico user's `nicovideo.jp/user/<id>[/video]`
// (niconico.py's `NiconicoUserIE`, by `registeredAt`, descending).
// Each stays a `playlist`, so no library type's level files its entries
// under it, as before; newest first, its entries are numbered by date.
// A Vimeo path's first part that names no user: a video's number, and the
// site's own pages (core's sites.ts `VIMEO_PAGES`, and the pages yt-dlp's
// other Vimeo extractors read or no user can be named).
const VIMEO_NOT_USERS =
  /^(?:\d+|watchlater|channels|groups|album|showcase|ondemand|categories|search|features|upload|settings|manage|event|home|log_in|join|blog|help|about|stock|create|live|enterprise)$/i;
const uploadsNewestFirst = (link: string): boolean => {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return false;
  }
  const host = u.hostname.replace(/^(?:www|m|go)\./, "");
  const p = u.pathname.split("/").filter((s) => s !== "");
  const q = u.searchParams;
  if (host === "twitch.tv")
    return (
      p.length === 2 &&
      (p[1] === "videos" || p[1] === "profile") &&
      (q.get("sort") ?? "time") === "time" &&
      !["clips", "collections"].includes(q.get("filter") ?? "")
    );
  if (host === "vimeo.com")
    return (
      p.length >= 1 &&
      !VIMEO_NOT_USERS.test(p[0]!) &&
      (p.length === 1 || (p.length === 2 && p[1] === "videos"))
    );
  if (host === "space.bilibili.com")
    return (
      p.length >= 1 &&
      /^\d+$/.test(p[0]!) &&
      (p.length === 1 ||
        (p.length === 2 && p[1] === "video") ||
        (p.length === 3 && p[1] === "upload" && p[2] === "video")) &&
      (q.get("order") ?? "pubdate") === "pubdate"
    );
  if (host === "nicovideo.jp")
    return (
      p[0] === "user" &&
      /^\d+$/.test(p[1] ?? "") &&
      (p.length === 2 || (p.length === 3 && p[2] === "video"))
    );
  return false;
};

// What a row of another site's list leads to, when yt-dlp hands it to a
// list extractor of that site (`ie_key`), such as Bandcamp's albums.
const LIST_EXTRACTOR = /(?:Tab|Playlist|Album|Channel|User|Show|Season|Series|Feed|Collection)$/;
const kindOfExtractor = (ie: string): ListKind =>
  ie.endsWith("Album")
    ? "album"
    : /(?:Channel|User|Tab)$/.test(ie)
      ? "channel"
      : /(?:Show|Season|Series)$/.test(ie)
        ? "show"
        : ie.endsWith("Feed")
          ? "feed"
          : "playlist";

// The generic extractor lists a feed's items as results with no extractor
// of their own, so a row with no `ie_key` whose list the generic extractor
// made is a feed's.
const feedRow = (row: Obj) =>
  str(row, "ie_key") === undefined && str(row, "extractor_key") === "Generic";
// The site's own id for an item whose link names it by a name the site
// lets change (`Offer.siteId`), on the sites whose rules key it so (core's
// sites.ts: SoundCloud's, Bandcamp's and the host-only rules), by the
// extractor that reports it: its `id`, in the form its site gives every
// item, so an id yt-dlp made up for a row that gave none, or another
// site's id a page embeds, is none.  Nebula's arrives as
// `video_episode:<uuid>` through a list and as the uuid alone directly.  A
// flat row names its item's extractor in `ie_key` where its list's
// extractor says it, and carries it as `extractor_key` too; one that names
// none, as a Bandcamp artist's page's rows, carries its list's.
const SITE_IDS: ReadonlyMap<string, RegExp> = new Map([
  ["Soundcloud", /^\d+$/],
  ["Bandcamp", /^\d+$/],
  ["Niconico", /^[a-z]{2}\d+$/],
  ["Nebula", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/],
  ["LBRY", /^[0-9a-f]{40}$/],
]);
// An Odysee livestream reports its channel's claim id (lbry.py), which is
// no id of the stream's.
const siteIdOf = (o: Obj): string | undefined => {
  const form = SITE_IDS.get(str(o, "ie_key") ?? str(o, "extractor_key") ?? "");
  const id = (str(o, "id") ?? int(o, "id")?.toString())?.replace(/^video_episode:/, "");
  if (id !== undefined && id === str(o, "channel_id")) return undefined;
  return form !== undefined && id !== undefined && form.test(id) ? id : undefined;
};
// The list's own id as the account Sites keys its list by
// (`ListHeader.account`) where its link names it by a name its owner may
// change (core's sites.ts, each site's `forAccount` lists): SoundCloud's
// users and sets, Patreon's creators, VK's users and communities and
// Odysee's channels, whose every row carries the list's id as
// `playlist_id`.  By the list's own link, since a row's extractor may be
// its item's.  A TikTok profile's `playlist_id` is its `secUid`, so its account
// is the number its videos carry, by which gallery-dl names the profile too:
// from a video of the profile's own, and never the video's id, which yt-dlp
// gives in its place where TikTok names no author (tiktok.py, 2026.12.12).
const ACCOUNT_SITES =
  /^(?:[\w-]+\.)*(?:soundcloud\.com|patreon\.com|vk\.com|vk\.ru|vkvideo\.ru|odysee\.com|lbry\.tv)$/i;
const accountOfList = (row: Obj, link: string): string | undefined => {
  let host = "";
  try {
    host = new URL(link).hostname;
  } catch {}
  const list = str(row, "playlist_id");
  if (/^(?:[\w-]+\.)*tiktok\.com$/i.test(host)) {
    const by = str(row, "uploader_id");
    return str(row, "channel_id") === list && by !== str(row, "id") ? by : undefined;
  }
  return ACCOUNT_SITES.test(host) ? list : undefined;
};
// What a flat row with no extractor of its own leads to, by its link, on
// the sites whose listings name none for their lists' rows (bandcamp.py's
// `BandcampUserIE`, soundcloud.py's user pages): a Bandcamp album, a
// SoundCloud set.
const listKindOfLink = (link: string, list: string | undefined): ListKind | undefined => {
  if (list !== "BandcampUser" && list?.startsWith("Soundcloud") !== true) return undefined;
  if (/^https?:\/\/[^/]+\.bandcamp\.com\/album\/[^/?#]+\/?(?:[?#]|$)/i.test(link)) return "album";
  if (/^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[^/]+\/sets\/[^/?#]+/i.test(link))
    return "playlist";
  return undefined;
};
// The header from a row's list fields.  A SoundCloud search's link is its
// page's on the site, for what yt-dlp was asked (`askedLink`).
const headerOf = (row: Obj, link: string): ListHeader => {
  const total = int(row, "playlist_count");
  const listed = str(row, "playlist_webpage_url") ?? link;
  // A search's words as it was asked for, which yt-dlp may give back otherwise
  // spaced, so the list stays the one its link names.
  const words = [link, listed]
    .find((l) => l.startsWith(SOUNDCLOUD_SEARCH))
    ?.slice(SOUNDCLOUD_SEARCH.length);
  const own =
    words === undefined
      ? listed
      : `https://soundcloud.com/search/sounds?${new URLSearchParams({ q: words })}`;
  const yt = youtubeListOf(own) ?? youtubeListOf(link);
  const kind = words === undefined ? (yt?.kind ?? (feedRow(row) ? "feed" : "playlist")) : "search";
  const title = words ?? str(row, "playlist_title");
  const uploader = str(row, "playlist_uploader") ?? str(row, "playlist_channel");
  const catalog = compact<Catalog>({ title, uploader });
  return compact<ListHeader>({
    link: own,
    kind,
    newestFirst: newestFirstOf(kind) || (yt === undefined && uploadsNewestFirst(own)),
    changes: kind === "mix" ? true : undefined,
    // A count below zero says nothing, and the contract refuses it anywhere.
    total: total === undefined || total < 0 ? undefined : total,
    title,
    catalog: Object.keys(catalog).length === 0 ? undefined : catalog,
    tab: yt?.tab,
    account: words === undefined ? accountOfList(row, own) : undefined,
  });
};
// A YouTube channel's own link, by its id, where its fields give one.
const channelLinkOf = (info: Obj): string | undefined => {
  const id = channelIdOf(info);
  return id === undefined ? undefined : `https://www.youtube.com/channel/${id}`;
};
// A channel's id from a row's or a dump's fields: the list's own channel
// first, as a row's own `channel_id` is its video's uploader.
const channelIdOf = (o: Obj): string | undefined => {
  const uc = (id: string | undefined) => (id?.startsWith("UC") === true ? id : undefined);
  return uc(str(o, "playlist_channel_id")) ?? uc(str(o, "channel_id"));
};
// A channel's tab or search as its header: what the link asked for, linked
// by the channel's id where known, whatever list yt-dlp listed in its
// place, so a handle's link and the id's name one list.
const tabHeaderOf = (h: ListHeader, yt: YoutubeList, channel: string | undefined): ListHeader =>
  compact<ListHeader>({
    ...h,
    link:
      channel === undefined || yt.under === undefined
        ? h.link
        : `https://www.youtube.com/channel/${channel}/${yt.under}`,
    kind: yt.kind,
    newestFirst: newestFirstOf(yt.kind),
    changes: undefined,
    tab: yt.tab,
  });
// The header of a list probed with no walk, from its -J dump: a channel's
// root is linked by its id, as a walk of it links it (see `listChannel`).
const unlistedHeaderOf = (info: Obj, link: string): ListHeader => {
  const header = closingHeaderOf(info, link);
  const channel = header.kind === "channel" ? channelLinkOf(info) : undefined;
  return channel === undefined ? header : { ...header, link: channel };
};
// The header from the list's own fields, printed at its end.
const closingHeaderOf = (info: Obj, link: string): ListHeader =>
  headerOf(
    compact<Obj>({
      playlist_webpage_url: str(info, "webpage_url"),
      playlist_title: str(info, "title"),
      playlist_uploader: str(info, "uploader") ?? str(info, "channel"),
      playlist_count: int(info, "playlist_count"),
      playlist_id: str(info, "id"),
      extractor_key: str(info, "extractor_key"),
    }),
    link,
  );

const LIVE: { readonly [status: string]: Entry["live"] } = {
  is_live: "live",
  is_upcoming: "upcoming",
  was_live: "was_live",
  post_live: "was_live",
};
const SMUGGLED = /#__youtubedl_smuggle=.*$/;
// What yt-dlp smuggled in a link for the item's own extractor (utils'
// `smuggle_url`: the JSON, form-encoded in a last fragment), by its name there.
const smuggled = (raw: string, name: string): string | undefined => {
  const at = raw.lastIndexOf("#");
  if (at < 0) return undefined;
  try {
    const data = JSON.parse(
      new URLSearchParams(raw.slice(at + 1)).get("__youtubedl_smuggle") ?? "",
    );
    return isObj(data) ? str(data, name) : undefined;
  } catch {
    return undefined;
  }
};
// The id of a row's item (`force_videoid`), as the generic extractor smuggles a
// feed item's GUID.
const smuggledId = (raw: string) => smuggled(raw, "force_videoid");

// A Vimeo video whose owner lets it play only on sites they chose is refused
// where the request names none of them, which yt-dlp reports as a network
// Vimeo blocks.  yt-dlp smuggles the page it met the video on in the video's
// link; outside this module the link names that page's site as a parameter of
// its own (`PAGE`), so the video can be asked for by itself, now or after a
// restart.  The site alone, as a browser tells Vimeo: the page's address may
// hold a key, and the link goes into the library and the file's tags.
const VIMEO_HOST = /^(?:www\.|player\.)?vimeo\.com$/;
const PAGE = "referrer";
// How long a look at why Vimeo refused may take.
const WHY_WAIT = "15 seconds";
/**
 * Whether Vimeo refuses the video `link` names because its owner lets it play
 * only on sites they chose, as its player's page says.  yt-dlp (2026.12.12)
 * asks that page too, but misses the words and blames the network.
 */
const tiedToSites = (link: string, run: Run): Effect.Effect<boolean> => {
  const u = URL.canParse(link) ? new URL(link) : undefined;
  // A video by its number, alone, after a list's or an owner's path, or before
  // the key of an unlisted one; not a list by its own.
  const video = /^(?!\/(?:album|showcase|event)\/\d+\/?$).*\/(\d+)(?:\/([\da-f]{10}))?\/?$/.exec(
    u?.pathname ?? "",
  );
  // One asked for with its page was refused for something else.
  if (u === undefined || !VIMEO_HOST.test(u.hostname) || u.searchParams.has(PAGE) || video === null)
    return Effect.succeed(false);
  const key = u.searchParams.get("h") ?? video[2];
  const player = `https://player.vimeo.com/video/${video[1]}${key === undefined ? "" : `?h=${encodeURIComponent(key)}`}`;
  const asked = Effect.gen(function* () {
    const res = yield* run.http.execute(HttpClientRequest.get(player));
    return res.status === 403 && /Because of its privacy settings/.test(yield* res.text);
  }).pipe(
    Effect.timeout(WHY_WAIT),
    Effect.orElseSucceed(() => false),
  );
  return Effect.flatMap(run.spacing.get, (spacing) =>
    spacing === undefined ? asked : Effect.delay(asked, Duration.millis(spacing)),
  );
};
/** A link yt-dlp gave, as the core takes it. */
const linkFrom = (raw: string): string => {
  const link = raw.replace(SMUGGLED, "");
  const page = smuggled(raw, "referer");
  if (page === undefined || !URL.canParse(page) || !URL.canParse(link)) return link;
  const u = new URL(link);
  if (!VIMEO_HOST.test(u.hostname)) return link;
  u.searchParams.set(PAGE, `${new URL(page).origin}/`);
  return u.href;
};
/** Such a link, as yt-dlp takes it. */
const linkFor = (link: string): string => {
  if (!URL.canParse(link)) return link;
  const u = new URL(link);
  const page = u.searchParams.get(PAGE);
  if (!VIMEO_HOST.test(u.hostname) || page === null || !/^https?:\/\//.test(page)) return link;
  u.searchParams.delete(PAGE);
  u.hash = new URLSearchParams({
    __youtubedl_smuggle: JSON.stringify({ referer: page }),
  }).toString();
  return u.href;
};

// A row as an entry.  A row the extractor resolved whole (a `video`, with
// its formats) carries its offer, so its entry probe needs no request.
const entryOf = (row: Obj, position: number, dump: Dump, route: Route): Entry | undefined => {
  const type = str(row, "_type") ?? "video";
  const flat = type === "url" || type === "url_transparent";
  // A SoundCloud search's rows give their track's API address beside its
  // page, which is the one a person can open.
  const paged = !flat || str(row, "playlist_webpage_url")?.startsWith(SOUNDCLOUD_SEARCH) === true;
  const raw = paged
    ? (str(row, "webpage_url") ?? str(row, "url"))
    : (str(row, "url") ?? str(row, "webpage_url"));
  if (raw === undefined) return undefined;
  const id = str(row, "id");
  const archived = flat ? undefined : archivedLink(row);
  const link = archived ?? linkFrom(raw);
  // The list's own id for the row: a feed's item's GUID, which no link of
  // it carries, or the id of a row that carries its list's own link, as a
  // post's attachments do, so each is an entry of its own.
  const own = feedRow(row)
    ? smuggledId(raw)
    : !flat && archived === undefined && link === str(row, "playlist_webpage_url")
      ? id
      : undefined;
  const yt = youtubeListOf(link);
  const ie = str(row, "ie_key");
  const listKind = !flat
    ? undefined
    : (yt?.kind ??
      (ie !== undefined
        ? LIST_EXTRACTOR.test(ie)
          ? kindOfExtractor(ie)
          : undefined
        : listKindOfLink(link, str(row, "extractor_key"))));
  const number = int(row, "episode_number") ?? int(row, "track_number");
  const catalog = catalogOf(row);
  const live = str(row, "live_status");
  const probed =
    !flat && objs(row, "formats").length > 0 && live !== "is_live" && live !== "is_upcoming"
      ? compact<Probed>({
          offer: offerOf(row, link, route),
          data: keptData(row, dump),
          staleAt: staleAtOf(row, route),
        })
      : undefined;
  const thumbnails = offeredThumbnails(row);
  return compact<Entry>({
    link,
    id: own,
    siteId: listKind === undefined ? siteIdOf(row) : undefined,
    isList: listKind !== undefined,
    position,
    listKind,
    tab: yt?.tab,
    siteNumber: number === undefined ? undefined : String(number),
    date: catalog.date,
    title: str(row, "title"),
    catalog: Object.keys(catalog).length === 0 ? undefined : catalog,
    duration: ms(measure(row, "duration")),
    views: int(row, "view_count"),
    live: live === undefined ? undefined : LIVE[live],
    thumbnails: thumbnails.length === 0 ? undefined : thumbnails,
    probed,
  });
};

// Where a batch's last row is: its position and its id at the site (its
// link where yt-dlp gives none, as for a feed's item).
interface Cursor {
  readonly position: number;
  readonly id: string;
  // How many tries in a row YouTube cut short with no row after this one.
  readonly cuts?: number;
}
const cursorOf = (j: Json | undefined): Cursor | undefined =>
  isObj(j) && typeof j["position"] === "number" && typeof j["id"] === "string"
    ? {
        position: j["position"],
        id: j["id"],
        ...(typeof j["cuts"] === "number" ? { cuts: j["cuts"] } : {}),
      }
    : undefined;

// The position range the walk's filters keep, which `--playlist-items`
// applies at the site, and the filters that made it.
const positionRange = (walk: Walk) => {
  let from = 1;
  let to = Infinity;
  const applied: Array<number> = [];
  walk.filters.forEach((f, i) => {
    if (f.field !== "position" || typeof f.value !== "number" || !Number.isSafeInteger(f.value))
      return;
    if (f.op === "at_least") from = Math.max(from, f.value);
    else if (f.op === "at_most") to = Math.min(to, f.value);
    else if (f.op === "is") {
      from = Math.max(from, f.value);
      to = Math.min(to, f.value);
    } else return;
    applied.push(i);
  });
  return { from, to, applied };
};

// The list's own fields, printed once at its end (also by test/capture.ts,
// which records real output the listing tests replay).
export const LIST_PRINT =
  "playlist:ARXLIST %(.{_type,id,title,webpage_url,playlist_count,uploader,channel,channel_id,extractor_key,thumbnails})j";
const MISSING_TAB = /This channel does not have an? .+ tab/i;

// Why a run ended before yt-dlp did: the core answered `enough`, or the
// cursor's row wasn't where the cursor said.
interface Stop {
  readonly _tag: "stop";
  readonly reason: "enough" | "moved";
}
const stop = (reason: Stop["reason"]): Stop => ({ _tag: "stop", reason });

interface Listing {
  readonly spawner: Spawner["Service"];
  readonly fs: FileSystem.FileSystem;
  readonly route: Route;
  readonly run: Run;
  readonly tools: Tools;
  readonly link: string;
  readonly walk: Walk;
  readonly report: ProbeReport;
  readonly requests: RequestCount;
  readonly watching: boolean; // the probe's `watching`
  readonly sized: boolean; // the probe's `sized`
  readonly dump: Dump; // what makes the walk's dumps
}

// `header`, unless its list is an account's page and it names no account, as of a
// TikTok profile that listed no video of its own: Sites can't key it then
// (`Walk.account`), and the next downloader may read the account elsewhere.
const namingAccount = (l: Listing, header: ListHeader) =>
  l.walk.account === true && header.account === undefined
    ? Effect.fail(engineError("bad_output", nothing, { raw: "a listing that names no account" }))
    : Effect.succeed(header);

// A list's offer.  `info`: the list's own fields, as the closing print or
// a -J dump gives them, whose thumbnails (a playlist's or a channel's
// pictures) its thumbnail fetch gets (`fetchThumbnail`).
const listOffer = (header: ListHeader, applied: ReadonlyArray<number>, info?: Obj) => {
  const thumbnails = info === undefined ? [] : offeredThumbnails(info);
  return {
    _tag: "probed" as const,
    probed: {
      offer: compact<Offer>({
        link: header.link,
        catalog: header.catalog ?? {},
        parts: [],
        formats: [],
        outputs: [],
        thumbnails: thumbnails.length === 0 ? undefined : thumbnails,
        list: header,
      }),
      data: compact<Obj>({
        _type: "playlist",
        webpage_url: header.link,
        id: info === undefined ? undefined : str(info, "id"),
        title: info === undefined ? undefined : str(info, "title"),
        thumbnails: thumbnails.length === 0 ? undefined : thumbnailsOf(info!),
      }),
    },
    appliedAtSite: applied,
  };
};

// The titles of a YouTube list's videos in the language the person reads them
// in, by a second run beside the listing `target` and `items` name, for as
// long as its scope is open.  The listing itself stays in yt-dlp's English: in
// another language yt-dlp reads counts wrong ("72 млн" as 72), loses which
// videos are still to come, YouTube says in that language why a list is gone,
// and a list's own name changes, and with it its folder (2026.10.26).
//
// The answer lays the titles over a batch of its rows, once this run has gone
// past the batch or ended: a title it didn't give, as after it failed, stays
// as listed.  A list among the rows keeps the name it is listed under.  Its
// requests count as the listing's, so one that loops ends both.
const titlesBeside = (
  l: Listing,
  language: string,
  spacing: number | undefined,
  items: ReadonlyArray<string>,
  target: string,
) =>
  Effect.gen(function* () {
    const titles = new Map<string, string>();
    let reached = 0;
    const moved = Latch.makeUnsafe(false);
    // yt-dlp writes its cookies file as it ends, which the listing may be
    // reading: this run has a copy of its own.
    const { cookies, ...run } = l.run;
    const copy = path.join(run.scratch, "titles-cookies.txt");
    if (cookies !== undefined) yield* Effect.orDie(l.fs.copyFile(cookies.file, copy));
    const asked: Run =
      cookies === undefined ? run : { ...run, cookies: { ...cookies, file: copy } };
    const args = [
      ...baseArgs({
        route: l.route,
        run: asked,
        tools: l.tools,
        spacing,
        listing: true,
        titles: language,
      }),
      ...PROBING,
      "--flat-playlist",
      "--lazy-playlist",
      ...items,
      "-O",
      "%(.{id,title,playlist_index})j",
      ...(yield* linkArgs(run, [target])),
    ];
    const onLine = (line: string) =>
      Effect.sync(() => {
        let row: Json;
        try {
          row = JSON.parse(line) as Json;
        } catch {
          return;
        }
        if (!isObj(row)) return;
        const [id, title] = [str(row, "id"), str(row, "title")];
        if (id !== undefined && title !== undefined) titles.set(id, title);
        reached = Math.max(reached, int(row, "playlist_index") ?? 0);
        moved.openUnsafe();
      });
    yield* runYtdlp(
      l.spawner,
      lookUpOf(l.tools, args, run.scratch, target),
      onLine,
      asked,
      l.requests,
    ).pipe(
      Effect.ignore,
      Effect.ensuring(
        Effect.sync(() => {
          reached = Infinity;
          moved.openUnsafe();
        }),
      ),
      Effect.forkScoped,
    );
    return (rows: ReadonlyArray<{ readonly entry: Entry; readonly id: string }>) =>
      Effect.gen(function* () {
        const last = rows.at(-1)?.entry.position ?? 0;
        while (reached < last) {
          moved.closeUnsafe();
          yield* moved.await;
        }
        return rows.map(({ entry, id }) => {
          const title = titles.get(id);
          return title === undefined || title === entry.title || entry.isList
            ? { entry, id }
            : { entry: compact<Entry>({ ...entry, title, englishTitle: entry.title }), id };
        });
      });
  });

// A channel's own page, with no entry listed (`-J -I 0`): its name and id.
const channelPage = (l: Listing, root: string) =>
  Effect.gen(function* () {
    const spacing = yield* l.run.spacing.get;
    const args = [
      ...baseArgs({ route: l.route, run: l.run, tools: l.tools, spacing, listing: true }),
      ...PROBING,
      "--flat-playlist",
      "--playlist-items",
      "0",
      "-J",
      ...(yield* linkArgs(l.run, [root])),
    ];
    let dump: Obj = {};
    const ran = yield* runYtdlp(
      l.spawner,
      lookUpOf(l.tools, args, l.run.scratch, l.link),
      (line) =>
        Effect.sync(() => {
          try {
            const parsed = answerOf(line);
            if (isObj(parsed)) dump = parsed;
          } catch {}
        }),
      l.run,
      l.requests,
    );
    if (ran.exit !== 0) return yield* Effect.fail(probeFailed(ran));
    return dump;
  });

// A channel's root, listed as its tabs.  Resuming goes on after the
// cursor's tab.
const listChannel = (l: Listing, root: string) =>
  Effect.gen(function* () {
    const info = yield* channelPage(l, l.link);
    const link = channelLinkOf(info) ?? root;
    const title = str(info, "channel") ?? str(info, "title");
    const header = compact<ListHeader>({
      link,
      kind: "channel",
      newestFirst: false,
      title,
      catalog: title === undefined ? undefined : { title, uploader: title },
    });
    yield* l.report.list(header);
    const cursor = cursorOf(l.walk.cursor);
    const after =
      cursor !== undefined && ROOT_TABS[cursor.position - 1] === cursor.id ? cursor.position : 0;
    const tabs = ROOT_TABS.map((tab, i) => ({ tab, position: i + 1 })).filter(
      (t) => t.position > after,
    );
    const last = tabs.at(-1);
    if (last !== undefined)
      yield* l.report.entries(
        tabs.map(({ tab, position }) => ({
          link: `${link}/${tab}`,
          isList: true,
          position,
          listKind: "tab" as const,
          tab,
        })),
        { position: last.position, id: last.tab },
        true,
      );
    return listOffer(header, [], info);
  });

// A Bandcamp artist's page lists the tracks it holds outside any album as
// bare links, with no id (bandcamp.py's `BandcampUserIE` builds its rows
// with `playlist_from_matches`), and Sites keys a Bandcamp track only by
// its id (`Entry.siteId`), so such a row would be dropped as unrecognized
// and an artist's singles lost.  So the listing resolves those rows, and
// only those, itself: one run of yt-dlp over their links within the same
// attempt, spaced by yt-dlp's own request sleep as the listing is, each
// row then carrying its track's whole offer, as its entry probe would.  A
// row the run can't resolve stays as it was, which Sites counts among the
// rows it couldn't recognize; a limit or a refusal the site set on any of
// them (`holding`) fails the listing, which holds it.
const holding = (c: DownloaderClass): boolean =>
  c._tag === "backoff" ||
  c._tag === "cooldown" ||
  c._tag === "wall" ||
  c._tag === "account_check" ||
  (c._tag === "downloader" && (c.why === "refused" || c.why === "bot_check"));
const BANDCAMP_TRACK = /^https?:\/\/[^/]+\.bandcamp\.com\/track\/[^/?#]+\/?(?:[?#]|$)/i;
const bareTracksResolved = <R extends { readonly entry: Entry }>(
  l: Listing,
  spacing: number | undefined,
  rows: ReadonlyArray<R>,
) =>
  Effect.gen(function* () {
    const bare = rows.filter(
      (r) => !r.entry.isList && r.entry.siteId === undefined && BANDCAMP_TRACK.test(r.entry.link),
    );
    if (bare.length === 0) return rows;
    const infos = new Map<string, Obj>();
    const args = [
      ...baseArgs({ route: l.route, run: l.run, tools: l.tools, spacing }),
      ...PROBING,
      "--ignore-errors",
      "--ignore-no-formats-error",
      "-j",
      ...(yield* linkArgs(
        l.run,
        bare.map((r) => r.entry.link),
      )),
    ];
    const ran = yield* Effect.scoped(
      runYtdlp(
        l.spawner,
        lookUpOf(l.tools, args, l.run.scratch, l.link),
        (line) =>
          Effect.sync(() => {
            try {
              const info = answerOf(line);
              const asked = isObj(info) ? str(info, "original_url") : undefined;
              if (asked !== undefined) infos.set(asked, info as Obj);
            } catch {}
          }),
        l.run,
        l.requests,
      ),
    );
    // A limit or a refusal the site set, on any single, holds the listing,
    // as it would any of its requests, rather than leave the singles after
    // it bare; a single that is gone, a pre-order with nothing to stream or
    // any other error leaves its row unresolved, never the artist's
    // whole page.
    if (ran.exit !== 0) {
      const e = classify(ran.stderr);
      if (e._tag === "engine_error" && holding(e.class)) return yield* Effect.fail(e);
    }
    return rows.map((r) => {
      const info = infos.get(r.entry.link);
      const entry =
        info === undefined ? undefined : entryOf(info, r.entry.position, l.dump, l.route);
      return entry === undefined ? r : { ...r, entry };
    });
  });

// What yt-dlp says once a page of YouTube's came back without its data at
// every try (youtube/_base.py, `_extract_response`): it then ends the list
// there, as at its end, and exits 0.
const CUT_SHORT = /^WARNING: .*Incomplete data received(?!.*Retrying)/;
// The tries in a row that may be cut short at one row before the list is
// taken to end there, since a list's last page may always come so.
const CUTS = 4;

// Lists a link through the report, or probes the item it turns out to be.
const listProbe = (l: Listing) =>
  Effect.gen(function* () {
    const yt = youtubeListOf(l.link);
    if (yt?.kind === "channel" && yt.root !== undefined) return yield* listChannel(l, yt.root);
    // A channel's tab or search, whose header is what the link asked for.
    const tabbed = yt?.root !== undefined && yt.under !== undefined ? yt : undefined;
    let channel = tabbed?.channel;
    const range = positionRange(l.walk);
    const cursor = cursorOf(l.walk.cursor);
    const { titleLanguage } = l.run;
    const language = yt === undefined || titleLanguage === "en" ? undefined : titleLanguage;
    // Two runs beside each other keep the pace of one.
    const pace = yield* l.run.spacing.get;
    const spacing = pace === undefined || language === undefined ? pace : pace * 2;
    let header: ListHeader | undefined;
    let item: Obj | undefined;
    let closing: Obj | undefined;
    let missingTab = false;
    // What the runs said on stderr.
    const told: Array<string> = [];

    // One run of `target` from position `from`; `check`, the row that
    // must come first, which yt-dlp prints first when it is still there.
    const once = (target: string, from: number, check: Cursor | undefined) =>
      Effect.gen(function* () {
        const items =
          from > 1 || range.to !== Infinity
            ? ["--playlist-items", `${from}:${range.to === Infinity ? "" : range.to}`]
            : [];
        const args = [
          ...baseArgs({ route: l.route, run: l.run, tools: l.tools, spacing, listing: true }),
          ...PROBING,
          "--flat-playlist",
          "--lazy-playlist",
          ...items,
          "-j",
          "-O",
          LIST_PRINT,
          ...(yield* linkArgs(l.run, [target])),
        ];
        const batch: Array<{ readonly entry: Entry; readonly id: string }> = [];
        const titled =
          language === undefined
            ? undefined
            : yield* titlesBeside(l, language, spacing, items, target);
        let further = false; // a row came, past the walk's cursor
        let checking = check;
        // yt-dlp pages through the rows before `from` to reach it.
        l.requests.reach(from - 1);
        // `ended`: yt-dlp has exited, so no row follows the batch.  Until
        // then a full batch waits for the row after it, so a list that
        // ends on a full batch still has its last batch marked.
        // `last`: no row follows in the list either.
        const flush = (ended: boolean, last = ended) =>
          Effect.gen(function* () {
            const listed = batch.splice(0, ended ? batch.length : BATCH);
            const rows =
              titled === undefined
                ? yield* bareTracksResolved(l, spacing, listed)
                : yield* titled(listed);
            const end = rows.at(-1);
            if (end === undefined) return;
            const answer = yield* l.report.entries(
              rows.map((r) => r.entry),
              { position: end.entry.position, id: end.id },
              last,
            );
            if (answer === "enough") return yield* Effect.fail(stop("enough"));
          });
        const onLine = (line: string) =>
          Effect.gen(function* () {
            let parsed: Json;
            try {
              parsed = answerOf(line.startsWith("ARXLIST ") ? line.slice("ARXLIST ".length) : line);
            } catch {
              return;
            }
            if (!isObj(parsed)) return;
            if (line.startsWith("ARXLIST ")) {
              closing = parsed;
              return;
            }
            const position = int(parsed, "playlist_index");
            if (position === undefined) {
              item = parsed;
              return;
            }
            l.requests.reach(position);
            if (header === undefined) {
              const own = headerOf(parsed, l.link);
              channel ??= channelIdOf(parsed);
              header = yield* namingAccount(
                l,
                tabbed === undefined ? own : tabHeaderOf(own, tabbed, channel),
              );
              yield* l.report.list(header);
            }
            const entry = entryOf(parsed, position, l.dump, l.route);
            if (entry === undefined) return;
            const id = entry.id ?? str(parsed, "id") ?? entry.link;
            if (checking !== undefined) {
              const c = checking;
              checking = undefined;
              if (header.changes !== true && id === c.id) return;
              return yield* Effect.fail(stop("moved"));
            }
            batch.push({ entry, id });
            further ||= position > (cursor?.position ?? 0);
            if (batch.length > BATCH) yield* flush(false);
          });
        const ran = yield* Effect.scoped(
          runYtdlp(
            l.spawner,
            lookUpOf(l.tools, args, l.run.scratch, l.link),
            onLine,
            l.run,
            l.requests,
          ),
        ).pipe(
          Effect.map((r) => ({ ...r, stopped: undefined })),
          Effect.catchTag("stop", (s) => Effect.succeed({ stopped: s.reason })),
        );
        if (ran.stopped !== undefined) return ran.stopped;
        told.push(...ran.stderr);
        if (ran.exit !== 0) {
          if (!errorLines(ran.stderr).some((e) => MISSING_TAB.test(e)))
            return yield* Effect.fail(probeFailed(ran));
          missingTab = true;
        }
        const cut =
          yt?.kind !== "mix" &&
          header?.changes !== true &&
          ran.stderr.some((line) => CUT_SHORT.test(line));
        const cuts = (cursor?.cuts ?? 0) + 1;
        // Cut short with no row further than the last try's, it goes on from
        // there at the next one, which the cursor counts.
        if (cut && !further && cursor !== undefined && cuts < CUTS) {
          const at = { position: cursor.position, id: cursor.id, cuts };
          if ((yield* l.report.entries([], at, false)) === "enough") return "enough" as const;
          return yield* Effect.fail(engineError("unavailable", backoff));
        }
        // A cursor whose row didn't come at all: the list ended before it.
        if (checking !== undefined) return "moved" as const;
        const goesOn = cut && further;
        return yield* flush(true, !goesOn).pipe(
          Effect.andThen(
            goesOn
              ? Effect.fail(engineError("unavailable", backoff))
              : Effect.succeed("ended" as const),
          ),
          Effect.catchTag("stop", () => Effect.succeed("enough" as const)),
        );
      }).pipe(Effect.scoped);

    const resumable = cursor !== undefined && yt?.kind !== "mix" && cursor.position >= range.from;
    // Lists `target` on from the cursor, or from the top once its row moved.
    const walkOf = (target: string) =>
      Effect.gen(function* () {
        const outcome = yield* once(
          target,
          resumable ? cursor.position : range.from,
          resumable ? cursor : undefined,
        );
        if (outcome === "moved" && !missingTab) yield* once(target, range.from, undefined);
      });
    yield* walkOf(l.link);
    // A tab the channel lacks: its channel's id from its own page, and for
    // a Topic channel's Videos tab its uploads in its place, as yt-dlp
    // itself lists them for a Topic channel's root (youtube/_tab.py's
    // `_real_extract`).
    if (header === undefined && item === undefined && missingTab && tabbed?.root !== undefined) {
      channel ??= channelIdOf(yield* channelPage(l, tabbed.root));
      if (channel !== undefined && tabbed.tab === "videos") {
        missingTab = false;
        yield* walkOf(`https://www.youtube.com/playlist?list=UU${channel.slice(2)}`);
      }
    }

    if (header === undefined) {
      if (item !== undefined) {
        const whole = l.sized ? yield* sizedFile(item, l.run) : item;
        const probed = yield* probedOf(whole, l.link, l.dump, l.route, l.run, l.watching, told);
        return { _tag: "probed" as const, probed, appliedAtSite: [] };
      }
      const empty: ListHeader | undefined =
        closing !== undefined
          ? closingHeaderOf(closing, l.link)
          : missingTab
            ? compact<ListHeader>({ link: l.link, kind: "tab", newestFirst: true, tab: yt?.tab })
            : undefined;
      if (empty === undefined)
        return yield* Effect.fail(
          engineError("bad_output", notReadable, { raw: "nothing listed" }),
        );
      header = yield* namingAccount(
        l,
        tabbed === undefined ? empty : tabHeaderOf(empty, tabbed, channel),
      );
      yield* l.report.list(header);
    }
    return listOffer(header, range.applied, closing);
  });

// ---- The downloader.

// The offer of an Instagram post's pictures, or none where it has none
// (`stillsOf`): what a signed-out probe gives for a post of pictures.
export const instagramPictures = (info: Obj, link: string): Offer | undefined => {
  const stills = stillsOf(info);
  return stills.length === 0 ? undefined : stillsOffer(info, link, stills);
};

// A signed-out Instagram post, read whole: the one item its pictures make, a
// list of kind `post` where it holds videos as well, and what `probedOf`
// makes of anything else, such as a reel.
const instagramPost = (
  info: Obj,
  link: string,
  dump: Dump,
  route: Route,
  run: Run,
  // Absent where the probe has no walk: a list's offer, nothing listed.
  report: ProbeReport | undefined,
) =>
  Effect.gen(function* () {
    const rows = str(info, "_type") === "playlist" ? objs(info, "entries") : [];
    const stills = stillsOf(info);
    const videos = rows.filter((r) => objs(r, "formats").length > 0);
    const probed = (p: Probed) => ({ _tag: "probed" as const, probed: p, appliedAtSite: [] });
    if (rows.length === 0 && stills.length === 0)
      return probed(yield* probedOf(info, link, dump, route, run, false, []));
    // An entry that is neither a picture nor a video with a format, such as
    // a video the extractor found no format for, would be left out of the
    // post without a word, so the post is not read signed out: Instagram
    // held a part of it back.  Its answer, not a refusal, which would send
    // each of a list's posts to the account.
    if (rows.length > stills.length + videos.length)
      return yield* Effect.fail(
        engineError("post_unreadable", siteAnswered, {
          raw: `${rows.length - stills.length - videos.length} of ${rows.length} entries have no picture or format`,
        }),
      );
    if (stills.length === 0 && videos.length === 1)
      return probed(yield* probedOf(videos[0]!, link, dump, route, run, false, []));
    const staleAt = staleAtOfUrls(stills.map((s) => str(s.thumbnail, "url")));
    const item = stills.length === 0 ? undefined : stillsOffer(info, link, stills);
    const data = stillsData(info, stills, dump);
    if (videos.length === 0 && item !== undefined)
      return probed(compact<Probed>({ offer: item, data, staleAt }));
    const own = str(info, "webpage_url") ?? link;
    const title = str(info, "title");
    const header = compact<ListHeader>({ link: own, kind: "post", newestFirst: false, title });
    const entries = videos.flatMap((row, i) => {
      const entry = entryOf(row, i + 1, dump, route);
      const id = str(row, "id");
      return entry === undefined || id === undefined ? [] : [{ ...entry, link: own, id }];
    });
    if (report !== undefined) {
      yield* report.list(header);
      if (entries.length > 0)
        yield* report.entries(
          entries,
          { position: entries.length, id: entries.at(-1)?.id ?? own },
          true,
        );
    }
    return item === undefined
      ? listOffer(header, [], info)
      : probed(compact<Probed>({ offer: { ...item, list: header }, data, staleAt }));
  });

// ---- Playing an item.

// The most one upstream request of a play read asks for: YouTube throttles
// a request for much more than 10 MB.
const PLAY_REQUEST_BYTES = 4 * 1024 * 1024;

// The player's MIME type of a format's file, by its extension and whether
// yt-dlp says it holds a picture (a format that says nothing of its
// codecs is taken to).
const playMimeOf = (f: Obj): string | undefined => {
  const picture = str(f, "vcodec") !== "none";
  switch (str(f, "ext")) {
    case "mp4":
      return picture ? "video/mp4" : "audio/mp4";
    case "m4a":
      return "audio/mp4";
    case "webm":
      return picture ? "video/webm" : "audio/webm";
    case "weba":
      return "audio/webm";
    case "mp3":
      return "audio/mpeg";
    default:
      return undefined;
  }
};

// What the player plays as one picked format, read from its own file's
// index with the run's own HTTP client (never yt-dlp, which only downloads),
// using the format's own headers.
//
// A format that is one file over plain HTTP(S) is played as a file: its index
// is read as `fetchPart` reads it, and a file with none is played whole.  A
// format served as HLS is played as a list: the site's media playlist with
// its URIs made absolute, and each URI's bytes on request, for the core to
// serve as HLS.  DASH segment lists and any other protocol fail `nothing`.
//
// `read` is not under the run's rate limit on purpose: a player needs its
// bytes when its buffer asks.  No wait before an item the site serves later
// is applied: this adapter doesn't offer one (`Offer.availableAt` is never
// set), and a probe fails `not_yet` for what isn't out.
const playOf = (
  data: Json,
  picks: ReadonlyArray<Pick>,
  run: Run,
): Effect.Effect<ReadonlyArray<Playable>, DownloaderError> =>
  Effect.gen(function* () {
    if (!isObj(data)) return yield* Effect.fail(engineError("bad_data", notReadable));
    const unplayable = (format: string) =>
      Effect.fail(engineError("play_unsupported", nothing, { params: { format } }));
    // Anything the connection or the site did to a request that isn't the
    // URL having expired maps as the fetch's failures do (`errorTable`).
    const network = () => engineError("network", backoff);
    const failed = (status: number) =>
      status === 403 || status === 404 || status === 410
        ? engineError("url_expired", reprobe, { params: { status } })
        : classify([`ERROR: HTTP Error ${status}`]);

    // A format served as an HLS media playlist at `url`.
    const listOf = (f: Obj, pick: Pick, url: string, headers: Record<string, string>): Playable => {
      const asked = (uri: string, more: Record<string, string>) =>
        run.http
          .execute(
            HttpClientRequest.get(uri).pipe(
              HttpClientRequest.setHeaders({ ...headers, "accept-encoding": "identity", ...more }),
            ),
          )
          .pipe(Effect.mapError(network));
      const picture = str(f, "vcodec") !== "none";
      const mp4 = ["mp4", "m4a"].includes(str(f, "ext") ?? "");
      const tbr = measure(f, "tbr");
      const language = languageTag(str(f, "language"));
      const playlist = Effect.gen(function* () {
        const res = yield* asked(url, {});
        if (res.status < 200 || res.status > 299) return yield* Effect.fail(failed(res.status));
        const text = yield* res.text.pipe(Effect.mapError(network));
        const base = res.url === "" ? url : res.url;
        const absolute = (uri: string) => {
          try {
            return new URL(uri, base).href;
          } catch {
            return uri;
          }
        };
        return text
          .split(/\r?\n/)
          .map((line) =>
            line.trim() === ""
              ? line
              : line.startsWith("#")
                ? /^#EXT-X-(?:MAP|KEY):/.test(line)
                  ? line.replace(/URI="([^"]*)"/, (_, uri: string) => `URI="${absolute(uri)}"`)
                  : line
                : absolute(line.trim()),
          )
          .join("\n");
      });
      const fetch = (r: { readonly uri: string; readonly from?: number; readonly to?: number }) => {
        const { from, to } = r;
        return Stream.unwrap(
          Effect.gen(function* () {
            if (from === undefined || to === undefined) {
              const res = yield* asked(r.uri, {});
              if (res.status < 200 || res.status > 299)
                return yield* Effect.fail(failed(res.status));
              return res.stream.pipe(Stream.mapError(network));
            }
            const res = yield* asked(r.uri, { range: `bytes=${from}-${to}` });
            if (res.status !== 206)
              return yield* Effect.fail(
                res.status === 200
                  ? engineError("range_ignored", notReadable, { params: { format: pick.format } })
                  : failed(res.status),
              );
            return exactly(res.stream.pipe(Stream.mapError(network)), to - from + 1, network());
          }),
        );
      };
      return compact<PlayableList>({
        _tag: "list",
        format: pick.format,
        parts: pick.parts,
        mime: mp4 ? (picture ? "video/mp4" : "audio/mp4") : "video/mp2t",
        codecs: [str(f, "vcodec"), str(f, "acodec")]
          .filter((c) => c !== undefined && c !== "none")
          .join(","),
        bandwidth: tbr === undefined ? 0 : Math.round(tbr * 1000),
        width: picture ? whole(num(f, "width")) : undefined,
        height: picture ? whole(num(f, "height")) : undefined,
        fps: picture ? num(f, "fps") : undefined,
        language: language === "und" ? undefined : language,
        duration: measure(data, "duration") ?? 0,
        playlist,
        fetch,
      });
    };

    const playable = (pick: Pick) =>
      Effect.gen(function* () {
        const f = objs(data, "formats").find((x) => str(x, "format_id") === pick.format);
        if (f === undefined)
          return yield* Effect.fail(
            engineError("bad_pick", notReadable, { params: { format: pick.format } }),
          );
        const source = sourceOf(f);
        const url = str(f, "url");
        const given = isObj(f["http_headers"]) ? f["http_headers"] : {};
        const headers = Object.fromEntries(
          Object.entries(given).filter(
            (e): e is [string, string] =>
              typeof e[1] === "string" && !/^(?:range|accept-encoding)$/i.test(e[0]),
          ),
        );
        if (source === "hls" && url !== undefined) return listOf(f, pick, url, headers);
        const mime = playMimeOf(f);
        if ((source !== "file" && source !== "no_index") || mime === undefined || url === undefined)
          return yield* unplayable(pick.format);

        // The bytes `from` to `to` as the site answers them, which it must
        // answer as the range asked.
        const ask = (from: number, to: number) =>
          run.http
            .execute(
              HttpClientRequest.get(url).pipe(
                HttpClientRequest.setHeaders({
                  ...headers,
                  "accept-encoding": "identity",
                  range: `bytes=${from}-${to}`,
                }),
              ),
            )
            .pipe(
              Effect.mapError(network),
              Effect.flatMap((res) =>
                res.status !== 206
                  ? Effect.fail(
                      res.status === 200
                        ? engineError("range_ignored", notReadable, {
                            params: { format: pick.format },
                          })
                        : failed(res.status),
                    )
                  : Number(
                        /^bytes (\d+)-/.exec(res.headers["content-range"] ?? "")?.[1] ?? from,
                      ) === from
                    ? Effect.succeed(res)
                    : Effect.fail(
                        engineError("range_ignored", notReadable, {
                          params: { format: pick.format },
                        }),
                      ),
              ),
            );
        // The file's first `bytes`, and its whole size where the answer says.
        const head = (bytes: number) =>
          Effect.gen(function* () {
            const res = yield* ask(0, bytes - 1);
            const body = yield* res.arrayBuffer.pipe(Effect.mapError(network));
            const total = Number(/\/(\d+)$/.exec(res.headers["content-range"] ?? "")?.[1]);
            return {
              bytes: new Uint8Array(body),
              total: Number.isSafeInteger(total) ? total : undefined,
            };
          });

        const seconds = measure(data, "duration");
        let size = measure(f, "filesize");
        let index: PlayIndex = { _tag: "whole" };
        if (source === "file") {
          const webm = ["webm", "weba"].includes(str(f, "ext") ?? "");
          let want = HEAD_BYTES;
          for (let round = 0; ; round++) {
            const first = yield* head(want);
            size ??= first.total;
            const found = webm ? webmIndex(first.bytes, size, seconds) : mp4Index(first.bytes);
            if (found._tag === "more") {
              if (round > 0) return yield* unplayable(pick.format);
              want = found.bytes;
              continue;
            }
            // A file with no index is played as it is; one whose index this
            // module can't read, or that stops short of the file's end, isn't.
            if (found._tag === "none" && found.reason !== "no_index")
              return yield* unplayable(pick.format);
            if (found._tag === "index") {
              if (found.reaches !== undefined) return yield* unplayable(pick.format);
              index = {
                _tag: "pieces",
                init: found.init,
                entries: found.entries.map(({ start, size, time, duration }) => ({
                  start,
                  size,
                  time,
                  duration,
                })),
              };
            }
            break;
          }
        } else if (size === undefined) size = (yield* head(1)).total;
        const last = index._tag === "pieces" ? index.entries[index.entries.length - 1] : undefined;
        size ??= last === undefined ? undefined : last.start + last.size;
        if (size === undefined) return yield* unplayable(pick.format);
        const length = size;

        const picture = str(f, "vcodec") !== "none";
        const codecs = [str(f, "vcodec"), str(f, "acodec")]
          .filter((c) => c !== undefined && c !== "none")
          .join(",");
        // The item's length, else where the index ends; 0 where nothing says.
        const duration = seconds ?? (last === undefined ? 0 : last.time + last.duration);
        const tbr = measure(f, "tbr");
        const language = languageTag(str(f, "language"));
        const read = (r: { readonly from: number; readonly to: number }) => {
          const end = Math.min(r.to, length - 1);
          const spans: Array<readonly [number, number]> = [];
          for (let a = r.from; a <= end; a += PLAY_REQUEST_BYTES)
            spans.push([a, Math.min(end, a + PLAY_REQUEST_BYTES - 1)]);
          return Stream.fromIterable(spans).pipe(
            Stream.flatMap(([a, b]) =>
              Stream.unwrap(
                Effect.map(ask(a, b), (res) =>
                  exactly(res.stream.pipe(Stream.mapError(network)), b - a + 1, network()),
                ),
              ),
            ),
          );
        };
        return compact<PlayableFile>({
          _tag: "file",
          format: pick.format,
          parts: pick.parts,
          mime,
          codecs,
          bandwidth:
            tbr !== undefined
              ? Math.round(tbr * 1000)
              : duration > 0
                ? Math.round((length * 8) / duration)
                : 0,
          width: picture ? whole(num(f, "width")) : undefined,
          height: picture ? whole(num(f, "height")) : undefined,
          fps: picture ? num(f, "fps") : undefined,
          language: language === "und" ? undefined : language,
          duration,
          size: length,
          index,
          read,
        });
      });

    return yield* Effect.forEach(picks, playable);
  });

const instance = (
  spawner: Spawner["Service"],
  fs: FileSystem.FileSystem,
  route: Route,
): Instance => ({
  // The probe writes nothing; it runs in the call's scratch folder.  Given
  // a walk, it lists the link (see Listing).
  probe: ({ link: asked, walk, own, watching, given, sized, run, report }) =>
    Effect.gen(function* () {
      const link = askedLink(asked);
      const tools = yield* toolsOf(run, false);
      yield* writeRoute(route, run);
      const dump = dumpBy(tools.ytdlp, run);
      const spacing = yield* run.spacing.get;
      const requests = requestCount(report);
      // What the runs said on stderr.
      const told: Array<string> = [];
      // One -J dump of the link with `more` arguments, and the run's stderr.
      const ranDump = (more: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          // Verbose also so YouTube's format notes name the player client
          // that served each format (`playerClientOf`).
          const args = [
            ...baseArgs({ route, run, tools, spacing }),
            ...impersonationFor(link, run),
            ...more,
            ...PROBING,
            "-J",
            ...(yield* linkArgs(run, [link])),
          ];
          let dump: string | undefined;
          const ran = yield* runYtdlp(
            spawner,
            lookUpOf(tools, args, run.scratch, link),
            (l) =>
              Effect.sync(() => {
                if (l.startsWith("{")) dump = l;
              }),
            run,
            requests,
          );
          if (ran.exit !== 0) return yield* Effect.fail(probeFailed(ran));
          told.push(...ran.stderr);
          let info: Json | undefined;
          try {
            info = dump === undefined ? undefined : answerOf(dump);
          } catch {
            info = undefined;
          }
          if (!isObj(info))
            return yield* Effect.fail(
              engineError("bad_output", notReadable, {
                raw: (dump ?? ran.stderr.slice(-5).join("\n")).slice(0, 2000),
              }),
            );
          return { info, stderr: ran.stderr };
        });
      const dumpOf = (more: ReadonlyArray<string>) => Effect.map(ranDump(more), (d) => d.info);
      // Why the site gave no media, from what a run under
      // `--ignore-no-formats-error` warned of, as told below; `id`, an entry's.
      const reasonOf = (stderr: ReadonlyArray<string>, id?: string) => {
        const error = stderr
          .filter((l) => l.startsWith("WARNING: [") && (id === undefined || l.includes(` ${id}: `)))
          .map((l) => classify([`ERROR:${l.slice(8)}`]))
          .findLast((e) => !(e._tag === "engine_error" && e.code === "http_status"));
        return error?._tag === "engine_error" && error.code === "yt_dlp_error" ? undefined : error;
      };
      // Of an item yet to start a run says so in words alone: when is in the
      // item, which only `--ignore-no-formats-error` prints.  So it is asked
      // once more, where the site closing to whoever asks counts too.
      const withStart = <A, R>(look: Effect.Effect<A, DownloaderError, R>) =>
        look.pipe(
          Effect.catchIf(
            (e) =>
              e._tag === "engine_error" &&
              e.code === "upcoming" &&
              e.class._tag === "not_yet" &&
              e.class.at === undefined,
            (e) =>
              Effect.sleep(Duration.millis(spacing ?? 0)).pipe(
                Effect.andThen(ranDump(["--ignore-no-formats-error"])),
                Effect.flatMap(({ info, stderr }) =>
                  str(info, "live_status") === "is_upcoming"
                    ? probedOf(info, link, dump, route, run, watching === true, told)
                    : Effect.fail(reasonOf(stderr) ?? e),
                ),
                Effect.mapError((asked) =>
                  asked._tag === "engine_error" &&
                  (asked.code === "upcoming" ||
                    asked.code === "bot_check" ||
                    asked.class._tag === "cooldown")
                    ? asked
                    : e,
                ),
                Effect.andThen(Effect.fail(e)),
              ),
          ),
        );
      if (walk !== undefined && !INSTAGRAM_POST.test(link))
        return yield* withStart(
          listProbe({
            spawner,
            fs,
            route,
            run,
            tools,
            link,
            walk,
            report,
            requests,
            watching: watching === true,
            sized: sized === true,
            dump,
          }),
        );
      // An Instagram post is read whole: its pictures are entries with no
      // format, which only `--ignore-no-formats-error` lets a run take.
      if (own === undefined && INSTAGRAM_POST.test(link))
        return yield* instagramPost(
          yield* dumpOf(["--ignore-no-formats-error"]),
          link,
          dump,
          route,
          run,
          walk === undefined ? undefined : report,
        );
      // A list's link gives the list's own fields alone: flat, so no entry
      // is probed, and with no entry requested, so none is listed.
      if (own === undefined) {
        const info = yield* withStart(dumpOf(["--flat-playlist", "--playlist-items", "0"])).pipe(
          Effect.catchIf(
            (e) => e._tag === "engine_error" && e.code === "unsupported_url",
            (e) =>
              Effect.flatMap(fileNotPage(link, run), (file) =>
                file === undefined ? Effect.fail(e) : Effect.succeed(file),
              ),
          ),
        );
        const whole = sized === true ? yield* sizedFile(info, run) : info;
        const probed = yield* probedOf(whole, link, dump, route, run, watching === true, told);
        return { _tag: "probed" as const, probed, appliedAtSite: [] };
      }
      // Given `own`, a flat pass finds which entry it is, and only that
      // entry is extracted whole, where the flat pass didn't give it whole
      // already, as a post's videos come; a link that answers one item
      // answers it in that pass.  An entry its place no longer holds, as in
      // a feed that changed between the passes, is looked for in the whole
      // list before it counts as gone.
      //
      // The flat pass takes `--ignore-no-formats-error`, since a post's
      // images are entries of the list that holds its videos and would
      // fail the pass (Instagram's carousels).  The flag also turns the
      // reason a site gives for serving no media (a bot check, a members'
      // video, a premiere) into the extractor's last warning, `[<extractor>]
      // <id>: <reason>`, warned after every player client it tried, whose
      // own failures it warns and works around first.  So an item left
      // with no media (a storyboard is none, as yt-dlp's own "only images"
      // test says) fails with that last warning where the error table knows
      // it, and is otherwise extracted again without the flag: whole if the
      // flag only spared it an error, else failing with yt-dlp's own.  An
      // entry's reason is the last warning naming its id, so a sign-in or
      // a country block, warned with no id, sends it to the second run.  A
      // request's status that says only that it failed (`http_status`) is
      // never the reason: an extractor warns one it can do without
      // (Instagram's graphql call, `fatal=False`) and goes on.  A rate limit
      // or a refused page still is.  A premiere goes to `probedOf`, which
      // reads when it starts.
      const whole = (e: Obj) =>
        objs(e, "formats").some((f) => !(f["vcodec"] === "none" && f["acodec"] === "none"));
      const { info: flat, stderr } = yield* ranDump([
        "--flat-playlist",
        "--ignore-no-formats-error",
      ]);
      if (!Array.isArray(flat["entries"])) {
        const ready = whole(flat) || str(flat, "live_status") === "is_upcoming";
        const reason = ready ? undefined : reasonOf(stderr);
        if (reason !== undefined) return yield* Effect.fail(reason);
        const item = ready ? flat : yield* dumpOf([]);
        const probed = yield* probedOf(item, link, dump, route, run, watching === true, told);
        return { _tag: "probed" as const, probed, appliedAtSite: [] };
      }
      const entries = flat["entries"].filter(isObj);
      const at = entries.findIndex((e) => str(e, "id") === own);
      const reason = at < 0 || whole(entries[at]!) ? undefined : reasonOf(stderr, own);
      if (reason !== undefined) return yield* Effect.fail(reason);
      const one =
        at < 0 || whole(entries[at]!)
          ? yield* askedItemOf(flat, own)
          : yield* Effect.flatMap(
              dumpOf(["--playlist-items", String(int(entries[at]!, "playlist_index") ?? at + 1)]),
              (placed) => askedItemOf(placed, own),
            ).pipe(
              Effect.catchIf(
                (e) => e._tag === "gone",
                () => Effect.flatMap(dumpOf([]), (all) => askedItemOf(all, own)),
              ),
            );
      const probed = yield* probedOf(one, link, dump, route, run, watching === true, told);
      return { _tag: "probed" as const, probed, appliedAtSite: [] };
    }).pipe(
      Effect.catchIf(
        (e) =>
          given === true &&
          e._tag === "engine_error" &&
          e.class._tag === "cooldown" &&
          e.class.blocked === true,
        (e) =>
          Effect.flatMap(tiedToSites(asked, run), (tied) =>
            Effect.fail(tied ? engineError("embedded_only", final) : e),
          ),
      ),
    ),

  // The media formats, the subtitle tracks and the thumbnail each come in
  // a run of their own, in that order.
  fetch: ({ data, picks, folder, range, fresh, run, report }) =>
    Effect.gen(function* () {
      const tools = yield* toolsOf(run, true);
      if (!isObj(data)) return yield* Effect.fail(engineError("bad_data", notReadable));
      if (str(data, "live_status") === "is_live")
        return yield* Effect.fail(engineError("live_not_supported_yet", final));
      const media: Array<Pick> = [];
      const subtitles: Array<Pick> = [];
      const thumbnails = new Set<string>();
      for (const p of picks)
        if ("thumbnail" in p) thumbnails.add(p.thumbnail);
        else (SUBTITLE_FORMAT.test(p.format) ? subtitles : media).push(p);
      // Data an older core kept may offer a preview as the item.
      if (media.some((p) => isPreview(data)({ format_id: p.format })))
        return yield* Effect.fail(engineError("format_unavailable", reprobe));
      if (thumbnails.size > 1)
        return yield* Effect.fail(
          engineError("bad_pick", notReadable, { params: { thumbnails: [...thumbnails] } }),
        );
      yield* writeRoute(route, run);
      const shared = following({ spawner, fs, run, used: report.used });
      const c: Call = { spawner: shared, fs, route, tools, data, folder, run, report };
      // Which player clients served the formats to fetch.
      const clients = [...new Set(media.flatMap((p) => playerClientOf(data, p.format) ?? []))];
      if (clients.length > 0) yield* report.strategy(clients.join(", "));
      const fetched: Array<Fetched> = [];
      if (media.length > 0 && stillsOf(data).length > 0)
        for (const p of media) fetched.push(yield* fetchStill(c, p));
      else if (media.length > 0)
        fetched.push(
          ...(yield* range === undefined
            ? fetchFormats(c, media, fresh === true)
            : Effect.mapError(fetchPart(c, media, range), (e) =>
                // Its other errors of one format name it for the person.
                "params" in e ? ofFormat(e, e.params?.["format"]) : e,
              )),
        );
      if (subtitles.length > 0) fetched.push(...(yield* fetchSubtitles(c, subtitles)));
      for (const id of thumbnails) fetched.push(yield* fetchThumbnail(c, id));
      return fetched;
    }),

  // Of files fetched whole, as a link straight to a file gives one.
  continues: ({ data, picks, folder, newLink, run }) =>
    Effect.gen(function* () {
      if (!isObj(data)) return yield* Effect.fail(engineError("bad_data", notReadable));
      const notes = yield* notesIn(fs, folder);
      // Without them a good file would read as one that can't go on.
      if (notes.unread !== undefined)
        return yield* Effect.fail(engineError("write", backoff, { raw: notes.unread }));
      const names = yield* fs
        .readDirectory(folder)
        .pipe(Effect.mapError((e) => engineError("write", backoff, { raw: String(e) })));
      const info = withEndingHeld(data, names);
      for (const id of new Set(picks.flatMap((p) => ("format" in p ? [p.format] : [])))) {
        const format = formatIn(info, id);
        const { file, part } = heldOf(names, id, format);
        const name = part ?? file;
        if (name === undefined) {
          // What is there is no file this link could give.
          if (names.some((n) => named(n).startsWith(`${named(id)}.`))) return "another";
          continue;
        }
        // A finished file's note went with it: its own length stands for one.
        if (name === file)
          notes.sizes[id] ??= yield* fs.stat(`${folder}/${name}`).pipe(
            Effect.map((i) => Number(i.size)),
            Effect.orElseSucceed(() => NO_LENGTH),
          );
        const is = yield* goesOn(
          { fs, run, data: info },
          notes,
          id,
          format,
          `${folder}/${name}`,
          newLink ? "new" : "again",
        );
        yield* notes.keep;
        if (is !== "yes") return is;
      }
      return "yes" as const;
    }),

  play: ({ data, picks, run }) => playOf(data, picks, run),
});

// What a stopped fetch leaves of its picks.  A format's files start with its
// id, a part's cuts and pieces included, a subtitle track's with its part's
// name, and the thumbnail's with `thumbnail`.
//
// Of a stream, the `.part` holds the pieces joined so far, and yt-dlp's
// `.ytdl` beside it says how many.  With several connections that number can
// be too high (yt-dlp 2026.12.12, `downloader/fragment.py`): pieces are
// joined in order, and while one is, each other that ends raises the number
// about to be written.  Such a piece has its whole file by then, which stays
// until it is joined, and a joined piece's file goes only after the number is
// written.  So the number is right once the file of the last piece it counts
// was seen and is gone; one never seen may be a piece with no byte yet, under
// a number too high.  When the piece after it is whole, a join may be under
// way.  Over one connection nothing raises the number.
//
// Even then the last join may have failed: a piece given up closes the
// `.part` under the others, and the next join writes its number and deletes
// its piece for bytes that never arrived.  No join follows that one, so a
// `.part` that grew since was open until then.  Over one connection the run
// fails at once, and a piece is asked for only once the one before it is
// written and flushed, so a new file of the next piece proves the number.
const leavesOf =
  (data: Json, picks: ReadonlyArray<Pick | ThumbnailPick>, connections: number): Leaves =>
  (names) => {
    const stems = picks.flatMap((p) =>
      "thumbnail" in p
        ? ["thumbnail."]
        : SUBTITLE_FORMAT.test(p.format)
          ? (p.format === LYRICS_FORMAT ? [LYRICS] : p.parts).map(
              (x) => `${named(x.replace(/:/g, "."))}.`,
            )
          : [`${named(p.format)}.`],
    );
    const own = names.filter((n) => stems.some((x) => named(n).startsWith(x)));
    const left = own.flatMap((n): ReadonlyArray<Left> => {
      if (PIECE.test(n)) return [{ file: n, state: "piece" }];
      if (n.endsWith(".ytdl")) return [];
      if (!n.endsWith(".part"))
        return isObj(data) && straight(data)
          ? [{ file: n, state: "whole", unfinished: `${n}.part` }]
          : [{ file: n, state: "whole" }];
      const ytdl = `${n.slice(0, -".part".length)}.ytdl`;
      const piecesOf = (all: Iterable<string>) =>
        Array.from(all).flatMap((x) => {
          const m = PIECE.exec(x);
          return m?.[1] === n ? [{ number: Number(m[2]), whole: m[3] === undefined }] : [];
        });
      const pieces = piecesOf(own);
      if (pieces.length === 0 && !names.includes(ytdl)) return [{ file: n, state: "partial" }];
      const agrees = (text: string, seen: ReadonlySet<string>) => {
        const joined = joinedOf(text);
        return (
          joined !== undefined &&
          !pieces.some((p) => p.number <= joined || (p.whole && p.number === joined + 1)) &&
          (connections === 1 || joined === 0 || piecesOf(seen).some((p) => p.number === joined))
        );
      };
      return [
        {
          file: n,
          state: "partial",
          beside: {
            file: ytdl,
            agrees,
            onceLonger: connections > 1,
            passed: (text, first) => {
              const joined = joinedOf(text);
              const next = `${n}-Frag${(joined ?? 0) + 1}`;
              return (
                connections === 1 &&
                joined !== undefined &&
                own.includes(`${next}.part`) &&
                !first.has(next) &&
                !first.has(`${next}.part`)
              );
            },
          },
        },
      ];
    });
    return picks.some((p) => "format" in p && !SUBTITLE_FORMAT.test(p.format)) &&
      names.includes(SIZES)
      ? [...left, { file: SIZES, state: "note" }]
      : left;
  };
const PIECE = /^(.*\.part)-Frag(\d+)(\.part)?$/;
// How many pieces a `.ytdl` says are joined; undefined when it is no whole one.
const joinedOf = (text: string): number | undefined => {
  const index = /"current_fragment": *\{"index": *(\d+)\}/.exec(text)?.[1];
  return index === undefined ? undefined : Number(index);
};
// A name or an id with what no file name holds as `_`, since yt-dlp writes a
// full-width letter or `_` for each.
const named = (s: string) =>
  s.replace(/["*:<>?|/\\\uff02\uff0a\uff1a\uff1c\uff1e\uff1f\uff5c\u29f8\u29f9]/g, "_");
// Beside the media: what the site said of each unfinished whole file.
const SIZES = "sizes.json";

export const ytdlp: Downloader = {
  id: "yt-dlp",
  leaves: ({ data, picks, connections }) => leavesOf(data, picks, connections),
  claims: (link) => (/^https?:\/\//i.test(link) && URL.canParse(link) ? "catch_all" : "no"),
  routes: ["direct", "http_proxy", "socks_proxy"],
  tools: { probe: ["yt-dlp", "js-runtime"], fetch: ["yt-dlp", "js-runtime", "ffmpeg"] },
  siteProofs: true,
  plays: true,
  live: { spacing: false },
  seeds: false,
  filtersAtSite: ["position"],
  open: ({ route }) =>
    Effect.gen(function* () {
      return instance(yield* Spawner, yield* FileSystem.FileSystem, route);
    }),
};

// A read of the local browser's whole cookie store, as the cookies.txt
// text it was exported to, with `undecrypted` saying why cookies it holds
// were left out, or why it couldn't be read.  `unreadable` carries
// yt-dlp's own words; `locked`, that it is a Chrome-family browser on
// Windows that yt-dlp can't read at all, its cookies under app-bound
// encryption (Chrome 127 and later) or its store held open while it runs,
// and `firefox`, the Firefox profiles yt-dlp would find on this
// computer (`browserProfiles`), which could be read in its place;
// `notFound`, that yt-dlp found no cookies database where it looked
// (cookies.py: "could not find <browser> cookies database"), as where the
// Flatpak's sandbox hides the folder that holds it.
export type BrowserRead =
  | { readonly _tag: "read"; readonly text: string; readonly undecrypted?: string }
  | {
      readonly _tag: "unreadable";
      readonly reason: string;
      readonly locked?: { readonly firefox: ReadonlyArray<BrowserProfile> };
      readonly notFound?: true;
    };

// The local browser's whole cookie store, read through yt-dlp
// (`--cookies-from-browser`), which writes it to a cookies.txt file in
// `scratch` as it exits.  The call names no link, so it makes no
// request: yt-dlp refuses the missing link and exports the store as it
// closes, which a file left behind tells.  `configHome`: the folder yt-dlp
// takes as XDG_CONFIG_HOME, under which it looks for a Chrome-family
// browser and a newer Firefox on Linux, where it isn't the daemon's own,
// as inside the Flatpak.
export const readBrowserCookies = (
  spawner: Spawner["Service"],
  tool: ToolRef,
  browser: { readonly name: string; readonly profile?: string },
  scratch: string,
  configHome?: string,
): Effect.Effect<BrowserRead, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const out = path.join(scratch, "browser-cookies.txt");
    const spec =
      browser.profile === undefined ? browser.name : `${browser.name}:${browser.profile}`;
    const printed: Array<string> = [];
    const ran = yield* Effect.exit(
      runYtdlp(
        spawner,
        {
          tool,
          file: "yt-dlp",
          args: [
            "--ignore-config",
            "--no-plugin-dirs",
            ...UTF8_OUTPUT,
            "--cookies-from-browser",
            spec,
            "--cookies",
            out,
          ],
          cwd: scratch,
          env: {
            ...tool.env,
            ...(configHome === undefined ? {} : { XDG_CONFIG_HOME: configHome }),
          },
        },
        (l) => Effect.sync(() => void printed.push(l)),
      ),
    );
    const text = (() => {
      try {
        return fs.readFileSync(out, "utf8");
      } catch {
        return undefined;
      }
    })();
    const said = ran._tag === "Success" ? ran.value.stderr : [];
    if (text !== undefined) {
      const why = undecrypted(printed, said);
      return { _tag: "read", text, ...(why === undefined ? {} : { undecrypted: why }) } as const;
    }
    const reason =
      said
        .findLast((l) => l.startsWith("ERROR:"))
        ?.slice("ERROR:".length)
        .trim() ??
      (ran._tag === "Success" ? `yt-dlp exited ${String(ran.value.exit)}` : "yt-dlp didn't start");
    if (NOT_FOUND.test(reason)) return { _tag: "unreadable", reason, notFound: true } as const;
    if (!LOCKED.test(reason)) return { _tag: "unreadable", reason } as const;
    const firefox = yield* profilesIn({
      firefox: firefoxRoots(process.platform, process.env, os.homedir()),
    });
    return { _tag: "unreadable", reason, locked: { firefox } } as const;
  });
// Why an export left out cookies yt-dlp couldn't decrypt (cookies.py:
// "Extracted N cookies from chrome (M could not be decrypted)"): the
// system keyring gave no key, which yt-dlp's "no key found" tells (on
// Linux, a core outside the desktop session; on macOS, a Keychain that
// refused), or none could be decrypted.  Undefined when it left out none,
// or a few stray ones beside a key that works.  A keyring that fails
// outright stops yt-dlp before it writes the file.  Sign-ins names the
// notice it raises by these words, so they hold no count, which changes
// from read to read while the cause stays.
const undecrypted = (stdout: ReadonlyArray<string>, stderr: ReadonlyArray<string>) => {
  const counts = stdout
    .map((l) => EXTRACTED.exec(l))
    .findLast((m): m is RegExpExecArray => m !== null);
  if (counts === undefined) return undefined;
  const warnings = stderr
    .filter((l) => l.startsWith("WARNING:"))
    .map((l) => l.slice("WARNING:".length).trim());
  const noKey = warnings.find((w) => w.endsWith(": no key found"));
  if (noKey !== undefined)
    return `some of its cookies could not be decrypted: the system's keyring gave no key for them (${noKey})`;
  if (counts[1] !== "0") return undefined;
  const why = warnings.find((w) => w.startsWith("failed to decrypt cookie"));
  return `none of its cookies could be decrypted${why === undefined ? "" : ` (${why})`}`;
};
const EXTRACTED = /^Extracted (\d+) cookies from \S+ \(\d+ could not be decrypted\)$/;
// yt-dlp's two errors for a Chrome-family browser it can't read on Windows
// (cookies.py): app-bound encryption, and the store held open.
const LOCKED = /^(Failed to decrypt with DPAPI|Could not copy Chrome cookie database)\b/;
const NOT_FOUND = /^could not find \S+ cookies database\b/;

/**
 * The folders yt-dlp looks for Firefox's profiles in on `platform`
 * (cookies.py, `_firefox_browser_dirs`), as a tool of this daemon would
 * see them: by the user folders the spawner passes it, APPDATA and
 * LOCALAPPDATA on Windows, and `home` and XDG_CONFIG_HOME elsewhere.  A
 * Windows variable that isn't set names no folder, as yt-dlp's
 * `%APPDATA%` then finds none; an unset XDG_CONFIG_HOME is `~/.config`.
 * These must match the variables the core's spawner passes a tool
 * (`fixedEnv`).
 */
export const firefoxRoots = (
  platform: NodeJS.Platform,
  env: {
    readonly APPDATA?: string | undefined;
    readonly LOCALAPPDATA?: string | undefined;
    readonly XDG_CONFIG_HOME?: string | undefined;
  },
  home: string,
): ReadonlyArray<string> => {
  if (platform === "win32") {
    const p = path.win32;
    return [
      ...(env.APPDATA === undefined ? [] : [p.join(env.APPDATA, "Mozilla", "Firefox", "Profiles")]),
      ...(env.LOCALAPPDATA === undefined
        ? []
        : [
            p.join(
              env.LOCALAPPDATA,
              "Packages",
              "Mozilla.Firefox_n80bbvh6b1yt2",
              "LocalCache",
              "Roaming",
              "Mozilla",
              "Firefox",
              "Profiles",
            ),
          ]),
    ];
  }
  const p = path.posix;
  if (platform === "darwin")
    return [p.join(home, "Library", "Application Support", "Firefox", "Profiles")];
  const config = env.XDG_CONFIG_HOME ?? p.join(home, ".config");
  return FIREFOX_LINUX.map((f) => p.join(f.under === "home" ? home : config, f.path));
};

/**
 * A folder as yt-dlp finds it on Linux: `path` under the home, under the
 * config folder (XDG_CONFIG_HOME, else `~/.config`), or, under `root`, an
 * absolute path.
 */
export interface LinuxFolder {
  readonly under: "home" | "config" | "root";
  readonly path: string;
}

// Where yt-dlp looks for Firefox's profiles on Linux (cookies.py,
// `_firefox_browser_dirs`), in its order: Firefox 147 and later's, the
// older one, the Flatpak Firefox's two and the snap's.
const FIREFOX_LINUX: ReadonlyArray<LinuxFolder> = [
  { under: "config", path: "mozilla/firefox" },
  { under: "home", path: ".mozilla/firefox" },
  { under: "home", path: ".var/app/org.mozilla.firefox/config/mozilla/firefox" },
  { under: "home", path: ".var/app/org.mozilla.firefox/.mozilla/firefox" },
  { under: "home", path: "snap/firefox/common/.mozilla/firefox" },
];
// Each Chrome-family browser's folder under the config folder on Linux
// (cookies.py, `_get_chromium_based_browser_settings`).
const CHROME_FAMILY_LINUX: { readonly [browser: string]: string } = {
  brave: "BraveSoftware/Brave-Browser",
  chrome: "google-chrome",
  chromium: "chromium",
  edge: "microsoft-edge",
  opera: "opera",
  vivaldi: "vivaldi",
  whale: "naver-whale",
};

/**
 * What yt-dlp reads a browser's sign-ins through on Linux, for the
 * `browser` setting's name (yt-dlp's `BROWSER[+KEYRING]`) and profile: the
 * folders it looks in, any one of which serves (a profile given as a path
 * is the one folder), and whether it takes a Chrome-family browser's key
 * from the Secret Service keyring over D-Bus.  `desktop` is the
 * environment a tool of this daemon gets, whose desktop session yt-dlp
 * picks the keyring by (cookies.py, `_choose_linux_keyring`): KWallet on
 * KDE 4 to 6, none (its built-in key) on KDE 3, LXQt or an unknown
 * desktop, the Secret Service elsewhere.  Undefined for a browser yt-dlp
 * doesn't read on Linux, or one whose key it takes from KWallet, which it
 * reads by running `kwallet-query`, not through a folder or a bus name.
 */
export const linuxBrowserNeeds = (
  browser: { readonly name: string; readonly profile?: string },
  desktop: { readonly [k: string]: string | undefined },
): { readonly folders: ReadonlyArray<LinuxFolder>; readonly keyring: boolean } | undefined => {
  const [name = "", given] = browser.name.split("+");
  const chrome = CHROME_FAMILY_LINUX[name];
  if (name !== "firefox" && chrome === undefined) return undefined;
  const keyring = chrome === undefined ? "none" : (given?.toLowerCase() ?? linuxKeyring(desktop));
  if (keyring.startsWith("kwallet")) return undefined;
  const own = browser.profile === undefined ? undefined : profileFolder(browser.profile);
  if (own === null) return undefined;
  return {
    folders:
      own !== undefined
        ? [own]
        : chrome === undefined
          ? FIREFOX_LINUX
          : [{ under: "config", path: chrome }],
    keyring: keyring === "gnomekeyring",
  };
};
// A profile given as a folder, as yt-dlp expands it (`expand_path`: `~`,
// then variables) and takes it for a path once it holds a `/`; undefined
// for a profile named, which yt-dlp looks for in the browser's own folders;
// null for one no folder can be named for: a relative path, which yt-dlp
// reads against its working folder, the read's empty scratch folder, where
// no share lets it find a profile; or a variable other than the home and
// the config folder, the only ones a tool of this daemon is given that name
// a user's folder.
const profileFolder = (profile: string): LinuxFolder | undefined | null => {
  const m = /^(?:~|\$HOME|\$\{HOME\}|(\$XDG_CONFIG_HOME|\$\{XDG_CONFIG_HOME\}))(?:\/(.*))?$/.exec(
    profile,
  );
  if (m !== null)
    return m[2]?.includes("$") === true
      ? null
      : { under: m[1] === undefined ? "home" : "config", path: m[2] ?? "" };
  if (!profile.includes("/")) return profile.includes("$") ? null : undefined;
  return profile.startsWith("/") && !profile.includes("$")
    ? { under: "root", path: profile }
    : null;
};
// The keyring yt-dlp picks by the desktop session (cookies.py,
// `_get_linux_desktop_environment`), in its names.
const linuxKeyring = (env: { readonly [k: string]: string | undefined }) => {
  const session = env["DESKTOP_SESSION"] ?? "";
  const current = env["XDG_CURRENT_DESKTOP"];
  if (current !== undefined)
    for (const part of current.split(":").map((s) => s.trim())) {
      if (["Unity", "Deepin", "GNOME", "X-Cinnamon", "Pantheon", "XFCE", "UKUI"].includes(part))
        return "gnomekeyring";
      if (part === "KDE") return "kwallet";
      if (part === "LXQt") return "basictext";
    }
  if (["deepin", "mate", "gnome", "ukui", "xubuntu"].includes(session) || session.includes("xfce"))
    return "gnomekeyring";
  if (session === "kde4" || session === "kde-plasma") return "kwallet";
  if (session === "kde") return env["KDE_SESSION_VERSION"] === undefined ? "basictext" : "kwallet";
  if (env["GNOME_DESKTOP_SESSION_ID"] !== undefined) return "gnomekeyring";
  if (env["KDE_FULL_SESSION"] !== undefined)
    return env["KDE_SESSION_VERSION"] === undefined ? "basictext" : "kwallet";
  return "basictext";
};

/**
 * One browser profile yt-dlp could read on this computer, as the `browser`
 * setting names it: `browser`, yt-dlp's id for it; `profile`, what
 * `--cookies-from-browser <browser>:<profile>` takes, a folder name yt-dlp
 * joins to the folders it looks in, or a folder; `label`, the browser's own
 * name for the profile, else its folder's name.  A browser without profiles
 * (Opera, Safari) has neither.
 */
export interface BrowserProfile {
  readonly browser: string;
  readonly profile?: string;
  readonly label?: string;
}

/**
 * Where yt-dlp looks for each browser's cookies (cookies.py): Firefox's
 * profiles under each of `firefox` (`firefoxRoots`), each Chrome-family
 * browser's under its user data folder (`_get_chromium_based_browser_settings`),
 * and Safari's in one of its two files, on macOS alone.
 */
export interface BrowserFolders {
  readonly firefox: ReadonlyArray<string>;
  readonly chromium: ReadonlyArray<{ readonly browser: string; readonly folder: string }>;
  readonly safari: ReadonlyArray<string>;
}

/**
 * The folders yt-dlp looks in on `platform` for every browser it reads
 * (`BrowserFolders`), under the same user folders as `firefoxRoots`:
 * LOCALAPPDATA, and Opera's APPDATA, on Windows, where a variable that
 * isn't set names no folder; Application Support on macOS; XDG_CONFIG_HOME,
 * else `~/.config`, elsewhere.
 */
export const browserFolders = (
  platform: NodeJS.Platform,
  env: {
    readonly APPDATA?: string | undefined;
    readonly LOCALAPPDATA?: string | undefined;
    readonly XDG_CONFIG_HOME?: string | undefined;
  },
  home: string,
): BrowserFolders => {
  const p = platform === "win32" ? path.win32 : path.posix;
  const under = (root: string | undefined, folders: { readonly [browser: string]: string }) =>
    root === undefined
      ? []
      : Object.entries(folders).map(([browser, f]) => ({ browser, folder: p.join(root, f) }));
  const chromium =
    platform === "win32"
      ? [
          ...under(env.LOCALAPPDATA, {
            brave: "BraveSoftware\\Brave-Browser\\User Data",
            chrome: "Google\\Chrome\\User Data",
            chromium: "Chromium\\User Data",
            edge: "Microsoft\\Edge\\User Data",
            vivaldi: "Vivaldi\\User Data",
            whale: "Naver\\Naver Whale\\User Data",
          }),
          ...under(env.APPDATA, { opera: "Opera Software\\Opera Stable" }),
        ]
      : platform === "darwin"
        ? under(p.join(home, "Library", "Application Support"), {
            brave: "BraveSoftware/Brave-Browser",
            chrome: "Google/Chrome",
            chromium: "Chromium",
            edge: "Microsoft Edge",
            opera: "com.operasoftware.Opera",
            vivaldi: "Vivaldi",
            whale: "Naver/Whale",
          })
        : under(env.XDG_CONFIG_HOME ?? p.join(home, ".config"), {
            brave: "BraveSoftware/Brave-Browser",
            chrome: "google-chrome",
            chromium: "chromium",
            edge: "microsoft-edge",
            opera: "opera",
            vivaldi: "vivaldi",
            whale: "naver-whale",
          });
  return {
    firefox: firefoxRoots(platform, env, home),
    chromium,
    safari:
      platform === "darwin"
        ? [
            p.join(home, "Library", "Cookies", "Cookies.binarycookies"),
            p.join(
              home,
              "Library",
              "Containers",
              "com.apple.Safari",
              "Data",
              "Library",
              "Cookies",
              "Cookies.binarycookies",
            ),
          ]
        : [],
  };
};

/**
 * Every browser profile on this computer yt-dlp would find a cookies
 * database for (`BrowserProfile`), by browser, as the daemon's own
 * environment places them (`browserFolders`).  It reads folders and two
 * files alone, never a cookie, and runs no tool.
 */
export const browserProfiles = (
  platform: NodeJS.Platform,
  env: {
    readonly APPDATA?: string | undefined;
    readonly LOCALAPPDATA?: string | undefined;
    readonly XDG_CONFIG_HOME?: string | undefined;
  },
  home: string,
): Effect.Effect<ReadonlyArray<BrowserProfile>, never, FileSystem.FileSystem> =>
  profilesIn(browserFolders(platform, env, home));

/**
 * The profiles in `folders` yt-dlp would find a cookies database for, by
 * browser id, each browser's in its folders' order:
 * - Firefox's: a `cookies.sqlite` in a root, a folder of it or a folder of
 *   its `Profiles` (`_firefox_cookie_dbs`, whose glob skips names starting
 *   with a dot); the profile is the folder's name when it is a root's own
 *   folder, the first root's where two roots hold one of that name, as
 *   yt-dlp joins a name to each root, else the folder itself.  Its label is
 *   the `Name=` that a `profiles.ini`, in a root or the folder above one,
 *   gives the profile's `Path=`.
 * - A Chrome-family browser's: a folder of its user data folder holding
 *   `Cookies` or `Network/Cookies`, where Chromium keeps it, among those
 *   its `Local State` lists (`profile.info_cache`), every one where it
 *   lists none, labelled by that list's `name` alone, which the browser
 *   shows as the profile's name; its other fields name the account.
 *   Opera, which has no profiles, is listed once where its folder or a
 *   folder of it holds one.
 * - Safari's, once, where one of its files is.
 * Two of a browser's profiles that would share a label each add their
 * profile to it, such as "Person 1 (Profile 2)", so a pick tells them apart.
 * A folder or file that can't be read holds none, and a root that doesn't
 * answer within `ROOT_WAIT`, such as a redirected folder on a share that is
 * offline, is passed over: the search goes on past either.  A root whose
 * search is still in flight, even one an earlier search passed over, is not
 * searched again: a search of it waits on that one's answer, from the file
 * system of the search that began it.
 */
export const profilesIn = (
  folders: Partial<BrowserFolders>,
): Effect.Effect<ReadonlyArray<BrowserProfile>, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const exists = (p: string) => Effect.orElseSucceed(files.exists(p), () => false);
    const text = (p: string) =>
      Effect.orElseSucceed(files.readFileString(p), (): string | undefined => undefined);
    const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
    const folderNames = (dir: string) =>
      files.readDirectory(dir).pipe(
        Effect.map((names) => names.filter((n) => !n.startsWith(".")).toSorted(byName)),
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      );

    // A Firefox root's profiles, each with its folder, labelled once every
    // root's `profiles.ini` is read (`firefoxNames`).
    const firefoxIn = (root: string) =>
      Effect.gen(function* () {
        const found: Array<{ readonly profile: string; readonly folder: string }> = [];
        if (yield* exists(path.join(root, "cookies.sqlite")))
          found.push({ profile: root, folder: root });
        for (const n of yield* folderNames(root))
          if (yield* exists(path.join(root, n, "cookies.sqlite")))
            found.push({ profile: n, folder: path.join(root, n) });
        const profiles = path.join(root, "Profiles");
        for (const n of yield* folderNames(profiles)) {
          const dir = path.join(profiles, n);
          if (yield* exists(path.join(dir, "cookies.sqlite")))
            found.push({ profile: dir, folder: dir });
        }
        return { found, named: yield* firefoxNames(root) };
      });
    // Each profile's name in a `profiles.ini` in `root` or above it, by its
    // folder, compared whatever the case.
    const firefoxNames = (root: string) =>
      Effect.gen(function* () {
        const named = new Map<string, string>();
        for (const dir of [root, path.dirname(root)]) {
          const ini = yield* text(path.join(dir, "profiles.ini"));
          if (ini === undefined) continue;
          for (const section of ini.split(/^\s*\[/m)) {
            const field = (k: string) =>
              new RegExp(`^\\s*${k}\\s*=(.*)$`, "m").exec(section)?.[1]?.trim();
            const name = field("Name");
            const at = field("Path");
            if (name === undefined || name === "" || at === undefined || at === "") continue;
            const folder = field("IsRelative") === "0" ? at : path.join(dir, at);
            named.set(path.resolve(folder).toLowerCase(), name);
          }
        }
        return named;
      });
    const holdsChromium = (dir: string) =>
      Effect.gen(function* () {
        return (
          (yield* exists(path.join(dir, "Cookies"))) ||
          (yield* exists(path.join(dir, "Network", "Cookies")))
        );
      });
    // A Chrome-family browser's profiles in its user data folder.
    const chromiumIn = (browser: string, folder: string) =>
      Effect.gen(function* () {
        const names = yield* folderNames(folder);
        if (browser === "opera") {
          let holds = yield* holdsChromium(folder);
          for (const n of names) if (!holds) holds = yield* holdsChromium(path.join(folder, n));
          return holds ? [{ browser }] : [];
        }
        const listed = profileNames(yield* text(path.join(folder, "Local State")));
        const found: Array<BrowserProfile> = [];
        for (const n of names)
          if (
            (listed === undefined || listed.has(n)) &&
            (yield* holdsChromium(path.join(folder, n)))
          )
            found.push({ browser, profile: n, label: listed?.get(n) || n });
        return found;
      });
    const safariIn = (file: string) =>
      Effect.map(exists(file), (has): ReadonlyArray<BrowserProfile> =>
        has ? [{ browser: "safari" }] : [],
      );

    const all: Array<BrowserProfile> = [];
    const named = new Map<string, string>();
    const firefox: Array<{ readonly profile: string; readonly folder: string }> = [];
    for (const root of folders.firefox ?? []) {
      const r = yield* answered(`firefox\0${root}`, firefoxIn(root), {
        found: [],
        named: new Map<string, string>(),
      });
      firefox.push(...r.found);
      for (const [k, v] of r.named) if (!named.has(k)) named.set(k, v);
    }
    for (const { profile, folder } of firefox)
      all.push({
        browser: "firefox",
        profile,
        label: named.get(path.resolve(folder).toLowerCase()) ?? path.basename(folder),
      });
    for (const { browser, folder } of folders.chromium ?? [])
      all.push(...(yield* answered(`${browser}\0${folder}`, chromiumIn(browser, folder), [])));
    for (const file of folders.safari ?? [])
      all.push(...(yield* answered(`safari\0${file}`, safariIn(file), [])));
    // One of each: a Firefox folder name two roots hold, or Safari's two files.
    const seen = new Set<string>();
    const each = all.filter((p) => {
      const key = `${p.browser}\0${p.profile ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // A label two of a browser's profiles share names its folder too.
    const labels = new Map<string, number>();
    for (const p of each) {
      const key = `${p.browser}\0${p.label ?? ""}`;
      labels.set(key, (labels.get(key) ?? 0) + 1);
    }
    return each
      .map((p) =>
        p.label !== undefined && labels.get(`${p.browser}\0${p.label}`)! > 1
          ? { ...p, label: `${p.label} (${p.profile ?? ""})` }
          : p,
      )
      .toSorted((a, b) => (a.browser < b.browser ? -1 : a.browser > b.browser ? 1 : 0));
  });

// A Chrome-family browser's profiles by folder, with the name it shows for
// each, from its `Local State` (`profile.info_cache`); undefined where it
// lists none.  Only `name` is read: `user_name` and `gaia_name` are the
// signed-in account's.
const profileNames = (localState: string | undefined) => {
  if (localState === undefined) return undefined;
  try {
    const cache = (JSON.parse(localState) as { profile?: { info_cache?: unknown } }).profile
      ?.info_cache;
    if (typeof cache !== "object" || cache === null) return undefined;
    const names = new Map<string, string>();
    for (const [folder, info] of Object.entries(cache)) {
      const name = (info as { name?: unknown } | null)?.name;
      names.set(folder, typeof name === "string" ? name : "");
    }
    return names.size === 0 ? undefined : names;
  } catch {
    return undefined;
  }
};

// One root's search, by `key`: run once at a time, and passed over, as
// finding `none`, once it takes longer than `ROOT_WAIT` or dies.
const answered = <A>(
  key: string,
  search: Effect.Effect<A, never, FileSystem.FileSystem>,
  none: A,
): Effect.Effect<A, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    let answer = searching.get(key) as Deferred.Deferred<A> | undefined;
    if (answer === undefined) {
      const own = Deferred.makeUnsafe<A>();
      searching.set(key, own as Deferred.Deferred<unknown>);
      answer = own;
      yield* search.pipe(
        Effect.exit,
        // Forgotten before it answers, so a search its answer wakes searches
        // afresh.
        Effect.ensuring(
          Effect.sync(() => {
            if (searching.get(key) === own) searching.delete(key);
          }),
        ),
        // A search that dies holds none, as a folder that can't be read.
        Effect.flatMap((e) => Deferred.succeed(own, Exit.isSuccess(e) ? e.value : none)),
        Effect.forkDetach,
      );
    }
    const found = yield* Effect.timeoutOption(Deferred.await(answer), ROOT_WAIT);
    return found._tag === "Some" ? found.value : none;
  });
// How long one root may take to answer.
const ROOT_WAIT = Duration.seconds(5);
// Each root's search still in flight, which a search of it started meanwhile
// waits on rather than search it again: a file call under a root that doesn't
// answer goes on after the search passes it over, holding one of the
// daemon's few file threads (shared with `dns.lookup` and the other file calls)
// until the root answers, so a second search would hold another.
const searching = new Map<string, Deferred.Deferred<unknown>>();
