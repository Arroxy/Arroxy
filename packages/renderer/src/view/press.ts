import { useRef, useState } from "react";
import type { Unsaved } from "./refused";

/**
 * A control that shows a press at once, before the core's record says so,
 * so a quick press back is a press too, over the one before it. `held` is
 * the value the record gives and `revision` the record's; `write` saves a
 * press over whatever the record holds by then, and settles with why it
 * wasn't saved. Until the core refuses the last press, or has saved it and
 * the record has moved on from the one it was made on, `shown` is that
 * press; `press` settles with why the core didn't save it, or undefined, as
 * it also does for a press another came after.
 */
export function usePress<T>(
  held: T,
  revision: string | undefined,
  write: (v: T) => Promise<Unsaved | undefined>,
): { readonly shown: T; readonly press: (v: T) => Promise<Unsaved | undefined> } {
  const [asked, setAsked] = useState<{
    readonly v: T;
    readonly on: string | undefined;
    readonly saved?: true;
  }>();
  const last = useRef<object>(undefined);
  return {
    shown: asked === undefined || (asked.saved && revision !== asked.on) ? held : asked.v,
    press: async (v) => {
      const made = { v, on: revision };
      last.current = made;
      setAsked(made);
      const no = await write(v);
      if (last.current !== made) return undefined;
      setAsked(no === undefined ? { ...made, saved: true } : undefined);
      return no;
    },
  };
}
