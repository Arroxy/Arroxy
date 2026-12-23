// The choices as every client's editor lists them: in which group, in what
// order, and which four a paste's settings line offers. A choice's name is
// `value.ChoiceKey.<key>` in this package's catalog, so a group's rows, the
// quick settings and the CLI's prompts all call it the same.
// How a client edits each row (a menu, buttons, typed text) is the client's.
import { choiceOptions } from "@arroxy/contract/choices";
import {
  type choiceMessages,
  filterFields,
  nameLevels,
  SponsorBlockCategory,
} from "@arroxy/contract/values";

/** A choice, by its key in the contract. */
export type Key = keyof typeof choiceMessages;

/** A group of choices, titled by each client; `common` ones show before all options. */
export type ChoiceGroup = {
  readonly id: string;
  readonly common?: true;
  readonly keys: ReadonlyArray<Key>;
};

const names = nameLevels.map((l) => `names.${l}` as const);

export const choiceGroups: ReadonlyArray<ChoiceGroup> = (
  [
    ["what", true, ["kind", "quality.height", "quality.formats", "soundTracks", "itemOrList"]],
    [
      "subtitles",
      true,
      [
        "subtitles.languages",
        "embed.subtitles",
        "extras.subtitles",
        "subtitles.sources",
        "subtitles.format",
        "subtitles.place",
      ],
    ],
    ["where", true, ["folder", "fileName", ...names]],
    [
      "lists",
      false,
      [
        "entries",
        "howMany",
        "order",
        "duplicates",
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
      false,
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
    ["sound", false, ["quality.sound", "quality.channels", "audioBitrate"]],
    [
      "fileTypes",
      false,
      ["container.video", "container.audio", "container.images", "container.documents"],
    ],
    [
      "extras",
      false,
      [
        "embed.chapters",
        "embed.tags",
        "embed.cover",
        "cover.shape",
        "loudness",
        "split.chapters",
        "split.keepWhole",
        "extras.thumbnail",
        "extras.description",
        "extras.nfo",
        "extras.listFiles",
        "extras.playlist",
        "extras.transcript",
      ],
    ],
    ["sponsorBlock", false, ["sponsorBlock.mode", "sponsorBlock.categories", "cut"]],
    ["library", false, ["libraryType"]],
    ["torrents", false, ["seedLimit"]],
  ] as const
).map(([id, common, keys]) => ({ id, ...(common ? { common: true as const } : {}), keys }));

/**
 * The four choices a paste's settings line offers, in its order, each with
 * its editor row's values (`offeredValues`).
 */
export const quickSettings: ReadonlyArray<Key> = [
  "kind",
  "quality.height",
  "subtitles.languages",
  "folder",
];

const day = 86_400_000;
// Common values of choices the contract leaves open.
const presets: { readonly [K in Key]?: ReadonlyArray<unknown> } = {
  "quality.height": [2160, 1440, 1080, 720, 480, 360, "any"],
  "quality.frameRate": [30, 60, "any"],
  howMany: [5, 10, 25, 50, "all"],
  "subtitles.languages": ["auto", ["en"], ["en", "uk"]],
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
