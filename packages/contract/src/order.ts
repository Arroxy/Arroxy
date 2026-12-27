// What an order of tasks goes by where that takes a rule (calls.ts, `Sort`):
// the core orders its pages by these, and a client places a record its watch
// sends among the pages it read by the same rule, so the two never disagree.
// Node and browser safe.

// One fixed locale, whatever language the core or a window runs in, since
// each language orders some letters its own way; `und` names none, and falls
// back to the process's own.  Case and accents aside, and a number by its
// value, so Part 2 comes before Part 10.
const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Orders two names A to Z: negative when `a` comes first, 0 when they differ in case or accents alone. */
export const compareNames = (a: string, b: string): number => names.compare(a, b);

/**
 * What `folder` goes by, as a row shows it: the deepest folder that holds all
 * of `files`, paths on the core's computer, itself or in folders inside it;
 * none for no files, or for several that share only a drive's root.
 */
export const folderHolding = (files: ReadonlyArray<string>): string | undefined => {
  // Each file's folders with their separators, which say how the path is written.
  const all = files.map((f) => f.split(f.startsWith("/") ? /(?<=\/)/ : /(?<=[\\/])/).slice(0, -1));
  const [first] = all;
  if (first === undefined) return undefined;
  let shared = first;
  for (const folders of all) {
    const differs = shared.findIndex((f, i) => f !== folders[i]);
    if (differs >= 0) shared = shared.slice(0, differs);
  }
  const folder = shared.join("");
  const root = /^([\\/]*|[A-Za-z]:[\\/])$/.test(folder);
  if (folder === "" || (root && all.some((f) => f.length > shared.length))) return undefined;
  return root ? folder : folder.replace(/[\\/]+$/, "");
};

// Node and every browser have it; this package takes the types of neither.
declare const URL: { readonly parse: (link: string) => { readonly hostname: string } | null };
/** A link's host as a person reads it; none for a text that is no link. */
export const hostOf = (link: string): string | undefined => {
  const host = URL.parse(link)?.hostname.replace(/^www\./, "");
  return host === "" ? undefined : host;
};

/**
 * What `channel` goes by, as a row shows it: who made the item, as its site
 * names them; a link's own file (`file`) names no one, so the host it is from.
 */
export const channelOf = (s: {
  readonly by?: string | undefined;
  readonly file: boolean;
  readonly link?: string | undefined;
}): string | undefined => s.by ?? (s.file && s.link !== undefined ? hostOf(s.link) : undefined);

// Above any sound's bits a second.
const PICTURE = 1e9;
/**
 * What `quality` goes by, the better the larger: a picture by its size, above
 * every sound alone, which goes by its bitrate; none where neither is known.
 */
export const qualityRank = (q: {
  readonly height?: number | undefined;
  readonly audioBitrate?: number | undefined;
}): number | undefined => (q.height === undefined ? q.audioBitrate : PICTURE + q.height);

/**
 * How a task stands, in the order `status` puts them: Downloads' sections in
 * theirs, and in each what a person looks for first.  `away`: its files' drive
 * isn't connected, apart from what is amiss, since one drive left at home holds
 * thousands that are fine.
 */
export const standings = [
  // Needs you: a question, a hold only the person can lift, a failure.
  "asks",
  "held",
  "failed",
  // Downloading.
  "fetching",
  "making",
  "lookingUp",
  // In line: goes by itself at its turn, or waits for something.
  "next",
  "waiting",
  "paused",
  // Finished: a file that is gone or something it lacks (`toldInRow`), its
  // drive away, whole, its files removed by the person.
  "amiss",
  "away",
  "whole",
  "removed",
  "cancelled",
] as const;
export type Standing = (typeof standings)[number];

/** What `status` goes by, as a name (`compareNames`): how a task stands, then `why`, so those with one reason stand together. */
export const statusKey = (s: Standing, why = ""): string => `${standings.indexOf(s)} ${why}`;

/**
 * How a task that isn't over stands, by the section it is in: in Needs you by
 * whether it asks or failed, in Downloading by what it does now, in line by
 * whether something holds it.  None for one in no section.
 */
export const liveStanding = (t: {
  readonly section: string | undefined;
  readonly asks: boolean;
  readonly failed: boolean;
  readonly does: "fetching" | "making" | "lookingUp";
  readonly held: boolean;
}): Standing | undefined => {
  switch (t.section) {
    case "needsYou":
      return t.failed ? "failed" : t.asks ? "asks" : "held";
    case "downloading":
      return t.does;
    case "inLine":
      return t.held ? "waiting" : "next";
    case "paused":
      return "paused";
    default:
      return undefined;
  }
};

/** How a finished task stands: by the state of the files it made, none where it made none, and whether its row tells of something it lacks. */
export const endedStanding = (t: {
  readonly cancelled: boolean;
  readonly files?: string | undefined;
  readonly lacks: boolean;
}): Standing =>
  t.cancelled
    ? "cancelled"
    : t.files === "deleted"
      ? "removed"
      : t.files === "not_found" || t.lacks
        ? "amiss"
        : t.files === "offline"
          ? "away"
          : "whole";

const inRow: ReadonlySet<string> = new Set([
  "nothing_kept",
  "only_previews",
  "entries_wrong_kind",
  "taken_as_served",
  "better_signed_in",
  "duplicate",
  "copy_had",
  "check_match",
  "in_own_folder",
]);
/**
 * Whether a finished task's row says this notice under its state, since a
 * plain Finished would hide it: what a list turned away, that a download whose
 * link lacked what was asked took what the link had, that a signed-in account
 * gets more at the site, which one download says for all of them, that Arroxy
 * had the file already, so none is in the folder this one was for, that the
 * result taken for a name may be the wrong one, and that lyrics a click asked
 * for weren't found.  Other notices stay with the task's own page, since many
 * repeat on every download of a profile or only matter while it runs.
 */
export const toldInRow = (n: { readonly code: string; readonly params?: unknown }): boolean => {
  const p = (n.params ?? {}) as {
    readonly why?: unknown;
    readonly output?: unknown;
    readonly reason?: { readonly code?: unknown };
  };
  return (
    inRow.has(n.code) ||
    (n.code === "sound_tracks_left_out" && p.why === "empty") ||
    (n.code === "extra_not_made" && p.output === "lyrics" && p.reason?.code !== "dropped")
  );
};
