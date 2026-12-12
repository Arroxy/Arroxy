import * as nodeHttp from "node:http";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { Effect, Fiber, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import { type Run, Spawner } from "@arroxy/engine/values";
import * as fixtureSite from "@arroxy/fixture-site/site";
import { fixture } from "../src/fixture.ts";
import { tempFolder as temp } from "@arroxy/dev/temp";

const one = fixtureSite.item("one");
const video = fixtureSite.video();
const held = { ...fixtureSite.soundOnly("held"), probeStalls: true };
const limited = fixtureSite.song("limited");
const subtitled = fixtureSite.subtitled();
const dubbed = fixtureSite.dubbed();
const sound = fixtureSite.soundOnly();
const labelled = fixtureSite.labelled();
const gated = { ...fixtureSite.item("gated"), signIn: true as const };
const quiet = { ...fixtureSite.item("quiet"), signIn: true as const, quietWall: true as const };
// One item of each kind of catalog: a video's, music's, a podcast's and a show's.
const catalogued = [
  video,
  fixtureSite.musicVideoTrack(),
  fixtureSite.song(),
  fixtureSite.podcastEpisode(),
  fixtureSite.showEpisode(),
];
// The same, from a site that serves no stretch of a file.
const whole = { ...fixtureSite.subtitled("whole"), sections: false };
let site: fixtureSite.Site;
beforeAll(async () => {
  site = await fixtureSite.start([
    one,
    labelled,
    video,
    held,
    limited,
    dubbed,
    sound,
    ...catalogued.slice(1),
    subtitled,
    whole,
    gated,
    quiet,
  ]);
});
afterAll(() => site.close());

// Every request through the deny proxy, as the step's route would send it.
const viaProxy = () =>
  Effect.gen(function* () {
    return yield* HttpClient.HttpClient;
  }).pipe(
    Effect.provide(
      NodeHttpClient.layerUndiciNoDispatcher.pipe(
        Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, new Undici.ProxyAgent(site.proxy))),
      ),
    ),
  );

// The fixture downloader starts no process.
const services = Layer.merge(
  NodeFileSystem.layer,
  Layer.succeed(Spawner, {
    spawn: (c) => Effect.fail({ _tag: "spawn_error" as const, tool: c.tool.tool, reason: "none" }),
  }),
);

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (http: HttpClient.HttpClient): Run => ({
  tools: {},
  cacheDir: os.tmpdir(),
  scratch: os.tmpdir(),
  http,
  spacing: unset,
  rate: unset,
});

const recording = () => {
  const seen: Array<unknown> = [];
  const report: ProbeReport = {
    progress: (p) => Effect.sync(() => void seen.push(p)),
    notice: (n) => Effect.sync(() => void seen.push(n)),
    strategy: (s) => Effect.sync(() => void seen.push(s)),
    waiting: () => Effect.void,
    requests: () => Effect.void,
    list: (h) => Effect.sync(() => void seen.push(h)),
    entries: () => Effect.succeed("more"),
  };
  return { seen, report };
};

const open = fixture.open({ identity: { _tag: "anonymous" }, route: { _tag: "direct" } });

const tempFolder = Effect.sync(() => temp("fixture"));

it("claims only fixture item and list links", () => {
  expect(fixture.claims(fixtureSite.link("one"))).toBe("yes");
  expect(fixture.claims(fixtureSite.listLink("shelf"))).toBe("yes");
  expect(fixture.claims(fixtureSite.inListLink("one", "shelf"))).toBe("yes");
  expect(fixture.claims("http://fixture.test/other/one")).toBe("no");
  expect(fixture.claims("https://example.com/item/one")).toBe("no");
});

it.effect("probes an item and fetches its file through the route", () =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* open;
    const { report, seen } = recording();
    const probe = yield* inst.probe({ link: fixtureSite.link("one"), run, report });
    expect(probe._tag).toBe("probed");
    if (probe._tag !== "probed") return;
    expect(probe.probed.offer.catalog).toEqual({ title: "Fixture one" });
    expect(probe.probed.offer.formats.map((f) => [f.id, f.carries])).toEqual([
      ["original", ["document:1"]],
    ]);

    const folder = yield* tempFolder;
    const files = yield* inst.fetch({
      data: probe.probed.data,
      picks: [{ format: "original", parts: ["document:1"] }],
      folder,
      run,
      ending: Effect.never,
      report,
    });
    expect(files).toEqual([
      { format: "original", parts: ["document:1"], path: `${folder}/original.mp4` },
    ]);
    const bytes = yield* Effect.promise(() => fsp.readFile(`${folder}/original.mp4`));
    expect(Buffer.compare(bytes, one.bytes)).toBe(0);
    expect(seen.at(-1)).toEqual({ done: one.bytes.length, total: one.bytes.length, unit: "bytes" });
    expect(site.denied).toEqual([]);
  }).pipe(Effect.provide(services)),
);

it.effect("resumes a partial file with a range under the validator it started with", () =>
  Effect.gen(function* () {
    const http = yield* viaProxy();
    const run = runOf(http);
    const inst = yield* open;
    const { report } = recording();
    const half = one.bytes.length / 2;
    const etag = (yield* http.get(fixtureSite.link("one") + "/file")).headers["etag"]!;
    const fetchOne = (validator?: string) =>
      Effect.gen(function* () {
        const folder = yield* tempFolder;
        yield* Effect.promise(async () => {
          await fsp.writeFile(`${folder}/original.mp4.part`, one.bytes.subarray(0, half));
          if (validator !== undefined)
            await fsp.writeFile(`${folder}/original.mp4.part.etag`, validator);
        });
        const before = site.requests.length;
        yield* inst.fetch({
          data: {
            id: "one",
            formats: [
              { id: "original", ext: "mp4", size: one.bytes.length, url: "/item/one/file" },
            ],
          },
          picks: [{ format: "original", parts: ["document:1"] }],
          folder,
          run,
          ending: Effect.never,
          report,
        });
        const bytes = yield* Effect.promise(() => fsp.readFile(`${folder}/original.mp4`));
        expect(Buffer.compare(bytes, one.bytes)).toBe(0);
        expect(yield* Effect.promise(() => fsp.readdir(folder))).toEqual(["original.mp4"]);
        return site.requests.slice(before);
      });
    expect(yield* fetchOne(etag)).toEqual([`GET /item/one/file bytes=${half}-`]);
    // A partial whose validator is unknown can't be told from a changed file's.
    expect(yield* fetchOne()).toEqual(["GET /item/one/file"]);
  }).pipe(Effect.provide(services)),
);

it.effect("reads a missing item as gone", () =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* open;
    const { report } = recording();
    const error = yield* Effect.flip(
      inst.probe({ link: fixtureSite.link("missing"), run, report }),
    );
    expect(error).toEqual({ _tag: "gone" });
  }).pipe(Effect.provide(services)),
);

// Who spoke, for each sort of answer: the site's own word for a sign-in
// wall (fixture-site's 403 `{"error":"sign_in"}`), a refusal that names no
// reason, an item removed, and a link the downloader can't make an item of.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  [
    "the site's sign-in wall",
    fixtureSite.link("gated"),
    { code: "sign_in", class: { _tag: "wall", reason: "sign_in" } },
  ],
  [
    "a refusal that names no reason",
    fixtureSite.link("quiet"),
    { code: "sign_in", class: { _tag: "downloader", why: "refused" } },
  ],
  ["a removed item", fixtureSite.link("missing"), { _tag: "gone" }],
  [
    "a link that names no item",
    "http://fixture.test/other/one",
    { code: "not_an_item", class: { _tag: "downloader", why: "no_reader" } },
  ],
] as const)("says who spoke for %s", ([, link, expected]) =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* open;
    const error = yield* Effect.flip(inst.probe({ link, run, report: recording().report }));
    expect(error).toMatchObject(expected);
  }).pipe(Effect.provide(services)),
);

const probeOf = (id: string) =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* open;
    const probe = yield* inst.probe({
      link: fixtureSite.link(id),
      run,
      report: recording().report,
    });
    if (probe._tag !== "probed") return yield* Effect.die(probe);
    return { inst, run, probed: probe.probed };
  });

// What each item is and holds, which the library type's pick reads.
it.each(catalogued.map((i) => [i.id, i] as const))(
  "offers %s's catalog in Arroxy's fields",
  (id, item) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { probed } = yield* probeOf(id);
          expect(probed.offer.catalog).toEqual({ title: item.title, ...item.catalog });
        }),
      ).pipe(Effect.provide(services)),
    ),
);

it.effect(
  "offers the picture, then the original sound before a dub, and a sound of no language",
  () =>
    Effect.gen(function* () {
      expect((yield* probeOf(dubbed.id)).probed.offer.parts).toEqual([
        { id: "picture", kind: "picture" },
        { id: "sound:en", kind: "sound", language: "en", original: true },
        { id: "sound:de", kind: "sound", language: "de" },
      ]);
      expect((yield* probeOf(sound.id)).probed.offer.parts).toEqual([
        { id: "sound:und", kind: "sound" },
      ]);
    }).pipe(Effect.provide(services)),
);

it.effect(
  "offers a video's formats by height, codec, HDR and upscaling, the site's best last",
  () =>
    Effect.gen(function* () {
      const { probed } = yield* probeOf("video");
      const sizes = new Map(video.formats.map((f) => [f.id, f.bytes.length]));
      // The site lists its best first: every height from 2160p to 144p, with
      // HDR first at 2160p and 1440p and after the plain ones at 1080p.
      const ordered = [...probed.offer.formats].reverse();
      expect(ordered.map((f) => f.id)).toEqual([
        ...["2160", "1440"].flatMap((h) => [
          `${h}-vp9-hdr`,
          `${h}-av1-hdr`,
          `${h}-vp9`,
          `${h}-av1`,
        ]),
        "1080-vp9",
        "1080-av1",
        "1080-h264",
        "1080-h264-sr",
        "1080-vp9-hdr",
        "1080-av1-hdr",
        ...["720", "480", "360"].flatMap((h) => [`${h}-vp9`, `${h}-av1`, `${h}-h264`]),
        "360-muxed",
        "240-h264",
        "144-h264",
        "audio-opus-en",
        "audio-aac-en",
      ]);
      const byId = new Map(ordered.map((f) => [f.id, f]));
      expect(byId.get("2160-vp9-hdr")).toEqual({
        id: "2160-vp9-hdr",
        carries: ["picture"],
        container: "webm",
        size: sizes.get("2160-vp9-hdr"),
        width: 3840,
        height: 2160,
        frameRate: 60,
        hdr: true,
        videoCodec: "vp9",
      });
      expect(byId.get("1440-av1-hdr")).toMatchObject({
        height: 1440,
        frameRate: 60,
        hdr: true,
        videoCodec: "av1",
      });
      expect(byId.get("1080-vp9")).toMatchObject({ hdr: false, frameRate: 30, videoCodec: "vp9" });
      expect(byId.get("1080-h264-sr")).toMatchObject({ height: 1080, aiUpscaled: true });
      // H.264 alone below 360p, and none above 1080p.
      expect(
        ordered.filter((f) => f.height === 240 || f.height === 144).map((f) => f.videoCodec),
      ).toEqual(["h264", "h264"]);
      expect(ordered.filter((f) => (f.height ?? 0) > 1080).map((f) => f.videoCodec)).not.toContain(
        "h264",
      );
      expect(byId.get("360-muxed")).toMatchObject({
        carries: ["picture", "sound:en"],
        height: 360,
        audioCodec: "aac",
      });
      expect(byId.get("audio-opus-en")).toEqual({
        id: "audio-opus-en",
        carries: ["sound:en"],
        container: "webm",
        size: sizes.get("audio-opus-en"),
        audioCodec: "opus",
        audioBitrate: 160_000,
        channels: 2,
      });
    }).pipe(Effect.provide(services)),
);

it.effect(
  "labels formats, sound tracks and a 360° item as the site marks them, a flawed format demoted, and offers a size the site only estimates as an estimate",
  () =>
    Effect.gen(function* () {
      const { probed } = yield* probeOf("labelled");
      const byId = new Map(probed.offer.formats.map((f) => [f.id, f]));
      expect(probed.offer.vr).toBe(true);
      expect(byId.get("1080-damaged")).toMatchObject({ flaw: "damaged", demoted: 1 });
      expect(byId.get("720-watermarked")).toMatchObject({ flaw: "watermarked", demoted: 1 });
      expect(byId.get("1080-hls")).toMatchObject({ segmented: true, sizeApprox: 60 * 1024 });
      // A size the site only estimates is no exact size.
      expect(byId.get("1080-hls")).not.toHaveProperty("size");
      expect(byId.get("1080-premium")).toMatchObject({ segmented: true, enhancedBitrate: true });
      expect(byId.get("audio-spatial-en")).toMatchObject({ spatialAudio: true });
      // An unmarked format carries no label at all, and its exact size no
      // estimate.
      const plain = byId.get("1080-h264")!;
      for (const k of [
        "segmented",
        "enhancedBitrate",
        "flaw",
        "demoted",
        "spatialAudio",
        "sizeApprox",
      ])
        expect(plain).not.toHaveProperty(k);
      expect(probed.offer.parts.filter((p) => p.kind === "sound")).toEqual([
        { id: "sound:en", kind: "sound", language: "en", original: true },
        { id: "sound:de", kind: "sound", language: "de", aiDubbed: true },
        { id: "sound:en-desc", kind: "sound", language: "en", audioDescription: true },
      ]);
      // An item with no 360° picture says nothing of it.
      expect((yield* probeOf("video")).probed.offer).not.toHaveProperty("vr");
    }).pipe(Effect.provide(services)),
);

it.effect("fetches each picked format once, to its own file, and sums the progress", () =>
  Effect.gen(function* () {
    const { inst, run, probed } = yield* probeOf("video");
    const { report, seen } = recording();
    const folder = yield* tempFolder;
    const files = yield* inst.fetch({
      data: probed.data,
      picks: [
        { format: "1080-h264", parts: ["picture"] },
        { format: "360-muxed", parts: ["picture"] },
        { format: "360-muxed", parts: ["sound:en"] },
      ],
      folder,
      run: { ...run, connections: 4 },
      ending: Effect.never,
      report,
    });
    expect(files).toEqual([
      { format: "1080-h264", parts: ["picture"], path: `${folder}/1080-h264.mp4` },
      { format: "360-muxed", parts: ["picture", "sound:en"], path: `${folder}/360-muxed.mp4` },
    ]);
    for (const f of files) {
      const bytes = yield* Effect.promise(() => fsp.readFile(f.path));
      const served = video.formats.find((v) => v.id === f.format)!.bytes;
      expect(Buffer.compare(bytes, served)).toBe(0);
    }
    const total = ["1080-h264", "360-muxed"]
      .map((id) => video.formats.find((v) => v.id === id)!.bytes.length)
      .reduce((a, b) => a + b);
    expect(seen.at(-1)).toEqual({ done: total, total, unit: "bytes" });
    expect(site.requests).toEqual(
      expect.arrayContaining(["GET /item/video/file/1080-h264", "GET /item/video/file/360-muxed"]),
    );
  }).pipe(Effect.provide(services)),
);

it.effect("reads the site's 429 as a cooldown on the site, for the probe and the fetch", () =>
  Effect.gen(function* () {
    const { inst, run, probed } = yield* probeOf("limited");
    const { report } = recording();
    site.rateLimit(true, 30);
    const probe = yield* Effect.flip(
      inst.probe({ link: fixtureSite.link("limited"), run, report }),
    );
    expect(probe).toEqual({
      _tag: "engine_error",
      code: "rate_limited",
      class: { _tag: "cooldown", on: "site", after: 30_000 },
    });
    site.rateLimit(true);
    const fetch = yield* Effect.flip(
      inst.fetch({
        data: probed.data,
        picks: [{ format: "flac", parts: ["sound:und"] }],
        folder: yield* tempFolder,
        run,
        ending: Effect.never,
        report,
      }),
    );
    expect(fetch).toMatchObject({ code: "rate_limited", class: { _tag: "cooldown", on: "site" } });
    site.rateLimit(false);
    yield* inst.probe({ link: fixtureSite.link("limited"), run, report });
  }).pipe(Effect.provide(services)),
);

it.effect("holds a stalling item's probe until the test releases it", () =>
  Effect.gen(function* () {
    const run = runOf(yield* viaProxy());
    const inst = yield* open;
    const probing = yield* Effect.forkChild(
      inst.probe({ link: fixtureSite.link("held"), run, report: recording().report }),
    );
    yield* Effect.promise(() => site.held("held"));
    expect(probing.pollUnsafe()).toBeUndefined();
    site.release("held");
    const probe = yield* Fiber.join(probing);
    expect(probe._tag).toBe("probed");
  }).pipe(Effect.provide(services)),
);

// ---- Extras: subtitles, chapters, thumbnails, sections and SponsorBlock.

it.effect(
  "offers subtitle tracks as parts, a machine translation marked, with chapters, thumbnails and the duration",
  () =>
    Effect.gen(function* () {
      const { probed } = yield* probeOf("subtitled");
      const { offer } = probed;
      expect(offer.parts).toEqual([
        { id: "picture", kind: "picture" },
        { id: "sound:en", kind: "sound", language: "en", original: true },
        { id: "subtitle:de", kind: "subtitle", language: "de", title: "Deutsch", automatic: false },
        { id: "subtitle:en", kind: "subtitle", language: "en", title: "English", automatic: false },
        {
          id: "subtitle:en-x-auto",
          kind: "subtitle",
          language: "en",
          title: "English (auto-generated)",
          automatic: true,
        },
        {
          id: "subtitle:fr-x-auto-mt",
          kind: "subtitle",
          language: "fr",
          title: "French (auto-translated)",
          automatic: true,
          translated: true,
        },
      ]);
      expect(
        offer.formats
          .filter((f) => f.carries[0]?.startsWith("subtitle"))
          .map((f) => [f.id, f.carries, f.container]),
      ).toEqual([
        ["sub-en-vtt", ["subtitle:en"], "vtt"],
        ["sub-en-srt", ["subtitle:en"], "srt"],
        ["sub-de-ass", ["subtitle:de"], "ass"],
        ["sub-en-asr-vtt", ["subtitle:en-x-auto"], "vtt"],
        ["sub-fr-asr-vtt", ["subtitle:fr-x-auto-mt"], "vtt"],
      ]);
      // The site's seconds, in milliseconds.
      expect(offer.duration).toBe(subtitled.duration! * 1000);
      expect(offer.chapters).toEqual(
        subtitled.chapters!.map((c) => ({
          start: c.start * 1000,
          end: c.end! * 1000,
          title: c.title,
        })),
      );
      expect(offer.thumbnails).toEqual(
        subtitled.thumbnails!.map(({ id, ext, width, height }) => ({
          id,
          ext,
          width,
          height,
          url: `${fixtureSite.link(subtitled.id)}/thumbnail/${id}`,
        })),
      );
      expect(offer.description).toBe(subtitled.description);
      expect(offer.outputs).toEqual(["media", "subtitles", "thumbnail", "description"]);
      // An item with none of them offers only its media.
      const plain = yield* probeOf("video");
      expect(plain.probed.offer.outputs).toEqual(["media"]);
      expect(plain.probed.offer).not.toHaveProperty("chapters");
      expect(plain.probed.offer).not.toHaveProperty("thumbnails");
    }).pipe(Effect.provide(services)),
);

it.effect(
  "fetches a subtitle track as <part>.<ext> and a thumbnail as thumbnail.<ext>, each in a call of its own",
  () =>
    Effect.gen(function* () {
      const { inst, run, probed } = yield* probeOf("subtitled");
      const folder = yield* tempFolder;
      const fetch = (picks: Parameters<typeof inst.fetch>[0]["picks"]) =>
        inst.fetch({
          data: probed.data,
          picks,
          folder,
          run,
          ending: Effect.never,
          report: recording().report,
        });
      const subs = yield* fetch([
        { format: "sub-en-asr-vtt", parts: ["subtitle:en-x-auto"] },
        { format: "sub-de-ass", parts: ["subtitle:de"] },
      ]);
      expect(subs).toEqual([
        {
          format: "sub-en-asr-vtt",
          parts: ["subtitle:en-x-auto"],
          path: `${folder}/subtitle.en-x-auto.vtt`,
        },
        { format: "sub-de-ass", parts: ["subtitle:de"], path: `${folder}/subtitle.de.ass` },
      ]);
      const vtt = yield* Effect.promise(() =>
        fsp.readFile(`${folder}/subtitle.en-x-auto.vtt`, "utf8"),
      );
      const served = (id: string) => subtitled.subtitles?.find((t) => t.id === id)?.files[0]?.text;
      expect(vtt).toBe(served("en-asr"));
      const ass = yield* Effect.promise(() => fsp.readFile(`${folder}/subtitle.de.ass`, "utf8"));
      expect(ass).toBe(served("de"));

      const thumbnail = yield* fetch([{ thumbnail: "large" }]);
      expect(thumbnail).toEqual([{ format: "large", parts: [], path: `${folder}/thumbnail.webp` }]);
      const bytes = yield* Effect.promise(() => fsp.readFile(`${folder}/thumbnail.webp`));
      expect(Buffer.compare(bytes, subtitled.thumbnails![1]!.bytes)).toBe(0);
      expect(site.requests).toEqual(
        expect.arrayContaining([
          "GET /item/subtitled/subtitle/en-asr.vtt",
          "GET /item/subtitled/subtitle/de.ass",
          "GET /item/subtitled/thumbnail/large",
        ]),
      );
    }).pipe(Effect.provide(services)),
);

// Bug: a file already in the folder was kept whatever range was asked, so
// a whole file stood in for a section, or a section for a whole file.
it.effect("fetches the whole format and each range as asked into a folder holding another's", () =>
  Effect.gen(function* () {
    const { inst, run, probed } = yield* probeOf("subtitled");
    const folder = yield* tempFolder;
    const served = subtitled.formats.find((f) => f.id === "720-h264")!.bytes;
    const fetchInto = (range?: { readonly from: number; readonly to: number }) =>
      Effect.flatMap(
        inst.fetch({
          data: probed.data,
          picks: [{ format: "720-h264", parts: ["picture"] }],
          folder,
          ...(range === undefined ? {} : { range }),
          run,
          ending: Effect.never,
          report: recording().report,
        }),
        ([f]) => Effect.promise(() => fsp.readFile(f!.path)),
      );
    const section = (from: number, to: number) => fixtureSite.sectionOf(served, 120, from, to);
    expect(
      Buffer.compare(yield* fetchInto({ from: 30_000, to: 60_000 }), section(30_000, 60_000)),
    ).toBe(0);
    expect(Buffer.compare(yield* fetchInto(), served)).toBe(0);
    expect(
      Buffer.compare(yield* fetchInto({ from: 60_000, to: 90_000 }), section(60_000, 90_000)),
    ).toBe(0);
    // One sharing its start with the first.
    expect(
      Buffer.compare(yield* fetchInto({ from: 30_000, to: 90_000 }), section(30_000, 90_000)),
    ).toBe(0);
  }).pipe(Effect.provide(services)),
);

it.effect(
  "fetches a range of a format where the site serves sections, and says where each file starts",
  () =>
    Effect.gen(function* () {
      const { inst, run, probed } = yield* probeOf("subtitled");
      const folder = yield* tempFolder;
      const range = { from: 30_000, to: 60_000 };
      const files = yield* inst.fetch({
        data: probed.data,
        picks: [
          { format: "720-h264", parts: ["picture"] },
          { format: "sub-en-srt", parts: ["subtitle:en"] },
        ],
        folder,
        range,
        run,
        ending: Effect.never,
        report: recording().report,
      });
      expect(files).toEqual([
        {
          format: "720-h264",
          parts: ["picture"],
          path: expect.stringMatching(/720-h264\..*mp4$/),
          starts: range.from,
        },
        {
          format: "sub-en-srt",
          parts: ["subtitle:en"],
          path: `${folder}/subtitle.en.srt`,
        },
      ]);
      const served = subtitled.formats.find((f) => f.id === "720-h264")!.bytes;
      const bytes = yield* Effect.promise(() => fsp.readFile(files[0]!.path));
      const section = fixtureSite.sectionOf(served, 120, 30_000, 60_000);
      expect(section.length).toBeLessThan(served.length);
      expect(Buffer.compare(bytes, section)).toBe(0);
      expect(site.requests).toContain("GET /item/subtitled/file/720-h264?from=30000&to=60000");
      // A site that serves no sections sends the whole file.
      const other = yield* probeOf("whole");
      const wholeFolder = yield* tempFolder;
      const [file] = yield* other.inst.fetch({
        data: other.probed.data,
        picks: [{ format: "720-h264", parts: ["picture"] }],
        folder: wholeFolder,
        range,
        run: other.run,
        ending: Effect.never,
        report: recording().report,
      });
      expect(file?.starts).toBeUndefined();
      const all = yield* Effect.promise(() => fsp.readFile(`${wholeFolder}/720-h264.mp4`));
      expect(all.length).toBe(whole.formats.find((f) => f.id === "720-h264")!.bytes.length);
    }).pipe(Effect.provide(services)),
);

it.effect(
  "reads the site's subtitle limit as a cooldown on subtitles alone, which lets the media through",
  () =>
    Effect.gen(function* () {
      const { inst, run, probed } = yield* probeOf("subtitled");
      const fetch = (picks: Parameters<typeof inst.fetch>[0]["picks"]) =>
        Effect.flatMap(tempFolder, (folder) =>
          inst.fetch({
            data: probed.data,
            picks,
            folder,
            run,
            ending: Effect.never,
            report: recording().report,
          }),
        );
      site.rateLimitSubtitles(true, 60);
      const error = yield* Effect.flip(fetch([{ format: "sub-en-vtt", parts: ["subtitle:en"] }]));
      expect(error).toEqual({
        _tag: "engine_error",
        code: "rate_limited",
        class: { _tag: "cooldown", on: { request: "subtitles" }, after: 60_000 },
      });
      const media = yield* fetch([{ format: "audio-aac-en", parts: ["sound:en"] }]);
      expect(media).toHaveLength(1);
      yield* fetch([{ thumbnail: "small" }]);
      site.rateLimitSubtitles(false);
      yield* fetch([{ format: "sub-en-vtt", parts: ["subtitle:en"] }]);
    }).pipe(Effect.provide(services)),
);

it.effect("answers SponsorBlock's skipSegments by video and category, or none, or as down", () =>
  Effect.gen(function* () {
    const http = yield* viaProxy();
    const ask = (query: string) =>
      Effect.gen(function* () {
        const res = yield* http.get(`http://fixture.test/sponsorblock/skipSegments?${query}`);
        return { status: res.status, body: res.status === 200 ? yield* res.json : undefined };
      }).pipe(Effect.orDie);
    const both = encodeURIComponent(JSON.stringify(["sponsor", "selfpromo"]));
    const answered = yield* ask(`videoID=subtitled&categories=${both}`);
    expect(answered.status).toBe(200);
    expect(answered.body).toEqual([
      expect.objectContaining({
        category: "sponsor",
        actionType: "skip",
        segment: [30, 45],
        videoDuration: 120,
      }),
      expect.objectContaining({ category: "selfpromo", actionType: "skip", segment: [95, 105] }),
    ]);
    // `sponsor` alone by default, and repeated `category` as well as JSON.
    expect((yield* ask("videoID=subtitled")).body).toEqual([
      expect.objectContaining({ category: "sponsor" }),
    ]);
    expect((yield* ask("videoID=subtitled&category=intro")).body).toEqual([
      expect.objectContaining({ category: "intro", segment: [0, 8] }),
    ]);
    expect((yield* ask("videoID=video")).status).toBe(404);
    expect((yield* ask("categories=%5B%5D")).status).toBe(400);
    // Viewers report a segment later.
    site.segments("video", [{ category: "sponsor", segment: [10, 20] }]);
    expect((yield* ask("videoID=video")).body).toEqual([
      expect.objectContaining({ segment: [10, 20] }),
    ]);
    site.sponsorBlock("none");
    expect((yield* ask(`videoID=subtitled&categories=${both}`)).status).toBe(404);
    site.sponsorBlock("down");
    expect((yield* ask(`videoID=subtitled&categories=${both}`)).status).toBe(503);
    site.sponsorBlock("answers");
    site.segments("video", []);
    expect(site.denied).toEqual([]);
  }),
);

// yt-dlp sends a plain `http://` request to an HTTP proxy in absolute form,
// whose query the proxy must pass on.
it("passes an absolute-form request's query through the proxy", async () => {
  const proxy = new URL(site.proxy);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    nodeHttp
      .get(
        {
          host: proxy.hostname,
          port: proxy.port,
          path: "http://fixture.test/sponsorblock/skipSegments?videoID=subtitled",
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
      .on("error", reject);
  });
  expect(status).toBe(200);
});
