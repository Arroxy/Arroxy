// Find on a screen of rows, such as Settings: while a query is set, a row
// whose label and hint (in the user's language) don't fit it is hidden;
// a group whose own title fits it shows all its rows; a group left with no
// row shown hides by CSS. How well a row fits is decided in render, so one
// that re-renders, mounts later or changes its words never wears a stale
// answer; whether a guess shows depends on every other row on the screen, so
// CSS decides that (index.css, `data-finding`), by the order `findIn` has.
import { type Fit, findIn } from "@arroxy/client/find";
import { createContext, type ReactNode, useContext } from "react";

/** The query, trimmed by the screen; empty when not finding. */
export const FindCtx = createContext("");
export const useFind = () => useContext(FindCtx);

const fit = (q: string, name: string, also?: string) => findIn(q, [{ name, also }], (r) => r)[0];

/**
 * What a row with this label and hint wears while finding: hidden where the
 * query doesn't fit it, marked where it fits only as a guess. A label that
 * isn't text is never hidden.
 */
export function useFound(
  label: ReactNode,
  hint?: ReactNode,
): { readonly hidden: boolean; readonly "data-guessed"?: Fit["guessed"] } {
  const q = useFind();
  if (q === "" || typeof label !== "string") return { hidden: false };
  const found = fit(q, label, typeof hint === "string" ? hint : undefined);
  return { hidden: found === undefined, "data-guessed": found?.guessed };
}

/** Gives a group's rows no query when its own title fits it, so all of them show. */
export function FindScope({ title, children }: { title: string; children: ReactNode }) {
  const q = useFind();
  const found = q === "" ? undefined : fit(q, title);
  return found !== undefined && found.guessed === undefined ? (
    <FindCtx.Provider value="">{children}</FindCtx.Provider>
  ) : (
    children
  );
}

/** A group's class while finding: hidden when none of its rows (`data-found`) shows. */
export const hideWhenEmpty = "find-group [&:not(:has([data-found]:not([hidden])))]:hidden";

/** The first row a screen's find shows, guesses only where nothing fits without one. */
export const firstFound = (body: HTMLElement | null) =>
  [...(body?.querySelectorAll<HTMLElement>("[data-found]:not([hidden])") ?? [])].find((r) =>
    r.checkVisibility(),
  );
