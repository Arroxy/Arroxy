// Settings: what the user keeps between tasks (ARCHITECTURE.md, Choices,
// profiles and settings): every user layer, profiles and the user's
// defaults (global and per library type) alike; the built-in profiles, as
// data; the profile groups; the core's settings; and each device's own
// preferences.  `write` (and `remove`, for profiles and groups) writes
// them; `layers(profile, pin, draft?)` answers the profile layer (a
// built-in's own values under the user's changes) and the defaults as the
// pin reads them, never resolving a choice: merging is the planner's.  Its
// events are "profile changed", "profile group changed" and "setting
// changed".  It hides versions, the one sequence that numbers them across
// all layers, which a task's pin points into, and the pin's floor at each
// layer's first version.
//
// Each layer is a key over immutable versions of its choices
// (ARCHITECTURE.md, Choices, profiles and settings, "A profile is a stable
// key").  A version is made only when a layer's choices change to
// something different; a rename, an icon, a place, a group, a removal or
// a restore bumps only the revision.  Why: a rename never marks queued
// tasks as reading an old version.  A built-in's own values are Arroxy's data,
// unversioned, and the user's changes sit over them (Changed; Reset clears
// them), so a release may change what one gives a queued task
// (ARCHITECTURE.md, Choices, profiles and settings, "A task reads the
// profile's").  No profile inherits from another.
//
// Writes come as batches of `{ref, patch, revision}` items in the
// contract's shapes and answer the contract's per-ref reports, so the front
// only routes.  `copyOf` is Tasks': it builds the layer through the planner
// and hands it in as `copied`; Settings only writes it.
//
// A setting's value is the contract's, stored as JSON.  An unset setting
// keeps its row, holding JSON null, so its revision never starts again and
// an old revision stays stale.

import { skipAbout } from "./skip-about.ts";
import { deletesMark } from "./deletes.ts";
import { isPersonsClient } from "./asks.ts";
import { type Area, nothingOff, offChoice, type OffParts } from "@arroxy/contract/areas";
import { BUILT_IN_PREFIX } from "@arroxy/contract/base";
import { Problem as ProblemDef } from "@arroxy/contract/calls";
import { type In, phraseFor, registry } from "@arroxy/contract/codec";
import {
  actions,
  notices,
  problems as problemCodes,
  skips,
  suggestions,
} from "@arroxy/contract/codes";
import type { AppMenuUnsupported, LoginUnsupported } from "@arroxy/os/installKind";
import { english, said } from "./english.ts";
import { addressShown, readProxyAddress, withoutAccount } from "./proxyAddress.ts";
import { addressOf, type RouteFacts } from "./proxyApps.ts";
import {
  type CoreQuestion,
  coreQuestions,
  firstStart,
  type FirstStartFacts,
  questionNotice,
} from "./first-start.ts";
import { lookKeys } from "./old-look.ts";
import { makeVotes, type Votes } from "./votes.ts";
import {
  choiceMessages,
  GlobalSignInMode,
  LibraryType,
  lineSettings,
  onlyLines,
  settingFields,
  settingKeyMessages,
} from "@arroxy/contract/values";
import { TorrentConnection } from "@arroxy/contract/torrents";
import {
  Hotkey as HotkeyDef,
  type HotkeyOs,
  hotkeyRefusal,
  QUICK_PROFILES,
  SidebarHideable,
  SidebarScreen,
  sidebarScreens,
} from "@arroxy/contract/writes";
import { isIP } from "node:net";
import * as path from "node:path";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { GiveUpAfter } from "./giving-up.ts";
import type { Change, Hub } from "./hub.ts";
import { commandLine, jsonWord } from "@arroxy/os/commandLine";
import { idFrom, randomId } from "./ids.ts";
import { isLanguage } from "./languageTag.ts";
import { type AllLimits, asksMore, OTHER_SITES, type OwnLimits } from "./site-gates.ts";
import type { BrowserSetting, Mode, SignInsSettings, Use } from "./signins.ts";
import { type Micros, now as clockNow, rfc3339 } from "./time.ts";
import { matchLanguage } from "@arroxy/contract/language";
import { WORDS } from "./consent.ts";
import { TERMS, type TermsAsked, UNDERSTOOD } from "./terms.ts";
import { shippedLanguages } from "./words.ts";
import { type OwnToolName, ownToolNames } from "./tools.ts";
import { youtubeLanguages } from "@arroxy/youtube-links/languages";
import { distance } from "./nearest.ts";
import { clashKey } from "./names.ts";
import type { EncoderNumbers } from "./media.ts";
import { subtitleSays, subtitlesHeld, subtitlesWrite } from "./planner.ts";
import { isBlock } from "./torrents/addresses.ts";
import { isLineSetting, type LinkLines } from "./link-profiles.ts";
import {
  libraryTypes,
  shippedFor,
  shippedLines,
  shippedPlaces,
  STARTING_PROFILE,
} from "./shipped.ts";
import { between, neighbours, type Ordered, placeIn, shippedOrder } from "./order.ts";
import { bypasses } from "@arroxy/os/systemProxy";
import type { ComputerProxy } from "./computerProxy.ts";
import { connectionNames } from "./connections.ts";
import type { Files } from "./files.ts";
import { sameData } from "./db.ts";

export type Obj = { readonly [key: string]: unknown };
type Path = ReadonlyArray<string | number>;

// Who writes: the session's device ("" for none) and client kind.
export interface Who {
  readonly device: string;
  readonly client: string;
}

// ---- Built-ins.

// A built-in profile: Arroxy's data, under `builtin.<code>`.  It sets only
// what defines it, so the user's defaults keep everything else; its values
// sit at the profile layer, under the user's changes (ARCHITECTURE.md,
// Choices, profiles and settings, "Each of six layers").
export interface BuiltIn {
  readonly key: string;
  readonly code: string;
  readonly icon: string;
  readonly order: string; // its shipped place in the one global order
  readonly removed: boolean; // ships removed (old Arroxy's hidden ones)
  readonly group: string; // the key of the group it starts in
  readonly values: Obj;
}

const height = (h: number | "any") => ({ kind: "video", "quality.height": h });
const tv = (h: number) => ({
  kind: "video",
  "quality.height": h,
  "quality.codec": "h264",
  "convert.missing": true,
  "container.video": "mp4",
});
// ---- Profile groups.
//
// Which group each profile is in, the groups' names and order, and empty
// groups a user made are the core's, so every client shows the same groups
// (ARCHITECTURE.md, Choices, profiles and settings, "Profile groups").  A
// group is a record under a key, with a name and a place in the groups'
// one order (order.ts); a profile names its group (`spec.group`) or reads
// the group it starts in.  Starting groups are Arroxy's data, like
// built-in profiles, with a row only once written, and always exist.

// A group Arroxy ships, under `builtin.<code>`, in the order they ship.
export interface StartingGroup {
  readonly key: string;
  readonly code: string;
  readonly order: string;
}
export const startingGroups: ReadonlyMap<string, StartingGroup> = new Map(
  ["video", "tvs", "other", "yours"].map((code, i) => {
    const key = `${BUILT_IN_PREFIX}${code}`;
    return [key, { key, code, order: shippedOrder(i) }] as const;
  }),
);
// Where a user's own profile starts.
const YOURS = `${BUILT_IN_PREFIX}yours`;
const groupName = (g: StartingGroup) => registry.get("StartingGroupCode")?.[g.code] ?? g.code;

// In the order they ship, each with the group it starts in: by what it makes.
const shipped: ReadonlyArray<readonly [string, string, boolean, string, Obj]> = [
  ["best", "download", false, "video", height("any")],
  ["2160p", "video", false, "video", height(2160)],
  ["1440p", "video", false, "video", height(1440)],
  ["1080p", "video", false, "video", height(1080)],
  ["720p", "video", false, "video", height(720)],
  ["480p", "video", false, "video", height(480)],
  ["tv_1080p", "video", false, "tvs", tv(1080)],
  ["tv_720p", "video", false, "tvs", tv(720)],
  ["tv_480p", "video", false, "tvs", tv(480)],
  ["audio", "audio", false, "other", { kind: "audio" }],
  ["subtitles", "captions", false, "other", { kind: "subtitles" }],
  ["240p", "video", true, "video", height(240)],
  ["144p", "video", true, "video", height(144)],
];
// Built-ins shipped after the first ones, each placed after the one it
// names: its key goes between that one's and the next's, so the keys a
// user's profiles were placed between stay as they were.
const added: ReadonlyArray<readonly [string, string, string, Obj, string, hidden?: true]> = [
  [
    "share",
    "video",
    "other",
    // Even loudness adjusts the sound where H.264 makes it AAC: chat apps
    // read no ReplayGain tags.
    { ...tv(720), "convert.quality": "smaller", loudness: "adjust" },
    "tv_480p",
  ],
  // One per kind the video built-ins leave out, each at the best the site serves.
  ["everything", "download", "other", { kind: "as_served" }, "subtitles"],
  ["images", "images", "other", { kind: "images" }, "everything"],
  ["documents", "documents", "other", { kind: "documents" }, "images"],
  // Ships hidden, as 240p and 144p do.
  ["no_sound", "video", "other", { kind: "picture" }, "documents", true],
  // AV1 by choice, never by default: it plays only where the device
  // decodes it.
  [
    "av1",
    "video",
    "video",
    { kind: "video", "quality.codec": "av1", "convert.missing": true },
    "480p",
  ],
  // The text of what's said, from the site's captions, with no media.
  ["transcript", "documents", "other", { kind: "transcript" }, "subtitles"],
];
const firstShipped: ReadonlyArray<BuiltIn> = shipped.map(
  ([code, icon, removed, group, values], i) => {
    const key = `${BUILT_IN_PREFIX}${code}`;
    return {
      key,
      code,
      icon,
      order: shippedOrder(i),
      removed,
      group: `${BUILT_IN_PREFIX}${group}`,
      values,
    };
  },
);
export const builtIns: ReadonlyMap<string, BuiltIn> = new Map(
  added
    .reduce<ReadonlyArray<BuiltIn>>((all, [code, icon, group, values, after, hidden]) => {
      const at = all.findIndex((b) => b.code === after);
      const order = between(all[at]!.order, all[at + 1]?.order);
      const key = `${BUILT_IN_PREFIX}${code}`;
      return [
        ...all.slice(0, at + 1),
        {
          key,
          code,
          icon,
          order,
          removed: hidden === true,
          group: `${BUILT_IN_PREFIX}${group}`,
          values,
        },
        ...all.slice(at + 1),
      ];
    }, firstShipped)
    .map((b) => [b.key, b] as const),
);
const builtInName = (b: BuiltIn) => registry.get("BuiltInCode")?.[b.code] ?? b.code;
// A profile as the core's English messages name it: its name, a
// built-in's by its code, never by its key, and one with neither as a new
// profile is named.
const label = (p: { readonly key: string; readonly name?: string; readonly builtIn?: BuiltIn }) =>
  p.name ?? (p.builtIn === undefined ? suggestions.new_profile.message : builtInName(p.builtIn));

// ---- Settings: which this core acts on.

// The settings this core knows but doesn't act on yet: a write is skipped
// `not_built` rather than stored and ignored.  Two of torrents' were served
// before torrents were, so a release without them still knows both.
const gone: ReadonlySet<string> = new Set(["gentle"]); // which its own skip says
const withoutTorrents: ReadonlySet<string> = new Set([...gone, "incoming_port", "slots.upload"]);
export const notBuiltSettings = (off: ReadonlySet<Area>): ReadonlySet<string> =>
  off.has("torrents") ? withoutTorrents : gone;
// The settings that give Arroxy something private on the core's computer,
// which only a session of that computer may set; a tool's own file
// (`tools.<tool>`) is the other.
const thisDeviceOnly: ReadonlySet<string> = new Set(["browser", "cookies_file"]);
// Which way torrents go out by, and so who sees what they are.
const torrentWay: ReadonlySet<string> = new Set(["torrents.connection", "torrents.proxy"]);
// All three numbers a value of `other_sites` stands for.
const allOf = (value: unknown): AllLimits => ({
  ...OTHER_SITES,
  ...(value as Partial<AllLimits> | null | undefined),
});

// What each resource takes when its setting is unset: an automatic count, but probes', which ship
// with 2.  Why: converting never stalls a weak NAS.
const automaticSlots: Readonly<Record<string, number>> = {
  "slots.network": 3,
  "slots.cpu": 2,
  "slots.gpu": 1,
  "slots.upload": 5,
};
/** How many steps resource `r` runs at once while its setting is unset. */
export const unsetSlots = (r: string): number => {
  const shipped = shippedSettings[`slots.${r}`];
  return typeof shipped === "number" ? shipped : (automaticSlots[`slots.${r}`] ?? 1);
};

// The code `who`'s `patch` of setting `key` is refused with, where only the
// person may make it; none where `who` may.  Each names the command the person
// runs.  A session on another device never sets a tool's own file, the
// browser's logins or a cookies file.  An AI agent's over MCP sets a tool's own
// file, which runs with the person's rights, only on that computer, only to a
// find the core still offers (`stands`), and only with the person's yes,
// `foundOk`.  On any device it never sets the browser's logins, nor a cookies
// file by a server's own address (`\\server\share`), which would be asked for it; and it changes the
// route, either way, only with the person's yes, `routeOk`: whoever runs a
// proxy sees where Arroxy goes, and going around theirs shows sites their own
// address (see docs/adr/0011-every-request-on-the-users-route.md).  So it does
// the way torrents go out by, as one tied to a VPN is for its address.  Nor does it
// let usage reports go out without the person's yes, `reportsOk`, which the law
// asks of them, nor sites be asked for more than they may be now, without
// `limitsOk`; a plain no, which only sends less, needs none, and any other
// write may, as unsetting the answer does where reports go out by default.
// Nor does it say for the person that they have read what Arroxy is for, or take
// that back, without `termsOk`.
// What a site wrote can talk an agent into a write.  An agent with a shell has
// the person's rights already, so the CLI isn't limited.
// Asked before anything is looked at or sent for the value, but for `stands`.
const personSets = (
  key: string,
  patch: Obj,
  who: Who,
  own: string,
  stands: boolean,
  now?: unknown, // its value, which only `other_sites` needs
):
  | "this_device_only"
  | "person_sets_tool"
  | "route_unconfirmed"
  | "torrent_way_unconfirmed"
  | "limits_unconfirmed"
  | "reports_unconfirmed"
  | "terms_unconfirmed"
  | undefined => {
  const agent = who.client === "mcp";
  // Any key of its patch but `dismiss`, which hides a notice, may change it.
  const changes = Object.keys(patch).some((k) => k !== "dismiss");
  if (key === "route")
    return agent && patch["routeOk"] !== true && changes ? "route_unconfirmed" : undefined;
  if (torrentWay.has(key))
    return agent && patch["routeOk"] !== true && changes ? "torrent_way_unconfirmed" : undefined;
  if (key === "terms")
    return agent && patch["termsOk"] !== true && changes ? "terms_unconfirmed" : undefined;
  if (key === "other_sites")
    return agent && patch["limitsOk"] !== true && asksMore(allOf(patch["value"]), allOf(now))
      ? "limits_unconfirmed"
      : undefined;
  if (key === "usage_reports")
    return agent && patch["reportsOk"] !== true && changes && patch["value"] !== false
      ? "reports_unconfirmed"
      : undefined;
  const value = patch["value"];
  const tool = key.startsWith("tools.");
  if (value === null || value === undefined || !(tool || thisDeviceOnly.has(key))) return undefined;
  if (tool && agent)
    return stands && who.device === own && patch["foundOk"] === true
      ? undefined
      : "person_sets_tool";
  const agents = key === "browser" || /^[\\/]{2}/.test(String(value));
  return who.device !== own || (agent && agents) ? "this_device_only" : undefined;
};
// Where the route `use_proxy` changed is kept, beside the settings: no setting
// of the contract's, so no client reads or writes it.
const ROUTE_BEFORE = "route_before";
// What Reset Arroxy does with each setting: puts it back with `settings` or
// with `sign_ins`, or keeps it, as what another place or an answer given once
// rests on: where files are, how this computer reaches the internet, whether
// Arroxy starts with it and what it may report.
const resetWith: { readonly [K in SettingKey]: "settings" | "sign_ins" | "keep" } = {
  load_limit: "settings",
  speed_limit: "settings",
  route: "keep",
  gentle: "settings",
  other_sites: "settings",
  give_up_after: "settings",
  sign_in_mode: "sign_ins",
  sign_in_use: "sign_ins",
  cookies_file: "sign_ins",
  browser: "sign_ins",
  "slots.network": "settings",
  "slots.probe": "settings",
  "slots.cpu": "settings",
  "slots.gpu": "settings",
  "slots.upload": "settings",
  connections: "settings",
  start_at_login: "keep",
  remove_done: "settings",
  show_tips: "settings",
  title_language: "settings",
  related_videos: "settings",
  play_in: "settings",
  incoming_port: "settings",
  usage_reports: "keep",
  terms: "keep",
  "tools.yt-dlp": "settings",
  "tools.gallery-dl": "settings",
  "tools.ffmpeg": "settings",
  "site_key.tumblr": "sign_ins",
  encoder: "settings",
  encoders: "settings",
  "library.look_in": "keep",
  pinned_choices: "settings",
  app_menu_entry: "settings",
  music_profile: "settings",
  podcasts_profile: "settings",
  pictures_profile: "settings",
  sound_profile: "settings",
  your_languages: "settings",
  translator: "settings",
  answers_model: "settings",
  answer_length: "settings",
  ready_questions: "settings",
  notes_folder: "keep",
  "torrents.asked": "settings",
  "torrents.folder": "keep",
  "torrents.sharing": "settings",
  "torrents.downloading": "settings",
  "torrents.slow_apart": "settings",
  "torrents.category_moves": "settings",
  "torrents.add_paused": "settings",
  "torrents.add_front": "settings",
  "torrents.add_super_seed": "settings",
  "torrents.down": "settings",
  "torrents.up": "settings",
  "torrents.count_overhead": "settings",
  "torrents.spare": "settings",
  // As `route`: put back, torrents would go out another way than the person's.
  "torrents.connection": "keep",
  "torrents.proxy": "keep",
  "torrents.ask_router": "settings",
  "torrents.transport": "settings",
  "torrents.connections": "settings",
  "torrents.uploads": "settings",
  "torrents.connections_each": "settings",
  "torrents.uploads_each": "settings",
  "torrents.dht": "settings",
  "torrents.peer_exchange": "settings",
  "torrents.home_network": "settings",
  "torrents.encryption": "settings",
  "torrents.anonymous": "settings",
  "torrents.blocked": "keep",
  "torrents.block_trackers": "keep",
  "torrents.told_address": "settings",
  "torrents.told_port": "settings",
  "torrents.awake_downloading": "settings",
  "torrents.awake_sharing": "settings",
};
// What a setting ships as, when it ships set: the one source of these
// values, which Host reads too.  `usage_reports` ships unset: its value is
// the user's answer, and the OS's region says what an unanswered one means
// (consent.ts).
export const shippedSettings: Obj = {
  route: { _tag: "system" },
  other_sites: OTHER_SITES,
  give_up_after: "day",
  "slots.probe": 2,
  load_limit: 100, // old Arroxy's
  // The core's, which the app applies to the OS where it runs.
  start_at_login: false,
  // The app's own app-menu entry, where it adds one (an AppImage's).
  app_menu_entry: true,
  remove_done: false,
  show_tips: true,
  related_videos: true,
  play_in: "arroxy",
  sign_in_mode: "auto",
  sign_in_use: "needed",
  translator: "computer",
  answer_length: "normal",
  // Quiz me waits to be turned on.
  ready_questions: { shown: ["summary", "points", "chapters"] },
  encoder: "auto", // Convert's graphics card when it passed Arroxy's test
  incoming_port: 6881,
  "torrents.asked": false,
  "torrents.sharing": { _tag: "share_back", ratio: 1, hours: 24 },
  "torrents.downloading": 3,
  "torrents.slow_apart": true,
  "torrents.category_moves": false,
  "torrents.add_paused": false,
  "torrents.add_front": false,
  "torrents.add_super_seed": false,
  "torrents.count_overhead": false,
  "torrents.spare": 2_000_000_000,
  "torrents.connection": { _tag: "any_connection" },
  "torrents.proxy": "arroxys",
  "torrents.ask_router": true,
  "torrents.transport": "both",
  "torrents.connections": 500,
  "torrents.uploads": 20,
  "torrents.connections_each": 100,
  "torrents.uploads_each": 4,
  "torrents.dht": true,
  "torrents.peer_exchange": true,
  "torrents.home_network": false,
  "torrents.encryption": "preferred",
  "torrents.anonymous": false,
  "torrents.blocked": [],
  "torrents.block_trackers": false,
  "torrents.awake_downloading": true,
  "torrents.awake_sharing": false,
  ...shippedLines,
};
// What a setting Arroxy ships unset means, as the core acts on it, for its
// record (`unset`): the speed limit none; each slot but probes' Host's
// automatic count, and connections each tool's own; a tool's file and the
// encoders' numbers Arroxy's, and so the pinned choices; a site's key the
// downloader's shared one; titles in the language Arroxy is shown in; and no
// cookies file or browser read, no AI picked, no folder for notes, the
// languages those a person picks from then on, and no look-in folder beyond the download
// folders.  Every other setting ships a value, but usage reports (`unanswered`
// while they ship off) and one this core doesn't act on yet, which means
// nothing; the core's test holds every setting to that.
const unsetMeaningOf = (key: string): string | undefined => {
  return key === "speed_limit" || key === "torrents.down" || key === "torrents.up"
    ? "no_limit"
    : (key.startsWith("slots.") && shippedSettings[key] === undefined) ||
        key === "connections" ||
        key === "torrents.told_address" ||
        key === "torrents.told_port"
      ? "automatic"
      : key.startsWith("tools.") || key === "encoders" || key === "torrents.folder"
        ? "arroxys"
        : key.startsWith("site_key.")
          ? "shared"
          : key === "title_language"
            ? "arroxys_language"
            : key === "your_languages"
              ? "until_picked"
              : key === "cookies_file" ||
                  key === "browser" ||
                  key === "library.look_in" ||
                  key === "answers_model" ||
                  key === "notes_folder"
                ? "none"
                : key === "pinned_choices"
                  ? "arroxys"
                  : undefined;
};
export type SettingKey = keyof typeof settingFields;
/** A language's code as it is always written, so that one typed as `DE` is `de`; what is no code stays. */
export const languageTag = (code: string): string => {
  try {
    return Intl.getCanonicalLocales(code)[0] ?? code;
  } catch {
    return code;
  }
};
type ReadyQuestions = (typeof settingFields)["ready_questions"]["strict"]["Type"];

// The setting `pinned_choices` may hold a choice this core doesn't know, one a
// newer core stored.  No contract of its age can name it, so it is left out of
// what clients read (`knownPins`) and put back into what they write
// (`withUnknownPins`), and the newer core finds its own again.
const pinSides = ["pinned", "unpinned"] as const;
const pinsOf = (value: unknown, side: (typeof pinSides)[number]) =>
  ((value as Obj | undefined)?.[side] as ReadonlyArray<string> | undefined) ?? [];
const sidesOf = (of: (side: (typeof pinSides)[number]) => ReadonlyArray<string>) =>
  Object.fromEntries(pinSides.map((k) => [k, of(k)] as const).filter(([, v]) => v.length > 0));
const knownPins = (value: unknown) =>
  sidesOf((k) => pinsOf(value, k).filter((c) => c in choiceMessages));
// `value` as it is stored over `was`: each choice once and on one side alone,
// `pinned` winning.  Nothing on either side is the setting unset.
const withUnknownPins = (value: unknown, was: unknown) => {
  if (value === undefined || value === null) return value;
  const all = sidesOf((k) => [
    ...new Set([...pinsOf(value, k), ...pinsOf(was, k).filter((c) => !(c in choiceMessages))]),
  ]);
  const pinned = pinsOf(all, "pinned");
  const stored = sidesOf((k) =>
    k === "pinned" ? pinned : pinsOf(all, k).filter((c) => !pinned.includes(c)),
  );
  return Object.keys(stored).length === 0 ? null : stored;
};

const slotResources = ["network", "probe", "cpu", "gpu", "upload"] as const;
export const settingKeys = Object.keys(settingFields) as ReadonlyArray<SettingKey>;

// A route requests go out on: directly, or through a proxy, the user's own
// or, with `computer`, the one this computer is set to use (`computerRoute`).
export type Route =
  | { readonly _tag: "direct" }
  | { readonly _tag: "proxy"; readonly url: string; readonly computer?: true };
// The route setting's value: a route, or `system`, whatever proxy this
// computer is set to use at each request.
export type RouteSetting = Route | { readonly _tag: "system" };

/**
 * The route a request to `host` goes out on when the setting follows this
 * computer: its proxy, unless the computer sends that host around it; and
 * directly where it has none, or one set by a script, which Arroxy can't
 * follow, as old Arroxy's tools didn't.  While the OS has never answered,
 * a proxy of the computer's with no address, which `routes.ts` holds as
 * down: never directly for want of an answer.
 */
export const computerRoute = (proxy: ComputerProxy, host?: string): Route =>
  proxy._tag === "unread"
    ? { _tag: "proxy", url: "", computer: true }
    : proxy._tag !== "proxy" || (host !== undefined && bypasses(host, proxy.bypass))
      ? { _tag: "direct" }
      : { _tag: "proxy", url: proxy.url, computer: true };
/** A route as a question or a refusal names it: its address as Arroxy reads it, without an account. */
export const routeShown = (r: RouteSetting) =>
  r._tag === "proxy" ? { _tag: "proxy" as const, url: addressShown(r.url) } : { _tag: r._tag };
// This computer's proxy as the route's record shows it to every client:
// the bypass list and any account in its address stay the core's.  Unread,
// it shows nothing.
const computerShown = (p: ComputerProxy) =>
  p._tag === "unread"
    ? undefined
    : p._tag === "proxy"
      ? { _tag: "proxy" as const, url: withoutAccount(p.url) }
      : { _tag: p._tag === "none" ? ("direct" as const) : p._tag };
// A link's host, none where it isn't a link.
const hostOf = (link: string) => {
  try {
    return new URL(link).hostname;
  } catch {
    return undefined;
  }
};
// ---- Layers and patches.

// The layers the planner merges, read for one pin: the profile layer as
// the core resolves it (a built-in's own values under the user's changes,
// `inherit` having dropped one; `builtIn` names the keys whose value is
// the built-in's own), the global defaults and the defaults of every
// library type that sets anything.  `invalid` names the draft's choices
// Settings refused (`inherit` where no built-in value gives way).
export interface SettingsLayers {
  readonly profile?: {
    readonly values: Obj;
    readonly builtIn: ReadonlySet<string>;
    readonly builtInValues: Obj;
  };
  readonly defaults?: Obj;
  readonly types: { readonly [libraryType: string]: Obj };
  readonly invalid?: ReadonlyArray<string>;
}
// A patch about to be written, applied as a write applies it, over what
// the pin reads: to the profile given (a new one when none), the global
// defaults, or a library type's.
export type Draft =
  | { readonly layer: "profile"; readonly patch: Obj | null }
  | { readonly layer: "defaults"; readonly patch: Obj | null }
  | { readonly layer: "type_defaults"; readonly libraryType: string; readonly patch: Obj | null };
// A layer with a version newer than the one a pin reads.
export interface Newer {
  readonly layer: "profile" | "defaults" | "type_defaults";
  readonly profile?: string;
  readonly libraryType?: string;
  readonly read: number; // the version the pin reads, 0 for none
  readonly latest: number;
}

const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x !== null && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : x,
  );
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

// `null` clears the whole layer; inside, `null` unsets one choice.
const applyPatch = (base: Obj, patch: Obj | null): Obj => {
  if (patch === null) return {};
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
};
// The same, for a patch a person's edit or draft gives (`subtitlesWrite`).
const applyEdit = (base: Obj, patch: Obj | null): Obj =>
  applyPatch(base, patch === null ? null : subtitlesWrite(base, patch));
// The patch that takes `from` back to `to`, said whole about subtitles, so
// none of what `to` holds of them is cleared as it lands.
const inverse = (from: Obj, to: Obj): Obj => {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(from)) if (!(k in to)) out[k] = null;
  const subtitles = subtitleSays.some((k) => !same(from[k], to[k]));
  for (const [k, v] of Object.entries(to))
    if (!same(from[k], v) || (subtitles && subtitleSays.includes(k))) out[k] = v;
  return out;
};

// A profile's layer as the core resolves it: the user's changes over a
// built-in's own values, `inherit` dropping the built-in's value.
// `builtInValues` keeps the built-in's own value under each key the user
// changed (not under `inherit`), so the planner's `beneath` for that change
// is the built-in's value.
export const resolveProfile = (
  builtIn: BuiltIn | undefined,
  user: Obj,
): {
  readonly values: Obj;
  readonly builtIn: ReadonlySet<string>;
  readonly builtInValues: Obj;
} => {
  const values: Record<string, unknown> = {};
  const own = new Set<string>();
  const beneath: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(builtIn?.values ?? {}))
    if (!(k in user)) {
      values[k] = v;
      own.add(k);
    } else if (user[k] !== "inherit") beneath[k] = v;
  for (const [k, v] of Object.entries(user)) if (v !== "inherit") values[k] = v;
  return { values, builtIn: own, builtInValues: beneath };
};
// The keys a patch sets to `inherit` where no built-in value gives way.
const badInherit = (builtIn: BuiltIn | undefined, choices: unknown): Array<string> =>
  choices === null || typeof choices !== "object"
    ? []
    : Object.entries(choices as Obj)
        .filter(([k, v]) => v === "inherit" && !(builtIn !== undefined && k in builtIn.values))
        .map(([k]) => k);

const profileLayerKey = (key: string) => `profile:${key}`;
// Every defaults record, your defaults' and each library type's: what a
// change to a device's active profile, or to any profile's choices or
// whether it shows, changes, since each names the rows the device's profile
// sets too (`overridden`) and every shown profile that sets one (`setBy`).
export const everyDefaults: ReadonlyArray<Change> = ["", ...libraryTypes].map((key) => ({
  type: "defaults",
  key,
}));
const defaultsLayerKey = (type?: string) => (type === undefined ? "defaults" : `defaults:${type}`);
const isBuiltInKey = (key: string) => key.startsWith(BUILT_IN_PREFIX);

// ---- Contract shapes.

// A value's fingerprint, by which a changed value shows.  Only two characters:
// the value may be a proxy's password, and a longer one would tell a right
// guess at it from the wrong ones, after the value itself was removed too.
// One change in 1,024 goes unseen for it.
const fingerprint = (v: unknown) => idFrom("v", canon(v)).slice(0, "v_".length + 2);

const withParams = (params: Obj) => (Object.keys(params).length === 0 ? {} : { params });
const skipOf = (
  code: keyof typeof skips,
  of: Obj,
  params: Obj = {},
  path?: Path,
  nearest?: ReadonlyArray<Obj>,
  about?: Obj, // the record it is about besides `of` (skip-about.ts)
) =>
  skipAbout(
    {
      code,
      // A code that declares params always carries `params`, `{}` when every
      // one is optional and unset, as the contract's codes require.
      ...(Object.keys(skips[code].params).length === 0 ? withParams(params) : { params }),
      message: english(skips[code], params),
      ...(path === undefined ? {} : { path }),
      count: 1,
      of,
      ...(nearest === undefined ? {} : { nearest }),
    },
    about,
  );
const actionOf = (code: keyof typeof actions, call?: Obj) => ({
  code,
  message: actions[code].message,
  ...(call === undefined ? {} : { call, ...deletesMark(call) }),
});
// `shown`: the params as the English message words them, such as a
// profile's name where `params` names it by key.
const noticeOf = (
  code:
    | "profile_removed_active"
    | "profile_removed_sites"
    | "profile_removed_lines"
    | "link_profiles"
    | "rename_suggested"
    | "device_profile_removed"
    | "welcome"
    | "language_offer"
    | "own_tool"
    | "route_through",
  params: Obj,
  at: Micros,
  shown: Obj = params,
) => ({
  id: randomId("n"),
  code,
  params,
  message: english(notices[code], shown),
  cause: notices[code].cause,
  at: rfc3339(at),
  actions: [],
});
const editCall = (batch: ReadonlyArray<Obj>, atomic = false) => ({
  _tag: "edit",
  batch,
  ...(atomic ? { atomic: true } : {}),
});
// Whether a library type's defaults read another value for `choice` than
// `after`: what a layer read by every task under it, whatever type each
// has, can't change without changing what that type reads.
export const typesDiffer = (types: Iterable<Obj>, choice: string, after: unknown) =>
  [...types].some((t) => t[choice] !== undefined && !same(t[choice], after));
// A tool's own file unset, so Arroxy's listed version runs again:
// the own-tool notices' action wherever the core tells one.
export const resetToolAction = (tool: string) => ({
  code: "reset_tool",
  params: { tool },
  message: english(actions.reset_tool, { tool }),
  call: editCall([{ ref: settingRef(`tools.${tool}`), patch: { value: null } }]),
});
/** What the core has of a tool as it last looked. */
export interface ToolChoices {
  /** Whether Arroxy lists a build of it for this computer. */
  readonly listed: boolean;
  /** Whether setting up that build has failed, and is offered again. */
  readonly failed: boolean;
}
// What a write looked at before its transaction, each file by its setting's key
// and its path.
interface LookedAt {
  readonly fileProblems: ReadonlyMap<string, string | undefined>;
  readonly standing: ReadonlySet<string>;
}
// What an agent refused a tool's own file is told: what it may do instead, and
// the button the person has for that file; `stands` and `here`: whether the core
// offers it still, and the agent is on the core's own computer, where the
// person's yes sets it too.
const personsTool = (
  tool: OwnToolName,
  path: string,
  own: boolean,
  has: ToolChoices,
  { stands, here }: { readonly stands: boolean; readonly here: boolean },
) => ({
  tool,
  path,
  offered: stands,
  ...(stands && here ? { onYes: true } : {}),
  first: own && has.listed ? "reset" : !own && has.failed ? "again" : "none",
});
// The person has read what Arroxy is for, on the notice that asks and each
// download that waits for it.  No revision, as the usage reports answer's.
export const understandAction = () => ({
  code: "understand",
  message: actions.understand.message,
  call: editCall([{ ref: settingRef("terms"), patch: { value: UNDERSTOOD } }]),
});
// The answer to the usage reports question, on the notice that
// asks it or says reports are on: the setting set to a value, which is the
// answer.  No revision: the last write wins, and another client's answer is
// the same question.
export const usageReportsAction = (
  code:
    | "allow_usage_reports"
    | "keep_usage_reports"
    | "decline_usage_reports"
    | "turn_off_usage_reports",
) => ({
  code,
  message: actions[code].message,
  call: editCall([
    {
      ref: settingRef("usage_reports"),
      patch: { value: code === "allow_usage_reports" || code === "keep_usage_reports" },
    },
  ]),
});
// The answers to one of the core's first-start questions (first-start.ts),
// on the queue's notice that asks it, with no revision, as the reports
// question's.  Where downloads go: Keep sorted by kind dismisses the
// question, which answers it with the defaults as they are, and Put every
// download in one folder sets your defaults' folder to the one in its
// slot.  Starting at login: the setting set to true or false.
export const firstStartActions = (q: "folder" | "login") =>
  q === "folder"
    ? [
        {
          code: "keep_sorted_by_kind",
          message: actions.keep_sorted_by_kind.message,
          call: editCall([{ ref: { _tag: "queue" }, patch: { dismiss: [questionNotice.folder] } }]),
        },
        {
          code: "choose_download_folder",
          message: actions.choose_download_folder.message,
          call: editCall([{ ref: defaultsRef(), patch: { choices: {} } }]),
          slots: [{ at: ["batch", 0, "patch", "choices", "folder"], need: "folder" }],
        },
      ]
    : (["start_at_login", "turn_off_start_at_login"] as const).map((code) => ({
        code,
        message: actions[code].message,
        call: editCall([
          { ref: settingRef("start_at_login"), patch: { value: code === "start_at_login" } },
        ]),
      }));
// A tool's file found on the core's computer made the user's own, which every
// client asks about first (the contract's `confirm`):
// the same edit as Choose file, so its write checks the file and its dry
// run tells what it costs.
const useFoundToolAction = (f: { tool: string; path: string; version?: string }) => ({
  code: "use_found_tool",
  params: {
    tool: f.tool,
    path: f.path,
    ...(f.version === undefined ? {} : { version: f.version }),
  },
  message: english(actions.use_found_tool, { tool: f.tool, path: f.path }),
  call: editCall([{ ref: settingRef(`tools.${f.tool}`), patch: { value: f.path } }]),
  confirm: true,
});
// A tool's install command, which no client sends to the core: the
// desktop app opens a terminal that runs it, another client shows it.
const installToolAction = (i: { tool: string; manager: string; command: string }) => ({
  code: "install_tool",
  params: { tool: i.tool, manager: i.manager, command: i.command },
  message: english(actions.install_tool, {
    tool: i.tool,
    manager: i.manager,
  }),
});
// What a tool's own file costs, as a write that sets it reports, and the
// import's question that would bring one.
export const ownToolNotice = (tool: string, file: string, at: Micros) => ({
  ...noticeOf("own_tool", { tool, path: file }, at),
  id: `own_tool:${tool}`,
  actions: [resetToolAction(tool)],
});
const profileRef = (key: string) => ({ _tag: "profile", key });
const groupRef = (key: string) => ({ _tag: "profile_group", key });
const deviceRef = (id: string) => ({ _tag: "device", id });
const siteRef = (site: string) => ({ _tag: "site", site });
type SiteRow = { site: string; profile: string | null; off: number; revision: number };
const defaultsRef = (type?: string) =>
  type === undefined ? { _tag: "defaults" } : { _tag: "defaults", libraryType: type };
const settingRef = (key: string) => ({ _tag: "setting", key });
const noReach = {
  tasks: { count: 0, of: { _tag: "task", where: { ids: [] } } },
  adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
};

export type Outcome = "changed" | "unchanged" | "created" | "hidden" | "removed" | "refused";
// One item's report: the contract's RefReport.  Settings' writes reach no
// task or add: a layer's new version reaches a task only through its pin.
export interface Report {
  readonly ref: Obj;
  readonly revision?: string;
  readonly outcome: Outcome;
  readonly created?: Obj;
  readonly changed: ReadonlyArray<Path>;
  readonly layer?: "profile" | "defaults" | "type_defaults";
  readonly skipped: ReadonlyArray<Obj>;
  readonly reach: typeof noReach;
  readonly notices: ReadonlyArray<Obj>;
  readonly actions?: ReadonlyArray<Obj>;
}
const withActions = (actions: ReadonlyArray<Obj>) => (actions.length === 0 ? {} : { actions });
const report = (
  ref: Obj,
  outcome: Outcome,
  revision: number,
  more: Partial<Omit<Report, "ref" | "outcome" | "revision">> = {},
): Report => ({
  ref,
  revision: String(revision),
  outcome,
  changed: [],
  skipped: [],
  reach: noReach,
  notices: [],
  ...more,
});
const refused = (ref: Obj, skip: Obj, revision?: number, acts?: ReadonlyArray<Obj>): Report => ({
  ref,
  ...(revision === undefined ? {} : { revision: String(revision) }),
  outcome: "refused",
  changed: [],
  skipped: [skip],
  reach: noReach,
  notices: [],
  ...(acts === undefined ? {} : { actions: acts }),
});

// One batch item for a ref Settings owns, as the contract's edit item:
// `ref` is a profile (with a key, or none to create under a generated
// key), the defaults (global or a type's), a setting or a device.
// `copied` is the layer Tasks built for the patch's `copyOf`: a new
// profile takes it whole, an existing one (Update) its values that differ
// from what the profile resolves to now; your defaults take it whole
// (Make this your default).  `saved`, with a `copied` from a task: Tasks'
// record of the choices it handed over, which `mark` writes in
// the same transaction once the version exists, and `undo`, the items the
// Undo writes besides this layer, both naming that version.
// `at` is the item's path in the call, for problems (default
// `["batch", i]`).
export interface Item {
  readonly ref: Obj;
  readonly patch: Obj;
  readonly revision?: string;
  readonly copied?: Obj;
  readonly saved?: {
    readonly mark: (version: number) => Effect.Effect<void, unknown>;
    readonly undo: (version: number) => ReadonlyArray<Obj>;
  };
  readonly at?: Path;
}
/** One thing Reset Arroxy takes, with what it `was`; no `patch` where it goes whole. */
export interface ResetItem {
  readonly ref: Obj;
  readonly patch?: Obj;
  readonly was: Obj;
}
export interface RemoveItem {
  readonly ref: Obj;
  readonly revision?: string;
}
export type Problem = In<typeof ProblemDef>;
// A batch: refused whole when a patch holds a value Settings refuses
// (`invalid`) or, atomic, when an item was read at a stale revision
// (`stale`); otherwise each item's report, in order.
export type Written =
  | { readonly _tag: "invalid"; readonly problems: ReadonlyArray<Problem> }
  | {
      readonly _tag: "stale";
      readonly changed: ReadonlyArray<{ readonly ref: Obj; readonly revision: string }>;
    }
  | { readonly _tag: "done"; readonly results: ReadonlyArray<Report> };
export interface WriteOptions {
  readonly dryRun: boolean;
  readonly atomic?: boolean;
  readonly who: Who;
  readonly at: Micros;
  /** Keeps a proxy address no request can go out on, as only the import does (old-arroxy.ts). */
  readonly keepProxy?: true;
  // The routes a site answered through just now (`askRoutes`), as JSON, each
  // with the setting's revision as it was asked.
  readonly proved?: ReadonlyMap<string, string>;
}

// A setting's stored value and revision.
interface SettingState {
  readonly value?: unknown; // absent: the shipped value
  readonly revision: number;
  // The words about usage reports in force as it was written (consent.ts), or
  // the text of `terms` (terms.ts, `TERMS`).
  readonly words: number;
}
// ---- Rows.

interface LayerRow {
  readonly key: string;
  readonly name: string | null;
  readonly icon: string | null;
  readonly ord: string | null;
  readonly removed: number | null;
  readonly managed_by: string | null;
  readonly grp: string | null;
  readonly revision: number;
}
// A profile as it stands, a built-in with no row included.
interface ProfileNow extends Ordered {
  readonly key: string;
  readonly builtIn?: BuiltIn;
  readonly name?: string;
  readonly icon?: string;
  readonly order: string;
  readonly removed?: number; // when, for a row; 0 for a built-in shipped removed
  readonly managedBy?: string;
  readonly group?: string; // the group it names, stored; may name one since removed
  readonly revision: number;
}
interface GroupRow {
  readonly key: string;
  readonly name: string | null;
  readonly ord: string;
  readonly managed_by: string | null;
  readonly revision: number;
}
// A profile group as it stands, a starting group with no row included.
interface GroupNow extends Ordered {
  readonly key: string;
  readonly starting?: StartingGroup;
  readonly name?: string;
  readonly order: string;
  readonly managedBy?: string;
  readonly revision: number;
}
// A group as the core's English messages name it, and as names compare.
const shownName = (g: GroupNow) =>
  g.name ?? (g.starting === undefined ? g.key : groupName(g.starting));
const nameKey = (name: string) => name.trim().toLowerCase();
// The group a profile starts in.
const startingGroupOf = (p: { readonly builtIn?: BuiltIn }) => p.builtIn?.group ?? YOURS;
interface DeviceRow {
  readonly id: string;
  readonly name: string;
  readonly active_profile: string | null;
  readonly active_at: number | null;
  readonly active_device: string | null;
  readonly active_client: string | null;
  readonly theme: string | null;
  readonly light_theme: string | null;
  readonly dark_theme: string | null;
  readonly contrast: string | null;
  readonly accent: number | null;
  readonly glass: string | null;
  readonly font: string | null;
  readonly text_size: number | null;
  readonly language: string | null;
  readonly locale: string | null;
  readonly clipboard_watch: number | null;
  readonly close_to_tray: number | null;
  readonly hotkey_on: number | null;
  readonly hotkey: string | null;
  readonly zoom: number | null;
  readonly notifications: number | null;
  readonly search_engine: string | null;
  readonly one_profile: number | null;
  readonly downloads_side: string | null;
  readonly downloads_position: string | null;
  readonly sidebar_order: string | null;
  readonly sidebar_hidden: string | null;
  readonly search_on: string | null;
  readonly names_on: string | null;
  readonly quick_profiles: string | null;
  readonly removed_profile: string | null;
  readonly removed_at: number | null;
  readonly welcome: "open" | "done" | null;
  readonly welcome_at: number | null;
  readonly language_dismissed: number;
  readonly revision: number;
  readonly first: number;
}
// The id of a device's `welcome` notice, which its Dismiss names.
const WELCOME_ID = "welcome";
// The id of first start's offer to ask for a language with no words, which its Dismiss names.
const LANGUAGE_ID = "language_offer";
// The id of the offer of the lines that pick a link's profile, which its Dismiss names.
const LINES_ID = "link_profiles";
// The value of a line that picks a link's profile by itself.
type Line = { readonly profile: string; readonly on: boolean };
// A device's preferences: the patch field, its column, how it is stored,
// and whether its record's Restore (`unset`) puts it back to what
// Arroxy ships (`restore`) or keeps it (`keep`).  Its name, active profile and the locale its app reports
// aren't a user's look-and-feel, so a restore keeps them.
const devicePrefs = [
  ["name", "name", "text", "keep"],
  ["activeProfile", "active_profile", "text", "keep"],
  ["theme", "theme", "text", "restore"],
  ["lightTheme", "light_theme", "text", "restore"],
  ["darkTheme", "dark_theme", "text", "restore"],
  ["contrast", "contrast", "text", "restore"],
  ["accent", "accent", "int", "restore"],
  ["glass", "glass", "text", "restore"],
  ["font", "font", "text", "restore"],
  ["textSize", "text_size", "int", "restore"],
  ["language", "language", "text", "restore"],
  ["locale", "locale", "text", "keep"],
  ["clipboardWatch", "clipboard_watch", "bool", "restore"],
  ["closeToTray", "close_to_tray", "bool", "restore"],
  ["hotkeyOn", "hotkey_on", "bool", "restore"],
  ["hotkey", "hotkey", "hotkey", "restore"],
  ["zoom", "zoom", "int", "restore"],
  ["notifications", "notifications", "bool", "restore"],
  ["searchEngine", "search_engine", "text", "restore"],
  ["oneProfile", "one_profile", "bool", "keep"],
  ["downloadsSide", "downloads_side", "text", "restore"],
  ["downloadsPosition", "downloads_position", "text", "restore"],
  ["sidebarOrder", "sidebar_order", "ids", "restore"],
  ["sidebarHidden", "sidebar_hidden", "ids", "restore"],
  ["searchOn", "search_on", "text", "restore"],
  ["namesOn", "names_on", "text", "restore"],
  ["quickProfiles", "quick_profiles", "json", "restore"],
] as const;
/** The preferences a device's Restore puts back to what Arroxy ships. */
export type DevicePref = Extract<
  (typeof devicePrefs)[number],
  readonly [string, string, string, "restore"]
>[0];
type Hotkey = { readonly key: string; readonly modifiers: ReadonlyArray<string> };
// A preference as its column holds it, and back; a hotkey in one spelling,
// so writing the stored one back is unchanged.
const storedPref = (how: (typeof devicePrefs)[number][2], v: unknown): string | number =>
  how === "bool"
    ? v === true
      ? 1
      : 0
    : how === "ids"
      ? JSON.stringify([...new Set(v as ReadonlyArray<string>)])
      : how === "json"
        ? JSON.stringify(v)
        : how === "hotkey"
          ? JSON.stringify({
              key: (v as Hotkey).key,
              modifiers: [...new Set((v as Hotkey).modifiers)].sort(),
            })
          : (v as string | number);
// The ids this version knows in each list of them.
const knownIds = {
  sidebarOrder: Schema.is(SidebarScreen.strict),
  sidebarHidden: Schema.is(SidebarHideable.strict),
} satisfies {
  readonly [
    F in Extract<(typeof devicePrefs)[number], readonly [string, string, "ids", string]>[0]
  ]: (id: unknown) => boolean;
};
const readPref = (
  f: (typeof devicePrefs)[number][0],
  how: (typeof devicePrefs)[number][2],
  v: string | number,
  os: HotkeyOs | undefined,
): unknown => {
  if (how === "bool") return v === 1;
  // An id only a newer Arroxy has, which it left in the same database, is skipped: the
  // contract would refuse the whole record for it.
  if (how === "ids") {
    const known = (JSON.parse(String(v)) as ReadonlyArray<unknown>).filter(
      knownIds[f as keyof typeof knownIds],
    );
    return known.length === 0 ? undefined : known;
  }
  if (how === "json") return JSON.parse(String(v));
  if (how !== "hotkey") return v;
  // A stored hotkey the contract or this computer no longer takes, such as
  // one `hotkeyRefusal` refuses, reads as unset: Arroxy's shipped keys.
  const h = parse(String(v));
  const hotkey = { key: h["key"], modifiers: h["modifiers"] };
  return isHotkey(hotkey) && hotkeyRefusal(hotkey, os) === undefined ? hotkey : undefined;
};
/** A platform as the OS whose keys a global shortcut may take. */
export const hotkeyOsOf = (platform: string): HotkeyOs =>
  platform === "darwin" ? "mac" : platform === "win32" ? "windows" : "other";
const isHotkey = Schema.is(HotkeyDef.strict);
const isConnection = Schema.is(TorrentConnection.strict);
// What a device's unset preferences are, as Arroxy ships them: the one
// source of these values, which every client reads from a device's record.
export const shippedDevice = {
  theme: "system",
  lightTheme: "arroxy",
  darkTheme: "arroxy",
  contrast: "standard",
  textSize: 14,
  clipboardWatch: true,
  closeToTray: true,
  hotkeyOn: true,
  hotkey: { key: "D", modifiers: ["primary", "shift"] },
  zoom: 100,
  notifications: true,
  searchEngine: "duckduckgo",
  downloadsSide: "right",
  downloadsPosition: "beside",
  sidebarOrder: sidebarScreens,
  sidebarHidden: [],
  searchOn: "youtube",
  namesOn: "youtube",
  // Beside 1080p video, which a device starts with; `shippedQuick` for another.
  quickProfiles: ["builtin.audio"],
} as const;
// The quick profiles a device has until its person picks some: sound beside a
// video profile, and a video beside Audio only, which would stand there twice.
const shippedQuick = (active: string | null): ReadonlyArray<string> =>
  active === "builtin.audio" ? [STARTING_PROFILE] : shippedDevice.quickProfiles;

const parse = (s: string): Obj => {
  const v = JSON.parse(s) as unknown;
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {};
};
const byOrder = (a: Ordered, b: Ordered) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.key < b.key ? -1 : 1;

class Stale {
  readonly changed: ReadonlyArray<{ readonly ref: Obj; readonly revision: string }>;
  constructor(changed: ReadonlyArray<{ readonly ref: Obj; readonly revision: string }>) {
    this.changed = changed;
  }
}

// What Settings asks of the machine before a write of a tool's own file:
// why the file can't run as that tool, or none (Host's
// `ownToolProblem`).  Without it, as in tests of settings alone, any
// absolute path passes.
export type OwnToolCheck = (tool: OwnToolName, file: string) => Effect.Effect<string | undefined>;

export const makeSettings = (
  sql: SqlClient.SqlClient,
  hub: Hub,
  {
    ownToolCheck = (_tool, file) => Effect.succeed(path.isAbsolute(file) ? undefined : "relative"),
    statFile,
    ownPath = (file) => file,
    routeAnswers = () => Effect.succeed(false),
    os = hotkeyOsOf(process.platform),
    offered = () => Effect.succeed({ actions: [] }),
    loginUnsupported,
    loginUnknown,
    appMenuUnsupported,
    firstStartFacts,
    firstStartDone,
    usageReportsOnByDefault,
    toolChoices = () => Effect.succeed({ listed: false, failed: false }),
    toolStands = () => Effect.succeed(false),
    siteKeyChanged,
    otherSitesChanged = Effect.void,
    sites = {
      of: (word) => ({ site: word, hosts: [] }),
      hostsOf: () => [],
      searchKeys: () => [shippedDevice.searchOn],
    },
    computerProxy: followComputer = () => Effect.succeed({ _tag: "none" }),
    routeChanged = Effect.void,
    votes: givenVotes,
    usualProfile = () => Effect.succeed(undefined),
    off = () => nothingOff,
    connections = connectionNames,
  }: {
    // The network connections the computer has now, which torrents may be tied to.
    readonly connections?: () => ReadonlyArray<string>;
    // The areas this core turns off: a built-in profile of theirs is none of
    // its profiles, though what was changed of it, and a device that picked
    // it, stay stored.
    readonly off?: () => OffParts;
    // The profile a device's person mostly picks by hand for the links that
    // get its own, with those picks counted since `since`; none where there
    // is none.  Tasks knows it, from its adds.
    readonly usualProfile?: (
      device: string,
      since: Micros | undefined,
    ) => Effect.Effect<string | undefined, unknown>;
    // Which language a device's person asked for has no words, and whether
    // a vote for it went (votes.ts); none, as in tests of settings alone,
    // takes no votes and has Arroxy's languages.
    readonly votes?: Votes;
    // The proxy this computer is set to use now, which the `system` route
    // follows, read at each request (`cachedComputerProxy`), made with
    // what a read that finds it changed calls; none, as in tests of
    // settings alone and in a dev or test core.
    readonly computerProxy?: (changed: Effect.Effect<void>) => Effect.Effect<ComputerProxy>;
    // The route requests go out on changed without a write of the setting,
    // as when this computer's proxy changes while the route follows it:
    // the steps held on the route wake.
    readonly routeChanged?: Effect.Effect<void>;
    // A site as a person names it, by its key, a host or a link, read
    // through the site rules into the site's key and its hosts; nothing
    // for a word that names no site.  None, as in tests of settings alone:
    // the word is the key, with no hosts.
    readonly sites?: {
      readonly of: (
        word: string,
      ) => { readonly site: string; readonly hosts: ReadonlyArray<string> } | undefined;
      readonly hostsOf: (site: string) => ReadonlyArray<string>;
      // The searches there are, by key, which a device's `searchOn` and `namesOn` name.
      readonly searchKeys: () => ReadonlyArray<string>;
    };
    readonly ownToolCheck?: OwnToolCheck;
    // A path by the one a person knows it by (Host's `ownPath`), by which two
    // look-in folders are the same.
    readonly ownPath?: (file: string) => string;
    // Whether the site at `origin` answers on a route, asked once (Host's).
    readonly routeAnswers?: (route: Route, origin: string) => Effect.Effect<boolean>;
    // What a write of `cookies_file` looks at: the file at a path as the
    // user gives it, `~/…` under the home as the File source reads it.  A
    // path where nothing is (`missing`), or anything but a file (`not_a_file`:
    // a folder, or a FIFO or a device, whose read may never end), is refused
    // `no_file_at`; any
    // other answer is taken, such as a drive that doesn't answer, as the
    // File source keeps its sign-in then, or a file it may not read, which
    // its sign-in shows.  None, as in tests of settings alone: any absolute
    // path passes.
    readonly statFile?: Files["stat"];
    // The user set, changed or unset their own key for a site, called once
    // the change is saved: Sites ends the shared key's spent allowances and
    // the steps held on them go on.
    readonly siteKeyChanged?: (site: string) => Effect.Effect<void>;
    // The limits of all other sites changed.
    readonly otherSitesChanged?: Effect.Effect<void>;
    // What `usage_reports` ships as here: the place's default, which only
    // Host knows (consent.ts); none, as in tests of settings alone,
    // ships it unset.
    readonly usageReportsOnByDefault?: () => boolean;
    readonly toolChoices?: (tool: OwnToolName) => Effect.Effect<ToolChoices>;
    // Whether a file is a find the core offers, looked at anew, that a yes the
    // person gives an agent's call may set (Host's `toolStands`); any other
    // path it doesn't look at.
    readonly toolStands?: (tool: OwnToolName, file: string) => Effect.Effect<boolean>;
    // The OS of the core's own device, the app beside it that registers its
    // shortcut. Another device's OS is unknown to the core, which
    // checks its shortcut by the rules every OS shares.
    readonly os?: HotkeyOs;
    // What another module offers on a setting's record beside its own
    // actions, read with the record's revision: Sign-ins' browser profiles;
    // `pending` while it doesn't know yet.
    readonly offered?: (
      key: SettingKey,
      revision: number,
    ) => Effect.Effect<{ readonly actions: ReadonlyArray<Obj>; readonly pending?: true }>;
    // Why the app can't apply Start at login on this computer, which its
    // record says; none where it can.
    readonly loginUnsupported?: LoginUnsupported;
    // A core no package holds, such as a server's, which can't tell whether
    // a login can start an app beside it: first start never asks about it.
    readonly loginUnknown?: true;
    // Why the app adds no app-menu entry of its own on this computer, which
    // the `app_menu_entry` record says; none where it adds one, as in tests
    // of settings alone.
    readonly appMenuUnsupported?: AppMenuUnsupported;
    // What Host knows that a device's first-start steps depend on
    // (first-start.ts); none, as in tests of settings alone, reads as a
    // fresh install with nothing to import or ask.
    readonly firstStartFacts?: () => Effect.Effect<
      Omit<FirstStartFacts, "coreOpen" | "loginLeftOut" | "answered">
    >;
    // Called once a device's first start is dismissed, after it is
    // written: Host ends the What's new notice that has nothing but Dismiss.
    readonly firstStartDone?: () => Effect.Effect<void>;
  } = {},
) => {
  const votes =
    givenVotes ?? makeVotes({ feedback: () => undefined, hub, devicesChanged: Effect.void });
  // What a setting ships as: `shippedSettings`, but for `usage_reports`,
  // which ships as the place's default, none known to settings alone.
  const shipped = (key: string): unknown =>
    key === "usage_reports" ? usageReportsOnByDefault?.() : shippedSettings[key];
  // The same, but for the lines that pick a link's profile: each starts off
  // for a person who used Arroxy before it had them, whom it offers them.
  const startsAs = (key: string) =>
    !isLineSetting(key)
      ? Effect.succeed(shipped(key))
      : Effect.map(linesStart, (start) => ({
          ...(shippedSettings[key] as Line),
          ...(start.since === null ? {} : { on: false }),
        }));
  // `since`: when a person who used Arroxy before was first offered those
  // lines; `null` for one who has them from the first day.  `declined`: 1
  // once they said No thanks.
  const linesStart = Effect.map(
    sql<{ since: Micros | null; declined: number }>`
      SELECT lines_offered_at AS since, lines_declined AS declined FROM host_heartbeat`,
    (rows) => rows[0] ?? { since: null, declined: 0 },
  );

  // What `use_proxy` changed the route from: null where it was unset, none
  // where the person set the route themselves since.
  const routeBefore = Effect.map(
    sql<{ value: string }>`SELECT value FROM settings_values WHERE key = ${ROUTE_BEFORE}`,
    (rows): RouteSetting | null | undefined =>
      rows[0] === undefined ? undefined : (JSON.parse(rows[0].value) as RouteSetting | null),
  );
  // The route setting as set, else as shipped.
  const routeSetting = (): Effect.Effect<RouteSetting, unknown> =>
    Effect.map(read("route"), (r) => (r.value ?? shippedSettings["route"]) as RouteSetting);
  // A change of this computer's proxy: clients hear of it on the route's
  // record, and, while the route follows it, the steps held on the route
  // wake.
  const computerProxy = followComputer(
    Effect.andThen(
      hub.publish({ type: "setting", key: "route" }),
      Effect.flatMap(
        Effect.suspend(() => routeSetting()),
        (r) => (r._tag === "system" ? routeChanged : Effect.void),
      ),
    ).pipe(Effect.orElseSucceed(() => undefined)),
  );
  // The route a request to `link` goes out on with the setting at `r`.
  const routeOf = (r: RouteSetting, link: string): Effect.Effect<Route> =>
    r._tag !== "system"
      ? Effect.succeed(r)
      : Effect.map(computerProxy, (p) => computerRoute(p, hostOf(link)));
  const routeTo = (link: string): Effect.Effect<Route, unknown> =>
    Effect.flatMap(routeSetting(), (r) => routeOf(r, link));

  // ---- Reads.

  // The core's own computer: its row is made with the database and never
  // goes, so it is read once, as each record sent that offers Open asks.
  let ownDevice: string | undefined;
  const thisDevice = Effect.suspend(() =>
    ownDevice !== undefined
      ? Effect.succeed(ownDevice)
      : Effect.map(
          sql<{ id: string }>`SELECT id FROM settings_devices ORDER BY rowid LIMIT 1`,
          (rows) => {
            ownDevice = rows[0]?.id;
            return ownDevice ?? "";
          },
        ),
  );
  const layerRow = (key: string) =>
    Effect.map(sql<LayerRow>`SELECT * FROM settings_layers WHERE key = ${key}`, (rows) => rows[0]);
  const isOffProfile = (key: string) => off().builtIns.has(key);
  const notBuilt = (key: string) => notBuiltSettings(off().areas).has(key);
  // The profile whoever holds `key` reads: the one a new device has, where
  // this core turns the one it holds off.
  const profileRead = (key: string) => (isOffProfile(key) ? STARTING_PROFILE : key);
  const profileOf = (key: string, row: LayerRow | undefined): ProfileNow | undefined => {
    if (isOffProfile(key)) return undefined;
    const builtIn = builtIns.get(key);
    if (row === undefined)
      return builtIn === undefined
        ? undefined
        : {
            key,
            builtIn,
            order: builtIn.order,
            ...(builtIn.removed ? { removed: 0 } : {}),
            revision: 0,
          };
    return {
      key,
      ...(builtIn === undefined ? {} : { builtIn }),
      ...(row.name === null ? {} : { name: row.name }),
      ...(row.icon === null ? {} : { icon: row.icon }),
      order: row.ord ?? builtIn?.order ?? "",
      ...(row.removed === null ? {} : { removed: row.removed }),
      ...(row.managed_by === null ? {} : { managedBy: row.managed_by }),
      ...(row.grp === null ? {} : { group: row.grp }),
      revision: row.revision,
    };
  };
  const profileNow = (key: string) =>
    Effect.map(layerRow(profileLayerKey(key)), (row) => profileOf(key, row));
  // Every profile, built-ins with no row included, in the one global order.
  const allProfiles = Effect.map(
    sql<LayerRow>`SELECT * FROM settings_layers WHERE key >= 'profile:' AND key < 'profile;'`,
    (rows) => {
      const byKey = new Map(rows.map((r) => [r.key.slice("profile:".length), r]));
      return [...new Set([...builtIns.keys(), ...byKey.keys()])]
        .map((k) => profileOf(k, byKey.get(k)))
        .filter((p): p is ProfileNow => p !== undefined)
        .sort(byOrder);
    },
  );

  // Every profile group, starting groups with no row included, in the
  // groups' one order.
  const allGroups = Effect.map(sql<GroupRow>`SELECT * FROM settings_groups`, (rows) => {
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return [...new Set([...startingGroups.keys(), ...byKey.keys()])]
      .map((key): GroupNow => {
        const starting = startingGroups.get(key);
        const row = byKey.get(key);
        return {
          key,
          ...(starting === undefined ? {} : { starting }),
          ...(row?.name == null ? {} : { name: row.name }),
          order: row?.ord ?? starting?.order ?? "",
          ...(row?.managed_by == null ? {} : { managedBy: row.managed_by }),
          revision: row?.revision ?? 0,
        };
      })
      .sort(byOrder);
  });
  // The group a profile is in now: the one it names, while that one
  // exists, else the one it starts in.
  const groupIn = (p: ProfileNow, groups: ReadonlyArray<GroupNow>) =>
    p.group !== undefined && groups.some((g) => g.key === p.group) ? p.group : startingGroupOf(p);
  // What Move up and Move down place each shown profile beside: its
  // neighbours within its group.
  const profileNeighbours = Effect.gen(function* () {
    const groups = yield* allGroups;
    return neighbours(yield* allProfiles, (p) => groupIn(p, groups));
  });
  // Nearest by its key or the name it shows, case aside.
  const nearestGroupsIn = (all: ReadonlyArray<GroupNow>, key: string) => {
    const asked = key.toLowerCase();
    const away = (g: GroupNow) =>
      Math.min(...[g.key, shownName(g)].map((x) => distance(x.toLowerCase(), asked)));
    return [...all]
      .sort((a, b) => away(a) - away(b))
      .slice(0, 3)
      .map((g) => groupRef(g.key));
  };

  const latestVersion = (layer: string) =>
    Effect.map(
      sql<{ seq: number; choices: string; at: number }>`
        SELECT seq, choices, at FROM settings_versions WHERE layer = ${layer}
        ORDER BY seq DESC LIMIT 1`,
      (rows) => {
        const r = rows[0];
        return r === undefined ? undefined : { seq: r.seq, at: r.at, choices: parse(r.choices) };
      },
    );
  const choicesNow = (layer: string) => Effect.map(latestVersion(layer), (v) => v?.choices ?? {});

  // The sequence's newest version: what a task added now is pinned at.
  const currentPin = Effect.map(
    sql<{ seq: number | null }>`SELECT max(seq) AS seq FROM settings_versions`,
    (rows) => rows[0]?.seq ?? 0,
  );

  // The version a pin reads of each layer (ARCHITECTURE.md, Choices,
  // profiles and settings, "A task reads the profile's"): a user's profile
  // made after the pin is read at its first version (the floor), so no
  // caller clamps.  A built-in's user layer and the defaults
  // exist, empty, from the start: below their first version a pin reads
  // nothing set, so their first edit never reaches a queued task.
  const versionsAt = (profile: string | undefined, pin: number) =>
    Effect.gen(function* () {
      const pk = profile === undefined ? "" : profileLayerKey(profile);
      const rows = yield* sql<{
        layer: string;
        at_pin: number | null;
        first: number;
        latest: number;
      }>`
        SELECT layer, max(CASE WHEN seq <= ${pin} THEN seq END) AS at_pin,
          min(seq) AS first, max(seq) AS latest
        FROM settings_versions
        WHERE layer = ${pk} OR layer = 'defaults' OR (layer >= 'defaults:' AND layer < 'defaults;')
        GROUP BY layer`;
      return rows.map((r) => {
        const floored = profile !== undefined && r.layer === pk && !isBuiltInKey(profile);
        return {
          layer: r.layer,
          read: r.at_pin ?? (floored ? r.first : undefined),
          latest: r.latest,
        };
      });
    });

  // A profile's layers at a pin, read once per state of the database inside a
  // snapshot (db.ts, `sameData`): what is asked of thousands of tasks reads the
  // same few, several times for each.  A draft's are read each time.
  const layersPerData = new WeakMap<object, Map<string, SettingsLayers>>();
  const layers = (
    profile: string | null | undefined,
    pin: number,
    draft?: Draft,
  ): Effect.Effect<SettingsLayers, unknown> =>
    Effect.gen(function* () {
      const data = draft === undefined ? yield* sameData : undefined;
      if (data === undefined) return yield* layersRead(profile, pin, draft);
      let kept = layersPerData.get(data);
      if (kept === undefined) layersPerData.set(data, (kept = new Map()));
      const key = profile == null ? `${pin}` : `${pin} ${profile}`;
      const known = kept.get(key);
      if (known !== undefined) return known;
      const found = yield* layersRead(profile, pin);
      kept.set(key, found);
      return found;
    });
  const layersRead = (
    profile: string | null | undefined,
    pin: number,
    draft?: Draft,
  ): Effect.Effect<SettingsLayers, unknown> =>
    Effect.gen(function* () {
      const now = profile == null ? undefined : yield* profileNow(profile);
      const read = yield* versionsAt(now?.key, pin);
      const seqs = read.flatMap((r) => (r.read === undefined ? [] : [r.read]));
      const choices = new Map<number, Obj>();
      if (seqs.length > 0)
        for (const r of yield* sql<{ seq: number; choices: string }>`
          SELECT seq, choices FROM settings_versions WHERE seq IN ${sql.in(seqs)}`)
          choices.set(r.seq, parse(r.choices));
      const at = (layer: string): Obj => {
        const seq = read.find((r) => r.layer === layer)?.read;
        return seq === undefined ? {} : (choices.get(seq) ?? {});
      };
      let user = now === undefined ? {} : at(profileLayerKey(now.key));
      let defaults = at("defaults");
      const types: Record<string, Obj> = {};
      for (const r of read)
        if (r.layer.startsWith("defaults:")) types[r.layer.slice("defaults:".length)] = at(r.layer);
      let invalid: Array<string> = [];
      if (draft?.layer === "profile") {
        invalid = badInherit(now?.builtIn, draft.patch);
        user = applyEdit(
          user,
          draft.patch === null
            ? null
            : Object.fromEntries(Object.entries(draft.patch).filter(([k]) => !invalid.includes(k))),
        );
      } else if (draft?.layer === "defaults") defaults = applyEdit(defaults, draft.patch);
      else if (draft?.layer === "type_defaults")
        types[draft.libraryType] = applyEdit(types[draft.libraryType] ?? {}, draft.patch);
      return {
        ...(now !== undefined || draft?.layer === "profile"
          ? { profile: resolveProfile(now?.builtIn, user) }
          : {}),
        ...(Object.keys(defaults).length > 0 ? { defaults } : {}),
        types: Object.fromEntries(
          Object.entries(types).filter(([, v]) => Object.keys(v).length > 0),
        ),
        ...(invalid.length > 0 ? { invalid } : {}),
      };
    });

  // The layers a task's pin reads below their latest version, for
  // `get(task)`'s older versions: Tasks compares what each would change.
  const newer = (profile: string | null | undefined, pin: number) =>
    Effect.map(versionsAt(profile ?? undefined, pin), (rows) =>
      rows
        .filter((r) => r.latest > (r.read ?? 0))
        .map((r): Newer => {
          const base = { read: r.read ?? 0, latest: r.latest };
          if (r.layer === "defaults") return { layer: "defaults", ...base };
          if (r.layer.startsWith("defaults:"))
            return {
              layer: "type_defaults",
              libraryType: r.layer.slice("defaults:".length),
              ...base,
            };
          return { layer: "profile", profile: r.layer.slice("profile:".length), ...base };
        }),
    );
  // The newest version of any layer a task reading `profile` reads: a task
  // pinned below it may read an older version.  Tasks' SQL prefilter.
  const newest = (profile: string | null | undefined) =>
    Effect.map(
      sql<{ seq: number | null }>`
        SELECT max(seq) AS seq FROM settings_versions
        WHERE layer = ${profile == null ? "" : profileLayerKey(profile)}
          OR layer = 'defaults' OR (layer >= 'defaults:' AND layer < 'defaults;')`,
      (rows) => rows[0]?.seq ?? 0,
    );

  // The profile an add or a draft names, at the version its pin reads, a
  // removed one included, as the contract's ProfileUsed; undefined when no
  // profile has that key.
  const used = (profile: string, pin: number) =>
    Effect.gen(function* () {
      const now = yield* profileNow(profile);
      if (now === undefined) return undefined;
      const read = yield* versionsAt(profile, pin);
      return {
        key: profile,
        version: read.find((r) => r.layer === profileLayerKey(profile))?.read ?? 0,
        state: now.removed === undefined ? ("active" as const) : ("removed" as const),
      };
    });

  const deviceRow = (id: string) =>
    Effect.map(
      sql<DeviceRow>`
        SELECT *, rowid = (SELECT min(rowid) FROM settings_devices) AS first
        FROM settings_devices WHERE id = ${id}`,
      (rows) => {
        const d = rows[0];
        if (d === undefined) return undefined;
        return {
          ...d,
          // A language of "" is unset: older clients wrote it for "Like the
          // system", and rows already hold it.
          ...(d.language === "" ? { language: null } : {}),
          active_profile: d.active_profile === null ? null : profileRead(d.active_profile),
        };
      },
    );
  // A device's profile: always one; a device the core doesn't know
  // reads as a new one's.
  const activeProfile = (device: string) =>
    Effect.map(deviceRow(device), (d) => d?.active_profile ?? STARTING_PROFILE);
  // The language an add resolves from its device (ARCHITECTURE.md, Adds
  // and subscriptions, "An add is one stored request"), absent where the
  // caller falls back to the core's OS locale.  A reported locale of C or
  // POSIX names no language, so it counts as none.
  // The locale a device's app reports, unless it names no language.
  const localeOf = (d: DeviceRow | undefined) =>
    d?.locale == null || d.locale === "C" || d.locale === "POSIX" || d.locale.startsWith("C.")
      ? undefined
      : d.locale;
  const shownOn = new Map<string, string>();
  const languageOf = (device: string) =>
    Effect.map(deviceRow(device), (d) => d?.language ?? localeOf(d));
  // The searches a device's words and its names go to where none is named: its
  // own, or the shipped one when it picked none or this core no longer has it.
  const searchesOf = (device: string) =>
    Effect.map(deviceRow(device), (d) => {
      const known = (on: string | null | undefined) =>
        on != null && sites.searchKeys().includes(on) ? on : undefined;
      return {
        searchOn: known(d?.search_on) ?? shippedDevice.searchOn,
        namesOn: known(d?.names_on) ?? shippedDevice.namesOn,
      };
    });
  // The language a device's person asked for that this build has no words
  // for: its Language, else the locale its app reports (votes.ts).
  const lackingOf = (d: DeviceRow) => votes.lacking(d.language ?? undefined, localeOf(d));
  // A vote for `language` (the vote write's call), while none went and the
  // core takes votes: the device record's action and first start's line's.
  const askFor = (language: string) =>
    Effect.gen(function* () {
      if (!votes.takes() || (yield* votes.asked(language))) return undefined;
      const params = { language };
      return {
        code: "ask_for_language",
        params,
        message: english(actions.ask_for_language, params),
        call: editCall([{ ref: { _tag: "vote" }, patch: { kind: "language", code: language } }]),
      };
    });

  const read = (key: string) =>
    Effect.map(
      sql<{ value: string; revision: number; words: number }>`
        SELECT value, revision, words FROM settings_values WHERE key = ${key}`,
      (rows): SettingState => {
        const r = rows[0];
        if (r === undefined) return { revision: 0, words: WORDS };
        const value = JSON.parse(r.value) as unknown;
        return value === null
          ? { revision: r.revision, words: r.words }
          : {
              value,
              revision: r.revision,
              words: r.words,
            };
      },
    );

  // ---- Writes.

  // Nearest by its key, a built-in's code or its name, case aside, since
  // a person names a profile as they see it ("musik" for Music).
  const nearestProfiles = (key: string) =>
    Effect.map(allProfiles, (all) => {
      const asked = key.toLowerCase();
      const away = (p: ProfileNow) =>
        Math.min(
          ...[p.key, p.builtIn?.code, label(p)]
            .filter((x): x is string => x !== undefined)
            .map((x) => distance(x.toLowerCase(), asked)),
        );
      return all
        .map((p) => ({ key: p.key, away: away(p) }))
        .sort((a, b) => a.away - b.away)
        .slice(0, 3)
        .map((p) => profileRef(p.key));
    });

  const upsertLayer = (key: string, p: Omit<LayerRow, "key">) => sql`
    INSERT INTO settings_layers (key, name, icon, ord, removed, managed_by, grp, revision)
    VALUES (${key}, ${p.name}, ${p.icon}, ${p.ord}, ${p.removed}, ${p.managed_by}, ${p.grp},
      ${p.revision})
    ON CONFLICT (key) DO UPDATE SET name = excluded.name, icon = excluded.icon,
      ord = excluded.ord, removed = excluded.removed, managed_by = excluded.managed_by,
      grp = excluded.grp, revision = excluded.revision`;
  // A profile's row as it stands, with what `p` changes.
  const profileRow = (x: ProfileNow, p: Partial<Omit<LayerRow, "key">> = {}) =>
    upsertLayer(profileLayerKey(x.key), {
      name: x.name ?? null,
      icon: x.icon ?? null,
      ord: x.order,
      removed: x.removed ?? null,
      managed_by: x.managedBy ?? null,
      grp: x.group ?? null,
      revision: x.revision,
      ...p,
    });
  // The new version's number, in the one sequence of every layer's.
  const addVersion = (layer: string, choices: Obj, at: Micros) =>
    Effect.map(
      sql<{ seq: number }>`INSERT INTO settings_versions (layer, choices, at)
        VALUES (${layer}, ${JSON.stringify(choices)}, ${at}) RETURNING seq`,
      (r) => r[0]!.seq,
    );

  // A removed profile back where it stands: lists show it there meanwhile,
  // so what a person hides and shows again must not move.
  const restoreItem = (p: ProfileNow) => ({
    ref: profileRef(p.key),
    patch: { restore: true, place: { after: p.key } },
    revision: String(p.revision),
  });
  const restoreAction = (p: ProfileNow) => actionOf("restore_profile", editCall([restoreItem(p)]));

  // A new order key for `self` from a `place` intent (`placeIn`), with the
  // profiles whose keys are written again, or the skip that refuses it.
  const placeOf = (
    self: string,
    current: string | undefined,
    place: unknown,
    all: ReadonlyArray<ProfileNow>,
  ) =>
    Effect.gen(function* () {
      const r = placeIn(self, current, place, all);
      if ("missing" in r)
        return {
          skip: skipOf(
            "not_found",
            profileRef(self),
            { key: r.missing },
            ["patch", "place"],
            yield* nearestProfiles(r.missing),
            profileRef(r.missing),
          ),
        };
      if ("removed" in r)
        return {
          skip: skipOf(
            "profile_removed",
            profileRef(self),
            { key: r.removed.key },
            ["patch", "place"],
            undefined,
            profileRef(r.removed.key),
          ),
          acts: [restoreAction(r.removed)],
        };
      return r;
    });

  // The name a profile made with none gets: the first of "New profile",
  // "New profile 2", … no other profile shows.
  const freeProfileName = (others: ReadonlyArray<ProfileNow>) => {
    const taken = new Set(others.map((q) => nameKey(label(q))));
    for (let n = 1; ; n++) {
      const name =
        n === 1 ? suggestions.new_profile.message : english(suggestions.new_profile_n, { n });
      if (!taken.has(nameKey(name))) return name;
    }
  };

  // A profile item: create (from a patch, or a layer `copyOf` built), edit
  // its choices, rename, icon, place, group, reset (a built-in's), restore,
  // or Update from a layer `copyOf` built.
  const writeProfile = (item: Item, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const p = item.patch;
      const given = item.ref["key"] as string | undefined;
      const creating = given === undefined || p["new"] === true;
      const key = given ?? randomId("p");
      const ref = profileRef(key);
      const now = yield* profileNow(key);
      if (creating && now !== undefined) return refused(ref, skipOf("exists", ref), now.revision);
      if (now === undefined && !creating)
        return refused(ref, skipOf("not_found", ref, {}, undefined, yield* nearestProfiles(key)));
      const rev = now?.revision;
      if (p["adopt"] !== undefined)
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "adopt"]), rev);
      // Duplicate: a new profile from another's current version, a
      // built-in's own values and its asks included, `inherit` dropped.
      const source = (p["copyOf"] as Obj | undefined)?.["profile"] as string | undefined;
      let copied = item.copied;
      const groups = yield* allGroups;
      const before: ProfileNow = now ?? { key, order: "", revision: 0 };
      // Its group, stored unset where it is the one it starts in.  A
      // Duplicate starts in its source's.
      let group = before.group;
      if (source !== undefined) {
        const at = ["patch", "copyOf", "profile"];
        if (!creating) return refused(ref, skipOf("not_settable", ref, {}, at), rev);
        const from = yield* profileNow(source);
        if (from === undefined)
          return refused(
            ref,
            skipOf("not_found", ref, {}, at, yield* nearestProfiles(source), profileRef(source)),
          );
        copied = resolveProfile(from.builtIn, yield* choicesNow(profileLayerKey(source))).values;
        group = groupIn(from, groups);
      }
      const named = p["group"] as string | null | undefined;
      if (typeof named === "string" && !groups.some((g) => g.key === named))
        return refused(
          ref,
          skipOf(
            "not_found",
            ref,
            { key: named },
            ["patch", "group"],
            nearestGroupsIn(groups, named),
            groupRef(named),
          ),
          rev,
        );
      if (named !== undefined) group = named ?? undefined;
      if (group === startingGroupOf(before)) group = undefined;
      if (p["copyOf"] !== undefined && copied === undefined)
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "copyOf"]), rev);
      if (p["reset"] === true && now?.builtIn === undefined)
        return refused(ref, skipOf("not_settable", ref, {}, ["patch", "reset"]), rev);
      if (p["name"] === null && now?.builtIn === undefined)
        return refused(ref, skipOf("not_settable", ref, {}, ["patch", "name"]), rev);

      const restoring = p["restore"] === true && before.removed !== undefined;
      // New and restored profiles go last, unless the item places them.
      let order = before.order;
      let respaced: ReadonlyArray<readonly [ProfileNow, string]> = [];
      if (creating || restoring || p["place"] !== undefined) {
        const r = yield* placeOf(
          key,
          creating ? undefined : before.order,
          p["place"],
          yield* allProfiles,
        );
        if ("skip" in r) return refused(ref, r.skip, rev, r.acts);
        order = r.ord;
        respaced = r.respaced;
      }
      const removed = restoring ? undefined : before.removed;

      const layerKey = profileLayerKey(key);
      const userBefore = creating ? {} : yield* choicesNow(layerKey);
      const reset = p["reset"] === true;
      let user: Obj = reset ? {} : userBefore;
      if (copied !== undefined) {
        const kept = Object.fromEntries(Object.entries(copied).filter(([, v]) => v !== "inherit"));
        // Update writes a diff against the resolved layer, so a value equal
        // to what the profile already gives, a built-in's own included,
        // leaves it as it is.
        const resolved = resolveProfile(before.builtIn, user).values;
        user = creating
          ? kept
          : applyPatch(
              user,
              Object.fromEntries(Object.entries(kept).filter(([k, v]) => !same(resolved[k], v))),
            );
      }
      if (p["choices"] !== undefined) user = applyEdit(user, p["choices"] as Obj | null);
      const field = (f: "name" | "icon") =>
        reset ? undefined : p[f] === undefined ? before[f] : ((p[f] as string | null) ?? undefined);
      // A user's new profile its patch names none for is named by the core.
      const name =
        creating && before.builtIn === undefined && field("name") === undefined
          ? freeProfileName(yield* allProfiles)
          : field("name");
      const icon = field("icon");

      const changed: Array<Path> = [];
      for (const k of new Set([...Object.keys(userBefore), ...Object.keys(user)]))
        if (!same(userBefore[k], user[k])) changed.push(["choices", k]);
      const choicesChanged = changed.length > 0;
      if (name !== before.name) changed.push(["name"]);
      if (icon !== before.icon) changed.push(["icon"]);
      if (!creating && order !== before.order) changed.push(["order"]);
      if (!creating && removed !== before.removed) changed.push(["state"]);
      if (!creating && group !== before.group) changed.push(["group"]);
      if (!creating && changed.length === 0) return report(ref, "unchanged", before.revision);
      if (!creating && item.revision !== undefined && item.revision !== String(before.revision))
        return refused(ref, skipOf("changed_since", ref), before.revision);
      const revision = before.revision + 1;

      // An edit of a built-in that changes what its name names suggests a
      // rename, while the user hasn't named it.  A value that gives way
      // (`inherit`) gives your defaults' value, as this batch left them.
      const notes: Array<Obj> = [];
      const b = before.builtIn;
      if (b !== undefined && name === undefined && !reset) {
        const defaults = yield* choicesNow(defaultsLayerKey());
        const gives = (u: Obj) => {
          const values = resolveProfile(b, u).values;
          return (k: string) => (u[k] === "inherit" ? defaults[k] : values[k]);
        };
        const was = gives(userBefore);
        const is = gives(user);
        if (Object.keys(b.values).some((k) => !same(was(k), is(k)) && !same(is(k), b.values[k])))
          notes.push(
            noticeOf("rename_suggested", { profile: key }, o.at, { profile: builtInName(b) }),
          );
      }

      const marking = !creating && copied !== undefined && choicesChanged;
      // The version this write makes; none in a dry run.
      let version: number | undefined;
      if (!o.dryRun) {
        yield* upsertLayer(layerKey, {
          name: name ?? null,
          icon: icon ?? null,
          ord: order,
          removed: removed === undefined ? null : removed,
          managed_by: before.managedBy ?? null,
          grp: group ?? null,
          revision,
        });
        if (creating || choicesChanged) {
          version = yield* addVersion(layerKey, user, o.at);
          if (marking && item.saved !== undefined) yield* item.saved.mark(version);
        }
        changes.push({ type: "profile", key });
        if (choicesChanged || restoring) changes.push(...everyDefaults);
        if (restoring)
          for (const d of yield* sql<{ id: string }>`
            UPDATE settings_devices SET removed_profile = NULL, removed_at = NULL
            WHERE removed_profile = ${key} RETURNING id`)
            changes.push({ type: "device", key: d.id });
        if (restoring) changes.push(...(yield* quickChanged(key)));
        for (const [x, ord] of respaced) {
          yield* profileRow(x, { ord });
          changes.push({ type: "profile", key: x.key });
        }
      }
      // Update's and Reset's Undo: the previous choices back as a new
      // version (and Reset's name and icon), guarded by the revision this
      // write produces, so it is skipped when the profile changed since.
      // An Update's also restates each choice it saved on its layer, which
      // makes it the download's own again (Tasks' `reviewStale` skips a
      // restate whose value or marker changed since); each item is skipped
      // on its own, so the restates land even when the profile's is
      // skipped.
      const undo: Array<Obj> = [];
      if (!creating && (reset || copied !== undefined)) {
        const back: Record<string, unknown> = {};
        if (choicesChanged) back["choices"] = inverse(user, userBefore);
        if (reset && before.name !== undefined) back["name"] = before.name;
        if (reset && before.icon !== undefined) back["icon"] = before.icon;
        if (Object.keys(back).length > 0)
          undo.push(
            actionOf(
              "undo",
              editCall([
                { ref, patch: back, revision: String(revision) },
                ...(marking && version !== undefined ? (item.saved?.undo(version) ?? []) : []),
              ]),
            ),
          );
      }
      return report(ref, creating ? "created" : "changed", o.dryRun ? before.revision : revision, {
        ...(creating ? { created: ref } : {}),
        changed: creating ? [] : changed,
        layer: "profile",
        notices: notes,
        ...withActions([
          ...undo,
          // Save as new leaves this device's active profile as it is, and
          // offers Use for new downloads.
          ...(creating && item.copied !== undefined && source === undefined && !o.dryRun
            ? [
                {
                  ...actionOf(
                    "use_for_new_downloads",
                    editCall([{ ref: deviceRef(o.who.device), patch: { activeProfile: key } }]),
                  ),
                  params: { profile: key },
                },
              ]
            : []),
        ]),
      });
    });

  const writeDefaults = (item: Item, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const type = item.ref["libraryType"] as string | undefined;
      const ref = defaultsRef(type);
      const key = defaultsLayerKey(type);
      const p = item.patch;
      const row = yield* layerRow(key);
      const revision = row?.revision ?? 0;
      if (p["adopt"] !== undefined)
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "adopt"]), revision);
      // Make this your default (`copyOf`): Tasks built the layer of a
      // download's rows; a profile's rows are judged here, now
      // (`defaultRows`).  Only your defaults for everything take them; the
      // contract has no `copyOf` on a library type's, so a typed ref is a
      // guard against a caller inside the core.
      const fromProfile = (p["copyOf"] as Obj | undefined)?.["profile"];
      let copied = item.copied;
      let gives: { readonly key: string; readonly choices: Obj; readonly before: Obj } | undefined;
      if (typeof fromProfile === "string" && type === undefined) {
        const now = yield* profileNow(fromProfile);
        if (now === undefined || now.removed !== undefined) {
          const at = profileRef(fromProfile);
          return refused(
            ref,
            skipOf(
              "not_found",
              ref,
              {},
              ["patch", "copyOf", "profile"],
              yield* nearestProfiles(fromProfile),
              at,
            ),
            revision,
          );
        }
        const omit = new Set(((p["copyOf"] as Obj)["omit"] as ReadonlyArray<string>) ?? []);
        const user = yield* choicesNow(profileLayerKey(fromProfile));
        const rows = (yield* defaultRows(now, user)).filter((x) => !omit.has(x.choice));
        copied = Object.fromEntries(rows.map((x) => [x.choice, x.after]));
        const given = rows.filter((x) => x.stays === undefined);
        if (given.length > 0)
          gives = {
            key: fromProfile,
            choices: Object.fromEntries(given.map((x) => [x.choice, x.unset])),
            before: Object.fromEntries(given.map((x) => [x.choice, user[x.choice] ?? null])),
          };
      } else if (p["copyOf"] !== undefined && (item.copied === undefined || type !== undefined))
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "copyOf"]), revision);
      const before = yield* choicesNow(key);
      const taken = copied === undefined ? before : applyPatch(before, copied);
      const after =
        p["choices"] === undefined ? taken : applyEdit(taken, p["choices"] as Obj | null);
      const changed: Array<Path> = [];
      for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
        if (!same(before[k], after[k])) changed.push(["choices", k]);
      if (changed.length === 0) return report(ref, "unchanged", revision);
      if (item.revision !== undefined && item.revision !== String(revision))
        return refused(ref, skipOf("changed_since", ref), revision);
      // The profile's own give-ups are the same call's, so a dry run names
      // them too: under `copyOf.profile`, one path for each choice.
      for (const choice of Object.keys(gives?.choices ?? {}))
        changed.push(["copyOf", "profile", choice]);
      let version: number | undefined;
      let restored: Obj | undefined;
      if (!o.dryRun) {
        yield* upsertLayer(key, {
          name: null,
          icon: null,
          ord: null,
          removed: null,
          managed_by: row?.managed_by ?? null,
          grp: null,
          revision: revision + 1,
        });
        version = yield* addVersion(key, after, o.at);
        if (item.copied !== undefined && item.saved !== undefined) yield* item.saved.mark(version);
        // The profile gives up what your defaults now hold for it.
        if (gives !== undefined) {
          const ref = profileRef(gives.key);
          const gave = yield* writeProfile({ ref, patch: { choices: gives.choices } }, o, changes);
          restored = { ref, patch: { choices: gives.before }, revision: gave["revision"] };
        }
        changes.push({ type: "defaults", key: type ?? "" });
        // Your defaults' folder answers where downloads go (first-start.ts).
        if (type === undefined && changed.some((c) => c[0] === "choices" && c[1] === "folder"))
          yield* recordAnswer("first_start_folder", o.at, changes);
        // A profile's Make this your default rows read your defaults and every
        // library type's, so each profile's record is told again.
        for (const p of yield* allProfiles) changes.push({ type: "profile", key: p.key });
      }
      // Its Undo: your defaults as they were, guarded by the revision this
      // write made, and each choice it handed over the download's own again,
      // or the profile's.  A profile's goes back with your defaults or not at
      // all, since either alone would lose or double the value.
      const undo =
        copied !== undefined && version !== undefined
          ? [
              actionOf(
                "undo",
                editCall(
                  [
                    {
                      ref,
                      patch: { choices: inverse(after, before) },
                      revision: String(revision + 1),
                    },
                    ...(restored === undefined ? [] : [restored]),
                    ...(item.saved?.undo(version) ?? []),
                  ],
                  restored !== undefined,
                ),
              ),
            ]
          : [];
      return report(ref, "changed", o.dryRun ? revision : revision + 1, {
        changed,
        layer: type === undefined ? "defaults" : "type_defaults",
        ...withActions(undo),
      });
    });

  // The setting `library.look_in` as it is stored: each folder resolved
  // (one under `~` stays as written, which the search expands), and one that
  // an earlier folder already names left out: the same place, or where the
  // computer's folders ignore case, the same up to case and Unicode form.
  // A client that sets the list whole therefore never decides whether a
  // folder is there already, and what it reads back is what it removes.
  const lookInStored = (value: unknown) => {
    if (!Array.isArray(value)) return value;
    const seen = new Set<string>();
    return value.flatMap((f) => {
      if (typeof f !== "string") return [f];
      const folder = f.startsWith("~") ? f : path.resolve(f);
      const key = process.platform === "linux" ? ownPath(folder) : clashKey(folder);
      if (seen.has(key)) return [];
      seen.add(key);
      return [folder];
    });
  };

  // The languages as they are kept: each once, its first place its own; none
  // is none picked yet.
  const languagesStored = (value: unknown) =>
    !Array.isArray(value)
      ? value
      : value.length === 0
        ? null
        : [...new Set(value.map((l) => languageTag(String(l))))];
  // The ready questions as they are kept, the spaces around a name and what it
  // asks aside.
  const questionsStored = (value: unknown) => {
    if (typeof value !== "object" || value === null) return value;
    const { shown, own = [] } = value as ReadyQuestions;
    return {
      shown: [...new Set(shown)],
      ...(own.length > 0 && {
        own: own.map((q) => ({ ...q, name: q.name.trim(), ask: q.ask.trim() })),
      }),
    };
  };

  // Refuses a write that gives `profile`, at `at` in its patch, a place in
  // which only a shown one may stand, offering its Restore; none when it may.
  const unusable = (ref: Obj, profile: string, at: Path, revision: number) =>
    Effect.gen(function* () {
      const prof = yield* profileNow(profile);
      if (prof === undefined)
        return refused(
          ref,
          skipOf("not_found", ref, {}, at, yield* nearestProfiles(profile), profileRef(profile)),
          revision,
        );
      return prof.removed === undefined
        ? undefined
        : refused(
            ref,
            skipOf("profile_removed", ref, { key: profile }, at, undefined, profileRef(profile)),
            revision,
            [restoreAction(prof)],
          );
    });

  // `fileProblems`: each own tool file and cookies file the batch names, looked at before
  // its transaction opened, since a drive may take seconds to answer; `standing`:
  // the finds among them that an agent names and `toolStands` lets it.
  const writeSetting = (
    item: Item,
    o: WriteOptions,
    changes: Array<Change>,
    { fileProblems, standing }: LookedAt,
  ) =>
    Effect.gen(function* () {
      const key = item.ref["key"] as string;
      const ref = settingRef(key);
      const now = yield* read(key);
      const p = item.patch;
      if (p["adopt"] !== undefined)
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "adopt"]), now.revision);
      // Unsetting one is fine: a newer Arroxy that acts on it may have left
      // a value, which no setting this core ignores should keep.
      if (notBuilt(key) && p["value"] !== undefined && p["value"] !== null)
        return refused(
          ref,
          skipOf(key === "gentle" ? "gentle_gone" : "not_built", ref, {}, ["patch", "value"]),
          now.revision,
        );
      const value =
        key === "library.look_in"
          ? lookInStored(p["value"])
          : key === "your_languages"
            ? languagesStored(p["value"])
            : key === "ready_questions"
              ? questionsStored(p["value"])
              : key === "pinned_choices"
                ? withUnknownPins(p["value"], now.value)
                : p["goBack"] === true
                  ? yield* routeBefore
                  : p["value"];
      // The same yes to usage reports again answers their question anew, where
      // the stored one was given to earlier words.
      const anew = key === "usage_reports" && value === true && now.words < WORDS;
      if (value === undefined || (same(now.value ?? null, value) && !anew))
        return report(ref, "unchanged", now.revision);
      if (item.revision !== undefined && item.revision !== String(now.revision))
        return refused(ref, skipOf("changed_since", ref), now.revision);
      // Unsetting one is anyone's.  An own tool is set only to a file that
      // runs, its cost told before it takes effect, in a dry run's report too.
      const tool = key.startsWith("tools.") ? (key.slice(6) as OwnToolName) : undefined;
      const device = yield* thisDevice;
      const stands = standing.has(`${key}\0${value}`);
      const left = personSets(key, p, o.who, device, stands, now.value);
      if (left !== undefined)
        return refused(
          ref,
          skipOf(
            left,
            ref,
            {
              ...(left === "route_unconfirmed"
                ? { to: routeShown((value ?? shippedSettings["route"]) as RouteSetting) }
                : left === "limits_unconfirmed"
                  ? { site: "none", account: false }
                  : left === "reports_unconfirmed"
                    ? {
                        on: (now.value ?? usageReportsOnByDefault?.()) === true,
                        after: (value ?? usageReportsOnByDefault?.()) === true,
                      }
                    : left === "person_sets_tool" && tool !== undefined
                      ? personsTool(
                          tool,
                          String(value),
                          typeof now.value === "string",
                          yield* toolChoices(tool),
                          { stands, here: o.who.device === device },
                        )
                      : {}),
              command: commandLine(
                // Its command shows the text first.
                key === "terms"
                  ? ["arroxy", "terms"]
                  : // The person's own yes takes the core's word for the earlier
                    // route: its address stays here.
                    p["goBack"] === true
                    ? ["arroxy", "setting", "set", key, "--set", "goBack=true"]
                    : value === null
                      ? ["arroxy", "setting", "unset", key]
                      : ["arroxy", "setting", "set", key, ...valueFlags(commanded(value))],
              ),
            },
            ["patch", "value"],
          ),
          now.revision,
        );
      const line = isLineSetting(key) ? (value as Line | null) : null;
      if (line !== null) {
        const no = yield* unusable(ref, line.profile, ["patch", "value", "profile"], now.revision);
        // Off, it may keep a profile that is hidden, as a removal leaves it.
        if (no !== undefined && (line.on || no.skipped?.[0]?.code === "not_found")) return no;
      }
      if (tool !== undefined && typeof value === "string") {
        const why = fileProblems.has(`${key}\0${value}`)
          ? fileProblems.get(`${key}\0${value}`)
          : "missing";
        if (why !== undefined)
          return refused(
            ref,
            skipOf("not_a_tool_file", ref, { path: value, why }, ["patch", "value"]),
            now.revision,
          );
      }
      const noLanguage =
        key === "your_languages" && Array.isArray(value)
          ? value.find((l) => !isLanguage(String(l)))
          : undefined;
      if (noLanguage !== undefined)
        return refused(
          ref,
          skipOf("not_a_language", ref, { given: String(noLanguage) }, ["patch", "value"]),
          now.revision,
        );
      // The program would pass over one it can't read, and block nothing.
      if (
        (key === "torrents.blocked" &&
          value !== null &&
          !(value as Array<string>).every(isBlock)) ||
        (key === "torrents.told_address" && value !== null && isIP(String(value)) === 0)
      )
        return refused(ref, skipOf("not_settable", ref, {}, ["patch", "value"]), now.revision);
      // A button with no name, or one that asks nothing.
      if (
        key === "ready_questions" &&
        (value as ReadyQuestions | null)?.own?.some((q) => q.name === "" || q.ask === "") === true
      )
        return refused(ref, skipOf("not_settable", ref, {}, ["patch", "value"]), now.revision);
      const link = key === "route" && value !== null ? p["ifAnswers"] : undefined;
      // Kept already where the route now is one `use_proxy` set.
      const before = link === undefined ? undefined : yield* routeBefore;
      const through =
        typeof link === "string"
          ? addressOf(yield* routeOf(value as RouteSetting, link))
          : undefined;
      if (typeof link === "string") {
        const asked = o.proved?.get(JSON.stringify(value));
        // This computer's proxy went away since it was offered, or another
        // write changed the route while the site was asked, which stands.  An
        // `atomic` call learns it in its dry run, before it writes any part.
        if (through === undefined || (asked !== undefined && asked !== String(now.revision)))
          return refused(ref, skipOf("changed_since", ref), now.revision);
        if (asked === undefined && !o.dryRun)
          return refused(
            ref,
            skipOf(
              "no_answer_through",
              ref,
              { site: sites.of(link)?.site ?? hostOf(link) ?? link, address: through },
              ["patch", "ifAnswers"],
            ),
            now.revision,
          );
      }
      const cookiesWhy = key === "cookies_file" ? fileProblems.get(`${key}\0${value}`) : undefined;
      if (cookiesWhy !== undefined)
        return refused(
          ref,
          skipOf("no_file_at", ref, { path: value, why: cookiesWhy }, ["patch", "value"]),
          now.revision,
        );
      if (!o.dryRun) {
        yield* sql`
          INSERT INTO settings_values (key, value, at, revision, words, client)
          VALUES (${key}, ${JSON.stringify(value)}, ${o.at}, 1,
            ${key === "terms" ? TERMS : WORDS}, ${o.who.client})
          ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at,
            revision = revision + 1, words = excluded.words, client = excluded.client`;
        changes.push({ type: "setting", key });
        if (key === "route") {
          // Set by hand, it has no way back but its own record's.
          if (link === undefined)
            yield* sql`DELETE FROM settings_values WHERE key = ${ROUTE_BEFORE}`;
          else
            yield* sql`
              INSERT INTO settings_values (key, value, at, revision)
              VALUES (${ROUTE_BEFORE}, ${JSON.stringify(now.value ?? null)}, ${o.at}, 1)
              ON CONFLICT (key) DO NOTHING`;
        }
        if (key === "start_at_login") yield* recordAnswer("first_start_login", o.at, changes);
        // The queue's record shows each encoder's numbers and offers Restore for a changed row.
        if (key === "encoders") changes.push({ type: "queue", key: "" });
        if (isLineSetting(key)) changes.push(...(yield* offerChanged));
      }
      return report(ref, "changed", o.dryRun ? now.revision : now.revision + 1, {
        changed: [["value"]],
        ...(tool !== undefined && typeof value === "string"
          ? {
              // A dry run tells the cost; its way back comes with the write,
              // since nothing is set yet to go back from.
              notices: [
                o.dryRun
                  ? { ...ownToolNotice(tool, value, o.at), actions: [] }
                  : ownToolNotice(tool, value, o.at),
              ],
            }
          : {}),
        ...(link === undefined || o.dryRun
          ? {}
          : // Its Undo carries no earlier proxy, whose address may hold a password.
            {
              notices: [
                {
                  ...noticeOf(
                    "route_through",
                    {
                      address: through ?? "",
                      by: (value as RouteSetting)._tag === "system" ? "computer" : "app",
                    },
                    o.at,
                  ),
                  actions: [
                    actionOf(
                      "undo",
                      editCall([
                        {
                          ref,
                          revision: String(now.revision + 1),
                          patch:
                            before === undefined ? { goBack: true } : { value: now.value ?? null },
                        },
                      ]),
                    ),
                  ],
                },
              ],
            }),
      });
    });

  // The devices whose quick profiles change as `key` is removed or back: each
  // that picked it, and each that has those Arroxy ships.
  const quickChanged = (key: string) =>
    Effect.map(
      sql<{ id: string }>`SELECT id FROM settings_devices
        WHERE quick_profiles IS NULL
          OR EXISTS (SELECT 1 FROM json_each(quick_profiles) WHERE value = ${key})`,
      (rows) => rows.map((r): Change => ({ type: "device", key: r.id })),
    );

  // The quick profiles `keys`, then the removed ones the device has stored, as
  // far as there is room: a client sees none of those, so it can't send them
  // back, and each is there again once its profile is.
  const withRemoved = (keys: ReadonlyArray<string>, stored: string | number | null) =>
    Effect.gen(function* () {
      const was = stored === null ? [] : (JSON.parse(String(stored)) as ReadonlyArray<string>);
      const there = yield* notRemoved(was);
      const removed = was.filter((key) => !there.includes(key) && !keys.includes(key));
      return [...keys, ...removed].slice(0, QUICK_PROFILES);
    });

  const stampActive = (id: string, o: WriteOptions) => sql`
    UPDATE settings_devices SET active_at = ${o.at},
      active_device = ${o.who.device === "" ? null : o.who.device},
      active_client = ${o.who.client}
    WHERE id = ${id}`;

  // A device's preferences.  A removed profile can't be made active until
  // it is restored, which the refusal offers.
  const writeDevice = (item: Item, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const id = item.ref["id"] as string | undefined;
      if (id === undefined) return refused(item.ref, skipOf("not_built", item.ref, {}, ["ref"]));
      const ref = deviceRef(id);
      const row = yield* deviceRow(id);
      if (row === undefined) {
        const ids = yield* sql<{ id: string }>`SELECT id FROM settings_devices ORDER BY rowid`;
        return refused(
          ref,
          skipOf(
            "not_found",
            ref,
            {},
            undefined,
            ids.map((r) => deviceRef(r.id)),
          ),
        );
      }
      const p = item.patch;
      const active = p["activeProfile"];
      if (typeof active === "string" && active !== row.active_profile) {
        const no = yield* unusable(ref, active, ["patch", "activeProfile"], row.revision);
        if (no !== undefined) return no;
      }
      for (const [i, key] of ((p["quickProfiles"] ?? []) as ReadonlyArray<string>).entries()) {
        const no = yield* unusable(ref, key, ["patch", "quickProfiles", i], row.revision);
        if (no !== undefined) return no;
      }
      for (const pref of ["searchOn", "namesOn"]) {
        const on = p[pref];
        if (typeof on === "string" && !["", ...sites.searchKeys()].includes(on))
          return refused(ref, skipOf("not_found", ref, { key: on }, ["patch", pref]), row.revision);
      }
      const sets: Array<readonly [string, string | number | null]> = [];
      const changed: Array<Path> = [];
      for (const [f, column, how] of devicePrefs) {
        const v = p[f];
        if (v === undefined) continue;
        // "" is unset, as `deviceRow` reads it, and so is a list of no ids; no quick
        // profiles is a pick of its own.
        const empty =
          v === null ||
          v === "" ||
          (how === "ids" && withUnsaid(v as ReadonlyArray<string>, row[column]).length === 0);
        const stored = empty
          ? null
          : storedPref(
              how,
              f === "quickProfiles"
                ? yield* withRemoved(v as ReadonlyArray<string>, row[column])
                : how === "ids"
                  ? withUnsaid(v as ReadonlyArray<string>, row[column])
                  : v,
            );
        if (stored === row[column]) continue;
        sets.push([column, stored]);
        changed.push([f]);
      }
      // A picked profile ends the removal's notice, as its Dismiss does.
      const notice = removedId(row);
      const dismiss = p["dismiss"] as ReadonlyArray<string> | undefined;
      const dismissed = notice !== undefined && dismiss?.includes(notice) === true;
      // Dismissing the welcome ends the device's first start, and with it
      // the core's own.
      const welcomed = row.welcome === "open" && dismiss?.includes(WELCOME_ID) === true;
      const lineDismissed = row.language_dismissed === 0 && dismiss?.includes(LANGUAGE_ID) === true;
      const offerDismissed = dismiss?.includes(LINES_ID) === true && (yield* offerOpen);
      if (dismissed || welcomed || lineDismissed || offerDismissed) changed.push(["dismiss"]);
      const ends =
        dismissed || (notice !== undefined && changed.some((c) => c[0] === "activeProfile"));
      if (changed.length === 0) return report(ref, "unchanged", row.revision);
      if (item.revision !== undefined && item.revision !== String(row.revision))
        return refused(ref, skipOf("changed_since", ref), row.revision);
      if (!o.dryRun) {
        for (const [column, v] of sets)
          yield* sql`UPDATE settings_devices SET ${sql(column)} = ${v} WHERE id = ${id}`;
        if (changed.some((c) => c[0] === "activeProfile")) yield* stampActive(id, o);
        if (ends)
          yield* sql`UPDATE settings_devices SET removed_profile = NULL, removed_at = NULL
            WHERE id = ${id}`;
        if (lineDismissed)
          yield* sql`UPDATE settings_devices SET language_dismissed = 1 WHERE id = ${id}`;
        // One answer ends it on every device.
        if (offerDismissed) {
          changes.push(...(yield* offerChanged));
          yield* sql`UPDATE host_heartbeat SET lines_declined = 1`;
        }
        if (welcomed) {
          yield* sql`UPDATE settings_devices SET welcome = 'done' WHERE id = ${id}`;
          // The first device to finish ends the core's own first start, with
          // what Done showed of it; a later device's ends only its own.
          if (yield* coreFirstStart) {
            yield* sql`UPDATE host_heartbeat SET first_start = 2`;
            if (firstStartDone !== undefined) yield* firstStartDone();
            // The queue's record asks the core's questions no more.
            changes.push({ type: "queue", key: "" });
            // The steps of every other open `welcome` just lost the core's part.
            for (const other of yield* sql<{ id: string }>`
              SELECT id FROM settings_devices WHERE welcome = 'open' AND id != ${id}`)
              changes.push({ type: "device", key: other.id });
          }
        }
        yield* sql`UPDATE settings_devices SET revision = revision + 1 WHERE id = ${id}`;
        changes.push({ type: "device", key: id });
        const picked = sets.find(([column]) => column === "active_profile");
        if (picked !== undefined) {
          changes.push(...everyDefaults);
          // Each profile's record counts the devices that use it.
          for (const key of [row.active_profile, picked[1]])
            if (key !== null) changes.push({ type: "profile", key: String(key) });
        }
        // The queue's record tells of old Arroxy's look only while no other is picked.
        if (changed.some((c) => lookKeys.includes(String(c[0]))))
          changes.push({ type: "queue", key: "" });
      }
      return report(ref, "changed", o.dryRun ? row.revision : row.revision + 1, { changed });
    });

  // Removing a profile (ARCHITECTURE.md, Choices, profiles and settings,
  // "Removing a profile hides it from pickers") keeps its key taken and
  // moves each device whose profile it was to another in the same write,
  // with a notice on the report, counting them, and on each device's
  // record (`removedNotices`), until the profile is back, but on the one
  // whose window removed it; its Undo restores the profile and sets each
  // of those devices again at the revision the removal wrote, so a device
  // changed since is skipped.  A later Restore sets none.  Each line that
  // gave it, a site's or a kind of link's, is switched off in the same write
  // and keeps it by name, so its links go by the next line, with a notice
  // counting them; the Undo switches each on again, as it does each device.
  const removeProfile = (item: RemoveItem, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const key = item.ref["key"] as string;
      const ref = profileRef(key);
      const now = yield* profileNow(key);
      if (now === undefined)
        return refused(ref, skipOf("not_found", ref, {}, undefined, yield* nearestProfiles(key)));
      if (now.removed !== undefined) return report(ref, "unchanged", now.revision);
      if (item.revision !== undefined && item.revision !== String(now.revision))
        return refused(ref, skipOf("changed_since", ref), now.revision);
      const revision = now.revision + 1;
      const devices = yield* sql<{ id: string; revision: number }>`
        SELECT id, revision FROM settings_devices WHERE active_profile = ${key} ORDER BY rowid`;
      const remembered = yield* sql<SiteRow>`
        SELECT * FROM settings_sites WHERE profile = ${key} AND off = 0 ORDER BY site`;
      const lines = (yield* linesNow).filter(({ line }) => line.on && line.profile === key);
      // What a device whose profile this is moves to, so removing never
      // leaves one without: 1080p video, else the first the user hasn't
      // hidden, else 1080p video shown again.
      const kept = (yield* allProfiles).filter((p) => p.key !== key && p.removed === undefined);
      const successor =
        kept.find((p) => p.key === STARTING_PROFILE) ??
        kept[0] ??
        (yield* profileNow(STARTING_PROFILE))!;
      // The last profile shown stays, and is 1080p video when it is that one.
      if (successor.key === key) return refused(ref, skipOf("last_profile", ref), now.revision);
      // The report tells whoever pressed Remove in a window of that device.
      const sawIt = (id: string) => id === o.who.device && isPersonsClient(o.who.client);
      if (!o.dryRun) {
        // Its record counts the devices that use it, too.
        if (successor.removed !== undefined || devices.length > 0)
          changes.push({ type: "profile", key: successor.key });
        if (successor.removed !== undefined)
          yield* profileRow(successor, { removed: null, revision: successor.revision + 1 });
        yield* profileRow(now, { removed: o.at, revision });
        for (const d of devices) {
          yield* sql`UPDATE settings_devices SET active_profile = ${successor.key},
            removed_profile = ${sawIt(d.id) ? null : key}, removed_at = ${sawIt(d.id) ? null : o.at},
            revision = revision + 1 WHERE id = ${d.id}`;
          yield* stampActive(d.id, o);
          changes.push({ type: "device", key: d.id });
        }
        changes.push(...everyDefaults, ...(yield* quickChanged(key)));
        for (const s of remembered) {
          yield* setSite(s.site, key, true);
          changes.push({ type: "site", key: s.site });
        }
        for (const l of lines) {
          yield* sql`INSERT INTO settings_values (key, value, at, revision)
            VALUES (${l.key}, ${JSON.stringify({ ...l.line, on: false })}, ${o.at}, 1)
            ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at,
              revision = revision + 1`;
          changes.push({ type: "setting", key: l.key });
        }
        changes.push({ type: "profile", key });
      }
      // Placed where it stands, it keeps its order key.
      const undo = actionOf(
        "undo",
        editCall([
          { ref, patch: { restore: true, place: { after: key } }, revision: String(revision) },
          ...devices.map((d) => ({
            ref: deviceRef(d.id),
            patch: { activeProfile: key },
            revision: String(d.revision + 1),
          })),
          ...remembered.map((s) => ({
            ref: siteRef(s.site),
            patch: { profile: key },
            revision: String(s.revision + 1),
          })),
          ...lines.map((l) => ({
            ref: settingRef(l.key),
            patch: { value: l.set ? l.line : null },
            revision: String(l.revision + 1),
          })),
        ]),
      );
      const cleared = { _tag: "device", where: { ids: devices.map((d) => d.id) } };
      const forgot = { _tag: "site", where: { ids: remembered.map((s) => s.site) } };
      return report(ref, "hidden", o.dryRun ? now.revision : revision, {
        changed: [["state"]],
        notices: [
          ...(devices.length === 0
            ? []
            : [
                noticeOf(
                  "profile_removed_active",
                  { count: devices.length, of: cleared, profile: successor.key },
                  o.at,
                  { count: devices.length, of: cleared, profile: label(successor) },
                ),
              ]),
          ...(remembered.length === 0
            ? []
            : [
                noticeOf("profile_removed_sites", { count: remembered.length, of: forgot }, o.at, {
                  count: remembered.length,
                  of: forgot,
                }),
              ]),
          ...(lines.length === 0
            ? []
            : [
                noticeOf(
                  "profile_removed_lines",
                  { count: lines.length, lines: lines.map((l) => l.key) },
                  o.at,
                ),
              ]),
        ],
        actions: [undo],
      });
    });

  const groupRow = (g: GroupNow, p: Partial<Omit<GroupRow, "key">> = {}) => {
    const r = {
      name: g.name ?? null,
      ord: g.order,
      managed_by: g.managedBy ?? null,
      revision: g.revision,
      ...p,
    };
    return sql`
      INSERT INTO settings_groups (key, name, ord, managed_by, revision)
      VALUES (${g.key}, ${r.name}, ${r.ord}, ${r.managed_by}, ${r.revision})
      ON CONFLICT (key) DO UPDATE SET name = excluded.name, ord = excluded.ord,
        managed_by = excluded.managed_by, revision = excluded.revision`;
  };
  // The name a group made with none gets: the first of "New group", "New
  // group 2", … no other group shows.
  const freeName = (others: ReadonlyArray<GroupNow>) => {
    const taken = new Set(others.map((g) => nameKey(shownName(g))));
    for (let n = 1; ; n++) {
      const name =
        n === 1 ? suggestions.new_group.message : english(suggestions.new_group_n, { n });
      if (!taken.has(nameKey(name))) return name;
    }
  };

  // A profile group item: create (under a key of its own or a generated
  // one, named by the core when the patch names none), rename, or place.
  // A name another group shows, case and the spaces around it aside, is
  // refused, a starting group's own name when unsetting one included.
  const writeGroup = (item: Item, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const p = item.patch;
      const given = item.ref["key"] as string | undefined;
      const creating = given === undefined || p["new"] === true;
      const key = given ?? randomId("g");
      const ref = groupRef(key);
      const all = yield* allGroups;
      const now = all.find((g) => g.key === key);
      if (creating && now !== undefined) return refused(ref, skipOf("exists", ref), now.revision);
      if (now === undefined && !creating)
        return refused(ref, skipOf("not_found", ref, {}, undefined, nearestGroupsIn(all, key)));
      const rev = now?.revision;
      if (p["adopt"] !== undefined)
        return refused(ref, skipOf("not_built", ref, {}, ["patch", "adopt"]), rev);
      if (p["name"] === null && now?.starting === undefined)
        return refused(ref, skipOf("not_settable", ref, {}, ["patch", "name"]), rev);
      const before: GroupNow = now ?? { key, order: "", revision: 0 };
      let order = before.order;
      let respaced: ReadonlyArray<readonly [GroupNow, string]> = [];
      // A new group goes last, unless the item places it.
      if (creating || p["place"] !== undefined) {
        const r = placeIn(key, creating ? undefined : before.order, p["place"], all);
        if (!("ord" in r)) {
          const missing = "missing" in r ? r.missing : r.removed.key;
          return refused(
            ref,
            skipOf(
              "not_found",
              ref,
              { key: missing },
              ["patch", "place"],
              nearestGroupsIn(all, missing),
              groupRef(missing),
            ),
            rev,
          );
        }
        order = r.ord;
        respaced = r.respaced;
      }
      const others = all.filter((g) => g.key !== key);
      const asked = p["name"] as string | null | undefined;
      const name =
        asked === undefined
          ? creating
            ? freeName(others)
            : before.name
          : asked === null
            ? undefined
            : asked.trim();
      const changed: Array<Path> = [];
      if (!creating && name !== before.name) changed.push(["name"]);
      if (!creating && order !== before.order) changed.push(["order"]);
      if (!creating && changed.length === 0) return report(ref, "unchanged", before.revision);
      if (creating || name !== before.name) {
        const shown = name ?? (before.starting === undefined ? key : groupName(before.starting));
        const taken = others.find((g) => nameKey(shownName(g)) === nameKey(shown));
        if (taken !== undefined)
          return refused(
            ref,
            skipOf("group_name_taken", ref, { name: shownName(taken) }, ["patch", "name"]),
            rev,
          );
      }
      if (!creating && item.revision !== undefined && item.revision !== String(before.revision))
        return refused(ref, skipOf("changed_since", ref), before.revision);
      const revision = before.revision + 1;
      if (!o.dryRun) {
        yield* groupRow(before, { name: name ?? null, ord: order, revision });
        changes.push({ type: "profile_group", key });
        for (const [g, ord] of respaced) {
          yield* groupRow(g, { ord });
          changes.push({ type: "profile_group", key: g.key });
        }
      }
      return report(ref, creating ? "created" : "changed", o.dryRun ? before.revision : revision, {
        ...(creating ? { created: ref } : {}),
        changed,
      });
    });

  // Removing a profile group (ARCHITECTURE.md, Choices, profiles and
  // settings, "Profile groups"): a user's own only, which goes, its key
  // free again; its profiles go back to the groups they start in, each
  // profile's revision bumped, in the same write.  Its Undo makes the group
  // again under the same key and name, last, then places it where it stood,
  // and puts each of those profiles back at the revision the removal gave
  // it, so one changed since stays where it is.  Each is its own item: the
  // group comes back last when the one it stood after is gone, and nothing
  // comes back while another group shows its name.
  const removeGroup = (item: RemoveItem, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const key = item.ref["key"] as string;
      const ref = groupRef(key);
      const all = yield* allGroups;
      const i = all.findIndex((g) => g.key === key);
      const now = all[i];
      if (now === undefined)
        return refused(ref, skipOf("not_found", ref, {}, undefined, nearestGroupsIn(all, key)));
      if (now.starting !== undefined)
        return refused(ref, skipOf("starting_group_kept", ref), now.revision);
      if (item.revision !== undefined && item.revision !== String(now.revision))
        return refused(ref, skipOf("changed_since", ref), now.revision);
      const members = (yield* allProfiles).filter((p) => p.group === key);
      if (!o.dryRun) {
        yield* sql`DELETE FROM settings_groups WHERE key = ${key}`;
        for (const m of members) {
          yield* profileRow(m, { grp: null, revision: m.revision + 1 });
          changes.push({ type: "profile", key: m.key });
        }
        changes.push({ type: "profile_group", key });
      }
      const before = all[i - 1];
      const undo = actionOf(
        "undo",
        editCall([
          { ref, patch: { new: true, ...(now.name === undefined ? {} : { name: now.name }) } },
          { ref, patch: { place: before === undefined ? "first" : { after: before.key } } },
          ...members.map((m) => ({
            ref: profileRef(m.key),
            patch: { group: key },
            revision: String(m.revision + 1),
          })),
        ]),
      );
      return {
        ref,
        outcome: "removed",
        changed: [],
        skipped: [],
        reach: noReach,
        notices: [],
        actions: [undo],
      } satisfies Report;
    });

  // What Settings refuses whole, as the schema would: `inherit` where no
  // built-in value gives way, a new profile or group key in the built-ins'
  // pattern, a new profile of the user's with no name, a shortcut `own`
  // device's OS refuses, and a proxy address no request can go out on.
  const problemsOf = (items: ReadonlyArray<Item>, own: string): Array<Problem> =>
    items.flatMap((item, i) => {
      const at = item.at ?? ["batch", i];
      if (item.ref["_tag"] === "setting") {
        const language = item.ref["key"] === "title_language" ? item.patch["value"] : undefined;
        if (typeof language === "string" && !youtubeLanguages.includes(language))
          return [
            {
              path: [...at, "patch", "value"],
              ...said("invalid"),
              allowed: [...youtubeLanguages],
            },
          ];
        const value = item.patch["value"] as Route | null | undefined;
        const read =
          item.ref["key"] !== "route" || value?._tag !== "proxy"
            ? undefined
            : readProxyAddress(value.url);
        return read?._tag !== "unusable"
          ? []
          : [
              {
                path: [...at, "patch", "value", "url"],
                code: "route_address",
                params: { why: read.why },
                message: english(problemCodes.route_address, { why: read.why }),
              },
            ];
      }
      if (item.ref["_tag"] === "device") {
        if (item.ref["id"] !== own) return [];
        const hotkey = item.patch["hotkey"] as Hotkey | null | undefined;
        const why = hotkey == null ? undefined : hotkeyRefusal(hotkey, os);
        return why === undefined
          ? []
          : [
              {
                path: [...at, "patch", "hotkey"],
                code: "hotkey_os_keys",
                params: { why },
                message: english(problemCodes.hotkey_os_keys, { why }),
              },
            ];
      }
      if (item.ref["_tag"] === "profile_group") {
        const key = item.ref["key"] as string | undefined;
        return key !== undefined &&
          isBuiltInKey(key) &&
          !startingGroups.has(key) &&
          item.patch["new"] === true
          ? [
              {
                path: [...at, "ref", "key"],
                ...said("built_in_group_key", { prefix: BUILT_IN_PREFIX }),
              },
            ]
          : [];
      }
      if (item.ref["_tag"] !== "profile") return [];
      const key = item.ref["key"] as string | undefined;
      const out: Array<Problem> = [];
      if (
        key !== undefined &&
        isBuiltInKey(key) &&
        !builtIns.has(key) &&
        item.patch["new"] === true
      )
        out.push({
          path: [...at, "ref", "key"],
          ...said("built_in_profile_key", { prefix: BUILT_IN_PREFIX }),
        });
      const builtIn = key === undefined ? undefined : builtIns.get(key);
      for (const k of badInherit(builtIn, item.patch["choices"]))
        out.push({
          path: [...at, "patch", "choices", k],
          ...said("inherit_needs_built_in_value"),
        });
      return out;
    });

  // Move up and Move down on every profile and group, as a key of what
  // each would place it beside.
  const moves = Effect.gen(function* () {
    const keyOf = (m: ReadonlyMap<string, { readonly up?: string; readonly down?: string }>) =>
      new Map([...m].map(([k, n]) => [k, `${n.up ?? ""}\0${n.down ?? ""}`]));
    return {
      profile: keyOf(yield* profileNeighbours),
      profile_group: keyOf(neighbours(yield* allGroups)),
    } as const;
  });
  // One batch in one transaction, items in order, each seeing the ones
  // before it; an atomic batch with an item read at a stale revision is
  // rolled back and refused whole.  Events go out once it commits, or, inside
  // another owner's transaction, once that one does: told sooner, a window
  // reads the values before and hears nothing more.  A
  // profile's or group's record offers Move up and Move down beside its
  // neighbours, so a batch that moves, adds, hides or regroups one tells of
  // each other whose neighbours it changed.
  const runBatch = <I extends { readonly ref: Obj }>(
    items: ReadonlyArray<I>,
    one: (item: I, o: WriteOptions, changes: Array<Change>) => Effect.Effect<Report, unknown>,
    o: WriteOptions,
  ): Effect.Effect<Written, unknown> => {
    const changes: Array<Change> = [];
    const ordering = items.some((i) =>
      ["profile", "profile_group"].includes(String(i.ref["_tag"])),
    );
    return Effect.gen(function* () {
      const was = ordering ? yield* moves : undefined;
      const results: Array<Report> = [];
      for (const item of items) results.push(yield* one(item, o, changes));
      const stale = results.filter((r) => r.skipped.some((s) => s["code"] === "changed_since"));
      if (o.atomic === true && stale.length > 0)
        return yield* Effect.fail(
          new Stale(stale.map((r) => ({ ref: r.ref, revision: r.revision ?? "0" }))),
        );
      if (was !== undefined && !o.dryRun) {
        const is = yield* moves;
        for (const type of ["profile", "profile_group"] as const)
          for (const [key, n] of is[type])
            if (was[type].get(key) !== n && !changes.some((c) => c.type === type && c.key === key))
              changes.push({ type, key });
      }
      return { _tag: "done", results } as const;
    }).pipe(
      sql.withTransaction,
      Effect.tap(() => sql.afterCommit(Effect.asVoid(hub.publishAll(changes)))),
      // A site's own key, once saved, ends the shared key's spent allowances.
      Effect.tap(() =>
        Effect.forEach(
          changes,
          (c) =>
            c.type === "setting" && c.key.startsWith("site_key.") && siteKeyChanged !== undefined
              ? siteKeyChanged(c.key.slice("site_key.".length))
              : c.type === "setting" && c.key === "other_sites"
                ? otherSitesChanged
                : Effect.void,
          { discard: true },
        ),
      ),
      Effect.catchIf(
        (e): e is Stale => e instanceof Stale,
        (e) => Effect.succeed({ _tag: "stale", changed: e.changed } as const),
      ),
      // A saved key's allowances end with it, never cut off between.
      Effect.uninterruptible,
    );
  };

  const notBuiltRef = (ref: Obj) => refused(ref, skipOf("not_built", ref, {}, ["ref"]));
  const writeOne = (item: Item, o: WriteOptions, changes: Array<Change>, looked: LookedAt) => {
    if ("where" in item.ref) return Effect.succeed(notBuiltRef(item.ref));
    switch (item.ref["_tag"]) {
      case "profile":
        return writeProfile(item, o, changes);
      case "profile_group":
        return writeGroup(item, o, changes);
      case "defaults":
        return writeDefaults(item, o, changes);
      case "setting":
        return writeSetting(item, o, changes, looked);
      case "device":
        return writeDevice(item, o, changes);
      case "site":
        return writeSite(item, o, changes);
      default:
        return Effect.succeed(notBuiltRef(item.ref));
    }
  };

  // ---- Records, as `get` and `find` return them.

  // A layer never written reads as version 0, Arroxy's shipped state.
  const versionOf = (v: { seq: number; at: number } | undefined) => ({
    seq: v?.seq ?? 0,
    at: rfc3339(v?.at ?? 0),
  });

  // Make this your default on a profile's record: one action per row the
  // profile gives (its own or a built-in's) that your defaults don't hold
  // already, then one for all rows when there are two or more.  Each is one
  // item on your defaults, which take the values from the profile as the core
  // writes it, and the profile unsets them in the same write; the report's
  // Undo gives both back, or neither.  No marker is needed, profiles being
  // versioned.  Where a library type's defaults read another value for the
  // choice, unsetting it in the profile would change what that type reads, so
  // the profile keeps its value (`stays`) and only your defaults take it, as it
  // does a subtitle choice that would turn subtitles on or off by leaving
  // (planner.ts, `subtitlesHeld`).
  // Every choice's key, which a row's own Make this your default leaves out
  // but its own.
  const choiceKeys = Object.keys(choiceMessages);
  // The rows Make this your default moves from a profile to your defaults,
  // as things stand now: each value it gives (its own or a built-in's) that
  // your defaults don't hold.
  const defaultRows = (now: ProfileNow, user: Obj) =>
    Effect.gen(function* () {
      const defaults = yield* choicesNow(defaultsLayerKey());
      const values = resolveProfile(now.builtIn, user).values;
      const { types } = yield* layers(null, yield* currentPin);
      const typed = Object.values(types);
      // An `ask` is never a row, nor is the library type, which decides which
      // library type's defaults every other choice reads.
      const rows = Object.entries(values)
        .filter(
          ([k, v]) =>
            v !== "ask" && k !== "libraryType" && !same(defaults[k], v) && !offChoice(off(), k, v),
        )
        .map(([k, v]) => ({
          choice: k,
          layer: "profile",
          before:
            defaults[k] === undefined
              ? ({ source: "automatic" } as Obj)
              : ({ value: defaults[k], source: "set" } as Obj),
          after: v,
          // The profile's own value gives way to `inherit` where a built-in
          // has one under it, else it is unset.
          unset: now.builtIn !== undefined && k in now.builtIn.values ? "inherit" : null,
          stays: typesDiffer(typed, k, v) ? ("type_defaults" as const) : undefined,
        }));
      const held = subtitlesHeld(
        { defaults, types, profile: { values, builtIn: new Set() } },
        rows,
      );
      return rows.map((x) => (held.has(x.choice) ? { ...x, stays: "subtitles" as const } : x));
    });
  const makeDefaultActions = (ref: Obj, _revision: string, now: ProfileNow, user: Obj) =>
    Effect.gen(function* () {
      const rows = yield* defaultRows(now, user);
      const defaultsRevision = String((yield* layerRow(defaultsLayerKey()))?.revision ?? 0);
      const shown = (x: (typeof rows)[number]) => ({
        choice: x.choice,
        before: x.before,
        after: x.after,
        ...(x.stays === undefined ? {} : { stays: x.stays }),
      });
      // Judged again when the core writes it (`writeDefaults`), so a
      // library type's defaults set meanwhile keep the profile's value.  A
      // row's own action leaves out every other choice.
      const call = (of: typeof rows, own: boolean) => {
        const taken = new Set(of.map((x) => x.choice));
        const omit = own ? choiceKeys.filter((k) => !taken.has(k) && !offChoice(off(), k)) : [];
        return editCall(
          [
            {
              ref: defaultsRef(),
              patch: {
                copyOf: { profile: ref["key"], ...(omit.length === 0 ? {} : { omit }) },
              },
              revision: defaultsRevision,
            },
          ],
          true,
        );
      };
      const act = (of: typeof rows, params: Obj) => ({
        ...actionOf("make_default", call(of, params["choice"] !== undefined)),
        params,
        changes: of.map(shown),
      });
      return [
        ...rows.map((x) => act([x], { choice: x.choice })),
        ...(rows.length > 1 ? [act(rows, {})] : []),
      ];
    });

  // Move up and Move down on a record, where it has a neighbour that way:
  // a `place` beside that neighbour, at the record's revision.
  const moveActions = (
    ref: Obj,
    revision: string,
    n: { readonly up?: string; readonly down?: string } | undefined,
  ) => [
    ...(n?.up === undefined
      ? []
      : [actionOf("move_up", editCall([{ ref, patch: { place: { before: n.up } }, revision }]))]),
    ...(n?.down === undefined
      ? []
      : [
          actionOf("move_down", editCall([{ ref, patch: { place: { after: n.down } }, revision }])),
        ]),
  ];

  // A profile's record; `adds` is how many adds name it, which Tasks counts.
  const profileRecord = (key: string, adds = 0) =>
    Effect.gen(function* () {
      const now = yield* profileNow(key);
      if (now === undefined) return undefined;
      const groups = yield* allGroups;
      const group = groupIn(now, groups);
      const latest = yield* latestVersion(profileLayerKey(key));
      const user = latest?.choices ?? {};
      const resolved = resolveProfile(now.builtIn, user);
      const gaveWay = Object.keys(user).filter((k) => user[k] === "inherit");
      const shown = now.icon ?? now.builtIn?.icon;
      const devices = yield* sql<{ n: number }>`
        SELECT count(*) AS n FROM settings_devices WHERE active_profile = ${key}`;
      const ref = profileRef(key);
      const revision = String(now.revision);
      const modified =
        now.builtIn !== undefined &&
        (Object.keys(user).length > 0 || now.name !== undefined || now.icon !== undefined);
      const acts: Array<Obj> =
        now.removed !== undefined
          ? [restoreAction(now)]
          : [actionOf("remove", { _tag: "remove", batch: [{ ref, revision }] })];
      if (modified)
        acts.push(actionOf("reset_profile", editCall([{ ref, patch: { reset: true }, revision }])));
      acts.push(...moveActions(ref, revision, (yield* profileNeighbours).get(key)));
      if (now.removed === undefined)
        acts.push(...(yield* makeDefaultActions(ref, revision, now, user)));
      // Duplicate: placed after it, named by a slot the client words.
      if (now.removed === undefined) {
        const name = english(suggestions.profile_copy, { profile: label(now) });
        acts.push({
          ...actionOf(
            "duplicate_profile",
            editCall([
              {
                ref: { _tag: "profile" },
                patch: { copyOf: { profile: key }, name, place: { after: key } },
              },
            ]),
          ),
          slots: [
            {
              at: ["batch", 0, "patch", "name"],
              need: "name",
              suggested: {
                code: "profile_copy",
                params: { profile: key },
                message: name,
              },
            },
          ],
        });
      }
      return {
        _tag: "profile",
        ref,
        revision,
        message: label(now),
        notices: [],
        actions: acts,
        spec: {
          ...(now.name === undefined ? {} : { name: now.name }),
          ...(now.icon === undefined ? {} : { icon: now.icon }),
          ...(Object.keys(user).length === 0 ? {} : { choices: user }),
          ...(group === startingGroupOf(now) ? {} : { group }),
        },
        ...(now.managedBy === undefined ? {} : { managedBy: now.managedBy }),
        state: now.removed === undefined ? "active" : "removed",
        ...(now.builtIn === undefined ? {} : { builtIn: now.builtIn.code }),
        modified,
        ...(shown === undefined ? {} : { icon: shown }),
        layer: Object.fromEntries([
          ...Object.entries(resolved.values).map(([k, value]) => [
            k,
            { value, source: resolved.builtIn.has(k) ? "built_in" : "set" },
          ]),
          ...gaveWay.map((k) => [k, { value: "inherit", source: "set" }]),
        ]),
        order: now.order,
        group,
        version: versionOf(latest),
        followers: {
          adds: { count: adds, of: { _tag: "add", where: { profile: [key] } } },
          devices: {
            count: devices[0]?.n ?? 0,
            of: { _tag: "device", where: { profile: [key] } },
          },
        },
      };
    });

  // The profiles a `where` names, in the one global order, each with its
  // place there, `[order, key]`; removed ones only when its `state` asks
  // for them.
  const profilePlaces = (
    where: {
      readonly ids?: ReadonlyArray<string>;
      readonly text?: string;
      readonly state?: ReadonlyArray<string>;
      readonly builtIn?: boolean;
      readonly group?: ReadonlyArray<string>;
      readonly managedBy?: ReadonlyArray<string>;
    } = {},
  ) =>
    Effect.gen(function* () {
      const groups = yield* allGroups;
      return (yield* allProfiles)
        .filter((p) => {
          const shown = label(p);
          const text = where.text?.toLowerCase();
          return (
            (where.ids === undefined || where.ids.includes(p.key)) &&
            (where.state ?? ["active"]).includes(p.removed === undefined ? "active" : "removed") &&
            (where.builtIn === undefined || where.builtIn === (p.builtIn !== undefined)) &&
            (where.group === undefined || where.group.includes(groupIn(p, groups))) &&
            (where.managedBy === undefined ||
              (p.managedBy !== undefined && where.managedBy.includes(p.managedBy))) &&
            (text === undefined || [p.key, shown].some((s) => s.toLowerCase().includes(text)))
          );
        })
        .map((p) => ({ key: p.key, at: [p.order, p.key] as const }));
    });

  // A profile group's record: Move up and Move down among the groups, and
  // a user's own group's Remove, which a starting group never offers.
  const groupRecord = (key: string) =>
    Effect.gen(function* () {
      const all = yield* allGroups;
      const now = all.find((g) => g.key === key);
      if (now === undefined) return undefined;
      const ref = groupRef(key);
      const revision = String(now.revision);
      return {
        _tag: "profile_group",
        ref,
        revision,
        message: shownName(now),
        notices: [],
        actions: [
          ...moveActions(ref, revision, neighbours(all).get(key)),
          ...(now.starting === undefined
            ? [actionOf("remove", { _tag: "remove", batch: [{ ref, revision }] })]
            : []),
        ],
        spec: now.name === undefined ? {} : { name: now.name },
        ...(now.managedBy === undefined ? {} : { managedBy: now.managedBy }),
        ...(now.starting === undefined ? {} : { starting: now.starting.code }),
        order: now.order,
      };
    });
  // The groups a `where` names, in the groups' order, each with its place
  // there, `[order, key]`.
  const groupPlaces = (
    where: {
      readonly ids?: ReadonlyArray<string>;
      readonly text?: string;
      readonly managedBy?: ReadonlyArray<string>;
    } = {},
  ) =>
    Effect.map(allGroups, (all) =>
      all
        .filter((g) => {
          const text = where.text?.toLowerCase();
          return (
            (where.ids === undefined || where.ids.includes(g.key)) &&
            (where.managedBy === undefined ||
              (g.managedBy !== undefined && where.managedBy.includes(g.managedBy))) &&
            (text === undefined ||
              [g.key, shownName(g)].some((x) => x.toLowerCase().includes(text)))
          );
        })
        .map((g) => ({ key: g.key, at: [g.order, g.key] as const })),
    );
  const profileKeys = (where: Parameters<typeof profilePlaces>[0] = {}) =>
    Effect.map(profilePlaces(where), (ps) => ps.map((p) => p.key));

  // What each shown profile sets, a built-in's own values included.
  const shownProfilesSet = Effect.gen(function* () {
    const latest = new Map(
      (yield* sql<{ layer: string; choices: string }>`
        SELECT layer, choices FROM settings_versions WHERE seq IN (
          SELECT max(seq) FROM settings_versions
          WHERE layer >= 'profile:' AND layer < 'profile;' GROUP BY layer)`).map((v) => [
        v.layer,
        parse(v.choices),
      ]),
    );
    return (yield* allProfiles)
      .filter((p) => p.removed === undefined)
      .map((p) => ({
        profile: p.key,
        values: resolveProfile(p.builtIn, latest.get(profileLayerKey(p.key)) ?? {}).values,
      }));
  });

  // The user's defaults: global without `libraryType`, else that type's.
  // `device`: the session's, whose profile's rows over these defaults' the
  // record names: a profile sits above your defaults and every library
  // type's (ARCHITECTURE.md, Choices, profiles and settings, "Each of six
  // layers").  It reads the device's active profile and every shown
  // profile's choices, so whatever changes those announces `everyDefaults`.
  // `sets`: what the shown profiles set, which a reader of many records
  // reads once (`Effect.cached`).
  const defaultsRecord = (libraryType?: string, device?: string, sets = shownProfilesSet) =>
    Effect.gen(function* () {
      const key = defaultsLayerKey(libraryType);
      const row = yield* layerRow(key);
      const latest = yield* latestVersion(key);
      const choices = latest?.choices ?? {};
      const overridden: Array<{ choice: string; profile: string; value: unknown }> = [];
      if (device !== undefined) {
        const profile = yield* activeProfile(device);
        const set = resolveProfile(
          builtIns.get(profile),
          (yield* latestVersion(profileLayerKey(profile)))?.choices ?? {},
        ).values;
        for (const choice of Object.keys(choices))
          if (choice in set && set[choice] !== "inherit")
            overridden.push({ choice, profile, value: set[choice] });
      }
      const rows = Object.keys(choices);
      const setBy =
        rows.length === 0
          ? []
          : (yield* sets).flatMap(({ profile, values }) =>
              rows.flatMap((choice) =>
                choice in values ? [{ choice, profile, value: values[choice] }] : [],
              ),
            );
      return {
        _tag: "defaults",
        ref: defaultsRef(libraryType),
        revision: String(row?.revision ?? 0),
        message:
          libraryType === undefined
            ? "Your defaults"
            : `Your defaults for the library type ${phraseFor(LibraryType.strict, libraryType) ?? libraryType}`,
        notices: [],
        actions: [],
        spec: Object.keys(choices).length === 0 ? {} : { choices },
        ...(row?.managed_by == null ? {} : { managedBy: row.managed_by }),
        version: versionOf(latest),
        ...(overridden.length === 0 ? {} : { overridden }),
        ...(setBy.length === 0 ? {} : { setBy }),
      };
    });

  const settingRecord = (key: SettingKey) =>
    Effect.gen(function* () {
      const now = yield* read(key);
      const more = yield* offered(key, now.revision);
      const ships = yield* startsAs(key);
      const computer = key === "route" ? computerShown(yield* computerProxy) : undefined;
      return {
        _tag: "setting",
        ref: settingRef(key),
        revision: String(now.revision),
        message: settingKeyMessages[key],
        notices: [],
        actions: [
          // A value the user set has its way back to what Arroxy ships.
          ...(now.value === undefined
            ? []
            : [
                actionOf(
                  "unset",
                  editCall([
                    {
                      ref: settingRef(key),
                      revision: String(now.revision),
                      patch: { value: null },
                    },
                  ]),
                ),
              ]),
          ...more.actions,
        ],
        // A site's own key is a secret: the record says only whether it is set.
        spec:
          now.value === undefined || key.startsWith("site_key.")
            ? {}
            : { value: key === "pinned_choices" ? knownPins(now.value) : now.value },
        ...(ships === undefined || notBuilt(key) ? {} : { shipped: ships }),
        // Usage reports that ship off wait for the user's answer.
        ...(notBuilt(key)
          ? {}
          : key === "usage_reports"
            ? now.value === undefined && ships !== true
              ? { unset: "unanswered" }
              : {}
            : unsetMeaningOf(key) === undefined
              ? {}
              : { unset: unsetMeaningOf(key) }),
        ...(automaticSlots[key] === undefined || notBuilt(key)
          ? {}
          : { automatic: automaticSlots[key] }),
        userSet: now.value !== undefined,
        ...(notBuilt(key) ? { notBuilt: true } : {}),
        ...(key === "start_at_login" && loginUnsupported !== undefined
          ? { unsupported: loginUnsupported }
          : {}),
        ...(key === "app_menu_entry" && appMenuUnsupported !== undefined
          ? { unsupported: appMenuUnsupported }
          : {}),
        ...(computer === undefined ? {} : { computer }),
        ...(more.pending ? { pending: true } : {}),
        ...(key === "sign_in_mode" ? { values: GlobalSignInMode.strict.literals } : {}),
        ...(key === "title_language" ? { values: youtubeLanguages } : {}),
        // Those that are there as it is read: nobody tells of one that comes or goes.
        ...(key === "torrents.connection" && !notBuilt(key)
          ? {
              values: [
                { _tag: "any_connection" },
                // One whose name the program can't be given isn't offered.
                ...connections()
                  .map((name) => ({ _tag: "one_connection", name }))
                  .filter(isConnection),
              ],
            }
          : {}),
      };
    });

  // The notice a removal of its active profile left on a device: its id,
  // and as the record shows it, with its Dismiss and, while the profile is
  // still removed, its Restore, which also makes it the device's again.
  const removedId = (d: DeviceRow) =>
    d.removed_at === null ? undefined : `device_profile_removed:${d.removed_at}`;
  const removedNotices = (d: DeviceRow) =>
    Effect.gen(function* () {
      const id = removedId(d);
      if (id === undefined || d.removed_profile === null || d.removed_at === null) return [];
      const key = d.removed_profile;
      const prof = yield* profileNow(key);
      const name = prof === undefined ? key : label(prof);
      const nowKey = d.active_profile ?? STARTING_PROFILE;
      const nowProf = yield* profileNow(nowKey);
      const device = { ref: deviceRef(d.id), revision: String(d.revision) };
      return [
        {
          ...noticeOf("device_profile_removed", { profile: key, now: nowKey }, d.removed_at, {
            profile: name,
            now: nowProf === undefined ? nowKey : label(nowProf),
          }),
          id,
          actions: [
            actionOf("dismiss", editCall([{ ...device, patch: { dismiss: [id] } }])),
            ...(prof?.removed === undefined
              ? []
              : [
                  actionOf(
                    "restore_profile",
                    editCall([restoreItem(prof), { ...device, patch: { activeProfile: key } }]),
                  ),
                ]),
          ],
        },
      ];
    });

  // Whether the core's own first start is open (first-start.ts).
  const coreFirstStart = Effect.map(
    sql<{ first_start: number }>`SELECT first_start FROM host_heartbeat`,
    (rows) => rows[0]?.first_start === 1,
  );
  // What first start depends on (first-start.ts): Host's part, with none,
  // as in tests of settings alone, read as a fresh install with nothing to
  // import or ask, and the answers this module records.
  const firstStartNow = Effect.gen(function* () {
    const [row] = yield* sql<{
      first_start: number;
      first_start_folder: number | null;
      first_start_login: number | null;
    }>`SELECT first_start, first_start_folder, first_start_login FROM host_heartbeat`;
    const hosts =
      firstStartFacts === undefined
        ? {
            importState: "not_asked" as const,
            brought: false,
            unticked: [],
            reportsAsk: false,
            termsAsk: false,
          }
        : yield* firstStartFacts();
    const facts: FirstStartFacts = {
      ...hosts,
      coreOpen: row?.first_start === 1,
      loginLeftOut:
        loginUnknown === true ||
        (loginUnsupported !== undefined && loginUnsupported !== "not_moved"),
      answered: {
        ...(row?.first_start_folder == null ? {} : { folder: row.first_start_folder }),
        ...(row?.first_start_login == null ? {} : { login: row.first_start_login }),
      },
    };
    return facts;
  });
  // A client answered one of the core's first-start questions at `at`: the
  // first answer is kept, and the queue's record, which asks them, told.
  const recordAnswer = (
    column: "first_start_folder" | "first_start_login",
    at: Micros,
    changes: Array<Change>,
  ) =>
    Effect.gen(function* () {
      const rows = yield* sql`UPDATE host_heartbeat SET ${sql(column)} = ${at}
        WHERE ${sql(column)} IS NULL RETURNING one`;
      if (rows.length > 0) changes.push({ type: "queue", key: "" });
    });
  // The `welcome` notice while the device's first start stands: its steps
  // and the core's questions it asks, which move with the import's answer
  // and the reports question, and its Dismiss, which needs no revision: it
  // reaches only this notice.
  const welcomeNotices = (d: DeviceRow) =>
    Effect.gen(function* () {
      if (d.welcome !== "open" || d.welcome_at === null) return [];
      const { steps, asks } = firstStart(yield* firstStartNow, d.welcome_at);
      return [
        {
          ...noticeOf(
            "welcome",
            {
              steps,
              asks,
              folders: { sorted: shippedPlaces(), one: "downloads/Arroxy" },
            },
            d.welcome_at,
          ),
          id: WELCOME_ID,
          actions: [
            actionOf(
              "dismiss",
              editCall([{ ref: deviceRef(d.id), patch: { dismiss: [WELCOME_ID] } }]),
            ),
          ],
        },
      ];
    });

  // First start's line about the language a device's person asked for that
  // has no words, while its first start is open, until dismissed or a vote
  // for it went: its Ask and its Dismiss, which needs no revision.
  const languageNotices = (d: DeviceRow) =>
    Effect.gen(function* () {
      const lacking = lackingOf(d);
      if (d.welcome !== "open" || d.welcome_at === null) return [];
      if (lacking === undefined || d.language_dismissed === 1) return [];
      const ask = yield* askFor(lacking);
      if (ask === undefined) return [];
      return [
        {
          ...noticeOf("language_offer", { language: lacking }, d.welcome_at),
          id: LANGUAGE_ID,
          actions: [
            ask,
            actionOf(
              "dismiss",
              editCall([{ ref: deviceRef(d.id), patch: { dismiss: [LANGUAGE_ID] } }]),
            ),
          ],
        },
      ];
    });

  // The profiles of `keys` that aren't removed, in their order, each once and no
  // more than the contract takes: it would refuse the whole record over the
  // longer list a newer Arroxy may have left in the same database.
  const notRemoved = (keys: ReadonlyArray<string>) =>
    Effect.map(
      Effect.filter([...new Set(keys)], (key) =>
        Effect.map(profileNow(key), (p) => p !== undefined && p.removed === undefined),
      ),
      (there) => there.slice(0, QUICK_PROFILES),
    );

  // Without the entries of areas that are off, which are kept all the same.
  const isUnsaid = (id: string) => off().enums.get("SidebarHideable")?.includes(id) === true;
  const ofSidebar = (ids: ReadonlyArray<string>) => ids.filter((id) => !isUnsaid(id));
  // What a client wrote, who wasn't told of those, with each after the one it stood after.
  const withUnsaid = (ids: ReadonlyArray<string>, stored: string | number | null) => {
    const was = stored === null ? [] : (JSON.parse(String(stored)) as ReadonlyArray<string>);
    const all = [...ids];
    for (const [i, id] of was.entries()) {
      if (!isUnsaid(id) || all.includes(id)) continue;
      const before = was.slice(0, i).findLast((b) => all.includes(b));
      all.splice(before === undefined ? 0 : all.indexOf(before) + 1, 0, id);
    }
    return all;
  };

  // A device's record, as the session on `sessionDevice` sees it.
  const deviceRecord = (id: string, sessionDevice: string) =>
    Effect.gen(function* () {
      const d = yield* deviceRow(id);
      if (d === undefined) return undefined;
      const lacking = lackingOf(d);
      const spec: Record<string, unknown> = {};
      const restore: Record<string, null> = {};
      for (const [f, column, how, restores] of devicePrefs) {
        const v = d[column];
        const read =
          v === null ? undefined : readPref(f, how, v, id === (yield* thisDevice) ? os : undefined);
        const ids = how === "ids" && read !== undefined ? ofSidebar(read as never) : undefined;
        if (read !== undefined && ids?.length !== 0)
          spec[f] =
            f === "quickProfiles"
              ? yield* notRemoved(read as ReadonlyArray<string>)
              : (ids ?? read);
        if (restores === "restore" && v !== null) restore[f] = null;
      }
      return {
        _tag: "device",
        ref: deviceRef(id),
        revision: String(d.revision),
        message: d.name,
        notices: [
          ...(yield* welcomeNotices(d)),
          ...(yield* languageNotices(d)),
          ...(yield* linesNotices(d)),
          ...(yield* removedNotices(d)),
        ],
        // Restore: every preference it covers back to what Arroxy ships, at
        // the revision read, so one changed since isn't put back unseen.
        actions: [
          ...(Object.keys(restore).length === 0
            ? []
            : [
                actionOf(
                  "unset",
                  editCall([{ ref: deviceRef(id), revision: String(d.revision), patch: restore }]),
                ),
              ]),
          ...(lacking === undefined ? [] : [yield* askFor(lacking)].filter((a) => a !== undefined)),
        ],
        spec,
        shipped: {
          ...shippedDevice,
          sidebarOrder: ofSidebar(shippedDevice.sidebarOrder),
          quickProfiles: yield* notRemoved(shippedQuick(d.active_profile)),
        },
        ...(d.active_at === null
          ? {}
          : {
              activeProfileStamp: {
                at: rfc3339(d.active_at),
                ...(d.active_device === null ? {} : { device: d.active_device }),
                client: d.active_client,
              },
            }),
        thisSession: id === sessionDevice,
        paired: d.first !== 1,
        ...(lacking === undefined ? {} : { lacking }),
      };
    });
  // The devices a `where` names, oldest first, each with its place there,
  // `[rowid]`, which holds once a device is removed.
  const devicePlaces = (
    where: { readonly ids?: ReadonlyArray<string>; readonly profile?: ReadonlyArray<string> } = {},
  ) =>
    Effect.map(
      sql<{ id: string; active_profile: string | null; rowid: number }>`
        SELECT id, active_profile, rowid FROM settings_devices ORDER BY rowid`,
      (rows) =>
        rows
          .filter(
            (r) =>
              (where.ids === undefined || where.ids.includes(r.id)) &&
              (where.profile === undefined ||
                (r.active_profile !== null && where.profile.includes(r.active_profile))),
          )
          .map((r) => ({ key: r.id, at: [r.rowid] as const })),
    );
  const deviceIds = (where: Parameters<typeof devicePlaces>[0] = {}) =>
    Effect.map(devicePlaces(where), (ds) => ds.map((d) => d.key));

  // ---- A site's record (writes.ts, `SiteW`): the profile its links get
  // when an add names none, kept apart from its sign-in, so signing out
  // never forgets it and forgetting it never signs out.  A write names the
  // site as a person does, by its key, a host or a link, which the site
  // rules read (`sites.of`), and its report names the key.  Any site's
  // record answers, with no profile when it has none; `find` lists those
  // with one.  A removed profile gives no site's links theirs: a write that
  // would switch one on is refused, offering its Restore, and removing a
  // profile switches it off on every site in the same write ("Removing a
  // profile").
  // One that remembers a profile this core turns off reads as remembering none.
  const siteShown = (r: SiteRow): SiteRow =>
    r.profile !== null && isOffProfile(r.profile) ? { ...r, profile: null } : r;
  const siteRow = (site: string) =>
    Effect.map(
      sql<SiteRow>`SELECT * FROM settings_sites WHERE site = ${site}`,
      (rows) => rows[0] && siteShown(rows[0]),
    );
  // ---- The lines that pick a link's profile (link-profiles.ts).

  // Each line of a kind of link's or of a link with one thing: its setting's
  // value, as set or as shipped, with its revision.
  const linesNow = Effect.forEach(Object.entries(lineSettings), ([name, key]) =>
    Effect.gen(function* () {
      const r = yield* read(key);
      return {
        name: name as keyof typeof lineSettings,
        key,
        line: (r.value ?? (yield* startsAs(key))) as Line,
        set: r.value !== undefined,
        revision: r.revision,
      };
    }),
  );
  // The lines as they act for a link added on `device`, in one read of each
  // however many links there are; none is a removed profile's, which a line
  // set before this rule may still name.
  const linkLines = (device: string | undefined): Effect.Effect<LinkLines, unknown> =>
    Effect.gen(function* () {
      const d = device === undefined ? undefined : yield* deviceRow(device);
      const shown = new Set(
        (yield* allProfiles).flatMap((p) => (p.removed === undefined ? [p.key] : [])),
      );
      const acts = (yield* linesNow).filter(({ line }) => line.on && shown.has(line.profile));
      const awake = d?.one_profile !== 1;
      const sites = awake
        ? yield* sql<{ site: string; profile: string }>`
            SELECT site, profile FROM settings_sites WHERE profile IS NOT NULL AND off = 0`
        : [];
      return {
        yours: d?.active_profile ?? STARTING_PROFILE,
        sites: new Map(sites.flatMap((s) => (shown.has(s.profile) ? [[s.site, s.profile]] : []))),
        ...Object.fromEntries(
          acts
            .filter(({ name }) => awake || onlyLines.some((k) => k === name))
            .map(({ name, line }) => [name, line.profile]),
        ),
      };
    });

  // The offer of those lines, to a person who used Arroxy before it had them:
  // on each device's record, until No thanks, or while they have set none of
  // them and the device doesn't give every link one profile.  An Undo that
  // unsets the lines so brings it back with them.
  const offerOpen = Effect.map(linesStart, (s) => s.since !== null && s.declined === 0);
  // The devices whose record a change of the lines or of the offer may move.
  const offerChanged = Effect.gen(function* () {
    if (!(yield* offerOpen)) return [];
    const rows = yield* sql<{ id: string }>`SELECT id FROM settings_devices`;
    return rows.map((r): Change => ({ type: "device", key: r.id }));
  });
  // What a device's person mostly picks while the device has the profile it
  // has, kept once read, since reading it goes through its latest adds: an
  // Undo of the offer, which sets that profile again, so proposes it again.
  const usual = new Map<string, string | undefined>();
  const usualOf = (d: DeviceRow) =>
    Effect.gen(function* () {
      const of = `${d.id} ${d.active_profile}`;
      if (!usual.has(of)) usual.set(of, yield* usualProfile(d.id, d.active_at ?? undefined));
      const profile = usual.get(of);
      if (profile === undefined) return undefined;
      return (yield* profileNow(profile))?.removed === undefined ? profile : undefined;
    });
  // Starts those lines off and opens their offer, for a person who brings
  // over what they had in old Arroxy, which gave every link one profile:
  // while first start is open, since past it they have used the lines, and
  // where they set none.  Inside the caller's transaction.
  const offerLines = Effect.gen(function* () {
    if (!(yield* coreFirstStart) || (yield* linesNow).some((l) => l.set)) return;
    yield* sql`UPDATE host_heartbeat SET lines_offered_at = ${yield* clockNow}`;
    yield* hub.publishAll([
      ...Object.values(lineSettings).map((key) => ({ type: "setting", key }) as const),
      ...(yield* offerChanged),
    ]);
  });
  const linesNotices = (d: DeviceRow) =>
    Effect.gen(function* () {
      // First start comes first.
      if (d.one_profile === 1 || d.welcome === "open" || !(yield* offerOpen)) return [];
      const lines = yield* linesNow;
      // Setting one at all is an answer.
      if (lines.some((l) => l.set)) return [];
      // One whose profile is hidden stays off, as a write refuses it.
      const shown = new Set(yield* profileKeys());
      const ready = lines.filter(({ line }) => shown.has(line.profile));
      if (ready.length === 0) return [];
      const profile = yield* usualOf(d);
      const sites = [...(yield* linkLines(d.id)).sites.keys()];
      return [
        {
          ...noticeOf(
            "link_profiles",
            {
              ...(profile === undefined ? {} : { profile }),
              sites: sites.length,
              ...(sites.length === 1 ? { site: sites[0] } : {}),
            },
            (yield* linesStart).since ?? 0,
          ),
          id: LINES_ID,
          actions: [
            actionOf(
              "turn_on_link_profiles",
              editCall([
                ...ready.map((l) => ({
                  ref: settingRef(l.key),
                  patch: { value: { ...l.line, on: true } },
                  revision: String(l.revision),
                })),
                ...(profile === undefined
                  ? []
                  : [
                      {
                        ref: deviceRef(d.id),
                        patch: { activeProfile: profile },
                        revision: String(d.revision),
                      },
                    ]),
              ]),
            ),
            actionOf(
              "dismiss",
              editCall([{ ref: deviceRef(d.id), patch: { dismiss: [LINES_ID] } }]),
            ),
          ],
        },
      ];
    });
  // A site's record, the site named as a write names it; none for a word
  // that names no site.
  const siteRecord = (word: string) =>
    Effect.gen(function* () {
      const site = sites.of(word)?.site;
      if (site === undefined) return undefined;
      const row = yield* siteRow(site);
      const hosts = sites.hostsOf(site);
      const named = hosts[0] ?? site;
      const prof = row?.profile == null ? undefined : yield* profileNow(row.profile);
      return {
        _tag: "site",
        ref: siteRef(site),
        revision: String(row?.revision ?? 0),
        message: prof === undefined ? named : `${named}: ${label(prof)}`,
        notices: [],
        actions: [],
        spec:
          row?.profile == null
            ? {}
            : { profile: row.profile, ...(row.off === 1 ? { off: true } : {}) },
        hosts,
      };
    });
  // The sites a `where` names, by key: those with a profile, or each one
  // `ids` names, with a profile or not (a removal's notice names the sites
  // that forgot it); `text` matches a key or a host.
  const sitePlaces = (
    where: {
      readonly ids?: ReadonlyArray<string>;
      readonly text?: string;
      readonly profile?: ReadonlyArray<string>;
    } = {},
  ) =>
    Effect.map(sql<SiteRow>`SELECT * FROM settings_sites ORDER BY site`, (rows) => {
      const text = where.text?.toLowerCase();
      return rows
        .map(siteShown)
        .filter(
          (r) =>
            (where.ids === undefined ? r.profile !== null : where.ids.includes(r.site)) &&
            (where.profile === undefined ||
              (r.profile !== null && where.profile.includes(r.profile))) &&
            (text === undefined ||
              [r.site, ...sites.hostsOf(r.site)].some((h) => h.toLowerCase().includes(text))),
        )
        .map((r) => ({ key: r.site, at: [r.site] as const }));
    });
  // A site's key, the site named as a write names it; the word itself for
  // one that names no site.
  const siteKeyOf = (word: string) => sites.of(word)?.site ?? word;
  const setSite = (site: string, profile: string | null, off = false) =>
    sql`INSERT INTO settings_sites (site, profile, off, revision)
      VALUES (${site}, ${profile}, ${off ? 1 : 0}, 1)
      ON CONFLICT (site) DO UPDATE SET profile = excluded.profile, off = excluded.off,
        revision = revision + 1`;
  const writeSite = (item: Item, o: WriteOptions, changes: Array<Change>) =>
    Effect.gen(function* () {
      const word = String(item.ref["site"]);
      const named = sites.of(word);
      if (named === undefined) return refused(item.ref, skipOf("not_found", item.ref));
      const ref = siteRef(named.site);
      const row = yield* siteRow(named.site);
      const revision = row?.revision ?? 0;
      const had = { profile: row?.profile ?? null, off: row?.off === 1 };
      const given = item.patch["profile"] as string | null | undefined;
      const off = item.patch["off"] as true | null | undefined;
      const to = given === undefined ? had.profile : given;
      // Given a profile, it is on unless the write says otherwise; with none
      // there is nothing to switch.
      const sleeps =
        to !== null && (off === undefined ? given === undefined && had.off : off === true);
      if (to !== null && (given !== undefined || (had.off && !sleeps))) {
        const no = yield* unusable(ref, to, ["patch", "profile"], revision);
        // Off, it may keep a profile that is hidden, as a removal leaves it.
        if (no !== undefined && (!sleeps || no.skipped?.[0]?.code === "not_found")) return no;
      }
      if (to === had.profile && sleeps === had.off) return report(ref, "unchanged", revision);
      if (item.revision !== undefined && item.revision !== String(revision))
        return refused(ref, skipOf("changed_since", ref), revision);
      if (!o.dryRun) {
        yield* setSite(named.site, to, sleeps);
        changes.push({ type: "site", key: named.site });
      }
      // Forgetting reports its Undo, as removing a profile sites remember
      // does: the profile remembered again, at the revision this write
      // left, so a site changed since keeps its change.
      const undo =
        to === null
          ? [
              actionOf(
                "undo",
                editCall([
                  {
                    ref,
                    patch: { profile: had.profile, ...(had.off ? { off: true } : {}) },
                    revision: String(revision + 1),
                  },
                ]),
              ),
            ]
          : [];
      return report(ref, "changed", o.dryRun ? revision : revision + 1, {
        changed: [
          ...(to === had.profile ? [] : [["profile"] as Path]),
          ...(sleeps === had.off ? [] : [["off"] as Path]),
        ],
        ...(undo.length ? { actions: undo } : {}),
      });
    });

  // The OS locale a device's own app reports as its session opens, kept
  // as the device's `locale`; a change is the device's like any other.
  const localeReported = (device: string, locale: string) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ id: string }>`UPDATE settings_devices
        SET locale = ${locale}, revision = revision + 1
        WHERE id = ${device} AND locale IS NOT ${locale} RETURNING id`;
      if (rows.length > 0) yield* hub.publish({ type: "device", key: device });
    }).pipe(Effect.orDie);

  // A window opened on `device` (a person's client, never the CLI's or an
  // agent's): its first start opens, once.  The core's own questions are
  // asked only while its first start is open; a device that comes after it
  // ended is asked its own steps alone.  A device whose first start
  // ended gets none.
  const windowOpened = (device: string, at: Micros) =>
    Effect.gen(function* () {
      const rows = yield* sql<{ id: string }>`UPDATE settings_devices
        SET welcome = 'open', welcome_at = ${at}, revision = revision + 1
        WHERE id = ${device} AND welcome IS NULL RETURNING id`;
      if (rows.length > 0) yield* hub.publish({ type: "device", key: device });
    }).pipe(Effect.orDie);

  return {
    // What the planner and Tasks read.
    linkLines,
    offerLines,
    profileRead,
    siteRecord,
    sitePlaces,
    siteKeyOf,
    // Writes each of `sites` the profile `profile`, in the caller's
    // transaction, which tells of the sites it changed, as it tells of its
    // own records once they commit: an add's Remember for its sites
    // (writes.ts, `AddW`).  A removed profile is never a site's: it writes
    // nothing and answers `removed`, read in the same transaction as the
    // write, so a removal can't land between.
    rememberSites: (siteKeys: ReadonlyArray<string>, profile: string) =>
      Effect.gen(function* () {
        const prof = yield* profileNow(profile);
        if (prof === undefined || prof.removed !== undefined) return "removed" as const;
        const changed: Array<string> = [];
        for (const site of new Set(siteKeys)) {
          const had = yield* siteRow(site);
          if (had?.profile === profile && had.off === 0) continue;
          yield* setSite(site, profile);
          changed.push(site);
        }
        return changed as ReadonlyArray<string>;
      }),
    // Every folder a profile or your defaults name or named, and those Arroxy
    // looks in for moved files.
    foldersNamed: Effect.gen(function* () {
      const rows = yield* sql<{ folder: string }>`
        SELECT DISTINCT json_extract(choices, '$.folder') AS folder FROM settings_versions
        WHERE json_type(choices, '$.folder') = 'text'`;
      const lookIn = (yield* read("library.look_in")).value;
      return [
        ...rows.map((r) => r.folder),
        ...(Array.isArray(lookIn) ? (lookIn as ReadonlyArray<string>) : []),
      ];
    }),
    layers,
    currentPin,
    newer,
    newest,
    used,
    activeProfile,
    languageOf,
    searchesOf,
    // The three profiles nearest `key` by key, built-in code or name, for
    // an answer that names none.
    nearestProfiles,
    // What the offers of a route go by (proxyApps.ts).
    routeFacts: Effect.gen(function* () {
      const before = yield* routeBefore;
      return {
        route: yield* routeSetting(),
        ...(before === undefined ? {} : { before }),
        computer: yield* computerProxy,
      } satisfies RouteFacts;
    }),
    // Asks the site of each route item with `ifAnswers` once through its new
    // route, and gives the routes that were answered, for `write`'s `proved`.
    // Apart from `write`, which holds every other write meanwhile.  An item
    // `write` refuses for who asks, or for its revision, is never sent out.
    askRoutes: (items: ReadonlyArray<Item>, who: Who) =>
      Effect.gen(function* () {
        const proved = new Map<string, string>();
        const own = yield* thisDevice;
        for (const { ref, patch, revision } of items) {
          const value = patch["value"];
          const link = patch["ifAnswers"];
          if (ref["_tag"] !== "setting" || ref["key"] !== "route") continue;
          if (value == null || typeof link !== "string" || !URL.canParse(link)) continue;
          if (personSets("route", patch, who, own, false) !== undefined) continue;
          const now = String((yield* read("route")).revision);
          if (revision !== undefined && revision !== now) continue;
          const { origin, protocol } = new URL(link);
          if (protocol !== "http:" && protocol !== "https:") continue;
          const route = yield* routeOf(value as RouteSetting, link);
          // One that would reach the site through no proxy is never tried out.
          if (route._tag === "proxy" && (yield* routeAnswers(route, origin)))
            proved.set(JSON.stringify(value), now);
        }
        return proved;
      }),
    // Writes: `edit` items for profiles, profile groups, the defaults,
    // settings and devices, and `remove` items for profiles and groups.
    write: (items: ReadonlyArray<Item>, o: WriteOptions): Effect.Effect<Written, unknown> => {
      return Effect.gen(function* () {
        const own = yield* thisDevice;
        const problems = problemsOf(items, own).filter(
          (p) => o.keepProxy !== true || p.code !== "route_address",
        );
        if (problems.length > 0) return { _tag: "invalid", problems } as const;
        const fileProblems = new Map<string, string | undefined>();
        const standing = new Set<string>();
        for (const item of items) {
          const key = item.ref["key"];
          const value = item.patch["value"];
          if (
            o.who.client === "mcp" &&
            item.ref["_tag"] === "setting" &&
            typeof key === "string" &&
            key.startsWith("tools.") &&
            typeof value === "string" &&
            (yield* toolStands(key.slice(6) as OwnToolName, value))
          )
            standing.add(`${key}\0${value}`);
          const stands = standing.has(`${String(key)}\0${String(value)}`);
          // One that is refused is never looked at: on Windows a look at a
          // server's address signs in to it.
          if (
            typeof key === "string" &&
            personSets(key, item.patch, o.who, own, stands) !== undefined
          )
            continue;
          if (
            item.ref["_tag"] === "setting" &&
            typeof key === "string" &&
            key.startsWith("tools.") &&
            typeof value === "string"
          )
            fileProblems.set(
              `${key}\0${value}`,
              yield* ownToolCheck(key.slice(6) as OwnToolName, value),
            );
          else if (
            statFile !== undefined &&
            item.ref["_tag"] === "setting" &&
            key === "cookies_file" &&
            typeof value === "string"
          )
            fileProblems.set(
              `${key}\0${value}`,
              yield* statFile(value).pipe(
                Effect.map((st) =>
                  st === undefined ? "missing" : !st.file ? "not_a_file" : undefined,
                ),
                Effect.orElseSucceed(() => undefined),
              ),
            );
        }
        return yield* runBatch(
          items,
          (i, w, c) => writeOne(i, w, c, { fileProblems, standing }),
          o,
        );
      });
    },
    /**
     * Reset Arroxy's items (writes.ts, `ResetAnswer`), for `write` and
     * `remove`: `settings`, what puts each changed setting, default,
     * built-in profile and look of `device` back to Arroxy's own, one a
     * change with what it `was`, but folders; `signIns`, the settings of sign-ins, the sources
     * first, so no site turned Off is signed in from one on the way; and
     * `profiles`, the user's own, those a device downloads with last, so it
     * moves to one that stays.
     */
    resetItems: (device: string) =>
      Effect.gen(function* () {
        const unset = (part: "settings" | "sign_ins") =>
          Effect.map(
            sql<{
              key: string;
              value: string;
            }>`SELECT key, value FROM settings_values WHERE value <> 'null'`,
            (rows): ReadonlyArray<ResetItem> =>
              (Object.keys(resetWith) as Array<SettingKey>)
                .filter((k) => resetWith[k] === part)
                .flatMap((k) => {
                  const value = rows.find((r) => r.key === k)?.value;
                  return value === undefined
                    ? []
                    : [
                        {
                          ref: settingRef(k),
                          // The yes to the reset is one to this.
                          patch: {
                            value: null,
                            ...(k === "other_sites" ? { limitsOk: true } : {}),
                          },
                          was: { value },
                        },
                      ];
                }),
          );
        // Each choice but the folder unset alone: a layer cleared whole
        // would take it along.
        const cleared = (choices: Obj) => {
          const keys = Object.keys(choices);
          return keys.length === 0
            ? {}
            : { choices: Object.fromEntries(keys.map((k) => [k, null])) };
        };
        const items: Array<ResetItem> = [...(yield* unset("settings"))];
        for (const type of [undefined, ...libraryTypes]) {
          const { folder: _, ...choices } = yield* choicesNow(defaultsLayerKey(type));
          const patch = cleared(choices);
          if (Object.keys(patch).length > 0)
            items.push({ ref: defaultsRef(type), patch, was: { choices } });
        }
        const all = (yield* allProfiles).filter((p) => p.removed === undefined);
        for (const p of all) {
          if (p.builtIn === undefined) continue;
          const { folder: _, ...choices } = yield* choicesNow(profileLayerKey(p.key));
          const patch = {
            ...cleared(choices),
            ...(p.name === undefined ? {} : { name: null }),
            ...(p.icon === undefined ? {} : { icon: null }),
          };
          if (Object.keys(patch).length > 0)
            items.push({
              ref: profileRef(p.key),
              patch,
              was: {
                choices,
                ...(p.name === undefined ? {} : { name: p.name }),
                ...(p.icon === undefined ? {} : { icon: p.icon }),
              },
            });
        }
        const d = yield* deviceRow(device);
        const look = Object.fromEntries(
          devicePrefs.flatMap(([f, column, , how]) =>
            how === "restore" && d !== undefined && d[column] !== null ? [[f, d[column]]] : [],
          ),
        );
        if (Object.keys(look).length > 0)
          items.push({
            ref: deviceRef(device),
            patch: Object.fromEntries(Object.keys(look).map((k) => [k, null])),
            was: look,
          });
        const used = new Set(
          (yield* sql<{ active_profile: string }>`SELECT active_profile FROM settings_devices`).map(
            (r) => r.active_profile,
          ),
        );
        const own = all.filter((p) => p.builtIn === undefined);
        const profileOf = new Map<string, ResetItem>();
        for (const p of own)
          profileOf.set(p.key, {
            ref: profileRef(p.key),
            was: { name: p.name, icon: p.icon, choices: yield* choicesNow(profileLayerKey(p.key)) },
          });
        const accounts = yield* unset("sign_ins");
        const source = (i: ResetItem) => ["cookies_file", "browser"].includes(String(i.ref["key"]));
        return {
          settings: items as ReadonlyArray<ResetItem>,
          signIns: {
            sources: accounts.filter(source),
            rest: accounts.filter((i) => !source(i)),
          },
          profiles: own
            .toSorted((a, b) => Number(used.has(a.key)) - Number(used.has(b.key)))
            .map((p) => profileOf.get(p.key)!),
        };
      }),
    remove: (items: ReadonlyArray<RemoveItem>, o: WriteOptions) =>
      runBatch(
        items,
        (item, opts, changes) =>
          "where" in item.ref
            ? Effect.succeed(notBuiltRef(item.ref))
            : item.ref["_tag"] === "profile"
              ? removeProfile(item, opts, changes)
              : item.ref["_tag"] === "profile_group"
                ? removeGroup(item, opts, changes)
                : Effect.succeed(notBuiltRef(item.ref)),
        o,
      ),
    // Records.
    profileRecord,
    groupRecord,
    groupPlaces,
    nearestGroups: (key: string) => Effect.map(allGroups, (all) => nearestGroupsIn(all, key)),
    // Whether anyone wrote the profile since this core began: a change, a
    // rename, an icon, a place, a group, a removal or a restore, each of
    // which gives it a row.
    profileWritten: (key: string) =>
      Effect.map(profileNow(key), (p) => p !== undefined && p.revision > 0),
    profileKeys,
    profilePlaces,
    defaultsRecord,
    shownProfilesSet,
    settingRecord,
    deviceRecord,
    deviceIds,
    devicePlaces,
    // The writes a session's opening makes on `device`, read without a
    // write: its app's `locale` when it differs from the device's, and a
    // person's window starting first start (`windowOpened`); undefined when
    // the opening changes nothing.  Run in a snapshot, so a hold on the
    // database delays only an opening that changes the device.
    openingWrites: (device: string, locale: string | undefined, person: boolean, at: Micros) =>
      Effect.gen(function* () {
        const row = (yield* sql<{ locale: string | null; welcome: string | null }>`
            SELECT locale, welcome FROM settings_devices WHERE id = ${device}`)[0];
        if (row === undefined) return undefined;
        const writes = [
          ...(locale !== undefined && row.locale !== locale
            ? [localeReported(device, locale)]
            : []),
          ...(person && row.welcome === null ? [windowOpened(device, at)] : []),
        ];
        return writes.length === 0 ? undefined : Effect.all(writes, { discard: true });
      }).pipe(Effect.orDie),
    localeReported,
    // A vote for a language went: each device's record may offer asking
    // for it no more.
    votesChanged: Effect.gen(function* () {
      for (const d of yield* sql<{ id: string }>`SELECT id FROM settings_devices`)
        yield* hub.publish({ type: "device", key: d.id });
    }).pipe(Effect.orDie),
    windowOpened,
    // The core's own first-start questions that stand now, which the
    // queue's record asks every client (first-start.ts).
    coreQuestions: Effect.map(firstStartNow, (f) => coreQuestions(f)) as Effect.Effect<
      ReadonlyArray<CoreQuestion>
    >,
    // Keep sorted by kind: dismissing the download folder's question
    // answers it with the defaults as they are.  Answers whether it did, or
    // in a dry run whether it would.
    answerFirstStart: (ids: ReadonlyArray<string>, dryRun: boolean): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (!ids.includes(questionNotice.folder)) return false;
        if (!coreQuestions(yield* firstStartNow).includes("folder")) return false;
        if (dryRun) return true;
        const changes: Array<Change> = [];
        yield* recordAnswer("first_start_folder", yield* clockNow, changes);
        for (const c of changes) yield* hub.publish(c);
        return true;
      }).pipe(Effect.orDie),
    // The settings this core acts on.
    read,
    // The route a request to `link` goes out on now, so a host this
    // computer sends around its proxy goes directly.
    routeTo,
    /** A person's own limits of every site without a rule. */
    otherSites: Effect.map(read("other_sites"), (r) => (r.value ?? {}) as OwnLimits),
    giveUpAfter: Effect.map(
      read("give_up_after"),
      (r) => (r.value ?? shippedSettings["give_up_after"]) as GiveUpAfter,
    ),
    connections: Effect.map(read("connections"), (r) => r.value as number | undefined),
    // The language a person reads YouTube's titles in, by YouTube's own code:
    // the one they picked, else the one Arroxy is shown in on `device`, whose
    // language is `asked`, and English where YouTube has none like it.  Where
    // Arroxy has no words for `asked`, that is what the device's app last said
    // it shows (`appShows`), in English until one opened since this start.
    titleLanguage: (asked: string | undefined, device: string | undefined) =>
      Effect.map(read("title_language"), (r) => {
        if (typeof r.value === "string") return r.value;
        const shown =
          (asked === undefined ? undefined : matchLanguage([asked], shippedLanguages)) ??
          (device === undefined ? undefined : shownOn.get(device));
        return (shown === undefined ? undefined : matchLanguage([shown], youtubeLanguages)) ?? "en";
      }),
    // The language `device`'s app says it shows its words in, as its session
    // opens (contract handshake.ts, `shown`).
    appShows: (device: string, shown: string) => {
      shownOn.set(device, shown);
    },
    siteKey: (site: string) =>
      Effect.map(read(`site_key.${site}` as SettingKey), (r) =>
        typeof r.value === "string" && r.value !== "" ? r.value : undefined,
      ),
    // When Remove finished downloads was last turned on, while it is on:
    // what Tasks removes ended at or after it.
    removeDoneSince: Effect.map(
      sql<{ value: string; at: number }>`
        SELECT value, at FROM settings_values WHERE key = 'remove_done'`,
      (rows): Micros | undefined =>
        rows[0] !== undefined && JSON.parse(rows[0].value) === true ? rows[0].at : undefined,
    ),
    // What Sign-ins reads: the sources and the global mode and start.
    signIns: {
      mode: Effect.map(
        read("sign_in_mode"),
        (r) => (r.value ?? shippedSettings["sign_in_mode"]) as Mode,
      ),
      use: Effect.map(
        read("sign_in_use"),
        (r) => (r.value ?? shippedSettings["sign_in_use"]) as Use,
      ),
      cookiesFile: Effect.map(read("cookies_file"), (r) => r.value as string | undefined),
      browser: Effect.map(read("browser"), (r) => r.value as BrowserSetting | undefined),
      browserRevision: Effect.map(read("browser"), (r) => r.revision),
    } satisfies SignInsSettings,
    // What Media converts with: whether the graphics card may convert
    // (Automatic unless set), and the user's numbers per encoder.
    media: Effect.gen(function* () {
      const use = (yield* read("encoder")).value;
      const numbers = (yield* read("encoders")).value;
      return {
        encoder: use === "cpu" ? ("cpu" as const) : ("auto" as const),
        numbers: (Array.isArray(numbers) ? numbers : []) as EncoderNumbers,
      };
    }).pipe(Effect.orElseSucceed(() => ({ encoder: "auto" as const, numbers: [] }))),
    // What stands at a value that isn't what Arroxy ships, each by name with
    // its value's fingerprint, for usage reports (uses.ts), which send names alone.
    changed: Effect.gen(function* () {
      const values = yield* sql<{ key: string; value: string }>`
        SELECT key, value FROM settings_values`;
      const devices = yield* sql<DeviceRow>`SELECT * FROM settings_devices`;
      const layers = yield* sql<{ layer: string; choices: string }>`
        SELECT layer, choices FROM settings_versions v
        WHERE (layer = 'defaults' OR layer LIKE 'defaults:%')
          AND seq = (SELECT max(seq) FROM settings_versions WHERE layer = v.layer)`;
      const ships = new Map<string, unknown>();
      for (const { key } of values) ships.set(key, yield* startsAs(key));
      return {
        settings: values.flatMap((r) => {
          const v = JSON.parse(r.value) as unknown;
          return v === null ||
            same(v, ships.get(r.key) ?? null) ||
            notBuilt(r.key) ||
            r.key === ROUTE_BEFORE
            ? []
            : [{ name: r.key, as: fingerprint(v) }];
        }),
        device: devicePrefs.flatMap(([field, column, how, restore]) => {
          if (restore !== "restore") return [];
          const ships = (shippedDevice as Obj)[field];
          const stored = ships === undefined ? null : storedPref(how, ships);
          const set = devices.map((d) => d[column]).filter((v) => v !== null && v !== stored);
          return set.length === 0 ? [] : [{ name: field, as: fingerprint(set) }];
        }),
        defaults: [
          ...Map.groupBy(
            layers
              .toSorted((a, b) => (a.layer < b.layer ? -1 : 1))
              .flatMap(({ layer, choices }) => {
                const ships = shippedFor(layer.split(":")[1] ?? "general");
                return Object.entries(parse(choices)).flatMap(([k, v]) =>
                  same(v, ships[k] ?? null) ? [] : [{ k, at: [layer, v] }],
                );
              }),
            ({ k }) => k,
          ),
        ].map(([name, set]) => ({ name, as: fingerprint(set.map(({ at }) => at)) })),
      };
    }),
    // What Host acts on, as each record shows it: each resource's slots
    // and the speed limit, the user's value or the shipped one; a slot with
    // neither left out (automatic); whether usage reports go out; and the
    // user's own tools.
    host: Effect.gen(function* () {
      const valueOf = (key: string) =>
        Effect.map(read(key as SettingKey), (r) => r.value ?? shippedSettings[key]);
      const slots: Record<string, number> = {};
      for (const r of slotResources) {
        const v = yield* valueOf(`slots.${r}`);
        if (typeof v === "number") slots[r] = v;
      }
      const limit = yield* valueOf("speed_limit");
      // Each own tool's file, and when it was set.
      const ownTools: Record<string, string> = {};
      const ownToolsSince: Record<string, Micros> = {};
      for (const t of ownToolNames) {
        const rows = yield* sql<{ value: string; at: number }>`
          SELECT value, at FROM settings_values WHERE key = ${`tools.${t}`}`;
        const v = rows[0] === undefined ? null : (JSON.parse(rows[0].value) as unknown);
        if (typeof v === "string") {
          ownTools[t] = v;
          ownToolsSince[t] = rows[0]!.at;
        }
      }
      const reports = yield* read("usage_reports");
      const tips = yield* valueOf("show_tips");
      const [asked] = yield* sql<{ terms_since: number | null }>`
        SELECT terms_since FROM host_heartbeat`;
      const terms: TermsAsked | undefined =
        (yield* read("terms")).value === UNDERSTOOD
          ? undefined
          : asked?.terms_since == null
            ? {}
            : { since: asked.terms_since };
      return {
        slots,
        ...(typeof limit === "number" ? { speedLimit: limit } : {}),
        // Unset is no answer: Host reads what the computer's place makes of it.
        ...(typeof reports.value === "boolean"
          ? { usageReports: { allow: reports.value, words: reports.words } }
          : {}),
        ownTools,
        ownToolsSince,
        showTips: tips === true,
        ...(terms === undefined ? {} : { termsAsked: terms }),
      };
    }),
    // The clients proving with the daemon's own token are this one device
    // (ARCHITECTURE.md, Choices, profiles and settings, "Settings, profiles
    // and subscriptions live in the core").
    thisDevice,
    // Use for each tool found on the core's computer, and Install for each
    // tool Arroxy can't set up, which the front sends only to that computer
    // (`ownComputerOnly`).
    ownToolActions: (
      found: ReadonlyArray<{ tool: string; path: string; version?: string }>,
      installs: ReadonlyArray<{ tool: string; manager: string; command: string }>,
    ) => [...found.map(useFoundToolAction), ...installs.map(installToolAction)],
  };
};
export type Settings = ReturnType<typeof makeSettings>;

// `value` as a command that sets it names it: no proxy's password in it.
const commanded = (value: unknown): unknown => {
  const route = value as { readonly _tag?: unknown; readonly url?: unknown } | null;
  return route?._tag === "proxy" && typeof route.url === "string"
    ? { ...route, url: addressShown(route.url, "<user>:<password>") }
    : value;
};
// A setting's value as `arroxy setting set <key>` takes it: a word by
// `--value`, an object of words by a flag per part (`--value-name`), and
// anything else as JSON.  The part flags mirror the CLI's (`flagged` in
// the cli package's `flags.ts`), which it gives only to a value whose parts
// the contract describes, as `browser`'s are.
const valueFlags = (value: unknown): ReadonlyArray<string> => {
  if (typeof value === "string") return ["--value", value];
  const all =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value)
      : [];
  // One of several forms: its name where it holds nothing more, else what it holds.
  const parts = all.length === 1 ? all : all.filter(([k]) => k !== "_tag");
  if (parts.length === 1 && parts[0]![0] === "_tag") return ["--value", String(parts[0]![1])];
  return parts.length > 0 && parts.every(([, v]) => typeof v === "string")
    ? parts.flatMap(([k, v]) => [`--value-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, v])
    : ["--set", `value=${jsonWord(value)}`];
};
