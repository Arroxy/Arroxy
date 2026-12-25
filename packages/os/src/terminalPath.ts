// The folders a new Windows terminal searches for a command: the system's
// PATH, then the user's, as the registry holds them now, expanded.  A
// running process's own PATH is the one it inherited when it started, so
// it misses a change made since, such as the app joining its command's
// folder to the user's PATH; a terminal opened now, from the desktop or
// over SSH, gets the registry's.  It crosses PowerShell as base64 of
// UTF-16, never in the console's code page, which would garble a folder
// named in another script, such as a Cyrillic user name.
//
// Node only.

import { execFile } from "node:child_process";
import { dotNetOnly, osProgram } from "./processes.ts";

/**
 * The new terminal's search path on Windows; rejects when PowerShell fails
 * or takes over 30 seconds, so the installer that waits on it never hangs.
 */
export const windowsTerminalPath = (): Promise<ReadonlyArray<string>> =>
  new Promise((resolve, reject) =>
    execFile(
      osProgram("powershell"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `${dotNetOnly}$m = [Environment]::GetEnvironmentVariable('Path', 'Machine'); ` +
          "$u = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames'); " +
          '$v = [Environment]::ExpandEnvironmentVariables("$m;$u"); ' +
          "[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($v))",
      ],
      { windowsHide: true, timeout: 30_000 },
      (e, out) =>
        e === null
          ? resolve(
              Buffer.from(out.trim(), "base64")
                .toString("utf16le")
                .split(";")
                .filter((d) => d !== ""),
            )
          : reject(e),
    ),
  );
