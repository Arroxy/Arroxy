// Old Arroxy's `queue.json`, read as each release since 0.1.1 wrote it.
// The rows are hand-written, modeled on 0.7.4's code and on the shapes it
// still upgraded.  What a row becomes here is in tasks.test.ts, "old
// downloads".

import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { readOldList } from "../src/old-downloads.ts";

const row = (more: object = {}) => ({
  id: "job-1",
  url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  title: "A talk",
  thumbnail: "",
  outputDir: "/Users/ann/Movies",
  formatLabel: "1080p",
  status: "done",
  error: null,
  addedAt: "2026-10-20T10:00:00.000Z",
  finishedAt: "2026-10-20T10:03:00.000Z",
  artifacts: [{ id: "a", kind: "media", path: "/Users/ann/Movies/A talk.mp4", sizeBytes: 11 }],
  job: { kind: "ranged-format", extractor: "youtube", intent: { kind: "video-audio" } },
  ...more,
});
const read = (items: ReadonlyArray<unknown>) => readOldList(JSON.stringify({ items }))!;
const one = (more: object) => read([row(more)]).rows[0];
const at = (iso: string) => Date.parse(iso) * 1000;
// A path as this OS writes it, with backslashes on Windows.
const own = path.normalize;

it("a finished row says its link, title, dates, folder, kind and files, in the object and the older bare array alike", () => {
  const talk = {
    id: "job-1",
    link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    title: "A talk",
    added: at("2026-10-20T10:00:00Z"),
    kind: "video",
    partCopy: false,
    folder: "/Users/ann/Movies",
    state: {
      _tag: "finished",
      at: at("2026-10-20T10:03:00Z"),
      files: [{ output: "media", path: own("/Users/ann/Movies/A talk.mp4"), size: 11 }],
    },
  };
  expect(read([row()])).toEqual({ rows: [talk], unreadable: 0 });
  expect(readOldList(JSON.stringify([row()]))).toEqual({ rows: [talk], unreadable: 0 });
});

it.each([
  ["pending", undefined],
  ["needs-choice", undefined],
  ["paused-held", undefined],
  ["paused-active", undefined],
  ["downloading", undefined],
  ["error", { code: "network", said: "timed out" }],
])("a row left %s is unfinished, and a failed one says why", (status, failed) => {
  const error = status === "error" ? { kind: "network", raw: "timed out" } : null;
  expect(one({ status, error, finishedAt: null, artifacts: [] })?.state).toEqual({
    _tag: "unfinished",
    ...(failed === undefined ? {} : { failed }),
  });
});

it("a failure as releases before 0.3.2 kept it still says why, with no secret of a link it names, and one that kept nothing is unknown", () => {
  const why = (more: object) => {
    const s = one({ status: "error", ...more })?.state;
    return s?._tag === "unfinished" ? s.failed : undefined;
  };
  expect(why({ error: { key: "geoBlocked", rawMessage: "not here" } })).toEqual({
    code: "geoBlocked",
    said: "not here",
  });
  expect(why({ error: undefined, errorMessage: "no space" })).toEqual({
    code: "unknown",
    said: "no space",
  });
  expect(why({ error: { kind: "parse", raw: "" } })).toEqual({ code: "parse" });
  // Of all the tool printed, its line for the error, cut to a line one can read.
  const raw = `[youtube] abc: Downloading webpage\nERROR: [youtube] abc: ${"no ".repeat(200)}\n(caused by it)\n`;
  expect(why({ error: { kind: "network", raw } })?.said).toBe(
    `${`[youtube] abc: ${"no ".repeat(200)}`.slice(0, 299)}…`,
  );
  // As any tool's words: a signed link's secret is left out.
  const signed = "ERROR: 403 for https://cdn.test/v.mp4?id=7&signature=s3cretvalue1234567890&x=1";
  const said = why({ error: { kind: "network", raw: signed } })?.said;
  expect(said).toContain("https://cdn.test/v.mp4?id=7");
  expect(said).not.toContain("s3cretvalue");
});

it("a cancelled row isn't brought, and one that can't be read is counted and drops only itself", () => {
  const { rows, unreadable } = read([
    row({ id: "gave-up", status: "cancelled" }),
    row({ id: "kept" }),
    row({ id: "kept" }), // its id again
    row({ id: "new-state", status: "seeding" }),
    row({ id: "", url: "https://a.test/1" }),
    row({ id: "file", url: "file:///etc/hosts" }),
    row({ id: "text", url: "a talk about cats" }),
    null,
    "job",
    [],
  ]);
  expect(rows.map((r) => r.id)).toEqual(["kept"]);
  expect(unreadable).toBe(8);
});

it.each(["", "{", "null", '"a"', "{}", '{"items":3}'])("%j is no list", (text) => {
  expect(readOldList(text)).toBeUndefined();
});

it("a title old Arroxy made up is left for the file's name, and none is made up here", () => {
  const made = { title: "YouTube video", titleIsPlaceholder: true };
  expect(one(made)?.title).toBe("A talk");
  expect(one({ ...made, artifacts: [] })).not.toHaveProperty("title");
});

describe("the kind", () => {
  const media = (file: string) => ({ artifacts: [{ kind: "media", path: file }] });
  it.each<[string, object, string | undefined]>([
    ["a conversion to audio", { job: { kind: "audio-convert" }, ...media("/a/b.mp3") }, "audio"],
    ["audio only", { job: { kind: "ranged-format", intent: { kind: "audio-only" } } }, "audio"],
    [
      "one format in a sound file",
      { job: { kind: "single-format" }, ...media("/a/b.m4a") },
      "audio",
    ],
    [
      "one format in a video file",
      { job: { kind: "single-format" }, ...media("/a/b.mp4") },
      "video",
    ],
    ["silent video", { job: { kind: "ranged-format", intent: { kind: "video-only" } } }, "picture"],
    ["subtitles alone", { job: { kind: "subtitle-only" }, artifacts: [] }, "subtitles"],
    // Nothing says whether it would have been a video or a sound.
    ["one format with no file", { job: { kind: "single-format" }, artifacts: [] }, undefined],
    ["never looked up", { job: { kind: "unresolved" }, artifacts: [] }, undefined],
  ])("of %s", (_, more, kind) => {
    expect(one(more)?.kind).toBe(kind);
  });
});

it.each<[string, object, object | undefined]>([
  [
    "a profile's settings",
    {
      job: {
        kind: "ranged-format",
        intent: { kind: "video-audio", goal: "best-picture", tier: "720", fileType: "mkv" },
      },
    },
    { "quality.height": 720, "container.video": "mkv" },
  ],
  [
    "a profile's settings as before 0.6.0",
    {
      job: {
        kind: "ranged-format",
        intent: { kind: "video-audio", codec: "mp4", tiers: ["1080"] },
      },
    },
    { "quality.height": 1080, "quality.codec": "h264", "convert.missing": true },
  ],
  [
    "a sound format",
    { job: { kind: "audio-convert", audioConvert: { target: "mp3", bitrateKbps: 320 } } },
    { "container.audio": "mp3", audioBitrate: "320" },
  ],
  [
    "one format picked by hand",
    {
      job: { kind: "single-format", formatId: "136+140" },
      formatLabel: "1280x720 · en · 130 kbps",
    },
    { "quality.height": 720 },
  ],
  [
    "one upright format picked by hand",
    { job: { kind: "single-format" }, formatLabel: "1080x1920" },
    { "quality.height": 1080 },
  ],
  [
    "a label that names no size",
    { job: { kind: "single-format" }, formatLabel: "Bis 720p · Bestes Bild" },
    undefined,
  ],
  [
    "a label with a size of nothing",
    { job: { kind: "single-format" }, formatLabel: "00x720 · en" },
    undefined,
  ],
  ["no look-up yet", { job: { kind: "unresolved" }, formatLabel: "" }, undefined],
  [
    "a part cut exactly",
    {
      job: {
        kind: "single-format",
        videoPart: { startSeconds: 61, endSeconds: 90, exactCut: true },
      },
    },
    { "section.range": { from: 61_000, to: 90_000 }, cut: "exact" },
  ],
  [
    "a part cut near its times",
    {
      job: {
        kind: "audio-convert",
        audioConvert: { target: "mp3" },
        videoPart: { startSeconds: 0, endSeconds: 5, exactCut: false },
      },
    },
    { "container.audio": "mp3", "section.range": { from: 0, to: 5_000 }, cut: "keyframes" },
  ],
  [
    "one video with its own extras and name",
    {
      title: "A/B: 100% {real}",
      job: {
        kind: "single-format",
        filenameTemplate: "Ann - A_B_ 100% _real_ {resolution} [dQw4w9WgXcQ] [1m1s-1m30s]",
        subtitles: {
          request: {
            kind: "tracks",
            tracks: [
              { key: "en-orig", auto: true },
              { key: "pt-BR", auto: true },
            ],
          },
          mode: "subfolder",
          format: "vtt",
        },
        sponsorBlock: { mode: "off" },
        embed: {
          chapters: true,
          metadata: false,
          thumbnail: false,
          description: true,
          thumbnailSidecar: false,
        },
        videoPart: { startSeconds: 61, endSeconds: 90, exactCut: true },
      },
    },
    {
      "section.range": { from: 61_000, to: 90_000 },
      cut: "exact",
      "extras.subtitles": true,
      "embed.subtitles": false,
      "subtitles.place": "folder",
      "subtitles.languages": ["en", "pt-BR"],
      "subtitles.sources": "automatic",
      "subtitles.format": "vtt",
      "sponsorBlock.mode": "off",
      "embed.chapters": true,
      "embed.tags": false,
      "embed.cover": false,
      "extras.description": true,
      "extras.thumbnail": false,
      "names.item": "Ann - {title} {resolution} [dQw4w9WgXcQ]",
    },
  ],
  [
    "a video with no subtitles, whose sponsors are cut out and whose long title was cut short",
    {
      title: "a long titl\u0065\u0301 ".repeat(40),
      job: {
        kind: "single-format",
        filenameTemplate: `${"a long titl\u00e9 ".repeat(15)}a [dQw4w9WgXcQ]`,
        sponsorBlock: { mode: "remove", categories: ["selfpromo", "sponsor"] },
        embed: {},
      },
    },
    {
      "extras.subtitles": false,
      "embed.subtitles": false,
      "sponsorBlock.mode": "cut",
      "sponsorBlock.categories": ["sponsor", "selfpromo"],
      "names.item": "{title} [dQw4w9WgXcQ]",
    },
  ],
  [
    "a profile's subtitles inside the video, and a name of its id",
    {
      title: "Go",
      job: {
        kind: "single-format",
        filenameTemplate: "Google [dQw4w9WgXcQ]",
        subtitles: {
          request: { kind: "languages", languages: ["de"], source: "manual-and-auto" },
          mode: "embed",
          format: "srt",
        },
      },
    },
    {
      "extras.subtitles": false,
      "embed.subtitles": true,
      "subtitles.languages": ["de"],
      "subtitles.sources": "both",
      "subtitles.format": "srt",
      "names.item": "Google [{id}]",
    },
  ],
  [
    "automatic captions alone as before 0.7.3",
    {
      job: {
        kind: "subtitle-only",
        subtitles: { languages: ["en-orig"], mode: "sidecar", format: "srt", writeAuto: true },
      },
    },
    {
      "subtitles.place": "beside",
      "subtitles.languages": ["en"],
      "subtitles.sources": "automatic",
      "subtitles.format": "srt",
    },
  ],
  [
    "subtitles alone as before 0.7.3, uploaded or automatic",
    {
      job: {
        kind: "subtitle-only",
        outputTemplate: "%(title).200B.%(ext)s",
        subtitles: {
          languages: ["de", "en-GB-sdh"],
          mode: "sidecar",
          format: "srt",
          writeAuto: true,
        },
      },
    },
    {
      "subtitles.place": "beside",
      "subtitles.languages": ["de", "en-GB"],
      "subtitles.sources": "uploaded_first",
      "subtitles.format": "srt",
      "names.item": "{title}",
    },
  ],
  [
    "a part that ends before it starts",
    { job: { kind: "single-format", videoPart: { startSeconds: 9, endSeconds: 5 } } },
    undefined,
  ],
])(
  "an unfinished row says the quality, part, extras and name it was to have, by %s",
  (_, more, choices) => {
    const state = one({ status: "pending", artifacts: [], ...more })?.state;
    expect(state?._tag === "unfinished" ? state.choices : state).toEqual(choices);
  },
);

it("a trimmed copy is a part of its item, never the whole", () => {
  const job = { kind: "ranged-format", videoPart: { startSeconds: 1, endSeconds: 5 } };
  expect(one({ job })?.partCopy).toBe(true);
});

it("the files are the last media file it settled on, then its subtitles and other files, without old Arroxy's own, relative or repeated ones, and none without a main file", () => {
  const files = (artifacts: ReadonlyArray<object>, more: object = {}) => {
    const s = one({ artifacts, ...more })?.state;
    return s?._tag === "finished" ? s.files.map((f) => [f.output, f.path]) : undefined;
  };
  expect(
    files([
      { kind: "media", path: "/a/Before the move.mp4" },
      { kind: "subtitle", path: "/a/Talk.en.srt" },
      { kind: "media", path: "/a/Talk.f137.mp4", internal: true },
      { kind: "media", path: "/b/Talk.mp4", sizeBytes: -1 },
      { kind: "thumbnail", path: "/b/Talk.jpg" },
      { kind: "thumbnail", path: "/b/Talk.jpg" },
      { kind: "companion", path: "/b/Talk.nfo" },
      { kind: "description", path: "Talk.txt" },
    ]),
  ).toEqual([
    ["media", own("/b/Talk.mp4")],
    ["subtitles", own("/a/Talk.en.srt")],
    ["thumbnail", own("/b/Talk.jpg")],
  ]);
  // Subtitles alone are what the download made.
  expect(
    files([{ kind: "subtitle", path: "/a/Talk.en.srt" }], { job: { kind: "subtitle-only" } }),
  ).toEqual([["media", own("/a/Talk.en.srt")]]);
  // A video of which only what lay beside it is listed has no file.
  expect(files([{ kind: "thumbnail", path: "/b/Talk.jpg" }])).toEqual([]);
});
