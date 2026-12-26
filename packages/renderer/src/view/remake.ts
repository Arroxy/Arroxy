// A finished download whose choices ask for something its file isn't
// (ARCHITECTURE.md, Library, "Rework remakes"): an edit stores them and
// changes no file, so the window offers Make the download again, once as the
// edit is saved and, in the download's details, as long as they differ; or
// says why its file can't be made again, with the ways on.
import type { Action, Task, Toast, WriteReport } from "@/store";
import { skipsOf } from "./refused";

const isRefusal = (k: { readonly code: string }) => k.code === "rework_refused";
/** The ways on where a file can't be made again: Download again, and Find it where it is missing. */
const waysOn = (actions: ReadonlyArray<Action>) =>
  actions.filter((a) => a.code === "download_again" || a.code === "find_it");

/** The toast for an edit that stored choices a finished file doesn't have; none for any other report. */
export const remakeToast = (r: WriteReport | undefined): Omit<Toast, "id"> | undefined => {
  const made = (r?.results ?? []).filter((q) => q.outcome !== "refused");
  const actions = made.flatMap((q) => q.actions ?? []);
  const remake = actions.filter((a) => a.code === "rework");
  if (remake.length > 0) return { key: "toast.remakeOffered", actions: remake };
  const why = made.flatMap((q) => q.skipped).filter(isRefusal);
  return why.length === 0
    ? undefined
    : { key: "toast.remakeRefused", lines: skipsOf(why.slice(0, 1)), actions: waysOn(actions) };
};

/**
 * What a download's details say of it: its Rework, where that can be sent;
 * else `refused`, why not, with the ways on, `found` the actions of its
 * result.  None while its choices ask for what its file is.
 */
export const remakeOf = (t: Task, found: ReadonlyArray<Action>) => {
  const action = t.actions.find((a) => a.code === "rework");
  if (action === undefined) return undefined;
  return action.refused === undefined
    ? { action }
    : { refused: action.refused, ways: waysOn([...found, ...t.actions]) };
};

/**
 * Whether an action takes a download or its files away, so it is shown apart
 * and the download's details close with it.  A remake, or a Retry of one,
 * isn't, though it `deletes`: the old file goes to the trash, and the
 * download has the new one.
 */
export const takesAway = (a: Action): boolean =>
  a.deletes === true && a.code !== "rework" && a.code !== "retry";
