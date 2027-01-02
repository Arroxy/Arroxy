// Which of the window's questions still ask before Arroxy goes ahead. One
// that may stop has "Don't ask again" (components/dont-ask.tsx), kept only
// when the person goes ahead, and a switch in Settings › This computer, which
// lists them all from `questions`. It is a convenience of this device, kept
// across starts like the sidebar's fold; where nothing can be kept, it holds
// for this window only. A question about deleting files or sending something
// private is never one of these (DESIGN.md, "A question may stop asking").
import { useSyncExternalStore } from "react";
import type { Action, Task } from "@/store";
import { standsForList } from "./downloadRows";
import { isHeld } from "./held";

/**
 * The questions that may stop asking, in the order Settings lists them, each
 * named by what it asks about, so the same act asks, or not, on every screen.
 */
export const questions = ["removeKey", "removeSeveral", "vote"] as const;
export type Question = (typeof questions)[number];

// Where each is kept. The vote's is the one earlier versions wrote.
const keyOf = (q: Question) => (q === "vote" ? "arroxy.coming.askBefore" : `arroxy.asks.${q}`);

const known = new Map<Question, boolean>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  for (const listen of listeners) listen();
};

/** Whether `q` still asks. A component reads it through `useAsks`, to show a change. */
export const asks = (q: Question): boolean => {
  let on = known.get(q);
  if (on === undefined) {
    try {
      on = localStorage.getItem(keyOf(q)) !== "0";
    } catch {
      on = true;
    }
    known.set(q, on);
  }
  return on;
};

/** Turns `q` on or off, in every window of this device. */
export const setAsks = (q: Question, on: boolean) => {
  known.set(q, on);
  try {
    localStorage.setItem(keyOf(q), on ? "1" : "0");
  } catch {
    // Kept for this window only.
  }
  changed();
};

// Another window of this device turned one on or off: heard whatever this one
// shows, so an action here never goes by an answer taken back there.
if (typeof window !== "undefined")
  window.addEventListener("storage", () => {
    known.clear();
    changed();
  });

const subscribe = (listen: () => void) => {
  listeners.add(listen);
  return () => void listeners.delete(listen);
};

/** `asks`, for a component that shows what it answers. */
export const useAsks = (): typeof asks => {
  useSyncExternalStore(subscribe, () => version);
  return asks;
};

/**
 * The questions that stand before `a`, run by a key where `byKey`, and may
 * stop asking: it asks while any of them is on, and always where there is
 * none. `tasks` are downloads it reaches, others among them. Only a Remove
 * has any, a download's only where every download it reaches is among `tasks` and none
 * failed, since a failed one's unfinished files are deleted with it. A list's
 * own task isn't one of them: it stands for downloads that may not be shown.
 */
export const mayStop = (
  a: Action,
  tasks: ReadonlyArray<Task>,
  byKey: boolean,
): ReadonlyArray<Question> => {
  // A torrent off the list keeps its files, whatever its state.
  if (a.code === "remove_torrent") return byKey ? ["removeKey"] : [];
  if (a.code !== "remove") return [];
  const count = a.reach?.count ?? 1;
  const reached = tasks.filter(
    (t) => !standsForList(t) && t.actions.some((b) => b.code === a.code && !isHeld(b)),
  );
  if (new Set(reached.map((t) => t.ref.id)).size < count) return [];
  if (tasks.some((t) => t.state._tag === "failed")) return [];
  const key: ReadonlyArray<Question> = byKey ? ["removeKey"] : [];
  return count > 1 ? [...key, "removeSeveral"] : key;
};
