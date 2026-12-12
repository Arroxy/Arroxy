// Which of the renderer's screens test files a change calls for: the files it
// changed, the files that show a screen folder it changes, and every one of
// them when it changes window code every screen shares.  The queue's run
// runs only those (check.yml, through `ci-gate.ts screens`), and the full
// set runs on `next` on a timer (screens.yml), where a red names the
// landings from the last green run to the first red one and blocks nobody.
// `pnpm land`'s Linux pre-check runs the files a branch's screen folders call
// for but those that show every screen (join-tests.ts).
//
// A screens test file says which screen folders it shows in a line of its
// own: `// Shows: details, queue.` (folders under
// `packages/renderer/src/screens/`), and `strings` for one that checks the
// window's words in every language it ships; `// Shows: every screen.` for
// one that walks them all, such as the pseudo-locale walks, which a change to
// the strings calls for too; or `// Shows: no screen folder.` for one that
// checks only what every window has, such as its fonts.  A file shows a folder when its journeys draw that folder's
// components and act on them or read them, beyond what every window draws
// (the sidebar's parts, the queue's frame).  A file with no such line counts
// as showing every screen, so a missing line costs time, never a check; a
// test holds every file to having one.

import { readdirSync, readFileSync } from "node:fs";
import { join, posix, sep } from "node:path";

/** Where the screens test files are, from the checkout's root. */
export const SCREENS_TESTS = "packages/renderer/test/screens";

/** Where the screen folders are: `<SCREENS_SRC><name>/…`. */
export const SCREENS_SRC = "packages/renderer/src/screens/";

/**
 * Window code every screen shares: a changed file under one of these
 * folders, or equal to one of these files, calls for every screens test,
 * unless `NOT_SHARED` claims it.  The renderer's source is shared but for
 * its screen folders and its strings, and so is that of every workspace
 * package the window bundles, the client and the contract, so a folder new to it is shared until
 * someone says otherwise; so are the screens' own helpers and the script
 * that installs their browser on a runner, the dev core and its scenarios
 * and the fixture site every journey's core runs on, and the lockfile,
 * which holds the window's libraries and the browser driver.
 * `vitest.config.ts`, which every suite's change touches, is not: a change
 * to the screens project's options there is found on the timer.
 */
export const SHARED_WINDOW_CODE: ReadonlyArray<string> = [
  "packages/renderer/src/",
  "packages/renderer/dev/",
  "packages/renderer/index.html",
  "packages/renderer/package.json",
  "packages/renderer/vite.config.ts",
  "packages/client/src/",
  "packages/contract/src/",
  `${SCREENS_TESTS}/`,
  "packages/dev/src/",
  "packages/fixture-site/src/",
  "packages/engine-fixture/src/",
  "scripts/ci-prepare.sh",
  "pnpm-lock.yaml",
];

/**
 * What `SHARED_WINDOW_CODE` holds that no screen shares: a screen folder,
 * which calls for the files that show it; the strings, which call for the
 * files that show `strings` and every screen, as a test that reads a word
 * changes with it; and the screens test files, which call for themselves.  A file right in `SCREENS_SRC`,
 * in no folder, is shared.
 */
const NOT_SHARED: ReadonlyArray<(path: string) => boolean> = [
  (p) => screenFolderOf(p) !== undefined,
  (p) => p.startsWith("packages/renderer/src/locales/"),
  (p) => p.startsWith(`${SCREENS_TESTS}/`) && p.endsWith(".test.ts"),
];

/** Whether a change to `path` calls for every screens test. */
export const isShared = (path: string): boolean =>
  SHARED_WINDOW_CODE.some((s) => (s.endsWith("/") ? path.startsWith(s) : path === s)) &&
  !NOT_SHARED.some((n) => n(path));

/** The screen folder `path` is in, as its name; undefined for any other path. */
export const screenFolderOf = (path: string): string | undefined =>
  new RegExp(`^${SCREENS_SRC}([^/]+)/`).exec(path)?.[1];

/** What a change to the strings calls for in a `// Shows:` line. */
export const STRINGS = "strings";

/** What `path` is shown as: its screen folder's name, `STRINGS` for the window's strings, else undefined. */
const shownAs = (path: string): string | undefined =>
  screenFolderOf(path) ?? (path.startsWith("packages/renderer/src/locales/") ? STRINGS : undefined);

/** What a screens test file shows: the screen folders it names (and `STRINGS`), or every screen. */
export type Shows = ReadonlyArray<string> | "every screen";

const SHOWS = /^\/\/ Shows: (.+)\.$/m;

/**
 * What a screens test file's text says it shows (its `// Shows:` line); every
 * screen when it has no such line.  Folder names are as written, unchecked.
 */
export const showsOf = (text: string): Shows => {
  const said = SHOWS.exec(text)?.[1];
  if (said === undefined || said === "every screen") return "every screen";
  if (said === "no screen folder") return [];
  return said.split(",").map((s) => s.trim());
};

/** Each screens test file in `folder`'s checkout, as a path from its root, with what it shows. */
export const readShows = (folder: string): ReadonlyMap<string, Shows> =>
  new Map(
    readdirSync(join(folder, SCREENS_TESTS), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".test.ts"))
      .map((f) => f.split(sep).join(posix.sep))
      .toSorted()
      .map((f) => [
        posix.join(SCREENS_TESTS, f),
        showsOf(readFileSync(join(folder, SCREENS_TESTS, f), "utf8")),
      ]),
  );

/** The screens test files a change calls for, and why, in a line for a run's log. */
export interface ScreensChoice {
  readonly files: ReadonlyArray<string>;
  readonly why: string;
}

/**
 * The screens test files among `shows`'s that a change to `changed` calls
 * for: all of them when it changes shared window code (`isShared`), else
 * those it changed, those that show a screen folder it changes, and those
 * among `reads` (the test files that read a changed file from disk,
 * join-tests.ts `readersIn`), such as the desktop app's preload, which
 * every journey's page runs.
 */
export const screensFor = (
  changed: ReadonlyArray<string>,
  shows: ReadonlyMap<string, Shows>,
  reads: ReadonlySet<string> = new Set(),
): ScreensChoice => {
  const shared = changed.filter(isShared);
  if (shared.length > 0)
    return {
      files: [...shows.keys()],
      why: `all ${shows.size}: shared window code changed (${listed(shared)})`,
    };
  const folders = new Set(changed.flatMap((p) => shownAs(p) ?? []));
  const showing = (file: string, s: Shows) =>
    folders.size > 0 && (s === "every screen" || s.some((f) => folders.has(f)));
  const files = [...shows].flatMap(([file, s]) =>
    changed.includes(file) || showing(file, s) || reads.has(file) ? [file] : [],
  );
  const own = files.filter((f) => changed.includes(f)).length;
  const shown = files.filter((f) => !changed.includes(f) && showing(f, shows.get(f) ?? [])).length;
  const read = files.length - own - shown;
  return {
    files,
    why:
      files.length === 0
        ? "none: no screen folder, strings, screens test or shared window code changed, and no screens test reads a changed file"
        : `${files.length} of ${shows.size}: ${[
            ...(own > 0 ? [`${own} changed`] : []),
            ...(folders.size > 0
              ? [`${shown} more showing ${[...folders].toSorted().join(", ")}`]
              : []),
            ...(read > 0 ? [`${read} more reading a changed file`] : []),
          ].join(", ")}`,
  };
};

const listed = (paths: ReadonlyArray<string>) =>
  paths.length <= 3
    ? paths.join(", ")
    : `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`;
