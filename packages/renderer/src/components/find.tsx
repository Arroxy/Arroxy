// Find on a screen of rows, such as Settings: while a query is set, a row
// whose label and hint (in the user's language) don't hold it is hidden;
// a group whose own title holds it shows all its rows; a group left with no
// row shown hides by CSS. Everything is decided in render, so a row that
// re-renders, mounts later or changes its words never shows a stale answer.
import { createContext, type ReactNode, useContext } from "react";

/** The query, trimmed and lower-cased by the screen; empty when not finding. */
export const FindCtx = createContext("");
export const useFind = () => useContext(FindCtx);

const holds = (q: string, ...texts: ReadonlyArray<ReactNode>) =>
  texts.some((t) => typeof t === "string" && t.toLocaleLowerCase().includes(q));

/** Whether a row with this label and hint is hidden by the query. A label that isn't text is never hidden. */
export function useHidden(label: ReactNode, hint?: ReactNode): boolean {
  const q = useFind();
  return q !== "" && typeof label === "string" && !holds(q, label, hint);
}

/** Gives a group's rows no query when its own title holds it, so all of them show. */
export function FindScope({ title, children }: { title: string; children: ReactNode }) {
  const q = useFind();
  return q !== "" && holds(q, title) ? (
    <FindCtx.Provider value="">{children}</FindCtx.Provider>
  ) : (
    children
  );
}

/** A group's class while finding: hidden when none of its rows (`data-found`) shows. */
export const hideWhenEmpty = "[&:not(:has([data-found]:not([hidden])))]:hidden";
