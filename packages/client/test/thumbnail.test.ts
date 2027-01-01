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

it("a picture no list shows any more stops waiting, and one another still shows doesn't", async () => {
  const stops = new Map<string, AbortSignal>();
  const t = thumbnails((ref, stop) => {
    stops.set((ref as { item: typeof a }).item.id, stop);
    return new Promise((_, reject) =>
      stop.addEventListener("abort", () => reject(new Error("stopped"))),
    );
  });
  const [one, other] = [new AbortController(), new AbortController()];
  const first = t.url(a, one.signal);
  void t.url(b, one.signal);
  void t.url(b, other.signal);
  one.abort();
  expect(await first).toBeUndefined();
  expect([stops.get("a")!.aborted, stops.get("b")!.aborted]).toEqual([true, false]);
});
