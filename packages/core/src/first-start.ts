// First start: which steps a device's window walks a user through, and
// which of the core's own choices it asks within them.  The core decides, so
// every client lists the same steps (CONTRIBUTING.md, "Every product rule
// lives in the core"); a window only draws them.

import type { FirstStartAsk, FirstStartStep } from "@arroxy/contract/codes";

type Step = typeof FirstStartStep.strict.Type;
type Ask = typeof FirstStartAsk.strict.Type;
export interface FirstStart {
  readonly steps: ReadonlyArray<Step>;
  readonly asks: ReadonlyArray<Ask>;
}

/** What the core knows that the list depends on. */
export interface FirstStartFacts {
  /** The core's own first start is open: no device has finished one yet. */
  readonly coreOpen: boolean;
  /** The import's question: open, answered or never asked. */
  readonly importState: "not_asked" | "asking" | "answered";
  /** The answer brought something over, so the user keeps what came. */
  readonly brought: boolean;
  /** The import's groups the user left unticked, which no longer carry old values. */
  readonly unticked: ReadonlyArray<string>;
  /** The usage reports question waits for an answer (not the notice). */
  readonly reportsAsk: boolean;
  /** Why starting at login can't work here and no user can lift it; none where it can. */
  readonly loginLeftOut: boolean;
}

/**
 * The steps of a device's first start, in order, and the core's asks.
 * The device's own steps are always there; the core's only while its first
 * start is open.  An open import is the only step until it is answered,
 * since its answer decides the rest.  After Bring over, the user sees only
 * what the earlier Arroxy didn't have, plus the steps for any group left
 * unticked; Start fresh walks the whole list.
 */
export const firstStart = (f: FirstStartFacts): FirstStart => {
  const login: ReadonlyArray<Ask> = f.coreOpen && !f.loginLeftOut ? ["login"] : [];
  if (!f.coreOpen) return { steps: ["welcome", "downloads", "background"], asks: [] };
  if (f.importState === "asking") return { steps: ["import"], asks: [] };
  const privacy: ReadonlyArray<Step> = f.reportsAsk ? ["privacy"] : [];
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
      ],
      asks: [...(downloads ? (["folder"] as const) : []), ...login],
    };
  }
  return {
    steps: ["welcome", "downloads", "background", ...privacy],
    asks: ["folder", ...login],
  };
};
