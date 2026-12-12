// The window's one seam to the core: the records' types as a client reads
// them, and the store every screen reads and writes through. Screens send
// the actions the core composed and the calls the contract defines, never a
// verb of their own.
import { useSyncExternalStore } from "react";
import type { In, Read } from "@arroxy/contract/codec";
import type { Action as ActionDef } from "@arroxy/contract/outcomes";
import type { PlanAnswer, PlanPayload as PlanDef } from "@arroxy/contract/plan";
import type {
  AddRecord,
  DefaultsRecord,
  DeviceRecord,
  FeedbackRecord,
  ImportRecord,
  GoBackRecord,
  NotesRecord,
  ListedRecord,
  ProfileGroupRecord,
  ProfileRecord,
  QueueRecord,
  SettingRecords,
  SignInRecord,
  SiteRecord,
  TaskRecord,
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
import type { Hotkey } from "@/commands/keys";
import type { AddPayload as AddDef, EditItem as EditDef } from "@arroxy/contract/writes";
import type {
  Bounds,
  ExploreCookie,
  ExplorePlace,
  ExploreProblem,
  ExploreState,
  ExploreVerb,
} from "@arroxy/client/explore";

export type Task = Read<typeof TaskRecord>;
/** What a feedback report carries beside the person's words, as the core shows it. */
export type FeedbackRead = Read<typeof FeedbackRecord>;
export type ImportRead = Read<typeof ImportRecord>;
export type GoBackRead = Read<typeof GoBackRecord>;
/** What changed in the running version and in each release since the one last seen. */
export type NotesRead = Read<typeof NotesRecord>;
export type Add = Read<typeof AddRecord>;
/** One entry a list's question lists, as its walk listed it. */
export type Listed = Read<typeof ListedRecord>;
export type Queue = Read<typeof QueueRecord>;
export type Profile = Read<typeof ProfileRecord>;
export type ProfileGroup = Read<typeof ProfileGroupRecord>;
export type SignIn = Read<typeof SignInRecord>;
/** A site's own settings: the profile its links get when an add names none. */
export type Site = Read<typeof SiteRecord>;
export type Device = Read<typeof DeviceRecord>;
export type Plan = Read<typeof PlanAnswer>;
/** What `plan` judges: links, a draft add, or a draft edit such as a task as it stands. */
export type PlanPayload = In<typeof PlanDef>;
export type Action = Read<typeof ActionDef>;
export type Setting = Read<(typeof SettingRecords)[number]>;
export type Defaults = Read<typeof DefaultsRecord>;
export type AddPayload = In<typeof AddDef>;
/** One item of the contract's `edit`: a ref, its patch and the revision it was read at. */
export type EditItem = In<typeof EditDef>;
/** What a write answers: per ref, what changed, what was skipped and why, and what applies now. */
export type WriteReport = Read<typeof ReportDef>;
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
 * (`stopped`); or one that sent a frame this window can't read, so that
 * the two don't agree (`unreadable`).
 */
export type Connection =
  | {
      readonly _tag: "ready" | "starting" | "stopping" | "hung" | "lost" | "stopped" | "unreadable";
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
  readonly hotkey: ShellBridge["hotkey"];
  readonly notifications: ShellBridge["notifications"];
  readonly versions: ShellBridge["versions"];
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
};
export type { Bounds, ExplorePlace, ExploreProblem, ExploreState, ExploreVerb };
/** What a person picks on the core's computer: a folder or a file. */
export type Need = "folder" | "file";

/** A coded line the core gave, by its catalog kind and what it is about, such as a link; a problem carries what its field takes. */
export type Line = Problem & { readonly kind: CodeKind; readonly about?: string };

/** Why the core didn't save a change: its refusal's problems, or its report's skips, each by its catalog kind. */
export type UnsavedLines = ReadonlyArray<Line & { readonly kind: "problem" | "refusal" | "skip" }>;

/**
 * A short confirmation: a catalog key and its values, the coded reasons the
 * core gave beneath it, each by its catalog kind (such as `ignored` or
 * `problem`) and what it is about, such as a link, and the actions it offers.
 */
export type Toast = {
  readonly id: number;
  readonly key: string;
  readonly values?: Record<string, unknown>;
  readonly lines?: ReadonlyArray<Line>;
  readonly actions?: ReadonlyArray<Action>;
  /**
   * The adds `actions` came from, by key: the toast then shows what their live
   * records offer, so a Pause goes once nothing of them can be paused.
   */
  readonly adds?: ReadonlyArray<string>;
  /** Puts back what the toast reports, which only this window can: shown as Undo. */
  readonly undo?: () => void;
  /** When what it offers ends, such as a paste's Undo: it shows until then. */
  readonly until?: string;
};

export type Store = {
  readonly tasks: ReadonlyArray<Task>;
  readonly queue: Queue;
  readonly profiles: ReadonlyArray<Profile>;
  /** The groups the profiles sort into, in no order: `order` gives it. */
  readonly profileGroups: ReadonlyArray<ProfileGroup>;
  readonly signIns: ReadonlyArray<SignIn>;
  /** The sites that remember a profile, by key. */
  readonly sites: ReadonlyArray<Site>;
  readonly settings: ReadonlyArray<Setting>;
  readonly defaults: Defaults;
  readonly prefs: Prefs;
  /** This window's device, as the core's record shows it; none until it answers. */
  readonly device?: Device;
  readonly connection: Connection;
  readonly shell?: Shell;
  /** Absent outside the desktop app. */
  readonly explore?: Explore;
  readonly toasts: ReadonlyArray<Toast>;
  /**
   * The links of the latest copy the desktop app's clipboard watch offered,
   * until `takeCopied`; none outside the app or once taken. A newer copy replaces an untaken one.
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
   * to show. An add settles with no write results or notices and `added`,
   * the tasks it made, none when it added nothing. `dryRun`: an `edit` or
   * `remove` call reports what it would do and changes nothing; any other
   * call rejects.
   */
  send: (
    a: Action,
    fills?: ReadonlyArray<Fill>,
    o?: { readonly dryRun?: boolean; readonly quiet?: boolean },
  ) => Promise<
    | (WriteReport & {
        readonly added?: ReadonlyArray<string>;
        readonly said?: Omit<Toast, "id">;
      })
    | undefined
  >;
  /**
   * The actions that apply to some of these tasks, each with its reach and
   * `confirm`, as the store's `watch` of that set holds them.
   */
  setActions: (ids: ReadonlyArray<string>) => ReadonlyArray<Action>;
  /**
   * Keeps the actions of these tasks current while a screen shows them;
   * answers its release.
   */
  followSet: (ids: ReadonlyArray<string>) => () => void;
  /**
   * The tasks a ref the core composed names, such as a trouble's on the
   * queue's record, and the actions that apply to them, each with its
   * reach, as the store's `watch` of that ref holds them; undefined until
   * its first answer or while no screen follows it.
   */
  refSet: (
    of: unknown,
  ) => { readonly tasks: ReadonlyArray<Task>; readonly actions: ReadonlyArray<Action> } | undefined;
  /** Keeps a ref's set (`refSet`) current while a screen shows it; answers its release. */
  followRef: (of: unknown) => () => void;
  /**
   * Reads one task as `get` does, with what only `get` carries: its offer,
   * its picks and its profile actions.
   */
  getTask: (id: string) => Promise<Task>;
  /** Reads one add as `get` does, its actions as they stand now. */
  getAdd: (key: string) => Promise<Add>;
  /** What a feedback report would carry, as the core shows it; undefined where this core offers no feedback. */
  feedback: () => Promise<FeedbackRead | undefined>;
  /** The import's question after old Arroxy, as the core shows it now; undefined with none open. */
  importQuestion: () => Promise<ImportRead | undefined>;
  /** How to go back to old Arroxy from this install; undefined where this core found no old Arroxy. */
  goBack: () => Promise<GoBackRead | undefined>;
  /** What's new in `language`, as the window shows it: the running version's notes and those of the releases since the one last seen. */
  notes: (language: string) => Promise<NotesRead>;
  /** An item's picture as the core serves it, as a URL; undefined while it has none. */
  thumbnail: (item: { readonly site: string; readonly id: string }) => Promise<string | undefined>;
  /** `plan`: what the core says the links, draft or edit would make, asking no site. */
  plan: (p: PlanPayload) => Promise<Plan>;
  /**
   * Sends `edit`: profiles, settings, the defaults and sign-ins change
   * through it. `dryRun`: reports what it would do and changes nothing.
   */
  edit: (items: ReadonlyArray<EditItem>, o?: { readonly dryRun?: boolean }) => Promise<WriteReport>;
  /**
   * Changes this device's preferences. Where the core refuses the change,
   * `refused` hears why first, and the window's toast says it unless
   * `refused` answers that it did; a call that fails is the toast's.
   */
  setPrefs: (p: PrefsPatch, o?: { readonly refused?: (why: UnsavedLines) => boolean }) => void;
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
  readonly pick?: (need: Need, title: string, at?: string) => Promise<ReadonlyArray<string>>;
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
  /** Drops a toast from those waiting to show, once a host has shown it. */
  dismiss: (toast: number) => void;
};

/** Explore's page state, re-rendering the caller on each page event. */
export const useExploreState = (e: Explore) => useSyncExternalStore(e.subscribe, e.get);

export type { Paged, Tally } from "./live/store";
export {
  LiveStoreProvider as StoreProvider,
  reportCrash,
  useLiveClock as useClock,
  useLiveNames as useNames,
  useLiveProfileRecords as useProfileRecords,
  useLiveStore as useStore,
  useAdds,
  useListed,
  useNamedTasks,
  usePaged,
  useCounts,
  useCountsOnce,
  useTally,
  usePaste,
  usePopular,
  useKindUses,
  useEnumMessages,
  useSetActions,
  useRefSets,
} from "./live/store";
