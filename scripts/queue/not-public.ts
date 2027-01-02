// The fixes that may not go public before their release is out, as people
// listed them: a second net under the mark a branch joins with
// (`Entry.notPublic`), for one that joined without it, squashed or reworded.
//
// The list would tell of the holes it is about, so it is read from a file
// outside the repository, which every tool that sends work to GitHub reads.
// One entry a line; `#` lines and blank ones are skipped:
//
//   <a commit's title>       that commit, and any whose message holds the title
//   commit <hash>            everything built on that commit
//   words <expression>       any message, new file's name or added line that
//                            this regular expression matches
//   cleared <hash>           a commit that was read and may go, though its
//                            message or its lines are a listed one's
//   nothing                  in place of the first three: no fix waits
//
// Any other line, a list with no entry, and a title or a hash that names no
// commit of this clone let nothing out: each may be a fix this can't look for.
// So an entry goes off the list before its commit goes out of the clone.  A
// title speaks for every commit that has it: where a draft has the title too,
// list the fix's hash beside it, or the draft alone may be left to look for.
//
// A listed commit is also known by the lines it adds, so a copy of it is found
// under another title, in several commits or in files of other names.  Not
// found are lines under 10 characters, one or two lines put into another file,
// one that only takes lines out or was written anew line by line, and what a
// binary file holds: the mark at the join is what holds those.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { git, gitOk } from "../git.ts";

/** Where `notPublic` reads the list by default. */
export const NOT_PUBLIC_FILE = join(homedir(), ".config", "arroxy", "not-public");

interface Listed {
  readonly subjects: ReadonlySet<string>;
  readonly commits: ReadonlyArray<string>;
  readonly words: ReadonlyArray<RegExp>;
  readonly cleared: ReadonlyArray<string>;
}

/** A commit's title as this repository writes them, so a mistyped entry isn't taken for one. */
const TITLE = /^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(\([^()]+\))?!?: \S/;

/** `text` with each break and run of spaces as one space: a title may be wrapped. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The list in `file`; throws when it can't be read, a line of it can't be told or it is empty without saying so. */
const listIn = (file: string): Listed => {
  const subjects = new Set<string>();
  const commits: Array<string> = [];
  const words: Array<RegExp> = [];
  const cleared: Array<string> = [];
  let nothing = false;
  for (const l of readFileSync(file, "utf8")
    .split("\n")
    .map((x) => x.trim())) {
    if (l === "" || l.startsWith("#")) continue;
    const [, word, rest = ""] = /^(commit|cleared|words)\s+(.+)$/.exec(l) ?? [];
    if (word === "words") words.push(new RegExp(rest, "i"));
    else if (word !== undefined && /^[0-9a-f]{40}$/.test(rest))
      (word === "commit" ? commits : cleared).push(rest);
    else if (l === "nothing") nothing = true;
    else if (TITLE.test(l)) subjects.add(oneLine(l));
    else throw new Error(`a line of ${file} is no entry of it: ${l}`);
  }
  if (nothing === subjects.size + commits.length + words.length > 0)
    throw new Error(
      nothing ? `${file} says "nothing" beside its entries` : `${file} is empty: "nothing" says so`,
    );
  return { subjects, commits, words, cleared };
};

type Lines = ReadonlyMap<string, ReadonlySet<string>>;

interface Added {
  /** The names of the files it makes, a renamed one's new name too. */
  readonly files: ReadonlyArray<string>;
  /** Each line it adds, with its file. */
  readonly lines: ReadonlyArray<{ readonly path: string; readonly line: string }>;
}

/** What `patch` adds. */
const addedIn = (patch: string): Added => {
  const files: Array<string> = [];
  const lines: Array<{ path: string; line: string }> = [];
  let path = "";
  let inHunk = false;
  for (const l of patch.split("\n")) {
    if (l.startsWith("diff --git ")) {
      inHunk = false;
      path = l.slice("diff --git ".length);
    } else if (l.startsWith("@@ ")) inHunk = true;
    else if (inHunk) {
      if (l.startsWith("+")) lines.push({ path, line: l.slice(1).trim() });
    } else if (l.startsWith("new file mode ")) files.push(path);
    else if (l.startsWith("+++ b/")) path = l.slice(6).replace(/\t$/, "");
  }
  return { files, lines };
};

/** `added`'s lines by file, but for brackets and other short ones, which are in every file. */
const telling = (added: ReadonlyArray<Added>): Lines => {
  const files = new Map<string, Set<string>>();
  for (const { path, line } of added.flatMap((a) => a.lines)) {
    if (line.length < 10 || !/[a-z0-9]{3}/i.test(line)) continue;
    files.set(path, (files.get(path) ?? new Set()).add(line));
  }
  return files;
};

const PATCH = ["-p", "--unified=0", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color"];

/** Files whose every line may well be in another change too. */
const COMMON = /(^|\/)test\/|\.test\.|^release-notes\/|\/locales\//;

/** The commits of `base..tip`, oldest first, each as a push publishes it. */
const commitsIn = (cwd: string, base: string, tip: string) => {
  const parts = git(
    [
      "-c",
      "core.quotePath=false",
      "log",
      "--reverse",
      "--format=%x00%H%n%B%x00",
      ...PATCH,
      `${base}..${tip}`,
    ],
    cwd,
  )
    .split("\0")
    .slice(1);
  return Array.from({ length: Math.ceil(parts.length / 2) }, (_, i) => {
    const [head = "", patch] = parts.slice(2 * i, 2 * i + 2);
    const [sha = "", ...message] = head.split("\n");
    if (!/^[0-9a-f]{40}$/.test(sha) || patch === undefined)
      throw new Error(`the commits after ${base.slice(0, 10)} can't be told apart`);
    return { sha, message: message.map((l) => l.trim()), added: addedIn(patch) };
  });
};

/** The fewest lines of a listed commit that tell of it in other files than its own. */
const ELSEWHERE_LEAST = 3;

/**
 * Why the commits `base..tip` may not go public yet, by the list in `file`, if
 * they may not, a later one taking a line out again or not, since a push
 * publishes each: one is or stands on a listed commit, or has its title in its
 * message, as a squash or a revert does; one says what the list's words name;
 * or together they add half of what a listed commit adds, or all it adds to
 * one source file, not counting what GitHub's `main` has or had.  Throws when
 * it can't tell, a missing list included.
 */
export const notPublic = (
  cwd: string,
  { base, tip, main }: Readonly<Record<"base" | "tip" | "main", string>>,
  file = NOT_PUBLIC_FILE,
): string | undefined => {
  const listed = listIn(file);
  const gone = listed.commits.find((c) => !gitOk(["cat-file", "-e", `${c}^{commit}`], cwd));
  if (gone !== undefined) throw new Error(`${gone} is listed, and this clone doesn't have it`);
  const titled = git(["log", "--all", "--format=%H %s"], cwd)
    .split("\n")
    .map((l) => ({ sha: l.slice(0, 40), title: oneLine(l.slice(41)) }))
    .filter((c) => listed.subjects.has(c.title));
  const lost = [...listed.subjects].find((x) => !titled.some((c) => c.title === x));
  if (lost !== undefined) throw new Error(`"${lost}" is listed, and no commit here has that title`);

  const within = (c: string, rev: string) => gitOk(["merge-base", "--is-ancestor", c, rev], cwd);
  const below = listed.commits.find((c) => within(c, tip) && !within(c, base));
  if (below !== undefined) return `it stands on ${below.slice(0, 10)}, which is listed`;
  const own = commitsIn(cwd, base, tip);
  const telltale = (text: string) => listed.words.some((w) => w.test(text));
  for (const { sha, message, added } of own) {
    const short = sha.slice(0, 10);
    const whole = oneLine(message.join("\n"));
    const title = [...listed.subjects].find((x) => whole.includes(x));
    if (title !== undefined && !listed.cleared.includes(sha)) return `${short} is listed: ${title}`;
    if (telltale(whole)) return `the message of ${short} tells of a listed fix`;
    if (added.files.some(telltale)) return `the name of a file ${short} adds tells of a listed fix`;
    const line = added.lines.find((l) => telltale(l.line));
    if (line !== undefined) return `a line ${short} adds to ${line.path} tells of a listed fix`;
  }

  const adds = telling(own.map((c) => c.added));
  /** The files `base..tip` adds a line to. */
  const places = new Map<string, Array<string>>();
  for (const [path, lines] of adds)
    for (const l of lines) places.set(l, [...(places.get(l) ?? []), path]);
  const patchOf = (sha: string) =>
    telling([
      addedIn(git(["-c", "core.quotePath=false", "show", "--format=", ...PATCH, sha], cwd)),
    ]);
  /** Wherever it stands, as a listed commit's lines are found in any file. */
  const cleared = new Set(
    listed.cleared.flatMap((sha) => [...patchOf(sha).values()].flatMap((lines) => [...lines])),
  );
  /** What `main` has had in a file: looked up only for a line that would refuse the stack. */
  const onceThere = new Map<string, ReadonlySet<string>>();
  const wasPublic = (path: string, line: string): boolean => {
    const had =
      onceThere.get(path) ??
      telling([
        addedIn(
          git(
            [
              "-c",
              "core.quotePath=false",
              "log",
              "--first-parent",
              "--format=",
              ...PATCH,
              main,
              "--",
              path,
            ],
            cwd,
          ),
        ),
      ]).get(path) ??
      new Set<string>();
    onceThere.set(path, had);
    return had.has(line);
  };
  const held = new Set([...titled.map((c) => c.sha), ...listed.commits]);
  for (const sha of listed.cleared) held.delete(sha);
  for (const sha of held) {
    const patch = [...patchOf(sha)].map(([path, lines]) => ({
      path,
      lines: [...lines].filter((l) => !cleared.has(l)),
    }));
    if (!patch.some((f) => f.lines.some((l) => places.has(l)))) continue;
    const files = patch.map(({ path, lines }) => {
      const open = lines.filter((l) => !wasPublic(path, l));
      return {
        path,
        open: open.length,
        same: open.filter((l) => adds.get(path)?.has(l) === true).length,
        // A line `main` has where it is added now tells nothing either.
        anywhere: open.filter((l) => places.get(l)?.some((at) => !wasPublic(at, l)) === true)
          .length,
      };
    });
    for (const [by, least] of [
      ["same", 1],
      ["anywhere", ELSEWHERE_LEAST],
    ] as const) {
      const there = files.reduce((n, f) => n + f[by], 0);
      const all = files.reduce((n, f) => n + f.open, 0);
      const whole = files.some((f) => f[by] >= least && f[by] === f.open && !COMMON.test(f.path));
      if (whole || (there >= least && there * 2 >= all))
        return `it adds ${there} of the lines of ${sha.slice(0, 10)}, which is listed`;
    }
  }
  return undefined;
};
