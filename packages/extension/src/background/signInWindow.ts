// The window of ours that asks for a sign-in: whose cookies it would take, or
// whether one download may use the sign-in Arroxy has, and what became of the
// person's answer.
//
// Callers can rely on:
// - **An answer is to the question that was shown:** one to a sign-in the
//   download asks about no more does nothing but show what it asks now.
// - **What the browser allowed for a question that is gone goes back.**

import type { SignInAsked, SignInWindow } from "../kinds.ts";
import { type Desk, isNo, type No } from "./desk.ts";
import type { SignIns } from "./signins.ts";
import type { View } from "./views.ts";

export const makeSignInWindow = (signIns: SignIns, desk: Desk, changed: () => void) => {
  const show = (v: View, signIn: SignInWindow) => {
    v.own = { ...v.own, signIn };
    changed();
  };
  /** Says what it would take for `site`, by the core's word. */
  const fill = async (v: View, site: string, task: string | undefined): Promise<void> => {
    const head: SignInWindow = { site, ...(task === undefined ? {} : { task }) };
    show(v, head);
    const about = await signIns.about(site);
    // Another site is asked about by now.
    if (v.own.signIn !== head) return;
    show(v, { ...head, ...about });
  };
  /** What its download asks of the person. */
  const asked = (v: View) => {
    const task = v.own.signIn?.task;
    const mark = task === undefined ? undefined : desk.row(task)?.mark;
    return mark?.is === "person" ? mark.signIn : undefined;
  };
  return {
    fill,
    /** Goes along with its download, which may ask about another site by now. */
    keepUp: (v: View): void => {
      const { signIn } = v.own;
      const site = asked(v)?.site;
      if (signIn && site !== undefined && site !== signIn.site && signIn.busy !== true)
        void fill(v, site, signIn.task);
    },
    /** The person pressed for its cookies, and the browser said `yes` or no to those of `asked`. */
    use: async (
      v: View,
      site: string,
      yes: boolean,
      asked: ReadonlyArray<string>,
    ): Promise<void> => {
      const { signIn } = v.own;
      if (signIn?.domains === undefined || signIn.site !== site)
        return yes ? signIns.unneeded(asked) : undefined;
      const { no: _, ...rest } = signIn;
      const { domains, unsure } = signIn;
      show(v, { ...rest, busy: true });
      const of = { site, domains, ...(unsure ? { unsure } : {}) };
      const no = yes ? await signIns.use(of, v.active) : { no: "not_allowed" };
      show(v, isNo(no ?? {}) ? { ...rest, ...no } : { ...rest, said: "on" });
    },
    /** The person's answer for its download: with the sign-in they were shown, or without. */
    answer: async (
      v: View,
      { site, source, account }: Pick<SignInAsked, "site" | "source" | "account">,
      may: boolean,
    ): Promise<No | undefined> => {
      const { signIn } = v.own;
      const its = asked(v);
      const isShown =
        its?.ask === "yes" && its.site === site && its.source === source && its.account === account;
      if (signIn?.task === undefined || !isShown) return { no: "stale" };
      const no = await desk.press(signIn.task, may ? "try_with_account" : "try_without_account", {
        params: { site, source, account },
        once: true,
      });
      if (no) return no;
      show(v, { ...signIn, said: may ? "with" : "without" });
      return undefined;
    },
  };
};
