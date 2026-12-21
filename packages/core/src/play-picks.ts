// What a player is given of an item's offer to play (ARCHITECTURE.md, Site
// pages, "Playback"): a ladder of pictures and one sound the player switches
// among, or, where the offer has no formats it can switch among, the one muxed
// file that plays whole.  Pure: it reads the offer and decides nothing about
// where the bytes come from.
//
// A third way: where the offer has neither, the formats the site serves as
// segment lists (HLS), a list of them the player switches among, each played
// as the site serves it: those that carry picture and sound, else its
// pictures with one sound beside them, as YouTube serves a live stream.

import type { Format, Offer, Part, Pick } from "@arroxy/engine/values";

/** How many rungs a ladder keeps. */
const RUNGS = 8;
/** The lowest picture worth a rung. */
const LOWEST = 144;
/** The sound's bitrate that is enough, bits/s. */
const ENOUGH_SOUND = 160_000;
/** The height a muxed floor aims at. */
const FLOOR_HEIGHT = 360;

export type PlayPicks =
  | {
      readonly _tag: "ladder";
      readonly picks: ReadonlyArray<Pick>;
      readonly captions: ReadonlyArray<Caption>;
    }
  | { readonly _tag: "whole"; readonly pick: Pick; readonly captions: ReadonlyArray<Caption> }
  | {
      readonly _tag: "listed";
      readonly picks: ReadonlyArray<Pick>;
      readonly captions: ReadonlyArray<Caption>;
    }
  | { readonly _tag: "none" };

/** A subtitle track the player offers: the offer's part, in the format that is already WebVTT. */
export interface Caption {
  readonly part: string;
  readonly format: string;
  readonly language: string;
  readonly label: string;
  readonly automatic: boolean;
}

const pictureOf = (f: Format) => f.carries.includes("picture");
const soundsOf = (f: Format) => f.carries.filter((c) => c.startsWith("sound:"));
// H.264 plays everywhere a player runs; the others where it knows them.
const codecRank = (f: Format) =>
  f.videoCodec === "h264" ? 0 : f.videoCodec === "vp9" ? 1 : f.videoCodec === "av1" ? 2 : 3;
const better = (a: Format, b: Format) =>
  codecRank(a) - codecRank(b) || (b.bitrate ?? 0) - (a.bitrate ?? 0);

const ladderOf = (formats: ReadonlyArray<Format>): ReadonlyArray<Format> => {
  const byHeight = new Map<number, Format>();
  for (const f of formats) {
    if (!pictureOf(f) || soundsOf(f).length > 0 || f.segmented === true) continue;
    const h = f.height ?? 0;
    if (h < LOWEST) continue;
    const had = byHeight.get(h);
    if (had === undefined || better(f, had) < 0) byHeight.set(h, f);
  }
  return [...byHeight.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, f]) => f)
    .slice(-RUNGS);
};

// Segmented formats with picture and sound, one per height, lowest first.
const listedOf = (formats: ReadonlyArray<Format>): ReadonlyArray<Format> => {
  const byHeight = new Map<number, Format>();
  for (const f of formats) {
    if (!pictureOf(f) || soundsOf(f).length === 0 || f.segmented !== true) continue;
    const h = f.height ?? 0;
    const had = byHeight.get(h);
    if (had === undefined || better(f, had) < 0) byHeight.set(h, f);
  }
  return [...byHeight.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, f]) => f)
    .slice(-RUNGS);
};

const soundTrack = (parts: ReadonlyArray<Part>): Part | undefined => {
  const sounds = parts.filter((p) => p.kind === "sound");
  return (
    sounds.find((p) => p.original === true) ??
    sounds.find((p) => p.siteDefault === true) ??
    sounds[0]
  );
};

// One track's sound: its codec the picture's (AAC beside H.264, else Opus)
// where it has one, at the lowest bitrate that is enough, else the highest.
const soundOf = (formats: ReadonlyArray<Format>, track: Part, h264: boolean) => {
  const mine = formats.filter(
    (f) =>
      !pictureOf(f) && f.segmented !== true && f.carries.length === 1 && f.carries[0] === track.id,
  );
  const like = mine.filter((f) => f.audioCodec === (h264 ? "aac" : "opus"));
  const pool = like.length > 0 ? like : mine;
  const bits = (f: Format) => f.audioBitrate ?? f.bitrate ?? 0;
  const enough = pool.filter((f) => bits(f) >= ENOUGH_SOUND).sort((a, b) => bits(a) - bits(b))[0];
  return enough ?? [...pool].sort((a, b) => bits(b) - bits(a))[0];
};

const captionsOf = (offer: Offer): ReadonlyArray<Caption> =>
  offer.parts.flatMap((p) => {
    const format = offer.formats.find((f) => f.carries.includes(p.id) && f.container === "vtt");
    if (p.kind !== "subtitle" || p.translated === true || format === undefined) return [];
    const language = p.language ?? "und";
    return [
      {
        part: p.id,
        format: format.id,
        language,
        label: p.title ?? language,
        automatic: p.automatic === true,
      },
    ];
  });

/**
 * What to play of `offer`: a ladder of its separate pictures, from the
 * lowest worth showing, with the sound of its original (else default, else
 * first) track; else its muxed file nearest 360p; else its segmented formats
 * with picture and sound, one per height, else its segmented pictures, one
 * per height, with that track's segmented sound; else none, and the item can
 * only be downloaded.  A live stream plays only its segmented formats: a ladder or a
 * whole file is read by an index, which a stream still going on has none of.
 */
export const playPicks = (offer: Offer): PlayPicks => {
  const captions = captionsOf(offer);
  if (offer.live === "live") return listedPicks(offer, captions);
  const track = soundTrack(offer.parts);
  const ladder = ladderOf(offer.formats);
  if (track !== undefined && ladder.length > 0) {
    const sound = soundOf(
      offer.formats,
      track,
      ladder.some((f) => f.videoCodec === "h264"),
    );
    if (sound !== undefined)
      return {
        _tag: "ladder",
        picks: [
          ...ladder.map((f) => ({ format: f.id, parts: ["picture"] })),
          { format: sound.id, parts: [track.id] },
        ],
        captions,
      };
  }
  const muxed = offer.formats
    .filter((f) => pictureOf(f) && soundsOf(f).length > 0 && f.segmented !== true)
    .sort(
      (a, b) => Math.abs((a.height ?? 0) - FLOOR_HEIGHT) - Math.abs((b.height ?? 0) - FLOOR_HEIGHT),
    )[0];
  if (muxed !== undefined)
    return { _tag: "whole", pick: { format: muxed.id, parts: [...muxed.carries] }, captions };
  return listedPicks(offer, captions);
};

// Segmented pictures alone, one per height, lowest first.
const listedPicturesOf = (formats: ReadonlyArray<Format>): ReadonlyArray<Format> => {
  const byHeight = new Map<number, Format>();
  for (const f of formats) {
    if (!pictureOf(f) || soundsOf(f).length > 0 || f.segmented !== true) continue;
    const h = f.height ?? 0;
    if (h < LOWEST) continue;
    const had = byHeight.get(h);
    if (had === undefined || better(f, had) < 0) byHeight.set(h, f);
  }
  return [...byHeight.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, f]) => f)
    .slice(-RUNGS);
};

// One track's segmented sound, its highest bitrate.
const listedSoundOf = (formats: ReadonlyArray<Format>, track: Part) =>
  formats
    .filter(
      (f) =>
        !pictureOf(f) &&
        f.segmented === true &&
        f.carries.length === 1 &&
        f.carries[0] === track.id,
    )
    .sort((a, b) => (b.audioBitrate ?? b.bitrate ?? 0) - (a.audioBitrate ?? a.bitrate ?? 0))[0];

const listedPicks = (offer: Offer, captions: ReadonlyArray<Caption>): PlayPicks => {
  const listed = listedOf(offer.formats);
  if (listed.length > 0)
    return {
      _tag: "listed",
      picks: listed.map((f) => ({ format: f.id, parts: [...f.carries] })),
      captions,
    };
  const track = soundTrack(offer.parts);
  const pictures = listedPicturesOf(offer.formats);
  const sound = track === undefined ? undefined : listedSoundOf(offer.formats, track);
  return track === undefined || sound === undefined || pictures.length === 0
    ? { _tag: "none" }
    : {
        _tag: "listed",
        picks: [
          ...pictures.map((f) => ({ format: f.id, parts: ["picture"] })),
          { format: sound.id, parts: [track.id] },
        ],
        captions,
      };
};
