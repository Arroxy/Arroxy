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
  soundcloudSetRows,
  embedsRows,
  feedRows,
  mixRows,
  playlistClosing,
  playlistRows,
  searchRows,
  tabRows,
  topicRoot,
  topicUploadsRows,
  youtubeVideo,
} from "./handwritten.ts";
import { tempFolder } from "@arroxy/dev/temp";

interface Script {
  readonly stdout?: ReadonlyArray<string>;
  readonly stderr?: ReadonlyArray<string>;
  readonly exit?: number;
}
// Each run plays the next script, never a process.
const playback = (scripts: ReadonlyArray<Script>) => {
  const commands: Array<Command> = [];
  const layer = Layer.merge(
    NodeFileSystem.layer,
    Layer.succeed(Spawner, {
      spawn: (c) =>
        Effect.sync(() => {
          const script = scripts[Math.min(commands.length, scripts.length - 1)]!;
          commands.push(c);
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
  scratch: path.join(data, "scratch"),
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
  answer: (n: number) => "more" | "enough" = () => "more",
) => {
  const { commands, layer } = playback(scripts);
  const headers: Array<ListHeader> = [];
  const batches: Array<{ readonly entries: ReadonlyArray<Entry>; readonly cursor: Json }> = [];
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
    entries: (entries, cursor) =>
      Effect.sync(() => {
        batches.push({ entries, cursor });
        order.push("entries");
        return answer(batches.length);
      }),
  };
  return Effect.gen(function* () {
    const inst = yield* ytdlp.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } });
    const result = yield* inst.probe({ link, walk, run, report });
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

it.effect("lists a walked link flat and lazily, list and all, after `--` as given", () =>
  Effect.gen(function* () {
    const both = "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=PLfixture";
    const { commands } = yield* list(both, [{ stdout: lines(playlistRows, playlistClosing) }]);
    const args = commands[0]?.args;
    // Flat: no entry is probed while listing; lazy: rows come as pages arrive.
    expect(args).toEqual(expect.arrayContaining(["--flat-playlist", "--lazy-playlist", "-j"]));
    // A link naming a video and its list lists the list.
    expect(args).not.toContain("--no-playlist");
    expect(args?.slice(-2)).toEqual(["--", both]);
  }),
);

it.effect(
  "reports a playlist's header before its rows, each with its position and what the listing shows",
  () =>
    Effect.gen(function* () {
      const { headers, order, rows, result } = yield* list(PLAYLIST, [
        { stdout: lines(playlistRows, playlistClosing) },
      ]);
      const header: ListHeader = {
        link: PLAYLIST,
        kind: "playlist",
        newestFirst: false,
        total: 4,
        title: "Shop builds",
        catalog: { title: "Shop builds", uploader: "Fixture Woodworks" },
      };
      expect(headers).toEqual([header]);
      expect(order[0]).toBe("list");
      const catalog = (title: string) => ({ title, uploader: "Fixture Woodworks" });
      // Each row's picture, by the place yt-dlp gives it.
      const thumbnails = (id: string) => [
        {
          id: "0",
          ext: "jpg",
          width: 480,
          height: 270,
          url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        },
      ];
      expect(rows).toEqual([
        {
          link: "https://www.youtube.com/watch?v=aBcDeFgHiJk",
          isList: false,
          position: 1,
          title: "Building a Desk From One Plank",
          catalog: catalog("Building a Desk From One Plank"),
          duration: 754_000,
          views: 120_431,
          thumbnails: thumbnails("aBcDeFgHiJk"),
        },
        {
          link: "https://www.youtube.com/watch?v=bCdEfGhIjKl",
          isList: false,
          position: 2,
          title: "Sharpening, Live",
          catalog: catalog("Sharpening, Live"),
          duration: 3_605_000,
          views: 9_812,
          live: "was_live",
          thumbnails: thumbnails("bCdEfGhIjKl"),
        },
        {
          link: "https://www.youtube.com/watch?v=cDeFgHiJkLm",
          isList: false,
          position: 3,
          title: "[Deleted video]",
          catalog: catalog("[Deleted video]"),
          thumbnails: thumbnails("cDeFgHiJkLm"),
        },
        {
          // A premiere's listing gives its scheduled start, hence its year.
          link: "https://www.youtube.com/watch?v=dEfGhIjKlMn",
          isList: false,
          position: 4,
          title: "Workbench Q&A",
          catalog: { ...catalog("Workbench Q&A"), year: 2026 },
          live: "upcoming",
          thumbnails: thumbnails("dEfGhIjKlMn"),
        },
      ]);
      expect(result.probed.offer).toMatchObject({ link: PLAYLIST, list: header, parts: [] });
    }),
);

const CHANNEL = "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA";
it.effect("reports a channel tab newest first with no total, every row in listing order", () =>
  Effect.gen(function* () {
    const { headers, rows } = yield* list(VIDEOS, [{ stdout: lines(tabRows(120)) }]);
    expect(headers).toEqual([
      {
        // Linked by its channel's id, whichever link reached it, so a
        // handle that changes still names the same list.
        link: `${CHANNEL}/videos`,
        kind: "tab",
        tab: "videos",
        newestFirst: true,
        title: "Fixture Woodworks - Videos",
        catalog: { title: "Fixture Woodworks - Videos", uploader: "Fixture Woodworks" },
      },
    ]);
    expect(rows.map((r) => r.position)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
  }),
);

it.effect("stops reading the listing once the core answers enough", () =>
  Effect.gen(function* () {
    const { batches } = yield* list(
      VIDEOS,
      [{ stdout: lines(tabRows(120)) }],
      undefined,
      () => "enough",
    );
    expect(batches).toHaveLength(1);
  }),
);

it.effect("resumes from a batch's cursor at its row, passing over it while it is still there", () =>
  Effect.gen(function* () {
    const { cursor, last } = yield* firstCursor(VIDEOS, tabRows(120));
    const { commands, rows, headers } = yield* list(
      VIDEOS,
      [{ stdout: lines(fromPosition(tabRows(120), last)) }],
      { filters: [], cursor },
    );
    expect(commands).toHaveLength(1);
    expect(flag(commands[0]?.args, "--playlist-items")).toEqual([`${last}:`]);
    expect(headers).toHaveLength(1);
    expect(rows.map((r) => r.position)).toEqual(
      Array.from({ length: 120 - last }, (_, i) => i + last + 1),
    );
  }),
);

// The notes are hand-written, modeled on yt-dlp 2026.10.26's verbose
// output for a channel tab: its page, then each continuation page.
it.effect(
  "reports each request its verbose listing notes, as reaching at least the rows it passed to start after the cursor",
  () =>
    Effect.gen(function* () {
      const { cursor, last } = yield* firstCursor(VIDEOS, tabRows(120));
      // Its first run notes its pages before any row comes (none comes: the
      // cursor's row has gone), then it lists from the top.
      const { commands, requests } = yield* list(
        VIDEOS,
        [
          {
            stdout: [],
            stderr: [
              "[debug] Command-line config: ['-v', '--flat-playlist']",
              "[youtube:tab] Extracting URL: https://www.youtube.com/@fixturewood/videos",
              "[youtube:tab] @fixturewood/videos: Downloading webpage",
              "[youtube:tab] UCfixturewoodAAAAAAAAAAAA page 1: Downloading API JSON",
              "[download] Downloading playlist: Fixture Woodworks - Videos",
              "[youtube:tab] UCfixturewoodAAAAAAAAAAAA page 2: Downloading API JSON",
              "[info] Writing playlist metadata as JSON to: -",
            ],
          },
          { stdout: lines(tabRows(120)) },
        ],
        { filters: [], cursor },
      );
      expect(commands[0]?.args).toContain("-v");
      expect(flag(commands[0]?.args, "--extractor-retries")).toEqual(["1"]);
      expect(requests).toEqual([1, 2, 3].map((n) => ({ n, reached: last - 1 })));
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

it.effect("lists from the top when the list no longer reaches a cursor's row", () =>
  Effect.gen(function* () {
    const { cursor, last } = yield* firstCursor(VIDEOS, tabRows(120));
    // The channel removed all but its first ten videos.
    const left = tabRows(120).slice(0, 10);
    const { commands, rows } = yield* list(VIDEOS, [{ stdout: [] }, { stdout: lines(left) }], {
      filters: [],
      cursor,
    });
    expect(commands.map((c) => flag(c.args, "--playlist-items"))).toEqual([[`${last}:`], []]);
    expect(rows.map((r) => r.position)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
  }),
);

it.effect("lists a Mix from the top whatever cursor it is given, as changing at each listing", () =>
  Effect.gen(function* () {
    const link = "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=RDaBcDeFgHiJk";
    const { cursor } = yield* firstCursor(link, mixRows);
    const { commands, headers, rows } = yield* list(link, [{ stdout: lines(mixRows) }], {
      filters: [],
      cursor,
    });
    expect(commands[0]?.args).not.toContain("--playlist-items");
    expect(headers[0]).toMatchObject({ kind: "mix", changes: true, newestFirst: false, link });
    expect(rows.map((r) => r.position)).toEqual([1, 2]);
  }),
);

it.effect("carries a row yt-dlp resolved whole as its offer, so its entry needs no probe", () =>
  Effect.gen(function* () {
    const resolved = {
      ...youtubeVideo,
      ...Object.fromEntries(
        Object.entries(playlistRows[0]!).filter(([k]) => k.startsWith("playlist")),
      ),
      playlist_index: 1,
    };
    const { rows } = yield* list(PLAYLIST, [{ stdout: lines([resolved]) }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.link).toBe("https://www.youtube.com/watch?v=aBcDeFgHiJk");
    expect(rows[0]?.probed?.offer.formats.length).toBeGreaterThan(0);
    expect(rows[0]?.probed?.offer.link).toBe(rows[0]?.link);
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
        class: { _tag: "downloader", why: "nothing" },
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
        "https://www.youtube.com/channel/UCqECaJ8Gagnn7YCbPEzWH6g",
        "Taylor Swift",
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

it.effect("resumes a channel's root after the cursor's tab, listing no tab twice", () =>
  Effect.gen(function* () {
    const root = "https://www.youtube.com/@fixturewood";
    const script = [{ stdout: [JSON.stringify(channelRoot)] }];
    const first = yield* list(root, script, undefined, () => "enough");
    const cursor = first.batches[0]!.cursor;
    const again = yield* list(root, script, { filters: [], cursor });
    expect(again.headers).toHaveLength(1);
    expect(again.rows).toEqual([]);
  }),
);

it.effect("reads a tab the channel lacks as an empty list, linked by its channel's id", () =>
  Effect.gen(function* () {
    const shorts = "https://www.youtube.com/@fixturewood/shorts";
    const { commands, headers, rows } = yield* list(shorts, [
      {
        exit: 1,
        stderr: ["ERROR: [youtube:tab] @fixturewood: This channel does not have a shorts tab"],
      },
      { stdout: [JSON.stringify(channelRoot)] },
    ]);
    expect(headers).toEqual([
      { link: `${CHANNEL}/shorts`, kind: "tab", tab: "shorts", newestFirst: true },
    ]);
    expect(rows).toEqual([]);
    // The channel's id came from its own page, listing no entry.
    expect(commands[1]?.args.slice(-1)).toEqual(["https://www.youtube.com/@fixturewood"]);
    expect(flag(commands[1]?.args, "--playlist-items")).toEqual(["0"]);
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

it.effect("lists a search's videos, playlists and channels, each as what it is", () =>
  Effect.gen(function* () {
    const { headers, rows } = yield* list("https://www.youtube.com/results?search_query=desk", [
      { stdout: lines(searchRows) },
    ]);
    expect(headers[0]).toMatchObject({ kind: "search", newestFirst: false });
    expect(rows.map((r) => [r.link, r.isList, r.listKind])).toEqual([
      ["https://www.youtube.com/watch?v=aBcDeFgHiJk", false, undefined],
      [PLAYLIST, true, "playlist"],
      ["https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA", true, "channel"],
    ]);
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

// A list's own pictures: the closing
// print names its `thumbnails`, which its offer lists and its fetch gets.
it.effect("offers a playlist's pictures and fetches one as a video's thumbnail", () =>
  Effect.gen(function* () {
    const { commands, result } = yield* list(PLAYLIST, [
      { stdout: lines(playlistRows, playlistClosing) },
    ]);
    expect(flag(commands[0]?.args, "-O").some((o) => o?.includes("thumbnails"))).toBe(true);
    expect(result.probed.offer.thumbnails).toEqual([
      {
        id: "0",
        ext: "jpg",
        width: 168,
        height: 94,
        url: "https://i.ytimg.com/vi/vid00000001/hqdefault.jpg?sqp=fixture",
      },
      {
        id: "1",
        ext: "jpg",
        width: 336,
        height: 188,
        url: "https://i.ytimg.com/vi/vid00000001/hqdefault.jpg?sqp=fixture2",
      },
    ]);
    // yt-dlp, loading the info it is given, writes the picture and prints its id.
    const folder = tempFolder("ytdlp-list");
    const loaded: Array<{ readonly [k: string]: unknown }> = [];
    const layer = Layer.merge(
      NodeFileSystem.layer,
      Layer.succeed(Spawner, {
        spawn: (c) =>
          Effect.sync(() => {
            const info = flag(c.args, "--load-info-json")[0]!;
            loaded.push(JSON.parse(fs.readFileSync(info, "utf8")) as { [k: string]: unknown });
            fs.writeFileSync(path.join(folder, "thumbnail.jpg"), "jpeg");
            return {
              stdin: Sink.drain,
              stdout: Stream.make('ARXTHUMB "1"'),
              stderr: Stream.empty,
              exit: Effect.succeed(0),
            };
          }),
      }),
    );
    const got = yield* Effect.gen(function* () {
      const inst = yield* ytdlp.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "direct" },
      });
      return yield* inst.fetch({
        data: result.probed.data,
        picks: [{ thumbnail: "1" }],
        folder,
        // A fetch runs with FFmpeg beside yt-dlp.
        run: { ...run, tools: { ...run.tools, ffmpeg: tool("ffmpeg") } },
        ending: Effect.never,
        report: {
          progress: () => Effect.void,
          notice: () => Effect.void,
          strategy: () => Effect.void,
        },
      });
    }).pipe(Effect.provide(layer));
    expect(got).toEqual([{ format: "1", parts: [], path: `${folder}/thumbnail.jpg` }]);
    // Loaded as a video with no formats: a playlist's info would be listed again.
    expect(loaded[0]).toMatchObject({ _type: "video", formats: [], webpage_url: PLAYLIST });
    const tried = loaded[0]!["thumbnails"] as ReadonlyArray<{ readonly id: string }>;
    expect(tried.map((t) => t.id)).toEqual(["0", "1"]);
  }),
);

it.effect("lists a cursor before the position range from the range's start", () =>
  Effect.gen(function* () {
    const { cursor } = yield* firstCursor(VIDEOS, tabRows(120));
    const { commands } = yield* list(VIDEOS, [{ stdout: lines(fromPosition(tabRows(120), 100)) }], {
      filters: [{ field: "position", op: "at_least", value: 100 }],
      cursor,
    });
    expect(commands.map((c) => flag(c.args, "--playlist-items"))).toEqual([["100:"]]);
  }),
);

it.effect("asks for the range every position filter keeps", () =>
  Effect.gen(function* () {
    const { commands } = yield* list(PLAYLIST, [{ stdout: lines(playlistRows.slice(2)) }], {
      filters: [
        { field: "position", op: "at_least", value: 3 },
        { field: "position", op: "at_least", value: 2 },
        { field: "position", op: "at_most", value: 4 },
        { field: "position", op: "at_most", value: 9 },
      ],
    });
    expect(flag(commands[0]?.args, "--playlist-items")).toEqual(["3:4"]);
  }),
);

it.effect("reads a stream that ended and is being processed as was live", () =>
  Effect.gen(function* () {
    const ended = { ...playlistRows[0]!, live_status: "post_live" };
    const { rows } = yield* list(PLAYLIST, [{ stdout: lines([ended]) }]);
    expect(rows[0]?.live).toBe("was_live");
  }),
);

it.effect("resumes a channel's root from its first tab when the cursor names no tab there", () =>
  Effect.gen(function* () {
    const root = "https://www.youtube.com/@fixturewood";
    const { rows } = yield* list(root, [{ stdout: [JSON.stringify(channelRoot)] }], {
      filters: [],
      cursor: { position: 3, id: "playlists" },
    });
    expect(rows.map((r) => r.tab)).toEqual([
      "videos",
      "shorts",
      "streams",
      "releases",
      "podcasts",
      "playlists",
    ]);
  }),
);

it.effect(
  "lists a Bandcamp artist's albums as albums by their links, and resolves its tracks outside any album in one more run, so each has its id",
  () =>
    Effect.gen(function* () {
      const { rows, commands } = yield* list("https://fixture-artist.bandcamp.com/music", [
        { stdout: lines(discographyRows) },
        { stdout: discographySingles.map((s) => JSON.stringify(s)) },
      ]);
      expect(rows.map((r) => [r.link, r.isList, r.listKind, r.siteId])).toEqual([
        ["https://fixture-artist.bandcamp.com/album/tides", true, "album", undefined],
        ["https://fixture-artist.bandcamp.com/track/first-light", false, undefined, "2914735402"],
        ["https://fixture-artist.bandcamp.com/track/low-water", false, undefined, "2914735403"],
      ]);
      // Each with its whole offer, as its entry probe would give it.
      expect(rows[1]!.probed?.offer.siteId).toBe("2914735402");
      // The tracks alone, in one run.
      expect(commands[1]!.args.slice(-3)).toEqual([
        "--",
        "https://fixture-artist.bandcamp.com/track/first-light",
        "https://fixture-artist.bandcamp.com/track/low-water",
      ]);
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
  "lists an archive.org item's files each by its own link, and a post's attachments, which carry the post's link, each by its own id",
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
      const archive = yield* list(item, [
        { stdout: lines([file("reel1 01.mov", 1), file("reel2_01.mov", 2)]) },
      ]);
      expect(archive.rows.map((r) => [r.link, r.id])).toEqual([
        ["https://archive.org/details/irelandthemakingofarepublic/reel1%2001.mov", undefined],
        ["https://archive.org/details/irelandthemakingofarepublic/reel2_01.mov", undefined],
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

it.effect(
  "names a SoundCloud set by its own id and each track by its id, which their links don't carry",
  () =>
    Effect.gen(function* () {
      const { headers, rows } = yield* list("https://soundcloud.com/fixture-band/sets/tides", [
        { stdout: lines(soundcloudSetRows) },
      ]);
      expect(headers[0]).toMatchObject({
        link: "https://soundcloud.com/fixture-band/sets/tides",
        account: "2284613",
      });
      expect(rows.map((r) => [r.link, r.siteId])).toEqual([
        ["https://soundcloud.com/fixture-band/first-light", "1812978515"],
        ["https://soundcloud.com/fixture-band/low-water", "1812978516"],
      ]);
      // A user's page: a track names its extractor, a set none (soundcloud.py's
      // `_entries` names SoundCloud's track extractor only for a link it
      // takes), so the set is a list by its link.
      const page = soundcloudSetRows.map((r) => ({
        ...r,
        playlist_id: "207965082",
        playlist_webpage_url: "https://soundcloud.com/fixture-band",
      }));
      const user = yield* list("https://soundcloud.com/fixture-band", [
        {
          stdout: lines([
            page[0]!,
            {
              ...page[1]!,
              ie_key: undefined,
              id: "2284613",
              url: "https://soundcloud.com/fixture-band/sets/tides",
              extractor: "soundcloud:user",
              extractor_key: "SoundcloudUser",
            },
          ]),
        },
      ]);
      expect(user.headers[0]).toMatchObject({ account: "207965082" });
      expect(user.rows.map((r) => [r.isList, r.listKind, r.siteId])).toEqual([
        [false, undefined, "1812978515"],
        [true, "playlist", undefined],
      ]);
      // Another site's list and rows carry neither.
      const other = yield* list("https://fixture-artist.bandcamp.com/music", [
        { stdout: lines(discographyRows) },
      ]);
      expect(other.headers[0]).not.toHaveProperty("account");
      expect(other.rows[0]).not.toHaveProperty("siteId");
    }),
);

it.effect("names a web page's embedded videos a playlist, not a feed", () =>
  Effect.gen(function* () {
    const { headers, rows } = yield* list("https://blog.example.org/builds", [
      { stdout: lines(embedsRows) },
    ]);
    expect(headers[0]).toMatchObject({ kind: "playlist", newestFirst: false });
    expect(rows.map((r) => r.isList)).toEqual([false, false]);
  }),
);
