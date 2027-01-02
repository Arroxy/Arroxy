// What the suites that run the real tools share: a tool unpacked from the
// dev tools cache (@arroxy/dev/tools) and a plain spawner.  Without the
// cache a suite fails, never skips.

import { type ChildProcess, spawn } from "node:child_process";
import * as readline from "node:readline";
import type { Readable } from "node:stream";
import { Effect, Layer, Sink, Stream } from "effect";
import { Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";

export { tempFolder };

// The cache's newest version of `name` for this machine, unpacked into a
// folder of its own.
export const unpackTool = (name: ToolName): Promise<ToolRef> =>
  unpackDevTool(name, tempFolder(name));

const linesOf = (r: Readable) =>
  Stream.fromAsyncIterable(readline.createInterface({ input: r, crlfDelay: Infinity }), () => {
    throw new Error("unreadable output");
  });
// A plain spawner for the test: each process lives as long as its scope, which
// waits for its end, as the core's does, since Windows lets no one remove a
// file it still has open.  `began` hears of each.
export const spawnerWith = (began: (p: ChildProcess) => void) =>
  Layer.succeed(Spawner, {
    spawn: (c) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const file = c.tool.files[c.file ?? Object.keys(c.tool.files)[0]!]!;
          const p = spawn(file, [...c.args], {
            cwd: c.cwd,
            env: { ...process.env, ...c.env },
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"],
          });
          p.on("error", () => {});
          began(p);
          return p;
        }),
        (p) =>
          Effect.callback<void>((resume) => {
            if (p.pid === undefined || p.exitCode !== null || p.signalCode !== null)
              return resume(Effect.void);
            p.once("exit", () => resume(Effect.void));
            p.kill();
          }),
      ).pipe(
        Effect.map((p) => ({
          stdin: Sink.drain,
          stdout: linesOf(p.stdout),
          stderr: linesOf(p.stderr),
          exit: Effect.callback<number>((resume) => {
            if (p.exitCode !== null) resume(Effect.succeed(p.exitCode));
            else p.once("close", (code) => resume(Effect.succeed(code ?? 1)));
          }),
        })),
      ),
  });
export const spawner = spawnerWith(() => {});
