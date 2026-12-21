// The removed-test guard, a step of the CI gate.  Agents write this repo's
// code and its tests, and the easiest way to make a failing test pass is to
// delete or weaken it.  This lists, in plain words, what a range of commits
// takes away from the tests, and fails unless the range's commit messages
// name it.
//
//   node scripts/tests-removed.ts [--branch <name>] [--before <sha>] [--head <rev>] [--base <rev>]
//   pnpm tests-removed          this branch since it left `next`
//
// The range.  On any branch but `next`, everything the branch added since it
// left the newest `next` (scripts/git.ts), all its commit messages included,
// whatever the push: a later push can't turn an earlier failure green.  On
// `next` itself, the push: before..head when `before` is an ancestor of head,
// else (a force push, a manual run) the last commit, HEAD~1..head.
// `--branch` defaults to the checked-out branch.  `--base` sets the range's
// start, whatever the branch: `pnpm land` passes the commit of the waiting
// parent a branch lands behind (`--after`), whose commits, and the tests
// they add, land first.
//
// What it reads: every `*.test.*` and `*.spec.*` file, every file under a
// package's test/, every package.json, the workflows under .forgejo/ and
// .github/, and vitest's config.  What it lists, per file:
// - a deleted test file, or one renamed to a name vitest doesn't run, with
//   each test it held;
// - a removed test: its title is gone from the file.  A renamed test shows
//   as its old title removed and its new one added.  A test whose describe
//   was renamed, or that moved to another describe, still counts as there.
// - fewer assertions (`expect`, `ctx.expect` and `check` calls) in a test
//   that stays;
// - fewer assertions outside any test, such as in a shared helper, counted
//   on their own: assertions in added tests never make up for them;
// - fewer rows in an `.each([...])` table written as an array, of a test or
//   a describe, a plain one counting as one row;
// - looser matchers in a test with no more assertions: ranked from
//   `toStrictEqual`, through `toEqual`, `toBe` and the like, then
//   `toMatchObject`, `toContain` and the like, down to `toBeTruthy`,
//   `toBeDefined`, `toBeTypeOf` and any negated matcher, an unlisted one in
//   the middle; it counts as looser when its matchers can't each be paired
//   with one it had that was no stricter;
// - a new early return in a test: a `return` with code after it, straight
//   in the test's callback or the `Effect.gen` it returns, not in a nested
//   function, and not one that fails the test (`return expect.fail(…)`);
// - fewer calls in a test to the file's asserting helpers: functions it
//   declares, outside that test, that hold an assertion or call such a
//   helper;
// - a newly added skip, only, todo, fails, skipIf or runIf on a test or a
//   describe, and a new `.skip(` call, such as `ctx.skip()`: in a test, it
//   disables the test; in a hook or elsewhere in a describe, the describe;
//   outside any describe, the file;
// - a change to a package.json script that runs vitest, itself or through
//   the scripts it calls, to vitest's config, or to a workflow line that
//   may decide whether and how vitest runs (`testLines`): what runs, and
//   what `--exclude` leaves out.
// Files under test/ that are not test files count only for their
// assertions and skips.
//
// Its known limits, left to review: matchers judged by name alone (a
// `toMatchObject` over more fields reads as looser than the `toEqual` it
// replaced, a narrower expected value as no change), a matcher made looser
// while assertions are added, a test's rest skipped any other way (an `if`
// around it, a return in a nested function the test awaits), helpers
// imported from another file or passed by reference rather than called,
// rows of an each table built anywhere but in the call, a workflow's matrix
// built by a job it doesn't `need`, and a workspace package's scripts
// called through `--filter`.
//
// The paragraph.  Some commit message in the range has a paragraph (lines up
// to a blank line) whose first line starts `Tests removed:`.  It must contain
// the path of each listed file, and the title of each removed or newly
// disabled test or describe inside double quotes, `"<title>"`, exactly as
// the code wrote it (a title with `%s` keeps its `%s`); line breaks and
// indents count as one space.  The rest is free text: say why each went, or
// where it went.  For example:
//
//   Tests removed:
//   - packages/core/test/tasks.test.ts: "pauses a task" is now "pauses a
//     queued task"; "keeps order" moved to packages/core/test/queue.test.ts.
//   - packages/core/test/old.test.ts: deleted, its one test "reads v1" is
//     covered by the upgrade journey.
//
// A move between files shows as removed from one and added to the other,
// so it is named like any removal; the list hints at where it went.

import * as path from "node:path";
import { parseArgs } from "node:util";
import { diffNames, git, gitOk, nextBase } from "./git.ts";

/** A test or describe call as the file declares it. */
export interface Entry {
  readonly kind: "test" | "describe";
  readonly title: string;
  /** Enclosing describe titles, outermost first. */
  readonly context: ReadonlyArray<string>;
  /** Members chained on the call, such as `effect`, `each` or `skipIf`. */
  readonly modifiers: ReadonlyArray<string>;
  /** `expect` and `check` calls in its body; 0 for a describe. */
  readonly assertions: number;
  /** Rows of its `.each([...])` table; undefined when it has no array one. */
  readonly rows: number | undefined;
  /**
   * `.skip(` calls that are not its own modifier: in a test's body, or for
   * a describe, in its hooks and anywhere else outside its tests.
   */
  readonly skips: number;
  /**
   * The matcher each of its `expect` chains ends in, `not.` before a negated
   * one, such as `toEqual` or `not.toBeNull`; empty for a describe.
   */
  readonly matchers: ReadonlyArray<string>;
  /**
   * `return` statements with code after them, straight in its own callback
   * (or the `Effect.gen` that callback returns), not in a nested function.
   */
  readonly returns: number;
  /** Calls to functions this file declares that hold assertions. */
  readonly helperCalls: number;
}

/** A source file's tests, and what sits outside any test. */
export interface Parsed {
  readonly entries: ReadonlyArray<Entry>;
  /** Assertions outside any test. */
  readonly outside: number;
  /** `.skip(` calls outside any describe or test. */
  readonly outsideSkips: number;
}

/** A test, a describe or a whole file newly disabled. */
export interface Disabled {
  readonly kind: "test" | "describe" | "file";
  /** Undefined for the file. */
  readonly title: string | undefined;
  readonly how: string;
}

/**
 * A test or describe that stays but checks less.  `before` and `after` count
 * `what`; for matchers, they are the summed strengths.
 */
export interface Weakened {
  readonly entry: Entry;
  /** The same test before the change. */
  readonly was: Entry;
  readonly what: "assertions" | "rows" | "matchers" | "returns" | "helper calls";
  readonly before: number;
  readonly after: number;
}

/** What one file lost between two versions. */
export interface Finding {
  /** For a file renamed out of a test name, its old path. */
  readonly path: string;
  readonly deleted: boolean;
  /** Where a test file went under a name vitest doesn't run. */
  readonly renamedTo: string | undefined;
  readonly isTest: boolean;
  readonly removed: ReadonlyArray<Entry>;
  readonly added: ReadonlyArray<Entry>;
  readonly weakened: ReadonlyArray<Weakened>;
  /** Assertions lost outside any test, with no credit from added tests. */
  readonly lostOutside: number;
  readonly disabled: ReadonlyArray<Disabled>;
  /** Changes to what runs vitest or what it leaves out, one line each. */
  readonly runner: ReadonlyArray<string>;
}

/** The root package.json before and after the range, whose scripts a workflow's `pnpm <script>` calls run. */
export interface RootScripts {
  readonly before: string | undefined;
  readonly after: string | undefined;
}

/** One file in the range; undefined content means absent. */
export interface FileChange {
  readonly path: string;
  /** The path it had before, when it was renamed. */
  readonly from?: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
}

export const disablers = ["skip", "only", "todo", "fails", "skipIf", "runIf"] as const;
const bases = new Set(["it", "test", "describe", "suite", "check"]);
const declarers = new Set(["function", "const", "let", "var", "class"]);
const control = new Set(["if", "for", "while", "switch", "catch", "with"]);

// How much a matcher pins down: the whole value, exactly (4); the value
// (3); part of it (1); only that there is one, or its type (0).  A matcher
// not listed sits in the middle (2), and a negated one says only what the
// value isn't (0).
const strengths = new Map<string, number>([
  ...["toStrictEqual"].map((m) => [m, 4] as const),
  ...[
    "toEqual",
    "toBe",
    "toHaveLength",
    "toBeNull",
    "toBeUndefined",
    "toBeNaN",
    "toBeCloseTo",
    "toHaveBeenCalledWith",
    "toHaveBeenCalledTimes",
    "toHaveBeenLastCalledWith",
    "toHaveBeenNthCalledWith",
    "toMatchSnapshot",
    "toMatchInlineSnapshot",
    "toMatchFileSnapshot",
  ].map((m) => [m, 3] as const),
  ...[
    "toMatchObject",
    "toContain",
    "toContainEqual",
    "toMatch",
    "toHaveProperty",
    "toHaveBeenCalled",
  ].map((m) => [m, 1] as const),
  ...["toBeTruthy", "toBeFalsy", "toBeDefined", "toBeTypeOf", "toBeInstanceOf"].map(
    (m) => [m, 0] as const,
  ),
]);
const strength = (m: string) => (m.startsWith("not.") ? 0 : (strengths.get(m) ?? 2));

// Whether `after`'s matchers, no more than `before`'s, each pair with one of
// `before`'s no stricter than itself: the smallest with the smallest.
const asStrict = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => {
  const b = before.map(strength).sort((x, y) => x - y);
  return after
    .map(strength)
    .sort((x, y) => x - y)
    .every((s, i) => s >= (b[i] ?? 0));
};
const beforeRegex = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "yield",
  "await",
  "instanceof",
]);

interface Tok {
  readonly t: "id" | "str" | "p" | "other";
  readonly v: string;
  readonly s: number;
  readonly e: number;
}

// Enough of a JavaScript lexer to find calls: strings, templates, comments
// and regular expressions are single tokens, so their text never reads as code.
const tokenize = (src: string): Array<Tok> => {
  const out: Array<Tok> = [];
  const n = src.length;
  const comment = (k: number): number => {
    if (src[k + 1] === "/") {
      const e = src.indexOf("\n", k);
      return e < 0 ? n : e;
    }
    const e = src.indexOf("*/", k + 2);
    return e < 0 ? n : e + 2;
  };
  const isComment = (k: number) => src[k] === "/" && (src[k + 1] === "/" || src[k + 1] === "*");
  const skipString = (k: number): number => {
    const q = src[k];
    k++;
    while (k < n && src[k] !== q) {
      if (src[k] === "\\") k += 2;
      else if (q === "`" && src[k] === "$" && src[k + 1] === "{") k = skipCode(k + 2);
      else if (q !== "`" && src[k] === "\n") return k;
      else k++;
    }
    return k + 1;
  };
  // A template's `${ }`: code up to its unmatched `}`.
  const skipCode = (k: number): number => {
    let depth = 0;
    while (k < n) {
      const c = src[k];
      if (c === "'" || c === '"' || c === "`") k = skipString(k);
      else if (isComment(k)) k = comment(k);
      else if (c === "{") {
        depth++;
        k++;
      } else if (c === "}") {
        if (depth === 0) return k + 1;
        depth--;
        k++;
      } else k++;
    }
    return n;
  };
  const skipRegex = (k: number): number => {
    let inClass = false;
    k++;
    while (k < n && src[k] !== "\n") {
      const c = src[k];
      if (c === "\\") k++;
      else if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
      k++;
    }
    k++;
    while (k < n && /[a-z]/.test(src[k] ?? "")) k++;
    return k;
  };
  const regexAllowed = () => {
    const last = out[out.length - 1];
    if (last === undefined) return true;
    if (last.t === "id") return beforeRegex.has(last.v);
    return last.t === "p" && last.v !== ")" && last.v !== "]";
  };
  let i = 0;
  while (i < n) {
    const c = src[i] ?? "";
    if (/\s/.test(c)) i++;
    else if (isComment(i)) i = comment(i);
    else if (c === "'" || c === '"' || c === "`") {
      const e = skipString(i);
      const raw = src.slice(i + 1, Math.max(i + 1, e - 1));
      out.push({ t: "str", v: c === "`" ? raw : raw.replace(/\\(.)/gs, "$1"), s: i, e });
      i = e;
    } else if (c === "/" && regexAllowed()) {
      const e = skipRegex(i);
      out.push({ t: "other", v: src.slice(i, e), s: i, e });
      i = e;
    } else if (/[A-Za-z_$]/.test(c)) {
      let e = i + 1;
      while (e < n && /[\w$]/.test(src[e] ?? "")) e++;
      out.push({ t: "id", v: src.slice(i, e), s: i, e });
      i = e;
    } else if (/[0-9]/.test(c)) {
      let e = i + 1;
      while (e < n && /[\w.]/.test(src[e] ?? "")) e++;
      out.push({ t: "other", v: src.slice(i, e), s: i, e });
      i = e;
    } else {
      const v = src.startsWith("...", i) ? "..." : src.startsWith("?.", i) ? "?." : c;
      out.push({ t: "p", v, s: i, e: i + v.length });
      i += v.length;
    }
  }
  return out;
};

/** The tests, describes and assertions of one source file. */
export const parseTests = (src: string): Parsed => {
  const toks = tokenize(src);
  const is = (k: number, t: Tok["t"], v?: string) => {
    const tok = toks[k];
    return tok !== undefined && tok.t === t && (v === undefined || tok.v === v);
  };
  const match = Array.from<number>({ length: toks.length }).fill(-1);
  // The innermost open bracket around each token.
  const parent = Array.from<number>({ length: toks.length }).fill(-1);
  const open: Array<number> = [];
  toks.forEach((tok, k) => {
    parent[k] = open[open.length - 1] ?? -1;
    if (tok.t !== "p") return;
    if ("([{".includes(tok.v)) open.push(k);
    else if (")]}".includes(tok.v)) {
      const o = open.pop();
      if (o === undefined) return;
      match[o] = k;
      match[k] = o;
    }
  });
  const member = (k: number) => is(k - 1, "p", ".") || is(k - 1, "p", "?.");
  const declared = (k: number) => toks[k - 1]?.t === "id" && declarers.has(toks[k - 1]?.v ?? "");
  // The token after a bracketed group's close, or after a plain token.
  const past = (k: number) => ((match[k] ?? -1) > k ? (match[k] ?? k) + 1 : k + 1);
  // Elements of the array literal that opens the call at `paren`, if one does.
  const rowsAt = (paren: number): number | undefined => {
    if (!is(paren + 1, "p", "[")) return undefined;
    const close = match[paren + 1] ?? -1;
    let rows = 0;
    for (let k = paren + 2; k < close;) {
      rows++;
      while (k < close && !is(k, "p", ",")) k = past(k);
      k++;
    }
    return rows;
  };
  const arrow = (k: number) =>
    is(k, "p", ">") && is(k - 1, "p", "=") && toks[k - 1]?.e === toks[k]?.s;
  // Whether the `{` at `k` opens a function's body: after `=>`, or after a
  // parameter list that follows `function`, `*` or a name that isn't a
  // control keyword (a method).
  const isBody = (k: number) => {
    if (!is(k, "p", "{")) return false;
    if (arrow(k - 1)) return true;
    if (!is(k - 1, "p", ")")) return false;
    const before = toks[(match[k - 1] ?? 0) - 1];
    return (
      before !== undefined && (before.v === "*" || (before.t === "id" && !control.has(before.v)))
    );
  };
  // Where the statement from `k` ends: its `;`, or the close of its block.
  const statementEnd = (k: number) => {
    while (k < toks.length && !is(k, "p", ";") && !((match[k] ?? -1) >= 0 && (match[k] ?? -1) < k))
      k = past(k);
    return k;
  };
  const isAssertion = (k: number) => {
    const tok = toks[k];
    if (tok?.t !== "id" || (member(k) && tok.v !== "expect")) return false;
    return (
      (tok.v === "expect" && (is(k + 1, "p", "(") || (!member(k) && is(k + 1, "p", ".")))) ||
      (tok.v === "check" && is(k + 1, "p", "(") && !declared(k))
    );
  };
  // The matcher an `expect` chain at `k` ends in, if any: `expect.soft(x)`
  // and `.resolves` pass, `.not` negates; `expect.any(…)` has none.
  const matcherAt = (k: number): string | undefined => {
    if (toks[k]?.v !== "expect") return undefined;
    let j = k + 1;
    if (is(j, "p", ".") && is(j + 1, "id")) j += 2;
    if (!is(j, "p", "(")) return undefined;
    j = (match[j] ?? j) + 1;
    let not = false;
    while ((is(j, "p", ".") || is(j, "p", "?.")) && is(j + 1, "id")) {
      const name = toks[j + 1]?.v ?? "";
      if (is(j + 2, "p", "(")) return `${not ? "not." : ""}${name}`;
      if (name === "not") not = !not;
      j += 2;
    }
    return undefined;
  };

  // The functions this file declares, by name, with their token spans: a
  // function declaration, or a const or let set to an arrow or function.
  const fns: Array<{ name: string; at: number; s: number; e: number }> = [];
  toks.forEach((tok, k) => {
    if (tok.t !== "id" || !declared(k)) return;
    let s = k + 1;
    if (toks[k - 1]?.v === "function") {
      while (s < toks.length && !is(s, "p", "{")) s = past(s);
    } else if (toks[k - 1]?.v === "const" || toks[k - 1]?.v === "let") {
      s = is(k + 2, "id", "async") ? k + 3 : k + 2;
      const fn = is(s, "id", "function") || is(s, "p", "(") || (is(s, "id") && arrow(s + 2));
      if (!is(k + 1, "p", "=") || !fn) return;
    } else return;
    const e = toks[k - 1]?.v === "function" ? (match[s] ?? s) : statementEnd(s);
    fns.push({ name: tok.v, at: tok.s, s, e });
  });
  // Where each asserting helper is declared, by name: one that holds an
  // assertion or calls another asserting helper.
  const helpers = new Map<string, number>();
  const callsHelper = (k: number) =>
    toks[k]?.t === "id" && helpers.has(toks[k]?.v ?? "") && !member(k) && is(k + 1, "p", "(");
  for (let grew = true; grew;) {
    grew = false;
    for (const f of fns)
      if (!helpers.has(f.name))
        for (let a = f.s; a < f.e; a++)
          if (isAssertion(a) || callsHelper(a)) {
            helpers.set(f.name, f.at);
            grew = true;
            break;
          }
  }

  interface Raw {
    kind: Entry["kind"];
    title: string;
    modifiers: Array<string>;
    rows: number | undefined;
    s: number;
    e: number;
    /** The `(` of the call that takes its callback. */
    open: number;
    assertions: number;
    skips: number;
    matchers: Array<string>;
    returns: number;
    helperCalls: number;
  }
  const raws: Array<Raw> = [];
  const chained = new Set<number>();
  for (let i = 0; i < toks.length; i++) {
    const base = toks[i];
    if (base?.t !== "id" || !bases.has(base.v) || member(i) || declared(i)) continue;
    const modifiers: Array<string> = [];
    const chain: Array<number> = [];
    let rows: number | undefined;
    let j = i + 1;
    let call: [number, number] | undefined;
    for (;;) {
      if (is(j, "p", ".") && is(j + 1, "id")) {
        modifiers.push(toks[j + 1]?.v ?? "");
        chain.push(j + 1);
        j += 2;
      } else if (is(j, "p", "(") && (match[j] ?? -1) > j) {
        const close = match[j] ?? j;
        if (is(close + 1, "p", "(") || is(close + 1, "p", ".")) {
          if (modifiers[modifiers.length - 1] === "each") rows = rowsAt(j);
          j = close + 1;
        } else {
          call = [j, close];
          break;
        }
      } else break;
    }
    if (call === undefined) continue;
    let k = call[0] + 1;
    while (k < call[1] && !is(k, "p", ",")) k = past(k);
    const first = toks.slice(call[0] + 1, k);
    const head = first[0];
    const last = first[first.length - 1];
    if (head === undefined || last === undefined) continue;
    const literal = first.length === 1 && head.t === "str";
    if (base.v === "check" && (!literal || modifiers.length > 0)) continue;
    for (const c of chain) chained.add(c);
    raws.push({
      kind: base.v === "describe" || base.v === "suite" ? "describe" : "test",
      title: literal ? head.v : src.slice(head.s, last.e),
      modifiers,
      rows,
      s: base.s,
      e: toks[call[1]]?.e ?? base.e,
      open: call[0],
      assertions: 0,
      skips: 0,
      matchers: [],
      returns: 0,
      helperCalls: 0,
    });
  }

  const innermost = (kind: Entry["kind"], at: number) =>
    raws.filter((r) => r.kind === kind && r.s <= at && at < r.e).sort((a, b) => b.s - a.s)[0];
  // Whether the body opened at `b` is the test's own: its callback's, or
  // that of the `Effect.gen` its callback returns.
  const own = (b: number, test: Raw) => {
    const p = parent[b] ?? -1;
    return (
      p === test.open ||
      (is(p - 1, "id", "gen") && is(p - 2, "p", ".") && arrow(p - 4) && parent[p - 4] === test.open)
    );
  };
  // Whether the `return` at `r` leaves code of its function unrun and
  // asserts nothing itself, as `return expect.fail(…)` does.
  const early = (r: number, body: number) => {
    const close = match[body] ?? body;
    const end = statementEnd(r + 1);
    for (let k = r + 1; k < end; k++) if (isAssertion(k)) return false;
    for (let k = end + 1; k < close; k++) if (!is(k, "p", "}") && !is(k, "p", ";")) return true;
    return false;
  };
  let outside = 0;
  let outsideSkips = 0;
  toks.forEach((tok, k) => {
    if (tok.t !== "id") return;
    const test = innermost("test", tok.s);
    if (test !== undefined && tok.v === "return") {
      let body = parent[k] ?? -1;
      while (body >= 0 && !isBody(body)) body = parent[body] ?? -1;
      if (body >= 0 && own(body, test) && early(k, body)) test.returns++;
    }
    // Neither a `check` that is itself the test nor a helper the test
    // declares, whose assertions it counts as its own, is a call that counts.
    const at = helpers.get(tok.v) ?? -1;
    if (test !== undefined && callsHelper(k) && tok.s !== test.s && !(test.s <= at && at < test.e))
      test.helperCalls++;
    if (member(k) && tok.v !== "skip" && tok.v !== "expect") return;
    const skip = tok.v === "skip" && member(k) && is(k + 1, "p", "(") && !chained.has(k);
    if (isAssertion(k)) {
      const matcher = matcherAt(k);
      if (test === undefined) outside++;
      else {
        test.assertions++;
        if (matcher !== undefined) test.matchers.push(matcher);
      }
    } else if (skip) {
      const owner = test ?? innermost("describe", tok.s);
      if (owner !== undefined) owner.skips++;
      else outsideSkips++;
    }
  });

  const entries = raws.map((r) => ({
    kind: r.kind,
    title: r.title,
    context: raws
      .filter((d) => d.kind === "describe" && d !== r && d.s <= r.s && r.e <= d.e)
      .sort((a, b) => a.s - b.s)
      .map((d) => d.title),
    modifiers: r.modifiers,
    assertions: r.assertions,
    rows: r.rows,
    skips: r.skips,
    matchers: r.matchers,
    returns: r.returns,
    helperCalls: r.helperCalls,
  }));
  return { entries, outside, outsideSkips };
};

const fullTitle = (e: Entry) => [...e.context, e.title].join(" > ");

// Pairs each entry of `after` with the same entry of `before`: by its titles
// with their describes first, then by its own title alone, so a renamed or
// reshuffled describe moves no test.
const pair = (before: ReadonlyArray<Entry>, after: ReadonlyArray<Entry>) => {
  const left = new Set(before);
  const pairs: Array<[Entry, Entry]> = [];
  const unpaired: Array<Entry> = [];
  const take = (e: Entry, key: (x: Entry) => string) => {
    const found = [...left].find((b) => key(b) === key(e));
    if (found !== undefined) {
      left.delete(found);
      pairs.push([found, e]);
    }
    return found !== undefined;
  };
  const rest = after.filter((e) => !take(e, fullTitle));
  for (const e of rest) if (!take(e, (x) => x.title)) unpaired.push(e);
  return { pairs, removed: [...left], added: unpaired };
};

/** A file vitest runs by its default include. */
export const isTestFile = (p: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p);
const isCode = (p: string) => /\.[cm]?[jt]sx?$/.test(p);
const isManifest = (p: string) => /(^|\/)package\.json$/.test(p);
const isWorkflow = (p: string) => /^\.(forgejo|github)\/workflows\/[^/]+\.ya?ml$/.test(p);
const isVitestConfig = (p: string) => /(^|\/)vitest\.(config|workspace)\.[cm]?[jt]s$/.test(p);

/** Whether the guard reads this file's changes. */
export const watched = (p: string): boolean =>
  isTestFile(p) ||
  /^packages\/[^/]+\/test\//.test(p) ||
  isManifest(p) ||
  isWorkflow(p) ||
  isVitestConfig(p);

// `xs` without one of each of `ys`.
const without = (xs: ReadonlyArray<string>, ys: ReadonlyArray<string>) => {
  const rest = [...ys];
  return xs.filter((x) => {
    const k = rest.indexOf(x);
    if (k >= 0) rest.splice(k, 1);
    return k < 0;
  });
};

const scriptsOf = (json: string | undefined): Record<string, string> => {
  try {
    return (JSON.parse(json ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {
    return {};
  }
};

// Whether `command` runs vitest, itself or through the `pnpm <script>` calls
// it makes to `scripts`, followed as far as they go.
const runsVitest = (
  command: string,
  scripts: Record<string, string>,
  followed: Set<string> = new Set(),
): boolean =>
  command.includes("vitest") ||
  [...command.matchAll(/\bpnpm(?:\s+-\S+)*\s+(?:run(?:\s+-\S+)*\s+)?([\w:.-]+)/g)].some(
    ([, name]) => {
      const script = name === undefined ? undefined : scripts[name];
      if (script === undefined || followed.has(name!)) return false;
      followed.add(name!);
      return runsVitest(script, scripts, followed);
    },
  );

const vitestScripts = (json: string | undefined): Map<string, string> => {
  const scripts = scriptsOf(json);
  return new Map(Object.entries(scripts).filter(([, v]) => runsVitest(v, scripts)));
};

const indentOf = (l: string) => l.length - l.trimStart().length;

// The lines of a workflow that decide whether and how vitest runs, each
// named by its job and step (`check › real tools: if: …`), so a line moved
// to another step counts as changed: every line of a job with a step that
// runs vitest, given the root package.json's `scripts`, since any of its
// steps may gate the others or set their environment; every line of each
// job it `needs`, which may decide whether it runs and on which runners;
// and the workflow's own lines above `jobs:`.  Comments, blank lines, a
// step's or job's own `name:` and `timeout-minutes` don't count: a timeout
// too short fails loudly.  Read by indentation, as the workflows are
// written: jobs under `jobs:`, each with a `steps:` key whose items start
// with `- `.
const testLines = (yml: string, scripts: Record<string, string>): Array<string> => {
  const lines = yml.split("\n").filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
  const jobsAt = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const top = jobsAt < 0 ? [] : lines.slice(0, jobsAt).filter((l) => !l.startsWith("name:"));
  // The jobs by name, or the whole file as one with no name when it has no `jobs:`.
  const bodies = new Map<string, Array<string>>();
  if (jobsAt < 0) bodies.set("", lines);
  else {
    const rest = lines.slice(jobsAt + 1);
    const at = indentOf(rest[0] ?? "");
    let current: Array<string> | undefined;
    for (const l of rest) {
      if (indentOf(l) < at) break;
      if (indentOf(l) === at) bodies.set(l.trim().replace(/:.*$/, ""), (current = []));
      else current?.push(l);
    }
  }
  const jobs = [...bodies].map(([job, body]) => {
    // Each line with where it is: the job's own, or a step's.
    const placed: Array<{ readonly where: string; readonly line: string }> = [];
    const steps: Array<{ name: string; readonly lines: Array<string> }> = [];
    const needs: Array<string> = [];
    const own = indentOf(body[0] ?? "");
    let stepsAt: number | undefined;
    let dash: number | undefined;
    let inNeeds: number | undefined;
    const prefix = job === "" ? "" : `${job} › `;
    for (const l of body) {
      const i = indentOf(l);
      const t = l.trim();
      if (stepsAt !== undefined && (i < stepsAt || (i === stepsAt && !t.startsWith("- "))))
        stepsAt = dash = undefined;
      if (stepsAt === undefined) {
        if (inNeeds !== undefined && (i <= inNeeds || !t.startsWith("- "))) inNeeds = undefined;
        if (inNeeds !== undefined) needs.push(t.slice(2).trim());
        const need = /^needs:\s*(.*)$/.exec(t);
        if (need !== null && i === own)
          if (need[1] === "") inNeeds = i;
          else
            needs.push(
              ...need[1]!
                .replace(/[[\]]/g, "")
                .split(",")
                .map((x) => x.trim()),
            );
        if (/^steps:\s*$/.test(t)) stepsAt = i;
        else if (!(i === own && t.startsWith("name:"))) placed.push({ where: job, line: t });
        continue;
      }
      dash ??= i;
      if (i === dash && t.startsWith("- "))
        steps.push({ name: `step ${steps.length + 1}`, lines: [] });
      const step = steps.at(-1);
      if (step === undefined) continue;
      step.lines.push(l);
      const named = /^(?:-\s+)?name:\s*(.+)$/.exec(t);
      // The step's own name: on its dash, or a key of the step itself.
      if (named?.[1] !== undefined && (i === dash || i === dash + 2)) step.name = named[1];
      else placed.push({ where: `${prefix}${step.name}`, line: t });
    }
    return { job, placed, steps, needs };
  });
  const byName = new Map(jobs.map((j) => [j.job, j]));
  const counted = new Set<string>();
  const count = (job: string) => {
    if (counted.has(job)) return;
    counted.add(job);
    for (const n of byName.get(job)?.needs ?? []) count(n);
  };
  for (const j of jobs)
    if (j.steps.some((step) => runsVitest(step.lines.join("\n"), scripts))) count(j.job);
  const out = counted.size === 0 ? [] : top.map((l) => `workflow: ${l.trim()}`);
  for (const j of jobs)
    if (counted.has(j.job))
      for (const { where, line } of j.placed)
        if (!line.startsWith("timeout-minutes:"))
          out.push(`${where === "" ? "" : `${where}: `}${line}`);
  return out;
};

// Each changed line or script that runs vitest, in plain words; a workflow
// follows its `pnpm <script>` calls to `scripts`, the root package.json
// before and after.
const runnerChanges = (change: FileChange, scripts: RootScripts): Array<string> => {
  if (isVitestConfig(change.path) || isVitestConfig(change.from ?? ""))
    return change.before === change.after ? [] : ["vitest's config changed"];
  if (isManifest(change.path)) {
    const was = vitestScripts(change.before);
    const now = vitestScripts(change.after);
    const all = scriptsOf(change.after);
    return [...new Set([...was.keys(), ...now.keys()])].flatMap((name) => {
      const b = was.get(name);
      // One that no longer runs vitest is listed as it is now.
      const a = now.get(name) ?? all[name];
      if (b === a) return [];
      return [
        ...(b === undefined ? [] : [`script "${name}" was: ${b}`]),
        a === undefined ? `script "${name}" is gone` : `script "${name}" is now: ${a}`,
      ];
    });
  }
  if (isWorkflow(change.path)) {
    const was = testLines(change.before ?? "", scriptsOf(scripts.before));
    const now = testLines(change.after ?? "", scriptsOf(scripts.after));
    return [
      ...without(was, now).map((l) => `removed: ${l}`),
      ...without(now, was).map((l) => `added: ${l}`),
    ];
  }
  return [];
};

// How many times an entry runs: once, or once per row of its each table;
// undefined for a table the guard can't count.
const runs = (e: Entry) => e.rows ?? (e.modifiers.includes("each") ? undefined : 1);
const sum = (ms: ReadonlyArray<string>) => ms.reduce((t, m) => t + strength(m), 0);

// What a test or describe that stays lost: assertions, rows, matchers made
// looser with no more assertions, new early returns, asserting helper calls.
const weakenedBy = (was: Entry, entry: Entry): Array<Weakened> => {
  const out: Array<Weakened> = [];
  const lost = (what: Weakened["what"], before: number, after: number) => {
    if (after < before) out.push({ entry, was, what, before, after });
  };
  lost("assertions", was.assertions, entry.assertions);
  const before = runs(was);
  const after = runs(entry);
  if (before !== undefined && after !== undefined) lost("rows", before, after);
  if (entry.assertions <= was.assertions && !asStrict(was.matchers, entry.matchers))
    out.push({
      entry,
      was,
      what: "matchers",
      before: sum(was.matchers),
      after: sum(entry.matchers),
    });
  if (entry.returns > was.returns)
    out.push({ entry, was, what: "returns", before: was.returns, after: entry.returns });
  lost("helper calls", was.helperCalls, entry.helperCalls);
  return out;
};

/**
 * How `change` changed what the tests check; undefined for a file the guard
 * doesn't read.  `scripts` is the root package.json before and after, whose
 * scripts a workflow's `pnpm <script>` calls run.
 */
export const compareFile = (change: FileChange, scripts: RootScripts): Finding | undefined => {
  const from = change.from ?? change.path;
  const leftTests = isTestFile(from) && !isTestFile(change.path) && change.before !== undefined;
  const runner = runnerChanges(change, scripts);
  if (!leftTests && !isCode(change.path))
    return watched(change.path) || watched(from)
      ? {
          path: change.path,
          deleted: change.after === undefined,
          renamedTo: undefined,
          isTest: false,
          removed: [],
          added: [],
          weakened: [],
          lostOutside: 0,
          disabled: [],
          runner,
        }
      : undefined;
  const before = parseTests(change.before ?? "");
  const after = parseTests(leftTests ? "" : (change.after ?? ""));
  const isTest = isTestFile(from) || isTestFile(change.path);
  const tests = pair(
    before.entries.filter((e) => e.kind === "test"),
    after.entries.filter((e) => e.kind === "test"),
  );
  const describes = pair(
    before.entries.filter((e) => e.kind === "describe"),
    after.entries.filter((e) => e.kind === "describe"),
  );
  const weakened = [...tests.pairs, ...describes.pairs].flatMap(([b, a]) => weakenedBy(b, a));
  const disabled: Array<Disabled> = [];
  const fresh = [...tests.added, ...describes.added].map((a) => [undefined, a] as const);
  for (const [b, a] of [...tests.pairs, ...describes.pairs, ...fresh]) {
    for (const how of disablers)
      if (a.modifiers.includes(how) && !(b?.modifiers.includes(how) ?? false))
        disabled.push({ kind: a.kind, title: a.title, how });
    if (a.skips > (b?.skips ?? 0))
      disabled.push({
        kind: a.kind,
        title: a.title,
        how: a.kind === "test" ? "skip() in its body" : "skip() outside its tests",
      });
  }
  if (after.outsideSkips > before.outsideSkips)
    disabled.push({ kind: "file", title: undefined, how: "skip() outside any describe" });
  return {
    path: leftTests ? from : change.path,
    deleted: leftTests || change.after === undefined,
    renamedTo: leftTests && change.after !== undefined ? change.path : undefined,
    isTest,
    removed: isTest ? tests.removed : [],
    added: tests.added,
    weakened,
    lostOutside: Math.max(0, before.outside - after.outside),
    disabled,
    runner,
  };
};

/** Whether `f` takes anything away, and so must be named. */
export const takesAway = (f: Finding): boolean =>
  f.removed.length + f.weakened.length + f.lostOutside + f.disabled.length + f.runner.length > 0 ||
  (f.deleted && f.isTest);

/** The titles a `Tests removed:` paragraph must name for `f`. */
export const requiredTitles = (f: Finding): ReadonlyArray<string> => [
  ...new Set([
    ...f.removed.map((e) => e.title),
    ...f.disabled.flatMap((d) => (d.title === undefined ? [] : [d.title])),
  ]),
];

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every `Tests removed:` paragraph in `messages`, joined, whitespace squashed. */
export const testsRemovedText = (messages: string): string =>
  squash(
    messages
      .split(/\n[ \t]*\n/)
      .filter((p) => /^\s*Tests removed:/.test(p))
      .join(" "),
  );

// A path counts as named as a whole, never as part of a longer one.
const namesPath = (text: string, p: string) =>
  new RegExp(`(?<![\\w./-])${escape(p)}(?![\\w-]|\\.\\w)`).test(text);

/** Each file and title in `findings` that `messages` doesn't name. */
export const unnamed = (
  findings: ReadonlyArray<Finding>,
  messages: string,
): ReadonlyArray<{ readonly path: string; readonly titles: ReadonlyArray<string> }> => {
  const text = testsRemovedText(messages);
  return findings.filter(takesAway).flatMap((f) => {
    const named = namesPath(text, f.path);
    const titles = requiredTitles(f).filter((t) => !named || !text.includes(`"${squash(t)}"`));
    return named && titles.length === 0 ? [] : [{ path: f.path, titles }];
  });
};

const q = (s: string) => `"${s}"`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const fewer = (n: number, what: "assertions" | "rows") =>
  `${n} fewer ${n === 1 ? what.slice(0, -1) : what}`;
const describeWeakened = (w: Weakened) => {
  const n = Math.abs(w.before - w.after);
  const counts = `(${w.before} -> ${w.after})`;
  switch (w.what) {
    case "assertions":
    case "rows":
      return `has ${fewer(n, w.what)} ${counts}`;
    case "returns":
      return `has ${plural(n, "more early return")} ${counts}`;
    case "helper calls":
      return `calls this file's asserting helpers ${plural(n, "fewer time")} ${counts}`;
    case "matchers": {
      // The changed matchers paired weakest with weakest, as `asStrict` does;
      // a pair that got stricter is left out.
      const byStrength = (ms: ReadonlyArray<string>) =>
        ms.toSorted((x, y) => strength(x) - strength(y));
      const gone = byStrength(without(w.was.matchers, w.entry.matchers));
      const came = byStrength(without(w.entry.matchers, w.was.matchers));
      const looser = came.flatMap((m, i) => {
        const was = gone[i];
        return was !== undefined && strength(m) < strength(was) ? [`${was} -> ${m}`] : [];
      });
      return `checks more loosely${looser.length > 0 ? `: ${looser.join(", ")}` : ""}`;
    }
  }
};

/**
 * What `findings` take away, in plain words, and whether `messages` name
 * all of it; when not, a paragraph to fill in.
 */
export const explain = (
  findings: ReadonlyArray<Finding>,
  messages: string,
  range: string,
): { readonly text: string; readonly ok: boolean } => {
  const listed = findings.filter(takesAway);
  if (listed.length === 0)
    return {
      text: `${range[0]?.toUpperCase()}${range.slice(1)} takes away no tests, assertions or test files.`,
      ok: true,
    };
  const addedElsewhere = new Map<string, string>();
  for (const f of findings) for (const a of f.added) addedElsewhere.set(a.title, f.path);
  const lines = [`What ${range} takes away from the tests:`, ""];
  for (const f of listed) {
    const tests = plural(f.removed.length, "test");
    lines.push(
      f.renamedTo !== undefined
        ? `${f.path}: renamed to ${f.renamedTo}, which vitest doesn't run, with ${tests}`
        : f.deleted && f.isTest
          ? `${f.path}: deleted, with ${tests}`
          : f.deleted
            ? `${f.path}: deleted`
            : f.path,
    );
    for (const e of f.removed) {
      const where = e.context.length > 0 ? ` (in ${e.context.map(q).join(" > ")})` : "";
      const moved = addedElsewhere.get(e.title);
      const hint = moved !== undefined && moved !== f.path ? `, maybe moved to ${moved}` : "";
      lines.push(`  - removed test ${q(e.title)}${where}${hint}`);
    }
    if (f.removed.length > 0 && !f.deleted && f.added.length > 0)
      if (f.added.length > 3)
        lines.push(`  - ${f.added.length} tests added, renamed ones among them`);
      else for (const a of f.added) lines.push(`  - added test ${q(a.title)}, maybe a renamed one`);
    for (const w of f.weakened)
      lines.push(`  - ${w.entry.kind} ${q(w.entry.title)} ${describeWeakened(w)}`);
    if (f.lostOutside > 0)
      lines.push(`  - ${fewer(f.lostOutside, "assertions")} outside any test, such as in helpers`);
    for (const d of f.disabled)
      lines.push(
        d.title === undefined
          ? `  - the whole file newly has ${d.how}`
          : `  - ${d.kind} ${q(d.title)} newly has ${d.how}`,
      );
    for (const r of f.runner) lines.push(`  - how vitest runs: ${r}`);
  }
  lines.push("");
  const missing = unnamed(findings, messages);
  if (missing.length === 0) {
    lines.push("Each is named in a commit message's `Tests removed:` paragraph.");
    return { text: lines.join("\n"), ok: true };
  }
  lines.push("A commit message in the range must name these in a `Tests removed:` paragraph:");
  for (const m of missing)
    lines.push(`  ${m.path}${m.titles.length > 0 ? `: ${m.titles.map(q).join(", ")}` : ""}`);
  lines.push(
    "",
    "For example, with why each went or where it went (format: scripts/tests-removed.ts):",
    "",
    "Tests removed:",
  );
  for (const m of missing)
    lines.push(
      `- ${m.path}: ${m.titles.length > 0 ? m.titles.map((t) => `${q(t)} <why>`).join("; ") : "<why>"}`,
    );
  return { text: lines.join("\n"), ok: false };
};

/**
 * Where the checked range starts: on `next`, the push's `before` when it is
 * an ancestor of head, else the parent; on any other branch, where it left
 * `next`, so that every push checks the whole branch.
 */
export const pickBase = (o: {
  readonly branch: string;
  readonly before: string;
  readonly isAncestor: (sha: string) => boolean;
}): "before" | "parent" | "next" => {
  if (o.branch !== "next") return "next";
  const usable = /^[0-9a-f]+$/.test(o.before) && !/^0+$/.test(o.before);
  return usable && o.isAncestor(o.before) ? "before" : "parent";
};

// The range's changes to the files the guard reads, with renames followed
// so a moved file compares with where it came from.
const changes = (base: string, head: string): Array<FileChange> => {
  const show = (rev: string, p: string) => git(["show", `${rev}:${p}`]);
  return diffNames([base, head]).flatMap(({ status, path: p, from }) =>
    from !== undefined
      ? watched(from) || watched(p)
        ? [{ path: p, from, before: show(base, from), after: show(head, p) }]
        : []
      : watched(p)
        ? [
            {
              path: p,
              before: status === "A" ? undefined : show(base, p),
              after: status === "D" ? undefined : show(head, p),
            },
          ]
        : [],
  );
};

const main = () => {
  const { values } = parseArgs({
    options: {
      branch: { type: "string" },
      before: { type: "string", default: "" },
      head: { type: "string", default: "HEAD" },
      base: { type: "string" },
    },
  });
  const head = git(["rev-parse", values.head]).trim();
  const branch = values.branch ?? git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const how = pickBase({
    branch,
    before: values.before,
    isAncestor: (sha) => gitOk(["merge-base", "--is-ancestor", sha, head]),
  });
  const base =
    values.base !== undefined
      ? git(["rev-parse", values.base]).trim()
      : how === "before"
        ? values.before
        : how === "parent"
          ? git(["rev-parse", `${head}~1`]).trim()
          : nextBase(head);
  const span = `${base.slice(0, 10)}..${head.slice(0, 10)}`;
  const range =
    values.base !== undefined
      ? `this branch since ${base.slice(0, 10)} (${span})`
      : how === "before"
        ? `the push ${span}`
        : how === "parent"
          ? `next's last commit (${span})`
          : `this branch since it left next (${span})`;
  const messages = git(["log", "--format=%B%n", `${base}..${head}`]);
  // A range with no package.json, as a test's repo, has no scripts to follow.
  const manifest = (rev: string) =>
    gitOk(["cat-file", "-e", `${rev}:package.json`])
      ? git(["show", `${rev}:package.json`])
      : undefined;
  const scripts = { before: manifest(base), after: manifest(head) };
  const findings = changes(base, head).flatMap((c) => compareFile(c, scripts) ?? []);
  const { text, ok } = explain(findings, messages, range);
  console.log(text);
  process.exitCode = ok ? 0 : 1;
};

if (path.resolve(process.argv[1] ?? "") === import.meta.filename) main();
