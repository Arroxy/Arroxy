// What a side pane that holds a question is called, and says under its title
// (the details' header): a list's chooser names its list, a pasted
// video's names the download.
import type { Task } from "@/store";
import { questionOf } from "@/view/task";

/** The first prompt that asks which entries of a list, when the question has one to pick from. */
export const entriesOf = (t: Task) => {
  const prompt = questionOf(t)?.prompts.find((p) => p._tag === "entries");
  return prompt?._tag === "entries" ? prompt : undefined;
};

/** The kind the pane's list is called by: a Mix by its own name, whatever kind its site gives it. */
export const listKindOf = (t: Task) =>
  entriesOf(t)?.list.changes ? "mix" : (t.summary?.list?.kind ?? "playlist");

/**
 * Whether the question is about one video chosen from a link that names it and its list: its row
 * still reads as the list, which it can be switched back to, but what is offered, or being looked
 * up, is the video.
 */
export const isOneOfList = (t: Task) => {
  const q = questionOf(t);
  if (q === undefined || t.summary?.list === undefined) return false;
  if (q.offer !== undefined) return q.offer.entries === undefined;
  // `named`: the link names a video of its own.
  return q.pending === true && t.summary.named !== undefined && t.choicesReach !== "entries";
};

/** The pane's name as a screen reader hears it, where it isn't the details': its i18n key and values. */
export const paneName = (
  t: Task | undefined,
): { readonly key: string; readonly values: { readonly kind: string } } | undefined => {
  if (!t) return undefined;
  const q = questionOf(t);
  if (!q) return undefined;
  if (entriesOf(t) || (t.summary?.list !== undefined && !isOneOfList(t)))
    return { key: "chooser.paneOfList", values: { kind: listKindOf(t) } };
  return t.quietLookUp ? { key: "chooser.paneOfVideo", values: { kind: "" } } : undefined;
};
