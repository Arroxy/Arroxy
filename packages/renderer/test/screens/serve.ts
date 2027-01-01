// The screen checks' one build of the renderer, which each journey serves
// beside its own daemon.  A dev server per check compiled on every page load
// and starved a busy CI runner.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { TestProject } from "vitest/node";
import { apart } from "@arroxy/dev/apart";

declare module "vitest" {
  export interface ProvidedContext {
    /** The built renderer's folder, which each journey serves beside its own daemon. */
    rendererBuild: string;
  }
}

const root = fileURLToPath(new URL("../..", import.meta.url));

/** Builds the renderer into `out`. */
export const buildRenderer = async (out: string): Promise<void> => {
  await build({
    root,
    configFile: path.join(root, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true },
  });
};

export default async function setup(project: TestProject) {
  const out = mkdtempSync(path.join(tmpdir(), "arroxy-renderer-"));
  await apart(import.meta.url, "buildRenderer", out);
  project.provide("rendererBuild", out);
  return async () => {
    rmSync(out, { recursive: true, force: true });
  };
}
