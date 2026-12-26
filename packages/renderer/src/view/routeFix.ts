// The fix of a download that gets no answer that changes the route itself:
// through a proxy found on the core's computer, or back from one that isn't
// answering.  Its button names no proxy, so the words that do stand beside it.
import { routeFixIn } from "@arroxy/client/text";
import type { Action, Task } from "@/store";
import { firstFixOf, waitOf } from "./task";

/** `t`'s hold with such a fix, and that fix; none where its hold offers none. */
export const routeFixOf = (t: Task) => {
  const w = waitOf(t);
  const fix: Action | undefined = w?._tag === "held" ? routeFixIn(w.hold) : undefined;
  return w?._tag === "held" && fix ? { hold: w.hold, fix } : undefined;
};

/**
 * What the core names first for `t`'s wait (`firstFixOf`), where one button
 * stands with no words beside it, as on the add bar's card: none for a proxy
 * found, which only a hold's help names, so See why leads to it.
 */
export const lineFixOf = (t: Task): Action | undefined => {
  const fix = firstFixOf(t);
  return fix?.code === "use_proxy" ? undefined : fix;
};
