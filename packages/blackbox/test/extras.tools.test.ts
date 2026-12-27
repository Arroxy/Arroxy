// The extras that need FFmpeg, run with the real tools as
// media.tools.test.ts runs them (only in the arroxy dev sandbox and on CI, from the
// dev tools cache `ARROXY_DEV_TOOLS` names): subtitles embedded in MP4, a
// cover, SponsorBlock's segments cut out, an exact section, and Embed now
// remaking a delivered file in place.  The fixture engine serves a real
// twenty-second clip as each item's one muxed format, beside the fixture
// site's subtitles, thumbnails and SponsorBlock segments.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import { type Daemon, installedFolders, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

let cache: string | undefined;
let site: fixture.Site;
let daemon: Daemon;
let data: string;
let ffprobe: (file: string) => Obj;

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;
const send = (action: Obj) => {
  const { _tag, ...payload } = action["call"];
  return call(_tag, payload);
};
const SECONDS = 20;

// An item serving the real clip, with the fixture's subtitles, thumbnails
// (the best a WebP), chapters inside the clip and a sponsor read at 5–9 s.
const itemOf = (id: string, clip: Uint8Array): fixture.Item => ({
  ...fixture.subtitled(id, {
    formats: [
      {
        id: "clip",
        ext: "mp4",
        type: "video/mp4",
        bytes: clip,
        video: { width: 640, height: 360, fps: 30, codec: "avc1.64001e" },
        audio: { codec: "mp4a.40.2", channels: 1, language: "en", original: true },
      },
    ],
  }),
  duration: SECONDS,
  chapters: [
    { start: 0, end: 10, title: "Intro" },
    { start: 10, end: SECONDS, title: "Workshop" },
  ],
  segments: [{ category: "sponsor", segment: [5, 9] }],
});

// What a YouTube Music song's page says: no track number.
const song = {
  artist: "Ana, Bo",
  artists: ["Ana", "Bo"],
  album: "Winter",
  albumArtist: "Ana",
  releaseDate: "2002-05-13",
  songTitle: "Safehouse",
  genre: "Trance",
};

beforeAll(async () => {
  cache = devToolsCache();
  const ff = await unpackDevTool("ffmpeg", tempFolder("ffmpeg"));
  const env = ff.env ?? {};
  const bin = (name: string) => ff.files[name]!;
  const run = { env: { PATH: "/usr/bin:/bin", ...env } };
  // A clip with a keyframe every second, so cuts on keyframes land near
  // where they are asked.
  const clip = path.join(tempFolder("clip"), "clip.mp4");
  execFileSync(
    bin("ffmpeg"),
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=640x360:rate=30:duration=${SECONDS}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${SECONDS}`,
      "-c:v",
      "libx264",
      "-g",
      "30",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      clip,
    ],
    run,
  );
  ffprobe = (file) =>
    JSON.parse(
      execFileSync(
        bin("ffprobe"),
        ["-v", "error", "-of", "json", "-show_streams", "-show_format", "-show_chapters", file],
        { ...run, encoding: "utf8" },
      ),
    ) as Obj;
  const bytes = new Uint8Array(fs.readFileSync(clip));
  // A sound with tags of its own, an address for its artist.
  const songFile = path.join(path.dirname(clip), "own.mp3");
  const own = ["title=Turning", "album=Barton Hall", "artist=taper@example.com"];
  execFileSync(
    bin("ffmpeg"),
    ["-v", "error", "-i", clip, "-vn", ...own.flatMap((t) => ["-metadata", t]), songFile],
    run,
  );
  const recording: fixture.Item = {
    ...itemOf("recording", bytes),
    formats: [
      {
        id: "sound",
        ext: "mp3",
        type: "audio/mpeg",
        bytes: new Uint8Array(fs.readFileSync(songFile)),
        audio: { codec: "mp3", channels: 1 },
      },
    ],
    catalog: { artist: "The Band", album: "Uploads" },
  };
  site = await fixture.start(
    [
      ...["warm", "subbed", "covered", "cut", "section", "late", "acted", "said"].map((id) =>
        itemOf(id, bytes),
      ),
      recording,
      ...["first", "second"].map((id) => ({ ...itemOf(id, bytes), catalog: song })),
    ],
    {
      tools: cache,
      lists: (["album", "playlist"] as const).map((kind) => ({
        id: kind,
        kind,
        title: `Fixture ${kind}`,
        entries: [{ item: "first" }, { item: "second" }],
      })),
    },
  );
  // Where the installed app keeps its data, which no download may go to
  // (start-places.ts) and Arroxy's own work does.
  const at = installedFolders();
  data = at.data;
  daemon = startDaemon(data, ["--tools", cache], { home: at.home });
  await daemon.next("ready");
  await Effect.runPromise(
    call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    }),
  );
  // The daemon sets FFmpeg up when a step first needs it, which on
  // Windows takes longer than a journey may: one download of its own pays
  // for it here.
  const warm = await Effect.runPromise(download("warm", { "embed.chapters": true }));
  const passed = (warm.record["steps"] as ReadonlyArray<Obj>).some(
    (s) => s["kind"] === "pass" && s["state"] === "done",
  );
  if (warm.record["state"]["_tag"] !== "done" || !passed)
    throw new Error(`the warm-up ran no FFmpeg pass: ${JSON.stringify(warm.record["steps"])}`);
});
afterAll(async () => {
  daemon?.process.kill("SIGTERM");
  await daemon?.exited;
  await site?.close();
});

// Adds one item with the given choices, waits for its task to end, and
// returns its record and its media's file.
const download = (id: string, choices: Obj) =>
  Effect.gen(function* () {
    const out = tempFolder("out");
    const added = yield* call("add", {
      inputs: [{ _tag: "link", url: fixture.link(id) }],
      choices: { folder: out, ...choices },
    });
    const task = added["tasks"][0].ref;
    yield* call("wait", { ref: task });
    const record = yield* call("get", { ref: task });
    const media = (record["outputs"] as ReadonlyArray<Obj>).find((o) => o["output"] === "media");
    return { task, record, file: (media?.["files"] ?? [])[0] as string, out };
  });
// The picture, sound, subtitle and cover streams; MP4's chapter track,
// which FFmpeg writes as a data stream, aside.
const streams = (file: string) =>
  (ffprobe(file)["streams"] as ReadonlyArray<Obj>)
    .filter((s) => s["codec_type"] !== "data")
    .map((s) => ({
      type: s["codec_type"],
      codec: s["codec_name"],
      ...(s["tags"]?.["language"] === undefined ? {} : { language: s["tags"]["language"] }),
      ...(s["disposition"]?.["attached_pic"] === 1 ? { cover: true } : {}),
    }));
const duration = (file: string) => Number(ffprobe(file)["format"]["duration"]);

describe("extras with the real tools", () => {
  it.live("embeds subtitles into MP4 as its own text track, with chapters and tags", () =>
    Effect.gen(function* () {
      const { record, file } = yield* download("subbed", {
        "container.video": "mp4",
        "embed.subtitles": true,
        "embed.cover": false,
        "subtitles.languages": ["en", "de"],
      });
      expect(record["state"]["failure"]).toBeUndefined();
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.extname(file)).toBe(".mp4");
      expect(streams(file)).toEqual([
        { type: "video", codec: "h264", language: "und" },
        { type: "audio", codec: "aac", language: "eng" },
        { type: "subtitle", codec: "mov_text", language: "eng" },
        { type: "subtitle", codec: "mov_text", language: "deu" },
      ]);
      // A container the user set stays: the styled German track loses its styles.
      expect(record["notices"].map((n: Obj) => n["code"])).toContain("styles_dropped");
      expect(ffprobe(file)["chapters"].map((c: Obj) => c["tags"]["title"])).toEqual([
        "Intro",
        "Workshop",
      ]);
      expect(ffprobe(file)["format"]["tags"]["title"]).toBe("Fixture subbed");
    }),
  );

  it.live("makes the thumbnail the cover of an audio file", () =>
    Effect.gen(function* () {
      const { record, file } = yield* download("covered", { kind: "audio" });
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.extname(file)).toBe(".m4a");
      expect(streams(file)).toEqual([
        { type: "audio", codec: "aac", language: "eng" },
        { type: "video", codec: "mjpeg", cover: true },
      ]);
    }),
  );

  it.live(
    "keeps a sound file's own title and album, in its tags and in an info file asked for later",
    () =>
      Effect.gen(function* () {
        const { task, record, file, out } = yield* download("recording", {
          kind: "audio",
          libraryType: "music",
        });
        expect(record["state"]["_tag"]).toBe("done");
        expect(ffprobe(file)["format"]["tags"]).toMatchObject({
          title: "Turning",
          artist: "The Band",
          album: "Barton Hall",
        });
        yield* call("edit", {
          batch: [{ ref: task, patch: { choices: { "extras.nfo": true }, retry: true } }],
        });
        yield* call("wait", { ref: task });
        const info = fs
          .readdirSync(out, { recursive: true, encoding: "utf8" })
          .find((f) => f.endsWith(".nfo"));
        const text = fs.readFileSync(path.join(out, info!), "utf8");
        expect(text).toContain("<title>Turning</title>");
        expect(text).toContain("<artist>The Band</artist>");
        expect(text).toContain("<album>Barton Hall</album>");
      }),
  );

  // Bug: a YouTube Music album's songs had their number in the file's name
  // and none in its tags.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.live.each
  it.live.each([
    ["an album's songs by their places in it", "album", ["1", "2"]],
    ["none of a playlist's songs", "playlist", [undefined, undefined]],
  ] as const)(
    "numbers %s in their tags, and keeps what the site says of each",
    ([, list, numbers]) =>
      Effect.gen(function* () {
        const added = yield* call("add", {
          inputs: [{ _tag: "link", url: fixture.listLink(list) }],
          choices: { folder: tempFolder("out"), kind: "audio", duplicates: "again" },
        });
        const listTask = added["tasks"][0].ref;
        const of = {
          _tag: "task",
          where: { add: [(yield* call("get", { ref: listTask }))["add"]] },
        };
        yield* call("wait", { ref: listTask });
        yield* call("wait", { ref: of });
        const found = yield* call("find", { of });
        const files = (found["records"] as ReadonlyArray<Obj>)
          .flatMap((r) => r["outputs"] ?? [])
          .filter((o: Obj) => o["output"] === "media")
          .map((o: Obj) => o["files"][0] as string)
          .sort();
        expect(files.map((f) => ffprobe(f)["format"]["tags"]["track"])).toEqual(numbers);
        const items = yield* call("find", { of: { _tag: "item", where: { isList: false } } });
        const first = (items["records"] as ReadonlyArray<Obj>).find((i) => i["ref"].id === "first");
        expect(first?.["catalog"]).toMatchObject(song);
      }),
  );

  // Bug: in the installed app it always failed, "This folder is Arroxy's own",
  // since what it fetches goes to the data folder, where no download may.
  it.live("Get the transcript keeps what a finished video says, and leaves its file alone", () =>
    Effect.gen(function* () {
      const { record, file, out } = yield* download("said", { "embed.cover": false });
      const result = record["result"]["ref"] as Obj;
      const before = fs.readFileSync(file);
      const offered = (yield* call("get", { ref: result }))["actions"] as ReadonlyArray<Obj>;
      yield* send(offered.find((a) => a["code"] === "get_transcript")!);
      yield* call("wait", { ref: result });
      const got = yield* call("get", { ref: result });
      expect(got["transcriptChecked"]?.["failure"]).toBeUndefined();
      expect(got["transcripts"]).toMatchObject([{ language: "en", current: true }]);
      const said = yield* call("find", { of: { _tag: "result", where: { text: "cut once" } } });
      expect((said["records"] as ReadonlyArray<Obj>).map((r) => r["ref"])).toContainEqual(result);
      expect(fs.readdirSync(out)).toEqual([path.basename(file)]);
      expect(fs.readFileSync(file).equals(before)).toBe(true);
    }),
  );

  it.live("cuts SponsorBlock's segments out, shifting the chapters", () =>
    Effect.gen(function* () {
      const { record, file } = yield* download("cut", {
        "sponsorBlock.mode": "cut",
        "sponsorBlock.categories": ["sponsor"],
        "embed.cover": false,
      });
      expect(record["state"]["_tag"]).toBe("done");
      expect(record["notices"].map((n: Obj) => n["code"])).not.toContain("segments_missing");
      // Four seconds out, on keyframes a second apart.
      expect(duration(file)).toBeGreaterThan(SECONDS - 6);
      expect(duration(file)).toBeLessThan(SECONDS - 2);
      const chapters = ffprobe(file)["chapters"] as ReadonlyArray<Obj>;
      expect(Number(chapters.at(-1)!["end_time"])).toBeLessThan(SECONDS - 2);
    }),
  );

  it.live(
    "cuts SponsorBlock's segments out of a finished download in place by its SponsorBlock action, moving the chapters the file and its record hold",
    () =>
      Effect.gen(function* () {
        const { record } = yield* download("acted", {
          "embed.chapters": true,
          "embed.cover": false,
        });
        expect(record["state"]["_tag"]).toBe("done");
        const ref = record["result"]["ref"];
        const listed = yield* call("get", { ref });
        const action = (listed["actions"] as ReadonlyArray<Obj>).find(
          (a) => a["code"] === "sponsorblock",
        )!;
        const { _tag, ...payload } = action["call"];
        const sent = yield* call(_tag, {
          ...payload,
          choices: { ...payload["choices"], "sponsorBlock.categories": ["sponsor"] },
        });
        yield* call("wait", { ref: sent["tasks"][0].ref });
        const task = yield* call("get", { ref: sent["tasks"][0].ref });
        expect(task["state"]["_tag"]).toBe("done");
        const remade = yield* call("get", { ref });
        const file = (remade["files"] as ReadonlyArray<Obj>).find((f) => f["output"] === "media")![
          "path"
        ] as string;
        // The sponsor read at 5–9 s out, on keyframes a second apart.
        expect(duration(file)).toBeGreaterThan(SECONDS - 6);
        expect(duration(file)).toBeLessThan(SECONDS - 2);
        const chapters = ffprobe(file)["chapters"] as ReadonlyArray<Obj>;
        expect(chapters.map((c) => c["tags"]["title"])).toEqual(["Intro", "Workshop"]);
        expect(Number(chapters.at(-1)!["end_time"])).toBeLessThan(SECONDS - 2);
        const held = remade["chapters"] as ReadonlyArray<Obj>;
        expect(held.map((c) => c["title"])).toEqual(["Intro", "Workshop"]);
        expect(held.at(-1)!["end"]).toBeLessThan((SECONDS - 2) * 1000);
      }),
  );

  it.live("cuts an exact section, which the name says, as a part copy", () =>
    Effect.gen(function* () {
      const { record, file } = yield* download("section", {
        "section.range": { from: 2_500, to: 7_500 },
        cut: "exact",
        "embed.cover": false,
      });
      expect(record["state"]["_tag"]).toBe("done");
      expect(path.basename(file)).toBe("Fixture section [section] [0m02s-0m07s].mp4");
      expect(Math.abs(duration(file) - 5)).toBeLessThan(0.25);
      // The chapters it covers, trimmed to it: Intro's 2.5 s to 7.5 s.
      const chapters = ffprobe(file)["chapters"] as ReadonlyArray<Obj>;
      expect(chapters.map((c) => c["tags"]["title"])).toEqual(["Intro"]);
      expect(Number(chapters[0]!["start_time"])).toBeCloseTo(0, 1);
      expect(Math.abs(Number(chapters[0]!["end_time"]) - 5)).toBeLessThan(0.25);
      const pass = (record["steps"] as ReadonlyArray<Obj>).find((s) => s["kind"] === "pass");
      expect(pass).toMatchObject({ state: "done" });
    }),
  );

  it.live("embeds subtitles that came late into the delivered file, in place", () =>
    Effect.gen(function* () {
      site.rateLimitSubtitles(true);
      const first = yield* download("late", {
        "embed.subtitles": true,
        "embed.cover": false,
        "subtitles.languages": ["en"],
      });
      site.rateLimitSubtitles(false);
      expect(first.record["state"]["_tag"]).toBe("done");
      expect(streams(first.file).map((s) => s.type)).toEqual(["video", "audio"]);
      const n = (first.record["notices"] as ReadonlyArray<Obj>).find(
        (x) => x["code"] === "subtitles_not_embedded",
      )!;
      yield* send(n["actions"][0]);
      // The site's subtitle cooldown still holds: the rework waits for the
      // subtitles it needs, with Try now, rather than make the same file.
      const held = yield* Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) =>
          s.watch({ of: first.task }).pipe(
            Stream.filter((e) => (e as Obj)["_tag"] === "record"),
            Stream.map((e) => (e as Obj)["record"] as Obj),
            Stream.filter((r) => r["state"]["wait"]?.["hold"]?.["code"] === "cooldown"),
            Stream.runHead,
          ),
        ),
      );
      if (held._tag !== "Some") throw new Error("the rework never waited");
      expect(held.value["state"]["wait"]).toMatchObject({ _tag: "held", output: "main" });
      const tryNow = (held.value["actions"] as ReadonlyArray<Obj>).find(
        (a) => a["code"] === "try_now",
      )!;
      yield* send(tryNow);
      yield* call("wait", { ref: first.task });
      const again = yield* call("get", { ref: first.task });
      expect(again["state"]["_tag"]).toBe("done");
      expect(again["epoch"]).toBe(2);
      expect(again["outputs"][0]["files"]).toEqual([first.file]);
      expect(streams(first.file)).toContainEqual({
        type: "subtitle",
        codec: "mov_text",
        language: "eng",
      });
      // The old file goes to the trash.  On Windows that is asked through
      // PowerShell, which a busy machine may not answer in time: the old one
      // then stays beside the new, and a notice names it.
      const kept = (again["notices"] as ReadonlyArray<Obj>)
        .filter((x) => x["code"] === "old_file_kept")
        .map((x) => x["params"]["path"] as string);
      if (process.platform !== "win32") expect(kept).toEqual([]);
      expect(
        fs
          .readdirSync(first.out)
          .filter((f) => !f.startsWith(".arroxy-"))
          .toSorted(),
      ).toEqual([first.file, ...kept].map((f) => path.basename(f)).toSorted());
    }),
  );
});
