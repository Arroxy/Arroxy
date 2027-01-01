// The setup of each project whose tests start Arroxy's programs: the bundles
// they start (programs.ts), which each takes from testPrograms.ts.  A watch
// session gets none, so its tests start the sources: a setup runs once a
// session, and its bundles would hold the code from before each edit.
import type { TestProject } from "vitest/node";
import { apart } from "../src/apart.ts";
import type { TestPrograms } from "../src/testPrograms.ts";

export { bundlePrograms } from "../src/programs.ts";

export default async function setup(project: TestProject) {
  if (project.vitest.config.watch) return;
  project.provide("programs", await apart<TestPrograms>(import.meta.url, "bundlePrograms"));
}
