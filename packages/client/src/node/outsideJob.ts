// Opens the app from a client on Windows outside that client's job object
// (ARCHITECTURE.md, Daemon, "Lifetime").
//
// **On Windows a client opens the app through WMI, outside its own job:**
// `Win32_Process.Create`, asked through PowerShell with the client's
// environment but for what `launchApp` drops (`ELECTRON_RUN_AS_NODE`,
// `NODE_OPTIONS`, `ARROXY_COMMAND`), in the app's folder, so a terminal that kills
// its job when it closes doesn't end the app and its daemon with no drain.
// The client watches the PowerShell, which ends when the app does, so a
// start whose app ends before a daemon holds the folder still fails at
// once, and it ends the PowerShell once one does, which leaves the app
// running.  Where WMI can't create the process, the PowerShell starts the
// app itself, in the client's job as before.  Why: Windows' only way to
// leave a job a client can't set is a process another service creates, and
// a closed terminal must not lose downloads.
//
// A terminal may end every process of its job when it closes, and a child
// started from the client, `detached` or not, stays in that job: it breaks
// away only from a job that lets it (`CREATE_BREAKAWAY_FROM_JOB`, or a job
// that sets silent breakaway, as the launcher's own does), and keeps the
// jobs above that don't.  A process the WMI service creates
// (`Win32_Process.Create`) belongs to none of the caller's jobs, and runs
// in the caller's own logon session, so the app opens in the user's desktop.
// Not Task Scheduler, whose task defaults to not starting on battery and
// shows in its list, nor Explorer's `Shell.Application`, which gives no
// PID, so a failed start would wait the full minute.  Reopens if WMI stops
// creating processes outside the caller's job.

import type { ChildProcess } from "node:child_process";
import * as path from "node:path";
import { argv } from "@arroxy/os/commandLine";
import { dotNetOnly, osProgram } from "@arroxy/os/processes";
import { spawn } from "@arroxy/os/spawn";

// The PowerShell's exit code when neither WMI nor its own start could run
// the file, such as one the OS refuses, which `spawn` reports as a start
// failure and a client tells from an app that ended.
const unstarted = 126;

// What the PowerShell child runs.  It reads what to start from its
// environment, which it takes out again so the app doesn't get it, asks WMI to
// start it with this environment (WMI gives the process only the variables it
// is handed, so all of them), and falls back to starting it as a child of its
// own when WMI refuses, as the client would have.  It ends when the app does.
// That start is a command, named with its module so PowerShell looks through
// no other: where a company's policy restricts scripts, .NET's calls are
// refused, so WMI can't be handed the environment, but a command isn't
// refused.  The wait for that start is such a command too, since a script that
// ended early would read as an app that closed.  An exit code is kept only for
// a process whose handle was read while it ran.
const script = `
${dotNetOnly}
$ErrorActionPreference = 'Stop'
$file = $env:ARROXY_START_FILE
$arguments = $env:ARROXY_START_ARGUMENTS
$folder = $env:ARROXY_START_FOLDER
$hidden = $env:ARROXY_START_HIDDEN -eq 'yes'
$env:ARROXY_START_FILE = $env:ARROXY_START_ARGUMENTS = $env:ARROXY_START_FOLDER = $env:ARROXY_START_HIDDEN = $null
$id = $null
try {
  $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
  if ($hidden) { $startup.ShowWindow = 0 }
  $startup.EnvironmentVariables = [string[]]@(
    [Environment]::GetEnvironmentVariables().GetEnumerator() |
      Where-Object { $_.Key -notlike '=*' } |
      ForEach-Object { '{0}={1}' -f $_.Key, $_.Value })
  $made = ([wmiclass]'Win32_Process').Create(('"{0}" {1}' -f $file, $arguments), $folder, $startup)
  if ($made.ReturnValue -eq 0) { $id = $made.ProcessId }
} catch { }
if ($null -eq $id) {
  $started = @{ FilePath = $file; WorkingDirectory = $folder; PassThru = $true }
  if ($hidden) { $started.WindowStyle = 'Hidden' }
  if ($arguments -ne '') { $started.ArgumentList = $arguments }
  $PSModuleAutoLoadingPreference = 'ModuleQualified'
  try { $app = Microsoft.PowerShell.Management\\Start-Process @started } catch { exit ${unstarted} }
  try { $null = $app.Handle } catch { }
  Microsoft.PowerShell.Management\\Wait-Process -InputObject $app
  exit $app.ExitCode
}
$app = $null
try { $app = [Diagnostics.Process]::GetProcessById($id) } catch { }
if ($app) { [void]$app.Handle; $app.WaitForExit(); exit $app.ExitCode }
`;

/**
 * Starts `app` with `args` in its own folder outside this process's job, with
 * this process's environment, and answers the process that ends when the app
 * does: not the app, which no process of ours is the parent of.  Killing it
 * leaves the app running.  The app's output is thrown away, or appended to
 * the file `output` names and, for stderr, that name with `.err` added.
 * Where WMI can't start it, the app is started as a child of that process,
 * which a terminal that ends its job takes down with it.
 */
export const startOutsideJob = (
  app: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  output?: string,
): ChildProcess => {
  // Output goes to files through `cmd`, which WMI's process has no other
  // way to, and which reads `&`, `|` and the like in a word left unquoted.
  const words = args.map((w) => argv(w, output !== undefined)).join(" ");
  const [file, arguments_] =
    output === undefined
      ? [app, words]
      : [
          path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe"),
          `/d /s /c ""${app}" ${words} >> "${output}" 2>> "${output}.err""`,
        ];
  const watcher = spawn(
    osProgram("powershell"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    {
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...env,
        ARROXY_START_FILE: file,
        ARROXY_START_ARGUMENTS: arguments_,
        ARROXY_START_FOLDER: path.dirname(app),
        // `cmd` is a console program, whose window nobody wants; the app's own is its to show.
        ARROXY_START_HIDDEN: output === undefined ? "no" : "yes",
      },
    },
  );
  // Registered first, so a client that listens for `error` hears it before
  // it hears the exit.
  watcher.once("exit", (code) => {
    if (code === unstarted)
      watcher.emit(
        "error",
        Object.assign(new Error(`spawn ${app} ENOEXEC`), {
          code: "ENOEXEC",
          syscall: "spawn",
          path: app,
        }),
      );
  });
  return watcher;
};
