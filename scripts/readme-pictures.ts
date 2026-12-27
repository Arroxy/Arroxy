// Which version of Arroxy each picture of the README was taken of, kept in
// docs/readme/pictures.json ({ <picture, from the checkout's root>: <version> }).
// The scripts that take them write it (packages/renderer/dev), and
// `readme-check --release` reads it: a picture looks the same whether it shows
// today's Arroxy or an old one, so only what took it can say.
//
// The version is that of the newest release notes, so a picture taken after
// they are written and before the release's last change to a screen passes:
// take them after that change.

import * as fs from "node:fs";
import * as path from "node:path";

const root = path.join(import.meta.dirname, "..");
const FILE = path.join(root, "docs", "readme", "pictures.json");

/** The version of the newest release notes, which a checkout's pictures show. */
export const newestVersion = (): string => {
  const notes: ReadonlyArray<{ readonly version: string }> = JSON.parse(
    fs.readFileSync(path.join(root, "packages", "core", "src", "release-notes.json"), "utf8"),
  );
  return notes[0]!.version;
};

/** The version each picture was taken of, by its path. */
export const picturesTaken = (): Readonly<Record<string, string>> =>
  JSON.parse(fs.readFileSync(FILE, "utf8"));

/**
 * Runs `change`, which reads and writes files the pictures' scripts share,
 * while no other run does: several may take pictures of one checkout at once.
 */
export const oneAtATime = (change: () => void): void => {
  const lock = `${FILE}.lock`;
  for (const start = Date.now(); ;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (Date.now() - start > 10_000)
        throw new Error(`${lock} is held: delete it if no other run takes pictures here`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    change();
  } finally {
    fs.rmdirSync(lock);
  }
};

/**
 * Notes that `files`, pictures by their paths, were just taken of this
 * checkout's version, and forgets pictures that are gone.  Called inside
 * `oneAtATime`.
 */
export const picturesWereTaken = (files: ReadonlyArray<string>): void => {
  const version = newestVersion();
  const now = files.map((f) => [path.relative(root, f).replaceAll(path.sep, "/"), version]);
  const taken = Object.entries({ ...picturesTaken(), ...Object.fromEntries(now) })
    .filter(([f]) => fs.existsSync(path.join(root, f)))
    .toSorted(([a], [b]) => (a < b ? -1 : 1));
  fs.writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(taken), null, 2)}\n`);
};
