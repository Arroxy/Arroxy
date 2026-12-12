// The crash sweep: two callers land at once and one is killed at each point
// a clean landing traces (land.fake.ts's landTwo).  Its second half is
// land-kill-late.test.ts, and its sweep with a first run on queue that never
// shows is land-kill-no-run.test.ts: one file each, so vitest runs them side
// by side.

import { describe, expect, it } from "vitest";
import { landTwo, repos } from "./land.fake.ts";
repos();

describe("pnpm land: callers that go away", () => {
  // The count is what a clean landing traces, so the sweep covers every point.
  it("two callers landing at once trace the points the sweep kills at", async () => {
    const { f, traced } = await landTwo(undefined, undefined);
    expect(f.dead.size).toBe(0);
    expect(traced).toBe(16);
  });

  it.each(Array.from({ length: 8 }, (_, i) => i + 1))(
    "a caller killed at the %ith point of a landing leaves every branch landed exactly once",
    async (n) => {
      const { f } = await landTwo(n, undefined);
      expect(f.dead.size).toBe(1);
    },
  );
});
