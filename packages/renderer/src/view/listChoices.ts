// What this window keeps for each list on this device, such as the speed its
// lessons play at, or for each file by a key of its own: of those it was last
// set for, so it doesn't grow.
import { shared } from "@/lib/shared";
import { keyOf } from "./itemKey";

/** How many lists one choice is kept for. */
const MOST = 200;
type List = { readonly site: string; readonly id: string };

/** A choice kept under `name`; one that `is` doesn't know counts as never made. */
export const listChoice = <T>(name: string, is: (v: unknown) => v is T) => {
  const kept = shared<ReadonlyMap<string, T>>(
    (() => {
      try {
        const was = JSON.parse(localStorage.getItem(name) ?? "[]") as unknown;
        return new Map(
          Array.isArray(was)
            ? was.filter((v): v is [string, T] => Array.isArray(v) && is(v[1]))
            : [],
        );
      } catch {
        return new Map();
      }
    })(),
  );
  return {
    of: (list: List): T | undefined => kept.get().get(keyOf(list)),
    use: (list: List): T | undefined => kept.use().get(keyOf(list)),
    /** None: as if it was never made. */
    keep: (list: List, to: T | undefined): void => {
      const key = keyOf(list);
      const rest = [...kept.get()].filter(([k]) => k !== key);
      kept.set(new Map([...rest, ...(to === undefined ? [] : [[key, to] as const])].slice(-MOST)));
      try {
        localStorage.setItem(name, JSON.stringify([...kept.get()]));
      } catch {
        // For this window alone.
      }
    },
  };
};
