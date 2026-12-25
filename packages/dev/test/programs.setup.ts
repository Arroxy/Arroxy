// The setup of each project whose tests start Arroxy's programs: the bundles
// they start (programs.ts), which each takes from testPrograms.ts.  A watch
// session gets none, so its tests start the sources: a setup runs once a
// session, and its bundles would hold the code from before each edit.
import type { TestProject } from "vitest/node";
import { bundlePrograms } from "../src/programs.ts";
import type {} from "../src/testPrograms.ts";

export default async function setup(project: TestProject) {
  if (project.vitest.config.watch) return;
  project.provide("programs", await bundlePrograms());
}
