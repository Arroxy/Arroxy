// The test files a branch's join runs besides `vitest related` of its
// changes, worked out where the branch is checked out: the real-tool tests
// its changes reach (`toolsTests`), which only a gate runner can run; the
// screens tests its changes call for (`screensTests`), which the Linux
// pre-check runs with those; and the tests that read what changed from disk
// (`readingTests`), such as those that scan the renderer's source or hold
// README.md to the app, which no import names.

import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import {
  drawsScreens,
  importClosure,
  isSource,
  readersOf,
  RENDERER_SOURCE_SCANS,
  RENDERER_SRC,
  runsRenderer,
  sharedBeside,
} from "./imports.ts";
import { readShows, screensFor, shownAs } from "./screens.ts";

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
 * The real-tool test files (`*.tools.test.ts`) that changes to `files` reach
 * in `folder` by `reachedBy`'s rule, a program a test starts included, which
 * the pre-check runs (queue/tools-check.ts); undefined when that can't be
 * told.  The join and a rejoin's kept checks thus agree on what a change
 * reaches.
 */
export const toolsTests = (
  folder: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined => {
  const reached = reachedBy(folder, files);
  return reached && [...new Set(reached)].filter((p) => posix.matchesGlob(p, "**/*.tools.test.ts"));
};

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
 * The programs tests start as processes, which no import of theirs names,
 * and the tests that start them: the black-box suite starts the daemon and
 * the command, and a screens test the daemon and the dev site.
 */
const STARTED: ReadonlyArray<{ readonly program: string; readonly tests: ReadonlyArray<string> }> =
  [
    { program: "packages/core/src/main.ts", tests: ["packages/blackbox/**/*.test.ts", SCREENS] },
    { program: "packages/cli/src/main.ts", tests: ["packages/blackbox/**/*.test.ts"] },
    { program: "packages/dev/src/siteMain.ts", tests: [SCREENS] },
  ];

/**
 * Whether imports can trace what a change to `path` reaches: a module of a
 * package's source or tests, or the JSON its source imports (a catalog), or
 * a script's module, but not the tools' pins and build (scripts/tools), which
 * make the runner's tools, nor the CI scripts.  A change it can't trace may
 * reach any test.
 */
export const traced = (path: string): boolean =>
  (/^packages\/[^/]+\/(?:src|test|dev)\/.+\.(?:ts|tsx|mts|js|mjs)$/.test(path) &&
    !/\/fixtures?\//.test(path)) ||
  /^packages\/[^/]+\/src\/.+\.json$/.test(path) ||
  (/^scripts\/.+\.ts$/.test(path) && !/^scripts\/(?:tools\/|ci-)/.test(path));

/** Vitest's config, which says how every test runs. */
const VITEST_CONFIG = "vitest.config.ts";

/**
 * A commit's TypeScript sources, path to text, with what reach reads of them
 * worked out once (`treeOf`): the rule of whether a change can fail a test
 * (`reaches`) reads a tree rather than a checkout, so the queue can ask it of
 * any commit.
 */
export interface Tree {
  readonly texts: ReadonlyMap<string, string>;
  /** What each test file reaches (`testClosure`). */
  readonly closures: Map<string, ReadonlySet<string>>;
  /** The test files that read each file other than source (`readersOf`). */
  readonly readers: Map<string, ReadonlySet<string>>;
  /** What every test reaches, through any test file, program or setup (`anyTest`). */
  anyTest?: ReadonlySet<string>;
  /** What vitest's config and the files it names reach (`everyTest`). */
  config?: ReadonlySet<string>;
}

/** A tree of `texts`, nothing worked out yet. */
export const treeOf = (texts: ReadonlyMap<string, string>): Tree => ({
  texts,
  closures: new Map(),
  readers: new Map(),
});

const TEST = /\.test\.tsx?$/;

/**
 * Every file test file `test` reaches in `tree`: what it imports
 * (`importClosure`), and what each program it starts (`STARTED`) imports,
 * as `reachedBy` counts them from the changes' side.
 */
const testClosure = (tree: Tree, test: string): ReadonlySet<string> => {
  const known = tree.closures.get(test);
  if (known !== undefined) return known;
  const read = (p: string) => tree.texts.get(p);
  const out = new Set(importClosure(test, read));
  for (const s of STARTED)
    if (s.tests.some((g) => posix.matchesGlob(test, g)))
      for (const f of importClosure(s.program, read)) out.add(f);
  tree.closures.set(test, out);
  return out;
};

/**
 * What vitest itself runs around every test: its config, the files the
 * config names by path (its setup files, reporters, sequencer), read from
 * the config's string literals, and all they import.  No test imports them,
 * so a change to one fails tests no closure names.
 */
const configReach = (tree: Tree): ReadonlySet<string> => {
  if (tree.config !== undefined) return tree.config;
  const text = tree.texts.get(VITEST_CONFIG) ?? "";
  const named = [...text.matchAll(/["'`](?:\.\/)?([\w./-]+\.tsx?)["'`]/g)]
    .map((m) => m[1] ?? "")
    .filter((p) => !TEST.test(p) && tree.texts.has(p));
  tree.config = importClosure([VITEST_CONFIG, ...named], (p) => tree.texts.get(p));
  return tree.config;
};

/** Every source file some test, or a program one starts, reaches in `tree`. */
const anyTest = (tree: Tree): ReadonlySet<string> => {
  if (tree.anyTest !== undefined) return tree.anyTest;
  const roots = [...tree.texts.keys()].filter((p) => TEST.test(p));
  tree.anyTest = importClosure([...roots, ...STARTED.map((s) => s.program)], (p) =>
    tree.texts.get(p),
  );
  return tree.anyTest;
};

/**
 * Whether a change to `changed` can fail any test, whatever its imports:
 * vitest's config or a file it runs (`configReach`), a package manifest, the
 * lockfile, a tsconfig; a file imports can't trace (`traced`) other than
 * prose, such as JSON, a fixture or a deleted file; or a source file no test
 * reaches, other than what the renderer draws or a test scans
 * (`runsRenderer`), where reach can't tell, so it may fail anything.
 */
const everyTest = (tree: Tree, changed: string): boolean => {
  if (changed.endsWith(".md")) return false;
  if (
    changed === VITEST_CONFIG ||
    posix.basename(changed) === "package.json" ||
    changed === "pnpm-lock.yaml" ||
    /(?:^|\/)tsconfig[^/]*\.json$/.test(changed)
  )
    return true;
  if (!isSource(changed) || !traced(changed) || !tree.texts.has(changed)) return true;
  if (configReach(tree).has(changed)) return true;
  return !changed.startsWith(RENDERER_SRC) && !drawsScreens(changed) && !anyTest(tree).has(changed);
};

/**
 * Whether test file `test` reaches `changed` by a path the code shows: it is
 * `test`, `test` reaches it (`testClosure`), runs what it draws or scans it
 * (`runsRenderer`), or reads it from disk (`readersOf`).  Blame reads this
 * as evidence; `reaches` adds what may fail any test.
 */
const traces = (tree: Tree, test: string, changed: string): boolean => {
  if (changed === test || runsRenderer(test, changed)) return true;
  if (!isSource(changed)) {
    let readers = tree.readers.get(changed);
    if (readers === undefined) {
      readers = readersOf(tree.texts, [changed]);
      tree.readers.set(changed, readers);
    }
    return readers.has(test);
  }
  return testClosure(tree, test).has(changed);
};

/**
 * Whether a change to `changed` can fail test file `test` in `tree`: the one
 * rule of reach.  It does when `test` reaches it (`traces`), or when it may
 * fail any test (`everyTest`).  The queue clears from a red stack's search
 * each entry it holds for no failing test file of; blame points at an
 * entry only by `pointsAt`, a narrower reading of it.
 */
export const reaches = (tree: Tree, test: string, changed: string): boolean =>
  traces(tree, test, changed) || everyTest(tree, changed);

/**
 * Whether a change to `changed`, which `test` doesn't name itself, points at
 * `test` when it fails: `test` runs what it draws or scans it
 * (`runsRenderer`), or reaches the module (`testClosure`) and it isn't a
 * harness that nearly every test beside `test` reaches as well
 * (`sharedBeside`), which any failure there would name.
 */
export const pointsAt = (tree: Tree, test: string, changed: string): boolean =>
  runsRenderer(test, changed) ||
  (isSource(changed) &&
    testClosure(tree, test).has(changed) &&
    !sharedBeside(test, changed, tree.texts.keys(), (t) => testClosure(tree, t)));

/**
 * The test files, as paths from `folder`, that changes to `files` reach
 * there: through imports, all projects; through a program a test starts
 * (`STARTED`), every test that starts it; through what the renderer draws
 * or its source, every screens test and every scan of that source
 * (imports.ts, `runsRenderer`); the screens tests that show a screen folder
 * among them (`namedScreens`); and the tests that read one
 * from disk (`readersIn`), as the pre-check counts them; undefined when
 * vitest can't say.  It shares `reaches`' programs and readers, but takes
 * its imports from `vitest related` in the checkout, not from a `Tree`: the
 * pre-check must run exactly the files vitest would, through every import
 * vitest's resolver follows, which the queue's text-only closure can miss;
 * and it leaves what may fail any test (`everyTest`) to the queue's run,
 * since running everything is no pre-check.
 */
export const reachedBy = (
  folder: string,
  files: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined => {
  const related = relatedFiles(folder, files);
  if (related === undefined) return undefined;
  const read = (p: string) => {
    try {
      return readFileSync(join(folder, p), "utf8");
    } catch {
      return undefined;
    }
  };
  const starting = STARTED.filter((s) => {
    const closure = importClosure(s.program, read);
    return files.some((f) => closure.has(f));
  }).flatMap((s) =>
    globSync([...s.tests], { cwd: folder }).map((p) => p.split(sep).join(posix.sep)),
  );
  const drawing = [
    ...globSync(SCREENS, { cwd: folder }).map((p) => p.split(sep).join(posix.sep)),
    ...RENDERER_SOURCE_SCANS,
  ].filter((t) => files.some((f) => runsRenderer(t, f)));
  return [
    ...related,
    ...starting,
    ...drawing,
    ...namedScreens(folder, files),
    ...readersIn(folder, files),
  ];
};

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
 * The screens test files that show a screen folder or the strings `files`
 * change, by their `// Shows:` lines (screens.ts), as the queue's run picks
 * them: `packages/renderer/src/screens/details/` calls for the chooser's, the
 * picker's and every other file that shows details, and a translation for
 * the sidebar's words.  Not those that walk every screen, the pseudo-locales'
 * twelve, which would take the check past its limit: the queue's run runs
 * them.  The renderer's source reaches no test through imports, since the
 * screens drive its build.
 */
const namedScreens = (folder: string, files: ReadonlyArray<string>): ReadonlyArray<string> => {
  const shown = files.filter((f) => shownAs(f) !== undefined);
  if (shown.length === 0) return [];
  try {
    return screensFor(
      shown,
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
