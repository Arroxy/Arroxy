// Find on a screen of rows, such as Settings: while a query is set, a row
// whose words (its label and hint, the values it offers and other words for
// it, in the user's language) don't fit it is hidden;
// a group whose own title fits it shows all its rows; a group left with no
// row shown hides by CSS. How well a row fits is decided in render, so one
// that re-renders, mounts later or changes its words never wears a stale
// answer; whether a guess shows depends on every other row on the screen, so
// CSS decides that (index.css, `data-finding`), by the order `findIn` has.
import { type Fit, fitsAlone } from "@arroxy/client/find";
import { createContext, type ReactNode, useContext } from "react";

/** The query, trimmed by the screen; empty when not finding. */
export const FindCtx = createContext("");
export const useFind = () => useContext(FindCtx);

// The titles a row stands under, which finds it with a word of its own: "download folder".
const TitlesCtx = createContext("");
/** The titles over what is drawn here, outermost first. */
export const useTitles = () => useContext(TitlesCtx);
// Inside a group whose title fits: what is looked for, and how well the title fits it.
const WholeCtx = createContext<{ readonly q: string; readonly score: number } | undefined>(
  undefined,
);
/** Inside a group shown whole for its title: what is looked for, and how well the title fits it, which each of its rows adds to its own. */
export const useWhole = () => useContext(WholeCtx);
/** Whether a search is on, inside a group it shows whole too, whose rows get no query. */
export const useSearching = () => {
  const whole = useWhole();
  return useFind() !== "" || whole !== undefined;
};
// What a word scores that is one of a title's, or starts one; a part of one ("own" in Downloads) scores less.
const STARTS = 8;
/** How well this title fits what is looked for, where that names it, so all under it shows; undefined where it doesn't. */
export const useTitleFits = (title: string) => {
  const q = useFind();
  const found = q === "" ? undefined : fitsAlone(q, { name: "", section: title });
  return found !== undefined &&
    found.guessed === undefined &&
    found.score >= STARTS * q.split(/\s+/).length
    ? found.score
    : undefined;
};

/** What finds a row beside its label. */
export type FoundBy = {
  readonly hint?: ReactNode;
  /** The values it offers, in the user's words. */
  readonly values?: ReadonlyArray<string> | undefined;
  /** Words people type for it that nothing it shows holds. */
  readonly also?: string | undefined;
};

/**
 * What a row wears while finding: hidden where the query doesn't fit it,
 * marked where it fits only as a guess, and how well it fits (`scoreOf`). A
 * label that isn't text is never hidden.
 */
export function useFound(
  label: ReactNode,
  { hint, values, also }: FoundBy = {},
): {
  readonly hidden: boolean;
  readonly "data-guessed"?: Fit["guessed"];
  readonly "data-score"?: number | undefined;
} {
  const q = useFind();
  const whole = useContext(WholeCtx);
  const section = useTitles();
  if ((q === "" && whole === undefined) || typeof label !== "string") return { hidden: false };
  const found = fitsAlone(q || (whole?.q ?? ""), {
    name: label,
    values,
    section,
    also: [typeof hint === "string" ? hint : "", also ?? ""].join(" "),
  });
  const own = found?.guessed === undefined ? (found?.score ?? 0) : 0;
  if (whole !== undefined) return { hidden: false, "data-score": whole.score + own };
  return {
    hidden: found === undefined,
    "data-guessed": found?.guessed,
    "data-score": found?.score,
  };
}

/** Gives a group's rows no query when its own title fits it, so all of them show. */
export function FindScope({ title, children }: { title: string; children: ReactNode }) {
  const q = useFind();
  const score = useTitleFits(title);
  const titles = `${useTitles()} ${title}`;
  return (
    <TitlesCtx.Provider value={titles}>
      {score === undefined ? (
        children
      ) : (
        <WholeCtx.Provider value={{ q, score }}>
          <FindCtx.Provider value="">{children}</FindCtx.Provider>
        </WholeCtx.Provider>
      )}
    </TitlesCtx.Provider>
  );
}

/** A group's class while finding: hidden when none of its rows (`data-found`) shows. */
export const hideWhenEmpty = "find-group [&:not(:has([data-found]:not([hidden])))]:hidden";

/** The rows a screen's find shows, guesses only where nothing fits without one. */
export const foundRows = (body: HTMLElement | null): ReadonlyArray<HTMLElement> =>
  [...(body?.querySelectorAll<HTMLElement>("[data-found]:not([hidden])") ?? [])].filter((r) =>
    r.checkVisibility(),
  );

// Under any row that needs no guess, whatever each scores, and one that fits in part under a slip.
const guessing = { slip: -1_000, part: -2_000 };
/** How well a found row fits what is looked for: a guess, which shows only where nothing fits without one, less than any that does. */
export const scoreOf = (row: HTMLElement) =>
  Number(row.dataset["score"] ?? 0) +
  (guessing[row.dataset["guessed"] as NonNullable<Fit["guessed"]>] ?? 0);
