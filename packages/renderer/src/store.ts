// The window's one seam to the core: the records' types as a client reads
// them, and the store every screen reads and writes through. Screens send
// the actions the core composed and the calls the contract defines, never a
// verb of their own.
import { useSyncExternalStore } from "react";
import type { Task, WholeTask } from "@arroxy/client/status";
import type { In, Read } from "@arroxy/contract/codec";
import type { Action as ActionDef } from "@arroxy/contract/outcomes";
import type { PlanAnswer, PlanPayload as PlanDef } from "@arroxy/contract/plan";
import type {
  AddRecord,
  AiAnswerRecord,
  AiChatRecord,
  AiServiceRecord,
  DefaultsRecord,
  DeviceRecord,
  EntryRecord,
  FeedbackRecord,
  GateRecord,
  VoteRecord,
  ImportRecord,
  GoBackRecord,
  ResetRecord,
  NotesRecord,
  ListedRecord,
  PassageRecord,
  LogLine as LogLineDef,
  ProfileGroupRecord,
  ProfileRecord,
  ItemRecord,
  OwnFolderRecord,
  TorrentCategoryRecord,
  TorrentRecord,
  TextModelRecord,
  QueueRecord,
  LyricsRecord,
  ResultRecord,
  SettingRecords,
  SignInRecord,
  SiteAnswerRecord,
  SiteCommentRecord,
  SitePageProblem,
  SitePageRecord,
  SitePageRow,
  SiteRecord,
  TypeDefaultsRecord,
} from "@arroxy/contract/records";
import type { WriteReport as ReportDef } from "@arroxy/contract/calls";
import type { Coded, CodeKind, Problem } from "@arroxy/client/text";
import type {
  AppResult,
  CommandState,
  CommandUnsupported,
  HotkeyState,
  ShellBridge,
} from "@arroxy/client/bridge";
import type { Contrast, Glass, ThemeId } from "@arroxy/contract/values";
import type { Hotkey } from "@/commands/keys";
import type { AddPayload as AddDef, EditItem as EditDef } from "@arroxy/contract/writes";
import type {
  Bounds,
  ExploreCookie,
  ExplorePlace,
  ExploreProblem,
  ExploreState,
  ExploreToastEvent,
  ExploreToasts,
  ExploreVerb,
} from "@arroxy/client/explore";

export type { Task, WholeTask };
/** Whether a task came with its resolved choices, as only one asked for whole does (`useWholeTask`). */
export const isWhole = (t: Task): t is WholeTask => t.resolved !== undefined;
/** What a feedback report carries beside the person's words, as the core shows it. */
export type FeedbackRead = Read<typeof FeedbackRecord>;
export type VoteRead = Read<typeof VoteRecord>;
export type ImportRead = Read<typeof ImportRecord>;
export type GoBackRead = Read<typeof GoBackRecord>;
export type ResetRead = Read<typeof ResetRecord>;
/** What changed in the running version and in each release since the one last seen. */
export type NotesRead = Read<typeof NotesRecord>;
/** One line of what Arroxy did and what went wrong. */
export type LogLine = Read<typeof LogLineDef>;
export type Add = Read<typeof AddRecord>;
/** A file the library records, with the actions that fit it. */
export type Result = Read<typeof ResultRecord>;
export type Lyrics = Read<typeof LyricsRecord>;
/** A paragraph of a result's current transcript. */
export type Passage = Read<typeof PassageRecord>;
/** One entry a list's question lists, as its walk listed it. */
export type Listed = Read<typeof ListedRecord>;
export type Queue = Read<typeof QueueRecord>;
export type Gate = Read<typeof GateRecord>;
export type Profile = Read<typeof ProfileRecord>;
export type ProfileGroup = Read<typeof ProfileGroupRecord>;
export type SignIn = Read<typeof SignInRecord>;
/** A site's own settings: the profile its links get when an add names none. */
export type Site = Read<typeof SiteRecord>;
export type Device = Read<typeof DeviceRecord>;
/** What a site shows at an address, as the core reads it: its kind, header, first rows and actions. */
export type SitePage = Read<typeof SitePageRecord>;
/** One row of a site page: a link with what the site shows of it. */
export type PageRow = Read<typeof SitePageRow>;
/** Why a read gave no page, or no more rows of one. */
export type PageProblem = Read<typeof SitePageProblem>;
/** A comment on a video's page, as the site shows it. */
export type Comment = Read<typeof SiteCommentRecord>;
/** What a site answered one request of Arroxy's. */
export type SiteAnswer = Read<typeof SiteAnswerRecord>;
/**
 * A read of a video's comments, as `PageRows` is of rows: `next` reads the
 * ones after them; `siteCount`, on a first read, how many the site says the
 * video has, replies counted.
 */
export type Comments = {
  readonly comments: ReadonlyArray<Comment>;
  readonly next: string | undefined;
  readonly problem: PageProblem | undefined;
  readonly siteCount: number | undefined;
};
/** A list the person follows, as its item record shows it. */
export type Followed = Read<typeof ItemRecord>;
/** A thing the library knows, as the Library's screen reads it: a list's completeness, which names its every entry, left out. */
export type LibraryItem = Omit<Followed, "list" | "tasks"> & {
  readonly list?: Pick<
    NonNullable<Followed["list"]>,
    "libraryType" | "group" | "newestFirst" | "folders"
  >;
};
/** How far a thing was played, or a list, as the core says it at that `revision` of its record. */
export type PlayedNow = Pick<LibraryItem, "ref" | "revision" | "played" | "progress">;
/** A document that lies beside a lesson of the person's own, or beside a course's. */
export type BesideFile = NonNullable<Followed["beside"]>["files"][number];
/** The person's notes on a thing, as the note Arroxy keeps for it in their folder has them. */
export type ItemNotes = NonNullable<Followed["notes"]>;
/** A folder of videos and music the person added to the Library. */
export type OwnFolder = Read<typeof OwnFolderRecord>;
/** What Arroxy downloads from other people by BitTorrent and shares with them, as a list of them holds it. */
export type Torrent = Read<typeof TorrentRecord>;
/** What the person sorts torrents into, which may have a folder and a way of sharing. */
export type TorrentCategory = Read<typeof TorrentCategoryRecord>;
/** One of the AIs that can answer for the person. */
export type AiService = Read<typeof AiServiceRecord>;
/** A model of one, as it is picked. */
export type AiModel = NonNullable<AiService["models"]>[number];
/** What was asked of an AI about one file, and its answers. */
export type AiChat = Read<typeof AiChatRecord>;
export type AiAnswer = Read<typeof AiAnswerRecord>;
/** A model that writes down speech or translates on the core's computer. */
export type TextModel = Read<typeof TextModelRecord>;
/** What an entry's own actions need of it. */
export type ActedOn = Pick<
  LibraryItem,
  | "ref"
  | "revision"
  | "message"
  | "actions"
  | "results"
  | "found"
  | "list"
  | "hasTranscript"
  | "makingText"
>;
/** One entry of a list, with what its adds decided of it. */
export type Entry = Read<typeof EntryRecord>;
/** Which rows `pageRows` reads: a page's, or Following's (`refresh`: check the followed channels now). */
export type RowsOf =
  | { readonly page: string }
  | { readonly following: true; readonly refresh?: true };
/** A read of rows: `next` is the token for the rest, `checked` when Following's channels were last checked. */
export type PageRows = {
  readonly rows: ReadonlyArray<PageRow>;
  readonly next: string | undefined;
  readonly problem: PageProblem | undefined;
  readonly checked: string | undefined;
};
export type Plan = Read<typeof PlanAnswer>;
/** What `plan` judges: links, a draft add, or a draft edit such as a task as it stands. */
export type PlanPayload = In<typeof PlanDef>;
export type Action = Read<typeof ActionDef>;
export type Setting = Read<(typeof SettingRecords)[number]>;
export type Defaults = Read<typeof DefaultsRecord>;
export type TypeDefaults = Read<typeof TypeDefaultsRecord>;
export type AddPayload = In<typeof AddDef>;
/** One item of the contract's `edit`: a ref, its patch and the revision it was read at. */
export type EditItem = In<typeof EditDef>;
/** What a write answers: per ref, what changed, what was skipped and why, and what applies now. */
export type WriteReport = Read<typeof ReportDef>;
/**
 * What this window plays of a watch look-up, as the core's `play` answers it,
 * each path made a URL this window reads: a DASH manifest, else the one file
 * that plays whole; its length (ms); the picture size that names each of its
 * pictures, by its own height; and its captions, WebVTT, each labelled by the
 * core, which tells the video's own from automatic ones.
 */
export type Playback = {
  readonly manifest?: string;
  readonly media?: string;
  readonly duration: number;
  /** A live stream: no length, and a manifest that moves as it goes on. */
  readonly live?: true;
  readonly pictures?: ReadonlyArray<{ readonly height: number; readonly pictureSize: number }>;
  readonly captions: ReadonlyArray<{
    readonly language: string;
    readonly label: string;
    readonly url: string;
  }>;
};
/**
 * What the core answers a play: its playback, or its reasons for refusing
 * it, the skips it gave (none where it gave no reason). Asking again is
 * always safe: the core decides again.
 */
export type Played = Playback | { readonly refused: UnsavedLines };

/** A file whose text, playback or chat is meant: a download's result, or one of the person's own. */
export type FileOwner = { readonly _tag: "result" | "found_file"; readonly id: string };

/** A value for one of an action's slots, at the path the slot names (`forward`). */
export type Fill = {
  readonly at: ReadonlyArray<string | number>;
  readonly value: unknown;
};

/**
 * A change to this device's preferences; null puts one back to what Arroxy
 * ships. The device's profile is always one, so it never takes null.
 */
export type PrefsPatch = {
  readonly [K in Pref]?: Prefs[K] | null;
} & {
  readonly activeProfile?: string;
};

/** One of this device's preferences that Arroxy ships a value for. */
export type Pref = Exclude<keyof Prefs, "activeProfile" | "userSet">;

/**
 * This device's own preferences, which only its windows read: its record's
 * spec (`DeviceW`), and Explore's search engine, which this window keeps.
 * Each is the user's value, else what Arroxy ships. `language` empty: as
 * the system.
 */
export type Prefs = {
  /** The profile this device's new downloads use; undefined until the core says. */
  readonly activeProfile: string | undefined;
  readonly theme: "system" | "light" | "dark";
  /** The theme the window takes while light, and while dark; Arroxy's own for one this window doesn't know. */
  readonly lightTheme: ThemeId;
  readonly darkTheme: ThemeId;
  readonly contrast: Contrast;
  /** The hue of an accent of the user's own; undefined: the theme's. */
  readonly accent: number | undefined;
  /** How much of the window is glass; undefined: as much as its theme is made with (`glassOf`). */
  readonly glass: Glass | undefined;
  /** `system`, or an installed font's name; undefined: Arroxy's own. */
  readonly font: string | undefined;
  /** What body text measures, in pixels at 100% zoom. */
  readonly textSize: number;
  readonly zoom: number;
  readonly language: string;
  readonly clipboardWatch: boolean;
  /** Whether the app tells the OS when a download or a tool needs the user. */
  readonly notifications: boolean;
  readonly closeToTray: boolean;
  /** Whether the global hotkey is on, and its keys either way; undefined until the core says. */
  readonly hotkeyOn: boolean;
  readonly hotkey: Hotkey | undefined;
  readonly searchEngine: string;
  /** Which side of Explore's page its Downloads stand on. */
  readonly downloadsSide: "right" | "left";
  /** Whether they stand beside that page or over it. */
  readonly downloadsPosition: "beside" | "over";
  /** The sidebar's screens from the top, and the entries it hides, by the contract's ids (view/sidebarEntries.ts). */
  readonly sidebarOrder: ReadonlyArray<string>;
  readonly sidebarHidden: ReadonlyArray<string>;
  /** The search words typed in the add bar go to, by its key; nothing until the core says. */
  readonly searchOn: string | undefined;
  /** The same for a list of names. */
  readonly namesOn: string | undefined;
  /** The profiles kept on the download bar beside its own, by key (`view/quickProfiles.ts`); undefined until the core says. */
  readonly quickProfiles: ReadonlyArray<string> | undefined;
  /** The preferences the user set, which null puts back to what Arroxy ships. */
  readonly userSet: ReadonlySet<Pref>;
};

export type { Coded };

/**
 * Whether this window reaches a core, and if not why, as the handshake and
 * the app report it (ARCHITECTURE.md, Daemon, "Startup state"): the
 * daemon starting, updating its database, failed (a boot failure's code)
 * or stopping; one that holds the lock but never proves itself
 * (`hung`), which only Force stop ends; one that died without draining
 * (`lost`); one that said it was stopping before its session ended
 * (`stopped`); none answering a browser's window, which nothing starts a
 * core for (`absent`); or one that sent a frame this window can't read, so
 * that the two don't agree (`unreadable`).
 */
export type Connection =
  | {
      readonly _tag:
        | "ready"
        | "starting"
        | "stopping"
        | "hung"
        | "lost"
        | "stopped"
        | "absent"
        | "unreadable";
    }
  | { readonly _tag: "migrating"; readonly from: number; readonly to: number }
  | { readonly _tag: "failed"; readonly reason: Coded };

/**
 * What only the desktop app does on its own computer, which its shell
 * carries out (`ShellBridge`, packages/client/src/bridge.ts): the `arroxy`
 * command on the PATH, each verb answering how it stands after;
 * Restart to update (see docs/adr/0011-every-request-on-the-users-route.md); the app's Restart, Force stop and Quit, which
 * answer the question it asks about a core it can't have; whether this
 * desktop shows the tray icon, without which closing the window quits; and
 * whether the OS gave the app the download shortcut's keys. A
 * verb that fails rejects with the shell's reason, in words a person reads.
 */
export type Shell = {
  readonly command: ShellBridge["command"];
  readonly restartToUpdate: () => Promise<void>;
  readonly app: ShellBridge["app"];
  readonly tray: () => Promise<boolean>;
  readonly login: ShellBridge["login"];
  readonly opens: ShellBridge["opens"];
  readonly hotkey: ShellBridge["hotkey"];
  readonly notifications: ShellBridge["notifications"];
  readonly versions: ShellBridge["versions"];
  readonly showLogs: ShellBridge["showLogs"];
};
export type { AppResult, CommandState, CommandUnsupported, HotkeyState };

/**
 * Explore, the desktop app's built-in browser, whose page the shell lays
 * over the area the Explore screen leaves for it. One object for the
 * window's life, so a page event re-renders only what reads its state
 * (`useExploreState`).
 */
export type Explore = {
  /** The page's state: the same object until it changes. */
  readonly get: () => ExploreState;
  readonly subscribe: (f: () => void) => () => void;
  /** Settles once the shell has done it. */
  readonly do: (v: ExploreVerb) => Promise<void>;
  /** Settles once the shell has placed the page. */
  readonly place: (p: ExplorePlace) => Promise<void>;
  readonly shot: () => Promise<string | undefined>;
  /** The cookies in Explore's session, without their values. */
  readonly cookies: () => Promise<ReadonlyArray<ExploreCookie>>;
  /** Shows the window's toasts over the page while it shows (`ExploreBridge`'s `toasts`). */
  readonly toasts: (t: ExploreToasts) => Promise<void>;
  /** Hears what became of each toast `toasts` showed; answers a function that stops it. */
  readonly onToast: (f: (e: ExploreToastEvent) => void) => () => void;
  /** Hears each add the person began on the page itself (`ExploreBridge`'s `onAdd`). */
  readonly onAdd: (f: (call: unknown) => void) => () => void;
};
export type { Bounds, ExplorePlace, ExploreProblem, ExploreState, ExploreVerb };
/** What a person picks on the core's computer: a folder or a file. */
/** A file by its thing, as the page that opens its text is asked for it (view/nav.ts, `At`). */
export type TextAt = {
  readonly of: FileOwner;
  readonly item: { readonly site: string; readonly id: string };
  /** The download that shows it in Downloads. */
  readonly task?: string;
  /** Whether it has a text yet. */
  readonly says: boolean;
};

export type Need = "folder" | "file";

/**
 * A coded line the core gave, by its catalog kind and what it is about, such
 * as a link; a problem carries what its field takes, and a skip the record it
 * is about (`of`) and the one it says isn't there (`missing`).  `names`: the
 * downloads it is about, by their titles, as the window says them.
 */
export type Line = Problem & {
  readonly kind: CodeKind;
  readonly about?: string;
  readonly names?: string;
  readonly of?: { readonly [field: string]: unknown };
  readonly missing?: { readonly [field: string]: unknown };
};

/**
 * Why the core didn't save a change: its refusal's problems, its report's
 * skips, or why the window had no session with it, each by its catalog kind.
 */
export type UnsavedLines = ReadonlyArray<
  Line & {
    readonly kind:
      | "problem"
      | "refusal"
      | "skip"
      | "boot_failure"
      | "handshake_refusal"
      | "connect_failure"
      | "call_failure";
  }
>;

/**
 * Why a write wasn't saved: coded reasons, the core's or why the window had
 * no session with it, or the message of a call that failed otherwise, which
 * no catalog codes.
 */
export type Unsaved = { readonly lines: UnsavedLines } | { readonly reason: string };

/**
 * A short confirmation: a catalog key and its values, the coded reasons the
 * core gave beneath it, each by its catalog kind (such as `ignored` or
 * `problem`) and what it is about, such as a link, and the actions it offers.
 */
export type Toast = {
  readonly id: number;
  readonly key: string;
  readonly values?: Record<string, unknown>;
  /**
   * The heading in place of `key`'s words, where one line of the core's says
   * all the toast reports, as why a file wasn't opened does: worded as the
   * window words the core's lines, so the toast doesn't say its kind twice.
   */
  readonly heading?: Line;
  readonly lines?: ReadonlyArray<Line>;
  readonly actions?: ReadonlyArray<Action>;
  /**
   * The adds `actions` came from, by key: the toast then shows what their live
   * records offer, so a Pause goes once nothing of them can be paused.
   */
  readonly adds?: ReadonlyArray<string>;
  /** Puts back what the toast reports, which only this window can: shown as Undo. */
  readonly undo?: () => void;
  /** A next step only this window can take, by its button's catalog key. */
  readonly also?: { readonly key: string; readonly run: () => void };
  /** Shows where what the toast reports waits, in this window: shown as Show. */
  readonly show?: () => void;
  /** When what it offers ends, such as a paste's Undo: it shows until then. */
  readonly until?: string;
};

export type Store = {
  readonly tasks: ReadonlyArray<Task>;
  /** Some of a paste's links or of the downloads are still to come into `tasks`, as after a start with thousands. */
  readonly tasksComing?: true;
  /**
   * Some of the downloads still to come are yet to be read, which come in the
   * order Downloads shows them: one that isn't in `tasks` may be one of these,
   * so nothing is counted, and nothing taken for gone or for all there is,
   * until this goes. How many are read, and of how many once the core has said.
   */
  readonly downloadsComing?: { readonly read: number; readonly of: number | undefined };
  /**
   * The first download that fits `is` among all this window holds: those in
   * `tasks`, then any a screen reads by itself, such as one Find shows before
   * the list reaches it. For one shown now, as when its button is pressed; a
   * screen that outlives what showed it reads it with `useNamedTasks`.
   */
  readonly taskHeld: (is: (t: Task) => boolean) => Task | undefined;
  readonly queue: Queue;
  readonly profiles: ReadonlyArray<Profile>;
  /** The groups the profiles sort into, in no order: `order` gives it. */
  readonly profileGroups: ReadonlyArray<ProfileGroup>;
  /** The sites the user set, as Sites lists them: the core decides which. */
  readonly signIns: ReadonlyArray<SignIn>;
  /** Every site Arroxy knows a sign-in for, the set ones included: the search Sites signs in from, and each site's hosts. */
  readonly allSignIns: ReadonlyArray<SignIn>;
  /** The sites that remember a profile, by key. */
  readonly sites: ReadonlyArray<Site>;
  readonly settings: ReadonlyArray<Setting>;
  readonly defaults: Defaults;
  /** Your defaults for files alone: the folder a link's own file goes to. */
  readonly fileDefaults: TypeDefaults;
  readonly prefs: Prefs;
  /** This window's device, as the core's record shows it; none until it answers. */
  readonly device?: Device;
  /** The votes this core sent, from any client; none where it has no feedback address, or until it answers. */
  readonly votes?: VoteRead;
  readonly connection: Connection;
  readonly shell?: Shell;
  /** Absent outside the desktop app. */
  readonly explore?: Explore;
  readonly toasts: ReadonlyArray<Toast>;
  /**
   * The links the desktop app's clipboard watch offered, each once, oldest
   * first, until `takeCopied`; none outside the app or once taken.
   */
  readonly copied: ReadonlyArray<string>;
  readonly takeCopied: () => void;
  /**
   * Sends an action's call as the core composed it, `fills` in its slots,
   * such as a question's picks; settles once the core has answered, with
   * its write report when the call writes records, such as the profile
   * Save as new made; rejects when the core refuses the call. An add's
   * call, such as a paste's Look up, is confirmed in a toast from the
   * core's report (how many it added, each link it skipped, its notices,
   * or why it added nothing), and never rejects; `quiet`: no toast, for a
   * screen that shows what it added itself, and `said`, what the toast
   * would have said when something was skipped, noticed or refused, for it
   * to show; `shows`, the skips an add's caller says itself, such as
   * `in_downloads` under its Download, which its toast leaves out; `from`,
   * an add made on the Explore screen, and whether Downloads stood open there; `listed`, a list in sight shows what an add made, so its
   * toast says only what else there is to say. An add
   * settles with no write results or notices, `added`, the tasks it made,
   * and `add`, the add, none when it added nothing, and `skipped`, the
   * links it left out, each with the core's reason; `unknown` when no answer
   * came, so the core may have stored it. `dryRun`: an `edit` or `remove` call reports what it would do and changes nothing; any other
   * call rejects.
   */
  send: (
    a: Action,
    fills?: ReadonlyArray<Fill>,
    o?: {
      readonly dryRun?: boolean;
      readonly quiet?: boolean;
      readonly shows?: ReadonlyArray<string>;
      readonly from?: "explore" | "explore_downloads";
      readonly listed?: boolean;
    },
  ) => Promise<
    | (WriteReport & {
        readonly added?: ReadonlyArray<string>;
        readonly add?: string;
        readonly skipped?: WriteReport["results"][number]["skipped"];
        readonly said?: Omit<Toast, "id">;
        readonly unknown?: true;
      })
    | undefined
  >;
  /**
   * Reads one task as `get` does, with what only `get` carries: its offer,
   * its picks and its profile actions.
   */
  getTask: (id: string) => Promise<WholeTask>;
  /** The revision the core holds now of each of these tasks, by id; one it no longer has is left out. */
  taskRevisions: (ids: ReadonlyArray<string>) => Promise<ReadonlyMap<string, string>>;
  /** The first records a question's `listed` ref names, in listing order, read once: a search's results. */
  listedOnce: (of: unknown) => Promise<ReadonlyArray<Listed>>;
  /** Reads one add as `get` does, its actions as they stand now; one the core doesn't have rejects with `AddGone`. */
  getAdd: (key: string) => Promise<Add>;
  /** Reads one torrent as `get` does, with what a list of them leaves out, such as its files; undefined where it isn't there. */
  getTorrent: (id: string) => Promise<Torrent | undefined>;
  /** Reads one of the core's settings as `get` does, with what may have changed and nobody told of, such as the computer's network connections. */
  getSetting: (key: string) => Promise<Setting | undefined>;
  /** Reads one result as `get` does, its actions as they stand now. */
  getResult: (id: string) => Promise<Result>;
  /** The models that run on the core's computer, as they are now (`useTextModels` follows them). */
  textModels: () => Promise<ReadonlyArray<TextModel>>;
  /** The words of result `id`'s song, from its lyrics file as it is now; undefined where the file isn't there. */
  getLyrics: (id: string) => Promise<Lyrics | undefined>;
  /** The results whose files are there, by id, of the finished downloads these lists' tasks have under them that `narrowed`, filters of the core, leaves. */
  resultsUnder: (lists: ReadonlyArray<string>, narrowed: object) => Promise<ReadonlyArray<string>>;
  /** What a feedback report, about the task `about` when given, would carry, as the core shows it; undefined where this core offers no feedback. */
  feedback: (about?: string) => Promise<FeedbackRead | undefined>;
  /** The import's question after old Arroxy, as the core shows it now; undefined with none open. */
  importQuestion: () => Promise<ImportRead | undefined>;
  /** How to go back to old Arroxy from this install; undefined where this core found no old Arroxy. */
  goBack: () => Promise<GoBackRead | undefined>;
  /** What Reset Arroxy would take now, part by part. */
  resetArroxy: () => Promise<ResetRead>;
  /** What's new in `language`, as the window shows it: what changed since the version last seen. */
  /** `readOffered`: have the core read the offered update's page first, where it holds none of it. */
  notes: (language: string, readOffered?: boolean) => Promise<NotesRead>;
  /** The log's newest lines, the newest first; none once its file was deleted. */
  logs: () => Promise<ReadonlyArray<LogLine>>;
  /** An item's picture as the core serves it, as a URL; undefined while it has none. */
  thumbnail: (
    item: { readonly site: string; readonly id: string },
    stop?: AbortSignal,
  ) => Promise<string | undefined>;
  /**
   * What the site shows at `address` (`get` of its page). `recognize`: only whether
   * the address has a page and which kind, with no request to the site and no rows.
   * A page is not watched: it is read again when asked for.
   */
  sitePage: (address: string, o?: { readonly recognize?: boolean }) => Promise<SitePage>;
  /** Tells the core that the person opened Explore, for usage reports; once a day is enough. */
  exploreOpened: () => void;
  /** Rows of a page, or of Following, after the token an earlier read gave. */
  pageRows: (of: RowsOf, after?: string) => Promise<PageRows>;
  /**
   * The comments on the video's page at `page`, top first or newest first,
   * or those after the token an earlier read gave. Read from the site only
   * when asked, as rows are.
   */
  comments: (page: string, order: "top" | "newest", after?: string) => Promise<Comments>;
  /**
   * Looks `link` up for this window's player (a watch look-up, whose holder
   * is the player): the task it made, or none and what the core said about
   * the link instead. The core ends it with this window's session, and
   * replaces this session's earlier one.
   */
  watchLookUp: (
    link: string,
  ) => Promise<{ readonly task?: string; readonly said?: Omit<Toast, "id"> }>;
  /**
   * Asks the core to play a watch look-up's task to this window (`edit` with
   * `play`); rejects when the call fails.
   */
  play: (task: string) => Promise<Played>;
  /**
   * Asks the core to play a file from its disk to this window, which plays one
   * at a time; `leftAt`: where it was left, in ms.  `stop` ends that, so the
   * file is out of reach again; `left` keeps where it is now, 0 forgetting it.
   * Rejects when the call fails.
   */
  playFile: (of: FileOwner) => Promise<Played & { readonly leftAt?: number }>;
  stopFile: (of: FileOwner) => Promise<void>;
  /**
   * Asks the core to give this window a document beside the person's own videos to draw,
   * one at a time: where it reads it, by byte ranges, and its size, or the core's reasons
   * for refusing.  `hideDocument` ends that.  Rejects when the call fails.
   */
  showDocument: (
    of: BesideFile["ref"],
  ) => Promise<
    { readonly url: string; readonly size: number } | { readonly refused: UnsavedLines }
  >;
  hideDocument: (of: BesideFile["ref"]) => Promise<void>;
  /** Whose each of these files is, for the page that opens its text; one that is gone is left out. */
  textsAt: (of: ReadonlyArray<FileOwner>) => Promise<ReadonlyArray<TextAt>>;
  leaveFile: (of: FileOwner, at: number) => Promise<void>;
  /** How far these things and lists were played, as the core says it now. */
  playedNow: (
    keys: ReadonlyArray<{ readonly site: string; readonly id: string }>,
  ) => Promise<ReadonlyArray<PlayedNow>>;
  /** Counts them, and all that the lists among them hold, as played to their end, or, `is` false, as never played. */
  markPlayed: (
    keys: ReadonlyArray<{ readonly site: string; readonly id: string }>,
    is: boolean,
  ) => Promise<void>;
  /** It, or the list it is played in, is no more among what to go on with, until it is played again. */
  leaveOff: (of: FileOwner) => Promise<void>;
  /** Notes that the person opened its text; `is` false, that it is no more among what they read last. */
  readText: (of: FileOwner, is: boolean) => Promise<void>;
  /** `plan`: what the core says the links, draft or edit would make, asking no site; `stop`, aborted, ends the core's work on it. */
  plan: (p: PlanPayload, stop?: AbortSignal) => Promise<Plan>;
  /**
   * Sends `edit`: profiles, settings, the defaults and sign-ins change
   * through it. `dryRun`: reports what it would do and changes nothing.
   */
  edit: (items: ReadonlyArray<EditItem>, o?: { readonly dryRun?: boolean }) => Promise<WriteReport>;
  /**
   * Changes this device's preferences. Where the call it sends isn't saved,
   * whatever the reason (`unsaved`), `refused` hears why first, and the
   * window's toast says it unless `refused` answers that it did.
   */
  setPrefs: (p: PrefsPatch, o?: { readonly refused?: (why: Unsaved) => boolean }) => void;
  /**
   * Shows a file or folder on this computer in its file manager, answering
   * `missing` when nothing is there and `refused` for a network path, which
   * it never looks up. Only the desktop app's shell can, on the computer its
   * core runs on.
   */
  readonly reveal?: (path: string) => Promise<"shown" | "missing" | "refused">;
  /**
   * What the user picks on this computer, the core's, in the desktop app's
   * own dialog, which opens at `at` where given: by absolute path, none
   * when they cancel. Only the desktop app's shell can; `usePick` asks a
   * window without it for the path typed.
   */
  readonly pick?: (
    need: Need | "files",
    title: string,
    at?: string,
  ) => Promise<ReadonlyArray<string>>;
  /** Where a file dropped on the window lies; "" for one on no disk. Only the desktop app's shell knows. */
  readonly pathOf?: (file: File) => string;
  /**
   * Opens a visible terminal on this computer, the core's, that runs the
   * command the core's queue record offers to install `tool` with,
   * where the user answers any prompt. Answers false when no terminal could
   * be started; rejects when the core offers no install of `tool` now. Only
   * the desktop app's shell can.
   */
  readonly installTool?: (tool: string) => Promise<boolean>;
  /**
   * Shows a toast, which outlives the screen that raised it. Answers its
   * withdrawal, which takes it away wherever it shows, for a toast that
   * stops being true, such as an Undo that no longer applies.
   */
  toast: (t: Omit<Toast, "id">) => () => void;
  /** Drops a toast once it has gone, closed, pressed or out of time, wherever it showed. */
  dismiss: (toast: number) => void;
};

/** Explore's page state, re-rendering the caller on each page event. */
export const useExploreState = (e: Explore) => useSyncExternalStore(e.subscribe, e.get);

export type { PageOrder, Counted, Paged } from "./live/store";
export { AddGone } from "./live/addGone";
export { useStore, useStoreNow } from "./live/onePress";
export {
  LiveStoreProvider as StoreProvider,
  reportCrash,
  useLiveClock as useClock,
  useLiveNames as useNames,
  useLiveProfileRecords as useProfileRecords,
  useAdds,
  useListed,
  useResultNow,
  useNamedTasks,
  useWholeTask,
  usePaged,
  useAhead,
  type Ask,
  matchesAsk,
  pageAsk,
  useMatches,
  useWhole,
  useCountsOnce,
  useRead,
  type Pages,
  usePages,
  useCounts,
  useEveryGate,
  useGates,
  useQueued,
  useTaskNow,
  useTaskStill,
  useSlots,
  useActedOn,
  useItems,
  useReadResult,
  useReadSet,
  useTextSize,
  usePaste,
  usePasteComing,
  usePasteRead,
  usePopular,
  useOff,
  useOffParts,
  useSearches,
  useKindUses,
  useEnumMessages,
  useFollowed,
  useOwnFolders,
  useTorrents,
  useTorrentCategories,
  useTorrentNow,
  useTorrentCount,
  useBeside,
  useNotesOf,
  useAiServices,
  useAnswer,
  useAnswers,
  useChat,
  useAiModels,
  useTextModels,
  useOfQueue,
  useListName,
  useHeldNow,
  useSetActions,
  useRefSets,
} from "./live/store";
