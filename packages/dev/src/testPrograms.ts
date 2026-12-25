// The programs a test starts as processes of their own: the bundles its run
// built (`programs.setup.ts`), or this checkout's sources in a run without
// them, such as the real-site suite's or a watch session.
import * as path from "node:path";
import { inject } from "vitest";
import { daemonSource } from "./daemon.ts";
import { checkout } from "./logged.ts";
import type { Programs } from "./scenarios.ts";
import { siteSource } from "./site.ts";

/** What a scenario runs (`Programs`), and the command line. */
export interface TestPrograms extends Programs {
  readonly cli: string;
}

declare module "vitest" {
  export interface ProvidedContext {
    programs?: TestPrograms;
  }
}

export const programs: TestPrograms = inject("programs") ?? {
  daemon: daemonSource,
  cli: path.join(checkout, "packages/cli/src/main.ts"),
  site: siteSource,
};
