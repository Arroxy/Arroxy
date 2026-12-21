// Explore's two views of a page, the Arroxy view and the site's original,
// and the little the window keeps about them.

/** Which view the person chose: the choice stands for every address that has an Arroxy view. */
export type ViewChoice = "arroxy" | "original";

const choiceKey = "arroxy.explore.view";

/** The view this window last chose; Arroxy's until one is. */
export const storedView = (): ViewChoice => {
  try {
    return localStorage.getItem(choiceKey) === "original" ? "original" : "arroxy";
  } catch {
    return "arroxy";
  }
};

/** Keeps the choice for this window's next start. */
export const keepView = (v: ViewChoice) => {
  try {
    localStorage.setItem(choiceKey, v);
  } catch {
    /* the choice stands for this window only */
  }
};

/**
 * Whether a row opens as the Arroxy view's own page at once, as a channel or
 * a playlist does; a video opens where the core says it has a view of it,
 * the Watch screen, else in the Original.
 */
export const opensHere = (kind: string): boolean => kind === "channel" || kind === "playlist";

/** The actions that download a row's link, best first: one item, a list, anything. */
export const downloadCodes = ["download_item", "download_list", "download"] as const;

/** Where the Arroxy view is: Following, or the page at an address. */
export type Place = { readonly following: true } | { readonly address: string };

/**
 * The places the Arroxy view has shown, as a browser keeps its addresses, so
 * Back and Forward move over them; each place is read again as it shows,
 * and nothing is asked of the shell's page. At most `most` places are kept,
 * the oldest dropped. `active`: the view is what shows; it isn't while the person is on a page
 * that has no Arroxy view.
 */
export type History = {
  readonly stack: ReadonlyArray<Place>;
  readonly at: number;
  readonly active: boolean;
};

export const noHistory: History = { stack: [], at: -1, active: false };

export const placeOf = (h: History): Place | undefined => h.stack[h.at];

const same = (a: Place | undefined, b: Place) =>
  a !== undefined &&
  ("following" in a ? "following" in b : "address" in b && a.address === b.address);

/** How many places the view keeps. */
export const most = 100;

/** The view shows `p`: after the place it was at, whatever lay forward of that gone. The same place again adds nothing. */
export const visit = (h: History, p: Place): History => {
  if (same(placeOf(h), p)) return { ...h, active: true };
  const stack = [...h.stack.slice(0, h.at + 1), p].slice(-most);
  return { stack, at: stack.length - 1, active: true };
};

export const canBack = (h: History) => h.active && h.at > 0;
export const canForward = (h: History) => h.active && h.at < h.stack.length - 1;

export const back = (h: History): History => (canBack(h) ? { ...h, at: h.at - 1 } : h);
export const forward = (h: History): History => (canForward(h) ? { ...h, at: h.at + 1 } : h);

/** The page being shown is one the Arroxy view has none of: its places stay for when it shows again. */
export const park = (h: History): History => (h.active ? { ...h, active: false } : h);

/**
 * The followed channels, the one that put a video up most recently first;
 * those the core gives no time for come last, in the order given.
 */
export const byNewestUpload = <T extends { readonly newestUpload?: string | undefined }>(
  items: ReadonlyArray<T>,
): Array<T> =>
  items.toSorted((a, b) =>
    a.newestUpload === undefined || b.newestUpload === undefined
      ? Number(a.newestUpload === undefined) - Number(b.newestUpload === undefined)
      : Date.parse(b.newestUpload) - Date.parse(a.newestUpload),
  );
