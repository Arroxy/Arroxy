// The one-time keys of the frames in pages.  A site can put a frame of our
// own page into its page; without a key it shows nothing.
//
// Callers can rely on:
// - **A key opens one frame once,** within seconds, in the tab and document it
//   was made for and for the page of ours it was made for; a second use shows
//   nothing.
// - **The frame takes nothing from its address but the key:** its link, its
//   page and its button are what the background bound to it here.
// - **A frame that lost the background comes back** by a name only it was told.

import type { Framed } from "./doors.ts";
import type { Binding, Kept } from "./session.ts";

/** How long a key waits for its frame. */
const KEY_MS = 15_000;
/** The most keys that wait for one tab: a page that asks for more gets none. */
const MOST = 40;

export const makeKeys = (session: Kept) => {
  const keys = new Map<string, { readonly b: Binding; readonly until: number }>();
  return {
    /** A key for a frame so bound; none for a page that asks for too many. */
    make: (b: Binding): string | undefined => {
      const now = Date.now();
      for (const [k, x] of keys) if (x.until < now) keys.delete(k);
      if ([...keys.values()].filter((x) => x.b.tab === b.tab).length >= MOST) return undefined;
      const key = crypto.randomUUID();
      keys.set(key, { b, until: now + KEY_MS });
      return key;
    },
    /** What the frame that shows `key` is for, and its name from now on. */
    use: (key: string, by: Framed): { readonly token: string; readonly b: Binding } | undefined => {
      const s = session.get();
      const fits = (b: Binding) => b.tab === by.tab && (b.kind === "button") === by.button;
      const again = Object.hasOwn(s.frames, key) ? s.frames[key] : undefined;
      if (again) return fits(again) ? { token: key, b: again } : undefined;
      const x = keys.get(key);
      keys.delete(key);
      if (!x || x.until < Date.now() || !fits(x.b) || s.docs[by.tab]?.id !== x.b.doc)
        return undefined;
      const token = crypto.randomUUID();
      session.set({ frames: { ...s.frames, [token]: x.b } });
      return { token, b: x.b };
    },
    change: (token: string, p: Partial<Binding>) => {
      const { frames } = session.get();
      const b = frames[token];
      if (b) session.set({ frames: { ...frames, [token]: { ...b, ...p } } });
    },
    drop: (token: string) => {
      const { [token]: _, ...frames } = session.get().frames;
      session.set({ frames });
    },
  };
};
export type Keys = ReturnType<typeof makeKeys>;
