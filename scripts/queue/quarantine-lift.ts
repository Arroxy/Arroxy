// A branch that lifts a test's quarantine (CONTRIBUTING.md, Tests: a `// quarantine:`
// comment above a skip) joins only after the test passed LIFT_PASSES times on
// the runner kind it was quarantined for, which `pnpm land` runs through
// manual.yml (queue/tools-check.ts).  The Profiles test's Windows quarantine
// was lifted after a pass on a Mac, and the test failed on Windows again in
// two runs that stopped the queue.
//
// A lift is read from the test file as it was and as it is, not from a diff,
// whose lines hold the name of a test only when they change: a quarantine
// comment that the file no longer has, with the skip under it in the old file.

import { posix } from "node:path";

/** How many times in a row a test must pass on its runner before its quarantine is lifted. */
export const LIFT_PASSES = 10;

/** Where a quarantined test was skipped, as manual.yml's runners are told apart. */
export type LiftRunner = "docker" | "windows" | "macos" | "unknown";

/** A quarantine a branch lifts. */
export interface Lift {
  /** The test file, as a repo path. */
  readonly file: string;
  /** The test's name, when the old skip names it as a plain string the file still holds; else the file's every test runs. */
  readonly name?: string;
  /**
   * The runner kind it was skipped on: Windows' for `process.platform === "win32"`,
   * macOS' for `"darwin"`, Linux's for `"linux"` or no condition; any other
   * condition can't be told, so it names none.
   */
  readonly runner: LiftRunner;
}

const COMMENT = /^[ \t]*\/\/ quarantine:[^\n]*$/gm;
// The declaration under a comment: its modifiers (`.skipIf(...)`, `.skip`) and its name.
const DECLARED =
  /^\s*(?:\/\/[^\n]*\n\s*)*(?:test|it|describe)((?:\.[A-Za-z]+(?:\((?:[^()]|\([^()]*\))*\))?)*)\(\s*(?:(["'`])((?:\\.|(?!\2)[^\\])*)\2)?/;
const ANY_DECLARED = new RegExp(`(?<![\\w.$])${DECLARED.source.slice(1)}`, "g");
const PLATFORM = /^(?:process\.platform\s*===\s*["'](win32|darwin|linux)["']|(windows))$/;
const RUNNERS = { win32: "windows", darwin: "macos", linux: "docker" } as const;

const runnerOf = (modifiers: string): LiftRunner => {
  const condition = /\.skipIf\(([\s\S]*)\)/.exec(modifiers)?.[1];
  if (condition !== undefined) {
    const m = PLATFORM.exec(condition.trim());
    const platform = (m?.[1] ?? (m?.[2] === undefined ? undefined : "win32")) as
      | keyof typeof RUNNERS
      | undefined;
    return platform === undefined ? "unknown" : RUNNERS[platform];
  }
  return /\.(?:runIf|todo|only|each|concurrent|sequential|fails)\b/.test(modifiers)
    ? "unknown"
    : "docker";
};

/** Whether `text` declares a test of this `name` with these `modifiers` (whitespace aside). */
const stillSkipped = (text: string, modifiers: string, name: string): boolean => {
  const squeezed = (s: string) => s.replace(/\s+/g, "");
  return [...text.matchAll(new RegExp(DECLARED.source.slice(1), "g"))].some(
    (d) => d[3] === name && squeezed(d[1] ?? "") === squeezed(modifiers),
  );
};

/**
 * Whether the test `name` was deleted between `before` and `after` rather than
 * renamed: `after` declares no test under a name `before` has not, so none can
 * be it.  False when a name in `after` can't be read.
 */
const deleted = (name: string, before: string, after: string): boolean => {
  const names = (text: string) => [...text.matchAll(ANY_DECLARED)].map((d) => d[3]);
  const old = new Set(names(before));
  return names(after).every((n) => n !== undefined && n !== name && old.has(n));
};

/**
 * The quarantines the test file `file` loses between `before` and `after`,
 * its text: each `// quarantine:` comment `before` has and `after` has not
 * (a comment moved keeps its text), with the test and runner the skip under
 * it in `before` names.  A test deleted with its comment lifts nothing: it
 * runs nowhere, and land's guard of removed tests asks why it went.
 */
export const liftedQuarantines = (
  file: string,
  before: string,
  after: string,
): ReadonlyArray<Lift> => {
  if (!posix.matchesGlob(file, "**/*.test.ts")) return [];
  const kept = new Map<string, number>();
  for (const m of after.matchAll(COMMENT)) kept.set(m[0].trim(), (kept.get(m[0].trim()) ?? 0) + 1);
  const lifts: Array<Lift> = [];
  for (const m of before.matchAll(COMMENT)) {
    const left = kept.get(m[0].trim()) ?? 0;
    if (left > 0) {
      kept.set(m[0].trim(), left - 1);
      continue;
    }
    const d = DECLARED.exec(before.slice(m.index + m[0].length));
    const name = d?.[3];
    // The comment reworded over a test the file still skips lifts nothing.
    if (name !== undefined && d?.[1] !== "" && stillSkipped(after, d?.[1] ?? "", name)) continue;
    if (name !== undefined && deleted(name, before, after)) continue;
    // A name the new file doesn't hold (renamed, or not a plain string) would
    // match no test, and a round with none passes: the file's every test runs.
    const readable =
      name !== undefined && d?.[2] !== "`" && !name.includes("\\") && after.includes(name);
    lifts.push({
      file,
      ...(readable ? { name } : {}),
      runner: runnerOf(d?.[1] ?? ""),
    });
  }
  return lifts;
};

/** The names of tests as manual.yml's `name` takes them: vitest's `-t` reads a regular expression. */
export const asPattern = (names: ReadonlyArray<string>): string =>
  names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
