// A Vitest reporter that marks in the log when each test file starts and
// ends, with the time.  Vitest's own reporter prints a file only once it
// ends, so a run killed midway (its CI step's limit, exit 137) otherwise
// leaves no trace of the files it was running; ci-gate.ts's `report` reads
// these marks (`cutShort`).  vitest.config.ts adds it in CI only.

import path from "node:path";
import type { Reporter, TestModule } from "vitest/node";

/** The mark a file's start line opens with: `<STARTED><ISO time> <file>`. */
export const STARTED = "▷ started ";
/** The mark a file's end line opens with: `<ENDED><ISO time> <file>`. */
export const ENDED = "▷ ended ";

/** What a job's record line opens with for a test run whose log has these marks and no end (ci-gate.ts, `cutShort`). */
export const CUT_SHORT = "cut short: ";
/** What opens that line's list of the files it started and never ended, each `<file> (<minutes> min)`, comma-separated, last in the line. */
export const STILL_RUNNING = "still running: ";

const fileOf = (m: TestModule) =>
  path.relative(process.cwd(), m.moduleId).split(path.sep).join("/");

export default class Progress implements Reporter {
  onTestModuleStart(m: TestModule): void {
    console.log(`${STARTED}${new Date().toISOString()} ${fileOf(m)}`);
  }

  onTestModuleEnd(m: TestModule): void {
    console.log(`${ENDED}${new Date().toISOString()} ${fileOf(m)}`);
  }
}
