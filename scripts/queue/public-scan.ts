// What a stack may not publish.  Each commit of a stack is scanned (by
// `pnpm land` and hosted-check.ts) before any push to GitHub, where a pushed commit counts as disclosed (a
// `queue/*` branch is public while it lives, and GitHub keeps unreachable
// commits).  A commit's message, the paths it adds or renames to, the lines
// it adds and the bytes of each binary file it adds or changes must hold
// nothing the private pattern matches: the maintainer's hosts, paths and
// machine names.  Its message, paths and lines must also hold no reference
// to a record outside the repository (refs-check.ts, `refs`), and its message
// none to a session or agent that worked on it (`WORK_IDS`).  A removed
// line is never a hit: taking a private name out must not be refused.
// A binary file's bytes are matched as they are, so text it compresses (a
// PNG's, a PDF's, a zip's) or stores as UTF-16 goes unseen.
//
// A message may also cite a commit by its hash only when the commit is on
// the public history: reachable from the stack's base and not from the
// private history kept before the public one began (`ARCHIVE`).  Any other
// hash names a commit no reader can open.
//
// The repository can't list the private names without publishing them, so
// the pattern is read from a file outside it (`PRIVATE_PATTERN_FILE`), which
// the release cut's check also reads, with `git grep -iP`: one regular
// expression per line, `#` lines and blank ones skipped, matched without
// regard to case.  With no file, an empty one or one that isn't a regular
// expression, every stack is unchecked, which refuses it.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { diffNames, git, gitOk } from "../git.ts";
import { refs } from "../refs-check.ts";

/** Where `publicScan` reads the private pattern by default. */
export const PRIVATE_PATTERN_FILE = join(homedir(), ".config", "arroxy", "private-pattern");

/** The private history, kept before the public one began; a commit reachable from it is private. */
export const ARCHIVE = "refs/remotes/forgejo/archive/pre-release-1";

/**
 * What a scan says: the lines of what may not go public (`hits`, empty when
 * all may), or why it couldn't tell (`unchecked`), which refuses as surely.
 */
export type ScanResult = { readonly hits: ReadonlyArray<string> } | { readonly unchecked: string };

/** The pattern in `file`, or why there is none to scan with. */
const patternIn = (file: string): RegExp | { readonly unchecked: string } => {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return {
      unchecked: `the private pattern ${file} is missing or unreadable: nothing goes public without it`,
    };
  }
  const parts = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  if (parts.length === 0) return { unchecked: `the private pattern ${file} lists nothing` };
  try {
    return new RegExp(parts.map((p) => `(?:${p})`).join("|"), "gi");
  } catch (e) {
    return {
      unchecked: `the private pattern ${file} isn't a regular expression: ${(e as Error).message}`,
    };
  }
};

/** What `pattern` and refs-check find in `text`; `path` is the file it is from, for refs-check's own exceptions. */
const found = (pattern: RegExp, text: string, path = "", refsToo = true): ReadonlyArray<string> => [
  ...(refsToo ? refs({ [path]: text }).map((r) => r.text) : []),
  ...[...text.matchAll(pattern)].map((m) => m[0]),
];

/**
 * The IDs of the sessions and agents that worked on a change: an agent's
 * (`a` and 16 hex digits), a session's UUID, a tool call's, a T3 thread's.
 * No reader can open one.  Matched in messages only, since code holds UUIDs
 * of its own; a commit's sha is never one of them.
 */
const WORK_IDS =
  /\ba[0-9a-f]{16}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\btoolu_[A-Za-z0-9]+|\bmcp:[a-z0-9:-]{6,}/gi;

/** What may not go public in a commit message. */
const inMessage = (pattern: RegExp, message: string): ReadonlyArray<string> => [
  ...found(pattern, message),
  ...[...message.matchAll(WORK_IDS)].map((m) => m[0]),
];

const gitLiteral = (args: ReadonlyArray<string>, cwd: string): string =>
  git(["--literal-pathspecs", "-c", "core.quotePath=false", ...args], cwd);

/** The lines `sha` adds to `path` (renamed from `from`), from its own diff, read after the first hunk header. */
const addedLines = (cwd: string, sha: string, path: string, from?: string): string => {
  const diff = gitLiteral(
    [
      "diff",
      "-M",
      "-U0",
      "--no-color",
      "--no-ext-diff",
      "--no-textconv",
      `${sha}^`,
      sha,
      "--",
      ...(from === undefined ? [] : [from]),
      path,
    ],
    cwd,
  );
  const hunks = diff.indexOf("\n@@");
  if (hunks < 0) return "";
  return diff
    .slice(hunks + 1)
    .split("\n")
    .filter((l) => l.startsWith("+"))
    .map((l) => l.slice(1))
    .join("\n");
};

const isBinary = (cwd: string, sha: string, path: string): boolean =>
  gitLiteral(["diff", "--numstat", "--no-textconv", `${sha}^`, sha, "--", path], cwd).startsWith(
    "-\t-\t",
  );

/**
 * What may not go public in commit message `message`, by the same rules
 * `publicScan` applies to each commit's message but the hash rule, which
 * needs the history; the private pattern read from `file`.
 */
export const messageScan = (message: string, file = PRIVATE_PATTERN_FILE): ScanResult => {
  const pattern = patternIn(file);
  return pattern instanceof RegExp ? { hits: inMessage(pattern, message) } : pattern;
};

/** A token that may be a commit's hash: 7 to 40 hex digits, a letter and a digit among them. */
const HASH = /\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*[0-9])[0-9a-f]{7,40}\b/gi;

/**
 * The hashes `message` cites of commits that aren't on the public history,
 * or undefined when it cites one and `ARCHIVE` is missing, so no one can
 * tell.  A token that names no commit in `cwd` is no hash.  `publicOf`
 * gives the public history's commits, read once per scan: a git process
 * per token was slow where processes are, as on Windows.
 */
const privateCites = (
  cwd: string,
  message: string,
  publicOf: () => ReadonlySet<string> | undefined,
): ReadonlyArray<string> | undefined => {
  const tokens = [...new Set([...message.matchAll(HASH)].map((m) => m[0]))].filter(
    (t) => !/^a[0-9a-f]{16}$/i.test(t),
  );
  if (tokens.length === 0) return [];
  // Every token at once: what names no commit is left out, not an error.
  const commits = git(
    ["rev-list", "--no-walk", "--ignore-missing", ...tokens.map((t) => `${t}^{commit}`)],
    cwd,
  )
    .split("\n")
    .filter((c) => c !== "");
  const cited = tokens.flatMap((t) => {
    const full = commits.find((c) => c.startsWith(t.toLowerCase()));
    return full === undefined ? [] : [{ t, full }];
  });
  if (cited.length === 0) return [];
  const pub = publicOf();
  if (pub === undefined) return undefined;
  return cited.filter((c) => !pub.has(c.full)).map((c) => c.t);
};

/**
 * What in the commits of `base..tip` in `cwd` may not go public, one line
 * each (`<sha10> its message: <match>`, `<sha10> <path>: <match>`), with the
 * private pattern read from `file`.
 */
export const publicScan = (
  cwd: string,
  base: string,
  tip: string,
  file = PRIVATE_PATTERN_FILE,
): ScanResult => {
  const pattern = patternIn(file);
  if (!(pattern instanceof RegExp)) return pattern;
  const shas = git(["rev-list", "--reverse", `${base}..${tip}`], cwd)
    .split("\n")
    .filter((s) => s !== "");
  const hits: Array<string> = [];
  // Reachable from base and not from the archive; undefined without it.
  let pub: ReadonlySet<string> | undefined | null = null;
  const publicOf = () =>
    (pub ??= gitOk(["rev-parse", "--verify", "--quiet", ARCHIVE], cwd)
      ? new Set(
          git(["rev-list", base, `^${ARCHIVE}`], cwd)
            .split("\n")
            .filter((c) => c !== ""),
        )
      : undefined);
  for (const sha of shas) {
    const at = (where: string) => (match: string) => `${sha.slice(0, 10)} ${where}: ${match}`;
    const message = git(["show", "-s", "--format=%B", sha], cwd);
    const cites = privateCites(cwd, message, publicOf);
    if (cites === undefined)
      return {
        unchecked: `${sha.slice(0, 10)} cites a commit, and ${ARCHIVE} is missing, so which commits are public can't be told: git fetch forgejo`,
      };
    hits.push(
      ...inMessage(pattern, message).map(at("its message")),
      ...cites.map(at("its message cites a commit not on the public history")),
      ...diffNames([`${sha}^`, sha], cwd)
        .filter((f) => f.status !== "D")
        .flatMap((f) =>
          (isBinary(cwd, sha, f.path)
            ? found(
                pattern,
                `${f.path}\n${gitLiteral(["cat-file", "blob", `${sha}:${f.path}`], cwd)}`,
                f.path,
                false,
              )
            : found(pattern, `${f.path}\n${addedLines(cwd, sha, f.path, f.from)}`, f.path)
          ).map(at(f.path)),
        ),
    );
  }
  return { hits };
};
