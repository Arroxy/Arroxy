// The engines for texts as scripts/engines/build.ts made them, for the tests
// that run the real ones: `ARROXY_ENGINES` names its folder.  Without it such
// a test fails, never skips.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import type { Readable } from "node:stream";
import { Effect, Layer, Sink, Stream } from "effect";
import type { Model } from "@arroxy/engine/modelFiles";
import type { TextTools } from "@arroxy/engine/textProgram";
import { Spawner } from "@arroxy/engine/values";
import { unpackTarBr } from "@arroxy/manifest/tar";
import { tempFolder } from "./temp.ts";

export interface TextEngine {
  readonly tools: TextTools;
  readonly model: Model;
  readonly folder: string;
}

/** The engine's program unpacked in a folder of its own, on `ARROXY_ENGINES_NODE` or this Node. */
export const textEngine = async (engine: string): Promise<TextEngine> => {
  const folder = process.env["ARROXY_ENGINES"];
  if (folder === undefined)
    throw new Error("ARROXY_ENGINES names no folder of scripts/engines/build.ts's");
  const list = JSON.parse(fs.readFileSync(path.join(folder, "engines.json"), "utf8"));
  const { program, needs } = list[engine];
  const dir = path.join(tempFolder(engine), "unpacked");
  fs.mkdirSync(dir);
  await unpackTarBr(path.join(folder, program.archive), dir);
  return {
    folder,
    model: { needs, folder: path.join(folder, "models", engine) },
    tools: {
      runtime: {
        tool: "js-runtime",
        version: process.version,
        dir,
        files: { node: process.env["ARROXY_ENGINES_NODE"] ?? process.execPath },
        env: { ELECTRON_RUN_AS_NODE: "1" },
      },
      program: {
        dir,
        files: {
          program: path.join(dir, program.files.program),
          wasm: path.join(dir, program.files.wasm),
        },
      },
    },
  };
};

const linesOf = (r: Readable) =>
  Stream.fromAsyncIterable(readline.createInterface({ input: r, crlfDelay: Infinity }), () => {
    throw new Error("unreadable output");
  });

/** How many processes it started still run: a closed scope waits for its process's end. */
export const running = { count: 0 };
export const spawner = Layer.succeed(Spawner, {
  spawn: (c) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const p = spawn(c.tool.files[c.file!]!, [...c.args], {
          cwd: c.cwd,
          env: { ...process.env, ...c.env },
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
        running.count += 1;
        p.once("close", () => (running.count -= 1));
        p.on("error", () => {});
        p.stdin.on("error", () => {});
        return p;
      }),
      (p) =>
        Effect.callback<void>((resume) => {
          if (p.exitCode !== null || p.signalCode !== null) return resume(Effect.void);
          p.once("close", () => resume(Effect.void));
          p.kill("SIGKILL");
        }),
    ).pipe(
      Effect.map((p) => ({
        stdin: Sink.forEach((line: string) => Effect.sync(() => void p.stdin.write(`${line}\n`))),
        stdout: linesOf(p.stdout),
        stderr: linesOf(p.stderr),
        exit: Effect.callback<number>((resume) => {
          if (p.exitCode !== null) resume(Effect.succeed(p.exitCode));
          else p.once("close", (code) => resume(Effect.succeed(code ?? 1)));
        }),
      })),
    ),
});
