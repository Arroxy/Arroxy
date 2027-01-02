// The building blocks every other file uses: ids, time, progress, and the
// enums that more than one record carries.  Every enum is an `enumOf`, closed
// on input and open on read (codec.ts).

import { Schema } from "effect";
import { annotate, enumOf, lit, opt, phrasesOf, struct, Yes, OwnText, SiteText } from "./codec.ts";
import { takesNote } from "./takes.ts";
import { taskStates } from "./tags.ts";

// ---- Ids.  All opaque: a client compares them for equality and nothing else.

export const TaskId = OwnText.pipe(Schema.brand("TaskId"));
// Adds and profiles keep a key, chosen by the caller or generated, never changed.
export const AddKey = OwnText.pipe(Schema.brand("AddKey"));
// A built-in profile's key is `builtin.<name>` (BUILT_IN_PREFIX), a pattern
// no user's key may take, so a built-in a newer release ships never clashes.
export const ProfileKey = OwnText.pipe(Schema.brand("ProfileKey")).annotate({
  identifier: "ProfileKey",
  description: "A profile's key; `builtin.<name>` keys are Arroxy's built-in profiles",
});
export const BUILT_IN_PREFIX = "builtin.";
// A profile group's key: a starting group's is `builtin.<name>`, which no
// user's group may take, as with profiles; a user's group's is chosen or
// generated, never changed.
export const ProfileGroupId = OwnText.pipe(Schema.brand("ProfileGroupId")).annotate({
  identifier: "ProfileGroupId",
  description: "A profile group's key; `builtin.<name>` keys are Arroxy's starting groups",
});
export const ResultId = OwnText.pipe(Schema.brand("ResultId"));
export const EntryId = OwnText.pipe(Schema.brand("EntryId"));
export const DeviceId = OwnText.pipe(Schema.brand("DeviceId"));
// A folder of the person's own in the Library.
export const OwnFolderId = OwnText.pipe(Schema.brand("OwnFolderId"));
// A file of the person's own: found in one, or opened by itself.
export const FoundFileId = OwnText.pipe(Schema.brand("FoundFileId"));
// A document that lies beside them, such as a lesson's PDF.
export const BesideFileId = OwnText.pipe(Schema.brand("BesideFileId"));
export const NoticeId = OwnText.pipe(Schema.brand("NoticeId"));
export const StepId = OwnText.pipe(Schema.brand("StepId"));
// Named from the site's own names for its tracks and formats, so a site's
// text: a playlist can call one anything.
export const PartId = SiteText.pipe(Schema.brand("PartId"));
export const FormatId = SiteText.pipe(Schema.brand("FormatId"));
// A site key: a known site's name, one label with no dot, or the host
// without `www.` for the generic site, a host of one label written with
// its trailing dot (`nas.`) so it never spells a known site's.  `fixture`,
// `local` and `bittorrent` are Arroxy's own, as is `folder`, of a file in a
// person's own folder that names no link.
export const SiteKey = OwnText.pipe(Schema.brand("SiteKey"));
// A search's key: a site's search Arroxy can send words to (`youtube`,
// `youtube-music`), apart from site keys since one site can offer several.
export const SearchKey = OwnText.pipe(Schema.brand("SearchKey"));
// The site's own id for what it serves (a post, not a media file), a site's
// text: a feed's entry can have any words for one.
export const ItemId = SiteText.pipe(Schema.brand("ItemId"));
export const ItemKey = Schema.Struct({ site: SiteKey, id: ItemId }).annotate({
  identifier: "ItemKey",
});

// A managedBy owner, such as "nas-config".  Free text the caller picks.
export const Owner = OwnText.pipe(Schema.brand("Owner"));

// Opaque tokens.  A Revision covers one record, or for a set what a dry run
// read of it; only the core reads one.  A Cursor names one start of the
// daemon and a place in its event log.
export const Revision = OwnText.pipe(Schema.brand("Revision"));
export const Cursor = OwnText.pipe(Schema.brand("Cursor"));
export const PageToken = OwnText.pipe(Schema.brand("PageToken"));
// The view a record was read at, in the order of the daemon's reads, taken once
// the read's snapshot was fixed: of two copies of one record from one start of
// the daemon, the one with the larger view holds every commit the other does.
// What a read takes from memory is read whenever the code reaches it, and the
// next change corrects it. Views of different starts don't compare.
export const View = Schema.Int;
// The keys a set's action counted when it was read, which the core holds for
// this start of the daemon (refs.ts, TaskWhere `reach`).
export const ReachId = OwnText.pipe(Schema.brand("ReachId"));
/** Names what the question before a trash listed (calls.ts, `TrashQuestion`). */
export const TrashId = OwnText.pipe(Schema.brand("TrashId"));

// ---- Time, sizes, counts, paths.

const days = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const rfc3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/;
const realDay = (y: number, mo: number, d: number) =>
  mo >= 1 && mo <= 12 && d >= 1 && d <= days(y, mo);

// RFC 3339, on the core's clock: a real instant, not only its shape.
// Clients never send a stamp: where a write needs "now" it sends `Now` and
// the core stamps it with its stamp time (ARCHITECTURE.md, Tasks, "Wants are stored").
export const Instant = OwnText.check(
  Schema.makeFilter((s: string) => {
    const m = rfc3339.exec(s);
    if (m === null) return false;
    const [y, mo, d, h, mi, se, oh, om] = [1, 2, 3, 4, 5, 6, 9, 10].map((i) =>
      Number(m[i] ?? 0),
    ) as [number, number, number, number, number, number, number, number];
    return realDay(y, mo, d) && h < 24 && mi < 60 && se < 61 && oh < 24 && om < 60;
  }, takesNote("rfc3339_time")),
)
  .pipe(Schema.brand("Instant"))
  .annotate({ identifier: "Instant", description: "an RFC 3339 time" });
// A calendar date, RFC 3339's full-date, as entry filters and catalog dates use.
export const Day = OwnText.check(
  Schema.makeFilter((s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m !== null && realDay(Number(m[1]), Number(m[2]), Number(m[3]));
  }, takesNote("rfc3339_date")),
)
  .pipe(Schema.brand("Day"))
  .annotate({ identifier: "Day", description: "an RFC 3339 date" });
export const Now = lit("Now", "now", "Now, on the core's clock");

// A length of time in milliseconds, more than none: an interval, a timeout.
export const Duration = Schema.Int.check(
  Schema.isGreaterThan(0, takesNote("positive_milliseconds")),
);
// A place in time from a start, in milliseconds: a section's ends, a length
// filter.  Named, so a client can tell such a field from any other number
// and take it as a person types a time.
export const Offset = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, takesNote("milliseconds")),
).annotate({ identifier: "Offset", description: "milliseconds from the start" });
// How long to wait between two things, in milliseconds, none or more.  Named,
// so a client can take it as a person types a time.  A day is the longest.
export const Pause = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 86_400_000 }, takesNote("pause_up_to_a_day")),
).annotate({ identifier: "Pause", description: "milliseconds" });
// A size in bytes, none or more.  Named, as `ByteRate` is, so a client can
// tell such a field from any other number and take it as a person types a
// size, such as 5M (`client`, bytes.ts).
export const Bytes = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, takesNote("bytes")),
).annotate({ identifier: "Bytes", description: "bytes" });
// A speed in bytes per second, more than none: a speed limit.
export const ByteRate = Schema.Int.check(
  Schema.isGreaterThan(0, takesNote("bytes_per_second")),
).annotate({ identifier: "ByteRate", description: "bytes per second" });
// How many of something a user asks for: one or more.
/** An hour of the day, 0 to 23. */
export const Hour = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 23 }, takesNote("hour")),
);
export const Count = Schema.Int.check(Schema.isGreaterThan(0, takesNote("count_one_or_more")));
// A point in the one sequence that numbers every version of every profile
// and defaults layer: what a task reads each layer at, its latest version
// at or below the pin, or its first.
export const Pin = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, takesNote("sequence_number")),
).annotate({ identifier: "Pin" });
// How many the core counted: none or more.
export const Tallied = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0, takesNote("count")));
export const Port = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 65535 }, takesNote("port")),
);
// A path on the core's machine, whichever device names it: absolute (`/…`,
// `C:\…`, `\\server\share…`), or the core user's home as `~` or `~/…`.  A
// relative one is refused: it names no folder until something decides what
// it is relative to.
const absolute = (p: string) =>
  p === "~" ||
  /^~[\\/]/.test(p) ||
  p.startsWith("/") ||
  /^[A-Za-z]:[\\/]/.test(p) ||
  /^\\\\[^\\]/.test(p);
// Marked, so that a rule about the folders and files a call names finds each
// by its type (places.ts).  The mark stays out of the served schema.
const placeMark = { "x-place": true } as never;
/** Whether a schema is a `Path` or a `Folder`. */
export const isPathType = (s: { readonly ast: { readonly annotations?: object | undefined } }) =>
  (s.ast.annotations as { readonly "x-place"?: unknown } | undefined)?.["x-place"] === true;
const pathOf = (text: typeof OwnText) =>
  text
    .annotate(placeMark)
    .check(Schema.makeFilter(absolute, takesNote("path")))
    .pipe(Schema.brand("Path"));
export const Path = pathOf(OwnText);
// A path with a name made from a site's text, such as a downloaded file's.
export const SitePath = pathOf(SiteText);
// A path a coded message names, marked so a window shows it as one: under
// the core user's home folder as `~/…`, in every message alike.  Unlike a
// `Path` it isn't checked: a stored message whose path is odd would be
// refused, and the record that carries it with it.  The mark stays out of
// the served schema.
const pathMark = { "x-path": true } as never;
export const PathText = OwnText.annotate(pathMark);
// One with a name made from a site's text, such as a downloaded file's.
export const SitePathText = SiteText.annotate(pathMark);
/** Whether a param's schema is one of the two. */
export const isPathText = (s: { readonly ast: { readonly annotations?: object | undefined } }) =>
  (s.ast.annotations as { readonly "x-path"?: unknown } | undefined)?.["x-path"] === true;
// One of the computer's usual folders, by its name, which the core finds
// on each computer.  The home folder is the path `~`.
const places = {
  downloads: "The Downloads folder",
  music: "The Music folder",
  videos: "The videos folder: Movies on a Mac, Videos elsewhere",
  pictures: "The Pictures folder",
  documents: "The Documents folder",
  desktop: "The Desktop",
} as const;
export const PlaceName = enumOf("PlaceName", places);
/** A usual folder's name. */
export type Place = keyof typeof places;
/** The usual folders' names, in their order. */
export const placeNames = Object.keys(places) as ReadonlyArray<Place>;

/**
 * Whether `c` is a character no file name holds on Windows: its reserved
 * characters and control characters, `/` aside, which makes folders.  Names
 * follow Windows' rules on every OS, since a NAS share is reached from there.
 */
export const isIllegalNameChar = (c: string) =>
  c < " " || c === "\u007f" || '<>:"\\|?*'.includes(c);
const deviceName = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)$/i;
/** Whether a name is Windows' device name, which it reserves whatever extension follows. */
export const isDeviceName = (name: string) => deviceName.test((name.split(".")[0] ?? "").trim());
// A folder named in a place, one by one: never `.`, `..` or empty, never
// with a character no file name holds (`\` among them, which Windows reads as
// a separator), a device's name, or an end in a dot or a space, which Windows
// drops, so a place never leads out of its folder and means the same folder
// on every OS.
const folderNameOk = (s: string) =>
  s !== "" &&
  s !== "." &&
  s !== ".." &&
  ![...s].some(isIllegalNameChar) &&
  !isDeviceName(s) &&
  !/[. ]$/.test(s);

/**
 * A folder choice split as a place: its name and the folders under it, or
 * undefined when it isn't one (a path, or a place with a name that isn't a
 * folder).  The one parser of a place: as a person types it, so either
 * separator ends a name, as Windows writes `videos\Talks`, and a place's
 * name is read in any case, as its folder is named there (`Videos`).  Separators
 * at the end name no folder (`Videos/`, as tab completion types it).
 * `placeText` says it as the core stores it.
 */
export const parsePlace = (
  p: string,
): { readonly place: Place; readonly under: ReadonlyArray<string> } | undefined => {
  const [name, ...rest] = p.split(/[\\/]/);
  // A separator at the end (tab completion writes one) names no folder.
  let end = rest.length;
  while (end > 0 && rest[end - 1] === "") end--;
  const under = rest.slice(0, end);
  const place = placeNames.find((n) => n === name?.toLowerCase());
  return place !== undefined && under.every(folderNameOk) ? { place, under } : undefined;
};
/** A place as the core stores it: its own name, then the folders under it, each after a `/`. */
export const placeText = (p: NonNullable<ReturnType<typeof parsePlace>>) =>
  [p.place, ...p.under].join("/");
/**
 * What a person typed as a folder, with a place said as the core stores it
 * (`Videos\Talks` as `videos/Talks`); a path, or anything that isn't a
 * place, as typed.  A client that takes a folder from a person says it
 * through this, since a `Folder` is only ever stored as `placeText` says it.
 */
export const folderTyped = (p: string) => {
  const place = parsePlace(p);
  return place === undefined ? p : placeText(place);
};
/** Whether a folder, as the core stores it, names a place, alone or with folders under it, rather than a path. */
export const isPlace = (p: string) => {
  const place = parsePlace(p);
  return place !== undefined && placeText(place) === p;
};
// A folder a choice names: a place, alone or with folders under it
// (`videos/Channels`), stored by name; else a path, as a Custom… folder is
// (ARCHITECTURE.md, Choices, profiles and settings, "A folder choice names
// a place or a path").
export const Folder = OwnText.annotate(placeMark)
  .check(Schema.makeFilter((p) => isPlace(p) || absolute(p), takesNote("folder")))
  .pipe(Schema.brand("Folder"));

export const Progress = annotate(
  struct({
    done: opt(Schema.Finite),
    total: opt(Schema.Finite),
    unit: opt(
      enumOf("ProgressUnit", {
        bytes: "Bytes",
        entries: "Entries",
        seconds: "Seconds",
        percent: "Percent",
        ratio: "An upload ratio",
      }),
    ),
    rate: opt(Schema.Finite), // units per second
    eta: opt(Instant),
    // How far the work is, from 0 to 1, where that isn't `done` over
    // `total`: the queue's figure while a merge or conversion is still to
    // run.  A bar shows it; absent, `done` over `total`.
    share: opt(Schema.Finite),
    // The queue's figure alone: every download it counts is in, and what is
    // left is work on the files, such as a merge, a conversion or the move
    // into their folder.  A client says Finishing, also of an estimated
    // `total`.
    finishing: opt(Yes),
    // `total` is an estimate, such as a bitrate's over a part's length or a
    // download's approximate size, which moves as the work goes on; a client
    // shows it as one ("about 7 MB"), never as exact.
    estimate: opt(Yes),
  }),
  { identifier: "Progress" },
);

// ---- Who moves it next, and why (ARCHITECTURE.md, Waits; ARCHITECTURE.md, Failures).

// Who moves a wait, hold or failure next (ARCHITECTURE.md, Waits, "Every
// wait and failure says who moves it next").
export const Mover = annotate(
  enumOf("Mover", {
    arroxy: "Goes on by itself, by time or an event Arroxy watches",
    person: "Waits for a person",
  }),
  { identifier: "Mover" },
);
// The cause of a failure, hold or notice code (codes.ts; ARCHITECTURE.md,
// Failures, "A failure always means"), and of each kind of wait: a question
// is a choice's, a want the user's, a turn the queue's.
export const Cause = annotate(
  enumOf("Cause", {
    network: "The route or the connection",
    site: "What the site serves or allows",
    sign_in: "A site's sign-in",
    folder: "The folder results go to",
    tool: "A tool Arroxy runs",
    choice: "What the user's choices ask for",
    resource: "A free slot on this machine",
    library: "What the library already holds or is making",
    queue: "The task's turn",
    want: "What the user wants, such as a pause",
    lifetime: "When Arroxy runs: start at login, Quit",
    update: "Updating Arroxy",
    data: "Arroxy's own data folder and database",
    config: "Configuration as code: managedBy batches and exports",
  }),
  { identifier: "Cause" },
);

// ---- States.  Each record type's own; its `where.state` takes them.

// Queued until the task's first step that makes an output starts, active
// from then until it ends, whatever it waits on.  A wait is no state of its
// own: it sits in the state's form while the task hasn't ended.
export const TaskState = annotate(enumOf("TaskState", taskStates), { identifier: "TaskState" });
export const StepState = enumOf("StepState", {
  planned: "Not ready yet",
  waiting: "Ready, waiting for its turn, a hold or an answer",
  running: "Running",
  done: "Done",
  failed: "Failed",
  skipped: "Not needed",
});
// A recorded result's state: where its main output's files are, or that
// the user removed it.
export const recordedStates = {
  present: "Its files are where Arroxy recorded them",
  offline: "On a volume that isn't mounted",
  not_found: "Missing from a mounted volume",
  deleted: "Removed in Arroxy, its record kept",
} as const;
export const RecordedState = annotate(enumOf("RecordedState", recordedStates), {
  identifier: "RecordedState",
});
// A result of a kind as an item has it: a recorded result's state, one a
// task is making, or none.
export const ResultState = annotate(
  enumOf("ResultState", {
    present: recordedStates.present,
    offline: recordedStates.offline,
    being_made: "A task is making it",
    not_found: recordedStates.not_found,
    deleted: recordedStates.deleted,
    none: "No result",
  }),
  { identifier: "ResultState" },
);
export const SubscriptionState = enumOf("SubscriptionState", {
  active: "Checked on its schedule",
  paused: "Paused, with its checks",
  stopped: "Its list task failed; not checked",
});
export const SignInState = enumOf("SignInState", {
  signed_in: "Signed in",
  expired: "Signed out by the site",
  none: "No sign-in",
});
export const DaemonState = enumOf("DaemonState", {
  starting: "Starting",
  migrating: "Updating its database",
  ready: "Ready",
  failed: "Failed to start",
  stopping: "Stopping",
});
export const ProfileState = enumOf("ProfileState", {
  active: "In pickers",
  removed: "Hidden from pickers; restorable",
});
// Where a link's profile came from, highest first (ARCHITECTURE.md, Adds
// and subscriptions, "Which profile a link gets"): the download's own pick,
// one of the lines a person sees and changes: its site's, its kind of
// link's, the device's, or, where that one takes nothing of what the link
// holds, the line for that one thing.  A profile named in an add is a pick,
// which no line replaces; one equal to what its site's or its kind's line
// gives is shown as that line's.
export const ProfileFrom = enumOf("ProfileFrom", {
  download: "Picked for this download",
  site: "The profile its site remembers",
  music: "The profile for music",
  podcasts: "The profile for podcasts",
  yours: "Your profile, which new downloads use",
  pictures: "The profile for a link with only pictures, where the one before it takes none",
  sound: "The profile for a link with only sound, where the one before it takes none",
});

export const ClientKind = annotate(
  enumOf("ClientKind", {
    shell: "The desktop app's shell",
    renderer: "The desktop UI",
    phone: "The phone web app",
    cli: "The CLI",
    mcp: "The MCP adapter",
    extension: "The browser extension",
    core: "The core itself, such as a check's go",
    telegram: "The person's Telegram bot",
  }),
  { identifier: "ClientKind" },
);

export const TaskWant = annotate(
  enumOf("TaskWant", {
    go: "Run in its turn",
    paused: "Stopped, keeping partial files",
    now: "Run beside the queue",
    cancelled: "End, deleting partial files",
  }),
  { identifier: "TaskWant" },
);
// An add's or the queue's.
export const GroupWant = enumOf("GroupWant", { go: "Run", paused: "Paused" });
// What the core's computer does once the queue is done for now (the
// queue's `whenDone`): kept in memory, for this run of the core only.
export const WhenDone = enumOf("WhenDone", { sleep: "Sleep the computer" });
// Why the queue offers no Sleep when done: only the app on the core's own
// computer can put it to sleep, and this core runs on a server, or no
// such app is connected.
export const SleepUnavailable = phrasesOf("SleepUnavailable", {
  server: "Arroxy runs on a server, which it never puts to sleep",
  no_app: "the Arroxy app isn't open on the computer that downloads",
});
// What still goes on while Sleep when done is on, the first that does.
export const SleepWaitsFor = enumOf("SleepWaitsFor", {
  downloads: "Downloads go on",
  start_time: "Downloads wait for their start time",
  playing: "A video plays in Arroxy",
  setup: "Arroxy sets up a tool or downloads its update",
  files: "Arroxy moves or deletes files",
  texts: "Arroxy writes the texts of videos",
});
// Why the app's `sleep` wasn't taken: Sleep when done is off, the queue
// isn't done for now, its countdown hasn't ended, or it ended a while ago,
// as when the computer slept or was stopped meanwhile.
export const NotSleeping = phrasesOf("NotSleeping", {
  off: "Sleep when done is off",
  not_done: "downloads aren't done",
  too_soon: "its countdown hasn't ended",
  too_late: "its countdown ended a while ago",
});

// Who wrote a want or a layer, and when (ARCHITECTURE.md, Tasks, "Wants
// are stored").
export const Stamp = annotate(
  struct({
    at: Instant,
    device: opt(DeviceId),
    client: ClientKind,
  }),
  { identifier: "Stamp" },
);

export const LayerCode = enumOf(
  "LayerCode",
  {
    shipped: "Arroxy's shipped values",
    defaults: "The user's defaults",
    type_defaults: "The user's defaults for this library type",
    profile: "The profile",
    add: "The add",
    list: "Its list's task: that task's answers and edits",
    task: "The task: answers and edits",
    started: "What its step started with, fixed while that step's files carry",
  },
  {
    shipped: "Arroxy's shipped values",
    defaults: "your defaults",
    type_defaults: "your defaults for this library type",
    profile: "the profile",
    add: "the add",
    list: "its list's task",
    task: "the task",
    started: "its started step",
  },
);
// Where a resolved value comes from, as every surface words it: a user
// layer (`set`), a built-in profile's own value, or Arroxy's pick.  A choice
// is binding when set or built-in, steering when Automatic.
export const ChoiceSource = annotate(
  enumOf("ChoiceSource", {
    set: "Set by the user: this download, a profile, or their defaults",
    built_in: "A built-in profile's own value",
    automatic: "Automatic: Arroxy's pick",
  }),
  { identifier: "ChoiceSource" },
);

export const Resource = enumOf(
  "Resource",
  {
    network: "The network: downloads",
    probe: "Link lookups",
    cpu: "The CPU",
    gpu: "The GPU",
    upload: "Upload",
  },
  {
    network: "download",
    probe: "lookup",
    cpu: "CPU",
    gpu: "GPU",
    upload: "upload",
  },
);
export const StepKind = enumOf(
  "StepKind",
  {
    probe: "Finds out what the input offers",
    entry_probe: "Fills in one entry of a list",
    screen: "Screens a list's entries",
    fetch: "Gets files from the site",
    segments: "Gets SponsorBlock's segments",
    lyrics: "Gets a song's lyrics, from its own site or lrclib.net",
    pass: "Makes or changes files",
    deliver: "Moves the finished files into their folder",
    seed: "Seeds a torrent",
  },
  {
    probe: "lookup",
    entry_probe: "item lookup",
    screen: "screening",
    fetch: "download",
    segments: "sponsor segment lookup",
    lyrics: "lyrics lookup",
    pass: "processing",
    deliver: "delivery",
    seed: "seeding",
  },
);
export const PausedBy = enumOf("PausedBy", {
  task: "Its own pause",
  add: "Its add's pause",
  queue: "The queue's pause",
});
// The section of Downloads a task sits in (ARCHITECTURE.md, Waits, "The
// core puts each task in one section").  Declared in Downloads' display
// order, which the queue record's `sections` follow, so reordering it
// reorders every client.
export const TaskSection = enumOf("TaskSection", {
  needsYou: "Needs you: failed, asks a question, or waits on a hold only you can lift",
  downloading: "Downloading: started, and no pause holds it",
  inLine: "In line: not started yet",
  paused: "Paused by you, its add or the whole queue",
  done: "Finished or cancelled",
});
export const LiveKind = enumOf("LiveKind", {
  live: "A live stream, recorded as it runs",
  premiere: "A premiere, fetched whole once it ends",
  upcoming: "Not started yet",
});

// A feedback report's screenshots: how many, and the most bytes each
// may hold once decoded, which the intake refuses past (ARCHITECTURE.md,
// Daemon, "Feedback screenshots").
export const FEEDBACK_IMAGES_COUNT = 3;
export const FEEDBACK_IMAGE_BYTES = 2_000_000;
// The longest side of a screenshot, in pixels, which the intake's viewers
// and its decompression budget assume.
export const FEEDBACK_IMAGE_SIDE = 2560;
