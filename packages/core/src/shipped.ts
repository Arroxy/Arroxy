// Arroxy's shipped values, the bottom layer of every merge
// (ARCHITECTURE.md, Choices, profiles and settings, "Each of six layers"):
// General's, and each library type's own kind, levels and their names,
// list extras and folder over them (ARCHITECTURE.md, Library types).  Also
// the sample offer per type that `plan` previews when a link has no offer
// yet.  Data only: folders ship as places and the home folders come from
// the caller, so nothing here reads the OS.

import type { OffParts } from "@arroxy/contract/areas";
import { BUILT_IN_PREFIX, type Place, parsePlace } from "@arroxy/contract/base";
import type {
  catalogFields,
  filterFields,
  LibraryType as LibraryTypeSchema,
  NameLevel,
} from "@arroxy/contract/values";
import type { Format, ListKind, Offer, Part } from "@arroxy/engine/values";

export type LibraryType = typeof LibraryTypeSchema.strict.Type;
type Obj = { readonly [key: string]: unknown };

/**
 * The profile a new device starts on, and the one a device moves to when
 * its own is hidden or removed.
 */
export const STARTING_PROFILE = `${BUILT_IN_PREFIX}1080p`;

/**
 * Whether music and podcasts come as sound for a person who never chose what
 * their links get: the one value that decides it for new installs.  One who
 * updates or comes from old Arroxy is asked instead (settings.ts,
 * `offerLines`).
 */
const SOUND_BY_ITSELF = true;
/** The lines that pick a link's profile by themselves, as Arroxy ships them. */
export const shippedLines = {
  music_profile: { profile: `${BUILT_IN_PREFIX}audio`, on: SOUND_BY_ITSELF },
  podcasts_profile: { profile: `${BUILT_IN_PREFIX}audio`, on: SOUND_BY_ITSELF },
  pictures_profile: { profile: `${BUILT_IN_PREFIX}images`, on: true },
  sound_profile: { profile: `${BUILT_IN_PREFIX}audio`, on: true },
} as const;

// The OS's folders by role, as Host reads them (the XDG user folders on
// Linux): the places a folder choice names.  Absolute paths on the
// core's machine.
export type Homes = { readonly [K in Place]: string };

/**
 * A valid folder choice's value (ARCHITECTURE.md, Choices, profiles and
 * settings, "A folder choice names a place or a path") as a path on this
 * computer: a place (`videos`, `videos/Channels`) under its folder here,
 * `~` and `~/…` under the core user's `home`, a path as it is, but a root
 * with no drive on a Windows home's drive.  The folders under a base join
 * it in the base's own form, `\` for one written with `\` alone (a drive,
 * a share) and `/` otherwise, whichever OS plans it.
 */
export const folderAt = (
  folder: string,
  here: { readonly homes: Homes; readonly home: string },
): string => {
  const place = parsePlace(folder);
  if (place !== undefined) return joinUnder(here.homes[place.place], place.under);
  // `~\` too, which `Path` takes as a Windows user types it.
  if (folder === "~" || /^~[\\/]/.test(folder)) {
    return joinUnder(here.home, folder.slice(2).split(/[\\/]/));
  }
  // A root with no drive (`/tmp/x`, `\tmp\x`) is on the home's drive when
  // that is a Windows one, not on the drive of the core's working folder,
  // which no one sees.  A share (`\\nas\x`) has its own.
  const drive = /^[A-Za-z]:/.exec(here.home)?.[0];
  if (drive !== undefined && /^[\\/](?![\\/])/.test(folder)) return drive + folder;
  return folder;
};

const joinUnder = (base: string, under: ReadonlyArray<string>): string => {
  const rest = under.filter((p) => p !== "");
  if (rest.length === 0) return base;
  const sep = base.includes("\\") && !base.includes("/") ? "\\" : "/";
  return [base.endsWith(sep) ? base.slice(0, -1) : base, ...rest].join(sep);
};

// Every value General ships but the folder and the item names, which each
// type ships its own of.  Chapters, tags and the cover are embedded for every
// type, so a new profile embeds what the built-ins do.
const general: Obj = {
  kind: "as_served",
  // Arroxy's own height, an Automatic cap that only steers (ranking.ts).
  // A device always has a profile, 1080p video at first
  // (`STARTING_PROFILE`), so a download's height reads the profile's; this
  // stays 1080 for a profile that sets none, and a default height the user
  // sets is read.
  "quality.height": 1080,
  "quality.frameRate": "any",
  "quality.hdr": "auto",
  "quality.codec": "any",
  "convert.missing": false,
  "convert.quality": "auto",
  "convert.speed": "auto",
  "quality.sound": "best",
  "quality.channels": "auto",
  "quality.aiUpscaled": "avoid",
  "container.video": "auto",
  "container.audio": "auto",
  "container.images": "auto",
  "container.documents": "auto",
  soundTracks: { _tag: "auto" },
  audioBitrate: "192",
  "embed.subtitles": false,
  "embed.showSubtitles": true,
  "embed.chapters": true,
  "embed.tags": true,
  "embed.cover": true,
  "cover.shape": "served",
  loudness: "off",
  "split.chapters": false,
  "split.keepWhole": false,
  "extras.subtitles": false,
  "extras.thumbnail": false,
  "extras.description": false,
  "extras.nfo": false,
  "extras.lyrics": false,
  "extras.transcript": false,
  "extras.subtitleText": false,
  "extras.listFiles": false,
  "extras.playlist": false,
  "subtitles.languages": "auto",
  "subtitles.sources": "uploaded_first",
  "subtitles.format": "srt",
  "subtitles.place": "beside",
  "sponsorBlock.mode": "off",
  "sponsorBlock.categories": ["sponsor", "selfpromo"],
  cut: "keyframes",
  duplicates: "skip_present",
  // A list's entries in list order.  Automatic, the tab filter judges only
  // the lists a channel or a search holds (`listKinds`, `automaticTabs`).
  order: "list",
  "filter.tab": ["videos"],
};

// A list's own files a type makes, each by its name before the extension
// of the file Media makes: an NFO of the show, and its picture, a JPEG.
export interface ListFiles {
  readonly nfo?: "tvshow";
  readonly image?: "poster" | "cover";
}

// A list kind's own values (ARCHITECTURE.md, Lists, "What how many,
// folders, playlists and the tab filter make of a list kind"), one record
// per kind.
// `howMany`: its Automatic how many (planner.ts, `budgetOf`).
// `folder: false`: no library type's level keeps a folder for it, so its
// entries land under the list around it, else as if added alone.  A post's
// videos land beside its images and its uploader's other posts, whether or
// not the post had images (see docs/adr/0010-items-keyed-by-site-id.md).
// `alone`: its entries land as if each was added alone, or under the list
// around it: their names read none of its fields, their place in it
// included, they join no `.m3u` of it, and each picks its own library type
// (`landsAlone`).
// `automaticTabs`: Automatic, the tab filter judges the lists it holds
// (planner.ts, `screen`), so a pasted channel takes its Videos tab, 100
// newest by the load limit, and a pasted search its videos, never its
// channels or playlists.  Every other list keeps the lists it holds: a
// playlist its playlists, a Bandcamp-style artist page its albums, a
// pasted tab what it lists.  Past live streams, Shorts and a channel's
// playlists come only when asked for, through the tab filter; one the user
// or a built-in profile sets judges the lists inside every list.  A type
// may ship its own (`tabFilter` below).
// `tab: false`: no tab filter, set or Automatic, judges it as a list
// another holds.
// Why: a pasted channel means its videos, an artist's page its albums,
// which on YouTube is a channel too, and a typed search its top result,
// shown beside the rest; a search's words are no collection the user
// builds; and gallery-dl lists a post with several images as a list, which
// is one item's parts, not a tab.
export interface ListKindValues {
  readonly howMany?: number;
  readonly folder?: false;
  readonly alone?: true;
  readonly automaticTabs?: true;
  readonly tab?: false;
}
type LandingKind = ListKind | "results";
const listKinds = {
  playlist: {},
  album: {},
  mix: {},
  uploads: {},
  liked: {},
  watch_later: {},
  channel: { automaticTabs: true },
  tab: {},
  search: { howMany: 1, folder: false, alone: true, automaticTabs: true },
  // No kind a site has: a pasted search link's, with searching off (`landingKind`).
  results: {},
  show: {},
  feed: {},
  gallery: {},
  post: { folder: false, tab: false },
} as const satisfies { readonly [K in LandingKind]: ListKindValues };
// A kind of list a level can keep a folder for.
type FolderKind = {
  [K in LandingKind]: (typeof listKinds)[K] extends { readonly folder: false } ? never : K;
}[LandingKind];
// A kind's values; none for a kind this core doesn't know, as one a newer
// downloader reports.
export const kindValuesOf = (kind: string | undefined): ListKindValues =>
  kind !== undefined && Object.hasOwn(listKinds, kind) ? listKinds[kind as LandingKind] : {};

/**
 * The kind whose how many and landing a list goes by: its own.  But with the
 * `search` area off (areas.ts) a site's search link is one more list a person
 * pasted, not words they `typed` for their top result: a gallery where the
 * site's lists are galleries of posts, else `results`.  One made of typed
 * words, as an earlier core with the area on stored it, stays a search.
 */
export const landingKind = (
  kind: string | undefined,
  o: { readonly site: string; readonly typed: boolean; readonly off: OffParts },
): string | undefined =>
  kind !== "search" || o.typed || !o.off.areas.has("search")
    ? kind
    : o.site === "x" || o.site === "bluesky"
      ? "gallery"
      : "results";

/** Whether a list of this kind (`landingKind`) leaves its entries to land as if each was added alone. */
export const landsAlone = (kind: string | undefined): boolean => kindValuesOf(kind).alone === true;

// One level a library type names, outermost first, the item's last
// (ARCHITECTURE.md, Library types), one the contract lists.
// `names` is its shipped template, the `names.<level>` choice's value; `/`
// in it makes folders within the level.
// `fills`: the kinds of list whose entries land under a folder Library
// keeps for that list at this level; a level no list fills renders from
// the entry's own fields.  `titleAs`: the field a list's title
// gives when the level renders that list's folder, as a channel's title is
// its uploader.
export interface Level {
  readonly level: NameLevel;
  readonly names: string;
  readonly fills?: ReadonlyArray<FolderKind>;
  readonly titleAs?: "uploader" | "album" | "show";
}
// Every kind of list a folder can stand for.
const anyList = (Object.keys(listKinds) as ReadonlyArray<LandingKind>).filter(
  (k): k is FolderKind => kindValuesOf(k).folder !== false,
);

// What each type ships of its own.  A kind only these values set steers
// (ARCHITECTURE.md, Tasks, "A choice no engine honors for this item").
// Joined by `/`,
// a type's levels are an item's path when it is added alone.
// `extras`: the list's extras it
// ships on.  `listFiles`: a list's own files, in the folder of the level it
// fills, as media servers look for them (Kodi's and Jellyfin's local
// metadata): a show's `tvshow.nfo` and `poster.jpg`, an album's or a
// podcast's `cover.jpg`.  `tabFilter`: the tab filter it ships, Automatic like
// General's, so it too judges only a channel's tabs and a search's results.
const own: {
  readonly [T in LibraryType]: {
    readonly kind: string;
    readonly levels: ReadonlyArray<Level>;
    readonly folder: string;
    readonly extras?: ReadonlyArray<"extras.playlist" | "extras.listFiles">;
    // An audio file's cover is cropped square, as its players show one.
    readonly squareCover?: true;
    // Even loudness's own value: tags, so a library's tracks play at one level.
    readonly loudness?: "tags";
    // A download split into chapters numbers them as tracks of an album
    // named after it, as an album or a course uploaded as one video is.
    readonly chapterTracks?: true;
    readonly listFiles?: ListFiles;
    readonly tabFilter?: (typeof filterFields)["filter.tab"]["strict"]["Type"];
  };
} = {
  general: {
    kind: "as_served",
    levels: [
      { level: "list", names: "{list}", fills: anyList },
      { level: "item", names: "{title} [{id}]" },
    ],
    folder: "downloads",
    extras: ["extras.playlist"],
  },
  channels: {
    kind: "video",
    levels: [
      // A tab's entries land in a folder named for the channel, whichever
      // tab: a tab's catalog names its channel as its uploader (engine-ytdlp's
      // listing test of a tab's header).
      {
        level: "channel",
        names: "{uploader}",
        fills: ["channel", "tab", "uploads"],
        titleAs: "uploader",
      },
      { level: "item", names: "{date} {title} [{id}]" },
    ],
    folder: "videos/Channels",
  },
  music: {
    kind: "audio",
    levels: [
      { level: "album", names: "{artist}/{album}", fills: ["album"], titleAs: "album" },
      { level: "item", names: "{track|place:02} {title}" },
    ],
    folder: "music",
    squareCover: true,
    loudness: "tags",
    chapterTracks: true,
    extras: ["extras.playlist", "extras.listFiles"],
    listFiles: { image: "cover" },
    // A channel, such as a YouTube Music artist's, walks its Releases tab,
    // its albums and singles, rather than its videos, and a search keeps
    // the albums it finds.
    tabFilter: ["releases"],
  },
  podcasts: {
    kind: "audio",
    levels: [
      { level: "show", names: "{show}", fills: ["show", "feed", "playlist"], titleAs: "show" },
      { level: "item", names: "{date} {title}" },
    ],
    folder: "music/Podcasts",
    squareCover: true,
    extras: ["extras.listFiles"],
    listFiles: { image: "cover" },
  },
  shows: {
    kind: "video",
    levels: [
      { level: "show", names: "{show}", fills: ["show"], titleAs: "show" },
      { level: "season", names: "Season {season|year}" },
      { level: "item", names: "{show} - {episode|date} - {title}" },
    ],
    folder: "videos/Shows",
    extras: ["extras.listFiles"],
    listFiles: { nfo: "tvshow", image: "poster" },
  },
  films: {
    kind: "video",
    levels: [{ level: "item", names: "{title} ({year})/{title} ({year})" }],
    folder: "videos/Films",
  },
  courses: {
    kind: "as_served",
    levels: [
      { level: "course", names: "{show|uploader}", fills: ["playlist", "show"], titleAs: "show" },
      { level: "item", names: "{track|place:02} {title}" },
    ],
    folder: "videos/Courses",
    chapterTracks: true,
    extras: ["extras.playlist"],
  },
  manga: {
    kind: "images",
    levels: [
      {
        level: "series",
        names: "{show|title}",
        fills: ["playlist", "show", "gallery"],
        titleAs: "show",
      },
      { level: "item", names: "{title}" },
    ],
    folder: "documents/Manga",
  },
  books: {
    kind: "as_served",
    levels: [
      {
        level: "series",
        names: "{show|title}",
        fills: ["playlist", "show", "gallery"],
        titleAs: "show",
      },
      { level: "item", names: "{title}" },
    ],
    folder: "documents/Books",
  },
  pictures: {
    kind: "images",
    levels: [
      {
        level: "uploader",
        names: "{uploader}",
        fills: ["channel", "uploads", "gallery"],
        titleAs: "uploader",
      },
      { level: "item", names: "{title} [{id}]" },
    ],
    folder: "pictures",
  },
  files: {
    kind: "as_served",
    levels: [{ level: "item", names: "{title}" }],
    folder: "downloads",
  },
};

export const libraryTypes = Object.keys(own) as ReadonlyArray<LibraryType>;

// How the Library screen browses a type's results, outermost level first,
// as the type's folders are: a level's value is the first of `from` that
// the item's catalog has, or the site for `"site"`.  A type missing from
// this table, Films, is listed directly.
export type GroupLevel = {
  readonly level: string;
  readonly from: "site" | ReadonlyArray<keyof typeof catalogFields>;
};
const grouping: { readonly [T in LibraryType]?: ReadonlyArray<GroupLevel> } = {
  general: [{ level: "site", from: "site" }],
  channels: [{ level: "channel", from: ["uploader"] }],
  music: [
    { level: "artist", from: ["artist"] },
    { level: "album", from: ["album"] },
  ],
  podcasts: [{ level: "podcast", from: ["show"] }],
  shows: [
    { level: "show", from: ["show"] },
    { level: "season", from: ["season", "year"] },
  ],
  courses: [{ level: "course", from: ["show", "uploader"] }],
  manga: [{ level: "series", from: ["show", "title"] }],
  books: [{ level: "series", from: ["show", "title"] }],
  pictures: [{ level: "uploader", from: ["uploader"] }],
  files: [{ level: "site", from: "site" }],
};
export const groupLevelsOf = (type: LibraryType): ReadonlyArray<GroupLevel> => grouping[type] ?? [];
/**
 * The places library types ship their folders in, each with the types that
 * land there, in the order the types are listed: where "Sorted by kind"
 * sends a download.  A place is a folder's first part (`videos` for
 * `videos/Shows`).
 */
export const shippedPlaces = (): ReadonlyArray<{
  readonly place: string;
  readonly types: ReadonlyArray<LibraryType>;
}> => {
  const out: Array<{ place: string; types: Array<LibraryType> }> = [];
  for (const t of libraryTypes) {
    const place = own[t].folder.split("/")[0]!;
    const at = out.find((o) => o.place === place);
    if (at === undefined) out.push({ place, types: [t] });
    else at.types.push(t);
  }
  return out;
};
export const isLibraryType = (t: unknown): t is LibraryType =>
  typeof t === "string" && Object.hasOwn(own, t);
const ownOf = (type: string) => own[isLibraryType(type) ? type : "general"];

// The levels a type names, outermost first, the item's last.
export const levelsOf = (type: string): ReadonlyArray<Level> => ownOf(type).levels;
// The list's own files the type makes, if any.
export const listFilesOf = (type: string): ListFiles | undefined => ownOf(type).listFiles;
// Whether a download of the type split into chapters numbers them as tracks.
export const chapterTracksOf = (type: string) => ownOf(type).chapterTracks === true;

// The choices some type ships a value of its own for, over General's: its
// kind, its levels' names, its list extras, its tab filter, its cover's
// shape, its even loudness and its folder.
export const typeOwnedChoices: ReadonlySet<string> = new Set([
  "kind",
  "folder",
  "cover.shape",
  "loudness",
  ...Object.values(own).flatMap((o) => [
    ...o.levels.map((l) => `names.${l.level}`),
    ...(o.extras ?? []),
    ...(o.tabFilter === undefined ? [] : ["filter.tab"]),
  ]),
]);

// Every value a type ships; a value this core doesn't know falls to General's.
export const shippedFor = (type: string): Obj => {
  const o = ownOf(type);
  return {
    ...general,
    kind: o.kind,
    ...Object.fromEntries(o.levels.map((l) => [`names.${l.level}`, l.names])),
    ...Object.fromEntries((o.extras ?? []).map((k) => [k, true])),
    ...(o.tabFilter === undefined ? {} : { "filter.tab": o.tabFilter }),
    ...(o.squareCover ? { "cover.shape": "square" } : {}),
    ...(o.loudness === undefined ? {} : { loudness: o.loudness }),
    folder: o.folder,
  };
};

// ---- A sample offer per type, for `plan` before Arroxy has looked a link up.

const picture: Part = { id: "picture", kind: "picture" };
const sound: Part = { id: "sound", kind: "sound", original: true };
// A sample video holds a subtitle track, so the choices that act only on an
// item with one (`embed.subtitles`) act on the sample a profile's or your
// defaults' plan reads.
// The one a sample is spoken in, so subtitles in the spoken language plan too.
const subtitle: Part = {
  id: "subtitle:en",
  kind: "subtitle",
  language: "en",
  inSpokenLanguage: true,
};
const video: ReadonlyArray<Format> = [
  { id: "video", carries: ["picture"], height: 1080, frameRate: 30, videoCodec: "h264" },
  { id: "sound", carries: ["sound"], audioCodec: "aac", audioBitrate: 128_000 },
  { id: "subtitle:en", carries: ["subtitle:en"], container: "vtt" },
];
const audio: ReadonlyArray<Format> = [
  { id: "sound", carries: ["sound"], audioCodec: "opus", audioBitrate: 160_000 },
];
// A video or a track has a thumbnail, and a video its subtitles, so the
// extras that fetch them plan over a sample as over a looked-up item.
const thumbnails = [{ id: "thumbnail", ext: "jpg", width: 1280, height: 720 }];
// A video or a track has chapters, so Split into chapters acts on it.
const chapters = [
  { start: 0, end: 60_000, title: "Opening" },
  { start: 60_000, end: 120_000, title: "Middle" },
  { start: 120_000, end: 180_000, title: "Ending" },
];
const sample = (
  catalog: Offer["catalog"],
  parts: ReadonlyArray<Part>,
  formats: ReadonlyArray<Format>,
): Offer => {
  const timed = parts.some((p) => p.kind === "picture" || p.kind === "sound");
  return {
    link: "https://sample.invalid/item",
    catalog,
    parts,
    formats,
    outputs: [
      "media",
      ...(parts.some((p) => p.kind === "subtitle") ? (["subtitles"] as const) : []),
      ...(timed ? (["thumbnail"] as const) : []),
    ],
    ...(timed ? { thumbnails, chapters } : {}),
  };
};
const samples: { readonly [T in LibraryType]: Offer } = {
  general: sample(
    { title: "A video", uploader: "A creator", date: "2026-01-02" },
    [picture, sound, subtitle],
    video,
  ),
  channels: sample(
    { title: "A video", uploader: "A creator", date: "2026-01-02" },
    [picture, sound, subtitle],
    video,
  ),
  music: sample(
    { title: "A track", artist: "An artist", album: "An album", track: 3, year: 2026 },
    [sound],
    audio,
  ),
  podcasts: sample(
    { title: "An episode", show: "A podcast", episode: 12, date: "2026-01-02" },
    [sound],
    audio,
  ),
  shows: sample(
    { title: "An episode", show: "A show", season: 1, episode: 2 },
    [picture, sound, subtitle],
    video,
  ),
  films: sample({ title: "A film", year: 2026 }, [picture, sound, subtitle], video),
  courses: sample(
    { title: "A lesson", show: "A course", track: 4 },
    [picture, sound, subtitle],
    video,
  ),
  manga: sample(
    { title: "Chapter 1", show: "A series" },
    [{ id: "image:1", kind: "image" }],
    [{ id: "image:1", carries: ["image:1"], container: "jpg" }],
  ),
  books: sample(
    { title: "A book" },
    [{ id: "document", kind: "document" }],
    [{ id: "document", carries: ["document"], container: "epub" }],
  ),
  pictures: sample(
    { title: "A picture", uploader: "A creator" },
    [{ id: "image:1", kind: "image" }],
    [{ id: "image:1", carries: ["image:1"], container: "jpg" }],
  ),
  files: sample(
    { title: "A file" },
    [{ id: "file:1", kind: "file" }],
    [{ id: "file:1", carries: ["file:1"], container: "zip" }],
  ),
};
// The item a sample offer stands for: every item has a site and an id, so a
// name over a sample shows both.
export const sampleItem = { site: "example.org", id: "a1b2c3" } as const;
// `languages`: those a plan asks subtitles in, which a video sample holds a
// track of each, so the plan previews the tracks it would take; none given
// (or asked), English's alone.
export const sampleOffer = (type: string, languages?: ReadonlyArray<string>): Offer => {
  const offer = samples[isLibraryType(type) ? type : "general"];
  if (
    languages === undefined ||
    languages.length === 0 ||
    !offer.parts.some((p) => p.kind === "subtitle")
  )
    return offer;
  const tracks = [...new Map(languages.map((l) => [l.toLowerCase(), l])).values()].map(
    (language) => ({
      part: { id: `subtitle:${language}`, kind: "subtitle", language } as const,
      format: {
        id: `subtitle:${language}`,
        carries: [`subtitle:${language}`],
        container: "vtt",
      } as const,
    }),
  );
  return {
    ...offer,
    parts: [...offer.parts.filter((p) => p.kind !== "subtitle"), ...tracks.map((t) => t.part)],
    formats: [
      ...offer.formats.filter((f) => !f.carries.every((c) => c.startsWith("subtitle:"))),
      ...tracks.map((t) => t.format),
    ],
  };
};
