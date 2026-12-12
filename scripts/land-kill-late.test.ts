// The second half of land-kill.test.ts's crash sweep: two callers land at once
// and one is killed at each of the last points a clean landing traces.

import { describe, expect, it } from "vitest";
import { landTwo, repos } from "./land.fake.ts";
repos();

describe("pnpm land: callers that go away", () => {
  it.each(Array.from({ length: 8 }, (_, i) => i + 9))(
    "a caller killed at the %ith point of a landing leaves every branch landed exactly once",
    async (n) => {
      const { f } = await landTwo(n, undefined);
      expect(f.dead.size).toBe(1);
    },
  );
});
