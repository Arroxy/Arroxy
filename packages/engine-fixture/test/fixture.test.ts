import { createHash } from "node:crypto";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { Cause, Effect, Layer, Stream } from "effect";
import { HttpClient } from "effect/http";
import type { PlayableFile, ProbeReport } from "@arroxy/engine/downloader";
import { type Run, Spawner } from "@arroxy/engine/values";
import * as fixtureSite from "@arroxy/fixture-site/site";
import { fixture, playControl } from "../src/fixture.ts";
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

// ---- Extras: subtitles, chapters, thumbnails, sections and SponsorBlock.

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
  "answers SponsorBlock's skipSegments by hash prefix and category, or none, or as down",
  () =>
    Effect.gen(function* () {
      const http = yield* viaProxy();
      const ask = (id: string, query = "") =>
        Effect.gen(function* () {
          const prefix = createHash("sha256").update(id).digest("hex").slice(0, 5);
          const res = yield* http.get(
            `http://fixture.test/sponsorblock/skipSegments/${prefix}?${query}`,
          );
          if (res.status !== 200) return { status: res.status, segments: undefined };
          const videos = (yield* res.json) as ReadonlyArray<{ videoID: string; segments: unknown }>;
          // Another video that shares the prefix comes first.
          expect(videos.map((v) => v.videoID)).toEqual(["another", id]);
          return { status: res.status, segments: videos[1]!.segments };
        }).pipe(Effect.orDie);
      const both = `categories=${encodeURIComponent(JSON.stringify(["sponsor", "selfpromo"]))}`;
      expect((yield* ask("subtitled", both)).segments).toEqual([
        expect.objectContaining({
          category: "sponsor",
          actionType: "skip",
          segment: [30, 45],
          videoDuration: 120,
        }),
        expect.objectContaining({ category: "selfpromo", actionType: "skip", segment: [95, 105] }),
      ]);
      // `sponsor` alone by default, and repeated `category` as well as JSON.
      expect((yield* ask("subtitled")).segments).toEqual([
        expect.objectContaining({ category: "sponsor" }),
      ]);
      expect((yield* ask("subtitled", "category=intro")).segments).toEqual([
        expect.objectContaining({ category: "intro", segment: [0, 8] }),
      ]);
      expect((yield* ask("video")).status).toBe(404);
      expect((yield* http.get("http://fixture.test/sponsorblock/skipSegments/xyz")).status).toBe(
        400,
      );
      // Viewers report a segment later.
      site.segments("video", [{ category: "sponsor", segment: [10, 20] }]);
      expect((yield* ask("video")).segments).toEqual([
        expect.objectContaining({ segment: [10, 20] }),
      ]);
      site.sponsorBlock("none");
      expect((yield* ask("subtitled", both)).status).toBe(404);
      site.sponsorBlock("down");
      expect((yield* ask("subtitled", both)).status).toBe(503);
      site.sponsorBlock("answers");
      site.segments("video", []);
      expect(site.denied).toEqual([]);
    }),
);

// ---- Playing an item: the made-up files of the fixture's `play`.

// Byte `i` of a played file is `(i * 7 + salt) mod 251`: salt 17 for a format
// carrying the picture, 91 for any other.
const playedByte = (salt: number, i: number) => (i * 7 + salt) % 251;
const carrying = (
  offer: {
    readonly formats: ReadonlyArray<{
      readonly id: string;
      readonly carries: ReadonlyArray<string>;
    }>;
  },
  part: string,
) => {
  const f = offer.formats.find((x) => x.carries.some((c) => c.startsWith(part)))!;
  return { format: f.id, parts: f.carries };
};

it.effect(
  "plays a picture format and a sound format as made-up files whose bytes a test can check",
  () =>
    Effect.gen(function* () {
      const { inst, run, probed } = yield* probeOf("subtitled");
      const [picture, audio] = yield* inst.play!({
        data: probed.data,
        picks: [carrying(probed.offer, "picture"), carrying(probed.offer, "sound")],
        run,
      });
      expect(picture).toMatchObject({
        mime: "video/mp4",
        codecs: "avc1.42E01E",
        duration: 120,
        size: 16 + 5 * 1024,
        index: {
          _tag: "pieces",
          init: 16,
          entries: [0, 1, 2, 3, 4].map((i) => ({
            start: 16 + i * 1024,
            size: 1024,
            time: 2 * i,
            duration: 2,
          })),
        },
      });
      expect(audio).toMatchObject({ mime: "audio/mp4", codecs: "mp4a.40.2", size: 16 + 5 * 1024 });
      for (const [p, salt] of [
        [picture!, 17],
        [audio!, 91],
      ] as const) {
        const chunks = yield* Stream.runCollect((p as PlayableFile).read({ from: 1000, to: 1100 }));
        const got = Buffer.concat(chunks.map((c) => Buffer.from(c)));
        expect([...got]).toEqual(Array.from({ length: 101 }, (_, k) => playedByte(salt, 1000 + k)));
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
);

it.effect("fails the read a test names with reprobe, once, and counts every read", () =>
  Effect.gen(function* () {
    const { inst, run, probed } = yield* probeOf("sound");
    const [audio] = yield* inst.play!({
      data: probed.data,
      picks: [carrying(probed.offer, "sound")],
      run,
    });
    const read = Stream.runCollect((audio as PlayableFile).read({ from: 0, to: 9 }));
    playControl.reset();
    playControl.failRead(2);
    yield* read;
    const failed = yield* Effect.exit(read);
    expect(failed._tag === "Failure" ? Cause.squash(failed.cause) : undefined).toMatchObject({
      _tag: "engine_error",
      class: { _tag: "reprobe" },
    });
    yield* read;
    expect(playControl.reads()).toBe(3);
  }).pipe(Effect.scoped, Effect.provide(services)),
);
