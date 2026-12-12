// The black-box harness's own test runs this config in a vitest of its own
// (harness.test.ts): a file whose afterAll hangs, and one that passes.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["hung.case.ts", "passes.case.ts"],
    // The limits of the suite's processes group; only the hung hook is cut short.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
