// Vitest's global setup for every project: a run waits for a slot of the
// machine's limit on heavy local work (heavy.ts) before any test file starts, and
// frees it at the run's end.  A run started inside a slot, such as `pnpm
// land`'s related tests, runs in that slot.  A watch session takes none: it
// would hold a slot for as long as it stays open.
import type { TestProject } from "vitest/node";
import { realWorld, take } from "./heavy.ts";

export default async (project: TestProject): Promise<() => void> => {
  if (project.vitest.config.watch) return () => {};
  const slot = await take(realWorld(), `vitest`);
  return () => slot?.release();
};
