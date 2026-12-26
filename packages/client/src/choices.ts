// The choices as every client's editor lists them: in which group, in what
// order, and which four a paste shows first (`quickSettings`). A choice's name is
// `value.ChoiceKey.<key>` in this package's catalog, so a group's rows, the
// quick settings and the CLI's prompts all call it the same.
// How a client edits each row (a menu, buttons, typed text) is the client's.
import { offChoice, type OffParts } from "@arroxy/contract/areas";
import { choiceOptions } from "@arroxy/contract/choices";
import {
  type choiceMessages,
  filterFields,
  nameLevels,
  SponsorBlockCategory,
} from "@arroxy/contract/values";

/** A choice, by its key in the contract. */
export type Key = keyof typeof choiceMessages;

/** The presets a How many menu offers; where the list's size is known, only those below it belong there. */
export const howManyPresets: ReadonlyArray<number> = [50, 100, 250, 500, 1000];

/** A group of choices, titled by each client. */
export type ChoiceGroup = {
  readonly id: string;
  readonly keys: ReadonlyArray<Key>;
};

const names = nameLevels.map((l) => `names.${l}` as const);

export const choiceGroups: ReadonlyArray<ChoiceGroup> = (
  [
    [
      "what",
      ["kind", "quality.height", "quality.formats", "soundTracks", "itemOrList", "duplicates"],
    ],
    [
      "subtitles",
      [
        "subtitles.languages",
        // The three that say where subtitles go, which a client may show as one.
        "extras.subtitles",
        "embed.subtitles",
        "extras.subtitleText",
        "embed.showSubtitles",
        "subtitles.sources",
        "subtitles.format",
        "subtitles.place",
      ],
    ],
    ["where", ["folder", "fileName", ...names]],
    [
      "lists",
      [
        "entries",
        "howMany",
        "order",
        "filter.position",
        "filter.title",
        "filter.live",
        "filter.duration",
        "filter.date",
        "filter.views",
        "filter.tab",
        "filter.media",
        "filter.size",
        "filter.language",
      ],
    ],
    [
      "picture",
      [
        "quality.frameRate",
        "quality.hdr",
        "quality.codec",
        "convert.missing",
        "convert.quality",
        "convert.speed",
        "quality.aiUpscaled",
      ],
    ],
    ["sound", ["quality.sound", "quality.channels", "audioBitrate"]],
    [
      "fileTypes",
      ["container.video", "container.audio", "container.images", "container.documents"],
    ],
    [
      "extras",
      [
        "embed.chapters",
        "embed.tags",
        "embed.cover",
        "cover.shape",
        "extras.lyrics",
        "loudness",
        "extras.thumbnail",
        "extras.description",
        "extras.nfo",
        "extras.listFiles",
        "extras.playlist",
        "extras.transcript",
      ],
    ],
    // What cuts the video, How to cut last, as it decides each of them.
    [
      "sponsorBlock",
      ["sponsorBlock.mode", "sponsorBlock.categories", "split.chapters", "split.keepWhole", "cut"],
    ],
    ["library", ["libraryType"]],
    ["torrents", ["seedLimit"]],
  ] as const
).map(([id, keys]) => ({ id, keys }));

/**
 * The four choices shown first among those a paste changes, in this order,
 * each with what its editor row offers.
 */
export const quickSettings: ReadonlyArray<Key> = [
  "kind",
  "quality.height",
  "subtitles.languages",
  "folder",
];

/**
 * The choices an editor leads with, by what the download makes (`kind`, as
 * the core resolved it), in its order: the ones an everyday user changes.
 * Everything, Video without sound and Ask lead as Video does; `undefined`,
 * downloads that make several kinds, with what holds for all of them.
 */
export const everydayChoices = (kind: unknown): ReadonlyArray<Key> => {
  switch (kind) {
    case undefined:
    case "images":
    case "documents":
    case "files":
      return ["kind", "folder"];
    case "audio":
      return ["kind", "container.audio", "audioBitrate", "folder"];
    case "subtitles":
    case "transcript":
      return ["kind", "subtitles.languages", "subtitles.format", "folder"];
    default:
      return ["kind", "quality.height", "subtitles.languages", "folder"];
  }
};

const day = 86_400_000;
// Common values of choices the contract leaves open.
const presets: { readonly [K in Key]?: ReadonlyArray<unknown> } = {
  "quality.height": [2160, 1440, 1080, 720, 480, 360, "any"],
  "quality.frameRate": [30, 60, "any"],
  howMany: [5, 10, 25, 50, "all"],
  soundTracks: [{ _tag: "auto" }, { _tag: "single" }, { _tag: "all" }],
  seedLimit: [
    { _tag: "ratio", ratio: 1 },
    { _tag: "ratio", ratio: 2 },
    { _tag: "seeded", seeded: day },
    { _tag: "seeded", seeded: 7 * day },
  ],
};
// Choices that hold several values of a closed set: that set's values, in the contract's order.
const several: { readonly [K in Key]?: ReadonlyArray<string> } = {
  "sponsorBlock.categories": SponsorBlockCategory.strict.literals,
  "filter.media": filterFields["filter.media"].strict.value.literals,
  "filter.tab": filterFields["filter.tab"].strict.value.literals,
};

/** The values a choice holding several of a closed set picks from; undefined for any other. */
export const severalOf = (k: string): ReadonlyArray<string> | undefined => several[k as Key];

/**
 * The values a choice's row offers besides Ask: a closed choice's every
 * value, as the contract lists them; a set's values to pick several of; a
 * few common ones for an open choice, such as a height. Empty for a typed one.
 */
export const offeredValues = (k: Key): ReadonlyArray<unknown> =>
  severalOf(k) ?? presets[k] ?? choiceOptions[k]?.map((o) => o.value) ?? [];

/**
 * Whether what this Arroxy turns off (`off`) leaves a choice a single value
 * or none, so there is nothing to pick: a client shows it only where someone
 * set it, to take that back.
 */
export const nothingToPick = (off: OffParts, k: Key): boolean =>
  off.values.has(k) &&
  offeredValues(k).filter((v) => v !== "ask" && !offChoice(off, k, v)).length < 2;
