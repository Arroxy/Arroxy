// `spawn` from `@arroxy/os/spawn`: a program that fails to start, however
// Node reports it, reaches the caller the way Node's own `spawn` reports a
// missing file.  Each expected value is what Node itself does for that
// missing file, read in the same run.

import type { ChildProcess, SpawnOptions } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it } from "vitest";
import { spawn } from "../src/spawn.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-spawn-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// What a caller sees of a child that never started: its events in order
// until `close`, the error's shape, and what's left on the child.
const seen = (child: ChildProcess) =>
  new Promise((resolve) => {
    const events: Array<string> = [];
    for (const name of ["spawn", "exit"]) child.on(name, () => events.push(name));
    let error: NodeJS.ErrnoException | undefined;
    child.on("error", (e: NodeJS.ErrnoException) => {
      events.push("error");
      error = e;
    });
    child.on("close", (code: number, signal: string | null) => {
      events.push("close");
      resolve({
        events,
        close: [code, signal],
        error: error && {
          message: error.message,
          errno: error.errno,
          code: error.code,
          syscall: error.syscall,
          path: error.path,
        },
        pid: child.pid,
        exitCode: child.exitCode,
        piped: [child.stdin !== null, child.stdout !== null, child.stderr !== null],
        killed: child.kill(),
      });
    });
  });

// A file the OS refuses to run, which Node throws for rather than emits:
// on Windows an empty .exe; elsewhere a path through a file (ENOTDIR), since
// Linux hands an empty file to /bin/sh, which runs it.
const refused = () => {
  if (process.platform === "win32") {
    const exe = path.join(dir, "refused.exe");
    fs.writeFileSync(exe, "");
    return exe;
  }
  const file = path.join(dir, "a-file");
  fs.writeFileSync(file, "");
  return path.join(file, "refused");
};

it.each<[string, SpawnOptions]>([
  ["piped", {}],
  ["ignored", { stdio: "ignore" }],
  ["per slot", { stdio: ["ignore", "pipe", "ignore"] }],
])(
  "a program the OS refuses to run fails to start as a missing one does: one error naming the file, then close, never spawn or exit (stdio %s)",
  async (_, options) => {
    const file = refused();
    const missing = path.join(dir, "missing");
    const [got, node] = await Promise.all([
      seen(spawn(file, ["--an-arg"], options)),
      seen(spawn(missing, ["--an-arg"], options)),
    ]);
    const code = (got as { error: { code: string } }).error.code;
    const errno = (got as { error: { errno: number } }).error.errno;
    // Node's own answer for the missing file, with that file and errno
    // swapped in: everything else must match.
    const expected = JSON.parse(
      JSON.stringify(node)
        .replaceAll(JSON.stringify(missing).slice(1, -1), JSON.stringify(file).slice(1, -1))
        .replaceAll("ENOENT", code),
    ) as { close: Array<unknown>; error: { errno: number }; exitCode: number };
    expected.close[0] = errno;
    expected.error.errno = errno;
    expected.exitCode = errno;
    expect(code).not.toBe("ENOENT");
    expect(got).toEqual(expected);
  },
);

it("an invalid argument, a bug in the caller, still throws", () => {
  expect(() => spawn(path.join(dir, "missing"), "not an array" as never)).toThrow(
    expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
  );
});

it("takes Node's own forms of arguments: with none given, the options third still apply", async () => {
  const missing = path.join(dir, "missing");
  const failed = (child: ChildProcess) =>
    new Promise<boolean>((resolve) => child.once("error", () => resolve(child.stdout === null)));
  expect({
    // Node takes it, as plain JavaScript may pass it; its types don't.
    undefinedArgs: await failed(
      spawn(missing, undefined as unknown as ReadonlyArray<string>, { stdio: "ignore" }),
    ),
    noArgs: await failed(spawn(missing, { stdio: "ignore" })),
  }).toEqual({ undefinedArgs: true, noArgs: true });
});
