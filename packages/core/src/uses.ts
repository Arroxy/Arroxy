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
// included, counts as set by the person whose it was there.
// Each mark goes out alone and names nothing of the user's.
//
// To add a mark:
// - Name it on the list.  A way in or a feature goes in `things`; a setting
//   and a download default are on it by their own tables, and a device's
//   preference once `deviceNames` names it.
// - Name what was used, never what it held.  Where that could be a user's
//   own word, the name is fixed: any site's key is `site_key`.
// - Say what makes it true in one place: `usesOf`, a call that did
//   something; `usesOfDownload`, a finished download; `usesOfChanged`, what
//   stands changed; asks.ts, an ask that came up or got a yes.  Where only
//   the client knows, it states the fact in its call, as `AddFacts.from`
//   does, and the core makes the mark.
// - Put it on the stats server's list, live before the release that sends
//   it: the server drops a mark it doesn't know.  The wire example's test
//   fails until the example, which both sides pin, has it.
// - Is its name one the question a person answered covers (`usageReportsSend`,
//   values.ts)?  A feature or a button used, an agent app, a setting changed,
//   and a request of Arroxy's that came up or got a yes are, so another of
//   these needs no new answer.  A new sort of thing needs new words there, and
//   so a new answer (`MarkSort`); what holds a person's own words, a link or
//   a setting's value is no mark at all.

import { Effect } from "effect";
import type { SqlClient } from "effect/sql";
import { type Area, partsOff } from "@arroxy/contract/areas";
import { choiceMessages, settingKeyMessages } from "@arroxy/contract/values";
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
  "window",
  "cli",
  "mcp",
  "hotkey",
  "tray",
  "clipboard",
  "explore",
  "sign_in",
  "choose_first",
  "own_profile",
  "list",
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
  // Settings' Logs opened, which reads the log by itself.
  "logs",
] as const;
type Thing = (typeof things)[number];

/**
 * What came of the asks for a star and for feedback (asks.ts), in a person's
 * own window.  `…_ask`: the person did something there while it was up,
 * answering it included.  `…_yes`: they pressed Star on GitHub, which says
 * nothing of a star given, or sent feedback while its ask was up.
 */
const askMarks = ["star_ask", "star_ask_yes", "feedback_ask", "feedback_ask_yes"] as const;
export type AskMark = (typeof askMarks)[number];

/** The sorts of marks, as the question about reports came to name them: what was used, then Arroxy's requests. */
export type MarkSort = "uses" | "asks";
export const sortOf = (mark: string): MarkSort =>
  (askMarks as ReadonlyArray<string>).includes(mark) ? "asks" : "uses";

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
// goes as one.  The answer to reports themselves is no news in a report.
const settingName = (key: string): string | undefined =>
  key === "usage_reports" ? undefined : key.startsWith("site_key.") ? "site_key" : key;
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
} as const satisfies { readonly [K in DevicePref]: string };

/** What stands at a value the user set that isn't Arroxy's own, as Settings holds it. */
export interface Changed {
  readonly settings: ReadonlyArray<string>;
  readonly device: ReadonlyArray<string>;
  /** Choices the user's defaults set, a library type's own included. */
  readonly defaults: ReadonlyArray<string>;
}

export const nothingChanged: Changed = { settings: [], device: [], defaults: [] };

/** Every mark there is: nothing else is ever kept or sent. */
export const marks: ReadonlySet<string> = new Set([
  ...things,
  ...askMarks,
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

/** Where an add came from, as its client says (`AddFacts.from`), that is a mark. */
const froms: ReadonlySet<string> = new Set(["hotkey", "tray", "clipboard", "explore"]);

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
  // A write's items that did something, but a crash the window reports by itself.
  const results = listOf(answer["results"]);
  const did =
    c.method === "edit" || c.method === "remove"
      ? listOf(p["batch"]).filter(
          (item, i) =>
            DID.has(String(results[i]?.["outcome"])) &&
            objOf(item["ref"])["_tag"] !== "diagnostics",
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
  const reports = did.filter((i) => objOf(i["ref"])["_tag"] === "feedback");
  const reported = [
    ...(reports.some((i) => objOf(i["ref"])["about"] !== undefined) ? ["report_download"] : []),
    ...(reports.some((i) => listOf(objOf(i["patch"])["links"]).length > 0) ? ["report_links"] : []),
  ];
  const timing = (c.method === "add" ? [p] : did.map((i) => objOf(i["patch"]))).flatMap(timingOf);
  const reset = did.some((i) => objOf(i["ref"])["_tag"] === "reset_arroxy") ? ["reset"] : [];
  const features = [...chose, ...reported, ...timing, ...reset];
  if (c.client === "cli") return ["used", "cli", ...features];
  if (c.client === "mcp") return ["used", "mcp", `agent.${agentOf(c.agent)}`, ...features];
  const window = c.client === "renderer" ? ["window"] : [];
  if (c.method === "add") {
    const from = String(facts["from"] ?? "");
    const via = froms.has(from) ? [from] : [];
    return [...window, ...via].length === 0 ? [] : ["used", ...window, ...via, ...features];
  }
  if (did.length === 0) return [];
  if (window.length > 0) return ["used", ...window, ...features];
  // The shell writes the queue's want only from the tray's Pause and
  // Resume; its other writes, such as Explore's cookies, are its own.
  return c.client === "shell" &&
    did.some((i) => objOf(i["ref"])["_tag"] === "queue" && objOf(i["patch"])["want"] !== undefined)
    ? ["used", "tray"]
    : [];
};

/** What a finished download was made with (Tasks). */
export interface Downloaded {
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
}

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
    // One kept for search alone is no transcript somebody asked for.
    transcript: set("extras.transcript", yes) || set("kind", (v) => v === "transcript"),
    // That one was given, never the name.
    file_name: set("fileName", (v) => String(objOf(v)["text"] ?? "").trim() !== ""),
    audio_only: set("kind", (v) => v === "audio"),
    convert: set("convert.missing", yes),
    sponsorblock: set("sponsorBlock.mode", (v) => v !== undefined && v !== "off"),
    lyrics: set("extras.lyrics", yes),
  };
  return Object.entries(uses).flatMap(([t, is]) => (is === true ? [t] : []));
};

/** The marks of what stands changed, less what an area this core turns off owns. */
export const usesOfChanged = (c: Changed, off: ReadonlyArray<Area>): ReadonlyArray<string> => {
  const parts = partsOff(off);
  return [
    ...c.settings.flatMap((k) => {
      const name = parts.settings.has(k) ? undefined : settingName(k);
      return name === undefined ? [] : [`setting.${name}`];
    }),
    ...c.device.flatMap((k) =>
      Object.hasOwn(deviceNames, k)
        ? [`setting.${deviceNames[k as keyof typeof deviceNames]}`]
        : [],
    ),
    ...c.defaults.flatMap((k) => (parts.choices.has(k) ? [] : [`default.${k}`])),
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
