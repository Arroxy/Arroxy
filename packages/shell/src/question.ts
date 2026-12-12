// The question the app asks when it can't have its core: a start that
// failed, a core that doesn't answer, or one that died.  Its native dialog
// asks it, and the window's startup screen (preload.cjs `app`) offers the
// same answers while it is open and answers it, which closes the dialog:
// the window never acts beside it.  Each asking is numbered, so an answer
// never counts for a question after the one it was given to.  The first
// answer given counts; a Restart while a Force stop runs waits for its
// end, so it never meets a core still dying.  A Force stop that can't end
// the core asks the question again, saying why.
//
// A Force stop that failed for a reason it can't get past (the lock
// unreadable, no discovery file, a PID that is no longer the daemon) asks
// again with Quit first.  A Restart or Force stop with no question open is
// a click that came late, and does nothing: a core that hangs while a
// session is open ends that session, and the app then asks.
//
// Force stop runs once however many ask for it: the dialog's and the
// window's at once share the one kill and its result.

import type { AppAnswer, AppQuestion, AppResult, NotKilled } from "@arroxy/client/bridge";
import type { ForceStopped } from "@arroxy/client/node/connect";
import { notKilledText } from "@arroxy/client/text";
import { say, translate } from "./say.ts";

const label = (a: AppAnswer) =>
  say(
    a === "restart"
      ? "question.restart"
      : a === "force_stop"
        ? "question.forceStop"
        : "question.quit",
  );
const restarting = { _tag: "restarting" } as const;
const restartOr = (r: ForceStopped) => (r._tag === "not_killed" ? r : ("restart" as const));
// The answers asked again after `why`: Quit first where Force stop can't get past it.
const after = (answers: ReadonlyArray<AppAnswer>, why: NotKilled | undefined) =>
  why === undefined || why.reason === "kill_refused" || why.reason === "still_held"
    ? answers
    : (["quit", ...answers.filter((a) => a !== "quit")] as const);

/**
 * A dialog's box asked again after `why`: the sentence the window shows for
 * it first, then what the box said before.
 */
export const explained = <B extends { readonly message: string; readonly detail?: string }>(
  box: B,
  why: NotKilled,
): B => ({
  ...box,
  detail: `${notKilledText(translate(), why)}${box.detail === undefined ? "" : `\n\n${box.detail}`}`,
});

/**
 * `show` asks the native dialog with these buttons and answers the index
 * of the one clicked, or `cancel` when the user dismisses it or `signal`
 * closes it; `explain` is the box asked again after a Force stop that
 * couldn't end the core, saying why.  `forceStop` ends the hung core of
 * the app's data folder.  `changed` hears each question open and close.
 */
export const questions = <Box>(deps: {
  readonly show: (
    box: Box,
    buttons: ReadonlyArray<string>,
    cancel: number,
    signal: AbortSignal,
  ) => Promise<number>;
  readonly explain: (box: Box, why: NotKilled) => Box;
  readonly forceStop: () => Promise<ForceStopped>;
  readonly changed: (q: AppQuestion | undefined) => void;
}) => {
  let sessionOpen = false;
  let numbered = 0;
  // The question being asked, and how the window answers it.
  let asking:
    | { readonly q: AppQuestion; readonly answer: (a: "restart" | "quit" | NotKilled) => void }
    | undefined;
  // The Force stop under way.
  let killing: Promise<ForceStopped> | undefined;
  const kill = () => {
    if (killing !== undefined) return killing;
    const k = deps.forceStop();
    killing = k;
    const clear = () => {
      if (killing === k) killing = undefined;
    };
    k.then(clear, clear);
    return k;
  };

  // One asking: Restart, Quit, or why a Force stop couldn't end the core.
  const once = async (
    box: Box,
    asked: ReadonlyArray<AppAnswer>,
    why: NotKilled | undefined,
  ): Promise<"restart" | "quit" | NotKilled> => {
    const closed = new AbortController();
    const answers = after(asked, why);
    const q: AppQuestion =
      why === undefined ? { id: ++numbered, answers } : { id: ++numbered, answers, notKilled: why };
    const fromWindow = new Promise<"restart" | "quit" | NotKilled>((settle) => {
      asking = {
        q,
        answer: (a) => {
          settle(a);
          closed.abort();
        },
      };
    });
    deps.changed(q);
    try {
      const picked = await Promise.race([
        fromWindow,
        deps
          .show(
            why === undefined ? box : deps.explain(box, why),
            answers.map(label),
            answers.indexOf("quit"),
            closed.signal,
          )
          .then((i) => answers[i] ?? "quit"),
      ]);
      if (picked !== "force_stop") return picked;
      const k = kill();
      const r = await Promise.race([k, fromWindow]);
      return r === "quit" ? r : restartOr(await k);
    } finally {
      asking = undefined;
      deps.changed(undefined);
    }
  };

  // The question a window's verb answers: `id`, or the one open now.
  const answering = (id: number | undefined) =>
    asking !== undefined && (id === undefined || asking.q.id === id) ? asking : undefined;

  return {
    /** A session with the core opened: no earlier answer counts any more. */
    opened: () => {
      sessionOpen = true;
    },
    /** The session closed. */
    closed: () => {
      sessionOpen = false;
    },
    /** The question open now, if any. */
    open: (): AppQuestion | undefined => asking?.q,
    /**
     * The user's answer to `box`, offering `answers`, one of them Quit; the
     * window may also Restart or Quit.  Force stop, from either, has
     * already run: its success is answered as Restart, and its failure
     * asks again, saying why, until the user restarts or quits.
     */
    ask: async (box: Box, answers: ReadonlyArray<AppAnswer>): Promise<"restart" | "quit"> => {
      let r = await once(box, answers, undefined);
      while (typeof r !== "string") r = await once(box, answers, r);
      return r;
    },
    /**
     * The window's Restart, of question `id`, or of the one open now; one
     * no longer open is a click that came late, and does nothing.
     */
    restart: (id?: number): AppResult => {
      const a = answering(id);
      if (a === undefined) return sessionOpen ? { _tag: "running" } : restarting;
      if (killing === undefined) a.answer("restart");
      else
        killing.then(
          (r) => asking === a && a.answer(restartOr(r)),
          () => {},
        );
      return restarting;
    },
    /**
     * The window's Force stop, of question `id`, or of the one open now:
     * once no core holds the folder, it answers the question with Restart,
     * unless the user answered it meanwhile; a kill that failed answers it
     * with why.  With none open, it does nothing, as Restart.
     */
    forceStop: async (id?: number): Promise<AppResult> => {
      const a = answering(id);
      if (a === undefined) return sessionOpen ? { _tag: "running" } : restarting;
      const r = await kill();
      if (asking === a) a.answer(restartOr(r));
      return r._tag === "not_killed" ? r : restarting;
    },
    /**
     * The window's Quit, as the answer to the question open now, whichever
     * it was given for, since Quit means the same in each; false with none
     * open, for the app's own Quit.
     */
    quit: () => {
      if (asking === undefined) return false;
      asking.answer("quit");
      return true;
    },
  };
};
