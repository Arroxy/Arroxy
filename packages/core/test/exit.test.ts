// The exit rule of a drained daemon (exit.ts), in a process of its own that
// holds a thread of Node's pool with an open of a FIFO, as a daemon's read
// of one would: only a real process shows how its exit ends.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "@effect/vitest";

const exitModule = pathToFileURL(path.join(import.meta.dirname, "../src/exit.ts")).href;

// A process that opens `fifo` for reading, which holds a pool thread until
// something opens it for writing, then exits by the rule with `graceMs`;
// `held` once both have begun, which a grace of 0 may end before it says
// so, and `ended` with how it ended.
const holding = (fifo: string, graceMs: number) => {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import * as fs from "node:fs";
       import { exitStopped } from ${JSON.stringify(exitModule)};
       fs.promises.open(${JSON.stringify(fifo)}, "r").then((h) => h.close());
       exitStopped(${graceMs});
       console.log("held");`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  onTestFinished(() => {
    child.kill("SIGKILL");
  });
  const ended = once(child, "exit") as Promise<[number | null, NodeJS.Signals | null]>;
  const held = new Promise<void>((resolve) =>
    child.stdout.on("data", (b: Buffer) => {
      if (b.toString().includes("held")) resolve();
    }),
  );
  return { held, ended };
};

const fifoIn = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-exit-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fifo = path.join(dir, "fifo");
  execFileSync("mkfifo", [fifo]);
  return fifo;
};

// Windows has no FIFO a path opens.
it.runIf(process.platform !== "win32")(
  "a stopped daemon's exit waits for a request the OS hasn't answered and exits 0 once it ends, and ends itself by SIGKILL while one is still held when its grace is up",
  async () => {
    const stuck = holding(fifoIn(), 0);
    expect(await stuck.ended).toEqual([null, "SIGKILL"]);

    const fifo = fifoIn();
    const answered = holding(fifo, 20_000);
    await answered.held;
    // Opened to write while the process waits to read, which lets its open end.
    const h = await fs.promises.open(fifo, "w");
    onTestFinished(() => h.close());
    expect(await answered.ended).toEqual([0, null]);
  },
);
