// What was used on a day, for usage reports (reports.ts): marks, each one
// thing's name, true or absent, never how often.  This module alone owns the
// list of marks and what makes each true, but for the asks' own (`AskMark`),
// which asks.ts tells it of, and keeps a day's marks until they are sent;
// reports.ts owns when they may be noted and how they go out.
//
// A mark comes from what a person or their agent did, never from what
// Arroxy ships or does by itself: opening the window, a dry run, an add the
// core refused and a client connecting are no use, and a finished download
// marks a feature only by a value somebody set, a profile they picked included.
// What came over from an old Arroxy, its Aurora look given back later
// included, is no change until the person changes it here (`broughtBy`);
// what came with an answer older than that record can't be told apart, and
// counts as theirs.
// Each mark goes out alone and names nothing of the user's.
//
// To add a mark:
// - Name it on the list.  A way in or a feature goes in `things`; a setting
//   and a download default are on it by their own tables, and a device's
//   preference once `deviceNames` names it.
// - Name what was used, never what it held.  Where that could be a user's
//   own word, the name is fixed: any site's key is `site_key`.
// - Say what makes it true in one place: `usesOf`, a call that did
//   something; `usesOfDownload`, a finished download; `usesOfFailure`, one
//   that failed; `usesOfChanged`, what stands changed; asks.ts, an ask that
//   came up or got a yes; Host, the first start's end and the import's answer,
//   and `used`, which a module that finishes work of its own tells of it.  Where only
//   the client knows, it states the fact in its call, as `AddFacts.from`
//   does, and the core makes the mark.
// - Put it on the stats server's list, live before the release that sends
//   it: the server drops a mark it doesn't know.  The wire example's test
//   fails until the example, which both sides pin, has it.
// - Is its name one the question a person answered covers (`usageReportsSend`,
//   values.ts)?  A feature or a button used, an agent app, a setting changed,
//   what sort of thing a download made, a file's type off a fixed list, the
//   sort of cause one failed for, and
//   a request of Arroxy's that came up or got a yes are, so another of these
//   needs no new answer.  A new sort of thing needs new words there, the next
//   number of `WORDS` (consent.ts) and its own line in `wordsOf`; what holds a
//   person's own words, a link or a setting's value is no mark at all.

import { isExtension } from "./clientKind.ts";
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { type Area, partsOff } from "@arroxy/contract/areas";
import { failures } from "@arroxy/contract/codes";
import { choiceMessages, settingKeyMessages } from "@arroxy/contract/values";
import { fileGroups, fileTypeOf, fileTypes } from "./fileTypes.ts";
import { isLineSetting } from "./link-profiles.ts";
import type { Made } from "./planner.ts";
import type { DevicePref } from "./settings.ts";
import { type Micros, now, utcDay } from "./time.ts";

const DAY: Micros = 86_400_000_000;
const KEPT_FOR = 7 * DAY;
// How long a mark waits for a database another program holds: the reads
// after it wait behind it.
const NOTE_MS = 1_000;

/** The ways in, the features, and the two totals each is a share of. */
const things = [
  // An install that may send marks that day, which a share of installs is of:
  // one whose user hasn't allowed marks sends a heartbeat and none of these.
  "counted",
  // Any way in was used that day.
  "used",
  // A download finished that day, and one failed: what the marks of what was
  // made and of why are shares of.  Never to be compared: where the place asks,
  // a yes to earlier words lets out the second alone (`wordsOf`).
  "download_done",
  "download_failed",
  // A download that made a file or a document finished that day, which the
  // shares of file types are of.
  "file_done",
  "window",
  "cli",
  "mcp",
  // The browser extension added a download or changed one.
  "extension",
  // A press there gave Arroxy the browser's sign-in at a site.
  "extension_sign_in",
  // It offered Arroxy a big download the browser had begun.
  "extension_takeover",
  "hotkey",
  "tray",
  "clipboard",
  "explore",
  // Explore was opened, a download added from it or not.
  "explore_open",
  // An add from Explore while Downloads stood open beside its page, as the person left it.
  "explore_downloads",
  "sign_in",
  "choose_first",
  // A line of the profiles for links was set, or its offer taken.
  "link_profiles",
  "own_profile",
  "list",
  "search",
  "names",
  "clip",
  "subtitles",
  "transcript",
  "file_name",
  "audio_only",
  "convert",
  "sponsorblock",
  "lyrics",
  // A report sent about one download, and one sent with links of downloads.
  "report_download",
  "report_links",
  // A start time or a speed limit given to downloads of their own, and Sleep
  // when done turned on.
  "start_time",
  "download_limit",
  "sleep_when_done",
  // Reset Arroxy carried out, whatever parts it took.
  "reset",
  "site_limits",
  // Settings' Logs opened, which reads the log by itself.
  "logs",
  // A proxy found on the computer taken for a download that got no answer.
  "found_proxy",
  // Windows' portable version was told to switch to the installed one.
  "switch_to_installed",
  // Of texts and AI, each its name alone: never which video, which language,
  // which AI or a word of it.  A transcript made from the sound, and a
  // translation, came to their end; an AI gave a whole summary, answer or
  // explanation; something was saved to a note; and a person's own file was
  // opened by itself.
  "text_from_sound",
  "translation",
  "ai_answer",
  "note",
  "own_file",
  // Something was done in the chat with the person's own Telegram bot; such a
  // bot was connected; and a web address of theirs was given to be called.
  "telegram",
  "telegram_bot",
  "webhook",
  // A document beside a lesson of a person's own course was opened or shown.
  "lesson_file",
  // The person went on with something from the Library: never with what.
  "go_on",
] as const;
export type Thing = (typeof things)[number];

/**
 * What came of the asks for a star and for feedback (asks.ts), in a person's
 * own window.  `…_ask`: the person did something there while it was up,
 * answering it included.  `…_yes`: they pressed Star on GitHub, which says
 * nothing of a star given, or sent feedback while its ask was up.
 */
const askMarks = ["star_ask", "star_ask_yes", "feedback_ask", "feedback_ask_yes"] as const;
export type AskMark = (typeof askMarks)[number];

/**
 * The buttons that end the first start and answer what comes over from old
 * Arroxy: the first start ended on a first device, skipped or walked through,
 * Bring over with anything ticked, and Start fresh.
 */
const firstStartMarks = ["first_start_done", "import_brought", "import_fresh"] as const;
export type FirstStartMark = (typeof firstStartMarks)[number];

/** What a finished download made, by the core's word for it; a picture without sound is a video's. */
const madeNames = {
  video: "video",
  picture: "video",
  audio: "audio",
  images: "images",
  documents: "documents",
  files: "files",
  subtitles: "subtitles",
  transcript: "transcript",
} as const satisfies { readonly [M in Made]: string };

/**
 * The first words about usage reports that named a mark (consent.ts, `WORDS`),
 * so that no yes to earlier ones lets it out: a use since what was used was
 * named, Arroxy's requests and buttons since the words after, what was
 * downloaded since 1.3's, the type of a file since the latest.  A mark others
 * are shares of goes with them.
 * The sort of cause a download failed for goes with the older "how often
 * downloads worked on each site", by a decision for it alone: no precedent for
 * another mark the words only come near.
 */
export const wordsOf = (mark: string): number =>
  mark === "file_done" || mark.startsWith("file_type.") || mark.startsWith("file_group.")
    ? 5
    : mark === "download_done" || mark.startsWith("made.")
      ? 4
      : ([...askMarks, ...firstStartMarks] as ReadonlyArray<string>).includes(mark)
        ? 3
        : 2;

type FailureCode = keyof typeof failures;
/** Why a download failed, only by the sort of its cause: never its code, which can tell of an item. */
const failedMark = (code: FailureCode) => `failed.${failures[code].cause}`;

/**
 * The agent apps told apart, each by how the name it gives itself as it
 * connects to the MCP adapter starts, lowercase, as `claude-ai (via
 * mcp-remote 0.17.2)` or `cursor-vscode` do; any other name is `other`, so
 * an app's own text never leaves.
 */
const agents: { readonly [app: string]: ReadonlyArray<string> } = {
  claude_desktop: ["claude-ai"],
  claude_code: ["claude-code"],
  codex: ["codex"],
  cursor: ["cursor"],
  vscode: ["visual studio code", "visual-studio-code"],
  vscodium: ["vscodium"],
  gemini_cli: ["gemini-cli"],
  lm_studio: ["lm studio", "lm-studio"],
  kiro: ["kiro"],
  opencode: ["opencode"],
  windsurf: ["windsurf"],
  zed: ["zed"],
};
const agentOf = (name = ""): string => {
  const said = name.toLowerCase();
  // The whole name or its first words: `zedd` is no Zed.
  const is = (n: string) => said.startsWith(n) && !/^[a-z0-9]/.test(said.slice(n.length));
  return Object.keys(agents).find((app) => agents[app]!.some(is)) ?? "other";
};

// A setting's mark by its key: a site's key names its site, so every site's
// goes as one.  The answer to reports themselves is no news in a report, and
// whether a person has read what Arroxy is for stays on their computer.
const settingName = (key: string): string | undefined =>
  key === "usage_reports" || key === "terms"
    ? undefined
    : key.startsWith("site_key.")
      ? "site_key"
      : key;
/** A device's preferences, each by a name of its own; its name, locale and profile are none. */
const deviceNames = {
  theme: "theme",
  lightTheme: "light_theme",
  darkTheme: "dark_theme",
  contrast: "contrast",
  accent: "accent",
  font: "font",
  textSize: "text_size",
  glass: "glass",
  language: "language",
  zoom: "zoom",
  clipboardWatch: "clipboard_watch",
  closeToTray: "close_to_tray",
  notifications: "notifications",
  hotkeyOn: "hotkey",
  hotkey: "hotkey",
  searchEngine: "search_engine",
  downloadsSide: "downloads_side",
  downloadsPosition: "downloads_position",
  sidebarOrder: "sidebar_order",
  sidebarHidden: "sidebar_hidden",
  chooseOrder: "choose_order",
  searchOn: "search_on",
  namesOn: "names_on",
  quickProfiles: "quick_profiles",
} as const satisfies { readonly [K in DevicePref]: string };

/** One thing's name, and a short fingerprint of the value it stands at, which tells a later value from it and is too short to tell the value by. */
const Standing = Schema.Struct({ name: Schema.String, as: Schema.String });
type Standing = typeof Standing.Type;
/** What stands at a value that isn't Arroxy's own, as Settings holds it. */
export const Changed = Schema.Struct({
  settings: Schema.Array(Standing),
  device: Schema.Array(Standing),
  // Choices the user's defaults set, a library type's own included.
  defaults: Schema.Array(Standing),
});
export type Changed = typeof Changed.Type;

export const nothingChanged: Changed = { settings: [], device: [], defaults: [] };

const less = (a: Changed, b: Changed): Changed => {
  const left = (x: ReadonlyArray<Standing>, y: ReadonlyArray<Standing>) =>
    x.filter((s) => !y.some((t) => t.name === s.name && t.as === s.as));
  return {
    settings: left(a.settings, b.settings),
    device: left(a.device, b.device),
    defaults: left(a.defaults, b.defaults),
  };
};
/**
 * What a write between two looks left standing changed: what old Arroxy's
 * settings brought.  A later version that stores one of them another way, or
 * ships another value for it, makes it count as the person's change.
 */
export const broughtBy = (before: Changed, after: Changed): Changed => less(after, before);
/** Both, for what came over in two goes. */
export const together = (a: Changed, b: Changed): Changed => ({
  settings: [...a.settings, ...b.settings],
  device: [...a.device, ...b.device],
  defaults: [...a.defaults, ...b.defaults],
});

/** Every mark there is: nothing else is ever kept or sent. */
export const marks: ReadonlySet<string> = new Set([
  ...things,
  ...askMarks,
  ...firstStartMarks,
  ...Object.values(madeNames).map((m) => `made.${m}`),
  ...fileTypes.map((t) => `file_type.${t}`),
  ...fileGroups.map((g) => `file_group.${g}`),
  ...(Object.keys(failures) as ReadonlyArray<FailureCode>).map(failedMark),
  ...[...Object.keys(agents), "other"].map((a) => `agent.${a}`),
  ...Object.keys(settingKeyMessages).flatMap((k) => {
    const name = settingName(k);
    return name === undefined ? [] : [`setting.${name}`];
  }),
  ...Object.values(deviceNames).map((n) => `setting.${n}`),
  // A file name is one download's own, so no default holds it.
  ...Object.keys(choiceMessages).flatMap((c) => (c === "fileName" ? [] : [`default.${c}`])),
]);

/** One contract call the front answered, or one watch it opened. */
export interface Call {
  readonly method: string;
  readonly payload: unknown;
  /** Its report, for a write. */
  readonly answer?: unknown;
  readonly client: string;
  /** The agent app's own name, from an MCP session. */
  readonly agent?: string;
}

type Obj = { readonly [k: string]: unknown };
const objOf = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});
const listOf = (v: unknown): ReadonlyArray<Obj> => (Array.isArray(v) ? v.map(objOf) : []);
const DID = new Set(["changed", "created", "sent", "adopted", "removed", "hidden"]);

/**
 * Where an add came from, as its client says (`AddFacts.from`), and the marks
 * it is.  A video downloaded on the Watch screen was added by its look-up, so
 * it is `explore` alone, whatever stood beside it.
 */
const froms: ReadonlyMap<string, ReadonlyArray<Thing>> = new Map([
  ["hotkey", ["hotkey"]],
  ["tray", ["tray"]],
  ["clipboard", ["clipboard"]],
  ["explore", ["explore"]],
  ["explore_downloads", ["explore", "explore_downloads"]],
]);

/** What a person opened in their window, as it says (the contract's `DeviceOpened`), and the mark it is. */
const openedMarks: ReadonlyMap<string, Thing> = new Map([
  ["explore", "explore_open"],
  ["go_on", "go_on"],
]);

// Choose first: a pick saved on a link of a paste (`savedAnswer`, which only
// its question takes), or an answer given on the download itself, which
// carries a `pick`, where it changes what was offered.  A plain Download
// accepts the add instead and holds neither.  Opening a link's list there
// (`itemOrList`) only shows it, and changes nothing yet.
const choseFirst = (patch: Obj): boolean => {
  if (patch["savedAnswer"] !== undefined) return true;
  if (patch["pick"] === undefined) return false;
  return (
    Object.entries(objOf(patch["choices"])).some(
      ([k, v]) => k !== "*" && k !== "itemOrList" && v !== "accepted",
    ) || Object.keys(objOf(patch["pick"])).some((k) => k !== "howMany" && k !== "sizeOk")
  );
};

// What a write gives the downloads it is about, beside their choices: an
// add's own fields, a Download's (`accept`), or a download's.  Null takes one
// away, which is no use of it.
const timingOf = (write: Obj): ReadonlyArray<string> => {
  const accept = objOf(write["accept"]);
  return [
    ...(objOf(write["schedule"])["at"] != null || accept["startAt"] != null ? ["start_time"] : []),
    ...(write["speedLimit"] != null || accept["speedLimit"] != null ? ["download_limit"] : []),
    ...(write["whenDone"] === "sleep" ? ["sleep_when_done"] : []),
  ];
};

// Whether the window sends a write as it shows something, which nobody
// pressed for.  A tip's Got it can't be told from its page read, so it counts
// as neither.
const byItself = (patch: Obj): boolean => {
  const gone = patch["dismiss"];
  return (
    patch["lookForUpdate"] === true ||
    patch["tipShown"] !== undefined ||
    (Array.isArray(gone) && gone.length > 0 && gone.every((id) => String(id).startsWith("tip:")))
  );
};

/** The marks a call makes. */
export const usesOf = (c: Call): ReadonlyArray<string> => {
  const p = objOf(c.payload);
  // Reading in the window is no use of it, so this marks the page alone.
  if (c.client === "renderer" && c.method === "get") {
    const fields = p["fields"];
    const logs = objOf(p["ref"])["_tag"] === "diagnostics" && Array.isArray(fields);
    return logs && fields.length === 1 && fields[0] === "log" ? ["logs"] : [];
  }
  const answer = objOf(c.answer);
  if (p["dryRun"] === true || answer["outcome"] === "refused") return [];
  // A write's items that did something, but a crash the window reports by
  // itself, the look for an update it asks for as its page opens, and a tip
  // it showed, or ended as the page about its feature came up (tips.ts).
  const results = listOf(answer["results"]);
  const did =
    c.method === "edit" || c.method === "remove"
      ? listOf(p["batch"]).filter(
          (item, i) =>
            DID.has(String(results[i]?.["outcome"])) &&
            objOf(item["ref"])["_tag"] !== "diagnostics" &&
            !(c.client === "renderer" && byItself(objOf(item["patch"]))),
        )
      : [];
  // Or an add told to ask.  The window's own look-up tells every add to ask,
  // chosen first or not, so that alone is none.
  const facts = objOf(p["facts"]);
  const chose =
    did.some((i) => choseFirst(objOf(i["patch"]))) ||
    (c.method === "add" && facts["lookUp"] !== true && objOf(p["choices"])["*"] === "ask")
      ? ["choose_first"]
      : [];
  const lined = did.some((i) => {
    const ref = objOf(i["ref"]);
    const patch = objOf(i["patch"]);
    return (
      (ref["_tag"] === "setting" && isLineSetting(ref["key"])) ||
      (ref["_tag"] === "site" && patch["profile"] !== undefined) ||
      patch["oneProfile"] !== undefined ||
      patch["remember"] === true
    );
  })
    ? ["link_profiles"]
    : [];
  const reports = did.filter((i) => objOf(i["ref"])["_tag"] === "feedback");
  const reported = [
    ...(reports.some((i) => objOf(i["ref"])["about"] !== undefined) ? ["report_download"] : []),
    ...(reports.some((i) => listOf(objOf(i["patch"])["links"]).length > 0) ? ["report_links"] : []),
  ];
  // Words searched for, never a search's link: that is a list.  A name of a
  // list of names has a mark of its own.
  const words = c.method === "add" ? listOf(p["inputs"]).filter((i) => i["_tag"] === "search") : [];
  const searched = [
    ...(words.some((i) => i["match"] === undefined) ? ["search"] : []),
    ...(words.some((i) => i["match"] !== undefined) ? ["names"] : []),
  ];
  const timing = (c.method === "add" ? [p] : did.map((i) => objOf(i["patch"]))).flatMap(timingOf);
  const reset = did.some((i) => objOf(i["ref"])["_tag"] === "reset_arroxy") ? ["reset"] : [];
  const limited = did.some((i) => objOf(i["ref"])["_tag"] === "gate") ? ["site_limits"] : [];
  const found = did.some((i) => objOf(i["patch"])["ifAnswers"] !== undefined)
    ? ["found_proxy"]
    : [];
  const switched = did.some(
    (i) =>
      objOf(i["ref"])["_tag"] === "queue" && objOf(i["patch"])["switchToInstalled"] !== undefined,
  )
    ? ["switch_to_installed"]
    : [];
  const noted = did.some((i) => objOf(i["patch"])["saveNote"] !== undefined) ? ["note"] : [];
  // One that is a download's opens as that download, and is no file of their own.
  const opensOwn = listOf(p["batch"]).some(
    (i, n) =>
      objOf(i["ref"])["_tag"] === "found_file" &&
      objOf(i["ref"])["id"] === undefined &&
      objOf(results[n]?.["created"])["_tag"] === "found_file",
  )
    ? ["own_file"]
    : [];
  const besides = did.some((i) => objOf(i["ref"])["_tag"] === "beside_file") ? ["lesson_file"] : [];
  const connected = did.some(
    (i) => objOf(i["ref"])["_tag"] === "telegram_bot" && objOf(i["patch"])["key"] !== undefined,
  )
    ? ["telegram_bot"]
    : [];
  const hooked = did.some(
    (i) => objOf(i["ref"])["_tag"] === "webhook" && objOf(i["patch"])["address"] != null,
  )
    ? ["webhook"]
    : [];
  const features = [
    ...connected,
    ...hooked,
    ...besides,
    ...chose,
    ...searched,
    ...lined,
    ...reported,
    ...timing,
    ...reset,
    ...limited,
    ...found,
    ...switched,
    ...noted,
    ...opensOwn,
  ];
  if (c.client === "cli") return ["used", "cli", ...features];
  if (c.client === "mcp") return ["used", "mcp", `agent.${agentOf(c.agent)}`, ...features];
  if (isExtension(c.client)) {
    const pushes = did.flatMap((i) => objOf(i["patch"])["push"] ?? []).map(objOf);
    const pressed = pushes.filter((x) => x["pressed"] === true);
    // A sign-in the core asked for is sent by itself, and one taken back is no use of it.
    if (c.method !== "add" && (c.method !== "edit" || pushes.length > pressed.length)) return [];
    return [
      "used",
      "extension",
      ...(pressed.length ? ["extension_sign_in"] : []),
      ...(facts["tookOver"] === true ? ["extension_takeover"] : []),
      ...features,
    ];
  }
  if (c.client === "telegram")
    return c.method === "add" || did.length > 0 ? ["used", "telegram", ...features] : [];
  const window = c.client === "renderer" ? ["window"] : [];
  if (c.method === "add") {
    const from = String(facts["from"] ?? "");
    const via = froms.get(from) ?? [];
    return [...window, ...via].length === 0 ? [] : ["used", ...window, ...via, ...features];
  }
  // Looking is no use of a way in, so it comes alone; what plays then marks the
  // window by itself.
  const opened =
    window.length > 0 && c.method === "edit"
      ? listOf(p["batch"]).flatMap(
          (i) => openedMarks.get(String(objOf(i["patch"])["opened"])) ?? [],
        )
      : [];
  if (did.length === 0) return opened;
  if (window.length > 0) return ["used", ...window, ...features, ...opened];
  // The shell writes the queue's want only from the tray's Pause and
  // Resume; its other writes, such as Explore's cookies, are its own.
  return c.client === "shell" &&
    did.some((i) => objOf(i["ref"])["_tag"] === "queue" && objOf(i["patch"])["want"] !== undefined)
    ? ["used", "tray"]
    : [];
};

/** What a finished download was made with (Tasks). */
export interface Downloaded {
  /** What it made, where its plan knows. */
  readonly made?: Made;
  /** The names it saved its files under, where it made documents or files. */
  readonly files?: ReadonlyArray<string>;
  /** Each resolved choice's value, why it has it, and `automatic` for one nobody set (the planner's `Source`). */
  readonly choices: {
    readonly [key: string]: {
      readonly value?: unknown;
      readonly source: string;
      readonly reason?: { readonly code: string };
    };
  };
  /** Its profile is one of the user's own. */
  readonly ownProfile: boolean;
  /** It came from a list. */
  readonly fromList: boolean;
  /** It was made from a finished download's file, as Trim or Extract audio does. */
  readonly ofResult: boolean;
}

/** The marks of files saved as they are: their types and groups off the fixed list, never a name or an ending it lacks. */
const usesOfFiles = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.length === 0
    ? []
    : [
        "file_done",
        ...names.map(fileTypeOf).flatMap(({ type, group }) => [
          `file_type.${type}`,
          // A group's own mark, as adding up its types would count a person twice.
          ...(group === undefined ? [] : [`file_group.${group}`]),
        ]),
      ];

/** The marks a finished download makes. */
export const usesOfDownload = (d: Downloaded): ReadonlyArray<string> => {
  const set = (key: string, is: (v: unknown) => boolean) => {
    const c = d.choices[key];
    return c !== undefined && c.source !== "automatic" && is(c.value);
  };
  const yes = (v: unknown) => v === true;
  const uses: { readonly [T in Thing]?: boolean } = {
    own_profile: d.ownProfile,
    list: d.fromList,
    clip: set("section.range", (v) => v !== undefined),
    subtitles:
      set("extras.subtitles", yes) ||
      set("embed.subtitles", yes) ||
      // Languages somebody named turn the files on by themselves.
      (d.choices["extras.subtitles"]?.value === true &&
        d.choices["extras.subtitles"].reason?.code === "subtitle_languages") ||
      set("kind", (v) => v === "subtitles"),
    // The text kept of subtitles that are files is no transcript somebody
    // asked for.
    transcript:
      set("extras.transcript", yes) ||
      set("kind", (v) => v === "transcript") ||
      set("extras.subtitleText", yes),
    // That one was given, never the name.
    file_name: set("fileName", (v) => String(objOf(v)["text"] ?? "").trim() !== ""),
    audio_only: set("kind", (v) => v === "audio"),
    convert: set("convert.missing", yes),
    sponsorblock: set("sponsorBlock.mode", (v) => v !== undefined && v !== "off"),
    lyrics: set("extras.lyrics", yes),
  };
  return [
    "download_done",
    ...(d.made === undefined ? [] : [`made.${madeNames[d.made]}`]),
    ...usesOfFiles(d.files ?? []),
    ...Object.entries(uses).flatMap(([t, is]) => (is === true ? [t] : [])),
  ];
};

/** The marks a download that failed makes. */
export const usesOfFailure = (code: FailureCode): ReadonlyArray<string> => [
  "download_failed",
  failedMark(code),
];

/** The marks of what stands changed, less what `came` over from old Arroxy and stands as it came, and what an area this core turns off owns. */
export const usesOfChanged = (
  changed: Changed,
  came: Changed,
  off: ReadonlyArray<Area>,
): ReadonlyArray<string> => {
  const parts = partsOff(off);
  const c = less(changed, came);
  return [
    ...c.settings.flatMap(({ name: k }) => {
      const name = parts.settings.has(k) ? undefined : settingName(k);
      return name === undefined ? [] : [`setting.${name}`];
    }),
    ...c.device.flatMap(({ name: k }) =>
      Object.hasOwn(deviceNames, k) && !parts.preferences.has(k)
        ? [`setting.${deviceNames[k as keyof typeof deviceNames]}`]
        : [],
    ),
    ...c.defaults.flatMap(({ name: k }) => (parts.choices.has(k) ? [] : [`default.${k}`])),
  ].filter((m) => marks.has(m));
};

/** A mark of a day, not sent yet. */
export interface Mark {
  readonly day: string; // 'YYYY-MM-DD', UTC
  readonly mark: string;
}

/**
 * The marks kept in `host_uses`.  `may`: whether one may be noted now, asked
 * before each: nothing is kept that may not go out.  Noting never fails, so
 * it can't break what it notes.
 */
export const makeUses = (sql: SqlClient.SqlClient, may: (mark: string) => boolean) => {
  // The day's marks noted from here, so one already kept costs no write.
  let seen = { day: "", marks: new Set<string>() };
  // Asked before each, as reports may go off between two.
  const keep = (day: string, names: Iterable<string>) =>
    Effect.forEach(
      names,
      (mark) =>
        may(mark)
          ? Effect.asVoid(sql`INSERT INTO host_uses (day, mark) VALUES (${day}, ${mark})
              ON CONFLICT (day, mark) DO NOTHING`)
          : Effect.void,
      { discard: true },
    );
  return {
    /** In the caller's transaction, when it has one. */
    note: (names: ReadonlyArray<string>): Effect.Effect<void> =>
      !names.some(may)
        ? Effect.void
        : Effect.gen(function* () {
            yield* keep(utcDay(yield* now), new Set(names.filter((m) => marks.has(m))));
          }).pipe(Effect.ignoreCause),
    /**
     * Beside the caller, which waits for no write: another program may hold
     * the database for as long as it likes.  Never from inside a transaction.
     */
    noteBeside: (names: ReadonlyArray<string>): Effect.Effect<void> =>
      !names.some(may)
        ? Effect.void
        : Effect.gen(function* () {
            const day = utcDay(yield* now);
            if (seen.day !== day) seen = { day, marks: new Set() };
            const into = seen.marks;
            const fresh = names.filter((m) => marks.has(m) && may(m) && !into.has(m));
            if (fresh.length === 0) return;
            for (const m of fresh) into.add(m);
            yield* Effect.forkDetach(
              keep(day, fresh).pipe(
                Effect.timeout(NOTE_MS),
                // Not kept: the next use tries again.
                Effect.tapCause(() => Effect.sync(() => fresh.forEach((m) => into.delete(m)))),
                Effect.ignoreCause,
              ),
              // As far as it goes without waiting before the caller goes on.
              { startImmediately: true },
            );
          }),
    /** Those to send, in no order that says anything; one past a week, or of no listed name, is dropped. */
    waiting: Effect.gen(function* () {
      const at = yield* now;
      yield* sql`DELETE FROM host_uses WHERE day < ${utcDay(at - KEPT_FOR)}
        OR (sent = 1 AND day < ${utcDay(at)})`;
      const rows = yield* sql<Mark>`SELECT day, mark FROM host_uses WHERE sent = 0
        ORDER BY random()`;
      return rows.filter((r) => marks.has(r.mark));
    }),
    /**
     * Takes a mark to send it: false once it was sent or dropped.  Its row
     * stays until its day ends, so nothing that day sends it again, whatever
     * became of the hit.
     */
    take: (m: Mark) =>
      Effect.map(
        sql`UPDATE host_uses SET sent = 1
          WHERE day = ${m.day} AND mark = ${m.mark} AND sent = 0 RETURNING mark`,
        (rows) => rows.length > 0,
      ),
    /** Gives back one taken that was surely not counted. */
    giveBack: (m: Mark) =>
      sql`UPDATE host_uses SET sent = 0 WHERE day = ${m.day} AND mark = ${m.mark}`,
    /** Drops those not sent that may not go out now, so no later answer sends them. */
    drop: Effect.gen(function* () {
      const kept = yield* sql<{ mark: string }>`SELECT DISTINCT mark FROM host_uses WHERE sent = 0`;
      for (const { mark } of kept)
        if (!may(mark)) yield* sql`DELETE FROM host_uses WHERE sent = 0 AND mark = ${mark}`;
      for (const mark of seen.marks) if (!may(mark)) seen.marks.delete(mark);
    }),
  };
};
export type Uses = ReturnType<typeof makeUses>;
