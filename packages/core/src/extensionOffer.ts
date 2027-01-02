// What the `browser_extension` setting's record says of the browser extension:
// the browsers on this computer, what each can have of it and the page it is
// added from.  The browsers and the pages are one table (@arroxy/os/browsers).
//
// A store counts only where this build has its address and the extension's id
// and the tools manifest says that it has the extension now.  While none does,
// the record says nothing and no folder is looked at, so every surface is silent
// about it without a rule of its own.

import { Effect } from "effect";
import type { ExtensionStore } from "@arroxy/manifest/manifest";
import {
  asksForStore,
  browsersOfThisComputer,
  browsersOutside,
  type Store,
  storeListings,
  type StoreListings,
  storeOf,
} from "@arroxy/os/browsers";
import type { Flatpak } from "@arroxy/os/flatpak";
import type { Install } from "@arroxy/os/installKind";

// What holds for every browser here, by how Arroxy itself was installed.
const limitOf = (install: Install) =>
  install.kind === "portable" || install.kind === "scoop"
    ? { limit: "while_open" as const }
    : install.kind === "flatpak"
      ? { limit: "from_flatpak" as const }
      : {};

/**
 * Looks for the browsers here, anew each time, since one may be installed
 * meanwhile.  `flatpak`: Arroxy's own sandbox, where it runs in one.
 */
export const lookForBrowsers = (
  flatpak: Flatpak | undefined,
  look: typeof browsersOfThisComputer = browsersOfThisComputer,
) => (flatpak === undefined ? Effect.promise(look) : Effect.sync(() => browsersOutside(flatpak)));

/**
 * The offer as it stands when it is read.  `stores`: those the manifest in force
 * names; `look`: `lookForBrowsers`, or one of a moment ago.  `listings` is the
 * build's own table; a test gives its own.
 */
export const extensionOffer = (
  install: Install,
  stores: () => ReadonlyArray<ExtensionStore>,
  look: ReturnType<typeof lookForBrowsers>,
  listings: StoreListings = storeListings,
) =>
  Effect.suspend(() => {
    const named = stores();
    const pageIn = (store: Store | undefined) =>
      store !== undefined && named.includes(store) ? listings[store]?.page : undefined;
    return named.every((store) => pageIn(store) === undefined)
      ? Effect.undefined
      : Effect.map(look, (here) => ({
          browsers: here.map((b) => {
            const page = b.reach === "sandboxed" ? undefined : pageIn(storeOf(b.browser));
            return {
              ...b,
              ...(page === undefined ? {} : { page }),
              ...(page !== undefined && asksForStore(b.browser, listings)
                ? { otherStore: true as const }
                : {}),
            };
          }),
          ...limitOf(install),
        }));
  });
export type ExtensionOffer = Effect.Success<ReturnType<typeof extensionOffer>>;
