// The text files Media writes from the catalog with no tool: the
// description, and an NFO for media servers (Kodi, Jellyfin, Emby).
// Pure.

import type { SongTags } from "@arroxy/engine/processor";
import type { Catalog } from "@arroxy/engine/values";

// The description as a text file: the site's text, line breaks made `\n`,
// trailing space trimmed, ending in one line break.
export const descriptionText = (description: string): string => {
  const text = description
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();
  return `${text}\n`;
};

// A line of artists without the addresses some sites give for an uploader's
// name: an email address is no artist.  Undefined where nothing else is left.
// The pattern's lengths are an address's own, so that a tag of any length is
// read in a moment.
export const artistLine = (line: string | undefined): string | undefined => {
  const kept = line?.replace(
    /(?:mailto:)?[^\s@,;<>()[\]/|"'\uff0c]{1,64}@[^\s@,;<>()[\]/|"'\uff0c]{1,255}\.[\p{L}\d-]{2,63}/giu,
    "",
  );
  if (kept === undefined || kept === line) return line;
  // What stood round the address goes with it; the other names stay as the
  // line joins them.
  const [first = "", ...rest] = kept
    .replace(/<\s*>|\(\s*\)|\[\s*\]|["']\s*["']/g, "")
    .split(/([,;/|\uff0c])/);
  const bare = (name: string) => name.replace(/\s+/g, " ").replace(/^[\s.&+-]+|[\s.&+-]+$/g, "");
  let names = bare(first);
  for (let i = 0; i < rest.length; i += 2) {
    const name = bare(rest[i + 1] ?? "");
    const by = /[,;]/.test(rest[i]!) ? `${rest[i]} ` : rest[i]!;
    if (name !== "") names += names === "" ? name : by + name;
  }
  return names === "" ? undefined : names;
};

// `c` with no email address for a name (`artistLine`): what a file's tags, its
// name and its folders, and an NFO read.
export const named = (c: Catalog): Catalog => {
  const { artist, uploader, albumArtist, artists, ...rest } = c;
  const lines = {
    artist: artistLine(artist),
    uploader: artistLine(uploader),
    albumArtist: artistLine(albumArtist),
    artists: artists?.flatMap((a) => artistLine(a) ?? []),
  };
  return { ...rest, ...Object.fromEntries(Object.entries(lines).filter(([, v]) => v)) };
};

// The year a file's date tag names, however it writes the rest: apart, or
// with the month and the day after it.
export const yearIn = (date: string): string | undefined =>
  /(?<!\d)\d{4}(?!\d)|^\d{4}(?=(?:0\d|1[0-2])\d\d$)/.exec(date)?.[0];
// The day a date tag starts with, where it is one.
export const dayIn = (date: string): string | undefined =>
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])/.exec(date)?.[0];

// When the page says a song came out: its release day, else its year.  None
// for what is no song, whose date is the day its site got it, though a
// premiere has a release day too.
export const songDate = (c: Catalog): string | undefined =>
  [artistLine(c.artist), c.album, c.track, c.songTitle].some((x) => x !== undefined && x !== "")
    ? (c.releaseDate ?? (c.year === undefined ? undefined : String(c.year)))
    : undefined;

// What an NFO says about one item.
export interface NfoInput {
  readonly libraryType: string; // the contract's library type
  readonly catalog: Catalog;
  // What the file's own tags kept over the page's (`ownSong` in media.ts).
  readonly own?: SongTags;
  readonly description?: string;
  readonly site: string;
  readonly id: string;
  readonly duration?: number; // ms
}

// The NFO's root, as media servers read each kind of library: a show's
// episode for types built of episodes, a music video for music, a movie
// otherwise.
export const nfoRoot = (libraryType: string): "movie" | "episodedetails" | "musicvideo" =>
  libraryType === "shows" ||
  libraryType === "channels" ||
  libraryType === "podcasts" ||
  libraryType === "courses"
    ? "episodedetails"
    : libraryType === "music"
      ? "musicvideo"
      : "movie";

// A code point XML 1.0 can hold: tab, line breaks and the rest above the
// C0 controls, but U+FFFE and U+FFFF.
const xmlChar = (c: string): boolean => {
  const n = c.codePointAt(0) ?? 0;
  return n === 0x9 || n === 0xa || n === 0xd || (n >= 0x20 && n !== 0xfffe && n !== 0xffff);
};

const xml = (s: string): string =>
  [...s]
    .filter(xmlChar)
    .join("")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const nfo = (n: NfoInput): string => {
  const root = nfoRoot(n.libraryType);
  const c = { ...named(n.catalog), ...n.own };
  const episodic = root === "episodedetails";
  // The date the file's tags have (`tagsOf`), which may be a year alone: the
  // day the site got it then stands beside it only where it is in that year.
  // An episode aired when its site got it, whoever its artist is.
  const dated = n.own?.date ?? (episodic ? undefined : songDate(n.catalog));
  const year =
    dated !== undefined
      ? yearIn(dated)
      : (c.year ?? (c.date === undefined ? undefined : Number(c.date.slice(0, 4))));
  const page = n.catalog.date;
  const day =
    dated === undefined
      ? page
      : (dayIn(dated) ?? (page?.startsWith(dated) === true ? page : undefined));
  const el = (name: string, v: string | number | undefined): ReadonlyArray<string> =>
    v === undefined || v === "" ? [] : [`  <${name}>${xml(String(v))}</${name}>`];
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<${root}>`,
    ...el("title", c.title),
    ...(episodic
      ? [
          ...el("showtitle", c.show ?? c.uploader),
          ...el("season", c.season),
          ...el("episode", c.episode),
          ...el("aired", day),
        ]
      : []),
    ...(root === "musicvideo"
      ? [
          ...el("artist", artistLine(c.artist) ?? c.uploader),
          ...el("album", c.album),
          ...el("track", c.track),
        ]
      : []),
    ...el("plot", n.description?.replace(/\r\n?/g, "\n").trim()),
    ...el("year", year),
    ...(episodic ? [] : el("premiered", day)),
    ...el(
      "runtime",
      n.duration === undefined ? undefined : Math.max(1, Math.round(n.duration / 60_000)),
    ),
    ...el("genre", c.genre ?? c.category),
    ...(root === "movie" ? el("studio", c.uploader) : []),
    `  <uniqueid type="${xml(n.site)}" default="true">${xml(n.id)}</uniqueid>`,
    `</${root}>`,
    "",
  ].join("\n");
};

// What a show's NFO says of the show: the list it is.
export interface ShowNfoInput {
  readonly title: string;
  readonly catalog: Catalog;
  readonly description?: string;
  readonly site: string;
  readonly id: string;
}

// A show's `tvshow.nfo`, in the show's folder, as Kodi and Jellyfin read
// local show metadata (Kodi's wiki, "NFO files/TV shows"): its title, plot,
// year, genre, studio and the site's id as its default unique id.
export const showNfo = (n: ShowNfoInput): string => {
  const c = named(n.catalog);
  const year = c.year ?? (c.date === undefined ? undefined : Number(c.date.slice(0, 4)));
  const el = (name: string, v: string | number | undefined): ReadonlyArray<string> =>
    v === undefined || v === "" ? [] : [`  <${name}>${xml(String(v))}</${name}>`];
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    "<tvshow>",
    ...el("title", n.title),
    ...el("plot", n.description?.replace(/\r\n?/g, "\n").trim()),
    ...el("year", year),
    ...el("premiered", c.date),
    ...el("genre", c.genre ?? c.category),
    ...el("studio", c.uploader),
    `  <uniqueid type="${xml(n.site)}" default="true">${xml(n.id)}</uniqueid>`,
    "</tvshow>",
    "",
  ].join("\n");
};
/**
 * Who made an item, as a row names it (`TaskSummary.by`, `named.by`, a listed
 * entry's `by`): its artist, else its uploader, unless that only repeats its
 * title, as a channel's does; an artist never is left out, as of a self-titled
 * song.  An email address, as the Internet Archive gives for one, is no name
 * and no one's to show.
 */
export const makerOf = (
  c:
    | {
        readonly title?: string | undefined;
        readonly artist?: string | undefined;
        readonly uploader?: string | undefined;
      }
    | undefined,
) => artistLine(c?.artist) ?? (c?.uploader === c?.title ? undefined : artistLine(c?.uploader));
