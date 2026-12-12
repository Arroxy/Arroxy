// A stop ends the daemon's process (ARCHITECTURE.md, Daemon, Lifetime),
// though a request the OS doesn't answer holds one of Node's pool threads:
// Node's exit waits for every pool thread, so the daemon ends itself by a
// signal once its grace is up.  A FIFO no one writes to, set as the
// cookies file, is such a request on any POSIX machine, as a lookup with
// no DNS is in a CI machine.  A daemon of its own, which it leaves stuck.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it, onTestFinished } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { startDaemon, tempFolder } from "./daemon.ts";

const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e);

// Windows has no FIFO a path opens, and ends itself by TerminateProcess.
it.runIf(process.platform !== "win32")(
  "a stop that a read of the cookies file outlasts ends the daemon by SIGKILL once it said it stopped, its discovery file removed",
  async () => {
    const data = tempFolder("data");
    const fifo = path.join(tempFolder("fifo"), "cookies.txt");
    execFileSync("mkfifo", [fifo]);
    const daemon = startDaemon(data);
    // A daemon stuck in its exit ignores the SIGTERM the harness ends it with.
    onTestFinished(() => {
      daemon.process.kill("SIGKILL");
    });
    await daemon.next("ready");
    // The setting's write looks at the file, and answers once the read
    // gave up waiting on it, which stays open in a pool thread.
    await run(
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) =>
          s.call("edit", {
            batch: [{ ref: { _tag: "setting", key: "cookies_file" }, patch: { value: fifo } }],
          }),
        ),
      ),
    );
    await run(stop(data, "cli"));
    await daemon.exited;
    await daemon.next("stopped");
    expect(daemon.process.signalCode).toBe("SIGKILL");
    expect(fs.existsSync(path.join(data, "discovery.json"))).toBe(false);
  },
);
