// What a tools list carries that is no tool's, as main has it: the sites
// Arroxy refuses, the order of downloaders for each site, and the places
// beyond the core's own where it asks before it reports.

import * as fs from "node:fs";
import * as path from "node:path";
import { isRegion, type Manifest } from "../../packages/manifest/src/manifest.ts";
import { ordersOf } from "./orders.ts";
import { refusedPatterns } from "./refused.ts";

export type Settings = Pick<Manifest, "refused" | "orders" | "consentRegions">;

/** Main's settings.  Throws on a place no core could read. */
export const mainSettings = (): Settings => {
  const consentRegions = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, "consent-regions.json"), "utf8"),
  ) as ReadonlyArray<string>;
  // A code a core would skip when it reads the list never reaches a signature.
  const unreadable = consentRegions.filter(
    (r) => !isRegion(r) || consentRegions.indexOf(r) !== consentRegions.lastIndexOf(r),
  );
  if (unreadable.length > 0)
    throw new Error(`consent-regions.json: not two capitals each, once: ${unreadable.join(", ")}`);
  return { refused: refusedPatterns(), orders: ordersOf(), consentRegions };
};
