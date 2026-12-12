// Owns `orders.json`: which downloaders have a turn at a site's links, in
// order, by site, what the link names and who it goes out as, kept by hand
// from the scheduled check's measurements (the shape is in
// `packages/core/src/orders.ts`).  The tools list carries it as its
// `orders`, so a new order reaches an installed Arroxy with the next list
// and needs no release (ARCHITECTURE.md, Engines, "The resolver inside
// Sites").

import * as fs from "node:fs";
import * as path from "node:path";
import type { Manifest } from "../../packages/manifest/src/manifest.ts";

const file = path.join(import.meta.dirname, "orders.json");

/** What a tools list carries as its `orders`: the file, as written. */
export const ordersOf = (): Manifest["orders"] =>
  JSON.parse(fs.readFileSync(file, "utf8")) as Manifest["orders"];
