// The songs in a file a person gives: a playlist saved as a table, as
// Exportify saves Spotify's, a table of their own, the playlists in the copy
// of their data Spotify sends, or a plain list, one a line.  A song is given
// by name (`PastedName`), for a search to find; nothing here asks any site.
// Any of these but a plain list is read in a ZIP too, as Exportify saves all of
// a person's playlists at once and Spotify sends their data.
// Browser-safe.
import { searchWordsOf } from "@arroxy/contract/values";
// Its Node build loads a module of Node's for its workers, unused here.
import { unzipSync } from "fflate/browser";
import Papa from "papaparse";
import { namesIn, type PastedName } from "./pasted-names.ts";
import { isReadable, textOf } from "./text-file.ts";

/** One list of a file: by its own name where the file holds several, or by its file's in a ZIP. */
export interface SongList {
  readonly name?: string;
  readonly songs: ReadonlyArray<PastedName>;
}
/**
 * What a file holds: its lists, one at least, and what tells that it is one:
 * `songs`, columns of titles and of artists, or Spotify's own data; `titles`,
 * a column of titles, with none that is an artist's and nothing else; or
 * `lines`, nothing, each line being taken for a name.  `unread`: the tables
 * in a ZIP that gave no songs, which a client names, so that some of its
 * lists never pass for all.  Else what it lacks, which the person can mend:
 * `columns`, a table with no column known to hold the songs' titles;
 * `unpacking`, it is a ZIP with no song list read in it, though one unpacked
 * may say what it lacks; `saving`, it is a spreadsheet or in a computer's old
 * letters, and has to be saved as CSV UTF-8.  Neither for one with no name in
 * it, as a playlist without songs is saved.
 */
export type SongFile =
  | {
      readonly lists: ReadonlyArray<SongList>;
      readonly by: "songs" | "titles" | "lines";
      readonly unread?: ReadonlyArray<string>;
    }
  | { readonly lacks?: "columns" | "unpacking" | "saving" };

// A heading as it compares: letters and digits alone, case and accents aside.
const headingOf = (cell: string) =>
  cell
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
// `all`: the headings, one a line or a comma apart.
const headings = (all: string) =>
  all
    .split(/[,\n]/)
    .map(headingOf)
    .filter((h) => h !== "");
// The columns read, by their headings: first those Exportify writes, in each
// language it has (read from its translations, 27 December 2026), then what
// people call them in tables of their own, in the languages Arroxy has.
const TITLE = headings(`
  Track Name, Track-Name, Όνομα κομματιού, Nombre de la canción, Nom du titre,
  Nome della traccia, トラック名, Nummernaam, Nome da faixa, Låtens namn,
  Parça Adı, 歌名, 曲目名称, 曲目名稱, اسم الأغنية,
  Title, Song, Song name, Song title, Track title,
  Titel, Lied, Título, Canción, Titre, Chanson, Titolo, Brano, Canzone,
  Música, Tytuł, Utwór, Piosenka, Şarkı, Başlık,
  Название, Песня, Назва, Пісня, Композиція, Композиция,
  曲名, タイトル, 제목, 곡명, 노래, 歌曲, 标题, 標題, العنوان, الأغنية`);
// The same words head a track's number, and a name is anything's.
const TITLE_OR_NUMBER = headings(`Track, Nummer, Faixa, Parça, Трек, Numer, Pista, Traccia, Piste`);
const NAME = headings(
  `Name, Nombre, Nom, Nome, Naam, Nazwa, Ad, Имя, Ім'я, 名前, 이름, 名称, 名稱, الاسم`,
);
const ARTIST = headings(`
  Artist Name(s), Künstlername(n), Όνομα/τα καλλιτέχνη, Nombre(s) del artista,
  Nom(s) de l'artiste, Nome dell'artista, アーティスト名, Naam van artiest,
  Nome(s) do artista, Artistens namn, Sanatçı Adı, Artist 名, 艺人名称, 藝人名稱,
  أسماء الفنانين, Artist, Artists, Artist name, Artist names, Künstler, Artista, Artistas, Artiste, Artistes,
  Artisti, Artiest, Artiesten, Wykonawca, Sanatçı, Исполнитель, Артист,
  Виконавець, アーティスト, 아티스트, 가수, 艺人, 歌手, 藝人, الفنان`);
// These head an artist's column beside a title's, and other tables' columns too.
const MAYBE_ARTIST = headings(`Performer, Singer, Band, By, Interpret`);
const LENGTH = headings(`
  Track Duration (ms), Track-Dauer (ms), Διάρκεια κομματιού (ms),
  Duración de la canción (ms), Durée du titre (ms), Durata della traccia (ms),
  トラックの長さ（ミリ秒）, Nummerduur (ms), Duração da faixa (ms), Låtlängd (ms),
  Parça Süresi (ms), 曲目時長（毫秒）, 曲目时长（毫秒）, 曲目長度（毫秒）,
  مدة الأغنية (بالمللي ثانية), Duration (ms), Duration, Length, Time, Dauer,
  Länge, Duración, Durée, Durata, Duração, Duur, Czas, Süre, Длительность,
  Тривалість, 時間, 長さ, 길이, 时长, 時長, المدة`);
// Where Exportify puts them, for a language it gained since.
const EXPORTIFY = { title: 1, artist: 3, length: 12 };

const milliseconds = (time: string): number | undefined =>
  /^(?:\d+:)?\d{1,3}:[0-5]\d$/.test(time)
    ? time.split(":").reduce((sum, n) => sum * 60 + Number(n), 0) * 1000
    : undefined;
// The lengths a column gives: times, or numbers that are milliseconds where
// most are past what a song's seconds come to.  A spreadsheet may write 3:41
// as 3:41:00.  One no song has says the column means something else.
const lengthsOf = (given: ReadonlyArray<string>): ReadonlyArray<number | undefined> => {
  const hours = given.filter((c) => /^\d+:\d\d:\d\d$/.test(c));
  const padded = hours.length > 1 && hours.every((c) => c.endsWith(":00"));
  const cells = padded ? given.map((c) => c.replace(/^(\d+:\d\d):00$/, "$1")) : given;
  const numbers = cells.map((c) => (/^\d+(?:\.\d+)?$/.test(c) ? Number(c) : undefined));
  const sorted = numbers.filter((n) => n !== undefined).toSorted((a, b) => a - b);
  const unit = (sorted[Math.floor(sorted.length / 2)] ?? 0) > 10_000 ? 1 : 1000;
  return cells.map((c, i) => {
    const n = numbers[i];
    const ms = n === undefined ? milliseconds(c) : Math.round(n * unit);
    return ms === undefined || ms < 10_000 || ms > 3 * 3_600_000 ? undefined : ms;
  });
};

// The first artist alone, since a search for all of them finds less.
// Exportify, whose rows name each artist's own `spotify:artist:` too, joins
// them with commas and marks one within a name with a backslash; elsewhere a
// comma may be a name's own ("Ana, The Fox").
const firstArtist = (cell: string, exportify: boolean) =>
  (exportify ? (/^(?:\\.|[^,\\])*/.exec(cell)?.[0] ?? "").replace(/\\(.)/g, "$1") : cell)
    .split(";")[0]!
    .trim();

const isArtistLink = (cell: string | undefined) =>
  cell === "" || cell?.startsWith("spotify:artist:") === true;

const song = (title: string, artist: string, length?: number): PastedName => ({
  words: searchWordsOf(artist === "" ? title : `${artist} - ${title}`),
  ...(length === undefined ? {} : { length }),
});
// Each once, with the length any of its rows gives, those with no title left out.
const listOf = (songs: ReadonlyArray<PastedName>, name?: string): SongList => {
  const by = new Map<string, PastedName>();
  for (const s of songs) if (s.words !== "") by.set(s.words, { ...s, ...by.get(s.words) });
  return { ...(name === undefined ? {} : { name }), songs: [...by.values()] };
};

type Rows = ReadonlyArray<ReadonlyArray<string>>;
const cellsOf = (text: string, o: Papa.ParseConfig = {}) =>
  Papa.parse<ReadonlyArray<string>>(text, { skipEmptyLines: "greedy", ...o, worker: false });
const noQuotes = { quoteChar: "\0" };
const misquoted = (r: ReturnType<typeof cellsOf>) => r.errors.some((e) => e.type === "Quotes");
const rowsOf = (text: string): Rows => {
  const read = cellsOf(text);
  // A quote that is a title's own, never closed, takes every row after it into
  // its cell, so then each line is read by itself.
  const eachLine = () => {
    // Papa Parse minds quotes in its guess, whatever it is told.
    const { delimiter } = cellsOf(text.replaceAll('"', "")).meta;
    return text.split(/\r\n?|\n/).flatMap((line) => {
      const one = cellsOf(line, { delimiter });
      return (misquoted(one) ? cellsOf(line, { delimiter, ...noQuotes }) : one).data;
    });
  };
  return (misquoted(read) ? eachLine() : read.data).map((r) => r.map((c) => c.trim()));
};
const isNumber = (cell: string) => /^#?\d+[.)]?$/.test(cell);

const table = (rows: Rows): (SongList & { readonly artists: boolean }) | undefined => {
  const at = (row: ReadonlyArray<string>, known: ReadonlyArray<string>) => {
    const cells = row.map(headingOf);
    return cells.indexOf(known.find((h) => cells.includes(h)) ?? "-");
  };
  // Titles' own headings first, whatever stands before them.
  const titleAt = (i: number) => {
    const row = rows[i]!;
    const sure = at(row, TITLE);
    if (sure >= 0) return sure;
    const maybe = at(row, TITLE_OR_NUMBER);
    if (maybe >= 0 && !rows.slice(i + 1).every((r) => isNumber(r[maybe] ?? "0"))) return maybe;
    return at(row, ARTIST) >= 0 ? at(row, NAME) : -1;
  };
  // A table of a person's own may have a line or two over its headings.
  const head = rows.slice(0, 5).findIndex((r, i) => r.length > 1 && titleAt(i) >= 0);
  // Exportify's, whose album table names artists' links too, but no track's.
  const spotify = rows
    .slice(1)
    .some((r) => /^spotify:(?:track|local|episode):/.test(r[0] ?? "") && isArtistLink(r[2]));
  const columns =
    head >= 0
      ? {
          title: titleAt(head),
          artist: at(rows[head]!, [...ARTIST, ...MAYBE_ARTIST]),
          length: at(rows[head]!, LENGTH),
        }
      : spotify
        ? EXPORTIFY
        : undefined;
  if (columns === undefined) return undefined;
  const body = rows.slice(Math.max(head, 0) + 1);
  const lengths = lengthsOf(body.map((r) => r[columns.length] ?? ""));
  return {
    artists: head < 0 || at(rows[head]!, ARTIST) >= 0,
    ...listOf(
      body.flatMap((r, i) => {
        const title = r[columns.title] ?? "";
        return title === ""
          ? []
          : [song(title, firstArtist(r[columns.artist] ?? "", spotify), lengths[i])];
      }),
    ),
  };
};

type Obj = { readonly [k: string]: unknown };
const objects = (v: unknown): ReadonlyArray<Obj> =>
  Array.isArray(v) ? v.filter((x): x is Obj => typeof x === "object" && x !== null) : [];
const said = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const plain = (part: string) => {
  try {
    return decodeURIComponent(part.replaceAll("+", " "));
  } catch {
    return part;
  }
};
// The copy of a person's data Spotify sends: `Playlist1.json` holds playlists,
// `YourLibrary.json` the songs they liked.  It gives no lengths.
const spotifyData = (text: string): ReadonlyArray<SongList> => {
  let data: Obj;
  try {
    data = Object(JSON.parse(text)) as Obj;
  } catch {
    return [];
  }
  const lists = objects(data["playlists"]).map((p) =>
    listOf(
      objects(p["items"]).flatMap((i) => {
        const t = Object(i["track"]) as Obj;
        const title = said(t["trackName"]);
        // A file of the person's own: `spotify:local:<artist>:<album>:<title>:<seconds>`.
        const own = said((Object(i["localTrack"]) as Obj)["uri"])
          .split(":")
          .map(plain);
        return title !== ""
          ? [song(title, said(t["artistName"]))]
          : own[1] === "local" && own[4]
            ? [song(own[4], own[2] ?? "")]
            : [];
      }),
      said(p["name"]),
    ),
  );
  const liked = objects(data["tracks"]).flatMap((t) => {
    const [title, artist] = [said(t["track"]), said(t["artist"])];
    return title === "" || artist === "" ? [] : [song(title, artist)];
  });
  return [...lists, ...(liked.length === 0 ? [] : [listOf(liked)])].filter(
    (l) => l.songs.length > 0,
  );
};

const isSpreadsheet = (file: string) => /\.(?:xlsx?|xlsm|ods|numbers)$/i.test(file);
// The files of a ZIP that may be song lists: tables, and of Spotify's data
// those with playlists or liked songs, never the history of what was played.
const mayHoldSongs = (path: string) =>
  !path.startsWith("__MACOSX/") &&
  (/\.(?:csv|tsv)$|(?:^|\/)(?:Playlist\d*|YourLibrary)\.json$/i.test(path) || isSpreadsheet(path));
// A small ZIP may unpack to more than the memory there is, and reading a
// table takes many times its size.  Exportify's holds a song in 500 bytes, so
// this is some 65,000 songs; the files of a larger one open unpacked.
const UNPACKED_MAX = 32 * 1024 * 1024;
// A ZIP made on a Mac doesn't say that its names are in UTF-8, and then each
// byte of one reads as a letter.
const nameOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (/[^\0-\xff]/.test(name)) return name;
  const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0));
  return isReadable(bytes) ? textOf(bytes) : name;
};

/**
 * The files in a ZIP that may be song lists, each to be read as `songsIn`
 * reads a file; none where it can't be opened, as one cut short, locked by a
 * password or too large.  A spreadsheet's come without its bytes, since no
 * one reads them.  Undefined for `file` that is no ZIP, or a spreadsheet,
 * which is one inside.
 */
export const unzipped = (
  file: string,
  bytes: Uint8Array,
): ReadonlyArray<{ readonly file: string; readonly bytes: Uint8Array }> | undefined => {
  const starts = String.fromCharCode(...bytes.subarray(0, 4));
  if (isSpreadsheet(file) || (starts !== "PK\x03\x04" && starts !== "PK\x05\x06")) return undefined;
  const paths = new Set<string>();
  let listed = 0;
  let left = UNPACKED_MAX;
  try {
    const files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        // A listing entry takes 46 bytes at least: a ZIP that names more
        // of them than fit would be read for minutes.
        if (++listed > bytes.length / 46) throw new Error("lists more files than it has");
        if (!mayHoldSongs(name)) return false;
        if (paths.has(name)) throw new Error("two files of one name");
        paths.add(name);
        if (isSpreadsheet(name)) return false;
        left -= originalSize;
        if (left < 0) throw new Error("too large");
        return true;
      },
    });
    return [...paths].map((p) => ({ file: nameOf(p), bytes: files[p] ?? new Uint8Array() }));
  } catch {
    return [];
  }
};

/** A file's name without its ending, which names the list in it. */
export const stemOf = (file: string): string => file.replace(/\.\w+$/, "");

/**
 * The song lists in the file named `file`; its ending says what it is meant to
 * be.  Any text gives its lines as names, so a caller asks only of a file
 * meant for it.
 */
export const songsIn = (file: string, bytes: Uint8Array): SongFile => {
  const inside = unzipped(file, bytes);
  if (inside === undefined) return songsOf(file, bytes);
  const all = inside.map((f) => ({ file: f.file, ...songsOf(f.file, f.bytes) }));
  const read = all.flatMap((f) => ("lists" in f ? [f] : []));
  const unread = all.flatMap((f) => ("lacks" in f && f.lacks !== undefined ? [f.file] : []));
  if (read.length === 0) return { lacks: "unpacking" };
  return {
    lists: read.flatMap((f) => f.lists.map((l) => ({ name: stemOf(f.file), ...l }))),
    by: (["lines", "titles"] as const).find((by) => read.some((r) => r.by === by)) ?? "songs",
    ...(unread.length === 0 ? {} : { unread }),
  };
};

// One file's, a ZIP's never opened.
const songsOf = (file: string, bytes: Uint8Array): SongFile => {
  if (isSpreadsheet(file) || !isReadable(bytes)) return { lacks: "saving" };
  const text = textOf(bytes);
  if (/\.json$/i.test(file) || /^\s*[{[]/.test(text)) {
    const lists = spotifyData(text);
    if (lists.length > 0) return { lists, by: "songs" };
    if (/\.json$/i.test(file)) return { lacks: "columns" };
  }
  const rows = rowsOf(text);
  const read = table(rows);
  if (read !== undefined && read.songs.length > 0)
    return { lists: [{ songs: read.songs }], by: read.artists ? "songs" : "titles" };
  // A list, whose first line may be its heading; a table's one column is one too.
  const csv = /\.(?:csv|tsv)$/i.test(file);
  if (csv && read !== undefined) return {};
  if (csv && rows.some((r) => r.length > 1)) return { lacks: "columns" };
  const lines = csv ? rows.map((r) => r[0]!) : text.split(/\r\n?|\n/);
  const first = lines.findIndex((l) => l.trim() !== "");
  const headed = first >= 0 && TITLE.includes(headingOf(lines[first]!));
  const songs = namesIn((headed ? lines.slice(first + 1) : lines).join("\n"));
  return songs.length === 0 ? {} : { lists: [{ songs }], by: headed ? "titles" : "lines" };
};
