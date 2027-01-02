// A downloader.  Each call is an effect that succeeds with its outcome or
// fails with an error, and reports what happens on the way through the
// report it is given, whose type allows only that call's reports.
// Interrupting the effect stops the call (ARCHITECTURE.md, Engines,
// "Engines own no task's state").

import { Effect, type FileSystem, type Scope, type Stream } from "effect";
import type { Holds } from "./hold.ts";
import type { Asked } from "./sameFile.ts";
import type { Used } from "./share.ts";
import { languageNow, languageTag, partId } from "./media.ts";
import type {
  Coded,
  Declared,
  DownloaderError,
  Entry,
  Fetched,
  Identity,
  Json,
  ListHeader,
  Pick,
  Probed,
  Range,
  Route,
  Run,
  SpawnError,
  Spawner,
  ThumbnailPick,
  Walk,
} from "./values.ts";

// Each report returns once the core has taken it, so a fast listing waits
// for the database (back-pressure); `progress` only replaces the latest value.
export interface Report {
  readonly progress: (p: Progress) => Effect.Effect<void>;
  readonly notice: (n: Coded) => Effect.Effect<void>;
}
export interface Progress {
  readonly done?: number;
  readonly total?: number;
  readonly unit?: "bytes" | "entries" | "seconds" | "percent";
  readonly rate?: number;
  // `total` is, in part, the engine's own estimate, such as yt-dlp's from
  // the fragments so far or from a bitrate, which moves as the download
  // runs, rather than a size the site gave.
  readonly estimated?: true;
  // On a fetch of one whole file: the bytes its site itself said the file has,
  // in an answer to this very fetch of which some bytes came.  Never what the
  // offer said, as `total` may be, so a page that came in the file's place
  // never passes for it; absent where the site gave no size.
  readonly served?: number;
}
export interface DownloaderReport extends Report {
  readonly strategy: (s: string) => Effect.Effect<void>; // such as yt-dlp's player client
  // On a fetch: what its tool used of `Run.rate`, once a second while data
  // comes, from a tool that follows it as it changes (share.ts).  Absent where
  // nobody asks.
  readonly used?: (u: Used) => Effect.Effect<void>;
  // On a fetch: the site answered the tool's own request for the rest of a
  // file with the whole of it, so what was kept is gone and the file is begun
  // again, unasked: `another`, since it changed there, or `cannot`, as
  // `Continues`.  Said before the first of its new bytes are.  Absent where
  // nobody asks.
  readonly beganAgain?: (why: "another" | "cannot") => Effect.Effect<void>;
}
export interface ProbeReport extends DownloaderReport {
  // A probe given a walk on a link that is a list reports it here: `list`
  // once, before any row, then its rows in the order listed, in batches.
  // The core answers each batch whether to go on, since it knows how many
  // the walk keeps and the entries the add decided, none of which the
  // engine sees.  `enough` stops the listing: the probe returns at once.
  // A probe that returns after answering `more` to its last batch listed
  // the list to its end.  `last` says no row follows the batch, as when
  // its tool has already ended, so an `enough` to it stops nothing and the
  // list is listed to its end all the same.  Left out, the core takes an
  // `enough` to the batch as a stop, so the list just counts no end.
  //
  // `cursor` names the batch's last row (its position and the site's own
  // identity for it), so a later call given it as `walk.cursor` lists on
  // right after that row; the core keeps the latest with the batch.  Rows
  // a call lists again after it fell back to the top come again, and the
  // core passes over them.
  readonly list: (h: ListHeader) => Effect.Effect<void>;
  readonly entries: (
    es: ReadonlyArray<Entry>,
    cursor: Json,
    last?: boolean,
  ) => Effect.Effect<"more" | "enough">;
  // At least `n` requests have gone out in this call: a running total the
  // adapter raises as its tool's output shows them, a lower bound where it
  // shows only some.  `reached`, in a listing: the furthest position from
  // the list's top its tool has gone, counting rows it holds for a later
  // batch and those it passed to start where it starts, as after a cursor.
  // Sites stops a probe whose total outgrows its rows, or that is silent
  // too long, which no adapter needs to know (`requestCount`; sites.ts, "A
  // probe's ceilings").  Silence is a stretch with no report of any kind
  // from this call, the time the core takes to take one, a site-proof
  // ask's included, and the waits `waiting` announced left out.
  readonly requests: (n: number, reached?: number) => Effect.Effect<void>;
  // The tool says it waits `ms` before going on, as a site's rate limit
  // asks it to, at most: none of that wait is silence.
  readonly waiting: (ms: number) => Effect.Effect<void>;
}
export interface SeedReport extends DownloaderReport {
  // What the seed step has uploaded in this call; the core ends seeding at
  // the limit, counting from the task's current epoch.
  readonly uploaded: (bytes: number) => Effect.Effect<void>;
}

export type Probe =
  | {
      readonly _tag: "probed";
      readonly probed: Probed;
      readonly appliedAtSite: ReadonlyArray<number>; // indexes into the walk's filters
      readonly since?: Json; // for this list's next listing
    }
  // The site says the list is unchanged since `walk.since`; Sites replays
  // the entries it last listed.
  | { readonly _tag: "unchanged"; readonly since?: Json };

/**
 * What `Instance.continues` answers.  `another`: the link serves another file,
 * or another version of it.  `cannot`: the site can't start in the middle or
 * gives nothing to tell by.  `unnoted`: the downloader has no notes of what is
 * kept, and `mixed`: that is of two versions itself; so no link can go on.
 */
export type Continues = "yes" | "another" | "cannot" | "unnoted" | "mixed";

// One warm instance per identity and route, held in a scoped layer while
// tasks need it (ARCHITECTURE.md, Engines, "Engines own no task's state").
// A downloader that runs a process per call has a trivial one.
export interface Instance {
  readonly probe: (a: {
    readonly link: string;
    // Present: list the link's entries through `report` if the link is a
    // list, and return the list's offer (`offer.list` set).  Absent: the
    // link's item only, as when Sites took the item of a link naming both.
    readonly walk?: Walk;
    // The id at its site of one item inside what the link answers, such as
    // one video of a post, which the probe answers alone; then `walk` is
    // absent.  A list without it is `gone`, naming what it held; a link
    // that answers one item answers it whatever its id, since a site may id
    // it otherwise, as Reddit's video post by its `v.redd.it` id.
    readonly own?: string;
    // The item is looked up to be played now, not downloaded: a live stream
    // answers with its live offer (`Offer.live` "live"), its formats the
    // site's moving playlists, where any other probe of it fails
    // `live_not_supported_yet`.  `fetch` of that offer's data fails the
    // same, running nothing, until live recording is built.
    readonly watching?: true;
    // A link a person gave, not a list's entry: where its site refused it,
    // the downloader may ask the site once more, for why.
    readonly given?: true;
    // The offer is to name the size of a file the link leads straight to, where
    // its site says it: the downloader asks the site itself if its tool didn't.
    readonly sized?: true;
    readonly run: Run;
    readonly report: ProbeReport;
  }) => Effect.Effect<Probe, DownloaderError, Scope.Scope>;
  // Each pick lands as its own file in `folder`; a subtitle track or a
  // thumbnail fails alone in a call of its own, which is how the core runs
  // them, so an extra's failure is never the media's.
  // A whole file a stopped call left is gone on from only while the site
  // still serves that very file, and starts over where it doesn't, or gives
  // nothing to tell by (`sameFile.ts`).
  readonly fetch: (a: {
    readonly data: Json; // from its own probe
    readonly picks: ReadonlyArray<Pick | ThumbnailPick>;
    readonly folder: string;
    // Only this stretch where the downloader can take it; each part's file
    // says where it starts (`Fetched.starts`); one that took none is whole.
    readonly range?: Range;
    // Begin again, whatever the folder holds of these picks: that is deleted
    // first, and progress counts none of it.  Given until the first new bytes,
    // since each such fetch deletes what the one before it got; asked only of a
    // downloader that has `continues`.
    readonly fresh?: true;
    // Keeps, in `folder`, a file whose length says nothing of what is there.
    // Absent where nothing may be held, as for an extra.
    readonly holds?: Holds;
    readonly run: Run;
    // A live recording ends when this completes (End recording, or its end
    // passing) and the fetch returns what it recorded.  A fetch called
    // already ended returns what its folder says was recorded, which is how
    // a recording paused at its end still delivers.
    readonly ending: Effect.Effect<void>;
    readonly report: DownloaderReport;
  }) => Effect.Effect<ReadonlyArray<Fetched>, DownloaderError, Scope.Scope>;
  // Whether the link behind `data` continues what `folder` holds of these
  // picks: the same file, `another`, or one its site `cannot` continue.  `yes`
  // where the folder holds nothing of them.  It may note what the site said
  // beside the files.  A downloader without it never fails `start_over`, and
  // begins again by itself where it can't go on.
  readonly continues?: (a: {
    readonly data: Json; // from its own probe
    readonly picks: ReadonlyArray<Pick | ThumbnailPick>;
    readonly folder: string;
    // Not the link the files came from, so it may lead to another: `yes` only
    // where the site let the two be compared.
    readonly newLink: boolean;
    readonly holds?: Holds; // as `fetch`'s
    readonly run: Run;
  }) => Effect.Effect<Continues, DownloaderError, Scope.Scope>;
  // Only for a downloader that can show an item as it plays: what a player
  // needs of each picked format, so Sites can serve it without a file
  // (ARCHITECTURE.md, Site pages, "Playback").  A downloader without it, or
  // for a format it can't index, fails with a `downloader` class of
  // `nothing`, and the item is only downloaded.
  readonly play?: (a: {
    readonly data: Json; // from its own probe
    readonly picks: ReadonlyArray<Pick>;
    readonly run: Run;
  }) => Effect.Effect<ReadonlyArray<Playable>, DownloaderError, Scope.Scope>;
  // Only when `seeds`: runs until interrupted.
  readonly seed?: (a: {
    readonly data: Json;
    readonly picks: ReadonlyArray<Pick>;
    readonly folder: string;
    readonly port: number; // the incoming port
    readonly run: Run;
    readonly report: SeedReport;
  }) => Effect.Effect<never, DownloaderError, Scope.Scope>;
}

// What every picked format has as a player plays it.
interface PlayableCommon {
  readonly format: string;
  readonly parts: ReadonlyArray<string>;
  readonly mime: string; // `video/mp4`, `audio/webm`
  readonly codecs: string; // RFC 6381, as `avc1.640028` or `opus`
  readonly bandwidth: number; // bits/s
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly language?: string;
  readonly duration: number; // seconds
}

// One picked format as a player plays it: a single file the player reads by
// ranges, or a list of segments the site serves as HLS.
export type Playable = PlayableFile | PlayableList;

// A single file, with the index that tells where its pieces are.
export interface PlayableFile extends PlayableCommon {
  readonly _tag: "file";
  readonly size: number; // bytes of the whole file
  readonly index: PlayIndex;
  // The file's bytes `from` to `to`, both included and up to the file's
  // end, as one stream of exactly those bytes: a site's answer that ends
  // short fails as a dropped connection does.  The engine keeps the site's transport rules on
  // the run's own route and identity: its request size, its headers and the
  // wait before an item the site serves later.  It fails with a `reprobe`
  // class when the site refuses the URL as expired, so Sites probes again.
  readonly read: (r: {
    readonly from: number;
    readonly to: number;
  }) => Stream.Stream<Uint8Array, DownloaderError>;
}

// A format the site serves as an HLS media playlist, live or not.  The core
// rewrites the playlist to its own paths and has `fetch` serve each URI the
// playlist names, so the engine keeps the site's transport rules (route,
// identity, headers) and the core knows nothing of the site's URLs.
export interface PlayableList extends PlayableCommon {
  readonly _tag: "list";
  // The playlist as the site serves it now, every URI in it absolute
  // (segment lines, and the `URI="…"` of `#EXT-X-MAP` and `#EXT-X-KEY`).
  // Each call reads it again, since a live playlist moves.  Fails as `read`
  // does, with the `reprobe` class when the site refuses it as expired.
  readonly playlist: Effect.Effect<string, DownloaderError>;
  // The bytes of one URI the playlist named, or of its bytes `from` to `to`
  // (both included) when a range is given, as one stream of exactly those
  // bytes, failing as `PlayableFile.read` does, a refusal as expired with
  // the `reprobe` class.
  readonly fetch: (r: {
    readonly uri: string;
    readonly from?: number;
    readonly to?: number;
  }) => Stream.Stream<Uint8Array, DownloaderError>;
}
// Where a file's pieces are: its first `init` bytes (the header every
// piece needs) and its entries one after another, each a fragment of the
// file for `duration` seconds from `time`; or none, a file played as it
// is (the muxed floor).
export type PlayIndex =
  | {
      readonly _tag: "pieces";
      readonly init: number;
      readonly entries: ReadonlyArray<{
        readonly start: number;
        readonly size: number;
        readonly time: number;
        readonly duration: number;
      }>;
    }
  | { readonly _tag: "whole" };

/**
 * One file a stopped fetch left in the work folder.  `whole`: a later fetch
 * takes it as finished: it grows no more.
 * `partial`: it goes on from its length.  `piece`: one piece of a partial
 * file, whole or not, yet to be joined to it.  `note`: a small text of the
 * downloader's own, which counts by what it says.  What a downloader writes
 * for itself is named `.json`, `.ytdl` or `.etag`, by which the core tells it
 * from a download (`isDownloaded`, core/src/partials.ts).
 */
export interface Left {
  readonly file: string;
  readonly state: "whole" | "partial" | "piece" | "note";
  // The name a finished file had until it was, where it holds the same bytes
  // for good: one a fixup may have rewritten has none, since no fetch can go
  // on from it.
  readonly unfinished?: string;
  // The downloader's own note, a file of its own, that must say how far the
  // partial file goes.
  readonly beside?: {
    readonly file: string;
    // Whether the note, saying `text`, is right of the partial file as it is
    // now, by the names in the folder and those `seen` there earlier in the
    // same run.  False when that can't be told, as in the middle of a join.
    readonly agrees: (text: string, seen: ReadonlySet<string>) => boolean;
    // Whether it is right only if the partial file is longer later in the
    // same run even when the run was stopped, not only when it failed.
    readonly onceLonger: boolean;
    // Whether the downloader has since begun what follows what `text` counts,
    // which it does only once the partial file holds all of that: then it is
    // right at once.  `first`: the names in the folder when the run began.
    readonly passed: (text: string, first: ReadonlySet<string>) => boolean;
  };
}
/** What a fetch would go on from or trust, by the names in its folder. */
export type Leaves = (names: ReadonlyArray<string>) => ReadonlyArray<Left>;

export interface Downloader extends Declared {
  // What a fetch of these picks leaves in its work folder that a later one
  // would go on from or trust, its own notes included.  The core flushes
  // those files and cuts them back after a power cut
  // (`core/src/partials.ts`), so an engine never has to doubt a length.
  readonly leaves: (a: {
    readonly data: Json;
    readonly picks: ReadonlyArray<Pick | ThumbnailPick>;
    readonly connections: number; // the pieces of a file fetched at once
  }) => Leaves;
  // An instance writes files only through FileSystem, inside the folders it is given.
  readonly open: (key: {
    readonly identity: Identity;
    readonly route: Route;
  }) => Effect.Effect<Instance, SpawnError, Scope.Scope | Spawner | FileSystem.FileSystem>;
}

// A probe call's running total for `ProbeReport.requests`: `one` reports
// one more request the tool's output showed, `again` one that reads what
// this call has read already, which raises no total; `reach` notes how far its
// listing has gone, which every later report carries; `wait` passes on a
// wait the tool announced (`ProbeReport.waiting`).
export const requestCount = (report: ProbeReport) => {
  let n = 0;
  let reached: number | undefined;
  return {
    one: Effect.suspend(() => report.requests(++n, reached)),
    again: Effect.suspend(() => report.requests(n, reached)),
    wait: (ms: number) => report.waiting(ms),
    reach: (position: number) => {
      reached = Math.max(reached ?? 0, position);
    },
  };
};
export type RequestCount = ReturnType<typeof requestCount>;

// A subtitle track's part id, which every downloader builds the same way:
// `subtitle:<language>`, with BCP 47 private-use subtags that tell apart
// tracks of one language: `auto` for one made by speech recognition, `mt`
// for a machine translation, then the site's own name for a further track
// (`subtitle:en`, `subtitle:en-x-auto`, `subtitle:fr-x-auto-mt`,
// `subtitle:en-x-sdh`).  The part's `language` stays the bare tag.
export const subtitlePartId = (t: {
  readonly language?: string;
  readonly automatic: boolean;
  readonly translated?: boolean;
  readonly variant?: string;
}): string => {
  const variant = (t.variant ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .flatMap((w) => w.match(/.{1,8}/g) ?? []);
  const own = [
    ...(t.automatic ? ["auto"] : []),
    ...(t.translated === true ? ["mt"] : []),
    ...variant,
  ];
  const language = languageTag(t.language);
  return partId("subtitle", {
    language: own.length === 0 ? language : `${language}-x-${own.join("-")}`,
  });
};
// A subtitle part id's language, who made it and whether it is a machine
// translation, as `subtitlePartId` builds them: undefined for an id that
// isn't a subtitle track's.
export const subtitleOfPartId = (
  id: string,
):
  | { readonly language: string; readonly automatic: boolean; readonly translated: boolean }
  | undefined => {
  const m = /^subtitle:(.+?)(?:-x-(.+))?$/.exec(id);
  if (m === null) return undefined;
  const own = (m[2] ?? "").split("-");
  return {
    language: languageNow(m[1]!),
    automatic: own.includes("auto"),
    translated: own.includes("mt"),
  };
};

/** A file a link leads straight to, as a fetch of its one format would get it. */
export interface StraightFile {
  readonly format: string;
  readonly from: Asked;
  readonly as: string; // the name its downloader gives it, fetched
}
/** What a downloader knows of such files, for another to fetch them in its place. */
export interface StraightFiles {
  // The file `picks` ask for, where that is one and its site is told nothing of
  // a person; undefined for anything else.
  readonly of: (
    data: Json,
    picks: ReadonlyArray<Pick | ThumbnailPick>,
    run: Run,
  ) => StraightFile | undefined;
  // Whether the link a person gave led to the file, which is begun again on
  // their word alone where its site has another or can't go on with it.
  readonly isOwn: (data: Json) => boolean;
  // What its site's refusal with this status is, as a fetch ends with it.
  readonly refusedWith: (status: number) => DownloaderError;
  // The certificate authorities its tool trusts, a PEM file; undefined where it
  // trusts the system's.
  readonly authorities: (run: Run) => string | undefined;
}
