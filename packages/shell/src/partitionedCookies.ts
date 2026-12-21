// Which of a session's cookies Chromium keeps partitioned (CHIPS): set for
// one top-level site, so another top-level site's page never sends them.
// Electron's cookie API gives no partition key, so a cookie `ses.cookies.get`
// lists tells nothing of it; Chromium's own cookie database does, in the
// column `top_frame_site_key`, which is empty for an ordinary cookie.  Only
// a cookie with an expiry reaches the database: a partitioned cookie that
// ends with the session is not found here.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** A cookie as Electron and Chromium both name it: its host as stored, name and path. */
export interface CookieKey {
  readonly host: string;
  readonly name: string;
  readonly path: string;
}

/**
 * The cookies that the cookie database `file` (a session's `Cookies`, which
 * Chromium keeps open, so a copy of it is read, with its journal, which is
 * rolled back there if it holds a write unfinished) holds only
 * partitioned: one an ordinary cookie of the same host, name and path sits
 * beside is left out, since Electron lists the two alike.  Reads no value.
 * Throws when the database isn't as Chromium writes it, so a change of its
 * layout shows rather than passes every cookie as ordinary.
 */
export const partitionedIn = (file: string): ReadonlyArray<CookieKey> => readCopy(file);

/** A session's partitioned cookies, read live where Chromium lets it. */
export interface PartitionedReader {
  /**
   * The cookies the session's database holds only partitioned
   * (`partitionedIn`), none while it has no database.  Throws when the
   * database isn't as Chromium writes it, and when it is locked with no
   * read before.
   */
  readonly read: () => ReadonlyArray<CookieKey>;
  /** Tells it a cookie of this key was set, changed or removed. */
  readonly changed: (key: CookieKey) => void;
}

/**
 * A reader of the partitioned cookies of the session whose folder is
 * `folder` (Electron's `storagePath`), which reads them once when made and
 * again at each `read`.  Make it before anything uses the session's
 * cookies: on Windows, Chromium holds the database locked from then until
 * the app exits (quitting doesn't release it).  While it is locked, `read`
 * answers the last read that got through, less each key `changed` named
 * since, as a cookie set since may be an ordinary one under a partitioned
 * one's name: so a cookie of unknown kind passes as ordinary, never the
 * reverse, and a cookie partitioned since the last read is unknown until
 * the next start.  Where the database can be read (macOS, Linux), every
 * `read` reads it.
 */
export const partitionedReader = (folder: string): PartitionedReader => {
  let kept: ReadonlyArray<CookieKey> | undefined;
  const since = new Set<string>();
  const read = () => {
    try {
      const file = databaseIn(folder);
      kept = file === undefined ? [] : partitionedIn(file);
      since.clear();
      return kept;
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EBUSY" || kept === undefined) throw e;
      return kept.filter((k) => !since.has(keyOf(k)));
    }
  };
  try {
    read();
  } catch {
    // Shows on the next read that can't read it live.
  }
  // Only a key the last read holds can pass wrongly, so only those are kept.
  const changed = (k: CookieKey) => {
    const key = keyOf(k);
    if (kept?.some((c) => keyOf(c) === key) === true) since.add(key);
  };
  return { read, changed };
};

const keyOf = (k: CookieKey) => JSON.stringify([k.host, k.name, k.path]);

// Where Chromium keeps a session's cookie database: in a `Network` folder
// of the session's (on Windows), or in the session's own folder (on macOS),
// once a cookie with an expiry was kept.
const databaseIn = (folder: string) =>
  ["Cookies", path.join("Network", "Cookies")]
    .map((f) => path.join(folder, f))
    .find((f) => fs.existsSync(f));

const readCopy = (file: string): ReadonlyArray<CookieKey> => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cookies-"));
  try {
    const copy = path.join(dir, "Cookies");
    fs.copyFileSync(file, copy);
    if (fs.existsSync(`${file}-journal`)) fs.copyFileSync(`${file}-journal`, `${copy}-journal`);
    // Opened for writing, though it writes nothing: a journal Chromium was
    // writing when the copy was made is rolled back on the copy only.
    const db = new DatabaseSync(copy);
    try {
      return db
        .prepare(
          `SELECT host_key, name, path FROM cookies AS p
           WHERE top_frame_site_key != ''
             AND NOT EXISTS (
               SELECT 1 FROM cookies AS u
               WHERE u.host_key = p.host_key AND u.name = p.name AND u.path = p.path
                 AND u.top_frame_site_key = '')`,
        )
        .all()
        .map((r) => ({
          host: String(r["host_key"]),
          name: String(r["name"]),
          path: String(r["path"]),
        }));
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
