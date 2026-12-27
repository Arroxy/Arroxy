// Dev daemons a test starts are processes of their own, detached so they
// outlive the short command that starts one (`pnpm dev start`), and so they
// outlive a test run killed before its hooks ran, too.  A reaper ties a
// folder's daemons to the process that made it: a small process of its own
// that holds the read end of a pipe from that one, and once the pipe closes,
// which the OS does however its owner ended, stops every dev daemon still
// running in the folder, as on Quit (`reap.ts`).  A daemon the owner
// already stopped is left as it is, so the reaper needs no word of an
// orderly end.  It never deletes anything: a failed test's folder keeps its
// logs.

import { spawn } from "node:child_process";
import type { Socket } from "node:net";
import * as path from "node:path";
import { asNode } from "./logged.ts";

/**
 * Ties the daemons in `folder`, at any depth, to this process: once it
 * ends, killed or not, a reaper waits for each start still under way there,
 * stops every daemon running there, as on Quit, and goes on stopping each
 * that takes a folder there until none has, nor started to, for 10 s (it
 * stops looking after a minute), as one does whose start was under way in
 * another process this one started.
 * It says what it stopped in `<folder>/reaper.log`, a line each time.
 * Never keeps this process alive.
 */
export const reaped = (folder: string): void => {
  const reaper = spawn(process.execPath, [path.join(import.meta.dirname, "reap.ts"), folder], {
    detached: true,
    windowsHide: true,
    stdio: ["pipe", "ignore", "ignore"],
    env: { ...process.env, ...asNode },
  });
  // A reaper that couldn't start, or ended early, leaves nothing to tie.
  reaper.on("error", () => {});
  reaper.unref();
  const pipe = reaper.stdin as Socket;
  pipe.unref();
  pipe.on("error", () => {});
};
