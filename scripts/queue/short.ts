// Which changes the app can't read, so a queue run that tests nothing else
// runs the short check: the source checks and the tests that read a changed
// file, on one Linux runner (check.yml, through `ci-gate.ts short`).
//
// The list is of what is allowed, so a file nobody thought about gets the
// full suite, and so does a stack with one such file in it.  A file goes on
// it only when no shipped package holds it and no other code reads or imports
// it, which short.test.ts checks; a test that reads one is found by its text and runs
// in the short check (join-tests.ts, `readersIn`).  LICENSE isn't here: every
// package holds it.

// What takes the README's and the site's pictures, run by hand.  Not the whole
// folder: Vite's config reads its core.ts, and `pnpm dev` its catalog.
const CAPTURE = [
  "finished.ts",
  "frame.ts",
  "readme-all.ts",
  "readme-banner.html",
  "readme-channel.html",
  "readme-hotkey.html",
  "readme-pages.ts",
  "readme-themes.ts",
  "readme-ways.html",
  "readme-ways.ts",
  "readme-words.json",
  "readme.ts",
  "screens.ts",
  "shots.ts",
  "website.ts",
  "window-frame.html",
].map((f) => `packages/renderer/dev/${f}`);

/**
 * The files, and the folders ending in `/`, that the app can't read: documents,
 * the README's pictures and the scripts that take them.
 */
export const OUT_OF_REACH: ReadonlyArray<string> = [
  "README.md",
  "ARCHITECTURE.md",
  "CONTRIBUTING.md",
  "DESIGN.md",
  "DONATE.md",
  "GLOSSARY.md",
  "build/banners/",
  "docs/",
  ...CAPTURE,
];

/** Whether `path` is one of `OUT_OF_REACH`, or in one of its folders. */
export const outOfReach = (path: string): boolean =>
  OUT_OF_REACH.some((o) => (o.endsWith("/") ? path.startsWith(o) : path === o));

/**
 * Whether a stack that changed `files` (removed ones, and a renamed one's old
 * path, included) gets the short check, and why, in a line for the run's log.
 * Not when it changed none: a stack whose files weren't found says nothing.
 */
export const shortFor = (
  files: ReadonlyArray<string>,
): { readonly short: boolean; readonly why: string } => {
  if (files.length === 0)
    return { short: false, why: "the full suite runs: no changed file found" };
  const reach = files.filter((f) => !outOfReach(f));
  const listed = (paths: ReadonlyArray<string>) =>
    `${paths.slice(0, 3).join(", ")}${paths.length > 3 ? ` and ${paths.length - 3} more` : ""}`;
  return reach.length === 0
    ? {
        short: true,
        why: `the short check runs, the source checks and the tests that read these files, as the app can't read them: ${listed(files)}`,
      }
    : { short: false, why: `the full suite runs: the app may read ${listed(reach)}` };
};
