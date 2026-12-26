import type { Playable, PlayableFile, PlayableList, PlayIndex } from "@arroxy/engine/downloader";
import type { Format, Offer } from "@arroxy/engine/values";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { StepRef } from "../src/model.ts";
import { OPEN_EVERY, type PlayTask, makePlaying, REPROBE_EVERY, usable } from "../src/playing.ts";
import type { PlaySource, Playback } from "../src/playback.ts";
import type { FetchData, Started } from "../src/sites.ts";

const formats: ReadonlyArray<Format> = [
  { id: "sub-en", carries: ["subtitle:en"], container: "vtt" },
  { id: "v360", carries: ["picture"], height: 360, videoCodec: "h264" },
  { id: "v720", carries: ["picture"], height: 720, videoCodec: "h264" },
  { id: "a", carries: ["sound:en"], audioCodec: "aac", audioBitrate: 128_000 },
];
const offer = {
  link: "http://fixture.test/item/w",
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound:en", kind: "sound" },
    { id: "subtitle:en", kind: "subtitle", language: "en", title: "English" },
  ],
  formats,
  outputs: ["media"],
  duration: 90_000,
} as unknown as Offer;
const data = (n: number): FetchData =>
  ({ downloader: "fake", data: { n }, link: offer.link }) as unknown as FetchData;
const task = (n: number): PlayTask => ({
  task: "t_1",
  epoch: 1,
  site: "fixture",
  fetchData: data(n),
  offer,
});
const playable = (format: string, salt: number): PlayableFile => ({
  _tag: "file",
  format,
  parts: [],
  mime: "video/mp4",
  codecs: "avc1",
  bandwidth: 1,
  duration: 90,
  size: salt,
  index: { _tag: "whole" },
  read: () => {
    throw new Error("unused");
  },
});

const listPlayable = (format: string): PlayableList => ({
  _tag: "list",
  format,
  parts: ["picture", "sound:en"],
  mime: "video/mp2t",
  codecs: "avc1",
  bandwidth: 1,
  duration: 90,
  playlist: Effect.succeed("#EXTM3U"),
  fetch: () => {
    throw new Error("unused");
  },
});
const hlsOffer = {
  ...offer,
  formats: [
    {
      id: "h360",
      carries: ["picture", "sound:en"],
      height: 360,
      videoCodec: "h264",
      segmented: true,
    },
    {
      id: "h720",
      carries: ["picture", "sound:en"],
      height: 720,
      videoCodec: "h264",
      segmented: true,
    },
  ],
} as unknown as Offer;

// What the playing module asks of its neighbours, recorded.
const harness = (
  opts: {
    offered?: PlayTask | undefined;
    held?: boolean;
    staleFirst?: boolean;
    renewed?: PlayTask | undefined;
    plays?: boolean;
    lists?: boolean;
  } = {},
) => {
  let clock = 1_000_000_000;
  const log: Array<string> = [];
  const sources: Array<PlaySource> = [];
  let served = 1;
  const steps: Array<StepRef> = [];
  const playback: Playback = {
    open: (session, source) => {
      sources.push(source);
      log.push(`open ${session}`);
      return {
        id: `id${sources.length}`,
        paths: {
          manifest: `/play/id${sources.length}/manifest.${source.kind === "hls" ? "m3u8" : "mpd"}`,
          captions: [],
        },
      };
    },
    end: (id) => void log.push(`end ${id}`),
    endSession: (session) => void log.push(`endSession ${session}`),
    handle: () => false,
  };
  const playing = makePlaying({
    sites: {
      play: (step, _site, fd, picks, ready, onEnd) =>
        Effect.suspend((): Effect.Effect<Started> => {
          steps.push(step);
          log.push(`play ${(fd.data as { n: number }).n} ${picks.map((p) => p.format).join(",")}`);
          if (opts.held === true) return Effect.succeed({ _tag: "ended" } as const);
          if (opts.staleFirst === true && (fd.data as { n: number }).n === 1)
            return Effect.as(onEnd({ _tag: "reprobe" }), { _tag: "ended" } as const);
          const made = opts.lists === true ? listPlayable("h360") : playable("v360", served++);
          return Effect.as(ready([made]), { _tag: "started" } as const);
        }),
      stop: (step) => Effect.sync(() => void log.push(`stop ${step.on}`)),
      plays: () => opts.plays !== false,
      forget: (fd) => Effect.sync(() => void log.push(`forget ${(fd.data as { n: number }).n}`)),
    },
    playback,
    caption: (_t, _step, pick) =>
      Effect.sync(() => {
        log.push(`caption ${pick.format}`);
        return "WEBVTT";
      }),
    now: Effect.sync(() => clock),
    tasks: {
      of: (id, session) =>
        Effect.succeed(id === "t_1" && session === "s_1" ? (opts.offered ?? task(1)) : undefined),
      reprobe: () => Effect.sync(() => void log.push("reprobe")),
      awaitNew: () => Effect.succeed("renewed" in opts ? opts.renewed : task(2)),
    },
  });
  return { playing, log, sources, advance: (us: number) => void (clock += us), steps };
};

it.effect(
  "a playback whose formats never came fails its first request, and ending a session or a task ends its playbacks and stops their steps",
  () =>
    Effect.gen(function* () {
      const held = harness({ held: true });
      expect((yield* held.playing.open({ id: "s_1" }, "t_1"))._tag).toBe("opened");
      expect(yield* Effect.flip(held.sources[0]!.ready)).toMatchObject({ _tag: "engine_error" });
      yield* held.sources[0]!.closed;
      expect(held.log.slice(-2)).toEqual(["end id1", "stop 1"]);

      const h = harness();
      yield* h.playing.open({ id: "s_1" }, "t_1");
      yield* h.playing.endSession("s_1");
      expect(h.log.slice(-2)).toEqual(["end id1", "stop 1"]);
      h.advance(OPEN_EVERY);
      yield* h.playing.open({ id: "s_1" }, "t_1");
      yield* h.playing.endTask("t_1");
      expect(h.log.slice(-2)).toEqual(["end id2", "stop 2"]);
    }),
);

it.effect("a downloader that can't play is refused, and whyNot says as open would", () =>
  Effect.gen(function* () {
    const h = harness({ plays: false });
    expect(yield* h.playing.whyNot({ id: "s_1" }, "t_1")).toBe("no_format");
    expect(yield* h.playing.open({ id: "s_1" }, "t_1")).toEqual({
      _tag: "refused",
      why: "no_format",
    });
    const can = harness();
    expect(yield* can.playing.whyNot({ id: "s_1" }, "t_1")).toBeUndefined();
    expect(yield* can.playing.whyNot({ id: "s_2" }, "t_1")).toBe("not_held");
  }),
);

it.effect(
  "a caption's fetch ends with its playback, and a probe made at the start counts toward the 15 seconds",
  () =>
    Effect.gen(function* () {
      const h = harness({ staleFirst: true });
      yield* h.playing.open({ id: "s_1" }, "t_1");
      yield* h.sources[0]!.ready;
      // The data was stale at the start: its probe was the one in 15 seconds.
      expect(yield* Effect.flip(h.sources[0]!.refresh)).toMatchObject({ _tag: "engine_error" });
      h.advance(REPROBE_EVERY);
      expect((yield* h.sources[0]!.refresh).map((p) => p.format)).toEqual(["v360"]);
      yield* h.sources[0]!.captions[0]!.vtt;
      yield* h.playing.endSession("s_1");
      expect(h.log.filter((l) => l.startsWith("stop "))).toContain("stop 1.subtitle:en");
    }),
);

it("a ladder plays the formats the engine indexed, and none when no picture or no sound is left", () => {
  const of = (format: string, mime: string, index: PlayIndex): Playable => ({
    ...playable(format, 1),
    mime,
    index,
  });
  const pieces: PlayIndex = { _tag: "pieces", init: 1, entries: [] };
  const whole: PlayIndex = { _tag: "whole" };
  const ladder = [
    of("v360", "video/mp4", whole),
    of("v720", "video/mp4", pieces),
    of("a", "audio/mp4", pieces),
  ];
  expect(usable(ladder)?.map((p) => p.format)).toEqual(["v720", "a"]);
  expect(usable([of("v", "video/mp4", whole), of("a", "audio/mp4", pieces)])).toBeUndefined();
  expect(usable([of("m", "video/mp4", whole)])?.map((p) => p.format)).toEqual(["m"]);
});

it.effect(
  "a live stream plays as an HLS playback the answer calls live, with no length, its source with none either",
  () =>
    Effect.gen(function* () {
      const { duration: _, ...noLength } = hlsOffer;
      const h = harness({
        offered: { ...task(1), offer: { ...noLength, live: "live" } },
        lists: true,
      });
      expect(yield* h.playing.open({ id: "s_1" }, "t_1")).toEqual({
        _tag: "opened",
        paths: {
          manifest: "/play/id1/manifest.m3u8",
          duration: 0,
          live: true,
          pictures: [
            { height: 360, pictureSize: 360 },
            { height: 720, pictureSize: 720 },
          ],
          captions: [],
        },
      });
      expect(h.sources[0]).toMatchObject({ kind: "hls", duration: 0 });
    }),
);
