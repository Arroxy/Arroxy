// What a screen keeps while the window shows another one, such as a paste
// and its options while the user looks up where a value is set. It lives as
// long as the window, never in storage.
import { useState } from "react";

const kept = new Map<string, unknown>();

/** Forgets every kept value whose key starts with `prefix`, for screens mounted after. */
export const clearKept = (prefix: string) => {
  for (const k of kept.keys()) if (k.startsWith(prefix)) kept.delete(k);
};

/** What is kept under keys starting with `prefix`, as a call that puts back just that. */
export const keptNow = (prefix: string): (() => void) => {
  const was = [...kept].filter(([k]) => k.startsWith(prefix));
  return () => {
    clearKept(prefix);
    for (const [k, v] of was) kept.set(k, v);
  };
};

/** The value kept under `key`, undefined for none. */
export const keptAt = <T>(key: string): T | undefined => kept.get(key) as T | undefined;

/** `useState` whose value outlives the screen, under `key`, for this window's life. */
export function useKept<T>(key: string, init: T): readonly [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : init));
  return [
    v,
    (n: T) => {
      kept.set(key, n);
      setV(n);
    },
  ] as const;
}
