// What a tools list carries that is no tool's, as main has it: the sites
// Arroxy refuses, the order of downloaders for each site, the places
// beyond the core's own where it asks before it reports, and the stores that
// have the browser extension now.

import * as fs from "node:fs";
import * as path from "node:path";
import {
  type ExtensionStore,
  extensionStores,
  isRegion,
  type Manifest,
} from "../../packages/manifest/src/manifest.ts";
import { storeListings, type StoreListings } from "../../packages/os/src/browsers.ts";
import { ordersOf } from "./orders.ts";
import { refusedPatterns } from "./refused.ts";

export type Settings = Pick<Manifest, "refused" | "orders" | "consentRegions" | "extensionStores">;

/**
 * The stores `extension-stores.json` names, in the order a list keeps them.
 * Throws on one that isn't a store's name, which a core would skip, and on one
 * that `listings`, the build's own table, has no page and id for, which would
 * offer nothing.
 */
export const storesOf = (
  named: ReadonlyArray<string>,
  listings: StoreListings = storeListings,
): ReadonlyArray<ExtensionStore> => {
  const stores = extensionStores.filter((s) => named.includes(s) && listings[s] !== undefined);
  const left = named.filter((n) => !stores.some((s) => s === n));
  if (left.length > 0)
    throw new Error(
      `extension-stores.json: no store this build has a page for: ${left.join(", ")}`,
    );
  return stores;
};

/** Main's settings.  Throws on a place or a store no core could read. */
export const mainSettings = (): Settings => {
  const names = (file: string) =>
    JSON.parse(
      fs.readFileSync(path.join(import.meta.dirname, file), "utf8"),
    ) as ReadonlyArray<string>;
  const consentRegions = names("consent-regions.json");
  // A code a core would skip when it reads the list never reaches a signature.
  const unreadable = consentRegions.filter(
    (r) => !isRegion(r) || consentRegions.indexOf(r) !== consentRegions.lastIndexOf(r),
  );
  if (unreadable.length > 0)
    throw new Error(`consent-regions.json: not two capitals each, once: ${unreadable.join(", ")}`);
  return {
    refused: refusedPatterns(),
    orders: ordersOf(),
    consentRegions,
    extensionStores: storesOf(names("extension-stores.json")),
  };
};
