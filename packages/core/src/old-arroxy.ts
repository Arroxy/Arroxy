// The import from old Arroxy: its `settings.json` translated into the
// core's settings, defaults, profiles and this computer's device
// preferences, shown as the import's question and, once the user answers,
// what they ticked written through Settings (ARCHITECTURE.md, Updates, "The
// import from old Arroxy waits for the user's answer").
// Every fact about old Arroxy's file lives here and nowhere else (where its
// folder is: `oldArroxyPlaces` in `@arroxy/os/oldArroxy`):
// its keys and shipped values, its built-in profiles, its older shapes and
// what each of them meant.
//
// `translate` is pure and total: it takes the file's text, or why it
// couldn't be read, and answers what to write and what stays behind, never
// an error.  It must always end on its own, since a time limit can't
// interrupt synchronous code: the input is capped, it walks only the keys
// it knows, and it uses no regular expression that can backtrack.  Each
// value is read and mapped on its own, so a bad one drops only itself.
//
// Its rules: a setting is written only where the user changed old
// Arroxy's shipped value; a download preference lands in the global
// defaults, unless some library type ships its own value for that choice,
// when it lands in General's defaults so the other types keep theirs; the
// folder, the place on disk the user picked, always lands in the global
// defaults.  A profile writes what it states, so what it left to old
// Arroxy's defaults reads the user's new ones.  The active profile becomes
// this computer's device's when it comes over, and the sign-in source old Arroxy used,
// cookies.txt or Browser, comes over.  What has no place is left behind
// and named once on What's new, unless it belongs to old Arroxy's
// interface.  The queue, the history and Explore's sign-ins are named as
// left only by a core that can't bring them: they come over by themselves,
// after the answer (old-data.ts).  The diagnostics record keeps what came
// over as codes and counts.
//
// Why: library types still act for a user who changed nothing, and a
// folder the user picked is theirs whatever the type; and an upgraded user
// learns once what was left behind.
//
// The question groups the settings (`settingGroup`, `ImportGroup`) and
// lists each old profile with something to bring, by its old id, which
// stays the same however the core's keys go; `picked` cuts the translation
// to what the user ticks.
//
// `apply` writes the result one item per write, so Settings refusing one
// costs only that one, which the report names.

import * as path from "node:path";
import { Duration, Effect, Exit, Option, Result } from "effect";
import type { SqlClient } from "effect/sql";
import { BUILT_IN_PREFIX, isPlace } from "@arroxy/contract/base";
import type { ImportFailed, ImportGroup } from "@arroxy/contract/codes";
import { DefaultsLayerPatch, ProfileLayerPatch, TypeLayerPatch } from "@arroxy/contract/choices";
import type { Def } from "@arroxy/contract/codec";
import { decodeStrict } from "@arroxy/contract/decode";
import { parseTemplate } from "@arroxy/contract/values";
import { readProxyAddress } from "./proxyAddress.ts";
import { DeviceW, hotkeyRefusal, ProfileW, SettingW } from "@arroxy/contract/writes";
import type { OnCreate } from "./db.ts";
import type { Files } from "./files.ts";
import {
  type Imported,
  type ImportAnswered,
  type ImportBy,
  type ImportQuestion,
  type OldArroxyQuestion,
  seedUpgrade,
} from "./host.ts";
import { makeHub } from "./hub.ts";
import { type OldStyle, styleOf, wearAurora, wornBy } from "./old-look.ts";
import {
  builtIns,
  hotkeyOsOf,
  type Item,
  makeSettings,
  type Obj,
  resolveProfile,
  routeShown,
  type RouteSetting,
  type Settings,
  type Written,
} from "./settings.ts";
import { type Homes, typeOwnedChoices } from "./shipped.ts";
import type { Micros } from "./time.ts";

// ---- What goes in and what comes out.

// Why the file couldn't be read, as the reader found it.
export type Unreadable = "permission" | "io" | "not_a_file" | "too_large" | "gone";
// Why nothing came over (the contract's `ImportFailed`).
export type Failed = typeof ImportFailed.strict.Type;
export type Read =
  | { readonly _tag: "text"; readonly text: string }
  | { readonly _tag: "unreadable"; readonly reason: Unreadable };

// What the import reports (the contract's `Imported`).  A `left` line's
// `profile` names a profile as the user knew it, `path` a path the import
// kept out, and a refused write names its setting (the key, or the layer:
// `defaults`, `defaults.general`, `device`) or profile and why: for a path
// Arroxy can't use, why as the contract's `NotAToolFile` says it (a folder
// that isn't a full path, `relative`), with the path; else Settings' code.
export type Left = Imported["left"][number];
export type LeftCode = Left["code"];
export type Came = Imported["came"];
// What the import's question ticks a write by: one of its groups of
// settings, or an old profile by its old id.
export type Group = typeof ImportGroup.strict.Type;
export type Part = { readonly group: Group } | { readonly profile: string };

// Stands for this computer's device in a device ref until `apply` knows it.
const THIS_DEVICE = "this-device";
// Old Arroxy's shipped active profile, Balanced 720p, as it is now.
const BALANCED = `${BUILT_IN_PREFIX}720p`;

// One Settings write.  `brings`: what it adds to the report once it lands;
// `lines`: left-behind lines that hold only once it lands; `names`: what a
// refusal names.  `creates`: the profile it makes, which a later write
// `needs`; a write whose profile wasn't made is skipped.  `places`: the
// profile it puts after the last one placed before it, or first.  `after`
// (set where the user ticks only some profiles): the profiles that come
// before it in old Arroxy's order and exist here (the built-ins, and the
// custom ones ticked), nearest first: it goes after the first one made, or
// first when none was.  Without it, after the last one placed.  `part`:
// what the question ticks it by.
interface Write {
  readonly op: "edit" | "remove";
  readonly part: Part;
  readonly item: Item;
  readonly brings: Partial<Came> & { readonly browser?: string };
  readonly lines: ReadonlyArray<Left>;
  readonly names: { readonly setting?: string; readonly profile?: string };
  readonly creates?: string;
  readonly needs?: ReadonlyArray<string>;
  readonly places?: string;
  readonly after?: ReadonlyArray<string>;
}
export interface Translated {
  // In the order they are written: settings, the defaults and this
  // device's preferences; then profiles made, changed and restored; then
  // their places; then removals.  This device's active profile goes last,
  // so no removal clears it: the first of `active` that was made.
  readonly writes: ReadonlyArray<Write>;
  readonly active: ReadonlyArray<string>;
  // The report's lines that hold whichever writes land.
  readonly left: ReadonlyArray<Left>;
  readonly failed?: Failed;
  // Host's heartbeat days, UTC `YYYY-MM-DD`.
  readonly days: { readonly first?: string; readonly last?: string };
  // Whether old Arroxy's file leaves usage reports on: false unless it
  // says on or never mentions them, so a malformed value reads as off.
  readonly usageReports: boolean;
  // Each old profile the writes name, by its old id: its key here, as the
  // user knew it, and whether the import makes it.
  readonly profiles: ReadonlyArray<{
    readonly id: string;
    readonly key: string;
    readonly label: string;
    readonly made: boolean;
  }>;
  // Where old Arroxy put downloads: its folder and each profile's own
  // folder and subfolder, as it resolved them.
  readonly folders: ReadonlyArray<string>;
}

// The largest file read; a larger one is `too_large`.
const MAX_BYTES = 1024 * 1024;

// ---- Reading leniently.

const obj = (v: unknown): Obj | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined;
const list = (v: unknown): ReadonlyArray<unknown> => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const int = (v: unknown, lo: number, hi: number): number | undefined =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : undefined;
const pick = <T extends string>(v: unknown, values: ReadonlyArray<T>): T | undefined =>
  values.find((x) => x === v);
const canon = (v: unknown) => JSON.stringify(v ?? null);

/** Whether the contract takes `json` for this layer or patch shape. */
export const takes = (def: Def, json: Obj) => Result.isSuccess(decodeStrict(def, json));

// ---- Paths, compared as the OS compares them.

const api = (platform: string) => (platform === "win32" ? path.win32 : path.posix);
// A path normalized with no separator at its end, in its own case.
const trimmed = (p: string, platform: string) => {
  const a = api(platform);
  let n = a.normalize(p);
  const root = a.parse(n).root;
  while (n.length > root.length && (n.endsWith("/") || (platform === "win32" && n.endsWith("\\"))))
    n = n.slice(0, -1);
  return n;
};
const norm = (p: string, platform: string) => {
  const n = trimmed(p, platform);
  return platform === "win32" || platform === "darwin" ? n.toLowerCase() : n;
};
const samePath = (a: string, b: string, platform: string) =>
  norm(a, platform) === norm(b, platform);
/** Whether `p` is `folder` or under it. */
export const inside = (p: string, folder: string, platform: string) => {
  const a = norm(p, platform);
  const f = norm(folder, platform);
  const sep = api(platform).sep;
  return a === f || a.startsWith(f.endsWith(sep) ? f : f + sep);
};

// A folder in one of the computer's places, as that place by name and the
// folders under it, so it means the same folder on another computer.
// The closest place wins, as Music set inside Downloads does; a folder whose
// name no place can hold, such as one with a `\`, stays a path.  Why: old
// Arroxy kept only paths, and the place is what the user meant.
const placeOf = (p: string, homes: Homes, platform: string): string | undefined => {
  const within = Object.entries(homes)
    .filter(([, home]) => inside(p, home, platform))
    .sort(([, a], [, b]) => norm(b, platform).length - norm(a, platform).length);
  for (const [place, home] of within.slice(0, 1)) {
    // From the path as written, keeping its case where the OS ignores it,
    // past as many folders as the home has, which no case mapping changes.
    const a = api(platform);
    const names = (q: string) => trimmed(q, platform).split(a.sep).filter(Boolean);
    const under = names(p).slice(names(home).length);
    const named = [place, ...under].join("/");
    return isPlace(named) ? named : undefined;
  }
  return undefined;
};

// ---- Old Arroxy's names and values.

// Old Arroxy's template tokens, by what says the same here; `place` pads
// to three digits, as old Arroxy rendered `%(playlist_index)03d`.  Its
// artist was the uploader where a site names none.  Its track was the
// song's name, where `{track}` here is its number: no field holds a song's
// own name, so the title stands in for it.
const tokens: { readonly [old: string]: string } = {
  title: "title",
  uploader: "uploader",
  id: "id",
  date: "date",
  year: "year",
  resolution: "resolution",
  site: "site",
  categories: "category",
  artist: "artist|uploader",
  album: "album",
  track: "title",
  playlist_index: "place:03",
  playlist_title: "list",
  playlist_id: "list_id",
};
const listTokens: ReadonlySet<string> = new Set([
  "playlist_index",
  "playlist_title",
  "playlist_id",
]);
const OLD_TEMPLATE = "{title} [{id}]";
/**
 * A template in the new vocabulary, or undefined when it doesn't fit.  A
 * leading `{playlist_title}/` goes, since General's list level makes that
 * folder already and old Arroxy dropped it for a single video; a list
 * token in any other folder has no place, nor has a track beside a title,
 * which would say the title twice.
 */
export const template = (old: string): string | undefined => {
  if (old.includes("{track}") && old.includes("{title}")) return undefined;
  const t = old.startsWith("{playlist_title}/") ? old.slice("{playlist_title}/".length) : old;
  let out = "";
  let folderHasList = false;
  let listSeen = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === "}") return undefined;
    if (c === "/") {
      if (listSeen) folderHasList = true;
      listSeen = false;
      out += c;
      continue;
    }
    if (c !== "{") {
      out += c;
      continue;
    }
    const end = t.indexOf("}", i);
    if (end < 0) return undefined;
    const name = t.slice(i + 1, end);
    const now = Object.hasOwn(tokens, name) ? tokens[name] : undefined;
    if (now === undefined) return undefined;
    if (listTokens.has(name)) listSeen = true;
    out += `{${now}}`;
    i = end;
  }
  if (folderHasList) return undefined;
  return parseTemplate(out)._tag === "ok" ? out : undefined;
};

// What a person is told of a template that has no form here (`now`), or
// one that names files otherwise: old Arroxy's site was `youtube.com`,
// where a site's name here is `youtube`.  Old Arroxy kept a template of any
// length, so a line quotes only one it could have used.
const TEMPLATE_MAX = 200;
const templateLines = (old: string, now: string | undefined): ReadonlyArray<Left> =>
  now === undefined
    ? [{ code: "template_unfit", ...(old.length > TEMPLATE_MAX ? {} : { template: old }) }]
    : now.includes("{site}")
      ? [{ code: "template_site" }]
      : [];

// Electron's accelerator as the core's hotkey, or undefined when no key or
// modifier of it has a place.  Cmd is primary only on macOS, Ctrl only
// elsewhere.  Old Arroxy's shortcut recorder writes Cmd as `Super`, which
// Electron reads as Cmd on macOS and as the Windows key elsewhere.
const namedKeys: { readonly [lower: string]: string } = {
  space: "Space",
  tab: "Tab",
  enter: "Enter",
  return: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
};
const hotkey = (accel: string, platform: string) => {
  const parts = accel.split("+").map((p) => p.trim().toLowerCase());
  const key = parts.pop() ?? "";
  const modifiers = new Set<string>();
  for (const m of parts) {
    if (m === "commandorcontrol" || m === "cmdorctrl") modifiers.add("primary");
    else if (m === "command" || m === "cmd" || m === "super") {
      if (platform !== "darwin") return undefined;
      modifiers.add("primary");
    } else if (m === "control" || m === "ctrl") {
      if (platform === "darwin") return undefined;
      modifiers.add("primary");
    } else if (m === "alt" || m === "option") modifiers.add("alt");
    else if (m === "shift") modifiers.add("shift");
    else return undefined;
  }
  const f = key.startsWith("f") ? Number(key.slice(1)) : NaN;
  const k =
    key.length === 1 && ((key >= "a" && key <= "z") || (key >= "0" && key <= "9"))
      ? key.toUpperCase()
      : Number.isInteger(f) && f >= 1 && f <= 24 && key === `f${f}`
        ? `F${f}`
        : Object.hasOwn(namedKeys, key)
          ? namedKeys[key]
          : undefined;
  if (k === undefined) return undefined;
  const h = { key: k, modifiers: [...modifiers].sort() };
  // Keys the contract or, on that OS, `hotkeyRefusal` refuses are left behind.
  return takes(DeviceW.patch, { hotkey: h }) && hotkeyRefusal(h, hotkeyOsOf(platform)) === undefined
    ? h
    : undefined;
};

// yt-dlp's rate: digits, an optional fraction and K or M (1024-based).
const rate = (v: string): number | undefined => {
  const unit = v.at(-1)?.toUpperCase();
  const n = v.slice(0, -1);
  if (unit !== "K" && unit !== "M") return undefined;
  const [whole = "", frac, ...more] = n.split(".");
  const digits = (s: string) => s !== "" && [...s].every((c) => c >= "0" && c <= "9");
  if (more.length > 0 || !digits(whole) || (frac !== undefined && !digits(frac))) return undefined;
  return Math.round(Number(n) * (unit === "K" ? 1024 : 1024 * 1024));
};

const day = (v: unknown): string | undefined => {
  if (typeof v !== "string" || v.length !== 10 || v[4] !== "-" || v[7] !== "-") return undefined;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : undefined;
};

// Old Arroxy's built-in profiles at 0.7.4, by their old id: the new
// built-in each became, every English name it ever shipped with (the one
// at 0.7.4 first), its icon and subfolder, and what it downloaded.
type OldMedia = Obj;
const bestPicture = (tier: string): OldMedia => ({
  kind: "video-audio",
  goal: "best-picture",
  tier,
  fileType: "auto",
  audio: { native: { kind: "default" } },
});
const smartTv = (tier: string): OldMedia => ({ ...bestPicture(tier), goal: "smart-tv" });
const tvNames = (q: string, h: string) => [
  `Smart TV ${h}`,
  `Smart TV MP4 ${q}`,
  `Smart TV MP4 ${q} ${h}`,
  `Smart TV H.264 MP4 ${h}`,
];
interface OldBuiltIn {
  readonly id: string;
  readonly key: string;
  readonly names: ReadonlyArray<string>;
  readonly icon: string;
  readonly subfolder: string;
  readonly media: OldMedia;
  readonly shown: boolean;
}
const oldBuiltIns: ReadonlyArray<OldBuiltIn> = (
  [
    ["best-quality", "best", ["Best available", "Best quality"], "video", bestPicture("best")],
    ["best-2160", "2160p", ["4K UHD 2160p", "2160p"], "video", bestPicture("2160")],
    ["best-1440", "1440p", ["QHD 1440p", "1440p"], "video", bestPicture("1440")],
    ["hd-1080", "1080p", ["Full HD 1080p", "HD 1080p"], "video", bestPicture("1080")],
    ["balanced", "720p", ["Balanced 720p", "Balanced"], "controls", bestPicture("720")],
    ["small-file", "480p", ["Small file 480p", "Small file"], "clip", bestPicture("480")],
    [
      "mp4-1080",
      "tv_1080p",
      [...tvNames("Full HD", "1080p"), "MP4 1080p"],
      "video",
      smartTv("1080"),
    ],
    ["mp4-720", "tv_720p", tvNames("HD", "720p"), "video", smartTv("720")],
    ["mp4-480", "tv_480p", tvNames("SD", "480p"), "video", smartTv("480")],
    [
      "audio-only",
      "audio",
      ["Audio only"],
      "audio",
      { kind: "audio-only", audio: { format: "best" } },
    ],
    ["subtitles-only", "subtitles", ["Subtitles only"], "captions", { kind: "subtitles-only" }],
    ["low-240", "240p", ["Low data 240p"], "clip", bestPicture("240")],
    ["low-144", "144p", ["Lowest 144p"], "clip", bestPicture("144")],
  ] as const
).map(([id, code, names, icon, media]) => ({
  id,
  key: `${BUILT_IN_PREFIX}${code}`,
  names,
  icon,
  // Its subfolder was its English name, the Smart TV ones' fuller.
  subfolder: id.startsWith("mp4-") ? names[2]! : names[0]!,
  media,
  shown: !id.startsWith("low-"),
}));
const oldBuiltIn = new Map(oldBuiltIns.map((b) => [b.id, b]));
// A built-in as old Arroxy shipped it, whole, as an override would hold it.
const shippedOld = (b: OldBuiltIn): Obj => ({
  id: b.id,
  icon: b.icon,
  media: b.media,
  subtitles: {
    enabled: b.id === "subtitles-only",
    languages: b.id === "subtitles-only" ? ["en"] : [],
    source: "manual-first",
    mode: "sidecar",
    format: "srt",
  },
  output: { kind: "default" },
  filename: { kind: "default" },
  subfolder: { enabled: true, name: b.subfolder },
  sponsorBlock: { mode: "off", categories: ["sponsor", "selfpromo"] },
  embed: {
    chapters: true,
    metadata: true,
    thumbnail: false,
    description: false,
    thumbnailSidecar: false,
  },
});

// The choices a global download preference leaves to the library types
// that ship their own; the folder, the place on disk the user picked, is
// the exception, kept global.
const typeOwned: ReadonlySet<string> = new Set([...typeOwnedChoices].filter((k) => k !== "folder"));

// ---- A profile's choices.

interface Mapped {
  // Each stated choice; `null` where the profile states "let Arroxy pick",
  // which a new profile leaves unset and a built-in's diff writes.  A key
  // absent was a bad value or isn't the profile's to say.
  readonly choices: { readonly [key: string]: unknown };
  readonly lines: ReadonlyArray<Left>;
  readonly folder?: string;
  readonly subfolder?: string; // when on
}
const sources = {
  "manual-first": "uploaded_first",
  "manual-and-auto": "both",
  "manual-only": "uploaded",
  "auto-only": "automatic",
} as const;
const categories = [
  "sponsor",
  "intro",
  "outro",
  "selfpromo",
  "music_offtopic",
  "preview",
  "filler",
] as const;
const tiers = ["best", "2160", "1440", "1080", "720", "480", "360", "240", "144"] as const;

// A profile saved by 0.4.0 to 0.5.x, as 0.6.0's conversion read it.
const media = (raw: Obj | undefined): Obj | undefined => {
  if (raw === undefined || !("codec" in raw || "tiers" in raw)) return raw;
  const goal = raw["codec"] === "mp4" ? "smart-tv" : "best-picture";
  const audio = obj(raw["audio"]);
  return {
    kind: raw["kind"],
    goal,
    tier: pick(list(raw["tiers"])[0], tiers) ?? "best",
    fileType: goal === "best-picture" && audio?.["format"] === "m4a" ? "mp4" : "auto",
    ...(raw["kind"] === "video-audio" ? { audio: { native: { kind: "default" } } } : {}),
  };
};

const mediaKind = (m: Obj | undefined) =>
  pick(m?.["kind"], ["video-audio", "video-only", "audio-only", "subtitles-only"]);

/**
 * The choices old Arroxy's media settings (`raw`), a profile's or those a
 * queued download took of one, stand for; null where they leave a choice to
 * Arroxy.  A value it can't read is left out.
 */
export const mediaChoices = (raw: unknown): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  const m = media(obj(raw));
  const kind = mediaKind(m);
  const video = kind === "video-audio" || kind === "video-only";
  if (m !== undefined && video) {
    const tier = pick(m["tier"], tiers);
    if (tier !== undefined) out["quality.height"] = tier === "best" ? "any" : Number(tier);
    const goal = pick(m["goal"], ["best-picture", "smart-tv"]);
    const codec = pick(m["videoCodec"], ["vp9", "h264"]);
    // Smart TV is H.264 with Convert on, so a site that serves another codec
    // still gives a file a TV plays; a codec old Arroxy picked converts nothing.
    if (goal === "smart-tv") out["quality.codec"] = "h264";
    else if (goal !== undefined && codec !== undefined) out["quality.codec"] = codec;
    else if (goal !== undefined && m["videoCodec"] == null) out["quality.codec"] = null;
    if (goal !== undefined)
      out["convert.missing"] = goal === "smart-tv" ? true : codec !== undefined ? false : null;
    const fileType = pick(m["fileType"], ["auto", "mp4", "mkv", "webm"]);
    if (fileType !== undefined) out["container.video"] = fileType === "auto" ? null : fileType;
    const hdr = obj(m["hdr"]);
    if (hdr === undefined && m["hdr"] == null) out["quality.hdr"] = null;
    else if (hdr?.["kind"] === "custom") {
      const pref = pick(hdr["preference"], ["sdr", "hdr"]);
      if (pref !== undefined) out["quality.hdr"] = pref === "sdr" ? "avoid" : "prefer";
    }
    if (m["aiUpscaled"] == null) out["quality.aiUpscaled"] = null;
    else if (m["aiUpscaled"] === "allow") out["quality.aiUpscaled"] = "allow";
    // A video with sound states no kind, so it reads the library type's
    // own, as the new built-ins do; a built-in made a video gives its
    // kind way.
    out["kind"] = kind === "video-only" ? "picture" : null;
    if (kind === "video-audio") {
      const native = obj(obj(m["audio"])?.["native"]);
      if (native?.["kind"] === "default") out["quality.channels"] = null;
      else if (native?.["kind"] === "custom") {
        const pref = pick(native["preference"], ["compatible", "surround"]);
        if (pref !== undefined) out["quality.channels"] = pref === "compatible" ? "stereo" : pref;
      }
    }
  } else if (m !== undefined && kind === "audio-only") {
    out["kind"] = "audio";
    const audio = obj(m["audio"]);
    const format = pick(audio?.["format"], ["best", "mp3", "m4a", "opus", "wav"]);
    if (format !== undefined) out["container.audio"] = format === "best" ? null : format;
    const kbps = audio?.["bitrateKbps"];
    if (typeof kbps === "number" && [128, 192, 256, 320].includes(kbps))
      out["audioBitrate"] = String(kbps);
  } else if (kind === "subtitles-only") out["kind"] = "subtitles";
  return out;
};

/**
 * The choices a profile's `subtitles`, `sponsorBlock` and `embed`, or a
 * queued download's written in that shape, stand for in media of `kind`.
 * What isn't there, or can't be read, is left out.
 */
export const extraChoices = (
  p: Obj,
  kind: ReturnType<typeof mediaKind>,
): Readonly<Record<string, unknown>> => {
  const out: Record<string, unknown> = {};
  const video = kind === "video-audio" || kind === "video-only";
  const s = obj(p["subtitles"]);
  const on = kind === "subtitles-only" ? true : bool(s?.["enabled"]);
  if (on === false) {
    out["extras.subtitles"] = false;
    out["embed.subtitles"] = false;
  } else if (on === true && s !== undefined) {
    const mode = pick(s["mode"], ["sidecar", "embed", "subfolder"]);
    const embed = mode === "embed" && video;
    if (kind !== "subtitles-only" && mode !== undefined) {
      out["extras.subtitles"] = !embed;
      out["embed.subtitles"] = embed;
    }
    if (mode !== undefined && !embed)
      out["subtitles.place"] = mode === "subfolder" ? "folder" : "beside";
    const langs = list(s["languages"]);
    if (langs.length > 0 && langs.every((l) => text(l) !== undefined))
      out["subtitles.languages"] = langs.map((l) => text(l));
    const source = pick(s["source"], Object.keys(sources) as Array<keyof typeof sources>);
    if (source !== undefined) out["subtitles.sources"] = sources[source];
    const format = pick(s["format"], ["srt", "vtt", "ass"]);
    if (format !== undefined) out["subtitles.format"] = format;
  }

  // Old Arroxy's editor turned SponsorBlock off, and dropped chapters and
  // the cover, where the media has nothing to hold them.
  const sb = obj(p["sponsorBlock"]);
  const sbMode = pick(sb?.["mode"], ["off", "mark", "remove"]);
  if (video && sbMode !== undefined) {
    out["sponsorBlock.mode"] = sbMode === "remove" ? "cut" : sbMode;
    const cats = list(sb?.["categories"]);
    if (sbMode !== "off" && cats.every((c) => pick(c, categories) !== undefined))
      out["sponsorBlock.categories"] = categories.filter((c) => cats.includes(c));
  }
  const e = obj(p["embed"]);
  const flag = (key: string, v: unknown) => {
    const b = bool(v);
    if (b !== undefined) out[key] = b;
  };
  if (video) flag("embed.chapters", e?.["chapters"]);
  if (kind !== "subtitles-only") {
    flag("embed.tags", e?.["metadata"]);
    flag("embed.cover", e?.["thumbnail"]);
  }
  flag("extras.description", e?.["description"]);
  flag("extras.thumbnail", e?.["thumbnailSidecar"]);
  return out;
};

const mapProfile = (p: Obj, label: string, ctx: Context): Mapped => {
  const out: Record<string, unknown> = {};
  const lines: Array<Left> = [];
  const m = media(obj(p["media"]));
  const kind = mediaKind(m);
  Object.assign(out, mediaChoices(m));
  Object.assign(out, extraChoices(p, kind));

  const output = obj(p["output"]);
  let folder: string | undefined;
  if (output?.["kind"] === "default") out["folder"] = null;
  else if (output?.["kind"] === "fixed") {
    const dir = text(output["dir"]);
    if (dir !== undefined && inside(dir, ctx.oldFolder, ctx.platform))
      lines.push({ code: "inside_old_folder", profile: label, path: dir });
    else if (dir !== undefined) {
      out["folder"] = placeOf(dir, ctx.homes, ctx.platform) ?? dir;
      folder = dir;
    }
  }
  const filename = obj(p["filename"]) ?? { kind: "default" };
  if (filename["kind"] === "default") out["names.item"] = null;
  else if (filename["kind"] === "custom") {
    const t = text(filename["template"]);
    const now = t === undefined ? undefined : template(t);
    if (now !== undefined) out["names.item"] = now;
    if (t !== undefined)
      lines.push(...templateLines(t, now).map((l) => ({ ...l, profile: label })));
  }

  // A value the contract refuses goes, as any bad value.  The folder is
  // named: old Arroxy took it as typed, so one that isn't a full path, such
  // as `Media/Arroxy` or `%USERPROFILE%\Videos`, is the only one it refuses.
  for (const [k, v] of Object.entries(out))
    if (v !== null && !takes(ProfileLayerPatch, { [k]: v })) {
      delete out[k];
      if (k === "folder" && folder !== undefined) {
        lines.push({
          code: "refused",
          profile: label,
          setting: "folder",
          path: folder,
          reason: "relative",
        });
        folder = undefined;
      }
    }
  const sub = obj(p["subfolder"]);
  const subName = sub?.["enabled"] === true ? (text(sub["name"]) ?? "") : undefined;
  return {
    choices: out,
    lines,
    ...(folder === undefined ? {} : { folder }),
    ...(subName === undefined ? {} : { subfolder: subName }),
  };
};

// ---- The translation.

// The question's group of each setting the import writes.
const settingGroup = (key: string): Group =>
  key === "cookies_file" || key === "browser"
    ? "sign_in"
    : key.startsWith("tools.")
      ? "tools"
      : key === "remove_done" || key === "usage_reports"
        ? "preferences"
        : key === "load_limit"
          ? "downloads"
          : "network";

interface Context {
  readonly oldFolder: string;
  readonly platform: string;
  readonly homes: Homes;
}

const failure = (failed: Failed): Translated => ({
  writes: [],
  active: [],
  left: [],
  failed,
  days: {},
  usageReports: false,
  profiles: [],
  folders: [],
});

// A key a profile created by the import is known by: its name's Latin
// letters and digits in lower case, joined by `-`, else its old id's, and
// numbered past the first.
const slug = (s: string, max: number) => {
  let out = "";
  for (const c of s.toLowerCase().slice(0, 64))
    out += (c >= "a" && c <= "z") || (c >= "0" && c <= "9") ? c : "-";
  return out
    .split("-")
    .filter((x) => x !== "")
    .join("-")
    .slice(0, max);
};
const keyOf = (name: string, id: string, taken: Set<string>) => {
  const base = (/[a-z]/i.test(name) ? slug(name, 32) : "") || slug(id, 64) || "profile";
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  taken.add(key);
  return key;
};

const profileRef = (key: string) => ({ _tag: "profile", key });
const settingRef = (key: string) => ({ _tag: "setting", key });
const deviceRef = { _tag: "device", id: THIS_DEVICE };

// Old Arroxy's settings.json as Settings writes and a report.  `read`: the
// file's text, or why it couldn't be read; `homes`: the OS's own folders,
// which tell old Arroxy's shipped Downloads folder; `oldFolder`: the folder
// the file came from, whose paths never become settings; `platform`: the
// core's OS, which says how paths compare (without case on Windows and
// macOS); `taken`: the profile keys this core already has, which no
// profile the import makes takes.
export const translate = (input: {
  readonly read: Read;
  readonly homes: Homes;
  readonly oldFolder: string;
  readonly platform: string;
  readonly taken?: Iterable<string>;
}): Translated => {
  if (input.read._tag === "unreadable") return failure(input.read.reason);
  const raw = input.read.text;
  if (raw.length > MAX_BYTES || Buffer.byteLength(raw, "utf8") > MAX_BYTES)
    return failure("too_large");
  let json: unknown;
  try {
    json = JSON.parse(raw.startsWith("\uFEFF") ? raw.slice(1) : raw);
  } catch {
    return failure("unparsable");
  }
  const file = obj(json);
  if (file === undefined) return failure("unparsable");
  const ctx: Context = { oldFolder: input.oldFolder, platform: input.platform, homes: input.homes };
  const { platform, oldFolder } = ctx;
  const join = api(platform).join;

  // Before 0.3.0 the settings sat at the top level, and before 0.4.0 there
  // were no profiles.
  const flat = !("common" in file);
  const common = flat ? file : (obj(file["common"]) ?? {});
  const hasProfiles = !flat && "profiles" in file;
  const profiles = hasProfiles ? obj(file["profiles"]) : undefined;

  const writes: Array<Write> = [];
  const left: Array<Left> = [];
  const defaults: Record<string, unknown> = {};
  const general: Record<string, unknown> = {};
  const device: Record<string, unknown> = {};
  const counted = { defaults: 0, general: 0, device: 0 };
  let folderCame: string | undefined;

  // A download preference, where rule 2 puts it.
  const choice = (key: string, value: unknown) => {
    const own = typeOwned.has(key);
    if (!takes(own ? TypeLayerPatch : DefaultsLayerPatch, { [key]: value })) return;
    if (own) general[key] = value;
    else defaults[key] = value;
    if (key === "folder") folderCame = value as string;
    else counted[own ? "general" : "defaults"]++;
  };
  const setting = (key: string, value: unknown, more: Partial<Write> = {}) => {
    const w = (SettingW as { readonly [k: string]: { readonly patch: Def } })[key];
    if (w === undefined || !takes(w.patch, { value })) return;
    writes.push({
      op: "edit",
      part: { group: settingGroup(key) },
      // The person's own proxy: whoever answers, leaving it behind would send
      // their downloads out around it.
      item: {
        ref: settingRef(key),
        patch: { value, ...(key === "route" ? { routeOk: true } : {}) } as Obj,
      },
      brings: { settings: 1 },
      lines: [],
      names: { setting: key },
      ...more,
    });
  };
  const pref = (field: string, value: unknown) => {
    if (!takes(DeviceW.patch, { [field]: value })) return;
    device[field] = value;
    counted.device++;
  };
  // A path the core would read on every start, unless it lies in old
  // Arroxy's folder, which the core never reads.
  const ownPath = (key: string, p: string, more: Partial<Write> = {}) => {
    if (inside(p, oldFolder, platform))
      left.push({ code: "inside_old_folder", setting: key, path: p });
    else setting(key, p, more);
  };

  // Usage reports: old Arroxy's off is kept from the first start, whatever
  // the answer (`findOldArroxy`), a malformed switch read as off; on leaves
  // the answer unset, so the place's default applies and an asking place
  // asks (consent.ts).
  const usageReports = !("analyticsEnabled" in common) || common["analyticsEnabled"] === true;

  // The folder: also where old Arroxy put every download.
  const outputDir = text(common["defaultOutputDir"]);
  const oldDownloads = outputDir ?? input.homes.downloads;
  if (outputDir !== undefined && !samePath(outputDir, input.homes.downloads, platform)) {
    if (inside(outputDir, oldFolder, platform))
      left.push({ code: "inside_old_folder", setting: "folder", path: outputDir });
    else {
      choice("folder", placeOf(outputDir, input.homes, platform) ?? outputDir);
      // The report names the folder as the user knows it.
      if (folderCame !== undefined) folderCame = outputDir;
    }
  }
  const tpl = text(common["filenameTemplate"]);
  if (tpl !== undefined && tpl !== OLD_TEMPLATE) {
    const now = template(tpl);
    left.push(...templateLines(tpl, now));
    if (now !== undefined) choice("names.item", now);
  }
  // A playlist's .m3u: on in both unless turned off.
  if (common["writeM3u"] === false) choice("extras.playlist", false);
  // A file last saved before 0.6.0 has no HDR preference, which old
  // Arroxy then read as HDR.
  const hdr = "hdrPreference" in common ? common["hdrPreference"] : "hdr";
  if (hdr === "sdr") choice("quality.hdr", "avoid");
  else if (hdr === "hdr") choice("quality.hdr", "prefer");
  if (common["nativeAudioPreference"] === "surround") choice("quality.channels", "surround");
  // Before 0.4.0 these were the download preferences; later only the batch
  // window's memory of its last run.
  if (!hasProfiles)
    for (const [old, key, shipped] of [
      ["embedChapters", "embed.chapters", true],
      ["embedMetadata", "embed.tags", true],
      ["embedThumbnail", "embed.cover", false],
      ["writeDescription", "extras.description", false],
      ["writeThumbnail", "extras.thumbnail", false],
    ] as const) {
      const v = bool(common[old]);
      if (v !== undefined && v !== shipped) choice(key, v);
    }

  // Read as a typed address is (`readProxyAddress`), kept in its tools' form.
  // One no request can go out on, such as a SOCKS4 one, comes over as it
  // was: every request then waits and says why (routes.ts), where leaving it
  // behind would send them out directly and show the person's own address.
  const proxy = text(common["proxyUrl"]);
  const read = proxy === undefined ? undefined : readProxyAddress(proxy);
  if (read !== undefined)
    setting("route", { _tag: "proxy", url: read._tag === "usable" ? read.tools : proxy });
  const limit = text(common["limitRate"]);
  const bytes = limit === undefined ? undefined : rate(limit);
  if (bytes !== undefined) setting("speed_limit", bytes);
  // How many at once and how gently stay behind and start as this core's
  // own: it paces sites and fills its slots by other rules than old Arroxy's,
  // so the old numbers would do something else here.
  const pacing = pick(common["networkPacingPreset"], ["off", "careful", "custom"]);
  const ownPace = (
    [
      ["downloadConnections", 0, 16, 0],
      ["concurrentDownloads", 1, 8, 1],
      ["concurrentProbes", 1, 4, 2],
    ] as const
  ).some(([old, lo, hi, shipped]) => (int(common[old], lo, hi) ?? shipped) !== shipped);
  if (pacing !== undefined || ownPace) left.push({ code: "own_pace" });
  if ((int(common["autoRetryAttempts"], 1, 10) ?? 0) > 0) left.push({ code: "retry_count" });
  // How much of a long list loads, which means the same here.
  const listItems = int(common["playlistProbeLimit"], 1, 5000);
  if (listItems !== undefined && listItems !== 100) setting("load_limit", listItems);
  if (common["autoRemoveCompleted"] === true) setting("remove_done", true);

  const tools = obj(common["binaryOverrides"]);
  const ytDlp = text(tools?.["ytDlp"]);
  const ffmpeg = text(tools?.["ffmpeg"]);
  const ffprobe = text(tools?.["ffprobe"]);
  if (ytDlp !== undefined) ownPath("tools.yt-dlp", ytDlp);
  if (ffmpeg !== undefined) ownPath("tools.ffmpeg", ffmpeg);
  // The core runs the ffprobe beside its FFmpeg, never one of its own.
  if (
    ffprobe !== undefined &&
    (ffmpeg === undefined ||
      !samePath(api(platform).dirname(ffprobe), api(platform).dirname(ffmpeg), platform))
  ) {
    if (inside(ffprobe, oldFolder, platform))
      left.push({ code: "inside_old_folder", path: ffprobe });
    else left.push({ code: "ffprobe_only", path: ffprobe });
  }

  // The sign-in source old Arroxy used; the other key stays whatever the
  // mode.  Before 0.3.1 `cookiesEnabled` said whether the file was used.
  const cookiesFile = text(common["cookiesPath"]);
  const mode =
    "cookiesMode" in common
      ? pick(common["cookiesMode"], ["off", "file", "browser", "explore"])
      : common["cookiesEnabled"] === true && cookiesFile !== undefined
        ? "file"
        : "off";
  if (mode === "file" && cookiesFile !== undefined)
    ownPath("cookies_file", cookiesFile, { brings: { signInSource: true } });
  const browser = pick(common["cookiesBrowser"], [
    "firefox",
    "chromium",
    "chrome",
    "brave",
    "edge",
    "safari",
    "vivaldi",
  ]);
  if (mode === "browser" && browser !== undefined)
    setting(
      "browser",
      { name: browser },
      {
        brings: { signInSource: true, browser },
        lines: [{ code: "browser_sites" }],
      },
    );

  if (common["clipboardWatchEnabled"] === false) pref("clipboardWatch", false);
  if (common["hotkeyEnabled"] === false) pref("hotkeyOn", false);
  const accel = text(common["hotkeyAccelerator"]);
  if (accel !== undefined && accel !== "CommandOrControl+Shift+D") {
    const h = hotkey(accel, platform);
    if (h === undefined) left.push({ code: "hotkey_unfit" });
    else if (canon(h) !== canon({ key: "D", modifiers: ["primary", "shift"] })) pref("hotkey", h);
  }
  if (common["closeBehavior"] === "quit") pref("closeToTray", false);
  else if (common["closeBehavior"] === "tray") pref("closeToTray", true);
  const theme = pick(common["uiTheme"], ["light", "dark"]);
  if (theme !== undefined) pref("theme", theme);
  if (styleOf(common) === "aurora") {
    pref("lightTheme", wearAurora.lightTheme);
    // One look to the person who had it, so it counts once.
    device["darkTheme"] = wearAurora.darkTheme;
  }
  const zoom = common["uiZoom"];
  if (typeof zoom === "number" && zoom !== 1) pref("zoom", Math.round(zoom * 100));
  const language = text(common["language"]);
  if (language !== undefined) pref("language", language);
  // Explore's search engine, saved from 0.7.1; absent is DuckDuckGo.
  const engine = pick(common["exploreSearchEngine"], ["brave", "google", "bing", "youtube"]);
  if (engine !== undefined) pref("searchEngine", engine);

  const layerWrite = (
    ref: Obj,
    choices: Obj,
    count: number,
    folder: string | undefined,
    name: string,
  ) => {
    if (Object.keys(choices).length > 0)
      writes.push({
        op: "edit",
        part: { group: "downloads" },
        item: { ref, patch: { choices } },
        brings: { settings: count, ...(folder === undefined ? {} : { folder }) },
        lines: [],
        names: { setting: name },
      });
  };
  layerWrite({ _tag: "defaults" }, defaults, counted.defaults, folderCame, "defaults");
  layerWrite(
    { _tag: "defaults", libraryType: "general" },
    general,
    counted.general,
    undefined,
    "defaults.general",
  );
  if (counted.device > 0)
    writes.push({
      op: "edit",
      part: { group: "preferences" },
      item: { ref: deviceRef, patch: device },
      brings: { settings: counted.device },
      lines: [],
      names: { setting: "device" },
    });

  // ---- Profiles.
  const folders: Array<string> = [oldDownloads];
  const whereTo = (m: Mapped, name: string) => {
    const base = m.folder ?? oldDownloads;
    folders.push(base);
    if (m.subfolder !== undefined) folders.push(join(base, m.subfolder || name));
  };
  // From 0.7.3 on, a name on a built-in is one the user typed.
  const named = common["builtinProfileNamesMigrated"] === true;
  const shown = obj(profiles?.["enabledOverrides"]) ?? {};
  // Each profile's new key by its old id, in old Arroxy's catalog order:
  // built-ins, then custom ones in their array's order.
  const keyByOld = new Map<string, string>(oldBuiltIns.map((b) => [b.id, b.key]));
  const known: Array<Translated["profiles"][number]> = [];
  const removed = new Set<string>(); // removed once the import is done
  const notShown = new Set<string>(); // removed already, a shipped-removed built-in
  const labels = new Map<string, string>(); // each profile as the user knew it
  const profileWrites: Array<Write> = [];
  const removals: Array<Write> = [];
  // A profile's own left-behind lines ride on its write, so a profile
  // Settings refused is named once, by its refusal.
  const profileWrite = (w: Write, lines: ReadonlyArray<Left>) => {
    if (Object.keys(w.item.patch).length === 0) left.push(...lines);
    else profileWrites.push({ ...w, lines: [...w.lines, ...lines] });
  };

  const overrides = new Map<string, Obj>();
  for (const o of list(profiles?.["overrides"])) {
    const p = obj(o);
    const id = p?.["id"];
    if (p !== undefined && typeof id === "string" && oldBuiltIn.has(id) && !overrides.has(id))
      overrides.set(id, p);
  }
  for (const b of oldBuiltIns) {
    const o = overrides.get(b.id);
    const oldName = text(o?.["name"]);
    const userName =
      oldName !== undefined && (named || !b.names.includes(oldName)) && oldName.length <= 80
        ? oldName
        : undefined;
    const label = userName ?? b.names[0]!;
    labels.set(b.key, label);
    known.push({ id: b.id, key: b.key, label, made: false });
    const base = mapProfile(shippedOld(b), label, ctx);
    const mine = o === undefined ? base : mapProfile(o, label, ctx);
    whereTo(mine, b.subfolder);
    const own = builtIns.get(b.key)?.values ?? {};
    const choices: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(mine.choices)) {
      if (canon(v) === canon(base.choices[k])) continue;
      if (v === null) {
        if (k in own) choices[k] = "inherit";
      } else if (canon(own[k]) !== canon(v)) choices[k] = v;
    }
    const patch: Record<string, unknown> = {};
    if (Object.keys(choices).length > 0) patch["choices"] = choices;
    if (userName !== undefined) patch["name"] = userName;
    const lines = [...mine.lines];
    const icon = o?.["icon"];
    if (icon !== undefined && icon !== b.icon) {
      if (typeof icon === "string" && takes(ProfileW.patch, { icon })) patch["icon"] = icon;
      else lines.push({ code: "icon_unfit", profile: label });
    }
    if (mine.subfolder !== undefined && mine.subfolder !== "" && mine.subfolder !== b.subfolder)
      lines.push({ code: "profile_subfolder", profile: label });
    // Whether one is shown comes from `enabledOverrides` alone, never from
    // the `enabled` an override carries.
    const show = bool(shown[b.id]) ?? b.shown;
    if (show && !b.shown) patch["restore"] = true;
    profileWrite(
      {
        op: "edit",
        part: { profile: b.id },
        item: { ref: profileRef(b.key), patch },
        // A profile only shown again counts as brought, as its row ticks it.
        brings: Object.keys(patch).length > 0 ? { profiles: 1 } : {},
        lines: [],
        names: { profile: label },
      },
      lines,
    );
    if (!show && b.shown) {
      removed.add(b.key);
      removals.push({
        op: "remove",
        part: { profile: b.id },
        item: { ref: profileRef(b.key), patch: {} },
        brings: { profiles: 1 },
        lines: [],
        names: { profile: label },
      });
    } else if (!show) notShown.add(b.key);
  }

  const taken = new Set<string>(input.taken);
  const customKeys: Array<string> = [];
  for (const c of list(profiles?.["custom"])) {
    const p = obj(c);
    const id = p?.["id"];
    if (p === undefined || typeof id !== "string" || keyByOld.has(id)) continue;
    const name = text(p["name"]);
    const key = keyOf(name ?? "", id, taken);
    keyByOld.set(id, key);
    customKeys.push(key);
    const label = name !== undefined && name.length <= 80 ? name : key;
    labels.set(key, label);
    known.push({ id, key, label, made: true });
    const mapped = mapProfile(p, label, ctx);
    whereTo(mapped, label);
    const lines = [...mapped.lines];
    if (mapped.subfolder !== undefined && mapped.subfolder !== "")
      lines.push({ code: "profile_subfolder", profile: label });
    const icon = p["icon"];
    const iconFits = typeof icon === "string" && takes(ProfileW.patch, { icon });
    if (icon !== undefined && !iconFits) lines.push({ code: "icon_unfit", profile: label });
    const choices = Object.fromEntries(
      Object.entries(mapped.choices).filter(([, v]) => v !== null),
    );
    profileWrite(
      {
        op: "edit",
        part: { profile: id },
        item: {
          ref: profileRef(key),
          patch: { new: true, name: label, ...(iconFits ? { icon } : {}), choices },
        },
        brings: { profiles: 1 },
        lines: [],
        names: { profile: label },
        creates: key,
      },
      lines,
    );
    if (p["enabled"] === false) {
      removed.add(key);
      removals.push({
        op: "remove",
        part: { profile: id },
        item: { ref: profileRef(key), patch: {} },
        brings: {},
        lines: [],
        names: { profile: label },
        needs: [key],
      });
    }
  }
  const isCustom = new Set(customKeys);

  // The order old Arroxy showed: its saved order, unknown ids skipped, then
  // what it didn't place, built-ins first, each in catalog order.  Each
  // profile shown when they are placed takes its place after the one
  // before it.
  const wanted = new Set<string>();
  for (const id of list(profiles?.["order"])) {
    const key = typeof id === "string" ? keyByOld.get(id) : undefined;
    if (key !== undefined) wanted.add(key);
  }
  for (const key of [...oldBuiltIns.map((b) => b.key), ...customKeys]) wanted.add(key);
  const order = [...wanted].filter((k) => !notShown.has(k));
  const idOf = new Map(known.map((p) => [p.key, p.id]));
  const placeWrites = order.map((key): Write => ({
    op: "edit",
    part: { profile: idOf.get(key) ?? key },
    item: { ref: profileRef(key), patch: { place: "first" } },
    brings: {},
    lines: [],
    names: { profile: labels.get(key) ?? key },
    places: key,
    ...(isCustom.has(key) ? { needs: [key] } : {}),
  }));

  // The active profile, as old Arroxy downloaded with it: a hidden one, or
  // a custom one it no longer had, gave way to Balanced, and a hidden
  // Balanced to the first shown.
  const active = obj(profiles?.["active"]);
  const activeId = typeof active?.["id"] === "string" ? active["id"] : undefined;
  const activeKey =
    activeId === undefined
      ? undefined
      : active?.["kind"] === "custom"
        ? isCustom.has(keyByOld.get(activeId) ?? "")
          ? keyByOld.get(activeId)
          : undefined
        : oldBuiltIn.has(activeId)
          ? keyByOld.get(activeId)
          : undefined;
  const activeOrder = [
    ...new Set([...(activeKey === undefined ? [] : [activeKey]), BALANCED, ...order]),
  ].filter((k) => !removed.has(k) && !notShown.has(k));

  const first = day(common["firstHeartbeatDay"]);
  const last = day(common["lastHeartbeatDay"]);
  left.push({ code: "queue" }, { code: "history" }, { code: "explore_sign_ins" });
  if (common["exploreEnabled"] === false) left.push({ code: "explore_hidden" });
  const seen = new Set<string>();
  return {
    writes: [...writes, ...profileWrites, ...placeWrites, ...removals],
    active: activeOrder,
    left,
    days: { ...(first === undefined ? {} : { first }), ...(last === undefined ? {} : { last }) },
    usageReports,
    profiles: known,
    // Never a folder inside old Arroxy's own, which nothing reads again.
    folders: folders.filter((f) => {
      const n = norm(f, platform);
      if (seen.has(n) || inside(f, oldFolder, platform)) return false;
      seen.add(n);
      return true;
    }),
  };
};

// ---- Writing it.

// Why Settings refused a write, or undefined when it landed: its code,
// or for a file Arroxy can't run or one not there, why and the path; with
// the command a person runs instead, where it is theirs alone to set.
const refusal = (w: Written): Pick<Left, "reason" | "path" | "command"> | undefined => {
  if (w._tag === "invalid") return { reason: "invalid" };
  if (w._tag === "stale") return { reason: "changed_since" };
  if (w.results[0]?.outcome !== "refused") return undefined;
  const skip = w.results[0].skipped[0];
  const params = skip?.["params"] as Obj | undefined;
  if (
    skip?.["code"] === "no_file_at" &&
    typeof params?.["path"] === "string" &&
    typeof params["why"] === "string"
  )
    return { reason: params["why"], path: params["path"] };
  return skip?.["code"] === "not_a_tool_file" && typeof params?.["why"] === "string"
    ? {
        reason: params["why"],
        ...(typeof params["path"] === "string" ? { path: params["path"] } : {}),
      }
    : {
        // What is left says why in its reason and command alone, which a tool's
        // own file an agent brings shares with whatever else is the person's.
        reason:
          skip?.["code"] === "person_sets_tool"
            ? "this_device_only"
            : String(skip?.["code"] ?? "refused"),
        ...(typeof params?.["command"] === "string" ? { command: params["command"] } : {}),
      };
};

// What a write leaves of itself once what the user already set here is
// taken out, and what it took out, named `kept_yours`.  `before`: what was
// set before the import wrote anything.
interface Before {
  readonly settings: ReadonlySet<string>;
  readonly layers: { readonly global: Obj; readonly general: Obj };
  readonly device: Obj;
  readonly activeChosen: boolean;
  readonly profiles: ReadonlySet<string>;
}
const yours = (
  w: Write,
  before: Before,
): { readonly write?: Write; readonly kept: ReadonlyArray<Left> } => {
  const ref = w.item.ref;
  const tag = ref["_tag"];
  if (tag === "setting") {
    const key = String(ref["key"]);
    return before.settings.has(key)
      ? { kept: [{ code: "kept_yours", setting: key }] }
      : { write: w, kept: [] };
  }
  if (tag === "profile") {
    const key = String(ref["key"]);
    return before.profiles.has(key) ? { kept: [] } : { write: w, kept: [] };
  }
  const isLayer = tag === "defaults";
  const fields = isLayer ? ((w.item.patch["choices"] ?? {}) as Obj) : w.item.patch;
  const set = isLayer
    ? ref["libraryType"] === undefined
      ? before.layers.global
      : before.layers.general
    : before.device;
  // A look is one thing: Aurora comes whole, or not at all over one picked here.
  const looks = !isLayer && wornBy(before.device) !== "own";
  const kept: Array<Left> = [];
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields))
    if (k in set || (looks && k in wearAurora)) kept.push({ code: "kept_yours", setting: k });
    else rest[k] = v;
  if (kept.length === 0) return { write: w, kept: [] };
  const keys = Object.keys(rest);
  if (keys.length === 0) return { kept };
  const { folder, ...brings } = w.brings;
  return {
    kept,
    write: {
      ...w,
      item: { ...w.item, patch: isLayer ? { ...w.item.patch, choices: rest } : rest },
      brings: {
        ...brings,
        settings: keys.filter((k) => k !== "folder" && k !== "darkTheme").length,
        ...(folder !== undefined && "folder" in rest ? { folder } : {}),
      },
    },
  };
};

// Writes a translation through Settings, one item per write, as this
// computer's device with client `core`, and answers the report: what came
// over and what stayed, a write Settings refused named as `refused` with
// its reason.  What the user already set here stays theirs, since the
// import waits for their answer: a setting with a value, a choice a layer
// sets, a preference this device holds, a built-in profile anyone wrote
// (all its writes skipped), and the active profile once a client picked
// one, each named `kept_yours`.  A write that needs a profile whose
// creation was refused is skipped, a place goes after the last profile
// placed, and the active profile is the first of the translation's choices
// that was made, none when none was.  What an answer from an AI agent over
// MCP or from a paired device (`by`) may not set, such as the person's own
// tools, Settings refuses and it stays behind.  It runs no savepoint: its
// caller does.  `browser`: the browser whose sign-ins came over, which no site
// reads until the user chooses the sites.
export const apply = (
  settings: Settings,
  t: Translated,
  at: Micros,
  by: ImportBy = { client: "core", own: true },
): Effect.Effect<{ readonly report: Imported; readonly browser?: string }, unknown> =>
  Effect.gen(function* () {
    const came: { settings: number; profiles: number; signInSource: boolean; folder?: string } = {
      settings: 0,
      profiles: 0,
      signInSource: false,
    };
    if (t.failed !== undefined) return { report: { came, left: [], failed: t.failed } };
    let browser: string | undefined;
    const device = yield* settings.thisDevice;
    // A paired device's name isn't known here, only that it isn't this one.
    const who = {
      device: by.own ? device : "",
      client: by.client === "mcp" ? by.client : "core",
    };
    const o = { dryRun: false, who, at, keepProxy: true } as const;
    const left: Array<Left> = [...t.left];
    const notMade = new Set<string>();
    let placed: string | undefined; // the last profile placed
    // Where a profile's place write puts it: after the first profile `after`
    // names that shows here, since Settings places none beside a hidden one,
    // or, with no `after`, after the last one placed.
    const placeOf = (w: Write) =>
      Effect.gen(function* () {
        const shown = w.after === undefined ? [] : yield* settings.profileKeys();
        const anchor =
          w.after === undefined
            ? placed
            : w.after.find((k) => !notMade.has(k) && shown.includes(k));
        return anchor === undefined ? "first" : { after: anchor };
      });

    const settingKeys = t.writes.flatMap((w) =>
      w.item.ref["_tag"] === "setting" ? [String(w.item.ref["key"])] : [],
    );
    const builtInKeys = [
      ...new Set(
        t.writes.flatMap((w) =>
          w.item.ref["_tag"] === "profile" && w.creates === undefined && w.needs === undefined
            ? [String(w.item.ref["key"])]
            : [],
        ),
      ),
    ];
    const thisDevice = yield* settings.deviceRecord(device, device);
    const before: Before = {
      settings: new Set(
        yield* Effect.filter(settingKeys, (k) =>
          Effect.map(settings.read(k), (r) => r.value !== undefined),
        ),
      ),
      layers: {
        global: (yield* settings.defaultsRecord()).spec.choices ?? {},
        general: (yield* settings.defaultsRecord("general")).spec.choices ?? {},
      },
      device: thisDevice?.spec ?? {},
      activeChosen: thisDevice?.activeProfileStamp !== undefined,
      profiles: new Set(yield* Effect.filter(builtInKeys, settings.profileWritten)),
    };
    for (const key of before.profiles)
      left.push({
        code: "kept_yours",
        profile: t.profiles.find((p) => p.key === key)?.label ?? key,
      });

    const activeWrite: Write | undefined =
      t.active.length === 0
        ? undefined
        : {
            op: "edit",
            part: { group: "preferences" },
            item: { ref: deviceRef, patch: {} },
            brings: {},
            lines: [],
            names: { setting: "device" },
          };
    if (activeWrite !== undefined && before.activeChosen)
      left.push({ code: "kept_yours", setting: "activeProfile" });
    // The device's profile is set before the removals, which move a device off
    // a profile they remove: it is never on one by then, so no removal reports it.
    const removals = t.writes.filter((w) => w.op === "remove");
    const order = [
      ...t.writes.filter((w) => w.op !== "remove"),
      ...(activeWrite === undefined || before.activeChosen ? [] : [activeWrite]),
      ...removals,
    ];
    const counted = new Set<string>();
    for (const planned of order) {
      if (planned.needs?.some((k) => notMade.has(k)) === true) continue;
      const mine = planned === activeWrite ? { write: planned, kept: [] } : yours(planned, before);
      left.push(...mine.kept);
      const w = mine.write;
      if (w === undefined) continue;
      const active = t.active.find((k) => !notMade.has(k));
      if (w === activeWrite && active === undefined) continue;
      const item =
        w === activeWrite
          ? {
              ref: { _tag: "device", id: device },
              patch: { activeProfile: active },
            }
          : w.places !== undefined
            ? { ...w.item, patch: { place: yield* placeOf(w) } }
            : w.item.ref["_tag"] === "device" && w.item.ref["id"] === THIS_DEVICE
              ? { ...w.item, ref: { _tag: "device", id: device } }
              : w.item;
      const why = refusal(
        w.op === "remove"
          ? yield* settings.remove([{ ref: item.ref }], o)
          : yield* settings.write([item], o),
      );
      if (why !== undefined) {
        left.push({ code: "refused", ...w.names, ...why });
        if (w.creates !== undefined) notMade.add(w.creates);
        continue;
      }
      if (w.places !== undefined) placed = w.places;
      came.settings += w.brings.settings ?? 0;
      // A profile counts once, however many of its writes landed, as a
      // built-in changed and hidden.
      if (w.brings.profiles !== undefined && "profile" in w.part) {
        if (!counted.has(w.part.profile)) came.profiles += w.brings.profiles;
        counted.add(w.part.profile);
      } else came.profiles += w.brings.profiles ?? 0;
      came.signInSource ||= w.brings.signInSource === true;
      if (w.brings.folder !== undefined) came.folder = w.brings.folder;
      if (w.brings.browser !== undefined) browser = w.brings.browser;
      left.push(...w.lines);
    }
    // Every link had one profile there: none gets another until they say so, as
    // for one who updates from an Arroxy that had no lines.
    yield* settings.offerLines;
    return { report: { came, left }, ...(browser === undefined ? {} : { browser }) };
  });

// ---- The question: what would come over, and what the user ticks.

// What the question ticks a left-behind line by: the group a setting's
// line belongs to, or the old profile it names; none for what stays
// whatever is ticked, such as the queue.
const partOfLine = (l: Left, t: Translated): Part | undefined => {
  if (l.profile !== undefined) {
    const p = t.profiles.find((x) => x.label === l.profile);
    return p === undefined ? undefined : { profile: p.id };
  }
  switch (l.code) {
    case "ffprobe_only":
      return { group: "tools" };
    case "hotkey_unfit":
      return { group: "preferences" };
    case "template_unfit":
    case "template_site":
      return { group: "downloads" };
    case "inside_old_folder":
      return l.setting === undefined
        ? { group: "tools" }
        : { group: l.setting === "folder" ? "downloads" : settingGroup(l.setting) };
    default:
      return undefined;
  }
};
/** What the user ticks: groups of settings and old profiles by their old ids. */
export interface Ticked {
  readonly groups: ReadonlyArray<string>;
  readonly profiles: ReadonlyArray<string>;
}

/**
 * The translation cut to what `pick` ticks: its writes and their lines,
 * the lines of what it ticks and those that stay whatever is ticked.  The
 * active profile comes only with the profile old Arroxy downloaded with:
 * with it unticked, this device keeps the profile it has here.
 */
export const picked = (t: Translated, pick: Ticked): Translated => {
  const ticks = (part: Part | undefined) =>
    part === undefined ||
    ("group" in part ? pick.groups.includes(part.group) : pick.profiles.includes(part.profile));
  const idOf = (key: string) => t.profiles.find((p) => p.key === key)?.id;
  const lead = t.active[0];
  const leadId = lead === undefined ? undefined : idOf(lead);
  const keepActive = leadId !== undefined && pick.profiles.includes(leadId);
  // A ticked profile goes after the nearest profile before it in old
  // Arroxy's order that exists here, a built-in or a custom one it makes;
  // `apply` passes over one hidden here.
  const stays: Array<string> = [];
  const writes: Array<Write> = [];
  for (const w of t.writes) {
    if (w.places !== undefined) {
      if (ticks(w.part)) writes.push({ ...w, after: stays.toReversed() });
      if (w.needs === undefined || ticks(w.part)) stays.push(w.places);
    } else if (ticks(w.part)) writes.push(w);
  }
  return {
    ...t,
    writes,
    left: t.left.filter((l) => ticks(partOfLine(l, t))),
    active: keepActive && lead !== undefined ? [lead] : [],
  };
};

type Change = ImportQuestion["groups"][number]["changes"][number];

// The groups of settings, in the order the question lists them.
const groupOrder: ReadonlyArray<Group> = [
  "downloads",
  "network",
  "preferences",
  "sign_in",
  "tools",
];

/** The import's question in the contract's terms (`ImportRecord`'s fields). */
export const previewOf = (t: Translated): ImportQuestion => {
  const groups = new Map<Group, { changes: Array<Change>; left: Array<Left> }>();
  const groupOf = (g: Group) => {
    let entry = groups.get(g);
    if (entry === undefined) groups.set(g, (entry = { changes: [], left: [] }));
    return entry;
  };
  const profileLines = new Map<string, Array<Left>>();
  const brought = new Set<string>();
  const hidden = new Set<string>();
  // A built-in whose choices, name or icon it changes, and one it only
  // shows again.
  const changed = new Set<string>();
  const restored = new Set<string>();
  // The download choices the groups bring, each to your defaults or to
  // General's (`choice`), and what the import sets on each profile.
  const bringing = new Map<string, unknown>();
  const setOn = new Map<string, Obj>();
  for (const w of t.writes) {
    if (w.op === "remove" || w.places !== undefined) continue;
    const choices = (w.item.patch["choices"] ?? {}) as Obj;
    if ("profile" in w.part) setOn.set(w.part.profile, choices);
    else if (w.item.ref["_tag"] === "defaults")
      for (const [k, v] of Object.entries(choices)) bringing.set(k, v);
  }
  // What the groups bring that a profile's downloads read otherwise: the
  // profile sits above both layers.
  const overOf = (p: Translated["profiles"][number]) => {
    const own = resolveProfile(builtIns.get(p.key), setOn.get(p.id) ?? {}).values;
    return [...bringing]
      .filter(([k, v]) => k in own && canon(own[k]) !== canon(v))
      .map(([key]) => ({ key, value: own[key] as Change["value"] }));
  };
  for (const w of t.writes) {
    if ("profile" in w.part) {
      const id = w.part.profile;
      if (w.places === undefined && w.op !== "remove" && w.creates === undefined) {
        const keys = Object.keys(w.item.patch);
        if (keys.some((k) => k !== "restore")) changed.add(id);
        if (w.item.patch["restore"] === true) restored.add(id);
      }
      if (w.op === "remove") hidden.add(id);
      else if (w.places === undefined && (w.creates !== undefined || w.brings.profiles === 1))
        brought.add(id);
      else if (w.places === undefined && Object.keys(w.item.patch).length > 0) brought.add(id);
      profileLines.set(id, [...(profileLines.get(id) ?? []), ...w.lines]);
      continue;
    }
    const g = groupOf(w.part.group);
    g.left.push(...w.lines);
    const ref = w.item.ref;
    const patch = w.item.patch;
    if (ref["_tag"] === "setting")
      g.changes.push({
        on: "setting",
        key: String(ref["key"]),
        value: (ref["key"] === "route"
          ? routeShown(patch["value"] as RouteSetting)
          : patch["value"]) as Change["value"],
      });
    else if (ref["_tag"] === "defaults")
      for (const [key, value] of Object.entries((patch["choices"] ?? {}) as Obj))
        g.changes.push({
          on: ref["libraryType"] === undefined ? "defaults" : "general",
          key,
          value: value as Change["value"],
        });
    else
      for (const [key, value] of Object.entries(patch))
        g.changes.push({ on: "device", key, value: value as Change["value"] });
  }
  const left: Array<Left> = [];
  for (const l of t.left) {
    const part = partOfLine(l, t);
    if (part === undefined) left.push(l);
    else if ("group" in part) groupOf(part.group).left.push(l);
    else profileLines.set(part.profile, [...(profileLines.get(part.profile) ?? []), l]);
  }
  const lead = t.active[0];
  // Old Arroxy's active profile always has its row, a built-in it never
  // changed included: ticked, it becomes this device's.
  const shown = t.profiles.filter((p) => brought.has(p.id) || hidden.has(p.id) || p.key === lead);
  // A profile with nothing to bring names what it left among the rest.
  for (const p of t.profiles) if (!shown.includes(p)) left.push(...(profileLines.get(p.id) ?? []));
  return {
    groups: groupOrder.flatMap((g) => {
      const e = groups.get(g);
      return e === undefined || (e.changes.length === 0 && e.left.length === 0)
        ? []
        : [{ group: g, changes: e.changes, left: e.left }];
    }),
    profiles: shown.map((p) => {
      const over = overOf(p);
      return {
        id: p.id,
        name: p.label,
        profile: p.key as ImportQuestion["profiles"][number]["profile"],
        made: p.made,
        changes: changed.has(p.id),
        hidden: hidden.has(p.id),
        shown: restored.has(p.id),
        active: p.key === lead,
        ...(over.length === 0 ? {} : { over }),
        left: profileLines.get(p.id) ?? [],
      };
    }),
    left,
    ...(t.failed === undefined ? {} : { failed: t.failed }),
  };
};

// ---- Running it once, as the new database's on-create hook.

// The file old Arroxy kept its settings in, in its folder.
const FILE = "settings.json";
// The import's own limit: on the first start, around finding and reading
// old Arroxy's file, well inside the database's backstop (db.ts,
// `ON_CREATE_LIMIT`), so the start goes on past it; at the answer, around
// the read.
export const IMPORT_LIMIT = Duration.seconds(10);
// The answer's limit around its writes, so a tool file's check that hangs
// never holds the database: well above the two tool files and the cookies
// file it may check, each on a drive that may take Host's 5 s to count as
// offline, after which Settings refuses a tool's file, takes the cookies
// file, and the rest still land.
export const ANSWER_WRITE_LIMIT = Duration.seconds(30);
const nothing = { settings: 0, profiles: 0, signInSource: false };

// The settings file's text, or why it can't be read: never an error.
const readSettings = (files: Pick<Files, "read">, file: string): Effect.Effect<Read> =>
  files.read(file, MAX_BYTES + 1).pipe(
    Effect.map((b): Read => {
      if (b === undefined) return { _tag: "unreadable", reason: "gone" };
      if (b.length > MAX_BYTES) return { _tag: "unreadable", reason: "too_large" };
      return { _tag: "text", text: b.toString("utf8") };
    }),
    Effect.catch((e) => {
      const code = (e as { readonly code?: unknown } | undefined)?.code;
      const reason: Unreadable =
        code === "EACCES" || code === "EPERM"
          ? "permission"
          : code === "EISDIR"
            ? "not_a_file"
            : "io";
      return Effect.succeed<Read>({ _tag: "unreadable", reason });
    }),
  );

/** The style old Arroxy, whose folder is `place`, was in; Aurora where its settings don't say, as it shipped. */
export const oldStyle = (files: Pick<Files, "read">, place: string): Effect.Effect<OldStyle> =>
  readSettings(files, path.join(place, FILE)).pipe(
    Effect.map((r): OldStyle => {
      const common =
        r._tag !== "text"
          ? undefined
          : Result.getOrUndefined(Result.try(() => obj(obj(JSON.parse(r.text))?.["common"])));
      return common === undefined ? "unknown" : styleOf(common);
    }),
    Effect.timeoutOption(IMPORT_LIMIT),
    Effect.map(Option.getOrElse((): OldStyle => "unknown")),
  );

/**
 * Whether the person had turned Explore off in old Arroxy, whose folder is
 * `place`; no where its settings can't be read or don't say.
 */
export const exploreWasOff = (files: Pick<Files, "read">, place: string): Effect.Effect<boolean> =>
  readSettings(files, path.join(place, FILE)).pipe(
    Effect.map((r) => {
      if (r._tag !== "text") return false;
      const enabled = Result.getOrUndefined(
        Result.try((): unknown => obj(obj(JSON.parse(r.text))?.["common"])?.["exploreEnabled"]),
      );
      return enabled === false;
    }),
    Effect.timeoutOption(IMPORT_LIMIT),
    Effect.map(Option.getOrElse(() => false)),
  );

/**
 * What a new database records of old Arroxy, as the hook `openDatabase`
 * runs once while it builds it: the first of `places` (old Arroxy's
 * folders) that holds `settings.json`, a place whose check fails or never
 * ends counting as holding it, and from the file, read within
 * `IMPORT_LIMIT`, the install's heartbeat days.  With a place, Host's
 * upgrade seed (What's new due, asking the import's question, the install
 * of known or unknown age); with none, nothing.  It writes one setting: old
 * Arroxy's usage reports turned off, or in a file that can't be read, stay
 * off from the first start, whatever the answer, since a user who said no there never said yes here; nothing
 * else comes over until the user answers (`readOldArroxy`, `apply`).
 */
export const findOldArroxy =
  (o: {
    readonly places: ReadonlyArray<string>;
    readonly platform: NodeJS.Platform;
    readonly homes: Effect.Effect<Homes>;
    readonly files: Pick<Files, "lstat" | "read">;
    readonly at: Micros;
  }): OnCreate =>
  (sql: SqlClient.SqlClient) =>
    Effect.gen(function* () {
      // The place found, or the one being checked when the limit came.
      let place: string | undefined;
      let found = false;
      let days: Translated["days"] = {};
      // Off too where the file can't be read, as it may say so.
      let reportsOff = true;
      const run = Effect.gen(function* () {
        for (const p of o.places) {
          place = p;
          const entry = yield* o.files
            .lstat(path.join(p, FILE))
            .pipe(Effect.orElseSucceed(() => "unanswered" as const));
          if (entry !== undefined) {
            found = true;
            break;
          }
        }
        if (!found) return;
        const read = yield* readSettings(o.files, path.join(place!, FILE));
        const t = translate({
          read,
          homes: yield* o.homes,
          oldFolder: place!,
          platform: o.platform,
        });
        days = t.days;
        reportsOff = !t.usageReports;
      });
      const exit = yield* run.pipe(Effect.timeoutOption(IMPORT_LIMIT), Effect.exit);
      if (Exit.isFailure(exit)) yield* Effect.logWarning("old_arroxy_unread", exit.cause);
      const timedOut = Exit.isSuccess(exit) && Option.isNone(exit.value);
      if (place === undefined || (!found && !timedOut)) return;
      yield* seedUpgrade(sql, { days, place, folders: [] }, o.at);
      if (reportsOff) {
        // Writing only this setting, Settings checks no tool's file.
        const settings = makeSettings(sql, yield* makeHub, {
          ownToolCheck: () => Effect.succeed(undefined),
          os: hotkeyOsOf(o.platform),
        });
        const device = yield* settings.thisDevice;
        yield* settings.write([{ ref: settingRef("usage_reports"), patch: { value: false } }], {
          dryRun: false,
          who: { device, client: "core" },
          at: o.at,
        });
      }
    });

/**
 * Old Arroxy's file in `place` as it is now, translated, within
 * `IMPORT_LIMIT`: `timed_out` past it, `error` on a failure, `gone` once
 * the file isn't there.  `taken`: the core's profile keys, which no
 * profile the import makes takes.
 */
export const readOldArroxy = (o: {
  readonly place: string;
  readonly platform: NodeJS.Platform;
  readonly homes: Effect.Effect<Homes>;
  readonly files: Pick<Files, "read">;
  readonly taken: Iterable<string>;
}): Effect.Effect<Translated> =>
  Effect.gen(function* () {
    const read = yield* readSettings(o.files, path.join(o.place, FILE));
    return translate({
      read,
      homes: yield* o.homes,
      oldFolder: o.place,
      platform: o.platform,
      taken: o.taken,
    });
  }).pipe(
    Effect.timeoutOption(IMPORT_LIMIT),
    Effect.map((t) => Option.getOrElse(t, () => failure("timed_out"))),
    Effect.catchCause((c) => Effect.as(Effect.logWarning("import_failed", c), failure("error"))),
  );

/**
 * The import's question as Host asks it (`HostOptions.oldArroxy`), on the
 * core's Settings: the preview of old Arroxy's file in `place` as it is
 * now, and an answer, which reads the file again when it comes and gives
 * the write of what it ticks, in a savepoint of its own within
 * `ANSWER_WRITE_LIMIT`: a write that fails or runs past it leaves none of it, and
 * the report says `error` or `timed_out`.  An answer that brings nothing
 * for such a reason, or for a file it can't read, writes only usage reports
 * off, unless the user answered them here, so a failed import never lets one
 * go out on old Arroxy's behalf; one whose file has them off writes that too,
 * for a first start that couldn't read it.  Start fresh, nothing ticked,
 * reads nothing here; the files old Arroxy downloaded count all the same
 * (old-files.ts).
 */
export const oldArroxyQuestion = (o: {
  readonly sql: SqlClient.SqlClient;
  readonly settings: Settings;
  readonly platform: NodeJS.Platform;
  readonly homes: Effect.Effect<Homes>;
  readonly files: Pick<Files, "read">;
}): OldArroxyQuestion => {
  const read = (place: string) =>
    // A removed profile keeps its key, for its Undo.
    Effect.flatMap(
      Effect.orDie(o.settings.profileKeys({ state: ["active", "removed"] })),
      (taken) => readOldArroxy({ ...o, place, taken }),
    );
  const reportsOff = (at: Micros) =>
    Effect.gen(function* () {
      if ((yield* o.settings.read("usage_reports")).value !== undefined) return;
      const device = yield* o.settings.thisDevice;
      yield* o.settings.write([{ ref: settingRef("usage_reports"), patch: { value: false } }], {
        dryRun: false,
        who: { device, client: "core" },
        at,
      });
    }).pipe(Effect.catchCause((c) => Effect.logWarning("import_reports_not_off", c)));
  return {
    preview: (place) => Effect.map(read(place), previewOf),
    answer: (place, given, at, more, by) =>
      given !== "everything" && given.groups.length === 0 && given.profiles.length === 0
        ? Effect.succeed(
            // Whoever brings anything over had one profile for every link.
            Effect.as(more ? o.settings.offerLines : Effect.void, {
              report: { came: nothing, left: [] },
              folders: [],
              brought: false,
              unticked: groupOrder,
            }),
          )
        : Effect.map(read(place), (t): Effect.Effect<ImportAnswered, unknown> => {
            const failed = (why: Failed): Effect.Effect<ImportAnswered, unknown> =>
              // Gone ends the question, and the rest still comes.
              Effect.as(
                Effect.andThen(
                  reportsOff(at),
                  more && why === "gone" ? o.settings.offerLines : Effect.void,
                ),
                {
                  report: { came: nothing, left: [], failed: why },
                  folders: t.folders,
                  brought: false,
                  unticked: groupOrder,
                },
              );
            if (t.failed !== undefined) return failed(t.failed);
            // Everything: each group and profile of the file this answer read.
            const ticked =
              given === "everything"
                ? ((q) => ({
                    groups: q.groups.map((g) => g.group as string),
                    profiles: q.profiles.map((p) => p.id),
                  }))(previewOf(t))
                : given;
            const write: Effect.Effect<
              { readonly report: Imported; readonly browser?: string },
              unknown
            > = o.sql.withTransaction(apply(o.settings, picked(t, ticked), at, by));
            return Effect.andThen(t.usageReports ? Effect.void : reportsOff(at), write).pipe(
              Effect.timeoutOption(ANSWER_WRITE_LIMIT),
              Effect.catchCause((c) =>
                Effect.andThen(Effect.logWarning("import_failed", c), Effect.succeed(undefined)),
              ),
              Effect.flatMap((done) =>
                done === undefined
                  ? failed("error")
                  : Option.match(done, {
                      onNone: () => failed("timed_out"),
                      onSome: (d) =>
                        Effect.succeed({
                          ...d,
                          folders: t.folders,
                          brought: ticked.groups.length > 0 || ticked.profiles.length > 0,
                          unticked: previewOf(t)
                            .groups.map((g) => g.group as string)
                            .filter((g) => !ticked.groups.includes(g)),
                        }),
                    }),
              ),
            );
          }),
  };
};
