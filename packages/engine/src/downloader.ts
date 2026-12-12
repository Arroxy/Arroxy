// A downloader.  Each call is an effect that succeeds with its outcome or
// fails with an error, and reports what happens on the way through the
// report it is given, whose type allows only that call's reports.
// Interrupting the effect stops the call (ARCHITECTURE.md, Engines,
// "Engines own no task's state").

import { Effect, type FileSystem, type Scope } from "effect";
import { languageTag, partId } from "./media.ts";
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
}
export interface DownloaderReport extends Report {
  readonly strategy: (s: string) => Effect.Effect<void>; // such as yt-dlp's player client
}
export interface ProbeReport extends DownloaderReport {
  // A probe given a walk on a link that is a list reports it here: `list`
  // once, before any row, then its rows in the order listed, in batches.
  // The core answers each batch whether to go on, since it knows how many
  // the walk keeps and the entries the add decided, none of which the
  // engine sees.  `enough` stops the listing: the probe returns at once.
  // A probe that returns after answering `more` to its last batch listed
  // the list to its end.
  //
  // `cursor` names the batch's last row (its position and the site's own
  // identity for it), so a later call given it as `walk.cursor` lists on
  // right after that row; the core keeps the latest with the batch.  Rows
  // a call lists again after it fell back to the top come again, and the
  // core passes over them.
  readonly list: (h: ListHeader) => Effect.Effect<void>;
  readonly entries: (es: ReadonlyArray<Entry>, cursor: Json) => Effect.Effect<"more" | "enough">;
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
    readonly run: Run;
    readonly report: ProbeReport;
  }) => Effect.Effect<Probe, DownloaderError, Scope.Scope>;
  // Each pick lands as its own file in `folder`; a subtitle track or a
  // thumbnail fails alone in a call of its own, which is how the core runs
  // them, so an extra's failure is never the media's.
  readonly fetch: (a: {
    readonly data: Json; // from its own probe
    readonly picks: ReadonlyArray<Pick | ThumbnailPick>;
    readonly folder: string;
    // Only this stretch where the downloader can take it; each part's file
    // says where it starts (`Fetched.starts`); one that took none is whole.
    readonly range?: Range;
    readonly run: Run;
    // A live recording ends when this completes (End recording, or its end
    // passing) and the fetch returns what it recorded.  A fetch called
    // already ended returns what its folder says was recorded, which is how
    // a recording paused at its end still delivers.
    readonly ending: Effect.Effect<void>;
    readonly report: DownloaderReport;
  }) => Effect.Effect<ReadonlyArray<Fetched>, DownloaderError, Scope.Scope>;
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

export interface Downloader extends Declared {
  // An instance writes files only through FileSystem, inside the folders it is given.
  readonly open: (key: {
    readonly identity: Identity;
    readonly route: Route;
  }) => Effect.Effect<Instance, SpawnError, Scope.Scope | Spawner | FileSystem.FileSystem>;
}

// A probe call's running total for `ProbeReport.requests`: `one` reports
// one more request the tool's output showed; `reach` notes how far its
// listing has gone, which every later report carries; `wait` passes on a
// wait the tool announced (`ProbeReport.waiting`).
export const requestCount = (report: ProbeReport) => {
  let n = 0;
  let reached: number | undefined;
  return {
    one: Effect.suspend(() => report.requests(++n, reached)),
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
  return { language: m[1]!, automatic: own.includes("auto"), translated: own.includes("mt") };
};
