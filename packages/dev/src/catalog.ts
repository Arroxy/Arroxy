// What the fixture site serves under every dev scenario: one catalog, so
// on any scenario a person can also paste any other link of it, such as
// http://fixture.test/item/song.  Hand-written, from the fixture site's own
// items (@arroxy/fixture-site/site), which model a video site's, a music
// site's and an image site's.  Its bytes are no real media and no tool is
// set up, so a download that needs a pass can't finish; a plain file can.

import * as fixture from "@arroxy/fixture-site/site";
import { artwork, palettes } from "./artwork.ts";

// A small file per id, so hundreds of them stay light: one video part and no
// sound, so a profile of Audio only turns each away.
const small = (id: string) => fixture.item(id, 16 * 1024);
// A file that is no video, straight behind its link, and a site's page to sign in.
const served = (id: string, title: string, ext: string, type: string, size: number) => {
  const file = fixture.item(id, size);
  return {
    ...file,
    title,
    formats: file.formats.map((f) => ({
      ...f,
      ext,
      type,
      get bytes() {
        return file.bytes;
      },
    })),
  };
};
// A video that is one muxed format, picture and sound, as a site serves a short
// clip: a video profile takes it, and with no tool set up it can't finish, so
// the lists whose entries are given other video profiles are of these.
const clip = (id: string, title: string): fixture.Item => {
  const file = fixture.item(id, 16 * 1024);
  return Object.assign(file, {
    title,
    formats: [
      {
        id: "clip",
        ext: "mp4",
        type: "video/mp4",
        get bytes() {
          return file.bytes;
        },
        video: { width: 1280, height: 720, fps: 30, codec: "avc1.64001f" },
        audio: { codec: "mp4a.40.2", channels: 2, bitrate: 128_000 },
      },
    ],
  });
};
const numbered = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(3, "0")}`);
const playlist = numbered("p", 5);
const big = numbered("b", 300);
const clipBig = numbered("c", 300);
// More than the thousand past which the core asks the person's yes to a list's size.
const huge = numbered("h", 1100);
// A Mix of fifty, which turns at each listing, and an album of eight tracks.
const mix = numbered("m", 50);
const dated = numbered("d", 60);
const album = numbered("t", 8);
// Members-only videos, and files each listed as bigger than any disk, for
// the queue at scale (scenarios/queueAtScale.ts).
const membersOnly = numbered("s", 30);
const oversize = numbered("o", 20);
// A file whose listing gives it a size no disk has free, so a download of it
// waits for room in its folder; its bytes are few, as it is never fetched.
const tooBig = (id: string): fixture.Item => {
  const file = small(id);
  return {
    ...file,
    title: `Fixture ${id}, too big for any disk`,
    formats: file.formats.map((f) => ({ ...f, listedSize: 2 ** 50 })),
  };
};
// What a listing shows of a video past its title: how long it runs and when it went up, in no
// order, so a date order and a position order differ.
const shown = (i: number) => ({
  duration: 45 + ((i * 37) % 600),
  date: new Date(Date.UTC(2026, 7, 25) - ((i * 13) % 90) * 86_400_000).toISOString().slice(0, 10),
});
// Videos to pick a part of: a course of 3:22:50 in 19 chapters, as a video
// site lists a long one, the first unnumbered and the rest numbered in
// their titles (modeled on a real course's description); a talk of 42:17
// with no chapters; a video whose site gives no length; and a clip, 1:30 to
// 1:45 of a 12:00 stream, as a video site's clip link names its stretch.
const clock = (t: string) =>
  t
    .split(":")
    .map(Number)
    .reduce((a, n) => a * 60 + n, 0);
const courseChapters = [
  ["Introduction", "0:00"],
  ["01- Epic Games Launcher, Unreal Engine Installation, Interface & Navigation", "1:04"],
  ["02- Levels & Sub Levels", "37:19"],
  ["03- Blocking, Third Person Character, Camera", "48:07"],
  ["04- Quixel Megascans Library, Material Instances and LODs", "1:02:01"],
  ["05- Nanite", "1:25:53"],
  ["06- Modular Design And Engine Optimization", "1:30:54"],
  [
    "07- Organizing Your 3D Scene Efficiently, Grouping, Parenting and packed level actor",
    "1:46:00",
  ],
  ["08- Pattern Tools", "1:55:58"],
  ["09- Landscape", "2:02:01"],
  ["10- Water", "2:15:13"],
  ["11- 3D Kitbashing", "2:20:33"],
  ["12- Adding, Importing, and Scattering Props, Asset Migration Guide", "2:25:29"],
  ["13- Assets Color Adjustments", "2:32:03"],
  ["14- Foliage Tools", "2:37:09"],
  ["15- Decals", "2:53:31"],
  ["16- Layers", "3:01:15"],
  ["17- Lighting", "3:03:18"],
  ["18- Sequencer & Camera Movement", "3:17:09"],
] as const;
const courseLength = clock("3:22:50");
const partItems = (): ReadonlyArray<fixture.Item> => [
  {
    ...fixture.video("course"),
    title: "Unreal Engine 5 for Beginners: full course",
    duration: courseLength,
    chapters: courseChapters.map(([title, start], i) => ({
      title,
      start: clock(start),
      end: i + 1 < courseChapters.length ? clock(courseChapters[i + 1]![1]) : courseLength,
    })),
  },
  { ...fixture.video("talk"), title: "A talk with no chapters", duration: clock("42:17") },
  { ...fixture.video("nolength"), title: "A video whose length its site doesn't say" },
  {
    ...fixture.video("clip"),
    title: "A clip of a stream",
    duration: clock("12:00"),
    clip: { start: 90, end: 105 },
  },
];

// What the README's screenshots show (scenarios/readme.ts): plain titles and
// channels, invented for it and naming no one, on the fixture's own bytes
// and drawn thumbnails (artwork.ts).
// Small, as a few-minute clip's file: the site makes each file's bytes in
// memory, and the scenario's test downloads them on a runner shared with
// the rest of the suite.
const MB = 1024 * 1024;
type Sky = keyof typeof palettes;
type ReadmeFile = {
  readonly id: string;
  readonly title: string;
  readonly by: string;
  readonly size: number;
  readonly sky: Sky;
};
// A drawn landscape (artwork.ts) in the sky that fits its title, drawn on
// its first read: drawing them all took half the catalog's build, which
// every scenario's site waits for, and only the README's scenarios show one.
const drawn = (id: string, sky: Sky): ReadonlyArray<fixture.Thumbnail> => {
  let made: Uint8Array | undefined;
  return [
    {
      id: "art",
      ext: "png",
      type: "image/png",
      width: 320,
      height: 180,
      get bytes() {
        return (made ??= artwork(id, palettes[sky]));
      },
    },
  ];
};
const readmeFile = (f: ReadmeFile): fixture.Item =>
  Object.assign(fixture.item(f.id, Math.round(f.size)), {
    title: f.title,
    catalog: { uploader: f.by },
    thumbnails: drawn(f.id, f.sky),
  } satisfies Partial<fixture.Item>);
/** The README's plain files, and its playlist and the lessons in it. */
export const readme = {
  done: [
    {
      id: "r-bread",
      title: "Making bread at home",
      by: "Home Baking",
      size: 2.3 * MB,
      sky: "sunset",
    },
    { id: "r-maps", title: "A short history of maps", by: "Map Room", size: 4.1 * MB, sky: "dawn" },
    {
      id: "r-garden",
      title: "Spring garden tour",
      by: "Garden Notes",
      size: 1.7 * MB,
      sky: "spring",
    },
    {
      id: "r-lake",
      title: "Morning walk by the lake",
      by: "Lakeside Walks",
      size: 3.2 * MB,
      sky: "morning",
    },
  ],
  running: [
    {
      id: "r-train",
      title: "Night train through the mountains",
      by: "Rail Journeys",
      size: 9.6 * MB,
      sky: "night",
    },
    {
      id: "r-city",
      title: "City lights at blue hour",
      by: "Night Walks",
      size: 7.4 * MB,
      sky: "neon",
    },
  ],
  waiting: [
    {
      id: "r-bicycle",
      title: "How to fix a bicycle chain",
      by: "Bike Shed",
      size: 2.8 * MB,
      sky: "dusk",
    },
    { id: "r-rain", title: "Ten minutes of rain", by: "Quiet Sounds", size: 1.2 * MB, sky: "rain" },
  ],
  // The site's name that reads as a real one's, for links shown to people.
  host: fixture.SHOWN_HOST,
  // What the window calls the site, whatever host a link names it by.
  ownNames: [fixture.HOST, "Fixture site"],
  list: "Guitar for beginners",
  listId: "r-guitar",
  lessons: [
    "Lesson 1: Holding the guitar",
    "Lesson 2: Tuning by ear",
    "Lesson 3: Your first chords",
    "Lesson 4: Strumming patterns",
    "Lesson 5: Your first song",
  ],
  // The playlist whose downloads run, one row in Downloads: `done` of its
  // `count` videos finished, the next stopped partway.
  runningList: {
    id: "r-street",
    title: "Street food around the world",
    by: "Market Table",
    count: 60,
    done: 14,
  },
} as const satisfies {
  readonly done: ReadonlyArray<ReadmeFile>;
  readonly running: ReadonlyArray<ReadmeFile>;
  readonly waiting: ReadonlyArray<ReadmeFile>;
  readonly host: string;
  readonly ownNames: ReadonlyArray<string>;
  readonly list: string;
  readonly listId: string;
  readonly lessons: ReadonlyArray<string>;
  readonly runningList: {
    readonly id: string;
    readonly title: string;
    readonly by: string;
    readonly count: number;
    readonly done: number;
  };
};
/** The Library scenario's course and album: plain files, which finish with no tool. */
export const libraryLists = [
  {
    id: "l-course",
    kind: "playlist",
    title: "Watercolour from zero",
    catalog: { uploader: "Studio Lena" },
    sky: "morning",
    entries: ["Brushes and paper", "Your first wash", "Mixing greens", "Skies", "Wet on wet"],
  },
  {
    id: "l-album",
    kind: "album",
    title: "Dusk",
    catalog: { artist: "Northern Lights" },
    sky: "night",
    entries: ["Low sun", "Long shadows", "First star"],
  },
] as const;
const libraryItems = (): ReadonlyArray<fixture.Item> =>
  libraryLists.flatMap((l) =>
    l.entries.map((title, i) =>
      readmeFile({
        id: `${l.id}${i + 1}`,
        title,
        by: "uploader" in l.catalog ? l.catalog.uploader : l.catalog.artist,
        size: 0.1 * MB,
        sky: lessonSkies[i % lessonSkies.length]!,
      }),
    ),
  );
/** The address id of each video of the README's running playlist, in its order. */
export const readmeRunningIds: ReadonlyArray<string> = Array.from(
  { length: readme.runningList.count },
  (_, i) => `${readme.runningList.id}${i + 1}`,
);
const readmeRunningTitle = (i: number) => `${readme.runningList.title}, part ${i + 1}`;
const lessonSkies: ReadonlyArray<Sky> = ["sunset", "neon", "dusk", "storm", "dawn"];
const readmeLessons = () =>
  readme.lessons.map((title, i) => ({
    ...clip(`r-lesson${i + 1}`, title),
    catalog: { uploader: "Guitar Corner" },
    thumbnails: drawn(`r-lesson${i + 1}`, lessonSkies[i]!),
  }));
// The share card's paste: a video in the channel's playlist that its Explore shows.
const readmeCoast = () =>
  (
    [
      ["Harbour at sunrise", "morning"],
      ["Lighthouse coast at night", "night"],
      ["Fog over the cliffs", "rain"],
      ["Tide pools at noon", "spring"],
    ] as const
  ).map(([title, sky], i) => ({
    ...clip(`r-coast${i + 1}`, title),
    catalog: { uploader: "Slow Sky Films" },
    thumbnails: drawn(`r-coast${i + 1}`, sky),
  }));
// The README's videos that ask (scenarios/readme.ts, `readmeAsks`): shown
// and never fetched, so each format lists a video's size while its bytes
// stay the fixture's few kilobytes.  Scaled from them, so the formats keep
// their order by size: tens of kilobytes become the tens to hundreds of
// megabytes of a video some minutes long; one listed as an estimate or as
// none stays so.
const shownSizes = (item: fixture.Item): fixture.Item => ({
  ...item,
  formats: item.formats.map((f) => ({
    ...f,
    listedSize: typeof f.listedSize === "string" ? f.listedSize : f.bytes.length * 2600,
  })),
});
const asked = (item: fixture.Item, title: string, by: string, sky: Sky): fixture.Item =>
  shownSizes({
    ...item,
    title,
    catalog: { ...item.catalog, uploader: by },
    thumbnails: drawn(item.id, sky),
  });
const drawingChapters = [
  ["Welcome", "0:00"],
  ["Holding the pencil", "2:40"],
  ["Lines and shapes", "9:15"],
  ["Light and shadow", "21:30"],
  ["Drawing a still life", "34:05"],
  ["Faces in proportion", "48:20"],
  ["Sketching outdoors", "1:01:10"],
  ["Your first finished drawing", "1:08:45"],
] as const;
const drawingLength = clock("1:15:30");
/** The README's videos that ask, by what each shows. */
export const readmeAsked = {
  quality: { id: "r-aurora", title: "Northern lights over the fjord" },
  sound: { id: "r-oldtown", title: "A walk through the old town" },
  dolby: { id: "r-concert", title: "Live from the harbour stage" },
  part: { id: "r-course", title: "Drawing for beginners: full course" },
} as const;
// `item` with an 8K rung above its 4K one, as a video site lists one: AV1
// alone, in SDR and HDR, at about twice 4K's size.
const in8K = (item: fixture.Item): fixture.Item => ({
  ...item,
  formats: [
    ...item.formats
      .filter((f) => f.id === "2160-av1" || f.id === "2160-av1-hdr")
      .map((f) => ({
        ...f,
        id: f.id.replace("2160", "4320"),
        bytes: new Uint8Array(f.bytes.length * 2),
        video: { ...f.video!, width: 7680, height: 4320 },
      })),
    ...item.formats,
  ],
});
const readmeAskedItems = (): ReadonlyArray<fixture.Item> => [
  asked(
    in8K(fixture.video(readmeAsked.quality.id)),
    readmeAsked.quality.title,
    "Arctic Skies",
    "night",
  ),
  asked(fixture.dubbedMany(readmeAsked.sound.id), readmeAsked.sound.title, "City Walks", "sunset"),
  asked(
    fixture.dolbySound(readmeAsked.dolby.id),
    readmeAsked.dolby.title,
    "Harbour Sessions",
    "neon",
  ),
  {
    ...asked(fixture.video(readmeAsked.part.id), readmeAsked.part.title, "Sketchbook", "dawn"),
    duration: drawingLength,
    chapters: drawingChapters.map(([title, start], i) => ({
      title,
      start: clock(start),
      end: i + 1 < drawingChapters.length ? clock(drawingChapters[i + 1]![1]) : drawingLength,
    })),
  },
];
const readmeItems = (
  lessons: ReadonlyArray<fixture.Item>,
  coast: ReadonlyArray<fixture.Item>,
): ReadonlyArray<fixture.Item> => [
  ...[...readme.done, ...readme.running, ...readme.waiting].map(readmeFile),
  ...readmeRunningIds.map((id, i) =>
    readmeFile({
      id,
      title: readmeRunningTitle(i),
      by: readme.runningList.by,
      size: 0.1 * MB,
      sky: lessonSkies[i % lessonSkies.length]!,
    }),
  ),
  ...lessons,
  ...coast,
  ...readmeAskedItems(),
];

// Two titles long enough that the side pane at its narrowest cuts them, and at its default doesn't.
const bigTitle = (id: string) =>
  id === "b006" || id === "b007" ? `Fixture ${id}, a title that runs longer` : `Fixture ${id}`;

/**
 * The catalog, built on each call: its items' bytes and drawn thumbnails take
 * about half a second, which only the fixture site's process needs, not
 * every `pnpm dev` command that loads the scenarios.
 */
export const catalog = (): {
  readonly items: ReadonlyArray<fixture.Item>;
  readonly options: fixture.Options;
} => {
  const lessons = readmeLessons();
  const coast = readmeCoast();
  return {
    items: [
      // A video in several heights and codecs, with English sound.
      fixture.video("video"),
      // A 360° video with every label a site marks on formats and sound tracks.
      fixture.labelled(),
      // A video with Dolby Digital and Dolby Digital Plus 5.1 sound beside stereo.
      fixture.dolbySound(),
      fixture.song("song"),
      fixture.post("post"),
      ...partItems(),
      // A video with subtitles, chapters and two thumbnails: a row's picture.
      fixture.subtitled(),
      // The same, as the first video the fixture site's channel `watch` lists
      // (@arroxy/pages/fixture), so a row of a page Explore shows plays in its
      // Watch screen. Its third to sixth videos, and its fourteenth, on the
      // second read of its rows, are plain files, so a row can say what Arroxy
      // has of its video; the channel's others are not served.
      { ...fixture.subtitled("watch-0"), title: "Video 1 of watch" },
      ...["watch-2", "watch-3", "watch-4", "watch-5", "watch-13"].map(small),
      // A video with seven sound languages, Stable volume twins and 13 subtitle tracks.
      fixture.dubbedMany(),
      // A live stream, which only its Watch screen plays, as a moving playlist.
      fixture.live(),
      // A video served only with picture and sound together, as archive.org serves one.
      fixture.muxedOnly(),
      // Plain files, which download whole with no pass.
      fixture.item("file"),
      served("plans", "Kite plans", "zip", "application/zip", 2 * 1024 * 1024),
      served("plans-page", "Sign in to see Kite plans", "html", "text/html", 2 * 1024),
      ...numbered("q", 4).map((id) => fixture.item(id)),
      // A plain file whose lookup gets no answer until `release slow`, as a
      // slow site's: what a window shows while Arroxy finds out what a link holds.
      { ...fixture.item("slow"), probeStalls: true },
      ...playlist.map(small),
      ...clipBig.map((id, i) => clip(id, bigTitle(big[i]!))),
      ...big.map((id) => Object.assign(small(id), { title: bigTitle(id) })),
      ...huge.map(small),
      ...dated.map(small),
      ...mix.map(small),
      ...album.map((id, i) => ({
        ...fixture.song(id),
        title: `Fixture track ${i + 1}`,
        catalog: { ...fixture.song(id).catalog, track: i + 1 },
      })),
      // Only a signed-in request sees it, as an age-gated video.
      { ...fixture.item("members"), signIn: true },
      // The same behind a wall that names no reason, so a sign-in is only Arroxy's guess.
      { ...fixture.item("quiet-members"), signIn: true, quietWall: true },
      // A page the site changed, which its downloader can't read.
      { ...fixture.item("changed-page"), changedPage: true },
      // Signed out, the site takes the connection for a bot's.
      { ...fixture.item("turned-away"), turnsAway: true },
      // A live stream that has ended, its recording still being made.
      { ...fixture.item("ended-live"), recording: "processing" as const },
      // Videos only a signed-in request sees, for the browser extension, whose
      // button in a page takes a video and no file.
      ...["members-clip", "members-clip-2"].map((id) => ({
        ...clip(id, "For members"),
        signIn: true as const,
      })),
      ...membersOnly.map((id) => ({
        ...small(id),
        title: `Members-only ${id}`,
        signIn: true as const,
      })),
      ...oversize.map(tooBig),
      ...readmeItems(lessons, coast),
      ...libraryItems(),
    ],
    options: {
      lists: [
        {
          id: "playlist",
          kind: "playlist",
          title: "Fixture playlist",
          counted: true,
          entries: playlist.map((item) => ({ item, title: `Fixture ${item}` })),
        },
        // What the site's own search finds for these words, the same whatever
        // they are: one of its videos goes by the second, none by the third.
        ...["lofi mix", "Fixture p002", "Paper Moon"].map((words, i) => ({
          id: i === 0 ? "search" : `search-${i + 1}`,
          kind: "search" as const,
          title: words,
          words,
          entries: playlist.map((item) => ({ item, title: `Fixture ${item}` })),
        })),
        {
          // The same videos, two to a page, whose pages after the first get
          // no answer until `release slow-list`: a list whose title and total
          // are known while Arroxy hasn't listed it all.
          id: "slow-list",
          kind: "playlist",
          title: "Fixture slow playlist",
          counted: true,
          laterPagesStall: true,
          entries: playlist.map((item) => ({ item, title: `Fixture ${item}` })),
        },
        {
          id: "big-list",
          kind: "playlist",
          title: "Fixture playlist of 300",
          counted: true,
          pageSize: 50,
          entries: big.map((item) => ({ item, title: bigTitle(item) })),
        },
        {
          // The same as clips, which video profiles take.
          id: "big-clip-list",
          kind: "playlist",
          title: "Fixture playlist of 300",
          counted: true,
          pageSize: 50,
          entries: clipBig.map((item, i) => ({ item, title: bigTitle(big[i]!) })),
        },
        {
          // A playlist whose listing shows each video's length and date, and whose owner it names, as
          // a video site's does: its entries need no look-up for them.
          id: "dated-list",
          kind: "playlist",
          title: "Fixture dated playlist",
          catalog: { uploader: "Fixture Channel" },
          counted: true,
          pageSize: 50,
          entries: dated.map((item, i) => ({ item, title: `Fixture ${item}`, ...shown(i) })),
        },
        {
          // A Mix, which a site builds for the viewer and turns at each listing: it counts none, and
          // its places shift.
          id: "mix",
          kind: "mix",
          title: "Fixture Mix",
          changes: true,
          pageSize: 50,
          entries: mix.map((item) => ({ item, title: `Fixture ${item}` })),
        },
        {
          // A Mix longer than a page and than the load limit, as a real one is: it lists whole at once.
          id: "mix-long",
          kind: "mix",
          title: "Fixture long Mix",
          changes: true,
          pageSize: 50,
          entries: big.slice(0, 150).map((item) => ({ item, title: bigTitle(item) })),
        },
        {
          // An album: its entries are tracks.
          id: "album",
          kind: "album",
          title: "Fixture album",
          catalog: { artist: "Fixture Artist" },
          counted: true,
          entries: album.map((item, i) => ({ item, title: `Fixture track ${i + 1}` })),
        },
        {
          // A list its site counts at more than a thousand: Download all asks the person's yes to its size.
          id: "huge-list",
          kind: "playlist",
          title: "Fixture playlist of 1,100",
          counted: true,
          pageSize: 50,
          entries: huge.map((item) => ({ item, title: `Fixture ${item}` })),
        },
        {
          // A channel's uploads, listed newest first with each one's date, as
          // a video site lists them: positions shift with each new upload.  The
          // last two are dated out of listing order, as a premiere's date is.
          id: "uploads",
          kind: "uploads",
          title: "Fixture Channel uploads",
          newestFirst: true,
          counted: true,
          pageSize: 50,
          entries: big.slice(0, 150).map((item, i) => ({
            item,
            title: bigTitle(item),
            date: new Date(Date.UTC(2026, 9, 31 - (i === 148 ? 149 : i === 149 ? 148 : i)))
              .toISOString()
              .slice(0, 10),
          })),
        },
        {
          // The same entries, listed by a site that doesn't say how many it
          // holds: Arroxy can't count what an answer to it starts.
          id: "uncounted",
          kind: "playlist",
          title: "Fixture uncounted playlist",
          pageSize: 50,
          entries: big.map((item) => ({ item, title: bigTitle(item) })),
        },
        {
          // A second list its site doesn't count: two links that each ask
          // the person's yes to their size.
          id: "uncounted-mix",
          kind: "playlist",
          title: "Fixture uncounted mix",
          pageSize: 50,
          entries: big.map((item) => ({ item, title: bigTitle(item) })),
        },
        {
          id: readme.listId,
          kind: "playlist",
          title: readme.list,
          catalog: { uploader: "Guitar Corner" },
          thumbnails: drawn("r-guitar", "sunset"),
          counted: true,
          entries: lessons.map((l, i) => ({ item: l.id, title: l.title, ...shown(i) })),
        },
        {
          id: readme.runningList.id,
          kind: "playlist",
          title: readme.runningList.title,
          catalog: { uploader: readme.runningList.by },
          thumbnails: drawn(readme.runningList.id, "neon"),
          counted: true,
          entries: readmeRunningIds.map((item, i) => ({
            item,
            title: readmeRunningTitle(i),
            ...shown(i),
          })),
        },
        {
          id: "r-coast",
          kind: "playlist",
          title: "Along the coast",
          catalog: { uploader: "Slow Sky Films" },
          thumbnails: drawn("r-coast", "morning"),
          counted: true,
          entries: coast.map((l, i) => ({ item: l.id, title: l.title, ...shown(i) })),
        },
        ...libraryLists.map((l) => ({
          id: l.id,
          kind: l.kind,
          title: l.title,
          catalog: l.catalog,
          thumbnails: drawn(l.id, l.sky),
          counted: true as const,
          entries: l.entries.map((title, i) => ({ item: `${l.id}${i + 1}`, title })),
        })),
        // A channel whose entries are its tabs, each a list: how many to keep
        // counts per tab.
        ...fixture
          .channel(
            "channel",
            {
              videos: playlist.slice(0, 3).map((item) => ({ item, title: `Fixture ${item}` })),
              shorts: playlist.slice(3).map((item) => ({ item, title: `Fixture ${item}` })),
            },
            "Fixture channel",
          )
          // Its owner's name differs from its title, as a channel's does, so its row says by whom.
          .map((l) => (l.id === "channel" ? { ...l, catalog: { uploader: "Fixture Studio" } } : l)),
      ],
    },
  };
};
