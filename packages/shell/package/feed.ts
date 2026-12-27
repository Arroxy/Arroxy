// What our build adds to the feed file electron-builder writes for Windows
// (`latest.yml`, or a channel's): the release's portable file, in a list of
// its own beside `files:`.  Never in `files:`: every Arroxy there is, old
// Arroxy too, installs an `.exe` of that list, and would run the portable as
// its installer.  They read past a key they don't know (js-yaml's `load` in
// electron-updater; a top-level line in the core's `releaseFiles`).  The core
// of a portable reads it (packages/core/src/update.ts, `portableFile`).

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";

/** `feed`'s text with the portable file `file` listed, in place of one it lists already. */
export const withPortable = (
  feed: string,
  file: { readonly name: string; readonly size: number; readonly sha512: string },
): string =>
  [
    feed.replace(/^portable:\r?\n(?:[ \t].*(?:\r?\n|$))*/m, "").trimEnd(),
    "portable:",
    `  - url: ${file.name}`,
    `    sha512: ${file.sha512}`,
    `    size: ${file.size}`,
    "",
  ].join("\n");

/**
 * Lists the portable file `name` of the build in `out` in each Windows feed
 * file there, once the packager has written both.  A build that made no
 * installer has no feed file, and changes nothing.
 */
export const listPortable = async (out: string, name: string): Promise<void> => {
  const feeds = (await fs.promises.readdir(out)).filter((f) => /^(latest|beta)\.yml$/.test(f));
  if (feeds.length === 0) return;
  const at = path.join(out, name);
  const hash = createHash("sha512");
  await pipeline(fs.createReadStream(at), hash);
  const file = { name, size: (await fs.promises.stat(at)).size, sha512: hash.digest("base64") };
  for (const f of feeds) {
    const feed = path.join(out, f);
    await fs.promises.writeFile(feed, withPortable(await fs.promises.readFile(feed, "utf8"), file));
  }
};
