// Why a write wasn't saved, where the pane it was made in may be gone by the
// time the core answers, as once the person picked another row.
import { useEffect, useRef } from "react";
import { type Toast, useStoreNow } from "@/store";
import { type At, useGo } from "./nav";
import { type Unsaved, unsavedToast } from "./refused";

/**
 * Whether the pane that called this still stands, as `stands` says at the time
 * it is asked, and `away`, which tells a refusal once it doesn't: in a toast,
 * whose Show goes `back` to where the change was made, or in `own`, a toast
 * the caller has for it.
 */
export function useAway(back: At): {
  readonly stands: () => boolean;
  readonly away: (why: Unsaved, own?: Omit<Toast, "id">) => void;
} {
  const now = useStoreNow();
  const go = useGo();
  const standing = useRef(false);
  useEffect(() => {
    standing.current = true;
    return () => void (standing.current = false);
  }, []);
  return {
    stands: () => standing.current,
    away: (why, own) => now().toast(own ?? { ...unsavedToast(why), show: () => go("queue", back) }),
  };
}
