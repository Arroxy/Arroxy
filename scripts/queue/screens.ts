// Which of the renderer's screens test files a change calls for: the files it
// changed, the files that show a screen folder it changes, and every one of
// them when it changes window code every screen shares.  `pnpm land`'s Linux
// pre-check runs the files a branch's screen folders call for but those that
// show every screen (join-tests.ts).  The queue's run, which a group of
// branches shares, runs every one of them, on Linux, split between its jobs
// (`sharesOf`, check.yml through `ci-gate.ts screens`).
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

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, sep } from "node:path";
import { outOfReach } from "./short.ts";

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
 * to the screens project's options there is found by the queue's run.
 */
export const SHARED_WINDOW_CODE: ReadonlyArray<string> = [
  "packages/renderer/src/",
  "packages/renderer/dev/",
  "packages/renderer/index.html",
  "packages/renderer/toasts.html",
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
 * changes with it; the scripts that take the README's pictures, which no
 * screen uses; and the screens test files, which call for themselves.  A file right in `SCREENS_SRC`,
 * in no folder, is shared.
 */
const NOT_SHARED: ReadonlyArray<(path: string) => boolean> = [
  (p) => screenFolderOf(p) !== undefined,
  (p) => p.startsWith("packages/renderer/src/locales/"),
  outOfReach,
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
export const shownAs = (path: string): string | undefined =>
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

/**
 * Each screens test file in `folder`'s checkout, as a path from its root, with what it shows.
 * A screens journey on the real tools (`*.tools.test.ts`) is a real-tools test, which the
 * real-tool pre-check and the journeys jobs take, never the screens job.
 */
export const readShows = (folder: string): ReadonlyMap<string, Shows> =>
  new Map(testFilesIn(folder).map((f) => [f, showsOf(readFileSync(join(folder, f), "utf8"))]));

const testFilesIn = (folder: string): ReadonlyArray<string> =>
  readdirSync(join(folder, SCREENS_TESTS), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".test.ts") && !f.endsWith(".tools.test.ts"))
    .map((f) => posix.join(SCREENS_TESTS, f.split(sep).join(posix.sep)))
    .toSorted();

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

/** The queue's Linux jobs that run screens tests (check.yml): the suite's, then the two that run nothing else. */
export type Share = "a" | "b" | "c";

/**
 * The work each share's job has before its screens tests, as a part of every
 * screens file's weight (`weightIn`), which stands for time.  From a week of
 * green runs to 2026-12-23, where every screens test took 39.6 minutes over
 * two jobs: `a`'s job runs the source checks and the rest of the suite too,
 * 4.2 minutes; `c`'s starts on the runner the journeys leave, 11.6 minutes
 * in, with an install of its own, about 1.5.
 */
export const HEAD_START: Readonly<Record<Share, number>> = { a: 0.11, b: 0, c: 0.33 };

// Block comments and whole-line `//` comments, which may quote an import.
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
// A module a file runs by a relative path: `import … from "./x"`, `import "./x"`,
// `export … from "./x"` (not `import type`, which runs nothing) and `import("./x")`.
const RELATIVE_IMPORT =
  /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s*)?["'](\.{1,2}\/[^"']+)["']|\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/gm;

/**
 * What each screens test file of `folder`'s checkout weighs, as `sharesOf`
 * reads it, a stand-in for its time: its size in bytes, and that of each
 * module of the screens test folder it imports, directly or through others,
 * that fewer than half the screens test files reach.  A file whose journeys
 * live in a module it shares with a few others, such as one pseudo-locale
 * walk's sixth, runs that module's code, so it weighs as much as the
 * module; the journey harness, which nearly every file runs, would add the
 * same to each and tell none apart.  Against per-file times from a local
 * run of every screens file (2026-12-14), this weight correlates at 0.95
 * (0.88 by rank), where size alone does at 0.84 (0.42 by rank), and its
 * split into two ended both within 3% of an even one.  Each file's time in the
 * queue's own earlier runs would be truer, but no run keeps it where a
 * later job can read it: a job's headroom status (headroom.ts) names only
 * its tests past 40% of their limit, and only a red job keeps its logs.
 *
 * An import resolves as the bundler does: the path itself, with `.ts` or
 * `.tsx`, or a folder's `index.ts` or `index.tsx`; a folder with no index,
 * or a path outside the screens test folder, counts nothing.  Throws, on its
 * first call, when a file can't be read or an import inside the folder
 * resolves to nothing.  Every job of a run reads the same commit, so each
 * weighs every file alike.
 */
export const weightIn = (folder: string): ((file: string) => number) => {
  let weights: ReadonlyMap<string, number> | undefined;
  const isFile = (path: string) => {
    try {
      return statSync(join(folder, path)).isFile();
    } catch {
      return false;
    }
  };
  const resolve = (from: string, spec: string): string | undefined => {
    const path = posix.join(posix.dirname(from), spec);
    if (!path.startsWith(`${SCREENS_TESTS}/`)) return undefined;
    const found = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`, `${path}/index.tsx`].find(
      isFile,
    );
    if (found !== undefined) return found;
    if (existsSync(join(folder, path))) return undefined;
    throw new Error(`${from} imports ${spec}, which isn't there`);
  };
  const importsOf = (file: string): ReadonlyArray<string> =>
    [...readFileSync(join(folder, file), "utf8").replace(COMMENTS, "").matchAll(RELATIVE_IMPORT)]
      .map((m) => resolve(file, m[1] ?? m[2] ?? ""))
      .filter((m) => m !== undefined);
  const weigh = (): ReadonlyMap<string, number> => {
    const files = testFilesIn(folder);
    const imports = new Map<string, ReadonlyArray<string>>();
    const reached = new Map(
      files.map((file) => {
        const seen = new Set([file]);
        for (const f of seen) {
          if (!imports.has(f)) imports.set(f, importsOf(f));
          for (const m of imports.get(f) ?? []) seen.add(m);
        }
        return [file, seen] as const;
      }),
    );
    const reachers = new Map<string, number>();
    for (const seen of reached.values())
      for (const m of seen) reachers.set(m, (reachers.get(m) ?? 0) + 1);
    const size = (f: string) => statSync(join(folder, f)).size;
    return new Map(
      [...reached].map(([file, seen]) => [
        file,
        [...seen]
          .filter((m) => m === file || (reachers.get(m) ?? 0) < files.length / 2)
          .reduce((t, m) => t + size(m), 0),
      ]),
    );
  };
  return (file) => {
    weights ??= weigh();
    const w = weights.get(file);
    if (w === undefined) throw new Error(`${file} is no screens test file`);
    return w;
  };
};

/**
 * `files` split between the queue's jobs that run screens tests.  Heaviest
 * first, each goes to the job with the least work, a file's `weight` standing
 * for its time, each job starting with its `HEAD_START`.  The same files give
 * the same split, so each job works out its own.  Asks `weight` once a file.
 */
export const sharesOf = (
  files: ReadonlyArray<string>,
  weight: (file: string) => number,
): Readonly<Record<Share, ReadonlyArray<string>>> => {
  const [a = [], b = [], c = []] = spread(files, weight, [
    HEAD_START.a,
    HEAD_START.b,
    HEAD_START.c,
  ]);
  return { a, b, c };
};

/** `files` split as `sharesOf` says between as many jobs as `starts` has, each one's head start. */
const spread = (
  files: ReadonlyArray<string>,
  weight: (file: string) => number,
  starts: ReadonlyArray<number>,
): ReadonlyArray<ReadonlyArray<string>> => {
  const weights = new Map(files.map((f) => [f, weight(f)]));
  const w = (f: string) => weights.get(f) ?? 0;
  const all = files.reduce((t, f) => t + w(f), 0);
  const jobs = starts.map((start) => ({ work: start * all, files: [] as Array<string> }));
  for (const f of files.toSorted((x, y) => w(y) - w(x) || x.localeCompare(y))) {
    const least = jobs.reduce((l, j) => (j.work < l.work ? j : l));
    least.files.push(f);
    least.work += w(f);
  }
  return jobs.map((j) => j.files);
};

/**
 * The screens test files one job of a run runs (check.yml's `shard`): its
 * share of `every` (`sharesOf`), the third of eight even shares for `3/8`,
 * as GitHub's jobs take them, none for `none`, a Windows job's, or
 * undefined, meaning every one, with no share.  Throws for a share there
 * isn't, and when `weight` does: its job then runs every one, so a system's
 * files still all run, some twice.
 */
export const shareOf = (
  every: ReadonlyArray<string>,
  shard: string | undefined,
  weight: (file: string) => number,
): ReadonlyArray<string> | undefined => {
  if (shard === undefined) return undefined;
  if (shard === "none") return [];
  const [, nth, of] = /^([1-9]\d?)\/([1-9]\d?)$/.exec(shard) ?? [];
  if (Number(nth) <= Number(of))
    return spread(every, weight, Array<number>(Number(of)).fill(0))[Number(nth) - 1];
  if (shard !== "a" && shard !== "b" && shard !== "c") throw new Error(`no share ${shard}`);
  return sharesOf(every, weight)[shard];
};
