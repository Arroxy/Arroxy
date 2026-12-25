// The app a client opens (ARCHITECTURE.md, Daemon, "Lifetime"), against a
// stand-in program, never the app.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";
import { osProgram } from "@arroxy/os/processes";
import { clearOwnQuarantine, launchApp, openApp } from "../src/node/connect.ts";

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

it("marks a start macOS held to ask whether to open the app, whether the app ended or the wait ran out", async () => {
  // The stand-in ends at once, as `open -W` does when the person cancels
  // macOS's question, or never, as while the question waits.
  const opened = (code: string) => () => {
    const child = spawn(process.execPath, ["-e", code]);
    cleanups.push(() => child.kill());
    return { process: child, release: () => {}, quarantined: true };
  };
  const ended = await Effect.runPromiseExit(
    openApp(process.execPath, opened("process.exit(1)"))(temp()),
  );
  expect(Exit.isFailure(ended) ? ended.cause.reasons : []).toMatchObject([
    { _tag: "Fail", error: { code: "not_started", quarantined: true } },
  ]);
  const waited = await Effect.runPromise(
    Effect.gen(function* () {
      const opening = yield* Effect.forkChild(
        Effect.flip(openApp(process.execPath, opened("setInterval(() => {}, 1000)"))(temp())),
      );
      yield* TestClock.adjust("2 minutes");
      return yield* Fiber.join(opening);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(waited).toMatchObject({ code: "not_started", quarantined: true });
  expect(waited.message).toMatch(/within 2 minutes/);
});

// Hand-written, modeled on xattr(1) on macOS and on an Arroxy.app copied out
// of a downloaded disk image: `-p` prints the attribute where the file has
// it, `-d -r` deletes it from a folder and everything in it, and fails on a
// bundle this user can't write; the value's leading hex flags carry 0x40
// once a person has approved the app.
const QUARANTINE = "com.apple.quarantine";
const bundleFiles = (
  bundle: string,
  { flags = "0183", writable = true }: { flags?: string; writable?: boolean } = {},
) => {
  const held = new Map(
    [bundle, `${bundle}/Contents/MacOS/Arroxy`].map((f) => [
      f,
      `${flags};6b2418ea;Safari;5377E0ED`,
    ]),
  );
  let writes = 0;
  const xattr = (args: ReadonlyArray<string>) => {
    const at = args.at(-1)!;
    if (args.at(-2) !== QUARANTINE) return undefined;
    if (args[0] === "-p") return held.get(at);
    writes++;
    if (!writable) return undefined;
    for (const f of held.keys())
      if (f === at || (args.includes("-r") && f.startsWith(`${at}/`))) held.delete(f);
    return "";
  };
  return { held, xattr, writes: () => writes };
};

it("takes a download's quarantine off the bundle its own binary runs from, and only that bundle, and says whether macOS will still ask", () => {
  const app = "/Applications/Arroxy.app";
  const binary = `${app}/Contents/MacOS/Arroxy`;
  const own = bundleFiles(app);
  expect(clearOwnQuarantine(app, binary, own.xattr)).toBe(false);
  expect(own.held.size).toBe(0);
  // A run on another binary, as the journeys' plain Node is, leaves the bundle as macOS holds it.
  const other = bundleFiles(app);
  expect(clearOwnQuarantine(app, "/usr/local/bin/node", other.xattr)).toBe(true);
  expect(other.held.size).toBe(2);
  // One this user can't write, such as one another user installed, stays held.
  const theirs = bundleFiles(app, { writable: false });
  expect(clearOwnQuarantine(app, binary, theirs.xattr)).toBe(true);
  // One a person has opened keeps the attribute, approved, and is left alone: nothing asks.
  const approved = bundleFiles(app, { flags: "01c3" });
  expect(clearOwnQuarantine(app, binary, approved.xattr)).toBe(false);
  expect(approved.writes()).toBe(0);
  // One with no quarantine is never written.
  const clean = bundleFiles(app);
  clean.held.clear();
  expect(clearOwnQuarantine(app, binary, clean.xattr)).toBe(false);
  expect(clean.writes()).toBe(0);
});

// Hand-written, modeled on Win32 job objects and a probe run on a Windows 11
// VM: a terminal that ends its job when it closes.  This PowerShell puts
// itself in a job set to kill what is in it once its handle closes
// (`JOBOBJECT_EXTENDED_LIMIT_INFORMATION`, 144 bytes on 64-bit Windows, its
// `LimitFlags` at offset 16, information class 9, flag 0x2000), runs the
// client in it, and closes the handle once its line comes on stdin.  Where it
// goes on past that, nothing was closed: exit code 4.  The calls are declared
// in memory, as `Add-Type` would compile them into a temp folder whose path
// its compiler can't write when it has letters the code page lacks; and the
// client's path is quoted, as a process takes its arguments as one line.
const terminal = `
$ErrorActionPreference = 'Stop'
$b = [Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly([Reflection.AssemblyName]::new('Job'), 'Run').DefineDynamicModule('Job').DefineType('Job', 'Public, Abstract, Sealed')
foreach ($f in @(
  @('CreateJobObjectW', [IntPtr], @([IntPtr], [string])),
  @('SetInformationJobObject', [bool], @([IntPtr], [int], [IntPtr], [int])),
  @('AssignProcessToJobObject', [bool], @([IntPtr], [IntPtr])),
  @('CloseHandle', [bool], @([IntPtr])),
  @('GetCurrentProcess', [IntPtr], @()))) {
  $b.DefinePInvokeMethod($f[0], 'kernel32.dll', 'Public, Static, PinvokeImpl', 'Standard', $f[1], [Type[]]($f[2]), 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig')
}
$job = $b.CreateType()
$handle = $job::CreateJobObjectW([IntPtr]::Zero, $null)
$limits = [Runtime.InteropServices.Marshal]::AllocHGlobal(144)
[Runtime.InteropServices.Marshal]::Copy([byte[]]::new(144), 0, $limits, 144)
[Runtime.InteropServices.Marshal]::WriteInt32($limits, 16, 0x2000)
if (-not $job::SetInformationJobObject($handle, 9, $limits, 144)) { exit 2 }
if (-not $job::AssignProcessToJobObject($handle, $job::GetCurrentProcess())) { exit 3 }
$client = [Diagnostics.ProcessStartInfo]::new($env:NODE, '"' + $env:CLIENT + '"')
$client.WindowStyle = 'Hidden'
[void][Diagnostics.Process]::Start($client)
[void][Console]::In.ReadLine()
[void]$job::CloseHandle($handle)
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
  "an app the client opens from a folder named in Cyrillic and Chinese with a space, in that folder, with the client's environment but for Node's settings and its arguments whole, keeps running when the job the client runs in is closed, as a terminal that ends its job does when it closes",
  async () => {
    const dir = temp();
    // The app's folder is named as a user's may be, in two scripts with a
    // space: a junction to Node's own, which nothing has to copy.  It goes
    // before the temp folder does, so no recursive delete walks into Node's.
    const appFolder = path.join(dir, "Тека 文件夹");
    fs.symlinkSync(path.dirname(process.execPath), appFolder, "junction");
    cleanups.push(() => fs.rmdirSync(appFolder));
    const appFile = path.join(appFolder, path.basename(process.execPath));
    const pipe = `\\\\.\\pipe\\arroxy-open-${path.basename(dir)}`;
    // The client and the app each say so over the pipe: the client's end of
    // it closing is the client ending.
    let shell: ChildProcess | undefined;
    let shellExit: Promise<number | null> | undefined;
    const { client, app, appSocket } = await new Promise<{
      client: net.Socket;
      app: Report;
      appSocket: net.Socket;
    }>((resolve, reject) => {
      let seen: net.Socket | undefined;
      let report: { app: Report; appSocket: net.Socket } | undefined;
      const server = net.createServer((socket) => {
        let text = "";
        socket.on("data", (chunk) => {
          text += chunk;
          if (!text.endsWith("\n")) return;
          const said = JSON.parse(text) as { client: true } | Report;
          if ("client" in said) seen = socket;
          else report = { app: said, appSocket: socket };
          if (seen && report) resolve({ client: seen, ...report });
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
            `launchApp(${JSON.stringify(appFile)})(["-e", ${JSON.stringify(code)}, ${JSON.stringify(pipe)}, "a folder with spaces"]);`,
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
        // A terminal that fails to make its job ends before the client says anything.
        void shellExit.then((exit) =>
          reject(new Error(`the terminal ended first, exit code ${exit}`)),
        );
      });
    });
    const clientEnded = new Promise<void>((done) => client.once("close", () => done()));
    // The app is gone once its end of the pipe closes, so nothing it holds
    // is in use when its folder goes.
    cleanups.push(async () => {
      const closed = new Promise((done) => appSocket.once("close", done));
      try {
        process.kill(app.pid);
      } catch {
        return; // already gone
      }
      if (!appSocket.closed) await closed;
    });
    // Now the job closes, and the client with it.
    shell!.stdin!.write("close\n");
    await clientEnded;
    expect(await shellExit).not.toBe(4);
    expect(app.pid).toBeGreaterThan(0);
    expect(() => process.kill(app.pid, 0)).not.toThrow();
    expect(app.cwd.toLowerCase()).toBe(appFolder.toLowerCase());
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
