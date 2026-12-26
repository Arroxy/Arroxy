import type { Format, Offer, Part } from "@arroxy/engine/values";
import { expect, it } from "@effect/vitest";
import { playPicks } from "../src/play-picks.ts";

const part = (id: string, kind: Part["kind"], more: Partial<Part> = {}): Part => ({
  id,
  kind,
  ...more,
});
const video = (
  id: string,
  height: number,
  codec: NonNullable<Format["videoCodec"]>,
  bitrate = 1,
): Format => ({
  id,
  carries: ["picture"],
  height,
  videoCodec: codec,
  bitrate,
});
const sound = (
  id: string,
  track: string,
  codec: NonNullable<Format["audioCodec"]>,
  bits: number,
): Format => ({
  id,
  carries: [track],
  audioCodec: codec,
  audioBitrate: bits,
});
const offerOf = (formats: ReadonlyArray<Format>, parts: ReadonlyArray<Part> = []): Offer =>
  ({
    link: "http://fixture.test/item/a",
    parts: [part("picture", "picture"), part("sound:en", "sound"), ...parts],
    formats,
    outputs: ["media"],
  }) as unknown as Offer;

it("a ladder takes one picture per height, H.264 first, and the sound of the picture's codec at the lowest enough bitrate", () => {
  const r = playPicks(
    offerOf([
      video("v360-vp9", 360, "vp9"),
      video("v360-avc", 360, "h264"),
      video("v720-vp9", 720, "vp9"),
      video("v100", 100, "h264"),
      sound("a-opus", "sound:en", "opus", 160_000),
      sound("a-aac-48", "sound:en", "aac", 48_000),
      sound("a-aac-128", "sound:en", "aac", 128_000),
      sound("a-aac-192", "sound:en", "aac", 192_000),
    ]),
  );
  expect(r._tag === "ladder" && r.picks).toEqual([
    { format: "v360-avc", parts: ["picture"] },
    { format: "v720-vp9", parts: ["picture"] },
    { format: "a-aac-192", parts: ["sound:en"] },
  ]);
});

it("a player's pictures go by picture size: a wide film at 1920 by 804 and a Short at 1080 by 1920 are 1080p, and a wide film's smallest is offered as 144p", () => {
  const at = (id: string, width: number, height: number) => ({
    ...video(id, height, "h264"),
    width,
  });
  const audio = sound("a", "sound:en", "aac", 128_000);
  const named = (...pictures: ReadonlyArray<Format>) => {
    const r = playPicks(offerOf([...pictures, audio]));
    return r._tag === "ladder" && [r.picks.map((p) => p.format), r.pictures];
  };
  expect(named(at("film", 1920, 804), at("small", 256, 106), at("tiny", 128, 54))).toEqual([
    ["small", "film", "a"],
    [
      { height: 106, pictureSize: 144 },
      { height: 804, pictureSize: 1080 },
    ],
  ]);
  expect(named(at("short", 1080, 1920), at("short-720", 720, 1280))).toEqual([
    ["short-720", "short", "a"],
    [
      { height: 1280, pictureSize: 720 },
      { height: 1920, pictureSize: 1080 },
    ],
  ]);
});

it("an offer with no separate pictures plays its muxed file nearest 360p whole, and one with none can only be downloaded", () => {
  const muxed = (id: string, height: number): Format => ({
    id,
    carries: ["picture", "sound:en"],
    height,
  });
  const r = playPicks(offerOf([muxed("m720", 720), muxed("m240", 240), muxed("m480", 480)]));
  expect(r).toMatchObject({
    _tag: "whole",
    pick: { format: "m240", parts: ["picture", "sound:en"] },
  });
  expect(playPicks(offerOf([{ id: "pic", carries: ["picture"], segmented: true }]))).toEqual({
    _tag: "none",
  });
});

it("an offer of segmented pictures and sounds apart, as YouTube serves a live stream, lists its pictures one per height with its first track's best segmented sound", () => {
  const seg = (f: Format): Format => ({ ...f, segmented: true });
  const offer = offerOf(
    [
      seg(video("p144", 144, "h264")),
      seg(video("p720", 720, "h264")),
      seg(video("p360", 360, "h264")),
      seg({ ...sound("low-en", "sound:en", "aac", 48_000) }),
      seg({ ...sound("high-en", "sound:en", "aac", 128_000) }),
      seg({ ...sound("high-de", "sound:de", "aac", 256_000) }),
    ],
    [part("sound:de", "sound")],
  );
  for (const o of [offer, { ...offer, live: "live" as const }]) {
    const r = playPicks(o);
    expect(r._tag === "listed" && r.picks).toEqual([
      { format: "p144", parts: ["picture"] },
      { format: "p360", parts: ["picture"] },
      { format: "p720", parts: ["picture"] },
      { format: "high-en", parts: ["sound:en"] },
    ]);
  }
  // Pictures with no sound to play beside them play nothing.
  expect(
    playPicks({ ...offer, formats: offer.formats.filter((f) => f.carries[0] === "picture") }),
  ).toEqual({
    _tag: "none",
  });
});
