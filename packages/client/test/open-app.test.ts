// The app a client opens (ARCHITECTURE.md, Daemon, "Lifetime"), against a
// stand-in program, never the app.

import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";
import { osProgram } from "@arroxy/os/processes";
import { type Launch, launchApp, LOCK_LOOKS, openApp } from "../src/node/connect.ts";

// A test that holds a window of the lock read open: while `read` is set, it
// answers in place of the real read.
const lockRead = vi.hoisted(() => ({
  read: undefined as ((dataFolder: string) => boolean | undefined) | undefined,
}));
vi.mock("@arroxy/os/lock", async (original) => {
  const real = await original<typeof import("@arroxy/os/lock")>();
  return {
    ...real,
    lockHeld: (dataFolder: string) =>
      lockRead.read === undefined ? real.lockHeld(dataFolder) : lockRead.read(dataFolder),
  };
});

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-open-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

it("fails a start at once, saying the app closed, when the app ends before a core holds its data folder", async () => {
  // The stand-in refuses the app's `--hidden` and ends, as a crashed app does.
  const exit = await Effect.runPromiseExit(openApp(process.execPath)(temp()));
  const failure = Exit.isFailure(exit) ? exit.cause.reasons : [];
  expect(failure).toMatchObject([{ _tag: "Fail", error: { code: "not_started" } }]);
  expect((failure[0] as { error: { message: string } }).error.message).toMatch(
    /^Arroxy closed before its core started/,
  );
});

it("fails a start whose app had no display to show itself on, marked so the person is told to open Arroxy", async () => {
  const app = new EventEmitter() as ChildProcess;
  const launch: Launch = () => {
    setImmediate(() => app.emit("exit", 1, null));
    return { process: app, release: () => {}, noDisplay: true };
  };
  const exit = await Effect.runPromiseExit(openApp("arroxy", launch)(temp()));
  expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
    { _tag: "Fail", error: { code: "not_started", noDisplay: true } },
  ]);
});

// The app may end the moment its core runs, as a second instance handing over
// to a running app does, and the read of the lock at that moment can fail for a
// reason other than a busy lock: a lock that can't be read isn't one that isn't
// held, so it is read again.
it.each([
  [
    "a client whose app ends while the lock can't be read once reads it again, and its start succeeds once it reads held",
    [undefined, true],
    0,
    "own",
  ],
  [
    "a client whose app ends while the lock stays unreadable fails not_started within a second, saying so, and not as a daemon that never proves itself",
    [],
    1,
    "Arroxy closed before its core started (1), and the data folder's lock can't be read",
  ],
])("%s", async (_name, reads, code, expected) => {
  // An app that runs on, then ends.
  const app = new EventEmitter() as ChildProcess;
  const launch: Launch = () => ({ process: app, release: () => {} });
  let ended = false;
  let looks = 0;
  // The lock reads free until the app ends, so that the app's end is what the
  // client acts on; each read after is told in turn (all are unreadable past the list).
  lockRead.read = () => (ended ? reads[looks++] : false);
  try {
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.exit(openApp("arroxy", launch)(temp())), {
          startImmediately: true,
        });
        ended = true;
        app.emit("exit", code, null);
        yield* TestClock.adjust("1 second");
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(
      Exit.isSuccess(exit)
        ? exit.value
        : (exit.cause.reasons[0] as { error: { message: string } }).error.message,
    ).toBe(expected);
  } finally {
    lockRead.read = undefined;
  }
});

// The lock read before the app opens says whose daemon a start finds: one that
// can't be read says nothing, so a holder is assumed (`ensure()` then starts
// again if it was a drain's tail), never none.
it.each([
  ["fails once and then reads held", [undefined, true, true]],
  ["stays unreadable", [...Array<boolean | undefined>(LOCK_LOOKS).fill(undefined), true]],
])(
  "a start whose first read of the lock %s takes the folder for another's, not for the app's own",
  async (_what, reads) => {
    const app = new EventEmitter() as ChildProcess;
    const launch: Launch = () => ({ process: app, release: () => {} });
    let looks = 0;
    lockRead.read = () => reads[looks++];
    try {
      const exit = await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(Effect.exit(openApp("arroxy", launch)(temp())), {
            startImmediately: true,
          });
          yield* TestClock.adjust("2 seconds");
          return yield* Fiber.join(fiber);
        }).pipe(Effect.provide(TestClock.layer())),
      );
      expect(Exit.isSuccess(exit) ? exit.value : exit).toBe("other");
    } finally {
      lockRead.read = undefined;
    }
  },
);

// Hand-written, modeled on Win32 job objects and a probe run on a Windows 11
// VM: a terminal that ends its job when it closes.  This PowerShell puts
// itself in a job set to kill what is in it once its handle closes
// (`JOBOBJECT_EXTENDED_LIMIT_INFORMATION`, 144 bytes on 64-bit Windows, its
// `LimitFlags` at offset 16, information class 9, flag 0x2000), runs the
// client in it, and closes the handle once its line comes on stdin.  Where it
// goes on past that, nothing was closed: exit code 4.
const terminal = `
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Job {
  [DllImport("kernel32.dll")] public static extern IntPtr CreateJobObjectW(IntPtr a, string n);
  [DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr j, int c, IntPtr i, int l);
  [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
}
'@
$job = [Job]::CreateJobObjectW([IntPtr]::Zero, $null)
$limits = [Runtime.InteropServices.Marshal]::AllocHGlobal(144)
for ($i = 0; $i -lt 144; $i++) { [Runtime.InteropServices.Marshal]::WriteByte($limits, $i, 0) }
[Runtime.InteropServices.Marshal]::WriteInt32($limits, 16, 0x2000)
if (-not [Job]::SetInformationJobObject($job, 9, $limits, 144)) { exit 2 }
if (-not [Job]::AssignProcessToJobObject($job, [Job]::GetCurrentProcess())) { exit 3 }
[void](Start-Process -WindowStyle Hidden $env:NODE -ArgumentList $env:CLIENT)
[void][Console]::In.ReadLine()
[void][Job]::CloseHandle($job)
exit 4
`;

// What the stand-in app tells the test about itself.
type Report = {
  readonly pid: number;
  readonly cwd: string;
  readonly args: ReadonlyArray<string>;
  readonly electronRunAsNode: string | null;
  readonly nodeOptions: string | null;
  readonly marker: string | null;
  readonly bigLength: number;
};

it.runIf(process.platform === "win32")(
  "an app the client opens, in its own folder, with the client's environment but for Node's settings and its arguments whole, keeps running when the job the client runs in is closed, as a terminal that ends its job does when it closes",
  async () => {
    const dir = temp();
    const pipe = `\\\\.\\pipe\\arroxy-open-${path.basename(dir)}`;
    // The client and the app each say so over the pipe: the client's end of
    // it closing is the client ending.
    let shell: ChildProcess | undefined;
    let shellExit: Promise<number | null> | undefined;
    const { client, app } = await new Promise<{ client: net.Socket; app: Report }>(
      (resolve, reject) => {
        let seen: net.Socket | undefined;
        let report: Report | undefined;
        const server = net.createServer((socket) => {
          let text = "";
          socket.on("data", (chunk) => {
            text += chunk;
            if (!text.endsWith("\n")) return;
            const said = JSON.parse(text) as { client: true } | Report;
            if ("client" in said) seen = socket;
            else report = said;
            if (seen && report) resolve({ client: seen, app: report });
          });
          socket.on("error", () => {});
        });
        cleanups.push(() => server.close());
        server.once("error", reject);
        server.listen(pipe, () => {
          const code =
            "const s=require('net').connect(process.argv[1]);s.write(JSON.stringify({pid:process.pid,cwd:process.cwd(),args:process.argv.slice(1),electronRunAsNode:process.env.ELECTRON_RUN_AS_NODE??null,nodeOptions:process.env.NODE_OPTIONS??null,marker:process.env.ARROXY_MARKER??null,bigLength:(process.env.ARROXY_BIG??'').length})+'\\n');setTimeout(()=>{},120000)";
          const clientFile = path.join(dir, "client.ts");
          const connect = pathToFileURL(
            path.join(import.meta.dirname, "../src/node/connect.ts"),
          ).href;
          fs.writeFileSync(
            clientFile,
            [
              `import * as net from "node:net";`,
              `import { launchApp } from ${JSON.stringify(connect)};`,
              `net.connect(${JSON.stringify(pipe)}).write('{"client":true}\\n');`,
              `launchApp(process.execPath)(["-e", ${JSON.stringify(code)}, ${JSON.stringify(pipe)}, "a folder with spaces"]);`,
              "setTimeout(() => {}, 120000);",
            ].join("\n"),
          );
          shell = spawn(
            osProgram("powershell"),
            [
              "-NoProfile",
              "-NonInteractive",
              "-EncodedCommand",
              Buffer.from(terminal, "utf16le").toString("base64"),
            ],
            {
              stdio: ["pipe", "ignore", "ignore"],
              windowsHide: true,
              env: {
                ...process.env,
                NODE: process.execPath,
                CLIENT: clientFile,
                // What the client's launch hands on, and what it doesn't.
                ELECTRON_RUN_AS_NODE: "1",
                NODE_OPTIONS: "--no-warnings",
                ARROXY_MARKER: "kept",
                // A big environment, as a CI shell has.
                ARROXY_BIG: "x".repeat(16_000),
              },
            },
          );
          const started = shell;
          cleanups.push(() => started.kill());
          shellExit = new Promise<number | null>((done) => started.once("exit", done));
        });
      },
    );
    const clientEnded = new Promise<void>((done) => client.once("close", () => done()));
    cleanups.push(() => {
      try {
        process.kill(app.pid);
      } catch {
        // already gone
      }
    });
    // Now the job closes, and the client with it.
    shell!.stdin!.write("close\n");
    await clientEnded;
    expect(await shellExit).not.toBe(4);
    expect(app.pid).toBeGreaterThan(0);
    expect(() => process.kill(app.pid, 0)).not.toThrow();
    expect(app.cwd.toLowerCase()).toBe(path.dirname(process.execPath).toLowerCase());
    expect(app.args).toEqual([pipe, "a folder with spaces"]);
    expect(app).toMatchObject({
      electronRunAsNode: null,
      nodeOptions: null,
      marker: "kept",
      bigLength: 16_000,
    });
  },
);

it.runIf(process.platform === "win32")(
  "an app opened with an output file writes its output and errors to the files named, a word with & reaches it whole, and the client sees the app's own exit code",
  async () => {
    const log = path.join(temp(), "app.log");
    const app = "console.log(process.argv[1]);console.error('failed');process.exit(7)";
    const { process: watched } = launchApp(process.execPath, { output: log })(["-e", app, "a&b"]);
    const code = await new Promise((done) => watched.once("exit", done));
    expect(code).toBe(7);
    expect(fs.readFileSync(log, "utf8").trim()).toBe("a&b");
    expect(fs.readFileSync(`${log}.err`, "utf8").trim()).toBe("failed");
  },
);
