// What the programs of the engines for texts share: the script side of
// textProgram.ts, and one WebAssembly file's memory.  A program is this file
// and its engine's own, run by themselves in a process on Arroxy's Node, so
// neither may import a package.
//
// One JSON object per line: the core's one line on stdin is the job, and each
// line on stdout is something told, the end, or a failure.  A program that ends
// with neither of the last two crashed.

import { readFileSync } from "node:fs";
import * as os from "node:os";
import { createInterface } from "node:readline";
import { gunzipSync } from "node:zlib";

export interface ToProgram<Job> {
  readonly wasm: string; // the author's file
  readonly job: Job;
}
export type FromProgram<Told> =
  | { readonly told: Told }
  | { readonly done: true }
  | { readonly failed: { readonly why: "model" | "input"; readonly raw: string } };

export class Unusable extends Error {
  readonly why: "model" | "input";
  constructor(why: "model" | "input", raw: string) {
    super(raw);
    this.why = why;
  }
}

const say = (m: FromProgram<unknown>) =>
  new Promise<void>((resolve) => process.stdout.write(`${JSON.stringify(m)}\n`, () => resolve()));

/**
 * Does the job stdin's first line gives and ends the process.  `tell`
 * waits until its line is out, and in that wait the process ends if the core has gone.
 */
export const serve = <Job, Told>(
  work: (wasm: string, job: Job, tell: (t: Told) => Promise<void>) => Promise<void>,
): void => {
  try {
    // Beside the person's own programs, never before them.
    os.setPriority(os.constants.priority.PRIORITY_LOW);
  } catch {
    // A system that forbids it runs the work at the usual one.
  }
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("close", () => process.exit(1));
  input.once("line", (line) => {
    const { wasm, job } = JSON.parse(line) as ToProgram<Job>;
    work(wasm, job, async (told) => {
      await say({ told });
      await new Promise((resolve) => setImmediate(resolve));
    })
      .then(
        () => say({ done: true }),
        async (e: unknown) => {
          if (e instanceof Unusable) return say({ failed: { why: e.why, raw: e.message } });
          await new Promise((resolve) => process.stderr.write(`${String(e)}\n`, resolve));
          process.exit(1);
        },
      )
      .then(() => process.exit(0));
  });
};

// TypeScript has these with the browser's types alone, which Node's code goes without.
declare const WebAssembly: {
  readonly instantiate: (
    file: Uint8Array,
    imports: { readonly [module: string]: { readonly [name: string]: () => number } },
  ) => Promise<{ readonly instance: { readonly exports: unknown } }>;
};

/** One stretch of the WebAssembly file's memory. */
export interface Put {
  readonly at: number;
  readonly size: number;
}
export interface Wasm {
  /** Calls the author's function `<name>_<what>`, or `what` itself where that is one. */
  readonly call: (what: string, ...args: ReadonlyArray<number>) => number;
  readonly room: (size: number) => Put;
  readonly put: (bytes: Uint8Array) => Put;
  readonly text: (s: string) => Put; // ends in the 0 a C string has
  readonly free: (p: Put) => void;
  readonly read: (at: number) => string; // the C string there
  readonly view: (p: Put) => DataView; // good until the next call
}

export const openWasm = async (file: string, name: string): Promise<Wasm> => {
  const now = () => performance.now() / 1000;
  const { instance } = await WebAssembly.instantiate(readFileSync(file), { env: { now } });
  const x = instance.exports as unknown as {
    readonly memory: { readonly buffer: ArrayBuffer };
  } & { readonly [f: string]: (...a: ReadonlyArray<number>) => number };
  const call = (what: string, ...args: ReadonlyArray<number>) =>
    (x[`${name}_${what}`] ?? x[what])!(...args);
  const room = (size: number): Put => {
    const at = call("alloc", size) >>> 0;
    if (at === 0) throw new Error(`no memory for ${size} bytes`);
    return { at, size };
  };
  const put = (bytes: Uint8Array) => {
    const p = room(bytes.length);
    new Uint8Array(x.memory.buffer, p.at, p.size).set(bytes);
    return p;
  };
  return {
    call,
    room,
    put,
    text: (s) => put(Buffer.from(`${s}\0`)),
    free: (p) => void call("dealloc", p.at, p.size),
    read: (at) => {
      const memory = new Uint8Array(x.memory.buffer);
      return Buffer.from(memory.subarray(at, memory.indexOf(0, at))).toString("utf8");
    },
    view: (p) => new DataView(x.memory.buffer, p.at, p.size),
  };
};

/** A model's file as its author publishes it, unpacked. */
export const unpacked = (file: string | undefined): Uint8Array => {
  try {
    return gunzipSync(readFileSync(file ?? ""));
  } catch (e) {
    throw new Unusable("model", String(e));
  }
};
