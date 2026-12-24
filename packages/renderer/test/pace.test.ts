// How Aurora's sky gives way on a slower graphics card (src/view/sky/pace.ts).
import { expect, it } from "vitest";
import { COARSEST, FINEST, LIMITS, paceFor } from "../src/view/sky/pace";

it("the sky never takes more than its share of a slower card: it paints fewer pictures first, then coarser ones, and none past the coarsest", () => {
  const [pixels, full] = [1920 * 1080, 0.7];
  // Each card a tenth slower than the one before, from one that hardly notices.
  const paces = Array.from({ length: 120 }, (_, i) => {
    const msPerPixel = 1e-7 * 1.1 ** i;
    return { msPerPixel, pace: paceFor(msPerPixel, pixels, full) };
  });
  expect(paces[0]!.pace).toEqual({ seconds: FINEST, scale: full });
  expect(paces.at(-1)!.pace).toBeUndefined();
  const drawn = paces.filter((p) => p.pace !== undefined);
  // Once a card is too slow, no slower one gets a sky.
  expect(paces.slice(drawn.length).every((p) => p.pace === undefined)).toBe(true);
  const slowest = Math.max(...drawn.map((p) => p.pace!.seconds));
  for (const [i, { msPerPixel, pace }] of drawn.entries()) {
    const { seconds, scale } = pace!;
    const share = (msPerPixel * pixels * scale ** 2) / (seconds * 1000);
    expect(share).toBeLessThanOrEqual(LIMITS.share * 1.0001);
    expect(scale).toBeGreaterThanOrEqual(COARSEST);
    // Coarser only once it paints as few as it may, and never more often than for a quicker card.
    expect(scale === full || seconds === slowest).toBe(true);
    expect(seconds).toBeGreaterThanOrEqual(drawn[Math.max(0, i - 1)]!.pace!.seconds);
  }
});
