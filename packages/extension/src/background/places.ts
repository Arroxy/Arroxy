// What Arroxy knows this browser's containers and profiles by: a random name
// that says nothing of the browser or the person, so Arroxy can tell a download
// added where a sign-in is from one added anywhere else.
//
// Callers can rely on:
// - **Another browser, profile or container never has the same one,** but where
//   its files were copied, until Arroxy has heard both (`says`; signins.ts); and a
//   private window has none: a press there names the browser alone (`here`).
// - **It names none where it can't be sure:** Firefox tells a tab's container
//   only while the extension may read cookies, and without its memory
//   (`storage.session`) a browser can't say that it is the one from before.

import { type Browser, isChromium, type Tab } from "../browser.ts";
import type { Whose } from "./session.ts";

/** What a call that names a place says of this browser (the contract's `ExtensionSpeaks`). */
export interface Says {
  readonly life?: string;
  readonly order: number;
}
/** What Chrome's family calls the cookies of a profile's ordinary windows. */
const ORDINARY = "0";

export const makePlaces = (b: Pick<Browser, "runtime" | "storage" | "tabs">) => {
  const { local, session } = b.storage;
  /** The name it goes by; none where that couldn't be read. */
  let name: string | undefined;
  let isSaved = false;
  const read = local.get("install").then(
    ({ install }) => {
      isSaved = typeof install === "string";
      name = isSaved ? String(install) : crypto.randomUUID();
    },
    () => {},
  );
  /** This life of the browser's memory: it outlasts the background, never the browser, and never reaches the disk. */
  const living = (async () => {
    const look = () => session.get("life");
    // Once more: without it all that Arroxy has from here is forgotten.
    const { life: kept } = await look().catch(look);
    if (typeof kept === "string") return kept;
    const made = crypto.randomUUID();
    await session.set({ life: made });
    return made;
  })();
  const life = living.catch(() => undefined);
  let order = 0;
  const counted = local.get("order").then(
    (kept) => void (order = Number(kept["order"]) || 0),
    () => {},
  );
  const says = async (): Promise<Says> => {
    await counted;
    // Above all it said before, though the clock was set back since.
    order = Math.max(order + 1, Date.now());
    const its = order;
    await local.set({ order: its }).catch(() => {});
    const now = await life;
    return { ...(now === undefined ? {} : { life: now }), order: its };
  };
  /** The browser's name for the cookies the pages of an ordinary window's tab have. */
  const storeOf = (t: Tab): string | undefined => (isChromium(b) ? ORDINARY : t.cookieStoreId);
  /** The place of a cookie store; none while the browser can't keep the name. */
  const named = async (store: string): Promise<string | undefined> => {
    await read;
    const its = name;
    if (!isSaved && its !== undefined) {
      const isKept = await local.set({ install: its }).then(
        () => true,
        () => false,
      );
      if (its === name) isSaved = isKept;
    }
    return isSaved ? `${name}.${store}` : undefined;
  };
  /** `store`'s place, with what a call that names one says beside it; none where the name can't be kept. */
  const saying = async (
    store: string,
  ): Promise<({ readonly place: string } & Says) | undefined> => {
    const place = await named(store);
    return place === undefined ? undefined : { place, ...(await says()) };
  };
  return {
    storeOf,
    named,
    /** What each call that names a place says beside it, made anew for each. */
    says,
    /** Whether the browser can tell that it is the one from before its background's last start; what Arroxy is told of without that, it forgets. */
    isSure: life.then((l) => l !== undefined),
    /**
     * Has every place go by a new name from now on, since another browser goes by
     * that of `place`, as one whose profile was copied does, and calls `then` in the
     * same moment; neither where that is its name no more.
     */
    renew: async (place: string, then: () => void): Promise<void> => {
      await read;
      if (place.split(".")[0] !== name) return;
      name = crypto.randomUUID();
      isSaved = false;
      // Nothing was said by this name yet, and the clock may be right again.
      order = 0;
      then();
      await named("");
    },
    /** The place that what is done in a tab is from, with what is said beside it. */
    of: async (
      whose: Whose,
      tab: number | undefined,
    ): Promise<({ readonly place: string } & Says) | undefined> => {
      if (whose !== undefined || tab === undefined || (await life) === undefined) return undefined;
      const t = await b.tabs.get(tab).catch(() => undefined);
      const store = t && storeOf(t);
      return store === undefined ? undefined : saying(store);
    },
    /**
     * This browser, by no container of its own.  Said also where it can't tell that
     * it is the one from before: Arroxy then forgets what it has from here, and a
     * download asks rather than go out with that.
     */
    here: () => saying(""),
  };
};
export type Places = ReturnType<typeof makePlaces>;
