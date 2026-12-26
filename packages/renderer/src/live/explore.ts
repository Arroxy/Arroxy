// Explore as the desktop app's shell serves it to this window, through the
// preload's bridge (`ExploreBridge`, packages/client/src/explore.ts): its
// page's state as the shell last told it, and the verbs that drive it.
import type { Explore, ExploreState } from "@/store";
import { bridge } from "./bridge";

const blank: ExploreState = {
  url: "",
  canBack: false,
  canForward: false,
  loading: false,
  adBlock: "off",
  pageZoom: 100,
};

let made: Explore | undefined | null = null;

/** Explore, inside the desktop app, one object for the window's life; undefined in a browser. */
export const liveExplore = (): Explore | undefined => {
  if (made !== null) return made;
  const p = bridge()?.explore;
  if (p === undefined) return (made = undefined);
  let state = blank;
  let told = false;
  const heard = new Set<() => void>();
  const set = (s: ExploreState) => {
    state = s;
    for (const f of heard) f();
  };
  p.on((s) => {
    told = true;
    set(s);
  });
  // A state the shell pushed meanwhile is newer than this answer.
  void p.state().then((s) => told || set(s));
  return (made = {
    get: () => state,
    subscribe: (f) => {
      heard.add(f);
      return () => void heard.delete(f);
    },
    do: (v) => p.do(v),
    place: (where) => p.place(where),
    shot: () => p.shot(),
    cookies: () => p.cookies(),
    toasts: (t) => p.toasts(t),
    onToast: (f) => p.onToast(f),
    onAdd: (f) => p.onAdd(f),
  });
};
