// An item's thumbnail as a client shows it: the core's picture as a URL,
// read once per item, asked again while the core has none, and let go
// past the limit (see docs/adr/0011-every-request-on-the-users-route.md).
import { expect, it } from "vitest";
import { thumbnails } from "../src/thumbnail.ts";

// The core's answers, hand-written, modeled on the contract's
// ThumbnailRecord and Absent: a PNG's bytes, base64, or absent.
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
const picture = { _tag: "thumbnail", revision: "r1", type: "image/png", bytes: png };
const a = { site: "fixture", id: "a" };
const b = { site: "fixture", id: "b" };

it("lets the oldest picture go past its limit, which no longer loads", async () => {
  let reads = 0;
  const t = thumbnails(async () => (reads++, picture), 1);
  const first = await t.url(a);
  await t.url(b);
  await expect(fetch(first!)).rejects.toThrow("fetch failed");
  expect(await t.url(a)).not.toBe(first);
  expect(reads).toBe(3);
});
