import { type ElectronBlocker, Request } from "@ghostery/adblocker-electron";

// What the blocker keeps a general rule under: the class or ID its selector
// starts with, up to what the blocker takes for its end, or a link's address.
const named = /^[.#]([^ .:[]+)/;
const linked = /href[*^]?="([^"]+)"/;

/**
 * The style sheet that hides the boxes blocked ads leave on a page, by the
 * lists' own rules: for its address, "" where they have none. The blocker
 * hands out its general rules only for the classes, IDs and links a page has,
 * which its own script in the page would read; Explore runs no script in a
 * page, so it is asked for all the rules name, and still leaves out those the
 * lists except on that site. Reads every rule once, here.
 */
export const adBoxes = (blocker: ElectronBlocker): ((url: string) => string) => {
  const classes = new Set<string>();
  const ids = new Set<string>();
  const hrefs = new Set<string>();
  for (const f of blocker.getFilters().cosmeticFilters) {
    const [kept, by] = f.isClassSelector()
      ? [classes, named]
      : f.isIdSelector()
        ? [ids, named]
        : f.isHrefSelector()
          ? [hrefs, linked]
          : [];
    const name = by?.exec(f.getSelector())?.[1];
    if (name !== undefined) kept?.add(name);
  }
  const names = { classes: [...classes], ids: [...ids], hrefs: [...hrefs] };
  return (url) => {
    if (!/^https?:/i.test(url)) return "";
    // Read as the blocker reads a request's.
    const { hostname, domain } = Request.fromRawDetails({ url });
    return blocker.getCosmeticsFilters({
      url,
      hostname,
      domain,
      ...names,
      // Both kinds need a script in the page.
      getInjectionRules: false,
      getExtendedRules: false,
    }).styles;
  };
};
