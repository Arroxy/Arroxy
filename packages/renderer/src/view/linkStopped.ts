// A download whose link stopped working, as its record says it: the wait for a
// new link, and the action that takes one.
import type { Action, Task } from "@/store";
import { waitOf } from "./task";

/** The hold of a download that waits for a new link (contract hold `link_stopped`), and its actions. */
export type LinkStopped = {
  readonly hold: { readonly code: string; readonly message: string; readonly params?: unknown };
  readonly takes: Action | undefined;
  /** Offered where the last link's site can't continue the file, or its own link's file changed. */
  readonly startOver?: Action | undefined;
};
const newLinkIn = (actions: ReadonlyArray<Action>) => actions.find((a) => a.code === "new_link");
/** Whether a look-up found its file, so there is something kept to speak of. */
const found = (t: Task): boolean => t.summary?.sort !== undefined;
/** `t`'s wait for a new link; none while it waits for none, or while it is paused. */
export const linkStoppedOf = (t: Task): LinkStopped | undefined => {
  const w = waitOf(t);
  return w?._tag === "held" && w.hold.code === "link_stopped"
    ? {
        hold: w.hold,
        takes: newLinkIn(w.hold.actions),
        startOver: w.hold.actions.find((a) => a.code === "start_over"),
      }
    : undefined;
};
/**
 * What the details' card says of it: that wait, or one paused in it, whose
 * record offers the new link itself.
 */
export const stoppedCardOf = (t: Task): LinkStopped | undefined => {
  const takes = waitOf(t)?._tag === "paused" && found(t) ? newLinkIn(t.actions) : undefined;
  return linkStoppedOf(t) ?? (takes && { hold: { code: "link_stopped", message: "" }, takes });
};
/**
 * The way to give another link where `t` waits on what the last one given
 * asks for, such as a sign-in, whose card says so, or on that link's site,
 * which doesn't answer; or where no link given led to its file yet, while it is
 * paused or once it failed.
 */
export const anotherLinkOf = (t: Task): LinkStopped | undefined => {
  const tag = waitOf(t)?._tag;
  const takes =
    tag === "held" || (!found(t) && (tag === "paused" || t.state._tag === "failed"))
      ? newLinkIn(t.actions)
      : undefined;
  return takes && { hold: { code: "link_stopped", message: "" }, takes };
};
/**
 * The way to give another link where the site refused `t`'s own at its first
 * look-up, whose hold offers it before a sign-in.
 */
export const refusedLinkOf = (t: Task): LinkStopped | undefined => {
  const w = waitOf(t);
  const takes =
    w?._tag === "held" && w.hold.code !== "link_stopped" ? newLinkIn(w.hold.actions) : undefined;
  return takes && { hold: { code: "link_stopped", message: "" }, takes };
};
