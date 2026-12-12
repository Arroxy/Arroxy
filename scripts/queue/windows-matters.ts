// Whether a branch's change touches what Windows does differently, so that
// the join runs the real-tool tests its changes reach on Windows too, not on
// Linux alone (queue/tools-check.ts).  A branch the rule clears runs them on
// Linux only; the queue run's own Windows jobs still gate every landing, so
// a wrong clearance costs one stack's run, never a bad `next`.
//
// The rule, from the files the branch changed (added, modified, deleted, and
// both names of a rename).  The branch is cleared only when every one of
// them is
//  - prose (`*.md`), or
//  - a `.ts`, `.tsx`, `.css` or `.json` file under `packages/` other than a
//    `package.json`, a `tsconfig*.json` or a file of `packages/blackbox`,
//    `packages/journey` and `packages/os` (the black-box suite, the real-tool
//    journeys and the process layer), whose text, as the branch leaves it
//    and as it was before, matches none of `MARKERS`: file paths and where
//    the OS puts things, deleting, renaming or unpacking files, spawned
//    processes, and the shell tools Windows lacks or names differently.
// Anything else needs Windows: dependencies, lockfiles, workflows, scripts,
// configs, binaries and any file the caller couldn't read.  The markers are
// words in the text, not a parse, so a file that only names one in a comment
// needs Windows too: when unsure, the rule errs toward running there.

/** What in a file's text says it deals with what Windows does differently. */
export const MARKERS: ReadonlyArray<RegExp> = [
  // Files, paths and the places the OS keeps things.
  /\bnode:(?:fs|path|os|url|zlib)\b|\bfs\/promises\b|\bwin32\b|\.exe\b|\b[A-Za-z]:\\|\bprocess\.platform\b/,
  /\b(?:homedir|tmpdir|realpath|cwd|sep|pathToFileURL|fileURLToPath|mkdtemp|symlink|chmod)\b/,
  // Deleting, renaming and unpacking.
  /\b(?:rm|rmSync|rmdir|unlink|rename|tar|unzip|zip|unpack)\b/,
  // Spawned processes and shell tools.
  /\b(?:child_process|execa|spawn\w*|execFile|execSync|kill|taskkill|powershell|git|bash|sh)\b/,
  // Code that says it is about Windows.
  /\bWindows\b/,
];

const SOURCE = /\.(?:ts|tsx|css|json)$/;
const CONFIG =
  /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json)$|^packages\/(?:blackbox|journey|os)\//;

/**
 * Whether `paths`, the files a branch changed, need the Windows run.  `read`
 * gives a file's text on one side of the change, `before` or `after` it, or
 * undefined where the file isn't there on that side or can't be read.
 */
export const touchesWindows = (
  paths: ReadonlyArray<string>,
  read: (path: string, side: "before" | "after") => string | undefined,
): boolean =>
  paths.some((p) => {
    if (p.endsWith(".md")) return false;
    if (!p.startsWith("packages/") || !SOURCE.test(p) || CONFIG.test(p)) return true;
    const texts = [read(p, "before"), read(p, "after")];
    // A file in neither side is one the caller couldn't read.
    if (texts.every((t) => t === undefined)) return true;
    return texts.some((t) => t !== undefined && MARKERS.some((m) => m.test(t)));
  });

/** Why a branch joins without the Windows run, as the queue's log and the caller say it. */
export const NOT_RELEVANT = "its change touches nothing Windows does differently";
