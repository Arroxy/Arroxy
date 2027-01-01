// `pnpm real-programs`: the agent programs a person may have, the real ones
// (packages/answers/test/real.programs.ts).  Never in the gate, whose tests
// reach no network.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "real programs",
    include: ["packages/*/test/**/*.programs.ts"],
    // Installing the programs, some 500 MB, is the first hook's.
    hookTimeout: 600_000,
    testTimeout: 120_000,
  },
});
