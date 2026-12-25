// How a drained daemon's process ends.  Node's exit waits for every thread
// of its pool, so one held by a request the OS never answers, such as a
// lookup with no DNS, an open of a FIFO no one writes to or a close on a
// dead network drive, would hold the stopped daemon forever, and so for as
// long as it takes would a worker's (`MessagePort`), as one that writes the
// whole database again (erase.ts), which is safe to cut short.
// `exitStopped` exits 0 once no such request is pending; one still pending
// after the grace ends the process by a signal no handler can catch:
// SIGKILL, which Windows carries out as TerminateProcess, exit code 1, and
// which a supervisor counts as a clean stop (ARCHITECTURE.md, Daemon,
// "Lifetime").  The pool's CPU work, such as zlib's and crypto's, always
// ends, and Node doesn't list it.  Only a drained daemon gets this: one
// that exits before it listens keeps its code, which the app reads.

const HOLDING: ReadonlySet<string> = new Set([
  "FSReqCallback",
  "FSReqPromise",
  "CloseReq",
  "GetAddrInfoReqWrap",
  "GetNameInfoReqWrap",
  "MessagePort",
]);
const EXIT_GRACE_MS = 1_000;

export const exitStopped = (graceMs: number = EXIT_GRACE_MS): void => {
  const until = Date.now() + graceMs;
  const attempt = () => {
    if (!process.getActiveResourcesInfo().some((r) => HOLDING.has(r))) process.exit(0);
    else if (Date.now() >= until) process.kill(process.pid, "SIGKILL");
    else setTimeout(attempt, 50);
  };
  attempt();
};
