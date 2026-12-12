// A step of `check:static`: no script or package starts `pnpm`, `npm` or
// `npx` by calling `spawn` or `execFile` on its name.  On Windows they are
// `.cmd` files only a shell runs, so such a call fails there with ENOENT
// (`staticCheck` and `relatedTests` of `pnpm land` both did); scripts/launch.ts
// holds the one way that works on every OS.
//
//   node scripts/launch-check.ts      check every tracked source file
//
// What it reads is the call itself: a spawn-family function whose first
// argument, or first array element, is the program's name as a string.  A
// program held in a variable, such as scripts/red.ts's `run`, is the
// caller's to start through `launch`.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";

const CALL =
  /\b(?:spawn|spawnSync|execFile|execFileSync|fork)\(\s*(?:\[\s*)?["'`](?:pnpm|npm|npx)(?:\.cmd)?["'`]/g;

/** The files that hold the way or check for it, whose text names the calls it refuses. */
const OWN = new Set([
  "scripts/launch.ts",
  "scripts/launch-check.ts",
  "scripts/launch-check.test.ts",
]);

/** Each `path:line` in `files` (path to text) that starts pnpm, npm or npx by name, apart from the files that hold the way. */
export const directLaunches = (files: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Object.entries(files)
    .filter(([path]) => !OWN.has(path))
    .flatMap(([path, text]) =>
      [...text.matchAll(CALL)].map((m) => `${path}:${text.slice(0, m.index).split("\n").length}`),
    );

if (process.argv[1] === import.meta.filename) {
  const tracked = execFileSync(
    "git",
    ["ls-files", "-z", "--", "scripts", "packages", "*.ts", "*.mjs", "*.js"],
    { encoding: "utf8" },
  )
    .split("\0")
    .filter((f) => /\.(?:ts|tsx|mjs|js)$/.test(f) && fs.existsSync(f));
  const found = directLaunches(
    Object.fromEntries(tracked.map((f) => [f, fs.readFileSync(f, "utf8")])),
  );
  if (found.length > 0) {
    console.error(
      `pnpm, npm and npx are .cmd files on Windows, which only a shell runs: start them with launch() or pnpmSync() from scripts/launch.ts, not by name, at\n  ${found.join("\n  ")}`,
    );
    process.exit(1);
  }
}
