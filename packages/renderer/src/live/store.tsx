// The live store behind `store.ts`: the client root's live store, read the
// way every screen reads the store. It decides nothing the core decides:
// records, actions, counts and plans all come from the core.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { OffParts } from "@arroxy/contract/areas";
import { FindPage, GetAnswer, WriteReport as WriteReportDef } from "@arroxy/contract/calls";
import { forward, read, readProjected } from "@arroxy/contract/decode";
import { PlanAnswer } from "@arroxy/contract/plan";
import {
  AddRecord,
  AiServiceRecord,
  FeedbackRecord,
  GoBackRecord,
  GotProjected,
  ResetRecord,
  ImportRecord,
  LogLine,
  NotesRecord,
  SitePageRecord,
  LyricsRecord,
  QueueRecord,
  queueCounted,
  ResultRecord,
  TorrentRecord,
  TaskRecord,
} from "@arroxy/contract/records";
import { knownAccent, knownContrast, knownGlass, knownTheme } from "@arroxy/client/themes";
import { eachPlanned } from "@arroxy/client/plans";
import { live, type Live, type LiveState, refKey } from "@arroxy/client/live";
import {
  enumMessages,
  enumsQuery,
  type HomeSite,
  type Names,
  noNames,
  popular,
  popularQuery,
  kindUses,
  usesQuery,
  offParts,
} from "@arroxy/client/names";
import { thumbnails } from "@arroxy/client/thumbnail";
import type {
  Action,
  Add,
  AddPayload,
  Connection,
  Defaults,
  Device,
  Followed,
  ActedOn,
  LibraryItem,
  TextAt,
  OwnFolder,
  Torrent,
  TorrentCategory,
  AiAnswer,
  AiChat,
  FileOwner,
  AiService,
  AiModel,
  TextModel,
  FeedbackRead,
  VoteRead,
  ImportRead,
  Lyrics,
  GoBackRead,
  ResetRead,
  Listed,
  NotesRead,
  Plan,
  Pref,
  PageRows,
  Comments,
  Prefs,
  Profile,
  ProfileGroup,
  Queue,
  Result,
  Setting,
  Shell,
  SignIn,
  Site,
  SitePage,
  Store,
  Task,
  WholeTask,
  Toast,
  TypeDefaults,
  WriteReport,
  Played,
  PlayedNow,
} from "../store";
import { toast as sonner } from "sonner";
import { AddGone } from "./addGone";
import { bridge } from "./bridge";
import { liveExplore } from "./explore";
import { playBase, reachOf } from "./reach";
import { shared } from "../lib/shared";
import { onlyAdded, sendAdd } from "../view/added";
import { finishedUnder } from "../view/downloads";
import { type Gate, type Queued, queuedOf, sameQueued } from "../view/queueSites";
import { keyOf } from "../view/itemKey";
import { readView } from "../view/tableColumns";
import { skipsOf, unsaved, unsavedToast } from "../view/refused";
import { heldPrefs } from "./heldPrefs";
import { lastShown } from "../view/theme";

// The watches every window keeps: each record type a screen reads, all of it.
const base = {
  tasks: { _tag: "task", where: { quietLookUp: false } },
  queue: { _tag: "queue" },
  // Removed profiles too: Profiles shows them on request and restores them.
  profiles: { _tag: "profile", where: { state: ["active", "removed"] } },
  profileGroups: { _tag: "profile_group", where: {} },
  // The sites the user set, which Sites lists.
  signIns: { _tag: "signin", where: {} },
  allSignIns: { _tag: "signin", where: { every: true } },
  // The sites that remember a profile.
  sites: { _tag: "site", where: {} },
  settings: { _tag: "setting", where: {} },
  defaults: { _tag: "defaults", where: {} },
  devices: { _tag: "device", where: {} },
  // None where the core has no feedback address.
  votes: { _tag: "vote" },
} as const;

// The queue's record without what takes the core long to count, which no window waits for: its
// pause and its notices, until the whole one comes.
const queueFirst = {
  fields: Object.keys(QueueRecord.strict.fields).filter(
    (k) => !["_tag", "ref", "revision", ...queueCounted].includes(k),
  ),
};

// The other tasks, those that wait quietly, such as the links of a paste: on their own, as the
// core may take a minute to read a paste of thousands, which no window waits for.
const quiet = { _tag: "task", where: { quietLookUp: true } } as const;

const records = <T,>(s: LiveState, name: keyof typeof base) =>
  [...(s.sets[name]?.records.values() ?? [])] as unknown as ReadonlyArray<T>;

/** The watch a selection's actions come from, by its tasks. */
const setName = (ids: ReadonlyArray<string>) => `set:${[...ids].sort().join(" ")}`;
/** The watch of a ref the core composed, by the ref. */
const refName = (of: unknown, only?: "actions") => `${only ?? "ref"}:${refKey(of)}`;

// The queue record until the core's first answer: nothing queued, no actions.  That answer comes
// without `queueCounted`, whose fields stay as they are here until the counts are in.  The type
// leaves out only what comes with that answer, before which no screen that reads it is drawn.
const noQueue: Omit<Queue, "_tag" | "revision" | "daemon" | "thisDevice"> = {
  ref: { _tag: "queue" },
  want: "go",
  actions: [],
  notices: [],
  tools: [],
  tasks: [],
  sections: [],
  needsPerson: { count: 0, of: { _tag: "task", where: { needsPerson: true } } },
  needsYou: 0,
  message: "",
  troubles: [],
  ifStopped: [],
};
const noDefaults = { ref: { _tag: "defaults" }, spec: {}, actions: [] } as unknown as Defaults;
const noFileDefaults = {
  ref: { _tag: "defaults", libraryType: "files" },
  spec: {},
  actions: [],
} as unknown as TypeDefaults;

// Explore's search engine: a convenience of this window, kept across starts;
// null while the user hasn't picked one.
const engineKey = "arroxy.searchEngine";
const shippedEngine = "duckduckgo";
const storedEngine = (): string | null => {
  try {
    return localStorage.getItem(engineKey);
  } catch {
    return null;
  }
};

// The device record's preferences, as its spec names them.
const devicePrefs = [
  "theme",
  "lightTheme",
  "darkTheme",
  "contrast",
  "accent",
  "glass",
  "font",
  "textSize",
  "zoom",
  "language",
  "clipboardWatch",
  "notifications",
  "closeToTray",
  "hotkeyOn",
  "hotkey",
  "downloadsSide",
  "downloadsPosition",
  "sidebarOrder",
  "sidebarHidden",
  "searchOn",
  "namesOn",
  "quickProfiles",
] as const satisfies ReadonlyArray<Pref>;

// Those shown as the person left them before the core has them: a list, sent
// whole, so that each change builds on the one before it.
const shownAtOnce = [
  "sidebarOrder",
  "sidebarHidden",
  "quickProfiles",
] as const satisfies ReadonlyArray<Pref>;

/** `pending`: this window's changes that `d` doesn't hold yet (`heldPrefs`). */
const prefsOf = (
  d: Device | undefined,
  engine: string | null,
  pending: Readonly<Record<string, unknown>> = {},
): Prefs => {
  const ahead = shownAtOnce.filter((k) => k in pending).map((k) => [k, pending[k] ?? undefined]);
  const spec = { ...d?.spec, ...Object.fromEntries(ahead) } as Partial<{
    activeProfile: string;
    theme: Prefs["theme"];
    lightTheme: string;
    darkTheme: string;
    contrast: string;
    accent: number;
    glass: string;
    font: string;
    textSize: number;
    language: string;
    clipboardWatch: boolean;
    notifications: boolean;
    closeToTray: boolean;
    downloadsSide: string;
    downloadsPosition: string;
    sidebarOrder: ReadonlyArray<string>;
    sidebarHidden: ReadonlyArray<string>;
    hotkeyOn: boolean;
    hotkey: NonNullable<Prefs["hotkey"]>;
    zoom: number;
    searchOn: string;
    namesOn: string;
    quickProfiles: ReadonlyArray<string>;
  }>;
  // Until the core answers, the colours, text, language, zoom and sidebar it last gave.
  const kept = d === undefined ? lastShown() : undefined;
  return {
    activeProfile: d === undefined ? undefined : spec.activeProfile,
    theme: spec.theme ?? kept?.theme ?? "system",
    lightTheme: knownTheme(spec.lightTheme ?? d?.shipped.lightTheme ?? kept?.lightTheme),
    darkTheme: knownTheme(spec.darkTheme ?? d?.shipped.darkTheme ?? kept?.darkTheme),
    contrast: knownContrast(spec.contrast ?? d?.shipped.contrast ?? kept?.contrast),
    accent: knownAccent(spec.accent ?? kept?.accent),
    glass: knownGlass(spec.glass ?? kept?.glass),
    font: spec.font ?? kept?.font,
    textSize: spec.textSize ?? d?.shipped.textSize ?? kept?.textSize ?? 14,
    zoom: spec.zoom ?? d?.shipped.zoom ?? kept?.zoom ?? 100,
    language: spec.language ?? kept?.language ?? "",
    clipboardWatch: spec.clipboardWatch ?? d?.shipped.clipboardWatch ?? true,
    notifications: spec.notifications ?? d?.shipped.notifications ?? true,
    closeToTray: spec.closeToTray ?? d?.shipped.closeToTray ?? true,
    hotkeyOn: spec.hotkeyOn ?? d?.shipped.hotkeyOn ?? false,
    hotkey: spec.hotkey ?? d?.shipped.hotkey,
    searchEngine: engine ?? shippedEngine,
    // A side or a position a newer core has is the one Arroxy ships.
    downloadsSide: (spec.downloadsSide ?? d?.shipped.downloadsSide) === "left" ? "left" : "right",
    downloadsPosition:
      (spec.downloadsPosition ?? d?.shipped.downloadsPosition) === "over" ? "over" : "beside",
    sidebarOrder: spec.sidebarOrder ?? d?.shipped.sidebarOrder ?? kept?.sidebarOrder ?? [],
    sidebarHidden: spec.sidebarHidden ?? d?.shipped.sidebarHidden ?? kept?.sidebarHidden ?? [],
    searchOn: spec.searchOn ?? d?.shipped.searchOn,
    namesOn: spec.namesOn ?? d?.shipped.namesOn,
    quickProfiles: spec.quickProfiles ?? d?.shipped.quickProfiles,
    userSet: new Set<Pref>([
      ...devicePrefs.filter((k) => spec[k] !== undefined),
      ...(engine === null ? [] : (["searchEngine"] as const)),
    ]),
  };
};

// A write's answer as the store reports it: a write report, else nothing.
const reportOf = (answer: unknown): WriteReport | undefined => {
  if (typeof answer !== "object" || answer === null || !("results" in answer)) return undefined;
  try {
    return read(WriteReportDef, answer) as WriteReport;
  } catch {
    return undefined;
  }
};

// What the window keeps beside the core's records: its toasts, Explore's
// search engine, a convenience of this window kept across starts, and the
// preference changes it holds until it has its device record.
type Own = {
  readonly prefs: ReturnType<typeof heldPrefs>;
  readonly pending: Readonly<Record<string, unknown>>;
  readonly toasts: ReadonlyArray<Toast>;
  readonly setToasts: React.Dispatch<React.SetStateAction<ReadonlyArray<Toast>>>;
  readonly engine: string | null;
  readonly setEngine: (e: string | null) => void;
  readonly copied: ReadonlyArray<string>;
  readonly setCopied: (links: ReadonlyArray<string>) => void;
  /** The links the clipboard watch offered and no add has taken, which says where an add of one came from. */
  readonly offered: Set<string>;
};
type Held = { readonly core: Live; readonly own: Own; readonly play?: Play };

/**
 * What a demonstration (screens/demo) changes of the store for the parts it
 * draws, so they show what its script says: `store`, the store they read;
 * `call`, what the core would answer one of their calls.  Any other call
 * never gets an answer.  Nothing they do reaches the core, the person's
 * preferences or the toasts.
 */
export type Play = {
  readonly store: (s: Store) => Store;
  readonly call?: (method: string, payload: unknown) => unknown;
};

/** The store under a demonstration's `play`, which stays the same object for the demonstration's life. */
export function PlayedStore({ play, children }: { play: Play; children: React.ReactNode }) {
  const c = useContext(Ctx);
  if (!c) throw new Error("PlayedStore outside StoreProvider");
  const value = useMemo<Held>(
    () => ({
      core: {
        ...c.core,
        follow: () => () => {},
        more: () => {},
        call: (method, payload) => {
          const answer = play.call?.(method, payload);
          return answer === undefined ? new Promise(() => {}) : Promise.resolve(answer as never);
        },
      },
      own: c.own,
      play,
    }),
    [c, play],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
const Ctx = createContext<Held | null>(null);
const useCore = (): Live => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useStore outside StoreProvider");
  return c.core;
};

// One connection per window, for the window's life: opened on first use,
// with the pictures read through it.
let opened: Live | undefined;

const core = () => {
  if (opened) return opened;
  const l = live(reachOf());
  for (const [name, of] of Object.entries(base))
    l.follow(name, of, name === "tasks" ? "filling" : undefined);
  l.follow("quiet", quiet, "filling");
  if (readView() === "line") readLineFirst(l);
  const uncounted = l.follow("queueFirst", base.queue, queueFirst);
  const off = l.subscribe(() => {
    if (l.get().sets["queue"] === undefined) return;
    off();
    uncounted();
  });
  return (opened = l);
};
const pictures = thumbnails((ref, stop) => core().call("get", { ref }, stop));

// A window that fails on every tick or every resize would send a crash a
// frame, and each one moves the diagnostics' revision, so a report being
// written could never be sent: the same part's same message goes once in
// `CRASH_AGAIN_MS`, and at most `CRASHES_A_MINUTE` go a minute.  Chromium's
// ResizeObserver loop message is no crash: the layout settles a frame later.
const CRASH_AGAIN_MS = 5_000;
const CRASHES_A_MINUTE = 10;
// How long a crash waits for the connection to the core, as while it opens.
const CRASH_WAIT_MS = 10_000;
const crashSent = new Map<string, number>();
let crashMinute = { start: 0, count: 0 };

/**
 * Tells the core of a crash in this window, which it keeps among the
 * diagnostics a person sends with feedback (contract `CrashReport`).  A
 * crash while the connection opens or comes back waits for it, up to
 * `CRASH_WAIT_MS`.  Settles once the core kept it, or it was dropped or
 * couldn't be told, and never rejects: a crash report that fails is not
 * another crash.
 */
export const reportCrash = async (crash: {
  readonly message: string;
  readonly stack?: string;
  readonly componentStack?: string;
  readonly part?: string;
}): Promise<void> => {
  if (crash.message.startsWith("ResizeObserver loop")) return;
  const now = Date.now();
  const key = `${crash.part ?? ""}\n${crash.message}`;
  if (now - (crashSent.get(key) ?? -Infinity) < CRASH_AGAIN_MS) return;
  if (now - crashMinute.start >= 60_000) crashMinute = { start: now, count: 0 };
  if (crashMinute.count >= CRASHES_A_MINUTE) return;
  crashSent.set(key, now);
  crashMinute.count += 1;
  const l = core();
  const until = now + CRASH_WAIT_MS;
  for (;;) {
    try {
      await l.call("edit", { batch: [{ ref: { _tag: "diagnostics" }, patch: { crash } }] });
      return;
    } catch (e) {
      const left = until - Date.now();
      if ((e as { readonly _tag?: unknown })._tag !== "ConnectError" || left <= 0) return;
      // The next change of the connection's state, or the time left.
      await new Promise<void>((go) => {
        const timer = setTimeout(done, left);
        const off = l.subscribe(done);
        function done() {
          clearTimeout(timer);
          off();
          go();
        }
      });
    }
  }
};

/** The live store for this window. */
export function LiveStoreProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ReadonlyArray<Toast>>([]);
  const [engine, setEngine] = useState(storedEngine);
  // The links the clipboard watch offered, until the bar takes them, held here, where the one listener
  // of the page lives, so a copy made while another screen shows isn't lost.
  const [copied, setCopied] = useState<ReadonlyArray<string>>(none);
  useEffect(
    () =>
      shellBridge?.clipboard.on((links) => setCopied((now) => [...new Set([...now, ...links])])),
    [],
  );
  const [prefs] = useState(() =>
    heldPrefs(
      () => deviceOf(core().get()),
      (device, patch, o) => {
        // No revision: a patch holds only what the person just picked, so the last pick wins,
        // and one made before the record shows the one before it isn't refused as stale.
        const answer = core()
          .call("edit", { batch: [{ ref: device.ref, patch }] })
          .then(reportOf);
        return unsaved(answer).then(async (u) => {
          if (u === undefined) return Number((await answer)?.results[0]?.revision ?? 0);
          if (!o?.refused?.(u)) setToasts((ts) => [...ts, { id: nextToast++, ...unsavedToast(u) }]);
          return undefined;
        });
      },
      shownAtOnce,
    ),
  );
  const pending = prefs.pending.use();
  const [offered] = useState(() => new Set<string>());
  // In a layout effect, so a link is known before the link box, which takes it in an effect, adds it.
  useLayoutEffect(() => {
    for (const link of copied) offered.add(link);
  }, [copied, offered]);
  useEffect(() => {
    prefs.arrived();
    return core().subscribe(prefs.arrived);
  }, [prefs]);
  const value = useMemo(
    () => ({
      core: core(),
      own: { prefs, pending, toasts, setToasts, engine, setEngine, copied, setCopied, offered },
    }),
    [prefs, pending, toasts, engine, copied, offered],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

let nextToast = 1;

// This window's device record, once the core's snapshot holds it.
const deviceOf = (s: LiveState) =>
  records<Device>(s, "devices").find((d) => (d.ref as { id?: string }).id === s.device);
const none: ReadonlyArray<string> = [];

// Whether some of the downloads still to come are yet to be read, and whether any task is.
const downloadsComing = (s: LiveState) => s.sets["tasks"]?.filling === true;
const tasksComing = (s: LiveState) =>
  downloadsComing(s) || s.sets["quiet"] === undefined || s.sets["quiet"].filling === true;
// The queue as far as the core has told it: until its counts are in, what comes without them.
const queueOf = (s: LiveState): Queue => {
  const [whole] = s.sets["queue"]?.records.values() ?? [];
  const [first] = s.sets["queueFirst"]?.records.values() ?? [];
  return whole !== undefined
    ? (whole as unknown as Queue)
    : first === undefined
      ? (noQueue as Queue)
      : ({ ...noQueue, ...first } as unknown as Queue);
};
// How many downloads the core has still to come, failed ones too, by its counts of their states.
const unfinishedIn = (q: Queue): number | undefined =>
  q === noQueue
    ? undefined
    : q.tasks.reduce(
        (n, g) => (["done", "cancelled"].includes(String(g.key["state"])) ? n : n + g.count),
        0,
      );
// One that a Download takes moves from one watch to the other, whose newer copy counts while both
// hold it; for a moment neither may.
const tasksOf = (s: LiveState): ReadonlyArray<Task> => {
  const own = s.sets["tasks"]?.records;
  return [
    ...records<Task>(s, "tasks"),
    ...([...(s.sets["quiet"]?.records ?? [])] as unknown as ReadonlyArray<[string, Task]>).flatMap(
      ([k, t]) => (own?.has(k) ? [] : [t]),
    ),
  ];
};

const resumeAdd = (t: Task | undefined) => t?.actions.find((a) => a.code === "resume_add");
// How many downloads each add's pause holds, by the add, worked out once for
// each change of the tasks.
const heldCounts = (() => {
  let of: ReadonlyArray<unknown> = [];
  let counts: ReadonlyMap<string, number> = new Map();
  return (s: LiveState) => {
    const now = [s.sets["tasks"], s.sets["quiet"]];
    if (now.some((w, i) => w !== of[i]) || of.length === 0) {
      const next = new Map<string, number>();
      for (const t of tasksOf(s))
        if (resumeAdd(t) !== undefined) next.set(t.add, (next.get(t.add) ?? 0) + 1);
      of = now;
      counts = next;
    }
    return counts;
  };
})();

// The window's connection: ready only once every base watch has its first
// snapshot, so no screen shows a record missing, but for the tasks, which may
// be thousands and show as they come (`Store.downloadsComing`, `tasksComing`),
// and the queue's counts, which wait for them; failed when the core refuses one, as a window
// without it can't work.
const connectionOf = (s: LiveState): Connection => {
  if (s.connection._tag !== "ready") return s.connection;
  const sets = Object.keys(base).map(
    (n) => s.sets[n] ?? (n === "queue" ? s.sets["queueFirst"] : undefined),
  );
  const refused = sets.find((w) => w?.refused !== undefined)?.refused;
  if (refused) return { _tag: "failed", reason: refused };
  return sets.some((w) => w === undefined) ? { _tag: "starting" } : s.connection;
};

// The desktop app's shell: the file manager, a native file dialog, a
// tool's install in a terminal and what only the app does on its own
// computer; undefined in a browser.
const shellBridge = bridge();
const reveal = shellBridge?.reveal;
const installTool = shellBridge?.installTool;
const pick = shellBridge?.pick;
const pathOf = shellBridge?.pathOf;
const shell: Shell | undefined = shellBridge && {
  command: {
    state: shellBridge.command.state,
    install: shellBridge.command.install,
    remove: shellBridge.command.remove,
    host: shellBridge.command.host,
    addTo: shellBridge.command.addTo,
  },
  restartToUpdate: shellBridge.update.install,
  app: shellBridge.app,
  tray: shellBridge.tray,
  login: shellBridge.login,
  opens: shellBridge.opens,
  hotkey: shellBridge.hotkey,
  notifications: shellBridge.notifications,
  versions: shellBridge.versions,
  showLogs: shellBridge.showLogs,
};

/**
 * What reads the live store as it is when asked, and never draws the caller
 * again: for a component that only sends or reads as the person acts, as each
 * of a list's many rows does.
 */
export function useLiveStoreNow(): () => Store {
  const c = useContext(Ctx);
  if (!c) throw new Error("useStoreNow outside StoreProvider");
  const at = useRef(c);
  at.current = c;
  return useCallback(() => storeOf(at.current, windowState(at.current.core)), []);
}

/** The store, as every screen reads it, from the live store. */
export function useLiveStore(): Store {
  const c = useContext(Ctx);
  if (!c) throw new Error("useStore outside StoreProvider");
  return storeOf(
    c,
    useSyncExternalStore(c.core.subscribe, () => windowState(c.core)),
  );
}

// The sets the store is made of; every other is a screen's own.
const windowSets = [...Object.keys(base), "quiet", "queueFirst"];
// What `l` holds, the same one until something the store is made of changes: a screen's own set,
// such as what Find's letter matches, comes without every screen working out all its rows again.
let stood: LiveState | undefined;
const windowState = (l: Live): LiveState => {
  const now = l.get();
  const was = stood;
  if (
    was === undefined ||
    windowSets.some((n) => was.sets[n] !== now.sets[n]) ||
    was.connection !== now.connection ||
    was.device !== now.device ||
    was.names !== now.names ||
    was.daemonStarted !== now.daemonStarted
  )
    stood = now;
  return stood!;
};

// The store made last of each provider: every caller of one state shares it, rather than each sorting its tasks.
const made = new WeakMap<Held, { readonly s: LiveState; readonly store: Store }>();
const noSet: NonNullable<LiveState["sets"][string]> = { records: new Map() };
const storeOf = (c: Held, s: LiveState): Store => {
  const last = made.get(c);
  if (last?.s === s) return last.store;
  const store =
    c.play === undefined
      ? storeFrom(c, s)
      : // The window's own tasks, which may be thousands, are not its: left out before they are sorted.
        c.play.store({
          ...storeFrom(c, { ...s, sets: { ...s.sets, tasks: noSet, quiet: noSet } }),
          setPrefs: () => {},
          toast: () => () => {},
        });
  made.set(c, { s, store });
  return store;
};

// The UTC day, as usage reports count, this window last said Explore was opened.
let exploreTold = "";

const storeFrom = ({ core: l, own }: Held, s: LiveState): Store => {
  const { prefs: held, toasts, setToasts, engine, setEngine, copied, setCopied, offered } = own;
  const explore = liveExplore();
  const device = deviceOf(s);
  const votes = records<VoteRead>(s, "votes")[0];
  const call = (method: string, payload: unknown, stop?: AbortSignal) =>
    l.call(method, payload, stop);
  // How many things one ask or one write names.
  const AT_ONCE = 200;
  const playedNow = async (
    keys: ReadonlyArray<{ readonly site: string; readonly id: string }>,
  ): Promise<ReadonlyArray<PlayedNow>> => {
    const all: PlayedNow[] = [];
    for (let i = 0; i < keys.length; i += AT_ONCE) {
      const ids = keys.slice(i, i + AT_ONCE).map(({ site, id }) => ({ site, id }));
      const r = read(
        FindPage,
        await call("find", {
          of: { _tag: "item", where: { ids } },
          // No more of each: a list's whole record counts every entry it has.
          fields: ["played", "progress"],
          page: { limit: AT_ONCE },
        }),
      );
      if (r._tag === "projected")
        for (const p of r.projected)
          all.push({
            ...readProjected(p),
            ref: p.ref as LibraryItem["ref"],
            revision: p.revision as LibraryItem["revision"],
          });
    }
    return all;
  };
  // Where this window reads a path the core gave it: the core's are from its server's
  // root, and are read beside the endpoint.
  const urls = async () => {
    const base = await playBase();
    if (base === undefined) throw new Error("The core names no address to play from");
    return (path: string) => new URL(path.replace(/^\//, ""), base).href;
  };
  // Plays what `ref` names to this window: where it reads it, or the core's reasons for refusing.
  const played = async (
    ref: object,
  ): Promise<{ readonly played: Played; readonly leftAt?: number | undefined }> => {
    const r = reportOf(await call("edit", { batch: [{ ref, patch: { play: true } }] }));
    const paths = r?.results[0]?.playback;
    if (paths === undefined) return { played: { refused: skipsOf(r?.results[0]?.skipped ?? []) } };
    const url = await urls();
    const played = {
      ...(paths.manifest === undefined ? {} : { manifest: url(paths.manifest) }),
      ...(paths.media === undefined ? {} : { media: url(paths.media) }),
      duration: paths.duration,
      ...(paths.live === true ? { live: true as const } : {}),
      ...(paths.pictures === undefined ? {} : { pictures: paths.pictures }),
      captions: paths.captions.map((c) => ({
        language: c.language,
        label: c.label,
        url: url(c.path),
      })),
    };
    return { played, leftAt: r?.results[0]?.leftAt };
  };
  const adding = (payload: unknown, quiet: boolean, shows?: ReadonlyArray<string>) => {
    const p = payload as AddPayload;
    const copied = p.inputs.filter((i) => i._tag === "link" && offered.delete(i.url));
    return sendAdd(
      (add) => call("add", add),
      copied.length === 0 ? p : { ...p, facts: { from: "clipboard" as const, ...p.facts } },
      quiet,
      new Set(shows),
    );
  };
  // Those of one add, in the order of its links.
  const tasks = [...tasksOf(s)].sort(
    (a, b) =>
      String(b.added.at).localeCompare(String(a.added.at)) ||
      (a.inputIndex ?? 0) - (b.inputIndex ?? 0),
  );
  const queue = queueOf(s);
  return {
    tasks,
    ...(tasksComing(s) ? { tasksComing: true as const } : {}),
    ...(downloadsComing(s)
      ? {
          downloadsComing: { read: s.sets["tasks"]!.records.size, of: unfinishedIn(queue) },
        }
      : {}),
    taskHeld: (is) => tasks.find(is) ?? tasksHeld(Object.values(s.sets)).find(is),
    queue,
    profiles: records<Profile>(s, "profiles"),
    profileGroups: records<ProfileGroup>(s, "profileGroups"),
    signIns: records<SignIn>(s, "signIns"),
    allSignIns: records<SignIn>(s, "allSignIns"),
    sites: records<Site>(s, "sites"),
    settings: records<Setting>(s, "settings"),
    defaults:
      records<Defaults | TypeDefaults>(s, "defaults").find(
        (d): d is Defaults => !("libraryType" in d.ref),
      ) ?? noDefaults,
    fileDefaults:
      records<Defaults | TypeDefaults>(s, "defaults").find(
        (d): d is TypeDefaults => "libraryType" in d.ref && d.ref.libraryType === "files",
      ) ?? noFileDefaults,
    prefs: prefsOf(device, engine, own.pending),
    ...(device === undefined ? {} : { device }),
    ...(votes === undefined ? {} : { votes }),
    connection: connectionOf(s),
    ...(shell === undefined ? {} : { shell }),
    ...(explore === undefined ? {} : { explore }),
    ...(reveal === undefined ? {} : { reveal }),
    ...(pick === undefined ? {} : { pick }),
    ...(pathOf === undefined ? {} : { pathOf }),
    ...(installTool === undefined ? {} : { installTool }),
    toasts,
    copied,
    takeCopied: () => setCopied(none),
    send: async (a: Action, fills, o) => {
      if (a.call === undefined) return undefined;
      const { method, payload: sent } = forward(a.call as never, (fills ?? []) as never);
      // Only a write that reports takes a dry run; an add would really add.
      if (o?.dryRun && method !== "edit" && method !== "remove")
        throw new Error(`No dry run of ${method}`);
      const from =
        method !== "add" || o?.from === undefined
          ? {}
          : { facts: { ...(sent["facts"] as AddPayload["facts"]), from: o.from } };
      const payload = o?.dryRun ? { ...sent, dryRun: true } : { ...sent, ...from };
      if (method === "add") {
        const quiet = o?.quiet ?? false;
        const { ids, add, skipped, said, unknown } = await adding(payload, quiet, o?.shows);
        if (said && !quiet && !(o?.listed && onlyAdded(said)))
          setToasts((ts) => [...ts, { id: nextToast++, ...said }]);
        return {
          dryRun: false,
          results: [],
          notices: [],
          added: ids,
          ...(add === undefined ? {} : { add }),
          skipped: skipped as never,
          ...(said && quiet ? { said } : {}),
          ...(unknown ? { unknown } : {}),
        };
      }
      return reportOf(await call(method, payload));
    },
    thumbnail: pictures.url,
    feedback: async (about) => {
      const r = await call("get", {
        ref: { _tag: "feedback", ...(about === undefined ? {} : { about }) },
      });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(FeedbackRecord, r) as FeedbackRead);
    },
    importQuestion: async () => {
      const r = await call("get", { ref: { _tag: "import" } });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(ImportRecord, r) as ImportRead);
    },
    goBack: async () => {
      const r = await call("get", { ref: { _tag: "rollback" } });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(GoBackRecord, r) as GoBackRead);
    },
    resetArroxy: async () =>
      read(ResetRecord, await call("get", { ref: { _tag: "reset_arroxy" } })) as ResetRead,
    notes: async (language, readOffered) =>
      read(
        NotesRecord,
        await call("get", {
          ref: { _tag: "notes", language, ...(readOffered ? { readOffered } : {}) },
        }),
      ) as NotesRead,
    logs: async () => {
      const r = read(
        GotProjected,
        await call("get", { ref: { _tag: "diagnostics" }, fields: ["log"] }),
      );
      const { log } = r.fields as { readonly log?: ReadonlyArray<unknown> };
      return (log ?? []).map((l) => read(LogLine, l));
    },
    getTask: async (id) =>
      read(TaskRecord, await call("get", { ref: { _tag: "task", id } })) as WholeTask,
    taskRevisions: async (ids) => {
      const out = new Map<string, string>();
      for (let after: string | undefined, first = true; first || after !== undefined;) {
        first = false;
        const found = read(
          FindPage,
          await call("find", {
            of: { _tag: "task", where: { ids } },
            // Each comes with its revision beside its one short field, so a thousand fit one answer.
            fields: ["added"],
            page: { limit: 1000, ...(after === undefined ? {} : { after }) },
          }),
        );
        if (found._tag !== "projected")
          throw new Error("The core's answer to tasks' revisions wasn't the fields asked for");
        for (const { ref, revision } of found.projected)
          if (ref._tag === "task" && "id" in ref) out.set(ref.id, revision);
        after = found.next;
      }
      return out;
    },
    listedOnce: async (of) => {
      const found = read(FindPage, await call("find", { of: of as object }));
      if (found._tag !== "records")
        throw new Error("The core's answer to a search's results wasn't a list of records");
      return found.records.flatMap((r) =>
        r._tag === "listed" ? [r] : [],
      ) as unknown as ReadonlyArray<Listed>;
    },
    getAdd: async (key) => {
      const r = await call("get", { ref: { _tag: "add", key } });
      if ((r as { _tag?: unknown })._tag === "absent") throw new AddGone(key);
      return read(AddRecord, r) as Add;
    },
    sitePage: async (address, o) =>
      read(
        SitePageRecord,
        await call("get", {
          ref: {
            _tag: "site_page",
            address,
            ...(o?.recognize ? { recognize: true } : {}),
          },
        }),
      ) as SitePage,
    exploreOpened: () => {
      const today = new Date().toISOString().slice(0, 10);
      if (device === undefined || exploreTold === today) return;
      exploreTold = today;
      // Lost, it is one mark less: nothing of the person's waits on it.
      call("edit", { batch: [{ ref: device.ref, patch: { opened: "explore" } }] }).catch(() => {});
    },
    pageRows: async (of, after) => {
      const found = read(
        FindPage,
        await call("find", {
          of: { _tag: "site_page_row", where: of },
          ...(after === undefined ? {} : { page: { after } }),
        }),
      );
      if (found._tag !== "records")
        throw new Error("The core's answer to a page's rows wasn't a list of records");
      return {
        rows: found.records.flatMap((r) => (r._tag === "site_page_row" ? [r] : [])),
        next: found.next,
        problem: found.problem,
        checked: found.checked,
      } as PageRows;
    },
    comments: async (page, order, after) => {
      const found = read(
        FindPage,
        await call("find", {
          of: { _tag: "site_comment", where: { page, order } },
          ...(after === undefined ? {} : { page: { after } }),
        }),
      );
      if (found._tag !== "records")
        throw new Error("The core's answer to a video's comments wasn't a list of records");
      return {
        comments: found.records.flatMap((r) => (r._tag === "site_comment" ? [r] : [])),
        next: found.next,
        problem: found.problem,
        siteCount: found.siteCount,
      } as Comments;
    },
    watchLookUp: async (link) => {
      const { ids, said } = await adding(
        {
          inputs: [{ _tag: "link", url: link }],
          facts: { lookUp: true, holder: "watch", from: "explore" },
        },
        true,
      );
      return { ...(ids[0] === undefined ? {} : { task: ids[0] }), ...(said ? { said } : {}) };
    },
    playFile: async (of) => {
      const r = await played({ ...of });
      return { ...r.played, ...(r.leftAt === undefined ? {} : { leftAt: r.leftAt }) };
    },
    stopFile: async (of) => {
      await call("edit", { batch: [{ ref: { ...of }, patch: { play: "stop" } }] });
    },
    showDocument: async (of) => {
      const r = reportOf(
        await call("edit", { batch: [{ ref: { ...of }, patch: { show: true } }] }),
      );
      const its = r?.results[0]?.document;
      if (its === undefined) return { refused: skipsOf(r?.results[0]?.skipped ?? []) };
      return { url: (await urls())(its.path), size: its.size };
    },
    hideDocument: async (of) => {
      await call("edit", { batch: [{ ref: { ...of }, patch: { show: "stop" } }] });
    },
    textsAt: async (of) => {
      const own = of.flatMap((o) => (o._tag === "found_file" ? [o.id] : []));
      const items =
        own.length === 0
          ? []
          : ((
              (await call("find", {
                of: { _tag: "item", where: { found: own } },
                page: { limit: own.length },
              })) as { readonly records?: ReadonlyArray<LibraryItem> }
            ).records ?? []);
      const results = await Promise.all(
        of.map(async (o) =>
          o._tag === "result"
            ? (read(ResultRecord, await call("get", { ref: { ...o } })) as Result)
            : undefined,
        ),
      );
      const keyed = ({ site, id }: TextAt["item"]) => ({ site, id });
      return of.flatMap((o, n): ReadonlyArray<TextAt> => {
        const r = results[n];
        if (r !== undefined)
          return [
            {
              of: o,
              item: keyed(r.item),
              ...(r.task === undefined ? {} : { task: r.task.id }),
              says: (r.transcripts ?? []).length > 0,
            },
          ];
        for (const i of items) {
          const f = i.found?.find((k) => k.ref.id === o.id);
          if (f) return [{ of: o, item: keyed(i.ref), says: (f.transcripts ?? []).length > 0 }];
        }
        return [];
      });
    },
    leaveFile: async (of, at) => {
      await call("edit", { batch: [{ ref: { ...of }, patch: { leftAt: Math.round(at) } }] });
    },
    playedNow,
    markPlayed: async (keys, is) => {
      for (let i = 0; i < keys.length; i += AT_ONCE) {
        const ids = keys.slice(i, i + AT_ONCE).map(({ site, id }) => ({ site, id }));
        await call("edit", {
          batch: [{ ref: { _tag: "item", where: { ids } }, patch: { played: is } }],
        });
      }
    },
    leaveOff: async (of) => {
      await call("edit", { batch: [{ ref: { ...of }, patch: { goOn: false } }] });
    },
    readText: async (of, is) => {
      await call("edit", { batch: [{ ref: { ...of }, patch: { read: is } }] });
    },
    play: async (task) => (await played({ _tag: "task", id: task })).played,
    textModels: async () => {
      const r = await call("find", { of: { _tag: "text_model", where: {} } });
      return (r as { readonly records?: ReadonlyArray<TextModel> }).records ?? [];
    },
    getTorrent: async (id) => {
      const r = await call("get", { ref: { _tag: "torrent", id } });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(TorrentRecord, r) as Torrent);
    },
    getSetting: async (key) => {
      const r = await call("get", { ref: { _tag: "setting", key } });
      return (r as { _tag?: unknown })._tag === "absent" ? undefined : (r as Setting);
    },
    getResult: async (id) =>
      read(ResultRecord, await call("get", { ref: { _tag: "result", id } })) as Result,
    getLyrics: async (id) => {
      const r = await call("get", { ref: { _tag: "lyrics", result: id } });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(LyricsRecord, r) as Lyrics);
    },
    resultsUnder: async (lists, narrowed) => {
      const out = new Set<string>();
      const of = finishedUnder(lists, narrowed);
      if (of === undefined) return [];
      for (let after: string | undefined, first = true; first || after !== undefined;) {
        first = false;
        const found = read(
          FindPage,
          await call("find", {
            of,
            // Two short fields of each, so a thousand fit one answer.
            fields: ["result.ref", "result.state"],
            page: { limit: 1000, ...(after === undefined ? {} : { after }) },
          }),
        );
        if (found._tag !== "projected")
          throw new Error("The core's answer to a list's downloads wasn't the fields asked for");
        for (const { fields } of found.projected) {
          const ref = fields["result.ref"] as Result["ref"] | undefined;
          if (ref !== undefined && fields["result.state"] === "present") out.add(ref.id);
        }
        after = found.next;
      }
      return [...out];
    },
    plan: async (p, stop) => eachPlanned(read(PlanAnswer, await call("plan", p, stop)) as Plan),
    edit: async (items, o) => {
      const r = reportOf(
        await call("edit", { batch: items, ...(o?.dryRun ? { dryRun: true } : {}) }),
      );
      if (r === undefined) throw new Error("The core's answer to an edit wasn't a write report");
      return r;
    },
    setPrefs: (p, o) => {
      if (p.searchEngine !== undefined) {
        setEngine(p.searchEngine);
        try {
          if (p.searchEngine === null) localStorage.removeItem(engineKey);
          else localStorage.setItem(engineKey, p.searchEngine);
        } catch {
          /* kept for this window only */
        }
      }
      const { searchEngine: _local, ...rest } = p;
      if (Object.keys(rest).length > 0) held.change(rest, o);
    },
    toast: (t) => {
      const id = nextToast++;
      setToasts((ts) => [...ts, { id, ...t }]);
      return () => {
        setToasts((ts) => ts.filter((k) => k.id !== id));
        // The window's copy, if it shows there (App's `Toasts`); the
        // layer over Explore's page drops it as the store does.
        sonner.dismiss(id);
      };
    },
    dismiss: (id) => setToasts((ts) => ts.filter((t) => t.id !== id)),
  };
};

// Relative times read the wall clock, read again each minute and on every
// record the core sends, so no instant the core just stamped reads as later
// than now; a set of names and actions alone, such as what Find's letter
// matches, brings no instant. It reads the next whole second, so a busy core re-renders its
// readers at most once a second. One timer and one subscription serve them all.
const second = () => Math.ceil(Date.now() / 1000) * 1000;
let now = second();
const readers = new Set<() => void>();
let stopClock: (() => void) | undefined;
const subscribeClock = (tick: () => void) => {
  readers.add(tick);
  if (stopClock === undefined) {
    const read = () => {
      const s = second();
      if (s === now) return;
      now = s;
      for (const r of readers) r();
    };
    const t = setInterval(read, 60_000);
    const l = core();
    let was = l.get().sets;
    const off = l.subscribe(() => {
      const { sets } = l.get();
      const told = Object.entries(sets).some(([n, w]) => w !== was[n] && w.records.size > 0);
      was = sets;
      if (told) read();
    });
    stopClock = () => {
      clearInterval(t);
      off();
    };
  }
  return () => {
    readers.delete(tick);
    if (readers.size === 0) {
      stopClock?.();
      stopClock = undefined;
    }
  };
};
/** The clock relative times read. */
export const useLiveClock = () => useSyncExternalStore(subscribeClock, () => now);

const unsubscribed = () => () => {};
/**
 * The core's names for its sites and tools, re-rendering the caller
 * only when they change; none outside the provider, such as a window
 * before its store, so sites and tools read as their keys.
 */
export function useLiveNames(): Names {
  const l = useContext(Ctx)?.core;
  return useSyncExternalStore(l?.subscribe ?? unsubscribed, () => l?.get().names ?? noNames);
}

/**
 * The profile records the window watches, none outside the provider; the
 * same set while the watch holds the same records.
 */
export function useLiveProfileRecords(): ReadonlyMap<string, unknown> {
  const l = useContext(Ctx)?.core;
  return useSyncExternalStore(
    l?.subscribe ?? unsubscribed,
    () => l?.get().sets["profiles"]?.records ?? noRecords,
  );
}
const noRecords: ReadonlyMap<string, unknown> = new Map();

/**
 * Keeps the actions of these tasks current while the calling screen shows them;
 * none until the core says. While `pick` stays the same, tasks that join or
 * leave by themselves leave the last ones standing until the new ones come.
 */
export function useSetActions(ids: ReadonlyArray<string>, pick?: unknown) {
  const l = useCore();
  const name = setName(ids);
  useEffect(
    () =>
      ids.length > 0 ? l.follow(name, { _tag: "task", where: { ids } }, "actions") : undefined,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `ids`
    [l, name],
  );
  const actions = useSyncExternalStore(l.subscribe, () => l.get().sets[name]?.actions);
  const last = useRef<{ readonly pick: unknown; readonly actions: typeof actions }>(undefined);
  if (ids.length === 0 || pick === undefined || last.current?.pick !== pick)
    last.current = undefined;
  if (actions !== undefined) last.current = { pick, actions };
  return (actions ?? last.current?.actions ?? noActions) as ReadonlyArray<Action>;
}
const noActions: ReadonlyArray<Action> = [];

/**
 * Keeps the sets these refs name current while the calling screen shows
 * them, such as the queue's troubles on screen; each one's tasks and
 * actions, in the refs' order, undefined until its first answer.  Each ref is followed from when
 * it joins the refs until it leaves them, so a ref that comes or goes
 * leaves the others' sets as they are, never read again from the start.
 * `only`: their actions alone, their tasks left empty and never worked out,
 * for a caller that shows none of them.
 */
export function useRefSets(refs: ReadonlyArray<unknown>, only?: "actions") {
  const l = useCore();
  const offs = useRef(new Map<string, () => void>());
  const key = refs.map(refKey).join("\n");
  useEffect(() => {
    const now = new Map(refs.map((of) => [refKey(of), of]));
    for (const [k, of] of now)
      if (!offs.current.has(k))
        offs.current.set(k, l.follow(refName(of, only), of as object, only));
    for (const [k, off] of offs.current)
      if (!now.has(k)) {
        off();
        offs.current.delete(k);
      }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `refs`
  }, [key]);
  useEffect(
    () => () => {
      for (const off of offs.current.values()) off();
      offs.current.clear();
    },
    [],
  );
  // The same answer while none of these sets changed, whatever else did.
  const last = useRef<ReadonlyArray<LiveState["sets"][string] | undefined>>([]);
  const sets = useSyncExternalStore(l.subscribe, () => {
    const { sets } = l.get();
    const now = refs.map((of) => sets[refName(of, only)]);
    if (now.length !== last.current.length || now.some((w, i) => w !== last.current[i]))
      last.current = now;
    return last.current;
  });
  return useMemo(
    () =>
      sets.map((w) =>
        w === undefined
          ? undefined
          : {
              tasks: [...w.records.values()] as unknown as ReadonlyArray<Task>,
              actions: (w.actions ?? []) as ReadonlyArray<Action>,
            },
      ),
    [sets],
  );
}

/**
 * `t`, held by its add's pause, with how many downloads that pause holds now
 * on its add's Resume, which its status line reads too.  The core doesn't
 * send a download again because others left or joined that pause
 * (ARCHITECTURE.md, Contract and handshake), so the count its record carries
 * is as old as the record; the window holds every download not over yet, and
 * counts those whose own record offers that Resume.
 */
export function useHeldNow<T extends Task | undefined>(t: T): T {
  const l = useCore();
  const held = resumeAdd(t);
  const add = held?.reach && t?.add;
  const count = useSyncExternalStore(l.subscribe, () => {
    const s = l.get();
    return add === undefined || tasksComing(s) ? undefined : heldCounts(s).get(add);
  });
  return useMemo(() => {
    if (!t || !held?.reach || count === undefined || count === held.reach.count) return t;
    const now = { ...held, reach: { ...held.reach, count } };
    return { ...t, actions: t.actions.map((a) => (a === held ? now : a)) };
  }, [t, held, count]);
}

/** What a hook here asks the core for, for `useAhead`. */
export type Ask = {
  readonly name: string;
  readonly of: object;
  readonly as: Parameters<Live["follow"]>[2];
};
const follow = (l: Live, { name, of, as }: Ask) => l.follow(name, of, as);

/**
 * Asks the core at once for what a redraw's hooks will, so that it answers without waiting for the
 * window to draw: each of `asks` once the one before has answered that it holds nothing. Then, or
 * after `within` ms without the answers, it calls `then`, which is to change `taken`; with no
 * `asks`, at once. The redraw's hooks find the sets there, which are kept until then. Asking again
 * or a change of `taken` drops what was asked, `then` with it. Call it after those hooks.
 */
export function useAhead(
  taken: unknown,
  within: number,
): (asks: ReadonlyArray<Ask>, then: () => void) => void {
  const l = useCore();
  const held = useRef<ReadonlyArray<() => void>>([]);
  const drop = useCallback(() => {
    for (const off of held.current) off();
    held.current = [];
  }, []);
  useEffect(drop, [drop, taken]);
  useEffect(() => drop, [drop]);
  return useCallback(
    (asks, then) => {
      const before = held.current;
      held.current = [];
      let at = 0;
      const next = () => {
        held.current = [...held.current, follow(l, asks[at]!)];
        l.hurry();
      };
      const done = () => {
        clearTimeout(late);
        off();
        then();
      };
      const late = asks.length === 0 ? undefined : setTimeout(done, within);
      const off = l.subscribe(() => {
        const set = l.get().sets[asks[at]?.name ?? ""];
        if (set === undefined) return;
        if (++at < asks.length && !set.refused && !set.names?.size) next();
        else done();
      });
      held.current = [off, () => clearTimeout(late)];
      if (asks.length === 0) done();
      else next();
      // After the new ones, so a set both name stays.
      for (const f of before) f();
    },
    [l, within],
  );
}

/** Which downloads a set holds, and what the core offers of them: what `useMatches` gives. */
export type Matches = {
  readonly ids: ReadonlySet<string>;
  /** How many it holds, those in the section `done` too, which `ids` leaves out; none where it was refused before it answered. */
  readonly total: number | undefined;
  readonly actions: ReadonlyArray<Action>;
  /** Why the core refused it, such as a core too old for one of its filters; `ids` is empty then. */
  readonly refused: { readonly code: string; readonly message: string } | undefined;
};
/** What `useMatches` asks for. */
export const matchesAsk = (of: object): Ask => ({
  name: refName(of, "actions"),
  of,
  as: "actions",
});
/**
 * Which downloads the set `of` of tasks holds, how many, and what the core offers of
 * them, kept current while the calling screen shows them, for a caller that has their
 * records from elsewhere: the core works out none, so even thousands come soon.
 * `ids` leaves out those in the section `done`, as a watch does; `total` and `actions`
 * are the whole set's. Undefined until it has answered, and while `of` is undefined.
 */
export function useMatches(of: object | undefined): Matches | undefined {
  const l = useCore();
  const ask = of === undefined ? undefined : matchesAsk(of);
  const name = ask?.name;
  useEffect(
    () => (ask === undefined ? undefined : follow(l, ask)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `ask`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  return useMemo(
    () =>
      set && {
        ids: new Set([...(set.names ?? [])].map((k) => (JSON.parse(k) as { id: string }).id)),
        total: set.total,
        actions: (set.actions ?? []) as ReadonlyArray<Action>,
        refused: set.refused,
      },
    [set],
  );
}

/** A set read a page at a time and kept current: what `usePaged` gives. */
export type Paged<T> = {
  /** The records read so far, with every change since, in no order. */
  readonly records: ReadonlyArray<T>;
  /**
   * Reads the next page, unless one is being read; absent after the last. A
   * new function each time the set changed, so who still waits at its end
   * asks again; the same one while the core refuses, so nobody asks in a
   * circle.
   */
  readonly more: (() => void) | undefined;
  /**
   * While pages are left: the last record they gave, and those that joined
   * since and no page gave, which may belong after it, among rows not read.
   */
  readonly ahead: { readonly last: T; readonly joined: ReadonlySet<T> } | undefined;
  /** The set's actions, over all of it, read or not, as the core offers them. */
  readonly actions: ReadonlyArray<Action>;
  /** Why the core refused it, such as a core too old to sort it so. */
  readonly refused: { readonly code: string; readonly message: string } | undefined;
  /** How many records the set holds, read or not, once the core has said. */
  readonly total: number | undefined;
};

/** How many records a page asks for at most: the core ends one sooner that would be too large to read. */
const PAGE = 100;
/** How many the first page asks for: a screenful, which shows sooner; the next page follows by itself. */
const SCREENFUL = 30;

/** An order `find` gives: a sort of its, or one turned around. */
export type PageOrder = string | { readonly sort: string; readonly reverse?: true };

/** What `usePaged` asks for. */
export const pageAsk = (of: object, order: PageOrder, limit = PAGE): Ask => {
  const { sort, reverse } = typeof order === "string" ? { sort: order, reverse: undefined } : order;
  return {
    name: `paged ${sort}${reverse ? " reversed" : ""} ${limit} ${refKey(of)}`,
    of,
    as: { sort, reverse, limit, first: Math.min(limit, SCREENFUL) },
  };
};
/**
 * The records `of` names, read from the core a page at a time in `order`
 * and kept current while the calling screen shows them, for a set
 * the window's watches don't hold whole, such as tasks that ended;
 * undefined until its first page is in.
 */
export function usePaged<T>(
  of: object | undefined,
  order: PageOrder,
  limit = PAGE,
): Paged<T> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePaged outside StoreProvider");
  const l = c.core;
  const ask = of === undefined ? undefined : pageAsk(of, order, limit);
  const name = ask?.name;
  // Before the effects of any component on the screen, so the core has the rows to answer first
  // and the counts beside them after.
  useLayoutEffect(
    () => (ask === undefined ? undefined : follow(l, ask)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `ask`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  const refused = set?.refused !== undefined;
  const now = refused ? undefined : set;
  const more = useMemo(
    () => (name === undefined ? undefined : () => l.more(name)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new one for each `now`, as `Paged` says
    [l, name, now],
  );
  return useMemo(
    () =>
      set === undefined || name === undefined
        ? undefined
        : {
            records: [...set.records.values()] as unknown as ReadonlyArray<T>,
            more: set.more ? more : undefined,
            ahead:
              set.ahead === undefined
                ? undefined
                : {
                    last: set.ahead.last as unknown as T,
                    joined: new Set(
                      [...set.ahead.sent].map((k) => set.records.get(k) as unknown as T),
                    ),
                  },
            actions: (set.actions ?? []) as ReadonlyArray<Action>,
            refused: set.refused,
            total: set.total,
          },
    [set, more, name],
  );
}

/**
 * Every record `of` names, for a caller that has to know them all, such as
 * which rows a search matches: `usePaged` reading on by itself. `more` is
 * absent once it has read them all, or the core refused.
 */
export function useWhole<T>(of: object | undefined, sort: string): Paged<T> | undefined {
  const read = usePaged<T>(of, sort);
  const next = read?.refused ? undefined : read?.more;
  useEffect(() => next?.(), [next]);
  return useMemo(() => read && { ...read, more: next }, [read, next]);
}

/** A value of each key counted by, and how many tasks or rows have them. */
export type Counted = {
  readonly key: Readonly<Record<string, string>>;
  readonly count: number;
};
const noCounts: ReadonlyArray<Counted> = [];
/**
 * How many tasks `of` (a task set) holds for each combination of values of `by`
 * (task group keys such as `site`), read once when the caller mounts, as a menu's rows
 * each time it opens, and again for another set: undefined until the core answers, and
 * null when it refuses, as an older core refuses a key it doesn't count by. No set has
 * none.
 */
export function useCountsOnce(
  of: object | undefined,
  ...by: ReadonlyArray<string>
): ReadonlyArray<Counted> | null | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCountsOnce outside StoreProvider");
  const l = c.core;
  const key = of && `${by.join(" ")} ${refKey(of)}`;
  const [got, setGot] = useState<{ of: string; groups: ReadonlyArray<Counted> | null }>();
  useEffect(() => {
    if (of === undefined || key === undefined) return;
    let stale = false;
    l.call("find", { of, groupBy: by }).then(
      (r) => {
        if (!stale)
          setGot({ of: key, groups: (r as { groups?: ReadonlyArray<Counted> }).groups ?? null });
      },
      () => {
        if (!stale) setGot({ of: key, groups: null });
      },
    );
    return () => {
      stale = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `of` and `by`
  }, [l, key]);
  return key === undefined ? noCounts : got?.of === key ? got.groups : undefined;
}

/** What `usePages` has read so far. */
export type Pages<T, B = never> = {
  readonly records: ReadonlyArray<T>;
  /** Those `beside` named of these records, all of them. */
  readonly beside: ReadonlyArray<B>;
  /** How many there are in all, read or not. */
  readonly total: number;
  /** What the core offers of the whole set, where it does. */
  readonly actions: ReadonlyArray<Action>;
  /** Of a set of what lists hold: the texts being made of that. */
  readonly making: Queue["makingText"];
  /** Reads the next page, unless one is being read; absent after the last. */
  readonly more: (() => void) | undefined;
  /** The set they are of, which a new one asked for replaces only with its first page. */
  readonly of: object;
};
/** How long a set's changes rest before it is read again: thousands may change in a row. */
const CHANGES_REST_MS = 500;
/**
 * How many times as long as a read took the set then rests at least: read again as deep as it
 * was, one scrolled through thousands would else keep the core busy while its videos come.
 */
const REST_PER_READ = 10;

/**
 * The records `of` names, read with `find` a page at a time in the set's own
 * order, for a set whose watch would send all of thousands, or lacks what
 * only `find` says of each, such as where it says a search's words.  Read
 * again, as deep as it was, once `changes` does: what moves when they do.
 * Undefined before the first page or while `of` is, and null when the core
 * refuses it.  `sort`: an order `find` gives, in place of the set's own.
 * `beside`: a set to read with each page, such as the results of its items,
 * so that a page shows once all its rows say is in.
 */
export function usePages<T, B = never>(
  of: object | undefined,
  changes: unknown,
  {
    sort,
    beside,
  }: { readonly sort?: string; readonly beside?: (page: ReadonlyArray<T>) => object } = {},
): Pages<T, B> | null | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePages outside StoreProvider");
  const l = c.core;
  const key = of === undefined ? undefined : refKey([of, sort]);
  const [got, setGot] = useState<Pages<T, B> | null>();
  const seen = useRef<unknown>(changes);
  const changed = useRef<() => void>(undefined);
  useEffect(() => {
    seen.current = changes;
    if (of === undefined || key === undefined) return setGot(undefined);
    let closed = false;
    let reading = false;
    let stale = false; // it changed since the last read began
    let wanted = false; // the next page was asked for during a read
    let timer: ReturnType<typeof setTimeout> | undefined;
    let due = 0;
    let records: ReadonlyArray<T> = [];
    let along: ReadonlyArray<B> = [];
    let total = 0;
    let next: unknown;
    const page = async <R,>(ask: object, limit: number, after: unknown) =>
      (await l.call("find", {
        ...ask,
        page: { limit, ...(after === undefined ? {} : { after }) },
      })) as {
        readonly records?: ReadonlyArray<R>;
        readonly next?: unknown;
        readonly total?: number;
        readonly actions?: ReadonlyArray<Action>;
        readonly makingText?: Queue["makingText"];
      };
    let offered: ReadonlyArray<Action> = [];
    let making: Queue["makingText"];
    // One read at a time, each to its end: a change during one, or the next page
    // asked for, waits for it, as one broken off at each change would never end.
    const read = async (anew: boolean) => {
      reading = true;
      const began = performance.now();
      const deep = anew ? records.length : 0;
      let all = anew ? [] : records;
      let others = anew ? [] : along;
      let after = anew ? undefined : next;
      let sum = anew ? 0 : total;
      if (anew) stale = false;
      try {
        do {
          const r = await page<T>(
            { of, ...(sort === undefined ? {} : { sort }) },
            Math.min(PAGE, Math.max(SCREENFUL, deep - all.length)),
            after,
          );
          if (closed) return;
          if (after === undefined) [offered, making] = [r.actions ?? [], r.makingText];
          const its = r.records ?? [];
          let rest: unknown;
          if (beside !== undefined && its.length > 0)
            do {
              const b = await page<B>({ of: beside(its) }, PAGE, rest);
              if (closed) return;
              others = [...others, ...(b.records ?? [])];
              rest = b.next;
            } while (rest !== undefined);
          all = [...all, ...its];
          after = r.next;
          sum = r.total ?? sum;
        } while (after !== undefined && all.length < deep);
        [records, along, next, total] = [all, others, after, sum];
        setGot({
          of,
          records,
          beside: along,
          total,
          actions: offered,
          making,
          more: next === undefined ? undefined : nextPage(),
        });
      } catch {
        if (closed) return;
        setGot(null);
      }
      reading = false;
      const ended = performance.now();
      due = ended + REST_PER_READ * (ended - began);
      if (wanted && next !== undefined) {
        wanted = false;
        void read(false);
      } else if (stale) again();
    };
    // Asks once, however often it is called.
    const nextPage = () => {
      let asked = false;
      return () => {
        if (asked) return;
        asked = true;
        if (reading) wanted = true;
        else void read(false);
      };
    };
    const again = () => {
      stale = true;
      if (reading || timer !== undefined) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          if (!reading) void read(true);
        },
        Math.max(CHANGES_REST_MS, due - performance.now()),
      );
    };
    changed.current = again;
    void read(true);
    return () => {
      closed = true;
      changed.current = undefined;
      clearTimeout(timer);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `of`, and a change alone is the next effect's
  }, [l, key]);
  useEffect(() => {
    if (Object.is(seen.current, changes)) return;
    seen.current = changes;
    changed.current?.();
  }, [changes]);
  return key === undefined ? undefined : got;
}

/** What `useRead` has read: `whole` once no page is left to come. */
export interface Reading<T> {
  readonly records: ReadonlyArray<T> | null | undefined;
  readonly whole: boolean;
  /** The set they are of, which a new one asked for replaces only with its first page. */
  readonly of?: object;
  /** What the core offers of the whole set, where it does. */
  readonly actions?: ReadonlyArray<Action>;
  /** Of a set of what lists hold: the texts being made of that. */
  readonly making?: Queue["makingText"];
}

/**
 * Every record `of` names, read with `find` a page at a time, and again
 * whenever `changes` does.  Its pages show as they come, so a long set starts
 * at once; read again, it shows once the new read is whole.  `records` is
 * undefined until the first page, or while `of` is undefined, the last set's
 * until another's first page, and null when the core refuses it.  For a set the core serves by `find` alone, such as
 * one result's passages, which a watch doesn't carry: `changes` is what moves
 * when they do, such as their result's revision.  `most`: reads the first
 * that many alone, for a caller that says how many more there are.
 */
export function useRead<T>(of: object | undefined, changes: unknown, most?: number): Reading<T> {
  const c = useContext(Ctx);
  if (!c) throw new Error("useRead outside StoreProvider");
  const l = c.core;
  const key = of === undefined ? undefined : refKey([of, changes]);
  const [got, setGot] = useState<Reading<T>>(unread);
  useEffect(() => {
    if (of === undefined || key === undefined) return;
    let stale = false;
    const read = async () => {
      let all: ReadonlyArray<T> = [];
      let after: unknown;
      let actions: ReadonlyArray<Action> = [];
      let making: Queue["makingText"];
      do {
        const page = { limit: most ?? PAGE, ...(after === undefined ? {} : { after }) };
        const r = (await l.call("find", { of, page })) as {
          readonly records?: ReadonlyArray<T>;
          readonly next?: unknown;
          readonly actions?: ReadonlyArray<Action>;
          readonly makingText?: Queue["makingText"];
        };
        if (stale) return;
        actions = r.actions ?? actions;
        making = r.makingText ?? making;
        all = [...all, ...(r.records ?? [])];
        after = most === undefined ? r.next : undefined;
        const next = { of, records: all, whole: after === undefined, actions, making };
        // The same set read again stays whole on the screen until it is.
        setGot((was) =>
          was.whole && !next.whole && was.of && refKey(was.of) === refKey(of) ? was : next,
        );
      } while (after !== undefined);
    };
    read().catch(() => stale || setGot({ records: null, whole: true }));
    return () => {
      stale = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `of` and `changes`
  }, [l, key]);
  return key === undefined ? unread : got;
}
const unread: Reading<never> = { records: undefined, whole: false };

/**
 * How many records `of` holds for each value of `keys`, or each combination of several, kept current while the
 * calling component shows them: undefined until the core's first count, or
 * when it refuses. For a set of items or results, whose counts the core
 * sends again as they change; nothing is counted while `of` is undefined.
 */
export function useCounts(
  of: object | undefined,
  ...keys: ReadonlyArray<string>
): ReadonlyArray<Counted> | undefined {
  const l = useCore();
  const by = keys.join(" ");
  const name = of === undefined ? undefined : `counts ${by} ${refKey(of)}`;
  useEffect(
    () =>
      of === undefined || name === undefined
        ? undefined
        : l.follow(name, of, { groupBy: by.split(" ") }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `of` and `by`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  return set?.refused === undefined
    ? (set?.groups as ReadonlyArray<Counted> | undefined)
    : undefined;
}

/**
 * The first downloads that run or wait, asked for once as a window opens on
 * the queue by site, until the window's own watch has them all: that one
 * brings what needs the person first, and with hundreds of those the queue
 * would stand empty meanwhile.
 */
const lineFirst = shared<ReadonlyMap<string, Task>>(new Map());
const LINE_FIRST = 24;
const readLineFirst = (l: Live) => {
  const off = l.subscribe(() => {
    if (l.get().connection._tag !== "ready") return;
    off();
    void l
      .call("find", {
        of: { _tag: "task", where: { section: ["downloading", "inLine"] } },
        sort: "added",
        page: { limit: LINE_FIRST },
      })
      .then((r) => {
        const { records } = r as { readonly records: ReadonlyArray<Task> };
        if (tasksAreIn(l.get())) return;
        lineFirst.set(new Map(records.map((t) => [refKey(t.ref), t])));
      })
      // Its watch brings them all the same.
      .catch(() => {});
  });
};
const tasksAreIn = (s: LiveState) => s.sets["tasks"] !== undefined && !downloadsComing(s);
const firstOf = (s: LiveState) => (tasksAreIn(s) ? undefined : lineFirst.get());
const taskAt = (s: LiveState, key: string) =>
  (s.sets["tasks"]?.records.get(key) as unknown as Task | undefined) ?? firstOf(s)?.get(key);
// What the queue by site is drawn from, worked out once for each change of the tasks.
const queuedNow = (() => {
  let of: LiveState["sets"][string] | undefined;
  let first: ReadonlyMap<string, Task> | undefined;
  let by: ReadonlyMap<string, Queued> = new Map();
  let all: ReadonlyArray<Queued> = [];
  // By its record, which stays the same object until the core sends the task again.
  const made = new WeakMap<object, { readonly q: Queued | undefined }>();
  const now = (s: LiveState): ReadonlyArray<Queued> => {
    const set = s.sets["tasks"];
    if (set === of && first === firstOf(s)) return all;
    of = set;
    first = firstOf(s);
    const held = (set?.records ?? new Map()) as unknown as ReadonlyMap<string, Task>;
    const tasks = first === undefined || first.size === 0 ? held : new Map([...first, ...held]);
    const next = new Map<string, Queued>();
    let same = true;
    for (const t of tasks.values()) {
      let had = made.get(t);
      if (had === undefined) {
        const q = queuedOf(t);
        const was = q && by.get(q.id);
        made.set(t, (had = { q: q && was && sameQueued(q, was) ? was : q }));
      }
      if (had.q === undefined) continue;
      next.set(had.q.id, had.q);
      if (by.get(had.q.id) !== had.q) same = false;
    }
    if (same && next.size === by.size) return all;
    by = next;
    return (all = [...next.values()]);
  };
  return Object.assign(now, { of: (t: Task) => made.get(t)?.q });
})();
/**
 * The downloads that run, wait or are paused, as the queue by site places
 * them: the same list until one comes, goes or changes its place, so what
 * draws it is not drawn again as files move.
 */
export function useQueued(): ReadonlyArray<Queued> {
  const l = useCore();
  lineFirst.use();
  return useSyncExternalStore(l.subscribe, () => queuedNow(l.get()));
}
/** The download with this id as the window's own watch holds it, for a row that draws one: its caller is drawn again only as that one changes. */
export function useTaskNow(id: string): Task | undefined {
  const l = useCore();
  const key = refKey({ _tag: "task", id });
  return useSyncExternalStore(l.subscribe, () => taskAt(l.get(), key));
}
/** `useTaskNow`, but the same record while only its files' progress moves, for the parts of a row beside its bar. */
export function useTaskStill(id: string): Task | undefined {
  const l = useCore();
  const key = refKey({ _tag: "task", id });
  const last = useRef<{ readonly t: Task; readonly q: Queued | undefined }>(undefined);
  return useSyncExternalStore(l.subscribe, () => {
    const s = l.get();
    queuedNow(s);
    const t = taskAt(s, key);
    if (t === undefined) return undefined;
    const was = last.current;
    const q = queuedNow.of(t);
    if (
      was === undefined ||
      was.q !== q ||
      was.t.name !== t.name ||
      was.t.item?.id !== t.item?.id ||
      was.t.steps.length !== t.steps.length ||
      was.t.state._tag !== t.state._tag
    )
      last.current = { t, q };
    return last.current!.t;
  });
}
/** How many downloads run at once, and Arroxy's own count where the person set none; its caller is drawn again only as that changes. */
export function useSlots(): {
  readonly most: number | undefined;
  readonly own: number | undefined;
} {
  const l = useCore();
  const name = refKey({ _tag: "setting", key: "slots.network" });
  const r = useSyncExternalStore(
    l.subscribe,
    () => l.get().sets["settings"]?.records.get(name) as unknown as Setting | undefined,
  );
  return useMemo(() => {
    const own = (r as { readonly automatic?: number | undefined } | undefined)?.automatic;
    return { most: (r?.spec as { readonly value?: number } | undefined)?.value ?? own, own };
  }, [r]);
}
const noGates: ReadonlyArray<Gate> = [];
/**
 * What the sites' gates say, kept current while the calling screen shows
 * them: of `site`, or of every site with something closed, under way or
 * waiting. None until the core answers, and from one too old to have them.
 */
export function useGates(site?: string): ReadonlyArray<Gate> {
  return useGatesOf(`gates ${site ?? ""}`, site === undefined ? {} : { sites: [site] })[0];
}
/** The same of every site Arroxy knows or has asked, and whether the core has yet to say them. */
export function useEveryGate(): readonly [gates: ReadonlyArray<Gate>, coming: boolean] {
  return useGatesOf("gates every", { every: true });
}
function useGatesOf(
  name: string,
  where: { readonly sites?: ReadonlyArray<string>; readonly every?: true },
): readonly [ReadonlyArray<Gate>, boolean] {
  const l = useCore();
  const of = JSON.stringify(where);
  useEffect(() => l.follow(name, { _tag: "gate", where: JSON.parse(of) as object }), [l, name, of]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? [noGates, set === undefined]
        : [[...set.records.values()] as unknown as ReadonlyArray<Gate>, false],
    [set],
  );
}

/** The device's text size, for what is laid out by it: its caller is drawn again only when that changes. */
export function useTextSize(): number {
  const l = useCore();
  return useSyncExternalStore(l.subscribe, () => prefsOf(deviceOf(l.get()), null).textSize);
}

/** Reads the result `id` names once, for a press that acts on its file; undefined for one gone. */
export function useReadResult(): (id: string) => Promise<Result | undefined> {
  const l = useCore();
  return useCallback(
    async (id) => {
      const r = await l.call("get", { ref: { _tag: "result", id } });
      return (r as { _tag?: unknown })._tag === "absent"
        ? undefined
        : (read(ResultRecord, r) as Result);
    },
    [l],
  );
}

/** Reads the set `of` once, for a press that acts on it: what it offers, and its records, all of them unless `most` says fewer. */
export function useReadSet(): <T>(
  of: object,
  most?: number,
) => Promise<{ readonly records: ReadonlyArray<T>; readonly actions: ReadonlyArray<Action> }> {
  const l = useCore();
  return useCallback(
    async <T,>(of: object, most?: number) => {
      const records: Array<T> = [];
      let actions: ReadonlyArray<Action> = [];
      let after: unknown;
      do {
        const r = (await l.call("find", {
          of,
          page: { limit: most ?? PAGE, ...(after === undefined ? {} : { after }) },
        })) as {
          readonly records?: ReadonlyArray<T>;
          readonly next?: unknown;
          readonly actions?: ReadonlyArray<Action>;
        };
        records.push(...(r.records ?? []));
        actions = r.actions ?? actions;
        after = most === undefined ? r.next : undefined;
      } while (after !== undefined);
      return { records, actions };
    },
    [l],
  );
}

/**
 * The items `keys` name, followed while the calling component shows them, so
 * a row says what became of its files and offers what the core offers now;
 * one the library has no record of is absent. `read` is false until the
 * core's first snapshot of these keys; until then those read before stay.
 */
export function useItems(keys: ReadonlyArray<{ readonly site: string; readonly id: string }>): {
  readonly items: ReadonlyArray<LibraryItem>;
  readonly read: boolean;
} {
  const l = useCore();
  const ids = keys
    .map(({ site, id }) => ({ site, id }))
    .toSorted((a, b) => (refKey(a) < refKey(b) ? -1 : 1));
  const of = { _tag: "item", where: { ids } };
  const name = `items ${refKey(of)}`;
  const none = keys.length === 0;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `keys`
  useEffect(() => (none ? undefined : l.follow(name, of)), [l, name, none]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  const last = useRef<ReadonlyArray<LibraryItem>>([]);
  return useMemo(() => {
    if (none) return { items: [], read: true };
    if (set === undefined || set.refused !== undefined)
      return { items: last.current, read: set !== undefined };
    last.current = [...set.records.values()] as unknown as ReadonlyArray<LibraryItem>;
    return { items: last.current, read: true };
  }, [set, none]);
}

/** How many items one ask names: thousands picked are read some at a time. */
const NAMED = 200;

/**
 * What each of the items `keys` name offers, read once as it joins them, so
 * thousands picked one page after another are each read once: undefined until
 * all are in.  One the library has no record of is absent.  `shown` holds, by
 * an item's key, the record its row shows: another one, as once its file
 * arrived, has the item read again, what it offered standing meanwhile.
 */
export function useActedOn(
  keys: ReadonlyArray<{ readonly site: string; readonly id: string }>,
  shown?: ReadonlyMap<string, object>,
): ReadonlyArray<ActedOn> | undefined {
  const l = useCore();
  const off = useOff();
  const texts = off?.has("transcripts") === false;
  const making = off?.has("speech") === false;
  const [known, setKnown] = useState<ReadonlyMap<string, ActedOn | undefined>>(new Map());
  // Each asked for, with the record its row showed then.
  const asked = useRef(new Map<string, object | undefined>());
  const [tries, setTries] = useState(0);
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(retry.current), []);
  const names = keys.map((k) => refKey({ site: k.site, id: k.id }));
  const all = names.join(" ");
  const rowOf = (k: { readonly site: string; readonly id: string }) => shown?.get(keyOf(k));
  useEffect(() => {
    const fresh = keys.filter(
      (k, i) => !asked.current.has(names[i]!) || asked.current.get(names[i]!) !== rowOf(k),
    );
    for (let at = 0; at < fresh.length; at += NAMED) {
      const some = fresh.slice(at, at + NAMED).map(({ site, id }) => ({ site, id }));
      const rowsThen = some.map(rowOf);
      for (const [n, k] of some.entries()) asked.current.set(refKey(k), rowsThen[n]);
      const page = async (after?: string): Promise<ReadonlyArray<ActedOn>> => {
        const r = (await l.call("find", {
          of: { _tag: "item", where: { ids: some } },
          fields: [
            "message",
            "actions",
            "results",
            "found",
            "list",
            ...(texts ? ["hasTranscript"] : []),
            ...(making ? ["makingText"] : []),
          ],
          page: { limit: NAMED, ...(after === undefined ? {} : { after }) },
        })) as { readonly next?: string };
        const answer = read(FindPage, r);
        const got =
          answer._tag !== "projected"
            ? []
            : answer.projected.map(
                (p) =>
                  ({ ...readProjected(p), ref: p.ref, revision: p.revision }) as unknown as ActedOn,
              );
        return r.next === undefined ? got : [...got, ...(await page(r.next))];
      };
      void page().then(
        (got) =>
          setKnown((was) => {
            const now = new Map(was);
            // Read again meanwhile, a thing takes that later answer alone.
            const by = new Map(got.map((i) => [refKey({ site: i.ref.site, id: i.ref.id }), i]));
            for (const [n, k] of some.entries())
              if (asked.current.get(refKey(k)) === rowsThen[n])
                now.set(refKey(k), by.get(refKey(k)));
            return now;
          }),
        // Asked for again a moment later, unless a later read is under way.
        () => {
          for (const [n, k] of some.entries())
            if (asked.current.get(refKey(k)) === rowsThen[n]) asked.current.delete(refKey(k));
          retry.current = setTimeout(() => setTries((n) => n + 1), 1_000);
        },
      );
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `all` stands for `keys`
  }, [l, all, shown, tries]);
  return useMemo(
    () =>
      names.every((k) => known.has(k))
        ? names.flatMap((k) => {
            const i = known.get(k);
            return i === undefined ? [] : [i];
          })
        : undefined,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `all` stands for `names`
    [known, all],
  );
}

/**
 * The sites Explore's Home offers past the ones you download from, as the
 * core serves them, read once when the caller mounts: undefined until the
 * core answers, and none when the find is refused.
 */
export function usePopular(): ReadonlyArray<HomeSite> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePopular outside StoreProvider");
  const l = c.core;
  const [got, setGot] = useState<ReadonlyArray<HomeSite>>();
  useEffect(() => {
    let stale = false;
    l.call("find", popularQuery).then(
      (r) => {
        if (!stale) setGot(popular(r));
      },
      () => {
        if (!stale) setGot([]);
      },
    );
    return () => {
      stale = true;
    };
  }, [l]);
  return got;
}

/**
 * The areas the core turns off, whose screens the window leaves out, as
 * each session asks with its names: undefined until a core first answers.
 */
export function useOff(): ReadonlySet<string> | undefined {
  return useLiveNames().off;
}

/**
 * Whether the core searches sites for words and names, so what an add takes says so: not until a
 * core first answers.
 */
export const useSearches = (): boolean => useOff()?.has("search") === false;

/** What the areas the core turns off own (client `offParts`), for a control that lists choices or their values. */
export function useOffParts(): OffParts {
  const { off } = useLiveNames();
  return useMemo(() => offParts(off === undefined ? {} : { off }), [off]);
}

/**
 * The choices that can act on what each kind makes, as the core serves them,
 * read once when the caller mounts: undefined until the core answers, and
 * empty when the find is refused, so nothing is narrowed.
 */
export function useKindUses(): ReadonlyMap<string, ReadonlySet<string>> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useKindUses outside StoreProvider");
  const l = c.core;
  const [got, setGot] = useState<ReadonlyMap<string, ReadonlySet<string>>>();
  useEffect(() => {
    let stale = false;
    l.call("find", usesQuery).then(
      (r) => {
        if (!stale) setGot(kindUses(r));
      },
      () => {
        if (!stale) setGot(new Map());
      },
    );
    return () => {
      stale = true;
    };
  }, [l]);
  return got;
}

/**
 * The core's English for the values of the enums a client lists on their
 * own, by enum and value, asked for once `needed` is true: for a value a
 * newer core adds, which the window's catalog has no words for. Undefined
 * until the core answers, and none from a core that refuses the field.
 */
export function useEnumMessages(
  needed: boolean,
): ReadonlyMap<string, ReadonlyMap<string, string>> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useEnumMessages outside StoreProvider");
  const l = c.core;
  const [got, setGot] = useState<ReadonlyMap<string, ReadonlyMap<string, string>>>();
  useEffect(() => {
    if (!needed) return;
    let stale = false;
    l.call("find", enumsQuery).then(
      (r) => {
        if (!stale) setGot(enumMessages(r));
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [l, needed]);
  return got;
}

/**
 * The lists the person follows, kept current while the calling component
 * shows them, so a Follow channel made anywhere shows at once; undefined
 * until the core's first snapshot.
 */
export function useFollowed(): ReadonlyArray<Followed> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useFollowed outside StoreProvider");
  const l = c.core;
  const name = "followed";
  useEffect(() => l.follow(name, { _tag: "item", where: { following: true } }), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? undefined
        : ([...set.records.values()] as unknown as ReadonlyArray<Followed>),
    [set],
  );
}

/**
 * The folders of the person's own in the Library, kept current while the
 * calling component shows them; undefined until the core's first snapshot,
 * or when the core refuses.
 */
export function useOwnFolders(): ReadonlyArray<OwnFolder> | undefined {
  const l = useCore();
  const name = "ownFolders";
  useEffect(() => l.follow(name, { _tag: "own_folder", where: {} }), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? undefined
        : ([...set.records.values()] as unknown as ReadonlyArray<OwnFolder>),
    [set],
  );
}

const torrents = "torrents";
const allTorrents = { _tag: "torrent", where: {} };
/** Every torrent, kept current while the calling component shows them, as `useOwnFolders` is. */
export function useTorrents(): ReadonlyArray<Torrent> | undefined {
  const l = useCore();
  useEffect(() => l.follow(torrents, allTorrents), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[torrents]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? undefined
        : ([...set.records.values()] as unknown as ReadonlyArray<Torrent>),
    [set],
  );
}
const torrentCategories = "torrentCategories";
const allCategories = { _tag: "torrent_category", where: {} };
/** Every category of torrents by name, kept current as `useTorrents` is. */
export function useTorrentCategories(): ReadonlyArray<TorrentCategory> | undefined {
  const l = useCore();
  useEffect(() => l.follow(torrentCategories, allCategories), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[torrentCategories]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? undefined
        : ([...set.records.values()] as unknown as ReadonlyArray<TorrentCategory>),
    [set],
  );
}
/**
 * The torrent `id` names, followed while the calling component shows it, one only looked at
 * too, which no list holds: undefined until it is read, or for no `id`; null once it isn't there.
 */
export function useTorrentNow(id: string | undefined): Torrent | null | undefined {
  const l = useCore();
  const name = id === undefined ? undefined : `torrent ${id}`;
  useEffect(
    () => (name === undefined ? undefined : l.follow(name, { _tag: "torrent", id })),
    [l, name, id],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  return set === undefined || set.refused !== undefined
    ? undefined
    : (([...set.records.values()][0] as unknown as Torrent | undefined) ?? null);
}
/** How many torrents `is` says yes to; where the core has none (`on`), it is asked nothing. */
export function useTorrentCount(is: (t: Torrent) => boolean, on = true): number {
  const l = useCore();
  useEffect(() => (on ? l.follow(torrents, allTorrents) : undefined), [l, on]);
  // A number alone, as the torrents themselves change every second.
  return useSyncExternalStore(l.subscribe, () => {
    const set = on ? l.get().sets[torrents] : undefined;
    return set === undefined || set.refused !== undefined
      ? 0
      : [...set.records.values()].filter((t) => is(t as unknown as Torrent)).length;
  });
}

/**
 * The documents that go with `item`, a lesson, a section or a course of the
 * person's own; undefined until they are read, and for none.  Read by themselves,
 * since the core looks at their whole folder, and again as a Sync ends, a drive
 * comes or goes, or the person says what is a course, which alone change them.
 */
export function useBeside(item: LibraryItem["ref"]): LibraryItem["beside"] {
  const l = useCore();
  const folders = useOwnFolders();
  const { site, id } = item;
  const its = folders?.length
    ? refKey([
        { site, id },
        folders.map((f) => [f.ref.id, f.state, f.synced, f.driveAway, f.notFound, f.courses]),
      ])
    : undefined;
  const of = refKey({ site, id });
  const [got, setGot] = useState<{ readonly of: string; readonly beside: LibraryItem["beside"] }>();
  useEffect(() => {
    if (its === undefined) return setGot(undefined);
    let stale = false;
    l.call("get", { ref: { _tag: "item", site, id }, fields: ["beside"] }).then(
      (r) => {
        if (stale) return;
        // A thing gone meanwhile is absent, with no fields.
        const a = read(GetAnswer, r);
        const fields: Pick<LibraryItem, "beside"> = a._tag === "projected" ? readProjected(a) : {};
        setGot({ of, beside: fields.beside });
      },
      // What was read before stays until the next change reads again.
      () => {},
    );
    return () => void (stale = true);
  }, [l, its, of, site, id]);
  return got?.of === of ? got.beside : undefined;
}

/**
 * The person's notes on `item`; undefined until they are read, and for none.  Read
 * from their folder, whose changes nothing tells of: again as `version` changes, and
 * as the person comes back to the window, maybe from the app they changed them in.
 */
export function useNotesOf(
  item: { readonly site: string; readonly id: string },
  version: unknown,
): LibraryItem["notes"] {
  const l = useCore();
  const { site, id } = item;
  const of = refKey({ site, id });
  const [back, setBack] = useState(0);
  useEffect(() => {
    const on = () => setBack((n) => n + 1);
    addEventListener("focus", on);
    return () => removeEventListener("focus", on);
  }, []);
  const [got, setGot] = useState<{ readonly of: string; readonly notes: LibraryItem["notes"] }>();
  useEffect(() => {
    let stale = false;
    l.call("get", { ref: { _tag: "item", site, id }, fields: ["notes"] }).then(
      (r) => {
        if (stale) return;
        const a = read(GetAnswer, r);
        const fields: Pick<LibraryItem, "notes"> = a._tag === "projected" ? readProjected(a) : {};
        setGot({ of, notes: fields.notes });
      },
      () => {},
    );
    return () => void (stale = true);
  }, [l, of, site, id, version, back]);
  return got?.of === of ? got.notes : undefined;
}

/**
 * What `read` takes from the queue's record, drawing the caller again only as that changes: for a
 * list's rows, as the record itself changes many times a second.
 */
export function useOfQueue<T>(read: (queue: Queue) => T): T {
  const l = useCore();
  return useSyncExternalStore(l.subscribe, () => read(queueOf(l.get())));
}

/** The models that run on the core's computer, kept current as `useOwnFolders` is. */
export function useTextModels(): ReadonlyArray<TextModel> | undefined {
  const l = useCore();
  const name = "textModels";
  useEffect(() => l.follow(name, { _tag: "text_model", where: {} }), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      set === undefined || set.refused !== undefined
        ? undefined
        : ([...set.records.values()] as unknown as ReadonlyArray<TextModel>),
    [set],
  );
}

/**
 * The AIs that can answer for the person, each without its models, kept
 * current while the calling component shows them, a program's second accounts
 * right after it; undefined until the core's first snapshot, or when the core
 * refuses.
 */
export function useAiServices(): ReadonlyArray<AiService> | undefined {
  const l = useCore();
  const name = "aiServices";
  useEffect(() => l.follow(name, { _tag: "ai_service", where: {} }), [l]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(() => {
    if (set === undefined || set.refused !== undefined) return undefined;
    const all = [...set.records.values()] as unknown as ReadonlyArray<AiService>;
    const second = (s: AiService) => s.program !== undefined && s.program !== s.ref.id;
    // One added while the window is open came last.
    return all.flatMap((s) =>
      second(s) ? [] : [s, ...all.filter((o) => second(o) && o.program === s.ref.id)],
    );
  }, [set]);
}

/** One record, followed while the calling component shows it: undefined until it is read, null once it is gone. */
function useFollowedOne<T>(ref: object | undefined): T | null | undefined {
  const l = useCore();
  const name = ref === undefined ? undefined : `one ${refKey(ref)}`;
  useEffect(
    () => (name === undefined ? undefined : l.follow(name, ref!)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `ref`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  return set === undefined || set.refused !== undefined
    ? undefined
    : (([...set.records.values()][0] as unknown as T | undefined) ?? null);
}
/** What was asked of an AI about a file. */
export const useChat = (of: FileOwner) => useFollowedOne<AiChat>({ _tag: "ai_chat", of });
/** One answer, as it is written. */
export const useAnswer = (id: string | undefined) =>
  useFollowedOne<AiAnswer>(id === undefined ? undefined : { _tag: "ai_answer", id });
/** What was asked about a file, its questions or its summaries, oldest first, each as it is written; undefined until they are read. */
export function useAnswers(
  of: FileOwner,
  kind: "question" | "summary",
): ReadonlyArray<AiAnswer> | undefined {
  const l = useCore();
  const set = { _tag: "ai_answer", where: { of, kind: [kind] } };
  const name = `answers ${refKey(set)}`;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `set`
  useEffect(() => l.follow(name, set), [l, name]);
  const held = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      held === undefined || held.refused !== undefined
        ? undefined
        : ([...held.records.values()] as unknown as ReadonlyArray<AiAnswer>).toSorted((a, b) =>
            a.at < b.at ? -1 : a.at > b.at ? 1 : 0,
          ),
    [held],
  );
}

// Every service's models the window has read, by its id, with the look they are of; one for each core.
type HeldModels = {
  readonly looks: Map<string, string>;
  models: ReadonlyMap<string, ReadonlyArray<AiModel>>;
  readonly ears: Set<() => void>;
};
const heldModels = new WeakMap<Live, HeldModels>();
const modelsHeld = (l: Live): HeldModels => {
  const had = heldModels.get(l);
  if (had !== undefined) return had;
  const held: HeldModels = { looks: new Map(), models: new Map(), ears: new Set() };
  heldModels.set(l, held);
  return held;
};

/**
 * The models of the services `services` names that offer any, by a service's
 * id, read once for the whole window, and again once the core has looked at one
 * anew.  One not read yet isn't in it.
 */
export function useAiModels(
  services: ReadonlyArray<AiService>,
): ReadonlyMap<string, ReadonlyArray<AiModel>> {
  const l = useCore();
  const held = modelsHeld(l);
  const models = useSyncExternalStore(
    useCallback((ear) => (held.ears.add(ear), () => void held.ears.delete(ear)), [held]),
    () => held.models,
  );
  // One being looked at has the models it had.
  const looks = services.flatMap((s) =>
    s.offers > 0 && (s.checked !== undefined || !held.models.has(s.ref.id))
      ? [[s.ref.id, `${s.offers} ${s.checked ?? ""}`] as const]
      : [],
  );
  const key = JSON.stringify(looks);
  useEffect(() => {
    for (const [id, look] of looks) {
      if (held.looks.get(id) === look) continue;
      held.looks.set(id, look);
      l.call("get", { ref: { _tag: "ai_service", id } }).then(
        (r) => {
          if (held.looks.get(id) !== look || (r as { _tag?: unknown })._tag === "absent") return;
          held.models = new Map(held.models).set(
            id,
            (read(AiServiceRecord, r) as AiService).models ?? [],
          );
          for (const ear of held.ears) ear();
        },
        () => void (held.looks.get(id) === look && held.looks.delete(id)),
      );
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `looks`
  }, [l, held, key]);
  return models;
}

/**
 * The name Library gives the list `key` names (its item record's message),
 * followed while the calling component shows it, for the downloads a list
 * made once its own task is gone, which no task record names any more;
 * null for a list Library has no name for or the core refuses to read, and
 * undefined with no key or until the core has answered.
 */
export function useListName(
  key: { readonly site: string; readonly id: string } | undefined,
): string | null | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useListName outside StoreProvider");
  const l = c.core;
  const of =
    key === undefined
      ? undefined
      : { _tag: "item", where: { ids: [{ site: key.site, id: key.id }] } };
  const name = of === undefined ? undefined : `list name ${refKey(of)}`;
  useEffect(
    () => (name === undefined || of === undefined ? undefined : l.follow(name, of)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `key`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  if (set === undefined) return undefined;
  if (set.refused !== undefined) return null;
  const r = [...set.records.values()][0] as { readonly message?: unknown } | undefined;
  return typeof r?.message === "string" ? r.message : null;
}

const tasksIn = (sets: ReadonlyArray<LiveState["sets"][string]>): ReadonlyArray<Task> =>
  sets.flatMap((w) =>
    ([...w.records.values()] as unknown as ReadonlyArray<Task>).filter((r) => r._tag === "task"),
  );

// The tasks of `sets`, each once. A later copy replaces an earlier one: a page's stays as it was
// read until its own watch sends it again, so `last`, which a caller held before, and then the
// others' come after it.
const tasksHeld = (
  sets: ReadonlyArray<LiveState["sets"][string]>,
  last: ReadonlyArray<Task> = [],
): ReadonlyArray<Task> => [
  ...new Map(
    [
      ...tasksIn(sets.filter((w) => w.more !== undefined)),
      ...last,
      ...tasksIn(sets.filter((w) => w.more === undefined)),
    ].map((t) => [t.ref.id, t]),
  ).values(),
];

/**
 * The tasks `where` names, by their ids or their adds, ended ones too,
 * followed while the calling screen shows them, newest added first. The
 * window's base watch holds only tasks not ended, or ended
 * since its last start, so a screen that shows a task it was given,
 * such as the selected one or an ended list, reads
 * it here. Until this watch's first snapshot, those any watch of the window
 * holds, such as the list a task was picked in, or the caller's last watch
 * held, and `complete` is false: a named task missing then may still come.
 * After it, this watch alone says which tasks there are;
 * a record's copy is the newest the window holds of its cut, whichever watch
 * sent it (live.ts, `newest`). `reading`: the core has neither answered this watch
 * nor refused it.
 */
export function useNamedTasks(where: {
  readonly ids?: ReadonlyArray<string>;
  readonly add?: ReadonlyArray<string>;
  readonly quietLookUp?: boolean;
  /** Each with its resolved choices too, which the list otherwise leaves out. */
  readonly whole?: true;
}): {
  readonly tasks: ReadonlyArray<Task>;
  readonly complete: boolean;
  readonly reading: boolean;
} {
  const c = useContext(Ctx);
  if (!c) throw new Error("useNamedTasks outside StoreProvider");
  const l = c.core;
  const named = (where.ids?.length ?? 0) + (where.add?.length ?? 0) > 0;
  const of = {
    _tag: "task",
    where: {
      ...(where.ids?.length ? { ids: [...new Set(where.ids)].sort() } : {}),
      ...(where.add?.length ? { add: [...new Set(where.add)].sort() } : {}),
      ...(where.quietLookUp === undefined ? {} : { quietLookUp: where.quietLookUp }),
    },
  };
  const as = where.whole ? "whole" : undefined;
  const name = `named ${as ?? ""} ${refKey(of)}`;
  useEffect(
    () => (named ? l.follow(name, of, as) : undefined),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `of`
    [l, name, named],
  );
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  // The window's other watches only until this one answers, so their progress
  // re-renders no caller after that.
  const others = useSyncExternalStore(l.subscribe, () => {
    const { sets } = l.get();
    const own = sets[name];
    return named && (own === undefined || own.refused !== undefined) ? sets : undefined;
  });
  // The last watch's tasks: while a new name waits for its snapshot, a task
  // both name keeps showing, though no other watch holds it.
  const last = useRef<ReadonlyArray<Task>>([]);
  const shown = useMemo(() => {
    if (!named) return { tasks: [], complete: true, reading: false };
    const ids = of.where.ids && new Set(of.where.ids);
    const adds = of.where.add && new Set(of.where.add);
    const fits = (t: Task) =>
      (ids?.has(t.ref.id) ?? true) &&
      (adds?.has(t.add) ?? true) &&
      (where.quietLookUp === undefined || t.quietLookUp === where.quietLookUp);
    // A watch the core refused has answered nothing: the stand-in stays.
    const answered = set !== undefined && set.refused === undefined;
    const from = answered
      ? ([...set.records.values()] as unknown as ReadonlyArray<Task>)
      : tasksHeld(Object.values(others ?? {}), last.current);
    const tasks = from
      .filter(fits)
      .sort((a, b) => String(b.added.at).localeCompare(String(a.added.at)));
    return { tasks, complete: answered, reading: set === undefined };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `where`
  }, [set, others, name, named]);
  useEffect(() => {
    if (shown.complete) last.current = shown.tasks;
  }, [shown]);
  return shown;
}

/**
 * `t` with its resolved choices, which no list's tasks carry, kept current
 * while the calling screen shows it; `t` as given until they are in, which
 * `isWhole` tells.
 */
export function useWholeTask(t: Task): Task {
  const l = useCore();
  const { id } = t.ref;
  const name = `whole ${id}`;
  useEffect(() => l.follow(name, { _tag: "task", id }, "whole"), [l, name, id]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  const [own] = set?.records.values() ?? [];
  return (own as unknown as Task | undefined) ?? t;
}

/**
 * The records a question's `listed` ref names, in listing order, followed
 * while the calling screen shows them; undefined until all of the core's
 * first snapshot is in. `coming`, of a long list until then: the first of
 * them, to show and never to act on, since the rest are not known.
 * Re-renders the caller only when they change.
 */
export function useListed(of: unknown): {
  readonly listed: ReadonlyArray<Listed> | undefined;
  readonly coming: ReadonlyArray<Listed> | undefined;
} {
  const c = useContext(Ctx);
  if (!c) throw new Error("useListed outside StoreProvider");
  const l = c.core;
  const name = `listed ${refKey(of)}`;
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `of`
  useEffect(() => l.follow(name, of as object), [l, name]);
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(() => {
    const all = (of: ReadonlyMap<string, unknown>) =>
      [...of.values()] as unknown as ReadonlyArray<Listed>;
    if (set === undefined) return { listed: undefined, coming: undefined };
    return set.coming === undefined
      ? { listed: all(set.records), coming: undefined }
      : { listed: undefined, coming: all(set.coming) };
  }, [set]);
}

/**
 * The result `id` names as the core holds it now, followed while the calling
 * component shows it: undefined until the watch's first snapshot is live, or
 * when the core refuses the watch, or for no `id`; null once the result isn't there.
 */
export function useResultNow(id: string | undefined): Result | null | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useResultNow outside StoreProvider");
  const l = c.core;
  const of = { _tag: "result", id };
  const name = id === undefined ? undefined : `result ${refKey(of)}`;
  useEffect(
    () => (name === undefined ? undefined : l.follow(name, of)),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `id`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () =>
    name === undefined ? undefined : l.get().sets[name],
  );
  return set === undefined || set.refused !== undefined
    ? undefined
    : (([...set.records.values()][0] as unknown as Result | undefined) ?? null);
}

/**
 * The adds of the paste a window finds as it opens, by key, and how many
 * links each holds, until `usePaste` has them: the core works out a paste of
 * thousands for seconds, and gives its links at once. None where none waits.
 */
export function usePasteComing(): ReadonlyMap<string, number> {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePasteComing outside StoreProvider");
  const l = c.core;
  const read = usePasteRead();
  const device = useSyncExternalStore(l.subscribe, () => l.get().device);
  const [found, setFound] = useState<ReadonlyMap<string, number>>(noLinks);
  useEffect(() => {
    if (device === undefined || read) return;
    let stale = false;
    const of = { _tag: "add", where: { device: [device], offersDownload: true } };
    l.call("find", { of, fields: ["spec.inputs"], page: { limit: PAGE } }).then(
      (r) => {
        const { projected = [] } = r as {
          readonly projected?: ReadonlyArray<{
            readonly ref: { readonly key: string };
            readonly fields: { readonly [f: string]: ReadonlyArray<unknown> | undefined };
          }>;
        };
        const links = projected.map(
          (a) => [a.ref.key, a.fields["spec.inputs"]?.length ?? 0] as const,
        );
        if (!stale) setFound(new Map(links));
      },
      // Without it the paste shows once `usePaste` has it.
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [l, device, read]);
  return read ? noLinks : found;
}
const noLinks: ReadonlyMap<string, number> = new Map();

/** Whether the core has answered the watch `usePaste` follows, so that no paste there means none. */
export function usePasteRead(): boolean {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePasteRead outside StoreProvider");
  const l = c.core;
  return useSyncExternalStore(l.subscribe, () => {
    const { device, sets } = l.get();
    return sets[`paste ${device}`] !== undefined;
  });
}

/**
 * The add records `keys` name, followed while the calling component shows
 * them; undefined until the core's first snapshot, or with no key. Their
 * actions are the core's, as the CLI and MCP get them.
 */
export function useAdds(keys: ReadonlyArray<string>): ReadonlyArray<Add> | undefined {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAdds outside StoreProvider");
  const l = c.core;
  const of = { _tag: "add", where: { ids: [...new Set(keys)].sort() } };
  const name = `adds ${refKey(of)}`;
  useEffect(
    () => (keys.length ? l.follow(name, of) : undefined),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `keys`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      keys.length && set ? ([...set.records.values()] as unknown as ReadonlyArray<Add>) : undefined,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `keys`
    [set, name],
  );
}

/**
 * This device's paste: its look-up adds still waiting for their Download,
 * oldest first, followed while the caller is mounted, so a reload, a second
 * window and a Download from anywhere show the same paste; empty until the
 * core's first snapshot.
 */
export function usePaste(): ReadonlyArray<Add> {
  const c = useContext(Ctx);
  if (!c) throw new Error("usePaste outside StoreProvider");
  const l = c.core;
  const device = useSyncExternalStore(l.subscribe, () => l.get().device);
  const name = `paste ${device}`;
  useEffect(
    () =>
      device === undefined
        ? undefined
        : l.follow(name, { _tag: "add", where: { device: [device], offersDownload: true } }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for `device`
    [l, name],
  );
  const set = useSyncExternalStore(l.subscribe, () => l.get().sets[name]);
  return useMemo(
    () =>
      ([...(set?.records.values() ?? [])] as unknown as ReadonlyArray<Add>).toSorted(
        (a, b) =>
          String(a.added.at).localeCompare(String(b.added.at)) ||
          a.ref.key.localeCompare(b.ref.key),
      ),
    [set],
  );
}
