// Which choices can act on what a kind makes, by the kind alone: the one rule
// the planner's `actsOn` and the schema's `uses` both read, so a client that
// narrows a profile's editor to its kind never disagrees with the plan.
//
// Callers can rely on: a choice outside `uses(kind)` never acts on the output
// of an explicit `kind`, whatever the item offers or the other choices say.
// The converse needs the offer (a section, chapters, SponsorBlock's
// coverage, the switches a choice belongs to), which the planner reads after
// this. Under `as_served` the output is the item's own, so nothing narrows.

import type { PartKind } from "@arroxy/engine/values";
import type { Made } from "./planner.ts";

/** The part kinds each output takes. */
export const partKindsOf: Readonly<Record<Made, ReadonlyArray<PartKind>>> = {
  video: ["picture", "sound"],
  audio: ["sound"],
  picture: ["picture"],
  images: ["image"],
  documents: ["document"],
  subtitles: ["subtitle"],
};

/** The kinds an explicit `kind` makes, in the order a menu lists them. */
export const madeKinds: ReadonlyArray<Made> = [
  "video",
  "audio",
  "picture",
  "images",
  "documents",
  "subtitles",
];

// Outputs with a picture that moves or stays, with a sound, and with a timeline
// (which sections, chapters, tags and covers act on).
export const moving = (made: Made) => made === "video" || made === "picture";
const sounding = (made: Made) => made === "video" || made === "audio";
export const timed = (made: Made): made is "video" | "audio" | "picture" =>
  moving(made) || made === "audio";

const pictureKeys: ReadonlySet<string> = new Set([
  "quality.height",
  "quality.frameRate",
  "quality.hdr",
  "quality.codec",
  "quality.aiUpscaled",
  "container.video",
]);
const soundKeys: ReadonlySet<string> = new Set([
  "quality.sound",
  "quality.channels",
  "soundTracks",
  "audioBitrate",
]);

/**
 * Whether the choice `key` can act on an output `made`, by the kind alone.
 * `takes`: the part kinds the output takes, its kind's own unless the item
 * served more (an as served post of images beside documents), which the
 * container choices of images and documents read.
 */
export const kindActs = (
  key: string,
  made: Made,
  takes: ReadonlyArray<PartKind> = partKindsOf[made],
): boolean => {
  if (pictureKeys.has(key)) return moving(made);
  if (soundKeys.has(key)) return sounding(made);
  // SponsorBlock cuts a picture's timeline, never audio's or a subtitle's.
  if (key.startsWith("sponsorBlock.")) return moving(made);
  if (key.startsWith("subtitles.")) return made === "subtitles" || moving(made);
  if (key.startsWith("convert.")) return moving(made);
  if (key.startsWith("split.")) return timed(made);
  switch (key) {
    case "cover.shape":
    case "container.audio":
      return made === "audio";
    case "loudness":
      return sounding(made);
    case "container.images":
      return takes.includes("image");
    case "container.documents":
      return takes.includes("document");
    case "extras.subtitles":
    case "embed.subtitles":
      return moving(made);
    case "embed.chapters":
    case "embed.tags":
    case "embed.cover":
    case "section.range":
    case "cut":
      return timed(made);
    default:
      return true;
  }
};

/** The choices of `keys` that can act on an output `made`, by the kind alone. */
export const uses = (made: Made, keys: Iterable<string>): ReadonlyArray<string> =>
  [...keys].filter((k) => kindActs(k, made));
