// Old Arroxy's data folder as the journey stages it on a clean machine, and
// the check that the install left it as it was (CONTRIBUTING.md,
// non-negotiable 5).

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { oldArroxyPlaces } from "@arroxy/os/oldArroxy";

/** A staged folder and what every entry of it was when staged. */
export interface Staged {
  readonly folder: string;
  readonly before: ReadonlyMap<string, string>;
}

/**
 * Every entry under `folder` by its relative name, with its kind, mode,
 * size, modification time and contents' sha256, so any write, touch or
 * chmod shows.
 */
export const fingerprint = (folder: string): ReadonlyMap<string, string> =>
  new Map(
    fs
      .readdirSync(folder, { recursive: true, encoding: "utf8" })
      .toSorted()
      .map((name) => {
        const s = fs.lstatSync(path.join(folder, name), { bigint: true });
        const kind = s.isFile() ? "file" : s.isDirectory() ? "directory" : "other";
        const contents = s.isFile()
          ? createHash("sha256")
              .update(fs.readFileSync(path.join(folder, name)))
              .digest("hex")
          : "";
        return [name, `${kind} ${s.mode} ${s.size} ${s.mtimeNs} ${contents}`] as const;
      }),
  );

/** The names that differ between two fingerprints, whether added, removed or changed. */
export const differing = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): ReadonlyArray<string> =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((name) => before.get(name) !== after.get(name))
    .toSorted();

/**
 * Makes old Arroxy's folder for this machine's user (`oldArroxyPlaces`'
 * first, from the environment the journey runs in, which inside the
 * Flatpak's sandbox is the Flatpak's own) holding `settings` as its
 * `settings.json`.  Throws when the folder already exists, since a clean
 * machine has none and a user's would be read.
 */
export const stage = (settings: string): Staged => {
  const folder = oldArroxyPlaces(process.platform, process.env)[0];
  if (folder === undefined) throw new Error("the environment names no place for old Arroxy");
  if (fs.lstatSync(folder, { throwIfNoEntry: false }) !== undefined)
    throw new Error(`${folder} exists: a clean machine has no old Arroxy`);
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(settings, path.join(folder, "settings.json"));
  return { folder, before: fingerprint(folder) };
};
