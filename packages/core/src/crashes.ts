// A client's crash (contract `CrashReport`), kept for the diagnostics a
// person sends with feedback, so their report says what broke.  The last
// `KEPT` are kept in memory, so a restart starts them afresh, as Host's
// tool setups do.  A crash the same client threw before, its message and
// stack the same, counts in `times` and moves to the newest, so a part that
// fails on every draw never pushes the others out.
//
// The diagnostics never carry a task's link or a file's name
// (ARCHITECTURE.md, Daemon, "The diagnostics record"), and an error's text
// is free: a message may quote what it failed on.  So a message, and each
// line of a stack that isn't a frame, has every quoted string, link and
// path-like word replaced with `<text>`; a frame keeps its function, its
// path and its position, the client's own code, without the scheme, host
// and port before the path, which on a phone are the core's address.  Each
// field keeps its head, where an error's top frames are, and is never
// refused for its length.  The home folder and secrets are the
// diagnostics' own redaction, after this.
import type { Micros } from "./time.ts";

/** A crash as a client reported it. */
export interface CrashReport {
  readonly message: string;
  readonly stack?: string;
  readonly componentStack?: string;
  readonly part?: string;
}

/** A crash as kept: scrubbed and cut, with the last time and how often. */
export interface Crash extends CrashReport {
  readonly at: Micros;
  readonly client: string;
  readonly times: number;
}

export interface Crashes {
  /** Keeps `report`, from a client of kind `client`, thrown at `at`. */
  readonly record: (report: CrashReport, client: string, at: Micros) => void;
  /** The crashes kept, the oldest first. */
  readonly recent: () => ReadonlyArray<Crash>;
}

const KEPT = 10;
// In code points: a message's first lines, and a stack's first frames.
const MESSAGE = 1000;
const STACK = 8000;
const PART = 64;

// The first `max` code points of `s`, read no further.
const cut = (s: string, max: number) => {
  if (s.length <= max) return s;
  let points = 0;
  let end = 0;
  for (const c of s) {
    if (points === max) return `${s.slice(0, end)}…`;
    points += 1;
    end += c.length;
  }
  return s;
};

// Quoted strings, links and words with a slash or a backslash in them.  A
// quote mark between letters, as in "can't", neither opens nor closes one,
// and a quote the cut or the line ends runs to there, so no part of what it
// quoted is left.
const quoted = (open: string, close: string) => `${open}[^${close}\\n]*(?:${close}|(?=\\n)|$)`;
const said = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}])'[^\n]*?(?:'(?![\p{L}\p{N}])|(?=\n)|$)`,
    quoted('"', '"'),
    quoted("`", "`"),
    quoted("“", "”"),
    quoted("‘", "’"),
    quoted("«", "»"),
    String.raw`[^\s()[\]{},;]*[\\/][^\s()[\]{},;]*`,
  ].join("|"),
  "gu",
);
const scrub = (text: string) => text.replace(said, "<text>");
// A stack's frame, by its whole shape, so a message's line that starts with
// `at` is scrubbed as one: V8's and React's component stacks' `at name
// (where:line:column)`, and Safari's and Firefox's `name@where:line:column`.
const frame = new RegExp(
  [
    String.raw`^\s*at (?:[^()"'\x60\n]+ \()?(?:[^\s()"'\x60]+:\d+:\d+|<anonymous>|native|index \d+)\)?$`,
    String.raw`^[^@\s()"'\x60]*@[^\s"'\x60]+:\d+:\d+$`,
  ].join("|"),
);
const origin = /\b[a-z][a-z0-9+.-]*:\/\/[^/\s)]*/gi;
const scrubStack = (stack: string) =>
  stack
    .split("\n")
    .map((line) => (frame.test(line) ? line.replace(origin, "") : scrub(line)))
    .join("\n");

/** Cleans a crash as reported into what may be kept and sent. */
export const scrubbed = (r: CrashReport): CrashReport => ({
  message: scrub(cut(r.message, MESSAGE)),
  ...(r.stack === undefined ? {} : { stack: scrubStack(cut(r.stack, STACK)) }),
  ...(r.componentStack === undefined
    ? {}
    : { componentStack: scrubStack(cut(r.componentStack, STACK)) }),
  ...(r.part === undefined ? {} : { part: scrub(cut(r.part, PART)) }),
});

export const makeCrashes = (): Crashes => {
  const kept: Array<Crash> = [];
  return {
    record: (report, client, at) => {
      const r = scrubbed(report);
      const same = kept.findIndex(
        (c) => c.client === client && c.message === r.message && c.stack === r.stack,
      );
      const times = same === -1 ? 1 : kept[same]!.times + 1;
      if (same !== -1) kept.splice(same, 1);
      kept.push({ ...r, at, client, times });
      if (kept.length > KEPT) kept.shift();
    },
    recent: () => [...kept],
  };
};
