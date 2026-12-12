// DONATE.md's addresses and QR images, as old Arroxy published them
// (its scripts/check-donation-addresses.mjs).  A changed character in an
// address sends real money elsewhere, past recovery, and a swapped QR
// image shows in a diff only as a changed binary, so neither is left to
// review: change them on purpose here, in the same commit.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");

it("DONATE.md shows each donation address beside its own QR image, both unchanged", () => {
  const donate = fs.readFileSync(path.join(root, "DONATE.md"), "utf8");
  // Each address with the QR image of the section that shows it.
  const shown = (address: string) => {
    const section = donate.split(/^## /m).find((s) => s.split("\n").includes(address));
    const image = /<img src="([^"]+)"/.exec(section ?? "")?.[1];
    return image === undefined
      ? section === undefined
        ? "address missing"
        : "image missing"
      : createHash("sha256")
          .update(fs.readFileSync(path.join(root, image)))
          .digest("hex");
  };
  const addresses = {
    TCigPD799TZmGuvZx5p1DcifGDL4ML7XKA:
      "26e6475c2c09e07426a9d3efa0a8e1e0c8880017f772aaaf98c4f68c6cfac651",
    bc1qe9yt5tfxam76duht6zu4nlurhhrpt0u5gfxglu:
      "83b25219cf307316e363b011a0a0500a807b28733501dd7a2da76b994c09c7e7",
    "0x3bDD7Cbf171AF6600c35Fb75Ce4f06B28b094387":
      "bfa68b443050391b1451602bd5a6b9857c8b78a3c8fed2034142a751418a98f4",
  };
  expect(Object.fromEntries(Object.keys(addresses).map((a) => [a, shown(a)]))).toEqual(addresses);
});
