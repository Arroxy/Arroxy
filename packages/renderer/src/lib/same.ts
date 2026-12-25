import { useMemo, useRef } from "react";

/**
 * `functions`, each the same function at every render, which runs what was
 * given last: what is handed them, such as a memoized row, isn't drawn again
 * because its screen was.  For what runs on a press, never while drawing.
 */
export const useSame = <T extends { readonly [name: string]: (...a: never[]) => unknown }>(
  functions: T,
): T => {
  const last = useRef(functions);
  last.current = functions;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(last.current).map((k) => [k, (...a: never[]) => last.current[k]!(...a)]),
      ) as T,
    [],
  );
};
