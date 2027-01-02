// What the background remembers between two of its lives: the browser stops it
// whenever nothing goes on.  It lies in the browser's memory, never on the
// disk, and goes with the browser.  What the person chose for good is in
// `settings.ts`.
//
// Callers can rely on:
// - **What comes from a private window lies apart,** in one record for each of
//   its tabs, and goes with that tab: what was chosen there, the videos hidden,
//   the downloads made and the lists to pick from.  A caller only says whose
//   it is (`Whose`), and what is said of a tab that is gone is dropped.

import type { Browser } from "../browser.ts";
import type { OnYes, FrameKind, Mark, Note, Picking, Settings, Thing } from "../kinds.ts";

/** Whose something is: a private window's tab, or, with none, the ordinary windows' together. */
export type Whose = number | undefined;

/** What a frame in a page is for, fixed by the background as it makes the frame's key. */
export interface Binding {
  readonly kind: FrameKind;
  readonly tab: number;
  /** The document it stands in, as its script named itself. */
  readonly doc: string;
  /** The button it is, or hangs from. */
  readonly at?: number;
  readonly thing?: Thing;
  /** The page's address, as the browser gives it. */
  readonly page: string;
  readonly dark: boolean;
  readonly small?: boolean;
  readonly note?: Note;
  /** The download its pick takes the place of. */
  readonly replaces?: string;
}
/** A tab's document that has the page's script. */
export interface Doc {
  /** Its name, chosen by its script. */
  readonly id: string;
  /** Where it is from, by the browser's word, and its address as it opened. */
  readonly host: string;
  readonly page: string;
  /** How many things it has. */
  readonly count: number;
  /** The links a press in it downloaded. */
  readonly took: ReadonlyArray<string>;
}
/** A download of ours for a link, and how it stood last. */
export interface Made {
  readonly task: string;
  readonly mark?: Mark;
}
export interface Memory {
  readonly made: { readonly [link: string]: Made };
  /** The last downloads added, the latest first. */
  readonly latest: ReadonlyArray<string>;
  /** Videos the person hid the button on. */
  readonly videos: ReadonlyArray<string>;
  /** What each window of ours picks from. */
  readonly picks: { readonly [id: string]: Picked };
  /** What a private tab chose, in place of the settings; the ordinary windows' choices are the settings. */
  readonly chose: Partial<Omit<Settings, "hidden">>;
  /** Sites a private tab hides besides those of the settings (true), or doesn't hide though they do (false). */
  readonly hides: { readonly [site: string]: boolean };
  /** What was chosen of where the button stands before it was taken from everywhere, while nothing was chosen since and a card can still bring it back. */
  readonly back: { readonly where?: Settings["where"] } | null;
}
/** What a window of ours picks from, until that window is closed. */
export interface Picked {
  readonly from: Picking;
  /** The window's own tab, once it is open. */
  readonly tab?: number;
  /** Of a link's look-up: it was begun once, or its answer is given. */
  readonly so?: "begun" | "taken";
}
interface Session {
  readonly docs: { readonly [tab: string]: Doc };
  readonly frames: { readonly [token: string]: Binding };
  readonly ordinary: Memory;
  readonly private: { readonly [tab: string]: Memory };
  /** The downloads that waited for the person when they were last seen. */
  readonly waits: ReadonlyArray<string>;
  /** The window of the first private download was told of Arroxy's list. */
  readonly told: boolean;
  /** A download ended where no page could say so, and nobody has looked since. */
  readonly news: boolean;
  /** What to set once the browser says yes to what it was asked. */
  readonly asked: OnYes | null;
}
const empty: Memory = {
  made: {},
  latest: [],
  videos: [],
  picks: {},
  chose: {},
  hides: {},
  back: null,
};
const fresh: Session = {
  docs: {},
  frames: {},
  ordinary: empty,
  private: {},
  waits: [],
  told: false,
  news: false,
  asked: null,
};

/** The most that is remembered of each: far more than is in use at once. */
const MOST_FRAMES = 300;
const MOST_MADE = 2000;
const MOST_VIDEOS = 200;
const MOST_PICKS = 20;
const last = <T>(o: { readonly [k: string]: T }, most: number): { readonly [k: string]: T } => {
  const all = Object.entries(o);
  return all.length <= most ? o : Object.fromEntries(all.slice(-most));
};
const bounded = (m: Memory): Memory => ({
  ...m,
  made: last(m.made, MOST_MADE),
  videos: m.videos.slice(-MOST_VIDEOS),
  picks: last(m.picks, MOST_PICKS),
});
/** `m` with the download `task` standing as `mark` says; without it where it is gone. */
const stands = (m: Memory, task: string, mark: Mark | undefined): Memory => {
  const link = Object.keys(m.made).find((l) => m.made[l]!.task === task);
  if (link === undefined) return m;
  const { [link]: _, ...made } = m.made;
  return { ...m, made: mark === undefined ? made : { ...m.made, [link]: { task, mark } } };
};

export const openSession = (area: Browser["storage"]["session"]) => {
  let now = fresh;
  let saving: ReturnType<typeof setTimeout> | undefined;
  const ready = area.get("session").then(
    (kept) => {
      now = { ...now, ...(kept["session"] as Partial<Session> | undefined) };
    },
    () => {},
  );
  const set = (p: Partial<Session>) => {
    now = { ...now, ...p };
    saving ??= setTimeout(() => {
      saving = undefined;
      void area.set({ session: now }).catch(() => {});
    }, 100);
  };
  const of = (whose: Whose): Memory =>
    whose === undefined ? now.ordinary : (now.private[whose] ?? empty);
  const keep = (whose: Whose, p: Partial<Memory>) => {
    const m = bounded({ ...of(whose), ...p });
    if (whose === undefined) set({ ordinary: m });
    else if (now.private[whose]) set({ private: { ...now.private, [whose]: m } });
  };
  const pick = (id: string): { readonly pick: Picked; readonly whose: Whose } | undefined => {
    const all = [
      [undefined, now.ordinary] as const,
      ...Object.entries(now.private).map(([tab, m]) => [Number(tab), m] as const),
    ];
    for (const [whose, m] of all)
      if (Object.hasOwn(m.picks, id)) return { pick: m.picks[id]!, whose };
    return undefined;
  };
  return {
    ready,
    get: (): Session => now,
    set: (p: Partial<Omit<Session, "ordinary" | "private">>) =>
      set(p.frames === undefined ? p : { ...p, frames: last(p.frames, MOST_FRAMES) }),
    /** Opens a private tab's own record, as the extension first meets the tab; answers whose what it does is. */
    meet: (tab: number, incognito: boolean): Whose => {
      if (!incognito) return undefined;
      if (!now.private[tab]) set({ private: { ...now.private, [tab]: empty } });
      return tab;
    },
    /** Whose what a tab does is. */
    whose: (tab: number): Whose => (now.private[tab] ? tab : undefined),
    of,
    keep,
    /** What a window of ours picks from, and whose it is. */
    pick,
    /** More is known of the window `id` picks for. */
    picked: (id: string, p: Partial<Picked>) => {
      const found = pick(id);
      if (!found) return;
      const { picks } = of(found.whose);
      keep(found.whose, { picks: { ...picks, [id]: { ...found.pick, ...p } } });
    },
    /** A download stands so now, or, with no mark, is gone from Arroxy. */
    stands: (task: string, mark: Mark | undefined) => {
      const waits = now.waits.filter((id) => id !== task);
      set({
        ordinary: stands(now.ordinary, task, mark),
        private: Object.fromEntries(
          Object.entries(now.private).map(([tab, m]) => [tab, stands(m, task, mark)]),
        ),
        waits: mark?.is === "person" ? [...waits, task] : waits,
      });
    },
    /** The link this download was made for; none where it was made elsewhere. */
    linkOf: (task: string): string | undefined => {
      for (const m of [now.ordinary, ...Object.values(now.private)])
        for (const [link, made] of Object.entries(m.made)) if (made.task === task) return link;
      return undefined;
    },
    /** A tab is gone, and with it all that was its own, and what it picked from. */
    forget: (tab: number) => {
      const { [String(tab)]: _, ...docs } = now.docs;
      const { [String(tab)]: __, ...others } = now.private;
      const frames = Object.entries(now.frames).filter(([, f]) => f.tab !== tab);
      const without = (m: Memory): Memory => ({
        ...m,
        picks: Object.fromEntries(Object.entries(m.picks).filter(([, p]) => p.tab !== tab)),
      });
      set({
        docs,
        ordinary: without(now.ordinary),
        private: Object.fromEntries(Object.entries(others).map(([t, m]) => [t, without(m)])),
        frames: Object.fromEntries(frames),
      });
    },
  };
};
export type Kept = ReturnType<typeof openSession>;
