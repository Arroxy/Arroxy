// Temp folders for one test file, deleted once its tests are done: a
// machine that keeps its temp folder, such as the dev sandbox, would
// otherwise fill its disk with every run's tools, media and databases.
// Import it from the test file or a module the file imports, never from
// code outside tests: the deletion is a Vitest `afterAll` of the file that
// imports it.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll } from "vitest";

const made: Array<string> = [];

/**
 * A new empty folder named `arroxy-<name>-…` in the temp folder, deleted
 * after this test file's own `afterAll` hooks have run.
 */
export const tempFolder = (name: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `arroxy-${name}-`));
  made.push(dir);
  return dir;
};

// Every folder gets its try; the file fails once after, naming each it
// couldn't delete, since a folder still in use means work outlived its test.
// Removed with `fs.promises.rm`, which retries a folder Windows refuses for
// a moment, as one a process that just exited still holds; `rmSync` throws
// at once there, whatever its `maxRetries`.
afterAll(async () => {
  const kept: Array<string> = [];
  for (const dir of made.splice(0))
    try {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch (e) {
      kept.push(`${dir} (${e instanceof Error ? e.message : String(e)})`);
    }
  if (kept.length > 0) throw new Error(`couldn't delete temp folders: ${kept.join("; ")}`);
});
