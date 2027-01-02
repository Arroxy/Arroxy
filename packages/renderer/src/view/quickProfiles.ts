// The quick profiles: those this device keeps on the download bar beside its
// own, as the core keeps them (the device's `quickProfiles`, writes.ts), and a
// way to change them.
import { QUICK_PROFILES } from "@arroxy/contract/writes";
import { useStore } from "@/store";

/** The quick profiles now, and what keeps one on the bar or takes it off. */
export type QuickProfiles = {
  /** Their keys, in the order the person pinned them, this device's own among them where it was pinned. */
  readonly keys: ReadonlyArray<string>;
  /** The bar holds as many as it can. */
  readonly full: boolean;
  /** Keeps `key` on the bar, last, or takes it off; one more than it holds changes nothing. */
  readonly toggle: (key: string) => void;
};

/** This device's quick profiles; undefined until the core says, and from one that keeps none. */
export function useQuickProfiles(): QuickProfiles | undefined {
  const s = useStore();
  const keys = s.prefs.quickProfiles;
  if (keys === undefined) return undefined;
  const full = keys.length >= QUICK_PROFILES;
  return {
    keys,
    full,
    toggle: (key) => {
      if (keys.includes(key)) s.setPrefs({ quickProfiles: keys.filter((k) => k !== key) });
      else if (!full) s.setPrefs({ quickProfiles: [...keys, key] });
    },
  };
}

/**
 * The places of the bar's profile row: the device's own profile (`usual`)
 * first, then the pinned ones, without it where it is pinned too.  One in force that has
 * no place of its own, such as a site's or one picked in the menu, takes the
 * last one's, so no place moves as a link comes or a profile is picked.
 */
export const placesOf = (
  usual: string,
  pinned: ReadonlyArray<string>,
  now: string,
): ReadonlyArray<string> => {
  const own = [usual, ...pinned.filter((key) => key !== usual)];
  return own.includes(now) ? own : [...own.slice(0, -1), now];
};
