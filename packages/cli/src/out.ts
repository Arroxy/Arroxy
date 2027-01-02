// What the CLI prints, and how it ends.
//
// `--json` prints one JSON object per line, `{type, value}`, where `value`
// is the contract's own value untouched, so a contract field never collides
// with the tag.  Text is for people.  A terminal changes only live redraw,
// prompting and, on stderr, the line that a question for the person waits
// (follow.ts, `tellReports`), never what else is printed or the exit code.

import { Data, Effect, Option, Stream } from "effect";
import { Flag, GlobalFlag } from "effect/cli";
import { type Names, ownPathsIn } from "@arroxy/client/names";
import { Refused, type Session } from "@arroxy/client/session";
import { textOf } from "@arroxy/client/text-file";

export const Json = GlobalFlag.Setting("json")({
  flag: Flag.Boolean("json").pipe(
    Flag.withDescription("Print one JSON object per line, tagged by its type"),
    Flag.withDefault(false),
  ),
});

export type LineType =
  | "status"
  | "record"
  | "page"
  | "plan"
  | "add"
  | "write"
  | "wait"
  | "event"
  | "prompt"
  | "refusal"
  | "error";

// The exit codes, as scripts and agents read them.  A run ends with the
// first that applies: 4 (no core reachable, an unreadable schema, a contract
// mismatch or a core not ready), 2 (usage), 1 (a refused call, a refused or
// partial add, a failed task, or an install no agent host can keep a command
// for), 5 (`wait` timed out), 3 (a task waits for a
// person), 6 (one goes on by itself hours or weeks on, as with a newer downloader),
// 1 (a cancelled or removed task), 0; Ctrl-C while following ends with 130 and
// leaves the tasks going.
export const exitCodes = {
  done: 0,
  failed: 1,
  usage: 2,
  onPerson: 3,
  noCore: 4,
  timedOut: 5,
  waiting: 6,
  stopped: 130,
} as const;

// Ends the run with this code, once its lines are printed.
// `help`: the run ends with the command that shows everything it takes.
export class Exit extends Data.TaggedError("Exit")<{
  readonly code: number;
  readonly help?: true;
}> {}

// Text the core sends carries what sites wrote (titles, descriptions,
// catalog fields), which must reach a terminal as text: an escape
// sequence could retitle the window or rewrite the screen, and a line break
// would break the CLI's lines.  So each line break (CRLF counted once)
// becomes one space, an escape sequence (CSI, ECMA-48's command strings
// with their terminator, or ESC and its final byte) goes whole, and so does
// every other C0 or C1 control but the tab.  Only ESC opens a sequence: a
// C1 byte alone is more often a mis-decoded letter (UTF-8 "ś" read as
// Latin-1 is "\u00c5\u009b") than a terminal's 8-bit form, so it goes alone
// and the text after it stays.
const escapes =
  // oxlint-disable-next-line no-control-regex -- the controls are what it finds
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[\]PX^_][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[ -/]*[0-~]/g;
// oxlint-disable-next-line no-control-regex -- the controls are what it finds
const lineBreaks = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/g;
// oxlint-disable-next-line no-control-regex -- the controls are what it finds
const controls = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;
export const printable = (s: string): string =>
  s.replace(escapes, "").replace(lineBreaks, " ").replace(controls, "");

// A value with its strings printable: `was`, the core's own, where none
// differs from it, else a copy that keeps the core's original under this
// key.  So what a command sends back is what the core wrote, whole or
// copied, wherever it holds no control and no picked folder's path; only a
// part that does needs `exact` before it is copied.  `v` is `was`, or a copy
// of its shape with other strings (`ownPathsIn`).
const original = Symbol("original");
const printableIn = (v: unknown, was: unknown = v): unknown => {
  if (typeof v === "string") return printable(v);
  if (typeof v !== "object" || v === null) return v;
  const entries = Array.isArray(v) ? v.map((x, i) => [i, x] as const) : Object.entries(v);
  const of = was as { readonly [k: string | number]: unknown };
  const clean = entries.map(([k, x]) => [k, printableIn(x, of[k])] as const);
  if (clean.every(([k, x]) => x === of[k])) return was;
  const copy = Array.isArray(v) ? clean.map(([, x]) => x) : Object.fromEntries(clean);
  Object.defineProperty(copy, original, { value: was });
  return copy;
};

// The core's original of a value read through `forText`.  A spread, a
// rest, `read` or any other copy drops it, so a command that copies,
// decodes or takes a field out of an answer to send it starts from
// `exact(value)`; one that passes the value on whole needs nothing.
export const exact = <T>(v: T): T =>
  typeof v === "object" && v !== null && original in v ? (v[original] as T) : v;
const exactIn = (v: unknown): unknown =>
  typeof v !== "object" || v === null
    ? v
    : original in v
      ? v[original]
      : Array.isArray(v)
        ? v.map(exactIn)
        : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, exactIn(x)]));

// The session as text output reads it: every answer, event and refusal
// with its strings printable and each path in a folder of `picked` by the
// folder's own path (`ownPathsIn`), and every part of an answer a command
// sends back as the core wrote it.  Under `--json` it is the session as it is,
// since JSON escapes what a terminal would act on and a script needs the
// values exact.
//
// **Text output reads the core through one filter, `--json` never:** in
// text mode the session reaches the commands through `forText` alone.
// `--json`, and `arroxy call` and `arroxy watch` in text mode, print the
// core's exact values, with DEL, the C1 controls and the Unicode line
// separators written as `\uXXXX` (`escapeRawControls`).  A command that
// reads site text from the core any other way passes it through the same
// `printable`.
export const forText = (s: Session, picked: Names["picked"]): Session => {
  const own = ownPathsIn(picked);
  const shown = (v: unknown) => printableIn(own(v), v);
  const refusalIn = <E>(e: E): E =>
    e instanceof Refused
      ? (new Refused({ refusal: shown(e.refusal) as Refused["refusal"] }) as E)
      : e;
  const text = Effect.map(Effect.serviceOption(Json), (j) => !Option.getOrElse(j, () => false));
  return {
    ...s,
    call: (method, payload) =>
      Effect.flatMap(text, (t) =>
        t
          ? s
              .call(method, exactIn(payload) as typeof payload)
              .pipe(Effect.map(shown), Effect.mapError(refusalIn))
          : s.call(method, payload),
      ),
    watch: (payload) =>
      Stream.unwrap(
        Effect.map(text, (t) =>
          t
            ? s
                .watch(exactIn(payload) as typeof payload)
                .pipe(Stream.map(shown), Stream.mapError(refusalIn))
            : s.watch(payload),
        ),
      ),
  };
};

const write = (stream: NodeJS.WriteStream, text: string) =>
  Effect.sync(() => {
    stream.write(text.endsWith("\n") ? text : `${text}\n`);
  });

export const stdout = (text: string) => write(process.stdout, text);
export const stderr = (text: string) => write(process.stderr, text);

// JSON text with DEL, the C1 controls and the Unicode line and paragraph
// separators, which JSON leaves raw and a terminal or a line reader acts
// on, written as `\uXXXX`: every value reads back the same.
// oxlint-disable-next-line no-control-regex -- the controls are what it finds
const unescaped = /[\u007f-\u009f\u2028\u2029]/g;
export const escapeRawControls = (json: string) =>
  json.replace(unescaped, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * `value` with the webhook's address cut to its host, where it is that record, or
 * an event or a list that brings it: the rest often holds a secret, and what a terminal
 * shows is read by more than the person, such as an agent working in it.  The
 * window shows it whole.
 */
export const withoutSecret = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null) return value;
  const r = value as { readonly [k: string]: unknown };
  const records = r["records"];
  if (Array.isArray(records) && records[0]?._tag === "webhook")
    return { ...r, records: records.map(withoutSecret) };
  if (r["record"] !== undefined) return { ...r, record: withoutSecret(r["record"]) };
  const at = r["_tag"] === "webhook" ? URL.parse(String(r["address"])) : null;
  return at === null ? value : { ...r, address: `${at.protocol}//${at.host}/…` };
};

// One line of output: `value` as a JSON line under `--json`, else `text`.
// An `error` or `refusal` goes to stderr as text and to stdout as JSON, so a
// script reading JSON gets every line on one stream.
export const emit = (type: LineType, value: unknown, text: () => string) =>
  Effect.gen(function* () {
    if (yield* Json)
      return yield* stdout(
        escapeRawControls(JSON.stringify({ type, value: withoutSecret(value) })),
      );
    const t = text();
    if (t === "") return;
    return yield* type === "error" || type === "refusal" ? stderr(t) : stdout(t);
  });

export const NoInput = GlobalFlag.Setting("no-input")({
  flag: Flag.Boolean("no-input").pipe(
    Flag.withDescription("Never prompt: behave as when piped"),
    Flag.withDefault(false),
  ),
});

// One line typed in answer to `question`, through one reader for the whole
// run, so lines typed ahead aren't lost between prompts.  Once input has
// ended, every answer is an empty line, the one waiting when it ended
// included, which the reader's own question leaves pending.
let reader: import("node:readline/promises").Interface | undefined;
let closed: Promise<string> = Promise.resolve("");
let ended = false;
export const ask = (question: string) =>
  Effect.promise(async () => {
    if (ended) return "";
    if (reader === undefined) {
      const readline = await import("node:readline/promises");
      const r = readline.createInterface({ input: process.stdin, output: process.stdout });
      reader = r;
      closed = new Promise((done) =>
        r.on("close", () => {
          ended = true;
          done("");
        }),
      );
      // Ctrl-C at a prompt stops the run (130), as anywhere else, rather
      // than closing input, which would answer with every preselection.
      r.on("SIGINT", () => process.kill(process.pid, "SIGINT"));
    }
    try {
      return await Promise.race([reader.question(question), closed]);
    } catch {
      ended = true;
      return "";
    }
  });

// Whether the CLI may ask: a terminal on both ends, no --no-input, and
// input that hasn't ended, after which every answer would be empty.
export const canAsk = Effect.gen(function* () {
  return (
    !(yield* NoInput) && !ended && process.stdin.isTTY === true && process.stdout.isTTY === true
  );
});

// Lets the process exit once nothing more will be asked; an ask after it,
// as a later run in the same process makes, opens a reader of its own.
export const doneAsking = Effect.sync(() => {
  reader?.close();
  reader = undefined;
  ended = false;
});

// A yes before a step that asks to be confirmed: `--yes`, or asked when the
// CLI may ask.
export const confirmed = (message: string, yes: boolean) =>
  Effect.gen(function* () {
    if (yes) return true;
    if (!(yield* canAsk)) return false;
    return /^y(es)?$/i.test((yield* ask(`${message} [y/N] `)).trim());
  });

// Everything piped in on stdin: waits for a writer that is slower
// than this reader, which `fs.readFileSync(0)` fails on once anything has
// touched `process.stdin`.  Input has ended after it, so nothing is asked.
export const stdinBytes = async (): Promise<Uint8Array> => {
  const chunks: Array<Buffer> = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  ended = true;
  return Buffer.concat(chunks);
};
/** The same as text. */
export const stdinText = async () => textOf(await stdinBytes());

// A secret, typed or piped: never an argument, which every process list and
// shell history shows.  From stdin when asked (`fromStdin`) or when stdin
// isn't a terminal: all of it, less its last line break; else typed at a
// prompt that shows nothing as it is typed.  Empty when nothing came.
export const secret = (prompt: string, fromStdin: boolean) =>
  Effect.promise(async () => {
    if (fromStdin || process.stdin.isTTY !== true) return (await stdinText()).replace(/\r?\n$/, "");
    const readline = await import("node:readline");
    const { Writable } = await import("node:stream");
    let shown = true;
    const out = new Writable({
      write(chunk, encoding, done) {
        if (shown) process.stdout.write(chunk, encoding);
        done();
      },
    });
    const r = readline.createInterface({ input: process.stdin, output: out, terminal: true });
    r.on("SIGINT", () => process.kill(process.pid, "SIGINT"));
    process.stdout.write(prompt);
    shown = false;
    const typed = await new Promise<string>((done) => {
      r.question("", done);
      // Ctrl-D ends input, which leaves the question unanswered.
      r.on("close", () => done(""));
    });
    r.close();
    process.stdout.write("\n");
    return typed.trim();
  });
