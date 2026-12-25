// Vitest's global setup for every project: a run waits for a slot of the
// machine's limit on heavy local work (heavy.ts) before any test file starts, and
// frees it at the run's end.  A run started inside a slot, such as `pnpm
// land`'s related tests, runs in that slot.  A run of one file that opens no
// window and packs nothing takes half a slot, since it has one worker.  A watch
// session takes none: it would hold a slot for as long as it stays open.
import type { TestProject } from "vitest/node";
import { realWorld, take } from "./heavy.ts";

/**
 * Whether this run was given names that match one test file, of a group that
 * needs no build or real tool.  Vitest keeps the names it was given in a field its
 * types leave out; should that go, every run takes a whole slot again.
 */
const oneLightFile = async (project: TestProject): Promise<boolean> => {
  const given = (project.vitest as { filenamePattern?: string[] }).filenamePattern;
  if (given === undefined) return false;
  const files = await project.vitest.globTestSpecifications(given);
  return files.length === 1 && ["in process", "processes"].includes(files[0]?.project.name ?? "");
};

export default async (project: TestProject): Promise<() => void> => {
  if (project.vitest.config.watch) return () => {};
  const slot = await take(realWorld(), "vitest", { small: await oneLightFile(project) });
  return () => slot?.release();
};
