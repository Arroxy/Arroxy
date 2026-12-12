// The test files a branch's join runs besides `vitest related` of its
// changes, worked out where the branch is checked out: the real-tool tests
// its changes reach (`toolsTests`), which only a gate runner can run; the
// screens tests its changes call for (`screensTests`), which the Linux
// pre-check runs with those; and the tests that read what changed from disk
// (`readingTests`), such as those that scan the renderer's source or hold
// README.md to the app, which no import names.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { isSource, readersOf, RENDERER_SOURCE_SCANS, RENDERER_SRC } from "./imports.ts";
import { readShows, screenFolderOf, screensFor } from "./screens.ts";

// Vitest's own node API, run from the checkout, which is where its package
// resolves from.
const LIST = `
import { createVitest } from "vitest/node";
import { readFileSync } from "node:fs";
const related = JSON.parse(readFileSync(0, "utf8"));
const ctx = await createVitest("test", { watch: false, run: true, related, passWithNoTests: true, reporters: [] });
try {
  console.log(JSON.stringify((await ctx.getRelevantTestSpecifications()).map((s) => s.moduleId)));
} finally {
  await ctx.close();
}
`;

/**
 * Every test file, as a path from `folder`, that `vitest related` would run
 * for `files` there, all projects; undefined when that can't be told
 * (vitest isn't installed there, or it failed).
 */
const relatedFiles = (
  folder: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", LIST], {
    cwd: folder,
    input: JSON.stringify(files),
    encoding: "utf8",
    timeout: 2 * 60_000,
  });
  if (r.status !== 0) return undefined;
  try {
    const ids: unknown = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "");
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === "string")) return undefined;
    return ids.map((i) => relative(folder, i).split(sep).join(posix.sep));
  } catch {
    return undefined;
  }
};

/**
 * The real-tool test files (`*.tools.test.ts`) that reach `files` in
 * `folder`, which the pre-check runs (queue/tools-check.ts); undefined when
 * that can't be told.
 */
export const toolsTests = (
  folder: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined =>
  relatedFiles(folder, files)?.filter((p) => posix.matchesGlob(p, "**/*.tools.test.ts"));

/** The source files git tracks in `folder`, by repo-relative path; none where git can't list them. */
const sourceTexts = (folder: string): ReadonlyMap<string, string> => {
  const r = spawnSync("git", ["ls-files", "-z"], { cwd: folder, encoding: "utf8" });
  if (r.status !== 0) return new Map();
  return new Map(
    r.stdout
      .split("\0")
      .filter((p) => isSource(p) && existsSync(join(folder, p)))
      .map((p) => [p, readFileSync(join(folder, p), "utf8")]),
  );
};

/**
 * The tests that read `files` from disk instead of importing them, which
 * a change to `files` calls for, as paths from `folder`: those that scan the
 * renderer's source (`RENDERER_SOURCE_SCANS`) for a change to it, as they
 * exist there, and those that name a changed file other than source
 * (`readersOf`), such as README.md or a fixture.  `vitest related` never
 * names them, so a branch that breaks one fails only in the queue's run.
 */
export const readingTests = (
  folder: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...new Set([
    ...(files.some((f) => f.startsWith(RENDERER_SRC))
      ? RENDERER_SOURCE_SCANS.filter((p) => existsSync(join(folder, p)))
      : []),
    ...readersIn(folder, files),
  ]),
];

/**
 * The test files in `folder` that read one of `files` from disk, or import
 * one that isn't source (`readersOf`), as paths from `folder`.
 */
export const readersIn = (folder: string, files: ReadonlyArray<string>): ReadonlySet<string> =>
  files.some((f) => !isSource(f)) ? readersOf(sourceTexts(folder), files) : new Set();

/** The screens' test files, which a gate's Linux runner runs in the pre-check. */
const SCREENS = "packages/renderer/test/screens/**/*.test.ts";

/**
 * How many screens test files a branch's changes may reach through imports
 * for the pre-check to run them too.  Imports reach none or nearly all of
 * them (a locale file reaches fifty), and all would take the check past its
 * limit, since the screens are three quarters of the suite's time, so more
 * than this many are left to the queue's run.
 */
export const SCREENS_REACHED_MAX = 4;

/** The screens test files the Linux pre-check runs, and how many it leaves to the queue's run. */
export interface ScreensSet {
  readonly run: ReadonlyArray<string>;
  readonly left: number;
}

/**
 * What runs of the screens test files a branch's changes call for: those it
 * changed and those that show a screen folder it changes, always, and those
 * its changes reach through imports when `SCREENS_REACHED_MAX` or fewer,
 * else none of those, counted in `left`.
 */
export const chooseScreens = (
  own: ReadonlyArray<string>,
  named: ReadonlyArray<string>,
  reached: ReadonlyArray<string>,
): ScreensSet => {
  const sure = [...new Set([...own, ...named])];
  const more = [...new Set(reached)].filter((p) => !sure.includes(p));
  return more.length <= SCREENS_REACHED_MAX
    ? { run: [...sure, ...more], left: 0 }
    : { run: sure, left: more.length };
};

/**
 * The screens test files that show a screen folder `files` change, by their
 * `// Shows:` lines (screens.ts): `packages/renderer/src/screens/details/`
 * calls for the chooser's, the picker's and every other file that shows
 * details.  Not those that walk every screen, the pseudo-locales' twelve,
 * which would take the check past its limit: the queue's run runs them.  The
 * renderer's source reaches no test through imports, since the screens drive
 * its build.
 */
const namedScreens = (folder: string, files: ReadonlyArray<string>): ReadonlyArray<string> => {
  if (!files.some((f) => screenFolderOf(f) !== undefined)) return [];
  try {
    return screensFor(
      files.filter((f) => screenFolderOf(f) !== undefined),
      new Map([...readShows(folder)].filter(([, shows]) => shows !== "every screen")),
    ).files;
  } catch {
    return [];
  }
};

/**
 * The screens test files the Linux pre-check runs for `files` in `folder`
 * (`chooseScreens`), counting those that read a changed file (`readersIn`)
 * as reached.  Where vitest can't say what is reached, those the branch
 * changed, those that show its screen folders, and those readers.
 */
export const screensTests = (folder: string, files: ReadonlyArray<string>): ScreensSet =>
  chooseScreens(
    files.filter((f) => posix.matchesGlob(f, SCREENS)),
    namedScreens(folder, files),
    [...(relatedFiles(folder, files) ?? []), ...readersIn(folder, files)].filter((p) =>
      posix.matchesGlob(p, SCREENS),
    ),
  );
