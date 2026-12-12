// The black-box harness's own test runs this config in a vitest of its own
// (harness.test.ts); the suite never runs its file.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["failing.case.ts", "unready.case.ts"],
    // The limits of the suite's processes group, which a daemon starting on a
    // loaded runner needs: under vitest's own 5 s and 10 s a case fails before
    // its daemon is ready, so it writes no PID file and keeps no record.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
