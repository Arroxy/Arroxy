// The yt-dlp adapter's listing: what it asks yt-dlp for a walk, and what
// it reports of yt-dlp's output, against hand-written output modeled on
// yt-dlp's source (handwritten.ts) until a run of capture.ts records the
// real output.  The real yt-dlp lists the fixture
// site's feed in listing.tools.test.ts.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Sink, Stream } from "effect";
import { givenLinks } from "@arroxy/dev/givenLinks";
import { tempFolder } from "@arroxy/dev/temp";
import type { HttpClient } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import {
  type Command,
  type Entry,
  type Json,
  type ListHeader,
  type Run,
  Spawner,
  type ToolRef,
  type Walk,
} from "@arroxy/engine/values";
import { ytdlp } from "../src/ytdlp.ts";
import {
  channelRoot,
  discographyRows,
  discographySingles,
  feedRows,
  playlistRows,
  tabRows,
  topicRoot,
  topicUploadsRows,
  youtubeVideo,
} from "./handwritten.ts";

interface Script {
  readonly stdout?: ReadonlyArray<string>;
  readonly stderr?: ReadonlyArray<string>;
  readonly exit?: number;
}
// Each run plays the next script, never a process.  A run for titles in another
// language (`youtube:lang`), which goes beside a listing, plays the last.
const playback = (scripts: ReadonlyArray<Script>) => {
  const commands: Array<Command> = [];
  let played = 0;
  const layer = Layer.merge(
    NodeFileSystem.layer,
    Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const titles = c.args.some((a) => a.startsWith("youtube:lang="));
          const script =
            scripts[titles ? scripts.length - 1 : Math.min(played++, scripts.length - 1)]!;
          commands.push({ ...c, args: givenLinks(c.args, "--batch-file") });
          return {
            stdin: Sink.drain,
            stdout: Stream.fromIterable(script.stdout ?? []),
            stderr: Stream.fromIterable(script.stderr ?? []),
            exit: Effect.succeed(script.exit ?? 0),
          };
        }),
    }),
  );
  return { commands, layer };
};

// Never touched: the scripted spawner runs nothing.
const data = path.join(os.tmpdir(), "arroxy-ytdlp-listing");
const tool = (t: "yt-dlp" | "js-runtime" | "ffmpeg"): ToolRef => ({
  tool: t,
  version: t === "yt-dlp" ? "2026.10.26" : t === "ffmpeg" ? "8.0.1" : "24.11.0",
  dir: path.join(data, "tools", t),
  files: {
    [t === "yt-dlp" ? "yt-dlp" : t === "ffmpeg" ? "ffmpeg" : "node"]: path.join(
      data,
      "tools",
      t,
      t,
    ),
  },
});
const fixed = <A>(a: A) => ({ get: Effect.succeed(a), changes: Stream.empty });
const run: Run = {
  tools: { "yt-dlp": tool("yt-dlp"), "js-runtime": tool("js-runtime") },
  cacheDir: path.join(data, "cache"),
  scratch: tempFolder("ytdlp-scratch"),
  http: {} as HttpClient.HttpClient,
  spacing: fixed<number | undefined>(undefined),
  rate: fixed<number | undefined>(undefined),
};

const lines = (rows: ReadonlyArray<object>, closing?: object) => [
  ...rows.map((r) => JSON.stringify(r)),
  ...(closing === undefined ? [] : [`ARXLIST ${JSON.stringify(closing)}`]),
];

// Probes `link` with `walk` against the scripts, recording the header and
// each batch.  `answer` is the core's answer to the n-th batch (from 1).
const list = (
  link: string,
  scripts: ReadonlyArray<Script>,
  walk: Walk = { filters: [] },
  answer: (n: number, entries: ReadonlyArray<Entry>, cursor: Json) => "more" | "enough" = () =>
    "more",
  titleLanguage?: string,
) => {
  const { commands, layer } = playback(scripts);
  const headers: Array<ListHeader> = [];
  const batches: Array<{
    readonly entries: ReadonlyArray<Entry>;
    readonly cursor: Json;
    readonly last?: boolean;
  }> = [];
  const order: Array<"list" | "entries"> = [];
  const requests: Array<{ readonly n: number; readonly reached?: number }> = [];
  const report: ProbeReport = {
    progress: () => Effect.void,
    notice: () => Effect.void,
    strategy: () => Effect.void,
    waiting: () => Effect.void,
    requests: (n, reached) =>
      Effect.sync(() => void requests.push(reached === undefined ? { n } : { n, reached })),
    list: (h) =>
      Effect.sync(() => {
        headers.push(h);
        order.push("list");
      }),
    entries: (entries, cursor, last) =>
      Effect.sync(() => {
        batches.push({ entries, cursor, ...(last === undefined ? {} : { last }) });
        order.push("entries");
        return answer(batches.length, entries, cursor);
      }),
  };
  return Effect.gen(function* () {
    const inst = yield* ytdlp.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } });
    const result = yield* inst.probe({
      link,
      walk,
      run: titleLanguage === undefined ? run : { ...run, titleLanguage },
      report,
    });
    if (result._tag !== "probed") return yield* Effect.die(result);
    const rows = batches.flatMap((b) => b.entries);
    return { commands, headers, batches, order, rows, requests, result };
  }).pipe(Effect.provide(layer));
};
const flag = (args: ReadonlyArray<string> | undefined, name: string) =>
  args?.flatMap((a, i) => (a === name ? [args[i + 1]] : [])) ?? [];

const PLAYLIST = "https://www.youtube.com/playlist?list=PLfixture";
const VIDEOS = "https://www.youtube.com/@fixturewood/videos";

// Rows as `--playlist-items <from>:` prints them: positions kept, counted
// from 1 again in `playlist_autonumber`.
const fromPosition = (rows: ReadonlyArray<ReturnType<typeof tabRows>[number]>, from: number) =>
  rows
    .filter((r) => r.playlist_index >= from)
    .map((r, i) => ({ ...r, playlist_autonumber: i + 1 }));
// The cursor of a first listing's first batch, the core answering enough,
// and that batch's last position.
const firstCursor = (link: string, rows: ReadonlyArray<object>) =>
  list(link, [{ stdout: lines(rows) }], undefined, () => "enough").pipe(
    Effect.map((r) => ({
      cursor: r.batches[0]!.cursor,
      last: r.batches[0]!.entries.at(-1)!.position,
    })),
  );

// Bug: such a list was taken as listed to its end.  Hand-written from
// yt-dlp's source (youtube/_base.py, `_extract_response`, and `RetryManager`).
it.effect(
  "a list YouTube cuts short with pages that lack their data is tried again from its last row, and one cut there four times in a row ends there",
  () =>
    Effect.gen(function* () {
      const said = "[youtube:tab] Incomplete data received.";
      const stderr = [
        `WARNING: ${said} Retrying (1/3)...`,
        `WARNING: ${said} Giving up after 3 retries`,
      ];
      const rows = tabRows(30);
      const whole = yield* list(VIDEOS, [{ stdout: lines(rows), stderr: stderr.slice(0, 1) }]);
      expect(whole.rows).toHaveLength(30);
      let cursor = undefined as Json | undefined;
      let given = 0;
      const tries: Array<string> = [];
      while (tries.at(-1) !== "ended" && tries.length < 9) {
        const shown = cursor === undefined ? rows : fromPosition(rows, 30);
        const exit = yield* Effect.exit(
          list(
            VIDEOS,
            [{ stdout: lines(shown), stderr }],
            { filters: [], ...(cursor === undefined ? {} : { cursor }) },
            (_, entries, at) => {
              given += entries.length;
              cursor = at;
              return "more";
            },
          ),
        );
        tries.push(exit._tag === "Success" ? "ended" : "again");
      }
      expect({ given, tries }).toEqual({
        given: 30,
        tries: ["again", "again", "again", "again", "ended"],
      });
    }),
);

it.effect("lists from the top when a cursor's row is no longer at its place", () =>
  Effect.gen(function* () {
    const { cursor, last } = yield* firstCursor(VIDEOS, tabRows(120));
    // Two new videos at the top moved every row down two places.
    const fresh = (id: string) => ({
      ...tabRows(1)[0]!,
      id,
      url: `https://www.youtube.com/watch?v=${id}`,
    });
    const moved = [fresh("freshAAAAAA"), fresh("freshBBBBBB"), ...tabRows(120)].map((r, i) => ({
      ...r,
      playlist_index: i + 1,
      playlist_autonumber: i + 1,
    }));
    const { commands, rows, headers } = yield* list(
      VIDEOS,
      [{ stdout: lines(fromPosition(moved, last)) }, { stdout: lines(moved) }],
      { filters: [], cursor },
    );
    expect(commands.map((c) => flag(c.args, "--playlist-items"))).toEqual([[`${last}:`], []]);
    expect(headers).toHaveLength(1);
    expect(rows.map((r) => r.position)).toEqual(Array.from({ length: 122 }, (_, i) => i + 1));
  }),
);

it.effect(
  "marks the batch it sends once yt-dlp has ended as the listing's last, and holds a full batch back until a row follows it",
  () =>
    Effect.gen(function* () {
      // The batches of 50 go as a row after each comes, the rest once
      // yt-dlp has exited, a full batch included.
      for (const [rows, sizes] of [
        [120, [50, 50, 20]],
        [100, [50, 50]],
      ] as const) {
        const { batches } = yield* list(VIDEOS, [{ stdout: lines(tabRows(rows)) }]);
        expect(batches.map((b) => [b.entries.length, b.last])).toEqual(
          sizes.map((n, i) => [n, i === sizes.length - 1]),
        );
      }
    }),
);

// Channels files a tab's entries in a folder named by the tab's uploader,
// so a channel's tabs share one folder only while it is the channel's
// name, not the tab's title.
it.effect("names a channel tab's uploader as its channel, apart from the tab's own title", () =>
  Effect.gen(function* () {
    const { headers } = yield* list(VIDEOS, [{ stdout: lines(tabRows(1)) }]);
    expect(headers).toEqual([
      expect.objectContaining({
        kind: "tab",
        tab: "videos",
        title: "Fixture Woodworks - Videos",
        catalog: { title: "Fixture Woodworks - Videos", uploader: "Fixture Woodworks" },
      }),
    ]);
  }),
);

// A creator's own uploads elsewhere than YouTube, as one flat row of each
// list: hand-written from yt-dlp's source (twitch.py's `TwitchVideosIE` and
// its clips' and collections' extractors, vimeo.py's `VimeoUserIE`,
// `VimeoChannelIE`, `VimeoGroupsIE` and `VimeoWatchLaterIE`, bilibili.py's
// `BilibiliSpaceVideoIE`, niconico.py's `NiconicoUserIE`, each link one of
// their tests' or matching their link patterns): a bare `url` result with
// the list's fields, the list's link as given.  Each is a playlist; only a
// creator's own uploads, in the order the site lists them by default,
// newest first.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["https://www.twitch.tv/spamfish/videos", true],
  ["https://www.twitch.tv/spamfish/profile", true],
  ["https://www.twitch.tv/spamfish/videos?filter=archives&sort=time", true],
  ["https://www.twitch.tv/spamfish/videos?filter=all&sort=views", false],
  ["https://www.twitch.tv/spamfish/videos?filter=clips&range=7d", false],
  ["https://www.twitch.tv/spamfish/videos?filter=collections", false],
  ["https://vimeo.com/nkistudio", true],
  ["https://vimeo.com/nkistudio/videos", true],
  ["https://vimeo.com/channels/tributes", false],
  ["https://vimeo.com/groups/motion", false],
  ["https://vimeo.com/watchlater", false],
  ["https://space.bilibili.com/3985676/video", true],
  ["https://space.bilibili.com/3985676", true],
  ["https://space.bilibili.com/3985676/video?order=click", false],
  ["https://space.bilibili.com/313580179/upload/audio", false],
  ["https://www.nicovideo.jp/user/17690200", true],
  ["https://www.nicovideo.jp/user/17690200/video", true],
  ["https://www.nicovideo.jp/user/17690200/mylist/1", false],
] as const)("lists %s as a playlist, newest first only if %s", ([link, newestFirst]) =>
  Effect.gen(function* () {
    const row = {
      _type: "url",
      id: "v1",
      url: "https://example.org/v1",
      title: "One",
      playlist_count: null,
      playlist: "Its uploads",
      playlist_id: "list1",
      playlist_title: "Its uploads",
      playlist_uploader: null,
      playlist_uploader_id: null,
      playlist_channel: null,
      playlist_channel_id: null,
      playlist_webpage_url: link,
      n_entries: null,
      playlist_index: 1,
      __last_playlist_index: 0,
    };
    const { headers } = yield* list(link, [{ stdout: lines([row]) }]);
    expect(headers).toEqual([expect.objectContaining({ link, kind: "playlist", newestFirst })]);
  }),
);

it.effect("applies a position range at the site, and says which filters it applied", () =>
  Effect.gen(function* () {
    const { commands, result } = yield* list(
      PLAYLIST,
      [{ stdout: lines(playlistRows.slice(2, 4)) }],
      {
        filters: [
          { field: "date", op: "after", value: "2026-01-01" },
          { field: "position", op: "at_least", value: 3 },
          { field: "position", op: "at_most", value: 4 },
        ],
      },
    );
    expect(flag(commands[0]?.args, "--playlist-items")).toEqual(["3:4"]);
    expect(result.appliedAtSite).toEqual([1, 2]);
    // What it declares before any call is what it applies.
    expect(ytdlp.filtersAtSite).toEqual(["position"]);
  }),
);

// A second run's rows, as `titlesBeside` prints them.
const inUkrainian = (
  rows: ReadonlyArray<{ readonly id: string; readonly playlist_index: number }>,
) =>
  rows.map(({ id, playlist_index }) =>
    JSON.stringify({ id, playlist_index, title: `Відео ${id}` }),
  );

it.effect(
  "a YouTube list shows its videos' titles in the person's language, a video's that is in it twice as well, and all else, its own name included, as in English",
  () =>
    Effect.gen(function* () {
      const videos = [...tabRows(120), { ...tabRows(1)[0]!, playlist_index: 121 }];
      const listing = { stdout: lines(videos) };
      const english = yield* list(VIDEOS, [listing]);
      const { rows, headers, batches, commands } = yield* list(
        VIDEOS,
        [listing, { stdout: inUkrainian(videos) }],
        undefined,
        undefined,
        "uk",
      );
      expect(commands.map((c) => flag(c.args, "--extractor-args")).toSorted()).toEqual([
        [],
        ["youtube:lang=uk"],
      ]);
      expect(headers).toEqual(english.headers);
      expect(batches.map((b) => b.cursor)).toEqual(english.batches.map((b) => b.cursor));
      expect(rows).toEqual(
        english.rows.map((e) => ({
          ...e,
          title: `Відео ${videos[e.position - 1]!.id}`,
          englishTitle: e.title,
        })),
      );
    }),
);

it.effect("titles in the person's language that YouTube doesn't give leave a list in English", () =>
  Effect.gen(function* () {
    const listing = { stdout: lines(tabRows(60)) };
    const english = yield* list(VIDEOS, [listing]);
    const { rows } = yield* list(
      VIDEOS,
      [
        listing,
        {
          stdout: inUkrainian(tabRows(1)),
          stderr: ["ERROR: [youtube:tab] HTTP Error 429: Too Many Requests"],
          exit: 1,
        },
      ],
      undefined,
      undefined,
      "uk",
    );
    expect(rows.map((r) => r.title)).toEqual([
      `Відео ${tabRows(1)[0]!.id}`,
      ...english.rows.slice(1).map((r) => r.title),
    ]);
  }),
);

// Real output (test/captured, yt-dlp 2026.10.26, 2026-11-30): a public
// Instagram post of 20 pictures (4 kept), read with no sign-in.  Its
// extractor makes a format of a video alone, so each entry has none, and its
// thumbnails are the picture's sizes, the last the original.
const instagramPost = () => {
  const post = JSON.parse(
    fs.readFileSync(new URL("captured/instagram-post-signed-out.json", import.meta.url), "utf8"),
  ) as { readonly command: ReadonlyArray<string>; readonly stdout: ReadonlyArray<string> };
  return { link: post.command.at(-1)!, stdout: post.stdout };
};
it.effect(
  "reads a signed-out Instagram post of pictures as one item whose parts are its images, each from its original size, not as a list, the post read whole by one run that takes entries with no format",
  () =>
    Effect.gen(function* () {
      const { link, stdout } = instagramPost();
      const { commands, headers, rows, result } = yield* list(link, [{ stdout }]);
      expect(commands).toHaveLength(1);
      expect(commands[0]?.args).toEqual(
        expect.arrayContaining(["--ignore-no-formats-error", "-J"]),
      );
      expect(commands[0]?.args).not.toContain("--flat-playlist");
      expect([headers, rows]).toEqual([[], []]);
      expect(result.probed.offer).toMatchObject({
        link,
        catalog: { title: "Post by nashpromptengineer" },
        parts: [1, 2, 3, 4].map((n) => ({ id: `image:${n}`, kind: "image" })),
        formats: [1, 2, 3, 4].map((n) => ({
          id: String(n),
          carries: [`image:${n}`],
          container: "jpg",
        })),
        outputs: ["media"],
      });
      expect(result.probed.offer.list).toBeUndefined();
      // The earliest `oe` of the pictures' own links (2026-12-05).
      expect(result.probed.staleAt).toBe("2026-12-05T02:38:07Z");
    }),
);

// Hand-written from the capture above: its first entry made a video, as a
// carousel of pictures and one video reads signed out, with the format yt-dlp
// gives a video (`url`, `vcodec`, `acodec`).
it.effect(
  "reads a signed-out Instagram post of pictures and a video as a list of kind post, its images the list's own parts and its video an entry of the post's link",
  () =>
    Effect.gen(function* () {
      const { link, stdout } = instagramPost();
      const info = JSON.parse(stdout[0]!);
      info.entries[0].formats = [
        {
          format_id: "1",
          url: "https://scontent.cdninstagram.com/video.mp4",
          ext: "mp4",
          vcodec: "avc1",
          acodec: "mp4a",
        },
      ];
      info.entries[0].duration = 7;
      const { headers, rows, result } = yield* list(link, [{ stdout: [JSON.stringify(info)] }]);
      expect(headers).toEqual([
        { link, kind: "post", newestFirst: false, title: "Post by nashpromptengineer" },
      ]);
      expect(rows.map((r) => [r.position, r.link, r.id, r.isList])).toEqual([
        [1, link, "DgPpxwmMU8l", false],
      ]);
      expect(rows[0]?.probed?.offer.parts.map((p) => p.id)).toEqual(["picture", "sound:und"]);
      // The images are the post's own, numbered from its first picture.
      expect(result.probed.offer).toMatchObject({
        link,
        parts: [2, 3, 4].map((n) => ({ id: `image:${n - 1}`, kind: "image" })),
        list: { link, kind: "post" },
      });
    }),
);

it.effect(
  "does not read a signed-out Instagram post with an entry that is neither a picture nor a video with a format, which would be left out of it without a word",
  () =>
    Effect.gen(function* () {
      const { link, stdout } = instagramPost();
      const info = JSON.parse(stdout[0]!);
      // A video the extractor found no format for has a duration.
      info.entries[0].duration = 7;
      const failed = yield* Effect.flip(list(link, [{ stdout: [JSON.stringify(info)] }]));
      expect(failed).toMatchObject({
        _tag: "engine_error",
        code: "post_unreadable",
        class: { _tag: "downloader", why: "answered" },
      });
    }),
);

it.effect("reads a signed-out Instagram reel, which is one video, as the item it is", () =>
  Effect.gen(function* () {
    const reel = "https://www.instagram.com/reel/DgReel00001/";
    const info = {
      ...JSON.parse(instagramPost().stdout[0]!),
      _type: "video",
      id: "DgReel00001",
      webpage_url: reel,
      entries: undefined,
      duration: 12,
      formats: [
        {
          format_id: "1",
          url: "https://scontent.cdninstagram.com/reel.mp4",
          ext: "mp4",
          vcodec: "avc1",
          acodec: "mp4a",
          height: 1280,
          width: 720,
        },
      ],
    };
    const { headers, result } = yield* list(reel, [{ stdout: [JSON.stringify(info)] }]);
    expect(headers).toEqual([]);
    expect(result.probed.offer).toMatchObject({
      link: reel,
      parts: [{ id: "picture" }, { id: "sound:und" }],
      formats: [{ id: "1", container: "mp4", height: 1280 }],
    });
    expect(result.probed.offer.list).toBeUndefined();
  }),
);

it.effect("lists a channel's root as its tabs, each its own link under the channel's id", () =>
  Effect.gen(function* () {
    const wood = "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA";
    const woodPage = { stdout: [JSON.stringify(channelRoot)] };
    // yt-dlp itself walks a YouTube Music artist's link as the plain
    // channel's uploads, with no Releases tab (captured too, not kept).
    const artist = JSON.parse(
      fs.readFileSync(new URL("captured/youtube-music-artist-page.json", import.meta.url), "utf8"),
    ) as { readonly command: ReadonlyArray<string>; readonly stdout: ReadonlyArray<string> };
    // By its handle, its id, or YouTube Music's page of it, the one channel.
    for (const [link, page, channel, title] of [
      ["https://www.youtube.com/@fixturewood", woodPage, wood, "Fixture Woodworks"],
      [wood, woodPage, wood, "Fixture Woodworks"],
      [
        "https://music.youtube.com/browse/UCfixturewoodAAAAAAAAAAA",
        woodPage,
        wood,
        "Fixture Woodworks",
      ],
      [
        artist.command.at(-1)!,
        { stdout: artist.stdout },
        "https://www.youtube.com/channel/UCfixtureartistAAAAAAAAA",
        "Marlow Finch",
      ],
    ] as const) {
      const { commands, headers, rows } = yield* list(link, [page]);
      // Only the channel's own page: no tab is listed.
      expect([link, flag(commands[0]?.args, "--playlist-items")]).toEqual([link, ["0"]]);
      expect(headers).toEqual([
        {
          link: channel,
          kind: "channel",
          newestFirst: false,
          title,
          catalog: { title, uploader: title },
        },
      ]);
      expect(rows.map((r) => [r.link, r.isList, r.listKind, r.tab])).toEqual(
        ["videos", "shorts", "streams", "releases", "podcasts", "playlists"].map((t) => [
          `${channel}/${t}`,
          true,
          "tab",
          t,
        ]),
      );
    }
  }),
);

// yt-dlp reads a hashtag's page as a list of the videos tagged with it, by
// relevance, not newest first.
it.effect("lists a hashtag's page as a playlist, never a search, from a captured walk", () =>
  Effect.gen(function* () {
    const walk = JSON.parse(
      fs.readFileSync(new URL("captured/youtube-hashtag-listing.json", import.meta.url), "utf8"),
    ) as { readonly command: ReadonlyArray<string>; readonly stdout: ReadonlyArray<string> };
    const link = walk.command.at(-1)!;
    const { headers, rows } = yield* list(link, [{ stdout: walk.stdout }]);
    expect(headers.map((h) => [h.link, h.kind, h.newestFirst])).toEqual([
      ["https://www.youtube.com/hashtag/blender", "playlist", false],
    ]);
    expect(rows.slice(0, 2).map((r) => r.link)).toEqual([
      "https://www.youtube.com/watch?v=ztKrCt-j9wY",
      "https://www.youtube.com/watch?v=8x4Fn3eFV3k",
    ]);
  }),
);

// Bug: a TikTok profile's listing named no account, which its list is keyed by, so no
// profile could be downloaded.  yt-dlp ids the profile by its `secUid`, gallery-dl by
// the account's number, which yt-dlp gives on each of its videos.  Hand-written to the
// rows yt-dlp 2026.12.12 printed for a profile on 2026-12-31.
it.effect(
  "a TikTok profile is listed under its account's number, the id gallery-dl gives it, and is left to gallery-dl where no video says it",
  () =>
    Effect.gen(function* () {
      const link = "https://www.tiktok.com/@fixture.wood";
      const row = (id: string, n: number, by: object) => ({
        _type: "url",
        ie_key: "TikTok",
        extractor_key: "TikTok",
        id,
        url: `${link}/video/${id}`,
        webpage_url: `${link}/video/${id}`,
        title: `a plank ${n}`,
        playlist_id: "MS4wLjABAAAAfixture-wood",
        playlist_title: "fixture.wood",
        playlist_webpage_url: link,
        playlist_index: n,
        ...by,
      });
      const own = { channel_id: "MS4wLjABAAAAfixture-wood", uploader_id: "6900000000000000001" };
      const listing = (rows: ReadonlyArray<object>) =>
        Effect.exit(
          Effect.map(
            list(link, [{ stdout: lines(rows, { _type: "playlist", id: own.channel_id }) }], {
              filters: [],
              account: true,
            }),
            ({ headers }) => headers.map((h) => h.account),
          ),
        );
      const by = (o: object) => listing([row("7600000000000000001", 1, { ...own, ...o })]);
      expect(yield* by({})).toMatchObject({ _tag: "Success", value: ["6900000000000000001"] });
      // Named by no other account's number, nor by the video's, which yt-dlp gives where
      // TikTok names no author, a profile is left to gallery-dl, as an empty listing is.
      for (const ended of [
        yield* by({ channel_id: "MS4wLjABAAAAsomeone-else" }),
        yield* by({ uploader_id: "7600000000000000001" }),
        yield* listing([]),
      ])
        expect(JSON.stringify(ended)).toContain('"class":{"_tag":"downloader","why":"nothing"}');
    }),
);

// yt-dlp reads no search page of SoundCloud's, only its own `scsearch`
// address, which no browser opens and which would key the search apart from
// its link.
it.effect(
  "lists a SoundCloud search, of everything or of tracks, by yt-dlp's own search, as a search under the site's link, each track by its page, from a captured walk",
  () =>
    Effect.gen(function* () {
      const walk = JSON.parse(
        fs.readFileSync(
          new URL("captured/soundcloud-search-listing.json", import.meta.url),
          "utf8",
        ),
      ) as { readonly command: ReadonlyArray<string>; readonly stdout: ReadonlyArray<string> };
      const link = "https://soundcloud.com/search/sounds?q=glaring+lamps";
      const closing = walk.stdout.slice(-1);
      // Words yt-dlp gives back otherwise spaced still name the search asked for.
      const spaced = "https://soundcloud.com/search/sounds?q=song+%231";
      const { headers: own } = yield* list(spaced, [
        { stdout: closing.map((l) => l.replaceAll("glaring lamps", "song#1")) },
      ]);
      expect(own).toMatchObject([{ link: spaced, kind: "search", title: "song #1" }]);
      for (const [asked, stdout] of [
        [link, walk.stdout],
        ["https://soundcloud.com/search?q=glaring%20lamps", walk.stdout],
        [link, closing], // it found nothing
      ] as const) {
        const { commands, headers, rows } = yield* list(asked, [{ stdout }]);
        expect(commands.map((c) => c.args.at(-1))).toEqual([walk.command.at(-1)]);
        expect(headers).toEqual([
          {
            link,
            kind: "search",
            newestFirst: false,
            title: "glaring lamps",
            catalog: { title: "glaring lamps" },
          },
        ]);
        expect(rows.map((r) => [r.link, r.siteId, r.isList, r.duration])).toEqual(
          stdout === closing
            ? []
            : [
                ["https://soundcloud.com/themondayz/glaring-lamps", "719277655", false, 201_619],
                [
                  "https://soundcloud.com/themondayz/the-mondayz-maralia-glaring",
                  "826958165",
                  false,
                  30_000,
                ],
              ],
        );
      }
    }),
);

it.effect("lists a Topic channel's uploads as its Videos tab, which it lacks", () =>
  Effect.gen(function* () {
    const topic = "https://www.youtube.com/channel/UCfixturetopicAAAAAAAAAA";
    const uploads = "https://www.youtube.com/playlist?list=UUfixturetopicAAAAAAAAAA";
    const missing = {
      exit: 1,
      stderr: ["ERROR: [youtube:tab] @fixturetopic: This channel does not have a videos tab"],
    };
    const tab = { link: `${topic}/videos`, kind: "tab", tab: "videos", newestFirst: true };
    // Named by its handle: its id from its own page, then its uploads.
    const byHandle = yield* list("https://www.youtube.com/@fixturetopic/videos", [
      missing,
      { stdout: [JSON.stringify(topicRoot)] },
      { stdout: lines(topicUploadsRows) },
    ]);
    expect(byHandle.commands.map((c) => c.args.at(-1))).toEqual([
      "https://www.youtube.com/@fixturetopic/videos",
      "https://www.youtube.com/@fixturetopic",
      uploads,
    ]);
    expect(byHandle.headers).toEqual([expect.objectContaining(tab)]);
    expect(byHandle.rows.map((r) => [r.position, r.link])).toEqual([
      [1, "https://www.youtube.com/watch?v=topicAAAAAA"],
      [2, "https://www.youtube.com/watch?v=topicBBBBBB"],
    ]);
    // Named by its id: straight to its uploads.
    const byId = yield* list(`${topic}/videos`, [missing, { stdout: lines(topicUploadsRows) }]);
    expect(byId.commands.map((c) => c.args.at(-1))).toEqual([`${topic}/videos`, uploads]);
    expect(byId.headers).toEqual([expect.objectContaining(tab)]);
    // Resumed, it asks for the tab once, then its uploads from the cursor.
    const resumed = yield* list(`${topic}/videos`, [missing, { stdout: lines(topicUploadsRows) }], {
      filters: [],
      cursor: { position: 1, id: "topicAAAAAA" },
    });
    expect(resumed.commands.map((c) => c.args.at(-1))).toEqual([`${topic}/videos`, uploads]);
    expect(resumed.rows.map((r) => r.position)).toEqual([2]);
  }),
);

it.effect(
  "lists a feed newest first, each item's link its enclosure, known by its GUID, with date and episode",
  () =>
    Effect.gen(function* () {
      const { headers, rows, batches } = yield* list("http://media.example.org/feed.xml", [
        { stdout: lines(feedRows) },
      ]);
      // Its cursor names the last item by its GUID too.
      expect(batches.map((b) => b.cursor)).toEqual([{ position: 2, id: "fixture-ep1.m4a" }]);
      expect(headers).toEqual([
        {
          link: "http://media.example.org/feed.xml",
          kind: "feed",
          newestFirst: true,
          total: 2,
          title: "Fixture Podcast",
          catalog: { title: "Fixture Podcast" },
        },
      ]);
      // Each item known in its feed by its GUID, which yt-dlp hands over
      // smuggled in the link, so a link that changes is the same item.
      expect(rows).toEqual([
        {
          link: "http://media.example.org/ep2.m4a",
          id: "fixture-ep2.m4a",
          isList: false,
          position: 1,
          siteNumber: "2",
          date: "2026-11-01",
          title: "Episode 2",
          catalog: { title: "Episode 2", date: "2026-11-01", episode: 2 },
          duration: 1_800_000,
        },
        {
          link: "http://media.example.org/ep1.m4a",
          id: "fixture-ep1.m4a",
          isList: false,
          position: 2,
          siteNumber: "1",
          date: "2026-10-25",
          title: "Episode 1",
          catalog: { title: "Episode 1", date: "2026-10-25", episode: 1 },
          duration: 1_800_000,
        },
      ]);
    }),
);

// The rows are captured: yt-dlp 2026.12.12, 2026-12-26, `--flat-playlist -J` of a
// page made for it with two of Vimeo's embeds, its address since changed.
it.effect(
  "each of a page's several Vimeo videos is asked for with the site it plays on, all its link keeps of the page",
  () =>
    Effect.gen(function* () {
      const page = "https://films.example.org/post?key=1";
      const site = "https://films.example.org/";
      const packed = (link: string, referer: string) =>
        `${link}#${new URLSearchParams({ __youtubedl_smuggle: JSON.stringify({ referer }) })}`;
      const videos = [
        "https://player.vimeo.com/video/505682113?h=0123456789&title=0",
        "https://player.vimeo.com/video/505682114",
      ];
      const rows = videos.map((v, i) => ({
        ie_key: "Vimeo",
        _type: "url",
        // An embed's own fragment comes before what is packed in.
        url: packed(i === 0 ? v : `${v}#t=30s`, page),
        extractor: "vimeo",
        extractor_key: "Vimeo",
        playlist_webpage_url: page,
        playlist_index: i + 1,
      }));
      const listed = yield* list(page, [{ stdout: lines(rows) }]);
      const links = listed.rows.map((r) => r.link);
      const named = encodeURIComponent(site);
      expect(links).toEqual([
        `${videos[0]}&referrer=${named}`,
        `${videos[1]}?referrer=${named}#t=30s`,
      ]);
      for (const [i, link] of links.entries()) {
        const { commands } = yield* list(link, [{ stdout: lines([rows[i]!]) }]);
        expect(commands[0]?.args.at(-1)).toBe(packed(videos[i]!, site));
      }
    }),
);

it.each([
  ["https://www.youtube.com/playlist?list=OLAK5uy_fixture", "album", false],
  ["https://www.youtube.com/playlist?list=UUfixturewoodAAAAAAAAAAA", "uploads", true],
  // A channel's popular uploads, which old Arroxy read as its uploads too.
  ["https://www.youtube.com/playlist?list=PUfixturewoodAAAAAAAAAAA", "uploads", true],
  ["https://www.youtube.com/playlist?list=LL", "liked", true],
  ["https://music.youtube.com/playlist?list=LM", "liked", true],
  ["https://www.youtube.com/playlist?list=WL", "watch_later", false],
  ["https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/streams", "tab", true],
  // YouTube Music's curated playlists, whose ids start as a Mix's do.
  ["https://music.youtube.com/playlist?list=RDCLAK5uy_fixture", "playlist", false],
  // YouTube Music's album page (yt-dlp 2026.10.26's YoutubeTabIE tests).
  ["https://music.youtube.com/browse/MPREb_gTAcphH99wE", "album", false],
  // A made-up shape: YouTube never puts a channel's `UC` id in `list=`.  It
  // guards against a second copy of the id rule that would disagree.
  ["https://www.youtube.com/playlist?list=UCfixturewoodAAAAAAAAAAA", "channel", false],
  ["https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/search?query=desk", "search", false],
] as const)("names %s's list a %s, newest first: %s", (link, kind, newestFirst) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        // An empty list, so only the link and its closing fields name it.
        const { headers } = yield* list(link, [
          { stdout: [`ARXLIST ${JSON.stringify({ _type: "playlist", webpage_url: link })}`] },
        ]);
        expect(headers).toEqual([expect.objectContaining({ link, kind, newestFirst })]);
        // Only a Mix changes at each listing.
        expect(headers[0]?.changes).toBeUndefined();
      }),
    ),
  ),
);

// What yt-dlp 2026.12.12 gives for the pages' own links: an empty list for
// `/podcast/<id>`, the playlist for `/browse/MPSP<id>`, an error for the
// other two (run on 2026-12-23).
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["https://music.youtube.com/show/VLPLfixture", PLAYLIST],
  ["https://music.youtube.com/browse/MPSPPLfixture", PLAYLIST],
  ["https://music.youtube.com/podcast/aBcDeFgHiJk", "https://www.youtube.com/watch?v=aBcDeFgHiJk"],
  [
    "https://music.youtube.com/browse/MPEDaBcDeFgHiJk",
    "https://www.youtube.com/watch?v=aBcDeFgHiJk",
  ],
] as const)(
  "asks yt-dlp for the playlist or video a podcast's page at YouTube Music shows: %s",
  ([page, asked]) =>
    Effect.gen(function* () {
      const { commands, headers } = yield* list(page, [
        { stdout: asked === PLAYLIST ? lines(playlistRows) : [JSON.stringify(youtubeVideo)] },
      ]);
      expect(commands[0]?.args.at(-1)).toBe(asked);
      expect(headers.map((h) => [h.link, h.kind])).toEqual(
        asked === PLAYLIST ? [[PLAYLIST, "playlist"]] : [],
      );
    }),
);

it.effect("probes the item when the walked link turns out to be one", () =>
  Effect.gen(function* () {
    const { headers, rows, result } = yield* list("https://www.youtube.com/watch?v=aBcDeFgHiJk", [
      { stdout: [JSON.stringify(youtubeVideo)] },
    ]);
    expect(headers).toEqual([]);
    expect(rows).toEqual([]);
    expect(result.probed.offer.list).toBeUndefined();
    expect(result.probed.offer.formats.length).toBeGreaterThan(0);
  }),
);

it.effect(
  "keeps a Bandcamp artist's single that can't be resolved, as gone, bare, the page listed; a limit the site sets on any single holds the whole listing",
  () =>
    Effect.gen(function* () {
      const artist = "https://fixture-artist.bandcamp.com/music";
      // yt-dlp's own words for each (its HTTP errors, as `_download_webpage`
      // reports them).
      const gone = (slug: string) =>
        `ERROR: [Bandcamp] ${slug}: Unable to download webpage: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)`;
      const limited = (slug: string) =>
        `ERROR: [Bandcamp] ${slug}: Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429: Too Many Requests>)`;
      const kept = yield* list(artist, [
        { stdout: lines(discographyRows) },
        { stdout: [JSON.stringify(discographySingles[0])], stderr: [gone("low-water")], exit: 1 },
      ]);
      expect(kept.rows.map((r) => [r.isList, r.siteId])).toEqual([
        [true, undefined],
        [false, "2914735402"],
        [false, undefined],
      ]);
      // One run carries on past a single it can't resolve, and past one
      // with nothing to stream yet.
      expect(kept.commands[1]!.args).toEqual(
        expect.arrayContaining(["--ignore-errors", "--ignore-no-formats-error"]),
      );
      const none = yield* list(artist, [
        { stdout: lines(discographyRows) },
        { stderr: [gone("first-light"), gone("low-water")], exit: 1 },
      ]);
      expect(none.rows.map((r) => r.siteId)).toEqual([undefined, undefined, undefined]);
      // Even after a single resolved.
      const held = yield* Effect.flip(
        list(artist, [
          { stdout: lines(discographyRows) },
          {
            stdout: [JSON.stringify(discographySingles[0])],
            stderr: [limited("low-water")],
            exit: 1,
          },
        ]),
      );
      expect(held).toMatchObject({ _tag: "engine_error", class: { _tag: "cooldown" } });
    }),
);

it.effect(
  "lists an archive.org item's files each by its own link, whole files' offers too, and a post's attachments, which carry the post's link, each by its own id",
  () =>
    Effect.gen(function* () {
      // archiveorg.py: each file an entry with the item's link, id
      // `<identifier>/<file>` (hand-written from its source).
      const item = "https://archive.org/details/irelandthemakingofarepublic";
      const file = (name: string, i: number) => ({
        _type: "video",
        id: `irelandthemakingofarepublic/${name}`,
        title: name,
        webpage_url: item,
        playlist_webpage_url: item,
        playlist_id: "irelandthemakingofarepublic",
        extractor: "archiveorg",
        extractor_key: "ArchiveOrg",
        playlist_index: i,
        _version: { version: "2026.10.26" },
      });
      // A file the listing gives whole, with its formats.
      const whole = {
        ...file("reel2_01.mov", 2),
        formats: [
          {
            format_id: "1",
            url: "https://archive.org/download/irelandthemakingofarepublic/reel2_01.mov",
            ext: "mov",
            vcodec: "h264",
            acodec: "aac",
          },
        ],
      };
      const archive = yield* list(item, [{ stdout: lines([file("reel1 01.mov", 1), whole]) }]);
      expect(archive.rows.map((r) => [r.link, r.id, r.probed?.offer.link])).toEqual([
        [
          "https://archive.org/details/irelandthemakingofarepublic/reel1%2001.mov",
          undefined,
          undefined,
        ],
        [
          "https://archive.org/details/irelandthemakingofarepublic/reel2_01.mov",
          undefined,
          // Its own link, never the item's, which would key its offer as the item.
          "https://archive.org/details/irelandthemakingofarepublic/reel2_01.mov",
        ],
      ]);
      // patreon.py: a post's attachments, `<post>-<n>`, with the post's link.
      const post = "https://www.patreon.com/posts/episode-166-of-743933";
      const attachment = (n: number) => ({
        ...file(`a${n}`, n),
        id: `743933-${n}`,
        webpage_url: post,
        playlist_webpage_url: post,
        playlist_id: "743933",
        extractor: "patreon",
        extractor_key: "Patreon",
      });
      const patreon = yield* list(post, [{ stdout: lines([attachment(1), attachment(2)]) }]);
      expect(patreon.rows.map((r) => [r.link, r.id])).toEqual([
        [post, "743933-1"],
        [post, "743933-2"],
      ]);
      // A Patreon list reports its own id as its account, which a
      // creator's page is keyed by; a list elsewhere none.
      expect(patreon.headers[0]).toMatchObject({ account: "743933" });
      const other = yield* list("https://fixture-artist.bandcamp.com/music", [
        { stdout: lines(discographyRows) },
        { stdout: discographySingles.map((s) => JSON.stringify(s)) },
      ]);
      expect(other.headers[0]).not.toHaveProperty("account");
    }),
);
