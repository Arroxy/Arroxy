// Chromium's cookie database, as Electron keeps one for a session: where it
// is in the session's folder, and how to read a copy of it while Chromium
// may be writing it.  What a read asks of it is its caller's.

import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * The cookie database of the session whose folder is `folder`: in a
 * `Network` folder of it (on Windows), or in the folder itself (on macOS and
 * Linux).  Undefined until the session kept a cookie with an expiry.
 */
export const cookieDatabaseIn = (folder: string): string | undefined =>
  ["Cookies", path.join("Network", "Cookies")]
    .map((f) => path.join(folder, f))
    .find((f) => fs.existsSync(f));

/**
 * What `read` answers from a copy of the cookie database `file`, which is
 * only read itself.  The copy takes the database's journal along, so a write
 * Chromium left unfinished is rolled back on the copy.  It holds live
 * sign-ins, so it lies in `scratch`, a folder of this function's own that
 * only this user can open, and is gone when this returns; a copy a crash left
 * goes with the next read, or when the caller removes `scratch` as it
 * starts.  Throws what copying throws, `EBUSY` for a database
 * Chromium holds locked (on Windows, from the session's first use of its
 * cookies until its app exits), and SQLite's error for a file that is no
 * such database.
 */
export const readCookieDatabase = <A>(
  file: string,
  scratch: string,
  read: (db: DatabaseSync) => A,
): A => {
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
  try {
    const copy = path.join(scratch, "Cookies");
    fs.copyFileSync(file, copy);
    if (fs.existsSync(`${file}-journal`)) fs.copyFileSync(`${file}-journal`, `${copy}-journal`);
    // Opened for writing, though it writes nothing: only then does SQLite
    // roll the journal back.
    const db = new DatabaseSync(copy);
    try {
      return read(db);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
};
