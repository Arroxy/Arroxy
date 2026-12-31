// First start: the core's own questions, which every client sees and
// answers, and which steps a device's window walks a user through, with
// which of those questions it asks within them.  The core decides, so every
// client lists the same (CONTRIBUTING.md, "Every product rule lives in the
// core"); a window only draws them.

import type { FirstStartAsk, FirstStartStep } from "@arroxy/contract/codes";

type Step = typeof FirstStartStep.strict.Type;
type Ask = typeof FirstStartAsk.strict.Type;
export interface FirstStart {
  readonly steps: ReadonlyArray<Step>;
  readonly asks: ReadonlyArray<Ask>;
}

/** One of the core's own first-start questions. */
export type CoreQuestion = "import" | Ask;

/**
 * The queue's notice that asks each question Settings keeps, by its id and
 * code, which Keep sorted by kind dismisses; the import's is What's new's.
 */
export const questionNotice = {
  folder: "download_folder_unanswered",
  login: "start_at_login_unanswered",
} as const;

/** What the core knows that the questions and steps depend on. */
export interface FirstStartFacts {
  /** No device has finished its first start yet. */
  readonly coreOpen: boolean;
  /** The import's question: open, answered or never asked. */
  readonly importState: "not_asked" | "asking" | "answered";
  /** The answer brought something over, so the user keeps what came. */
  readonly brought: boolean;
  /** The import's groups the user left unticked, which no longer carry old values. */
  readonly unticked: ReadonlyArray<string>;
  /** The usage reports question waits for an answer (not the notice). */
  readonly reportsAsk: boolean;
  /** Nobody has read what Arroxy is for yet (terms.ts). */
  readonly termsAsk: boolean;
  /** No login can start Arroxy here in a way the user can change, or none can be known. */
  readonly loginLeftOut: boolean;
  /** When a client first answered each question the core keeps no setting for; none while it stands. */
  readonly answered: { readonly folder?: number; readonly login?: number };
}

/**
 * The core's own questions that stood at `at` (now, by default), in the
 * order a client asks them: each stands until a client answers it, and all
 * end once a device finishes its first start.  An open import is the only
 * one, since its answer may settle the rest.  Then where downloads go,
 * unless answered or the import brought the downloads group, and whether a
 * login starts Arroxy, where one can, unless answered.  Usage reports are
 * asked apart (consent.ts): their question can come again long after first
 * start, so it is never one of these.
 */
export const coreQuestions = (
  f: FirstStartFacts,
  at = Number.POSITIVE_INFINITY,
): ReadonlyArray<CoreQuestion> => {
  if (!f.coreOpen) return [];
  if (f.importState === "asking") return ["import"];
  const answeredBy = (t: number | undefined) => t !== undefined && t < at;
  const folderBrought =
    f.importState === "answered" && f.brought && !f.unticked.includes("downloads");
  return [
    ...(folderBrought || answeredBy(f.answered.folder) ? [] : (["folder"] as const)),
    ...(f.loginLeftOut || answeredBy(f.answered.login) ? [] : (["login"] as const)),
  ];
};

/**
 * The steps of a device's first start, in order, and the core's questions
 * asked within them, for a window whose first start opened at `opened`.
 * The device's own steps are always there; the core's part only while no
 * device has finished.  It asks the questions that stood when it opened, so
 * an answer given in this window, or by another client meanwhile, never
 * takes a step from under the person.  An open import is the only step
 * until it is answered, since its answer decides the rest.  After Bring
 * over, the user sees only what the earlier Arroxy didn't have, plus the
 * steps for any group left unticked; Start fresh walks the whole list.
 * The usage reports step stands while that question waits, and so does the last,
 * what Arroxy is for, whichever device asks.
 */
export const firstStart = (f: FirstStartFacts, opened: number): FirstStart => {
  const privacy: ReadonlyArray<Step> = f.reportsAsk ? ["privacy"] : [];
  const terms: ReadonlyArray<Step> = f.termsAsk ? ["terms"] : [];
  const own: ReadonlyArray<Step> = ["welcome", "downloads", "background", ...privacy, ...terms];
  if (!f.coreOpen) return { steps: own, asks: [] };
  if (f.importState === "asking") return { steps: ["import"], asks: [] };
  const asks = coreQuestions(f, opened).filter((q): q is Ask => q !== "import");
  if (f.importState === "answered" && f.brought) {
    const welcome = f.unticked.includes("preferences");
    const downloads = f.unticked.includes("downloads");
    return {
      steps: [
        "news",
        ...(welcome ? (["welcome"] as const) : []),
        ...(downloads ? (["downloads"] as const) : []),
        // While you work holds notifications and starting at login, which
        // the preferences group never carried, as news says.
        ...(welcome ? (["background"] as const) : []),
        ...privacy,
        ...terms,
      ],
      asks,
    };
  }
  return { steps: own, asks };
};
