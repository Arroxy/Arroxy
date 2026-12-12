// The crash sweep of land-kill.test.ts, with the first run on queue never
// showing, so the queue dispatches one.  It kills only at the points where
// that matters: from the push to the dispatch.  Before them nothing about
// the run is known, and after them a run shows, as in land-kill.test.ts.

import { describe, expect, it } from "vitest";
import { landTwo, repos } from "./land.fake.ts";
repos();

describe("pnpm land: callers that go away", () => {
  it.each([
    "wrote the state: push",
    "before pushing queue",
    "after pushing queue",
    "wrote the state: dispatch",
    "before dispatching",
    "after dispatching",
  ])(
    "a caller killed the first time a landing whose first run on queue never shows reaches %s leaves every branch landed exactly once",
    async (point) => {
      const { f } = await landTwo(point, "never");
      expect(f.dead.size).toBe(1);
    },
  );
});
