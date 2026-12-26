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
import { pictureSize } from "./ranking.ts";

/** How many rungs a ladder keeps. */
const RUNGS = 8;
/** The smallest picture size worth a rung. */
const LOWEST = 144;
/** The sound's bitrate that is enough, bits/s. */
const ENOUGH_SOUND = 160_000;
/** The picture size a muxed floor aims at. */
const FLOOR = 360;

/** A picture the player switches among: its own height, by which a player finds it, and the picture size that names it. */
export interface Named {
  readonly height: number;
  readonly pictureSize: number;
}

export type PlayPicks =
  | {
      readonly _tag: "ladder";
      readonly picks: ReadonlyArray<Pick>;
      readonly pictures: ReadonlyArray<Named>;
      readonly captions: ReadonlyArray<Caption>;
    }
  | { readonly _tag: "whole"; readonly pick: Pick; readonly captions: ReadonlyArray<Caption> }
  | {
      readonly _tag: "listed";
      readonly picks: ReadonlyArray<Pick>;
      readonly pictures: ReadonlyArray<Named>;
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

const sizeOf = (f: Format) => pictureSize(f) ?? 0;
// The best of `formats` of each picture size, smallest first, the largest
// `RUNGS` of them.
const rungsOf = (formats: ReadonlyArray<Format>): ReadonlyArray<Format> => {
  const bySize = new Map<number, Format>();
  for (const f of formats) {
    const had = bySize.get(sizeOf(f));
    if (had === undefined || better(f, had) < 0) bySize.set(sizeOf(f), f);
  }
  return [...bySize.values()].sort((a, b) => sizeOf(a) - sizeOf(b)).slice(-RUNGS);
};
// Pictures alone worth showing, each a file read by its index, or segmented.
const picturesOf = (formats: ReadonlyArray<Format>, segmented: boolean) =>
  rungsOf(
    formats.filter(
      (f) =>
        pictureOf(f) &&
        soundsOf(f).length === 0 &&
        (f.segmented === true) === segmented &&
        sizeOf(f) >= LOWEST,
    ),
  );
// What a player calls each of `picked`.
const namedOf = (picked: ReadonlyArray<Format>): ReadonlyArray<Named> =>
  picked.flatMap((f) =>
    f.height === undefined ? [] : [{ height: f.height, pictureSize: sizeOf(f) }],
  );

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
 * with picture and sound, one per picture size, else its segmented pictures, one
 * per size, with that track's segmented sound; else none, and the item can
 * only be downloaded.  A live stream plays only its segmented formats: a ladder or a
 * whole file is read by an index, which a stream still going on has none of.
 */
export const playPicks = (offer: Offer): PlayPicks => {
  const captions = captionsOf(offer);
  if (offer.live === "live") return listedPicks(offer, captions);
  const track = soundTrack(offer.parts);
  const ladder = picturesOf(offer.formats, false);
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
        pictures: namedOf(ladder),
        captions,
      };
  }
  const muxed = offer.formats
    .filter((f) => pictureOf(f) && soundsOf(f).length > 0 && f.segmented !== true)
    .sort((a, b) => Math.abs(sizeOf(a) - FLOOR) - Math.abs(sizeOf(b) - FLOOR))[0];
  if (muxed !== undefined)
    return { _tag: "whole", pick: { format: muxed.id, parts: [...muxed.carries] }, captions };
  return listedPicks(offer, captions);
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
  // Segmented formats with picture and sound, whatever their size.
  const listed = rungsOf(
    offer.formats.filter((f) => pictureOf(f) && soundsOf(f).length > 0 && f.segmented === true),
  );
  if (listed.length > 0)
    return {
      _tag: "listed",
      picks: listed.map((f) => ({ format: f.id, parts: [...f.carries] })),
      pictures: namedOf(listed),
      captions,
    };
  const track = soundTrack(offer.parts);
  const pictures = picturesOf(offer.formats, true);
  const sound = track === undefined ? undefined : listedSoundOf(offer.formats, track);
  return track === undefined || sound === undefined || pictures.length === 0
    ? { _tag: "none" }
    : {
        _tag: "listed",
        picks: [
          ...pictures.map((f) => ({ format: f.id, parts: ["picture"] })),
          { format: sound.id, parts: [track.id] },
        ],
        pictures: namedOf(pictures),
        captions,
      };
};
