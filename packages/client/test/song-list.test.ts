// The songs in a file a person gives. Exportify's tables are hand-written by
// the rules its own code writes them by (`PlaylistExporter.tsx` at d8eaeb9:
// every value in double quotes, those in it doubled, each artist's commas
// after a backslash), with its headings in English and Japanese; the other
// one's by its README, and Spotify's data by published descriptions of it.
// The songs are made up.
import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { songsIn } from "../src/song-list.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const row = (...cells: ReadonlyArray<string>) =>
  cells.map((c) => `"${c.replaceAll('"', '""')}"`).join(",");
const exportify = (headings: ReadonlyArray<string>) =>
  [
    row(...headings),
    ...[
      ['Ночной "поезд"', "Анна Вале, Bo Li", "221000"],
      ["Paper Moon", "Ana\\, The Fox, Bo Li", "200500"],
      ["", "Nobody", "1"],
    ].map(([title, artists, ms], i) =>
      row(
        `spotify:track:${i}`,
        title!,
        "spotify:artist:1, spotify:artist:2",
        artists!,
        `spotify:album:${i}`,
        "Album, with a comma",
        "spotify:artist:1",
        "Анна Вале",
        "2009-01-01",
        "https://i.scdn.co/image/1",
        "1",
        String(i),
        ms!,
        "https://p.scdn.co/mp3-preview/1",
        "false",
        "40",
        "XX0000000001",
      ),
    ),
  ].join("\n");
const songs = [
  { words: 'Анна Вале - Ночной "поезд"', length: 221_000 },
  { words: "Ana, The Fox - Paper Moon", length: 200_500 },
];

it("reads the songs of a playlist Exportify saved, whatever language its headings are in, each by its first artist, its title and its length", () => {
  const english = ["Track URI", "Track Name", "Artist URI(s)", "Artist Name(s)", "Album URI"];
  const rest = ["Album Name", "Album Artist URI(s)", "Album Artist Name(s)", "Album Release Date"];
  const last = ["Album Image URL", "Disc Number", "Track Number", "Track Duration (ms)"];
  expect(songsIn("road.csv", bytes(exportify([...english, ...rest, ...last])))).toEqual({
    lists: [{ songs }],
    by: "songs",
  });
  const japanese = [
    "トラックURI",
    "トラック名",
    "アーティストURI",
    "アーティスト名",
    "アルバムURI",
  ];
  expect(songsIn("road.csv", bytes(exportify(japanese)))).toEqual({
    lists: [{ songs: songs.map(({ words }) => ({ words })) }],
    by: "songs",
  });
  // A language it gained since.
  expect(songsIn("road.csv", bytes(exportify(["a", "b", "c", "d"])))).toEqual({
    lists: [{ songs }],
    by: "songs",
  });
});

it("reads each song list in a ZIP by its file's name or its own, as Exportify saves every playlist at once and Spotify sends a person's data, and nothing else in it", () => {
  const table = bytes(exportify(["Track URI", "Track Name", "Artist URI(s)", "Artist Name(s)"]));
  const albums = "Album URI,Album Name,Artist URI(s)\nspotify:album:1,Hits,spotify:artist:1\n";
  const saved = zipSync({
    "road_trip.csv": table,
    "road_trip (1).csv": table,
    "saved_albums.csv": bytes(albums),
    "empty_list.csv": bytes('"Track URI","Track Name","Artist URI(s)","Artist Name(s)"\n'),
    "notes.txt": bytes("Buy milk\n"),
    "__MACOSX/._road_trip.csv": new Uint8Array([0, 5, 22, 7, 0xff]),
  });
  const lengthless = songs.map(({ words }) => ({ words }));
  expect(songsIn("spotify_playlists.zip", saved)).toEqual({
    lists: [
      { name: "road_trip", songs: lengthless },
      { name: "road_trip (1)", songs: lengthless },
    ],
    by: "songs",
    unread: ["saved_albums.csv"],
  });
  const liked = { tracks: [{ track: "Harbour", artist: "Bo Li" }] };
  const playlists = {
    playlists: [
      { name: "Rain", items: [{ track: { trackName: "Paper Moon", artistName: "Ana" } }] },
    ],
  };
  const played = { tracks: [{ track: "Heard once", artist: "Nobody" }] };
  const data = zipSync({
    "Spotify Account Data/Playlist1.json": bytes(JSON.stringify(playlists)),
    "Spotify Account Data/YourLibrary.json": bytes(JSON.stringify(liked)),
    "Spotify Account Data/StreamingHistory_music_0.json": bytes(JSON.stringify(played)),
  });
  expect(songsIn("my_spotify_data.zip", data)).toEqual({
    lists: [
      { name: "Rain", songs: [{ words: "Ana - Paper Moon" }] },
      { name: "YourLibrary", songs: [{ words: "Bo Li - Harbour" }] },
    ],
    by: "songs",
  });
  const unpacking = { lacks: "unpacking" };
  expect(songsIn("a.zip", zipSync({ "saved_albums.csv": bytes(albums) }))).toEqual(unpacking);
  expect(songsIn("cut.zip", saved.subarray(0, saved.length - 30))).toEqual(unpacking);
  // One that says it holds more files than fit in it is refused at once.
  const many = new Uint8Array(102);
  const view = new DataView(many.buffer);
  many.set([0x50, 0x4b, 3, 4]);
  view.setUint32(4, 0x06064b50, true);
  view.setUint32(36, 0xffffffff, true);
  view.setUint32(60, 0x07064b50, true);
  view.setUint32(68, 4, true);
  view.setUint32(80, 0x06054b50, true);
  expect(songsIn("many.zip", many)).toEqual(unpacking);
});

// A list as its songs' names, one with a length as [words, ms].
const list = (...songs: ReadonlyArray<string | readonly [string, number]>) => ({
  songs: songs.map((x) => (typeof x === "string" ? { words: x } : { words: x[0], length: x[1] })),
});
const reads = (file: string, text: string) => songsIn(file, bytes(text));

it("reads a table of a person's own, its columns in any order and its separator any, by the heading that can only be the title, each song by its artist too", () => {
  const own =
    "My songs\r\nLength;Исполнитель;Название\r\n3:41;Ana, The Fox;Paper Moon\r\n;Bo Li;Harbour\r\n";
  const read = {
    lists: [list(["Ana, The Fox - Paper Moon", 221_000], "Bo Li - Harbour")],
    by: "songs",
  };
  expect(reads("mine.csv", own)).toEqual(read);
  // As Excel saves Unicode text.
  const utf16 = new Uint8Array(Buffer.from(`\uFEFF${own.replaceAll(";", "\t")}`, "utf16le"));
  expect(songsIn("mine.txt", utf16)).toEqual(read);
  // The other Exportify joins artists with semicolons and gives none of their links.
  expect(
    reads(
      "other.csv",
      'Track URI,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms)\nspotify:track:1,Paper Moon,Hits,"Ana, The Fox;Bo Li",2009,221000\n',
    ),
  ).toEqual({ lists: [list(["Ana, The Fox - Paper Moon", 221_000])], by: "songs" });
  // A track's number, and a list's own name, stand under headings a title may have.
  const moon = { lists: [list("Ana - Paper Moon")], by: "songs" };
  expect(reads("a.csv", "Track,Title,Artist\n1,Paper Moon,Ana\n")).toEqual(moon);
  expect(reads("a.csv", "Name,Title,Artist\nMine,Paper Moon,Ana\n")).toEqual(moon);
  expect(reads("a.csv", "Track,Artist\nPaper Moon,Ana\n")).toEqual(moon);
  expect(reads("a.csv", "Name,Artist\nPaper Moon,Ana\n")).toEqual(moon);
  // Nor do lengths no song has count, or a spreadsheet's hours.
  expect(reads("a.csv", "Title,Artist,Length\nPaper Moon,Ana,3.68\n")).toEqual(moon);
  expect(reads("a.csv", "Title,Length\nPaper Moon,3:41:00\nHarbour,4:05:00\n")).toEqual({
    lists: [list(["Paper Moon", 221_000], ["Harbour", 245_000])],
    by: "titles",
  });
  // A quote that is a title's own takes no other row with it.
  expect(
    reads("a.tsv", 'Title\tArtist\n"Weird" Song\tAna\nHarbour\tBo\n"One\tBo\nTwo\tBo\n'),
  ).toEqual({
    lists: [list('Ana - "Weird" Song', "Bo - Harbour", 'Bo - "One', "Bo - Two")],
    by: "songs",
  });
});

it("reads the playlists in the copy of their data Spotify sends, each by its name, with the files of the person's own in them, and the songs they liked", () => {
  const track = (trackName: string, artistName: string) => ({
    track: { trackName, artistName, albumName: "Hits", trackUri: "spotify:track:1" },
    episode: null,
  });
  const local = { track: null, localTrack: { uri: "spotify:local:Ana:Hits:Glass+River:187" } };
  const data = {
    playlists: [
      { name: "Road", items: [track("Paper Moon", "Ana"), local, { track: null, episode: {} }] },
      { name: "Empty", items: [] },
      { name: "Calm", items: [track("Harbour", "Bo Li")] },
    ],
  };
  expect(reads("Playlist1.json", JSON.stringify(data))).toEqual({
    lists: [
      { name: "Road", ...list("Ana - Paper Moon", "Ana - Glass River") },
      { name: "Calm", ...list("Bo Li - Harbour") },
    ],
    by: "songs",
  });
  const liked = { tracks: [{ artist: "Ana", album: "Hits", track: "Paper Moon", uri: "x" }] };
  expect(reads("YourLibrary.json", JSON.stringify(liked))).toEqual({
    lists: [list("Ana - Paper Moon")],
    by: "songs",
  });
});

it("reads a plain list, one song a line, and says what a file it can read none from lacks, never taking other names, albums or a picture for songs", () => {
  const lists = [list("Paper Moon", "Hello, Harbour")];
  expect(reads("list.txt", "1. Paper Moon\n2. Hello, Harbour\n")).toEqual({ lists, by: "lines" });
  expect(reads("list.csv", 'Song\nPaper Moon\n"Hello, Harbour"\n')).toEqual({
    lists,
    by: "titles",
  });
  // Headings other tables have too say nothing sure of songs.
  expect(reads("diary.csv", "Title,By,Date\nFire Bob,Ana,Friday\n")).toMatchObject({
    by: "titles",
  });
  expect(reads("a.csv", "PK,Title,Artist\n1,Paper Moon,Ana\n")).toMatchObject({ by: "songs" });
  const columns = { lacks: "columns" };
  expect(reads("sales.csv", "Month,Sum\nMay,12\n")).toEqual(columns);
  expect(reads("contacts.csv", "Name,Phone\nAna,12\n")).toEqual(columns);
  expect(reads("logins.csv", "name,url,username,password\nBank,https://x.test,a,b\n")).toEqual(
    columns,
  );
  const album = "Added,Name,Artists,Album\nspotify:album:1,Ana,spotify:artist:1,Hits\n";
  expect(reads("saved_albums.csv", album.replace("Name", "x").replace("Artists", "y"))).toEqual(
    columns,
  );
  expect(reads("settings.json", '{"a":1}')).toEqual(columns);
  expect(reads("cut.json", '{"playlists":[')).toEqual(columns);
  expect(reads("all.zip", "PK\u0003\u0004")).toEqual({ lacks: "unpacking" });
  const saving = { lacks: "saving" };
  expect(reads("songs.xlsx", "PK\u0003\u0004")).toEqual(saving);
  // As Excel's plain CSV writes it on Windows.
  const old = new Uint8Array(Buffer.from("Title,Artist\nMädchen,Björn\n", "latin1"));
  expect(songsIn("old.csv", old)).toEqual(saving);
  expect(songsIn("picture.txt", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))).toEqual(saving);
  expect(reads("empty.txt", "\n")).toEqual({});
});
