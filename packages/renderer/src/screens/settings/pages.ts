// The pages of Settings: under which heading each stands in the list, which
// of the user's defaults it holds, and where a link into Settings lands. A
// page answers one question a person comes with (where do my files go, why is
// it slow, which subtitles), and none but Logs and Site limits is much longer than a screen and
// a half (DESIGN.md, "Settings take T3 Code's settings layout").
import { choiceGroups, type ChoiceRow, type Key } from "@/view/choices";
import { rowOf } from "@/view/choiceEditor";
import type { SettingsAt } from "@/view/nav";
import { type TorrentPage, torrentPageOf, torrentPages } from "@/view/torrentPages";
import { nameLevels } from "@arroxy/contract/values";

export type Page =
  | TorrentPage
  | "appearance"
  | "sidebar"
  | "computer"
  | "library"
  | "explore"
  | "ai"
  | "voice"
  | "downloads"
  | "links"
  | "speed"
  | "limits"
  | "converting"
  | "network"
  | "pinned"
  | "video"
  | "subtitles"
  | "lists"
  | "extras"
  | "updates"
  | "logs"
  | "about";

/** The list's headings, each over its pages. */
export const headings: ReadonlyArray<{
  readonly id: "app" | "downloading" | "torrents" | "defaults" | "arroxy";
  readonly pages: ReadonlyArray<Page>;
}> = [
  { id: "app", pages: ["appearance", "sidebar", "computer", "library", "explore", "ai", "voice"] },
  { id: "downloading", pages: ["downloads", "links", "speed", "limits", "converting", "network"] },
  { id: "torrents", pages: Object.keys(torrentPages) as ReadonlyArray<TorrentPage> },
  { id: "defaults", pages: ["pinned", "video", "subtitles", "lists", "extras"] },
  { id: "arroxy", pages: ["updates", "logs", "about"] },
];

/**
 * Some of the user's defaults, a section of one page that folds. One that is a
 * section of every choice editor too has its id, and so its title and icon; the
 * others' titles are `settings.part.<id>`.
 */
type Part = { readonly id: string; readonly page: Page; readonly keys: ReadonlyArray<Key> };
const placed: ReadonlyArray<Part> = [
  {
    id: "where",
    page: "downloads",
    keys: ["folder", "fileName", ...nameLevels.map((l) => `names.${l}` as const), "libraryType"],
  },
  { id: "again", page: "downloads", keys: ["duplicates"] },
  { id: "seeding", page: "network", keys: ["seedLimit"] },
  { id: "what", page: "video", keys: ["kind", "quality.height", "quality.formats"] },
  {
    id: "picture",
    page: "video",
    keys: [
      "quality.frameRate",
      "quality.hdr",
      "quality.codec",
      "convert.missing",
      "convert.quality",
      "convert.speed",
      "quality.aiUpscaled",
    ],
  },
  {
    id: "sound",
    page: "video",
    keys: ["soundTracks", "quality.sound", "quality.channels", "audioBitrate", "loudness"],
  },
  {
    id: "sponsorBlock",
    page: "video",
    keys: [
      "sponsorBlock.mode",
      "sponsorBlock.categories",
      "split.chapters",
      "split.keepWhole",
      "cut",
    ],
  },
  {
    id: "subtitles",
    page: "subtitles",
    keys: [
      "subtitles.languages",
      "extras.subtitles",
      "embed.subtitles",
      "extras.subtitleText",
      "embed.showSubtitles",
      "subtitles.sources",
      "subtitles.format",
      "subtitles.place",
    ],
  },
  { id: "lists", page: "lists", keys: ["itemOrList", "entries", "howMany", "order"] },
  {
    id: "filters",
    page: "lists",
    keys: [
      "filter.position",
      "filter.title",
      "filter.live",
      "filter.duration",
      "filter.date",
      "filter.views",
      "filter.language",
      "filter.tab",
      "filter.media",
      "filter.size",
    ],
  },
  {
    id: "fileTypes",
    page: "extras",
    keys: ["container.video", "container.audio", "container.images", "container.documents"],
  },
  {
    id: "inside",
    page: "extras",
    keys: ["embed.chapters", "embed.tags", "embed.cover", "cover.shape"],
  },
  {
    id: "beside",
    page: "extras",
    keys: [
      "extras.thumbnail",
      "extras.description",
      "extras.nfo",
      "extras.listFiles",
      "extras.playlist",
      "extras.transcript",
    ],
  },
];

const rows = new Map<Key, ChoiceRow>(choiceGroups.flatMap((g) => g.rows).map((r) => [r.key, r]));
const taken = new Set(placed.flatMap((p) => p.keys));
/** Every choice the user's defaults can hold, in exactly one part: one no part names yet stands under Other, so it is never lost. */
export const parts: ReadonlyArray<
  Omit<Part, "keys"> & { readonly rows: ReadonlyArray<ChoiceRow> }
> = [
  ...placed,
  { id: "other", page: "extras" as const, keys: [...rows.keys()].filter((k) => !taken.has(k)) },
].map(({ keys, ...p }) => ({ ...p, rows: keys.flatMap((k) => rows.get(k) ?? []) }));

/** The page that holds a choice of the user's defaults; a pinned one stands on Pinned too. */
export const pageOfChoice = (choice: string): Page =>
  parts.find((p) => p.rows.some((r) => r.key === rowOf(choice)))?.page ?? "video";

/** Where a link into Settings lands: the page, and on it the core setting, the question, the preference, the group or the default it is about. */
export const landing = (
  at: SettingsAt | undefined,
): {
  readonly page: Page;
  readonly setting?: string;
  readonly ask?: "vote";
  readonly row?: "hotkey" | "command";
  readonly choice?: string;
  readonly site?: string;
} => {
  if (at === undefined) return { page: "appearance" };
  if (
    at === "about" ||
    at === "updates" ||
    at === "links" ||
    at === "ai" ||
    at === "appearance" ||
    at === "sidebar"
  )
    return { page: at };
  if (at === "limits") return { page: at };
  if (at.startsWith("limits.")) return { page: "limits", site: at.slice("limits.".length) };
  if (at === "speed") return { page: at, setting: "speed_limit" };
  if (at === "hotkey" || at === "command") return { page: "computer", row: at };
  if (at.startsWith("choice.")) {
    const choice = at.slice("choice.".length);
    return { page: pageOfChoice(choice), choice };
  }
  if (at === "asks.vote") return { page: "computer", ask: "vote" };
  if (at === "route") return { page: "network", setting: "route" };
  if (at === "torrents") return { page: "torrentsGeneral" };
  const torrents = torrentPageOf(at);
  if (torrents !== undefined) return { page: torrents, setting: at };
  if (at === "encoders") return { page: "converting", setting: "encoder" };
  return { page: "updates", setting: at };
};
