// The extension's own pages, as the background knows them: which are open,
// what each is for and what it was told.  The windows of our own are here,
// and the frames in sites' pages: the button, and what hangs from it.
//
// Callers can rely on:
// - **A page is told only what changed,** and a frame in a site's page only
//   what it shows (index.ts, `frameTold`).
// - **A frame hangs only by a key made for it here** (keys.ts).

import { type Browser, isChromium, type Port } from "../browser.ts";
import type { Hung, OwnKind, Picking, Told, ToPage } from "../kinds.ts";
import type { Keys } from "./keys.ts";
import type { LookUp } from "./lookup.ts";
import type { Binding, Kept, Whose } from "./session.ts";

/** How long a frame that lost its line may take to come back before it is forgotten. */
const BACK_MS = 10_000;

export interface View {
  readonly port: Port;
  readonly kind: Binding["kind"] | OwnKind;
  readonly tab: number | undefined;
  /** A frame's name, by which `session` knows what it is for. */
  readonly token?: string;
  /** What was told last, field by field, so only what changed is sent. */
  readonly told: Map<string, string>;
  /** What this page alone knows. */
  own: Told;
  /** When someone last pointed at its video. */
  looked: number;
  /** What its window picks from, and the name `session` knows that by. */
  several?: LookUp;
  pick?: string;
  /** Ends the look-up its sizes come from. */
  sizes?: () => void;
  /** The window's page, whose address goes with an add. */
  page?: string;
  /** The tab it came from, or stands beside, whose container's sign-in it may ask for. */
  active?: number;
  /** Whose what is done here is. */
  readonly whose: Whose;
  ended?: true;
  readonly release: () => void;
}

export const makeViews = (of: {
  readonly browser: Pick<Browser, "runtime" | "tabs" | "windows">;
  readonly session: Kept;
  readonly keys: Keys;
  readonly toPage: (tab: number, m: ToPage) => Promise<unknown>;
  readonly changed: () => void;
}) => {
  const { browser, session, keys, toPage } = of;
  const own = browser.runtime.getURL("");
  const all = new Set<View>();

  const bound = (v: View): Binding | undefined =>
    v.token === undefined ? undefined : session.get().frames[v.token];
  const drop = (v: View) => {
    if (v.ended) return false;
    v.ended = true;
    all.delete(v);
    v.release();
    v.several?.end();
    v.sizes?.();
    return true;
  };
  /** A view is over: its page is gone, or is to go. */
  const end = (v: View) => {
    if (drop(v) && v.token !== undefined) keys.drop(v.token);
  };
  /** A view's line broke: a frame may have lost only the background's last life, and comes back by its name. */
  const lost = (v: View) => {
    if (!drop(v)) return;
    const { token } = v;
    if (token !== undefined)
      setTimeout(() => {
        if (![...all].some((x) => x.token === token)) keys.drop(token);
      }, BACK_MS);
    of.changed();
  };
  return {
    all: all as ReadonlySet<View>,
    bound,
    open: (v: Omit<View, "told" | "own" | "looked">): View => {
      const view: View = { ...v, told: new Map(), own: {}, looked: 0 };
      all.add(view);
      return view;
    },
    lost,
    end,
    tell: (v: View, told: Told) => {
      const out: { [k: string]: unknown } = {};
      for (const [k, x] of Object.entries(told)) {
        if (x === undefined) continue;
        // Entries come once each, and are many.
        if (k !== "entries") {
          const text = JSON.stringify(x);
          if (v.told.get(k) === text) continue;
          v.told.set(k, text);
        }
        out[k] = x;
      }
      if (!Object.keys(out).length) return;
      try {
        v.port.postMessage(out);
      } catch {
        all.delete(v);
      }
    },
    /** The button `at` of a tab's page. */
    button: (tab: number, at: number | undefined) =>
      [...all].find((v) => v.kind === "button" && v.tab === tab && bound(v)?.at === at),
    /** Hangs a card or a menu in a page. */
    hang: (what: Hung, b: Binding): void => {
      const key = keys.make(b);
      if (key === undefined) return;
      void toPage(b.tab, {
        is: "hang",
        what,
        frame: `view.html?frame#${key}`,
        ...(b.at === undefined ? {} : { at: b.at }),
      });
    },
    unhang: (tab: number, what: Hung): void => {
      for (const v of all)
        if (
          v.tab === tab &&
          (what === "card" ? v.kind === "card" : v.kind === "menu" || v.kind === "hide")
        )
          end(v);
      void toPage(tab, { is: "close", what });
    },
    openFirst: async (): Promise<void> => {
      const open = [...all].find((v) => v.kind === "first" && v.tab !== undefined);
      if (open?.tab !== undefined) await browser.tabs.update(open.tab, { active: true });
      else await browser.tabs.create({ url: `${own}view.html?first` });
    },
    openWindow: async (pick: Picking, whose: Whose): Promise<void> => {
      const id = crypto.randomUUID();
      session.keep(whose, { picks: { ...session.of(whose).picks, [id]: { from: pick } } });
      await browser.windows.create({
        url: `${own}view.html?window#${id}`,
        type: "popup",
        width: 500,
        height: 680,
        // Chrome's family shows no page of an extension's own in a private window.
        ...(whose !== undefined && !isChromium() ? { incognito: true } : {}),
      });
    },
  };
};
export type Views = ReturnType<typeof makeViews>;
