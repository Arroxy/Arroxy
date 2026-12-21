// Which files a test file imports, directly or through what it imports, read
// from the source text at one commit: the queue's way to say that a failing
// test reaches a file a branch changed, with no checkout and no vitest run.
// And which test files read a file other than source from disk: the join's
// and the queue's screens plan's way to find the tests `vitest related` and
// the screens' `Shows:` lines can't, since no import names what they read.
// It follows what Vite follows in this repo: relative specifiers, a
// workspace package's `exports` (`@arroxy/<package>/<name>` is
// `packages/<package>/src/<name>.ts`) and the renderer's `@/` alias.  A
// specifier it can't place (a dependency, a Node built-in, a computed
// import) is no edge, so the closure can miss files but never invents one
// that isn't named in the text.

import { posix } from "node:path";

/** `import … from "x"`, `export … from "x"` and `import "x"`, with no type-only form: it leaves no import behind. */
const STATIC = /\b(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s*)?["']([^"']+)["']/g;
const DYNAMIC = /\bimport\(\s*["']([^"']+)["']\s*[,)]/g;

/** The specifiers `source` imports. */
export const specifiersOf = (source: string): ReadonlyArray<string> =>
  [...source.matchAll(STATIC), ...source.matchAll(DYNAMIC)].map((m) => m[1] ?? "");

/** Where a specifier written in `from` points, before an extension is tried; undefined for a dependency or built-in. */
const target = (from: string, spec: string): string | undefined => {
  if (spec.startsWith(".")) return posix.join(posix.dirname(from), spec);
  const pkg = /^@arroxy\/([^/]+)\/(.+)$/.exec(spec);
  if (pkg !== null) return `packages/${pkg[1]}/src/${pkg[2]}`;
  if (from.startsWith("packages/renderer/") && spec.startsWith("@/"))
    return `packages/renderer/src/${spec.slice(2)}`;
  return undefined;
};

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;

/** The files `path` may name: itself, or what a bundler's resolution adds to it. */
const candidates = (path: string): ReadonlyArray<string> => {
  if (SOURCE.test(path)) return [path];
  if (/\.(?:js|mjs|cjs)$/.test(path)) return [path.replace(/\.([mc])?js$/, ".$1ts")];
  return [`${path}.ts`, `${path}.tsx`, `${path}/index.ts`];
};

/** The files `text`, the source of `at`, imports, that exist (`exists`), as repo-relative paths. */
const edgesOf = (
  at: string,
  text: string,
  exists: (path: string) => boolean,
): ReadonlyArray<string> =>
  specifiersOf(text).flatMap((spec) => {
    const to = target(at, spec);
    const found = to === undefined ? undefined : candidates(to).find(exists);
    return found === undefined ? [] : [found];
  });

/**
 * Every file `file` reaches through imports, itself included, or, given
 * several, every file any of them reaches: `read` gives a repo-relative
 * path's text, or undefined when there is no such file.
 */
export const importClosure = (
  file: string | ReadonlyArray<string>,
  read: (path: string) => string | undefined,
): ReadonlySet<string> => {
  const seen = new Set<string>();
  const todo = typeof file === "string" ? [file] : [...file];
  while (todo.length > 0) {
    const at = todo.pop() ?? "";
    if (seen.has(at)) continue;
    const text = read(at);
    if (text === undefined) continue;
    seen.add(at);
    for (const to of edgesOf(at, text, (c) => read(c) !== undefined))
      if (!seen.has(to)) todo.push(to);
  }
  return seen;
};

/** The files `file` imports itself, not through others: `read` as `importClosure`'s. */
export const importsOf = (
  file: string,
  read: (path: string) => string | undefined,
): ReadonlyArray<string> => {
  const text = read(file);
  return text === undefined ? [] : edgesOf(file, text, (c) => read(c) !== undefined);
};

const TEST_FILE = /\.test\.(?:ts|tsx)$/;

/**
 * A file that nearly every test of a folder imports is that folder's
 * harness or a module all of it shares: a failure in any of its tests would
 * point at whoever changed it, so it is no evidence for one test.  This many
 * test files in the folder, at least, make a share (a folder of two tests
 * has no harness), and this share of them importing a file makes it one.
 */
export const MIN_SIBLINGS = 4;
export const SHARE = 0.9;

/**
 * Whether `changed` is shared across `file`'s folder: at least `MIN_SIBLINGS`
 * test files sit beside `file` (itself included) and at least `SHARE` of
 * them reach `changed` (`closureOf` gives the files a test file reaches).
 */
export const sharedBeside = (
  file: string,
  changed: string,
  paths: Iterable<string>,
  closureOf: (testFile: string) => ReadonlySet<string>,
): boolean => {
  const dir = posix.dirname(file);
  const siblings = [...paths].filter((p) => posix.dirname(p) === dir && TEST_FILE.test(p));
  if (siblings.length < MIN_SIBLINGS) return false;
  return siblings.filter((t) => closureOf(t).has(changed)).length >= SHARE * siblings.length;
};

/**
 * Whether `path` is source code, which a test reaches by importing it
 * (`importClosure`); any other file, a document, a catalog, a fixture or a
 * script, a test reaches only by reading it from disk (`readersOf`).
 */
export const isSource = (path: string): boolean => SOURCE.test(path);

/** A path a string literal spells: its fixed parts, with what an interpolation puts between them unknown. */
type Spelled = ReadonlyArray<string>;

const QUOTED = [/"((?:[^"\\\n]|\\.)*)"/g, /'((?:[^'\\\n]|\\.)*)'/g];
const RUNS = QUOTED.map((q) => new RegExp(`${q.source}(?:\\s*,\\s*${q.source})+`, "g"));
const TEMPLATE = /`([^`\n]*)`/g;
const INTERPOLATION = /\$\{[^}]*\}/;

/**
 * The paths `text` may spell: each quoted string; each run of them a call
 * gives as arguments, joined as `path.join` joins them
 * (`join(root, "i18n", "strict.json")`); and each template, its
 * interpolations left open (`${client}locales/ar.json`).
 */
const spelled = (text: string): ReadonlyArray<Spelled> => [
  ...QUOTED.flatMap((q) => [...text.matchAll(q)].map((m) => [m[1] ?? ""])),
  ...RUNS.flatMap((run, i) =>
    [...text.matchAll(run)].map((m) => [
      [...m[0].matchAll(QUOTED[i] ?? /$^/g)].map((q) => q[1] ?? "").join("/"),
    ]),
  ),
  ...[...text.matchAll(TEMPLATE)].map((m) => (m[1] ?? "").split(INTERPOLATION)),
];

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The most interpolations a template may hold and still name a path (`spells`). */
const MAX_OPEN = 4;

/** Whether a pattern of `parts`, its first anchored by `head`, matches `path` or a folder holding it. */
const matches = (head: string, parts: Spelled, path: string): boolean => {
  const body = [head, ...parts.map(escaped)].join(".*");
  return new RegExp(body.endsWith("/") ? body : `${body}(?=/|$)`).test(path);
};

/**
 * Whether `parts`, spelled in the file at `at`, names `path` or a folder
 * holding it.  One that starts with `./` or `../` is from `at`'s folder
 * (`new URL("../../../README.md", import.meta.url)`) or from the repo's
 * root, where tests run (`readFileSync("./README.md")`); a bare file name
 * is from either too (`join(root, "DONATE.md")`, `join(import.meta.dirname,
 * "pins.json")`); any other path may be from anywhere (`` `${root}/README.md` ``),
 * so it names every path that ends with it.  A word with no slash, an
 * interpolated one with none, and one whose fixed parts hold no name names
 * nothing: `"src"`, `` `${lang}.json` `` or `` `${dir}/${file}` `` would name
 * half the repo.  Nor does a template of more than `MAX_OPEN` interpolations,
 * whose pattern could backtrack for minutes on one path.
 */
const spells = (at: string, parts: Spelled, path: string): boolean => {
  if (parts.length > MAX_OPEN + 1) return false;
  const fixed = parts.join("");
  if (!fixed.includes("/") && (parts.length > 1 || !fixed.includes("."))) return false;
  if (!parts.some((p) => p.split("/").some((w) => w !== ".." && /\w{2}/.test(w)))) return false;
  const [first = "", ...rest] = parts;
  const fromHere = (relative: string) =>
    [posix.dirname(at), "."].some((dir) => {
      const from = posix.join(dir, relative);
      return (
        !from.startsWith("../") &&
        from !== ".." &&
        matches(`^${escaped(from === "./" ? "" : from)}`, rest, path)
      );
    });
  if (/^\.\.?\//.test(first)) return fromHere(first);
  if (parts.length === 1 && !first.includes("/")) return fromHere(first);
  if (first === "" && rest.length > 0) {
    const [next = "", ...after] = rest;
    return matches(`(?:^|/)${escaped(next.replace(/^\/+/, ""))}`, after, path);
  }
  return matches(`(?:^|/)${escaped(first.replace(/^\/+/, ""))}`, rest, path);
};

/**
 * Whether `text`, the source at `at`, names `path`, a file other than
 * source, in a string literal (`spells`): the sign that it reads it from
 * disk.  It can name a file it never reads (a test's made-up paths), which
 * costs a test run, never a miss.
 */
const namesFile = (at: string, text: string, path: string): boolean =>
  !isSource(path) && spelled(text).some((parts) => spells(at, parts, path));

/**
 * Whether `path` is a test's own code: a test file, a file under a `test/`
 * folder, or a fake or setup file beside the scripts it stands in for.  Only
 * these count as reading a file they name: product code and scripts name
 * paths as data far more often than they read them in a test (land.ts names
 * every workflow), and each would call for every test that imports it.
 */
const testSide = (path: string): boolean =>
  TEST_FILE.test(path) || /(?:^|\/)test\//.test(path) || /\.(?:fake|setup)\.ts$/.test(path);

/** Whether `text`, the source at `at`, imports `path`, a file other than source, such as a catalog. */
const importsFile = (at: string, text: string, path: string): boolean =>
  !isSource(path) &&
  specifiersOf(text).some((spec) => {
    const to = target(at, spec.replace(/\?.*$/, ""));
    return to !== undefined && posix.normalize(to) === path;
  });

/**
 * The test files among `texts`' keys (repo-relative paths to their source)
 * that read one of `changed` from disk, or import it where it isn't source:
 * they, or a file they import through any chain, import it or, being a
 * test's own code (`testSide`), name it in a string literal (`namesFile`).
 * `importClosure` follows only source, and `vitest related` no read, so
 * README.md reaches the test that holds README's What's coming to the app's
 * list only this way.  Source files in `changed` are left to those.
 */
export const readersOf = (
  texts: ReadonlyMap<string, string>,
  changed: ReadonlyArray<string>,
): ReadonlySet<string> => {
  const read = changed.filter((p) => !isSource(p));
  const found = new Set<string>();
  if (read.length === 0) return found;
  const importers = new Map<string, Array<string>>();
  const todo: Array<string> = [];
  for (const [at, text] of texts) {
    for (const to of edgesOf(at, text, (c) => texts.has(c)))
      importers.set(to, [...(importers.get(to) ?? []), at]);
    if (read.some((p) => importsFile(at, text, p) || (testSide(at) && namesFile(at, text, p))))
      todo.push(at);
  }
  const seen = new Set<string>();
  while (todo.length > 0) {
    const at = todo.pop() ?? "";
    if (seen.has(at)) continue;
    seen.add(at);
    if (TEST_FILE.test(at)) found.add(at);
    todo.push(...(importers.get(at) ?? []));
  }
  return found;
};

/**
 * Whether a change to `path` can change how a screen looks: the renderer's
 * source, and the client's text, which every screen shows; a source catalog
 * with its notes is no screen: the build of it is.
 */
export const drawsScreens = (path: string): boolean =>
  !path.endsWith(".source.json") &&
  (path.startsWith("packages/renderer/src/") ||
    path === "packages/client/src/text.ts" ||
    path.startsWith("packages/client/src/locales/"));

/** Where the renderer's source is. */
export const RENDERER_SRC = "packages/renderer/src/";

/**
 * The renderer's tests that walk its source folder from disk instead of
 * importing it, to hold every screen to a rule (a raw control, a physical
 * direction): any change to that source can fail them, and no import names
 * it, so neither `vitest related` nor the blame's imports reach them.  A test
 * that reads a few named files (design-tokens.test.ts reads `index.css` and
 * DESIGN.md) is no scan: a change elsewhere in the source can't fail it.
 */
export const RENDERER_SOURCE_SCANS: ReadonlyArray<string> = [
  "packages/renderer/test/controls.test.ts",
  "packages/renderer/test/layout.test.ts",
];

/** Whether a change to `changed` can fail `file`, a test that scans the renderer's source (`RENDERER_SOURCE_SCANS`). */
export const scansChange = (file: string, changed: string): boolean =>
  RENDERER_SOURCE_SCANS.includes(file) && changed.startsWith(RENDERER_SRC);

/**
 * Whether a change to `changed` can fail the test `file` without either
 * importing the other: a screens test drives the whole renderer in a
 * browser, so it runs whatever a branch changed that draws screens
 * (`drawsScreens`), and a test that scans the renderer's source reads all
 * of it (`scansChange`); no import of their own names either.
 */
export const runsRenderer = (file: string, changed: string): boolean =>
  (screensTest(file) && drawsScreens(changed)) || scansChange(file, changed);

/** Whether `file` is a screens test, which drives the whole renderer in a browser. */
export const screensTest = (file: string): boolean =>
  /^packages\/renderer\/test\/screens\/.+\.test\.tsx?$/.test(file);
