// Vitest as `pnpm mutants` runs it (stryker.config.mjs): the repo's own
// config, with `@arroxy/contract` read from this folder's copy.  Stryker
// mutates that copy in its sandbox, but the core's link to the package
// still points at the unmutated original, so without this the core's tests
// never judged a contract mutant.  Stryker runs the tests in worker threads,
// which refuse the config's limit on a worker's heap, so it is left out.

import * as path from "node:path";
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

export default mergeConfig(
  { ...base, test: { ...base.test, execArgv: [] } },
  defineConfig({
    resolve: {
      alias: [
        {
          // The package's exports map: `./*` is `./src/*.ts`.
          find: /^@arroxy\/contract\/(.+)$/,
          replacement: path.join(import.meta.dirname, "packages/contract/src/$1.ts"),
        },
      ],
    },
  }),
);
