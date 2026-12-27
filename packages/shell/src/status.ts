// What the tray, the taskbar and the dock show of the queue, and the words
// the shell's own verbs answer with, from the core's records as they come.
// No product rule: the core weighs the one figure, counts Needs you
// and each section of Downloads and offers the queue's Pause
// or Resume; this only presents them.
// Plain Node, so tests run it without Electron.

import { Schema } from "effect";
import type { TaskSection } from "@arroxy/contract/base";
import { type Names, namer, noNames } from "@arroxy/client/names";
import { type Coded, skipText, text, waitText } from "@arroxy/client/text";
import type { actions } from "@arroxy/contract/codes";
import type { Read } from "@arroxy/contract/codec";
import type { DeviceRecord } from "@arroxy/contract/records";
import { Hotkey as HotkeyKeys } from "@arroxy/contract/writes";
import { say, spoken, translate } from "./say.ts";
import { knownTheme } from "@arroxy/client/themes";
import type { Theme } from "./theme.ts";

/** The queue's record, as far as the shell reads it. */
export interface QueueSeen {
  readonly want?: string;
  // Each section of Downloads counted.
  readonly sections?: ReadonlyArray<{
    readonly key: { readonly section?: string };
    readonly count: number;
  }>;
  // Needs you as the core counts it: its tasks and its own notices
  // that need a person.
  readonly needsYou?: number;
  // Why nothing goes on, while none of the unfinished downloads does:
  // `paused` when each is paused, `you` when some wait on a person.
  readonly waiting?: string;
  // Absent while idle; `done` and `total` absent while unknown; `estimate`
  // while the total is one; `share`, how far the work is, where that isn't
  // `done` over `total`; `finishing` once nothing is left to download.
  readonly progress?: {
    readonly done?: number;
    readonly total?: number;
    readonly estimate?: true;
    readonly share?: number;
    readonly finishing?: true;
  };
  readonly actions?: ReadonlyArray<Action>;
  // Sleep when done (sleepWhenDone.ts).
  readonly whenDone?: string;
  readonly sleepAt?: string;
  readonly keepAwake?: true;
  // The core's record's notices; `needsPerson` ones are notified.
  readonly notices?: ReadonlyArray<NoticeSeen>;
}

/** A notice on the core's record, as the shell's notification reads it. */
export interface NoticeSeen {
  readonly id: string;
  readonly at: string;
  readonly code: string;
  readonly message: string;
  readonly params?: unknown;
  readonly needsPerson?: boolean;
}

/** An action as the core offers it: a code, its words and the call it sends. */
export interface Action {
  readonly code: string;
  readonly message: string;
  readonly params?: unknown;
  readonly call: { readonly _tag: string; readonly [k: string]: unknown };
}

export interface TrayStatus {
  // The menu's first line, and the tooltip after the app's name.
  readonly line: string;
  // The taskbar's and the dock's bar: a fraction, `indeterminate` while
  // the core can't size the batch yet, or none while idle.
  readonly progress: number | "indeterminate" | undefined;
  readonly paused: boolean;
  // The queue's own Pause downloads or Resume downloads.
  readonly toggle: Action | undefined;
  // The toggle's words, as the catalog has them.
  readonly toggleLabel: string | undefined;
  // The queue's own Download the update, while a newer Arroxy is offered that
  // the app updates to, and its words: the way to it in a window that can't
  // show its screens.
  readonly update: Action | undefined;
  readonly updateLabel: string | undefined;
  // Sleep when done as the core offers it, turning it on, or off while on;
  // none where no app could act on it.
  readonly sleep:
    | { readonly action: Action; readonly label: string; readonly on: boolean }
    | undefined;
  // Restart to update's words, once the core's copy of the app's update is
  // down (see docs/adr/0011-every-request-on-the-users-route.md); the core offers it only to the app on its own computer.
  readonly restart: string | undefined;
}

// The sites and tools the connected core names; keys until it answers.
let known: Names | undefined;
const name = () => namer(translate(), known ?? noNames, spoken());

/** Sets the names of the core the shell is connected to; none once it is gone. */
export const useNames = (n: Names | undefined): void => void (known = n);

/** An action's label, in the catalog's words, which every client shows for its code. */
export const actionLabel = (a: Coded): string => text(translate(), "action", a, undefined, name());

/** A notice's words, in the catalog's. */
const noticeText = (n: Coded): string => text(translate(), "notice", n, undefined, name());

/** Why a write or an add skipped something, in the catalog's words. */
const skipWords = (s: {
  readonly code: string;
  readonly message?: string;
  readonly params?: unknown;
}) => skipText(translate(), s, name());

const restarts: ReadonlySet<string> = new Set([
  "restart_to_update",
  "restart_to_install",
] satisfies ReadonlyArray<keyof typeof actions>);
const downloadUpdate: keyof typeof actions = "update";
const sleepOn: keyof typeof actions = "sleep_when_done";
const sleepOff: keyof typeof actions = "dont_sleep";
const downloadingSection: typeof TaskSection.strict.Type = "downloading";

/** The queue as the tray shows it. */
export const trayStatus = (q: QueueSeen): TrayStatus => {
  // Paused as the queue, or as all it has left, each by its own button.
  const paused = q.want === "paused" || q.waiting === "paused";
  const downloading = q.sections?.find((g) => g.key.section === downloadingSection)?.count ?? 0;
  const p = q.progress;
  const progress =
    p === undefined
      ? undefined
      : p.done !== undefined && p.total !== undefined && p.total > 0
        ? Math.min(1, p.share ?? p.done / p.total)
        : "indeterminate";
  const need = q.needsYou ?? 0;
  const toggle = q.actions?.find(
    (a) => a.code === "pause_downloads" || a.code === "resume_downloads",
  );
  const update = q.actions?.find((a) => a.code === downloadUpdate);
  const sleep = q.actions?.find((a) => a.code === sleepOn || a.code === sleepOff);
  return {
    line:
      !paused && downloading > 0 && p?.finishing
        ? say("tray.lineFinishing", { count: downloading, need })
        : say("tray.line", {
            mode: paused ? "paused" : downloading === 0 ? "idle" : "busy",
            count: downloading,
            progress:
              typeof progress !== "number" ? "none" : p?.estimate === true ? "estimate" : "exact",
            percent: typeof progress === "number" ? Math.floor(progress * 100) : 0,
            need,
          }),
    progress,
    paused,
    toggle,
    toggleLabel: toggle === undefined ? undefined : actionLabel(toggle),
    update,
    updateLabel: update === undefined ? undefined : actionLabel(update),
    // One item, ticked while it is on, so it reads the same both ways.
    sleep: sleep && {
      action: sleep,
      label: actionLabel({ code: sleepOn, message: "Sleep when done" }),
      on: sleep.code === sleepOff,
    },
    restart: (() => {
      const a = q.actions?.find((x) => restarts.has(x.code));
      return a === undefined ? undefined : actionLabel(a);
    })(),
  };
};

/** What `edit` or `remove` reports, as far as the shell reads it. */
export interface WriteSeen {
  readonly results: ReadonlyArray<{
    readonly revision?: number;
    readonly skipped: ReadonlyArray<Skipped>;
    readonly notices: ReadonlyArray<Coded>;
  }>;
  readonly notices: ReadonlyArray<Coded>;
}

/** A skipped item, as the core reports it. */
interface Skipped {
  readonly code: string;
  readonly message?: string;
  readonly params?: unknown;
}

/**
 * An action's call after its dry run: what applying it costs, such as a
 * gap in a live recording, for the user to confirm, and the call to apply,
 * `atomic` with each item's revision from the dry run, so it lands only as
 * the user saw it (ARCHITECTURE.md, Contract and handshake, "`edit` takes a batch").
 */
export const reviewed = (a: Action, dry: WriteSeen) => {
  const { _tag, ...payload } = a.call;
  const batch = (payload["batch"] as ReadonlyArray<object> | undefined) ?? [];
  return {
    costs: [...dry.notices, ...dry.results.flatMap((r) => r.notices)].map(noticeText),
    method: _tag,
    payload: {
      ...payload,
      batch: batch.map((item, i) => {
        const revision = dry.results[i]?.revision;
        return revision === undefined ? item : { ...item, revision };
      }),
      atomic: true,
    },
  };
};

/** What an applied write didn't do, in the core's words. */
export const skippedText = (r: WriteSeen) => r.results.flatMap((x) => x.skipped).map(skipWords);

/** A device's global shortcut, as the contract types it. */
export type Hotkey = typeof HotkeyKeys.strict.Type;

/**
 * The shortcut as Electron's accelerator: `primary` is Cmd on macOS and
 * Ctrl elsewhere, `alt` is Option on macOS; the contract's key names are
 * Electron's.
 */
export const accelerator = (h: Hotkey): string =>
  [
    ...(h.modifiers.includes("primary") ? ["CommandOrControl"] : []),
    ...(h.modifiers.includes("alt") ? ["Alt"] : []),
    ...(h.modifiers.includes("shift") ? ["Shift"] : []),
    h.key,
  ].join("+");

const arrows: Record<string, string> = { Up: "↑", Down: "↓", Left: "←", Right: "→" };

/** The shortcut as a person reads it on `platform`: ⌥⇧⌘D on macOS, Ctrl+Alt+Shift+D elsewhere. */
export const keysText = (h: Hotkey, platform: NodeJS.Platform): string => {
  const key = arrows[h.key] ?? h.key;
  const has = (m: Hotkey["modifiers"][number]) => h.modifiers.includes(m);
  return platform === "darwin"
    ? `${has("alt") ? "⌥" : ""}${has("shift") ? "⇧" : ""}${has("primary") ? "⌘" : ""}${key}`
    : [
        ...(has("primary") ? ["Ctrl"] : []),
        ...(has("alt") ? ["Alt"] : []),
        ...(has("shift") ? ["Shift"] : []),
        key,
      ].join("+");
};

type Device = Read<typeof DeviceRecord>;

/**
 * A device's record, as far as the shell reads it: its own preferences,
 * else what Arroxy ships, which the core always sends.  An unset language
 * is the system's.
 */
export interface DeviceSeen {
  readonly spec?: Partial<Device["spec"]>;
  readonly shipped?: Device["shipped"];
}

// A shortcut this shell can read whole, by the contract's strict Hotkey,
// its refusal rules included: one with a key or modifier it doesn't know,
// as a newer core may allow, is `unreadable`, held by none and said so,
// never held by the keys it does know without the rest.
const readable = Schema.is(HotkeyKeys.strict);

// The Theme the system can draw: one a newer core may allow follows the system.
const drawable = (theme: string | undefined): Theme =>
  theme === "light" ? "light" : theme === "dark" ? "dark" : "system";

/** The device's preferences the shell applies: its language, light or dark, themes, zoom, shortcut, Close to tray, notifications and the clipboard watch. */
export const devicePrefs = (d: DeviceSeen) => {
  const on = d.spec?.hotkeyOn ?? d.shipped?.hotkeyOn ?? false;
  const hotkey = d.spec?.hotkey ?? d.shipped?.hotkey;
  return {
    language: d.spec?.language,
    theme: drawable(d.spec?.theme ?? d.shipped?.theme),
    lightTheme: knownTheme(d.spec?.lightTheme ?? d.shipped?.lightTheme),
    darkTheme: knownTheme(d.spec?.darkTheme ?? d.shipped?.darkTheme),
    zoom: d.spec?.zoom ?? d.shipped?.zoom ?? 100,
    hotkey:
      !on || hotkey === undefined ? undefined : readable(hotkey) ? hotkey : ("unreadable" as const),
    closeToTray: d.spec?.closeToTray ?? d.shipped?.closeToTray ?? true,
    notifications: d.spec?.notifications ?? d.shipped?.notifications ?? true,
    clipboardWatch: d.spec?.clipboardWatch ?? d.shipped?.clipboardWatch ?? false,
  };
};

/** A task's wait, as the shell reads it. */
interface WaitSeen {
  readonly _tag: string;
  readonly message: string;
  readonly step?: string;
  readonly hold?: Coded & { readonly since?: string };
}

/** What an `add`'s report says, as far as the shell reads it. */
export interface AddSeen {
  readonly outcome: string;
  readonly tasks: ReadonlyArray<{
    readonly state?: { readonly wait?: WaitSeen };
  }>;
  readonly skipped: ReadonlyArray<Skipped>;
  readonly notices: ReadonlyArray<Coded>;
}

/** The notification that answers Download the copied link. */
export const addedText = (links: ReadonlyArray<string>, r: AddSeen) => {
  const n = r.tasks.length;
  const said = [
    ...r.tasks.flatMap((t) =>
      t.state?.wait?._tag === "question" ? [waitText(translate(), t.state.wait, name())] : [],
    ),
    ...r.skipped.map(skipWords),
    ...r.notices.map(noticeText),
  ];
  const title =
    r.outcome === "refused"
      ? say("notice.nothingAdded")
      : r.outcome === "existing"
        ? say("notice.alreadySubscribed")
        : say("notice.added", { count: n });
  const link = r.outcome !== "refused" && links.length === 1 ? [links[0]!] : [];
  return { title, body: [...link, ...said].join("\n") };
};

/** A task that needs a person, as the shell's notification reads it. */
export interface NeedsSeen {
  readonly ref: unknown;
  readonly epoch: number;
  readonly input?: { readonly url?: string; readonly path?: string };
  readonly summary?: { readonly sort?: string; readonly title?: string };
  readonly state?: {
    readonly wait?: WaitSeen;
    readonly failure?: Coded;
  };
}

// How long after a press a person has likely gone on to something else.
const GONE_ON = 60_000;
const idOf = (ref: unknown): unknown => (ref as { readonly id?: unknown }).id;

/**
 * Tells the user, through `notify`, of tasks that came to need a person
 * (the core's `needsPerson`), as the watch of them sends each: a task once
 * per attempt and reason (a failure, or a question or hold of one step
 * and code), so a pause and Resume, which take it out of the
 * set and back, tell nothing new, while a Retry that fails again, or a
 * failure after a question, does; and so does each time a file's link stops
 * working after more of the file came.  A new link refused since the app
 * started tells nothing, as its giver sees the answer, nor does a Try now that
 * ends there again, unless the answer took so long that they have likely gone
 * on to something else (`GONE_ON`).  That time counts from when the task left
 * the set, so a new link given to one paused since before then, and refused at
 * once, tells too: nothing says when it was given.  Records that come within one
 * `later` are one notification.  The core record's notices that need a person,
 * such as a tool that can't be set up, are told each once, as they come.
 * With notifications off, tasks and notices are still marked told, so
 * turning them on tells none of the old ones; until `notifications` first
 * says which they are, all wait.  Remembers for the app's run,
 * so a start tells once what already needs the user.
 */
export const needsYou = (
  notify: (title: string, body: string) => void,
  later: (f: () => void) => void = (f) => void setTimeout(f, 500),
  now: () => number = Date.now,
) => {
  const started = now();
  const told = new Set<string>();
  // Each task whose link stopped, as last said: when, and how much of its file
  // it had.
  const stopped = new Map<string, { readonly since?: string; readonly kept?: number }>();
  // When each task last left the set, as by a press, until it is back.
  const away = new Map<unknown, number>();
  const waiting: Array<{ readonly t: NeedsSeen; readonly late: boolean }> = [];
  let on: boolean | undefined;
  let early: ReadonlyArray<NoticeSeen> = [];
  let pending = false;
  // Whether `t` says anything new; `late`: it came back long after it had left.
  const isNew = (t: NeedsSeen, late: boolean): boolean => {
    const w = t.state?.wait;
    const { hold } = w ?? {};
    const attempt = `${JSON.stringify(t.ref)}#${t.epoch}`;
    if (hold?.code === "link_stopped") {
      // Told apart by what of the file is here, which only a link that works
      // adds to; nobody can say while its drive is away, and then none comes.
      const { kept, refused } = (hold.params ?? {}) as { kept?: number; refused?: unknown };
      const { since } = hold;
      const before = stopped.get(attempt);
      const had = before?.kept;
      stopped.set(attempt, {
        ...(since === undefined ? {} : { since }),
        ...((kept ?? had) === undefined ? {} : { kept: (kept ?? had)! }),
      });
      // A pause and Resume bring back the same stop, however late.
      if (late && since !== before?.since) return true;
      if (before !== undefined && (kept === undefined || had === undefined || kept === had))
        return false;
      return refused === undefined || Date.parse(since ?? "") < started;
    }
    const why = t.state?.failure === undefined ? `${w?._tag}:${w?.step}:${hold?.code}` : "failed";
    const key = `${attempt}#${why}`;
    if (told.has(key)) return false;
    told.add(key);
    return true;
  };
  const tell = () => {
    pending = false;
    if (on === undefined) return;
    const fresh = waiting.splice(0).flatMap(({ t, late }) => (isNew(t, late) ? [t] : []));
    const [t, ...more] = fresh;
    if (t === undefined || !on) return;
    if (more.length > 0)
      return notify(say("notice.manyNeedYou", { count: fresh.length }), say("notice.openToSee"));
    const { failure, wait } = t.state ?? {};
    const why =
      failure !== undefined
        ? text(translate(), "failure", failure, undefined, name())
        : wait === undefined
          ? undefined
          : waitText(translate(), wait, name());
    // A file by its name: its link is often a long one with a key in it.
    const file = t.summary?.sort === undefined ? undefined : t.summary.title;
    const what =
      file ??
      t.input?.url ??
      (t.input?.path === undefined ? undefined : name().homeShort(t.input.path));
    notify(say("notice.oneNeedsYou"), [why, what].filter((l) => l !== undefined).join("\n"));
  };
  const notices = (ns: ReadonlyArray<NoticeSeen>) => {
    if (on === undefined) return void (early = ns);
    const fresh = ns.filter((n) => {
      const key = `notice#${n.id}#${n.at}`;
      if (n.needsPerson !== true || told.has(key)) return false;
      told.add(key);
      return true;
    });
    if (fresh.length > 0 && on) notify(say("notice.appNeedsYou"), fresh.map(noticeText).join("\n"));
  };
  return {
    notifications: (value: boolean) => {
      const first = on === undefined;
      on = value;
      if (!first) return;
      notices(early);
      if (!pending) tell();
    },
    notices,
    /** It is in the set no more: a person acted, or it goes on. */
    left: (ref: unknown): void => void away.set(idOf(ref), now()),
    task: (t: NeedsSeen) => {
      const id = idOf(t.ref);
      waiting.push({ t, late: now() - (away.get(id) ?? Infinity) > GONE_ON });
      away.delete(id);
      if (pending) return;
      pending = true;
      later(tell);
    },
  };
};
