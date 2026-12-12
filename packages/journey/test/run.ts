// The journey's bundle run as a process, and what a reader of a failed run
// needs to see why: the report or what was printed instead, its stderr,
// and the tails of the logs the run left.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";

/** A run of the journey: what it has printed so far, and its exit code once it ends. */
export interface Run {
  readonly child: ChildProcess;
  readonly out: () => string;
  readonly err: () => string;
  readonly ended: Promise<number | null>;
}

/** Runs `bundle` with `args` on `exe` in the environment `env`. */
export const runJourney = (
  exe: string,
  bundle: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv = process.env,
): Run => {
  const child = spawn(exe, [bundle, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (b: Buffer) => (out += b.toString("utf8")));
  child.stderr.on("data", (b: Buffer) => (err += b.toString("utf8")));
  return {
    child,
    out: () => out,
    err: () => err,
    ended: new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    }),
  };
};

// How much of each log the diagnostics show: its end, where a hang stops.
const TAIL_BYTES = 16 * 1024;

const tail = (file: string) => {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch (e) {
    return `(none: ${(e as NodeJS.ErrnoException).code ?? String(e)})`;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, size - TAIL_BYTES);
    const bytes = Buffer.alloc(size - from);
    fs.readSync(fd, bytes, 0, bytes.length, from);
    return `${from > 0 ? `(last ${TAIL_BYTES} of ${size} bytes)\n` : ""}${bytes.toString("utf8")}`;
  } finally {
    fs.closeSync(fd);
  }
};

/**
 * What `run` reported, pretty-printed when it is a report: its stdout, or
 * the file `reportFile` names when the run wrote it there (`--report`);
 * then the tail of each of `logs`, by name: the text a failed test throws.
 */
export const diagnostics = (
  run: Run,
  reportFile: string | undefined,
  logs: { readonly [name: string]: string },
): string => {
  const out =
    reportFile !== undefined && fs.existsSync(reportFile)
      ? fs.readFileSync(reportFile, "utf8")
      : run.out();
  let report: string;
  try {
    report = JSON.stringify(JSON.parse(out), null, 2);
  } catch {
    report = `(no report; its stdout follows)\n${out}`;
  }
  const exit = run.child.exitCode ?? run.child.signalCode ?? "still running";
  return [
    `The journey's run (exit: ${String(exit)})`,
    `--- report ---\n${report}`,
    `--- stderr ---\n${run.err()}`,
    ...Object.entries(logs).map(([name, file]) => `--- ${name}: ${file} ---\n${tail(file)}`),
  ].join("\n");
};
