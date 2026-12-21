// A step of `check:static`: the repository points only to what its readers
// can open.  A decision number (D12), an item number (O12), a planning doc
// kept outside it (DESIGN-NOTES.md, PRODUCT.md, DESIGN-PRINCIPLES.md), a
// numbered planning stage ("slice 5"), a private spec's part ("spec,
// commit 2, item 6", "the picker spec, B1") or a call made on one
// ("coordinator's call 3") names a record kept outside the repository, so a
// reader meets a pointer that leads nowhere; one wrapped across a comment's
// lines counts too.  A comment states its reason in words instead, or cites
// an architecture decision record by its path (docs/adr/0001-….md),
// ARCHITECTURE.md by its section, quoting the rule's lead when the section
// holds several, or a module by its file and the words or name it holds
// (`(tasks.ts, "Started values")`, `(choices.ts, \`choiceFields\`)`); a
// public spec, by its name and its section in words ("section 4.2").
//
//   node scripts/refs-check.ts          check the tracked files
//   node scripts/refs-check.ts --list   print each reference, as path:line text
//   node scripts/refs-check.ts --lower  set ALLOWED to today's count
//
// While the existing references are rewritten, the count may only fall:
// ALLOWED is the most the tree may hold, and a change that removes some
// lowers it with `--lower`.  Every cited ADR path and ARCHITECTURE.md
// section must exist, a citation's quoted words must be in the section it
// names (`ARCHITECTURE.md, Tasks, "Wants are stored"`), a module citation
// must name one tracked file (by its name, or by enough of its path when
// several share the name) that holds its quoted words or name, and no two
// ADRs share a number.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";

/** The most references the tree may hold; only `--lower` changes it. */
const ALLOWED = 0;

const PATTERNS: ReadonlyArray<RegExp> = [
  /\bD\d{1,3}\b/g,
  /\bO\d{1,4}\b/g,
  /DESIGN-NOTES/g,
  /DESIGN-PRINCIPLES/g,
  /\bPRODUCT\.md\b/g,
  /(?<![\w-])[Ss]lice \d+\b/g,
  /\bspec, (?:commit|items?) \d+/g,
  /\b[\w-]+ spec, (?:[A-Z]\d*|\d+)(?=[),;]| and )/g,
  /\bcoordinator's calls? \d+/g,
];

/**
 * Files never read: the check's own and the queue's public scan's test
 * (queue/public-scan.ts), whose text names what they refuse; the
 * lockfile, whose hashes match by chance; output captured from a real tool
 * or site, kept byte for byte.
 */
const skipped = (path: string): boolean =>
  path === "scripts/refs-check.ts" ||
  path === "scripts/refs-check.test.ts" ||
  path === "scripts/queue/public-scan.test.ts" ||
  path === "pnpm-lock.yaml" ||
  path.split("/").includes("captured");

/** One reference to a record outside the repository. */
export interface Ref {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

const lineAt = (text: string, index: number): number => text.slice(0, index).split("\n").length;

/** A line break, with the next line's comment marker and indent. */
const LINE_BREAK = /[ \t]*\r?\n[ \t]*(?:\/\/+|\*|#)?[ \t]*/g;

/**
 * `text` with each line break, and the next line's comment marker, folded
 * into one space, or into nothing after a hyphen, which rejoins a word
 * wrapped at it; `at` says where each of its characters was in `text`.
 */
const unwrappedAll = (
  text: string,
): { readonly text: string; readonly at: ReadonlyArray<number> } => {
  const out: Array<string> = [];
  const at: Array<number> = [];
  let last = "";
  let from = 0;
  const keep = (to: number) => {
    if (to > from) last = text[to - 1]!;
    out.push(text.slice(from, to));
    for (let i = from; i < to; i++) at.push(i);
  };
  for (const m of text.matchAll(LINE_BREAK)) {
    keep(m.index);
    if (last !== "-") {
      out.push(" ");
      last = " ";
      at.push(m.index);
    }
    from = m.index + m[0].length;
  }
  keep(text.length);
  return { text: out.join(""), at };
};

/** Every reference in `files` (path to text), by file and then position. */
export const refs = (files: Readonly<Record<string, string>>): ReadonlyArray<Ref> =>
  Object.entries(files)
    .filter(([path]) => !skipped(path))
    .flatMap(([path, text]) => {
      const folded = unwrappedAll(text);
      return PATTERNS.flatMap((re) =>
        [...folded.text.matchAll(re)].map((m) => ({ index: folded.at[m.index]!, text: m[0] })),
      )
        .sort((a, b) => a.index - b.index)
        .map((m) => ({ path, line: lineAt(text, m.index), text: m.text }));
    });

const ADR_FILE = /^docs\/adr\/(\d{4})-[a-z0-9-]+\.md$/;
const ADR_PATH = /docs\/adr\/\d{4}-[a-z0-9-]+\.md/g;
/** A sibling ADR named inside an ADR, such as "superseded by 0012-….md". */
const ADR_SIBLING = /(?<![\w/-])(\d{4}-[a-z0-9-]+\.md)/g;
const SECTION_CITE = /ARCHITECTURE\.md,/g;
/** A module citation's file, as in `(tasks.ts, "Started values")`, before its quote. */
const MODULE_CITE = /\(\s*`?([\w.-]+(?:\/[\w.-]+)*\.(?:ts|tsx|js|cjs|mjs|md|sh|ya?ml|json))`?,\s*/g;

/** The text after `index` with comment markers and line breaks folded into single spaces. */
const unwrapped = (text: string, index: number, length = 200): string =>
  text
    .slice(index, index + length)
    .replace(/\s*\n\s*(?:\/\/+|\*|#)?\s*/g, " ")
    .replace(/\s+/g, " ");

/** Markdown text with its emphasis marks dropped and its white space folded into single spaces. */
const plain = (text: string): string => text.replace(/\*\*/g, "").replace(/\s+/g, " ");

/** Whether `body` holds the words of `quote`, an ellipsis in it standing for any words. */
const quotes = (body: string, quote: string): boolean => {
  let from = 0;
  for (const piece of plain(quote)
    .split("…")
    .map((p) => p.trim())) {
    if (piece === "") continue;
    const at = body.indexOf(piece, from);
    if (at === -1) return false;
    from = at + piece.length;
  }
  return true;
};

/**
 * The tracked file a module citation names, from the files whose path is
 * `named` or ends in `/named`: the one that `holds` what it quotes, or of
 * several, the one in the citing file's own package (`packages/<name>/`, or
 * the tree outside `packages/`).  Otherwise why it names none: no file of
 * that name, none that holds the quote, or several that do.
 */
const citedFile = (
  paths: ReadonlyArray<string>,
  named: string,
  from: string,
  holds: (path: string) => boolean,
): { readonly file: string } | { readonly why: "none" | "unheld" | ReadonlyArray<string> } => {
  const all = paths.filter((p) => p === named || p.endsWith(`/${named}`));
  if (all.length === 0) return { why: "none" };
  const holding = all.filter(holds);
  if (holding.length === 1) return { file: holding[0]! };
  if (holding.length === 0) return { why: "unheld" };
  const home = (p: string) => (p.startsWith("packages/") ? p.split("/", 2).join("/") : "");
  const near = holding.filter((p) => home(p) === home(from));
  return near.length === 1 ? { file: near[0]! } : { why: holding };
};

/**
 * Each pointer in `files` that leads nowhere: an ADR path with no file, an
 * ARCHITECTURE.md section citation that names no section heading (`## …`)
 * of it or quotes words that section doesn't hold, a module citation
 * (`(file.ts, "words")` or `(file.ts, \`name\`)`) that names no one file
 * or quotes what it doesn't hold, and two ADRs sharing a number.
 */
export const broken = (files: Readonly<Record<string, string>>): ReadonlyArray<string> => {
  const paths = new Set(Object.keys(files));
  const out: Array<string> = [];
  const byNumber = new Map<string, Array<string>>();
  for (const path of paths) {
    const m = ADR_FILE.exec(path);
    if (m !== null) byNumber.set(m[1]!, [...(byNumber.get(m[1]!) ?? []), path]);
  }
  for (const [n, same] of byNumber)
    if (same.length > 1) out.push(`ADRs share the number ${n}: ${same.sort().join(", ")}`);
  const architecture = files["ARCHITECTURE.md"];
  const bodies = new Map<string, string>();
  for (const part of `\n${architecture ?? ""}`.split("\n## ").slice(1)) {
    const end = part.indexOf("\n");
    const title = (end === -1 ? part : part.slice(0, end)).trim();
    bodies.set(title, end === -1 ? "" : plain(part.slice(end)));
  }
  const sections = [...bodies.keys()].sort((a, b) => b.length - a.length);
  const tracked = [...paths];
  const folded = new Map<string, string>();
  const foldedText = (path: string) => {
    let t = folded.get(path);
    if (t === undefined) folded.set(path, (t = plain(unwrappedAll(files[path] ?? "").text)));
    return t;
  };
  for (const [path, text] of Object.entries(files)) {
    if (skipped(path)) continue;
    const at = (i: number) => `${path}:${lineAt(text, i)}`;
    for (const m of text.matchAll(ADR_PATH))
      if (!paths.has(m[0])) out.push(`${at(m.index)}: ${m[0]} doesn't exist`);
    if (ADR_FILE.test(path))
      for (const m of text.matchAll(ADR_SIBLING))
        if (!paths.has(`docs/adr/${m[1]}`))
          out.push(`${at(m.index)}: docs/adr/${m[1]} doesn't exist`);
    for (const m of text.matchAll(SECTION_CITE)) {
      const after = unwrapped(text, m.index + m[0].length).trimStart();
      const named = sections.find(
        (s) => after.startsWith(s) && !/^[\p{L}\d]/u.test(after.slice(s.length)),
      );
      if (named === undefined) {
        out.push(
          architecture === undefined
            ? `${at(m.index)}: cites ARCHITECTURE.md, which doesn't exist`
            : `${at(m.index)}: "ARCHITECTURE.md, ${after.slice(0, 40)}…" names none of its sections`,
        );
        continue;
      }
      const quoted = /^,\s*"([^"]+)"/.exec(after.slice(named.length));
      if (quoted !== null && !quotes(bodies.get(named)!, quoted[1]!))
        out.push(`${at(m.index)}: ARCHITECTURE.md, ${named} doesn't say "${quoted[1]}"`);
    }
    for (const m of text.matchAll(MODULE_CITE)) {
      const after = unwrapped(text, m.index + m[0].length, 400);
      const quote = /^"([^"]+)"/.exec(after)?.[1];
      // A name in backticks is an identifier; a file name there lists files.
      const name = quote === undefined ? /^`([A-Za-z_$][\w$]*)`/.exec(after)?.[1] : undefined;
      if (quote === undefined && name === undefined) continue;
      const named = m[1]!;
      const cited = quote !== undefined ? `"${quote}"` : `\`${name}\``;
      const holds = (file: string) =>
        quote !== undefined
          ? quotes(foldedText(file), quote)
          : new RegExp(`(?<![\\w$])${name!.replace(/\$/g, "\\$")}(?![\\w$])`).test(
              files[file] ?? "",
            );
      const found = citedFile(tracked, named, path, holds);
      if ("file" in found) continue;
      out.push(
        found.why === "none"
          ? `${at(m.index)}: ${named} names no tracked file`
          : found.why === "unheld"
            ? `${at(m.index)}: no ${named} holds ${cited}`
            : `${at(m.index)}: ${found.why.length} files named ${named} hold ${cited} (${found.why.join(", ")}); give enough of its path`,
      );
    }
  }
  return out;
};

/** The verdict on a tree holding `count` references, each problem one line; none when it passes. */
export const verdict = (
  count: number,
  allowed: number,
  problems: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...(count > allowed
    ? [
        `The tree holds ${count} references to records outside the repository, ${count - allowed} more than the ${allowed} allowed.  ` +
          "Say the reason in words instead, or cite an ADR by its path or ARCHITECTURE.md by its section; " +
          "`node scripts/refs-check.ts --list` prints each one.",
      ]
    : []),
  ...problems,
];

if (process.argv[1] === import.meta.filename) {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((f) => f !== "" && fs.existsSync(f) && fs.statSync(f).isFile());
  const files = Object.fromEntries(
    tracked.flatMap((f) => {
      const bytes = fs.readFileSync(f);
      return bytes.includes(0) ? [] : [[f, bytes.toString("utf8")] as const];
    }),
  );
  const found = refs(files);
  if (process.argv.includes("--list")) {
    for (const r of found) console.log(`${r.path}:${r.line} ${r.text}`);
  } else if (process.argv.includes("--lower")) {
    if (found.length > ALLOWED) {
      console.error(
        `The tree holds ${found.length} references, more than the ${ALLOWED} allowed; ALLOWED only falls.`,
      );
      process.exit(1);
    }
    const self = import.meta.filename;
    fs.writeFileSync(
      self,
      fs
        .readFileSync(self, "utf8")
        .replace(/^const ALLOWED = \d+;$/m, `const ALLOWED = ${found.length};`),
    );
    console.log(`ALLOWED is now ${found.length}.`);
  } else {
    const lines = verdict(found.length, ALLOWED, broken(files));
    if (lines.length > 0) {
      console.error(lines.join("\n"));
      process.exit(1);
    }
    if (found.length < ALLOWED)
      console.log(
        `${found.length} references, under the ${ALLOWED} allowed: \`node scripts/refs-check.ts --lower\` keeps them from coming back.`,
      );
  }
}
