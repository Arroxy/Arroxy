// A new database for a test that needs one but isn't about how one is made:
// building it takes every migration, many times the work of most tests, so a
// test file builds one and each of its tests opens a copy.  What building
// does is db.test.ts's.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import { openDatabase } from "../src/db.ts";

const FILE = "arroxy.db";
const open = (dir: string) => openDatabase(dir, 1, () => Effect.void);

let built: Promise<Buffer> | undefined;
const build = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-fresh-"));
  try {
    // Closed before it is read, so all of it is in the one file.
    await Effect.runPromise(Effect.scoped(open(dir)));
    return fs.readFileSync(path.join(dir, FILE));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** `openDatabase` on data folder `dir`, on the database it holds, else on a new one. */
export const openFresh = (dir: string) =>
  Effect.gen(function* () {
    const file = path.join(dir, FILE);
    if (!fs.existsSync(file)) {
      const bytes = yield* Effect.promise(() => (built ??= build()));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    return yield* open(dir);
  });
