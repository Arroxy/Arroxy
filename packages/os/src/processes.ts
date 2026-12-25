// What a client or the daemon asks the OS about a process: when a PID
// started and what it runs, which tell a daemon or a tool from a stranger
// that got its PID after it exited (ARCHITECTURE.md, Daemon, "The discovery
// file", and Subprocesses and files).

import { execFile } from "node:child_process";
import * as fs from "node:fs";

// A program the OS ships, by its full path, so no folder on a PATH can
// stand in for it.
const systemRoot = () => process.env["SystemRoot"] ?? "C:\\Windows";
export const osProgram = (name: "open" | "powershell" | "ps" | "taskkill" | "xattr"): string =>
  name === "open"
    ? "/usr/bin/open"
    : name === "xattr"
      ? "/usr/bin/xattr"
      : name === "ps"
        ? "/bin/ps"
        : name === "taskkill"
          ? `${systemRoot()}\\System32\\taskkill.exe`
          : `${systemRoot()}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

/**
 * What each PowerShell script Arroxy runs for itself begins with, so that it
 * calls .NET alone: a command a module has, such as `Get-Process`,
 * `New-Object` or `ConvertTo-Json`, fails at once.  To find one, PowerShell
 * reads the installed modules until one has it, and the list it keeps of them
 * can't be read while another process holds it: a small question then took 11
 * to 29 s instead of half a second, on a machine with many modules (GitHub's
 * Windows image, 2026-12-25).  PowerShell's own few, such as `ForEach-Object`,
 * and programs on the PATH stay.
 */
export const dotNetOnly = "$PSModuleAutoLoadingPreference = 'None'; ";

// What an OS program prints, trimmed, run without blocking the daemon, in
// an environment of its own and with its stderr kept from the daemon's;
// rejects when it fails or prints nothing.  `ps` runs in the C locale but
// for its characters, which are UTF-8: in C it escapes each byte of a path
// beyond ASCII (`M-PM-"`), so a program under a folder named in another
// script would read as another file.
const askOS = (name: "powershell" | "ps", args: ReadonlyArray<string>): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile(
      osProgram(name),
      [...args],
      {
        encoding: "utf8",
        windowsHide: true,
        env:
          process.platform === "win32"
            ? { SystemRoot: systemRoot() }
            : { LC_CTYPE: "UTF-8", TZ: "UTC0" },
      },
      (e, out) => {
        const text = out.trim();
        if (e !== null || text === "") reject(e ?? new Error(`${name} printed nothing`));
        else resolve(text);
      },
    ),
  );

// When each of `pids` started, in epoch milliseconds by the OS's clock,
// how much earlier than the truth that reading may be, and the file the PID
// runs, resolved; a PID the OS can't vouch for is absent, and nothing here
// fails.  Linux counts from a boot time in whole seconds, and macOS shows
// whole seconds, so their readings run up to a second early; Windows keeps
// the creation time itself.  One look for them all: on Windows, one
// PowerShell run, which `exit 0` keeps from failing when a PID is gone, and
// which prints each path as base64 of UTF-16, never in the console's code
// page, which turns a letter it lacks into `?` (a Cyrillic user name on
// English Windows); a process whose path PowerShell can't read prints no
// line, as that fails inside the `try`.
// The run takes about a second, which only three paths pay: Force stop,
// the first start after a crash that left tools running, and a start that
// finds the data folder held while nothing answers at the endpoint its
// discovery file names, if that file names a running process.  Why not a
// `cscript` query to WMI, which takes milliseconds: it runs a script from
// Temp, which antivirus heuristics treat as a malware pattern and companies
// switch off, so it would need this run as its fallback anyway.
export interface Started {
  readonly at: number;
  readonly early: number;
  readonly image: string;
}
export const startsOf = async (
  pids: ReadonlyArray<number>,
): Promise<ReadonlyMap<number, Started>> => {
  const found = new Map<number, Started>();
  const add = async (pid: number, at: number, early: number, file: string) => {
    if (!Number.isFinite(at) || file === "") return;
    try {
      found.set(pid, { at, early, image: await fs.promises.realpath(file) });
    } catch {
      // gone, or a file we can't see
    }
  };
  if (pids.length === 0) return found;
  if (process.platform === "linux") {
    for (const pid of pids)
      try {
        const boot = /^btime (\d+)$/m.exec(await fs.promises.readFile("/proc/stat", "utf8"));
        const stat = await fs.promises.readFile(`/proc/${pid}/stat`, "utf8");
        // Field 22, after the command name, which may hold spaces: clock
        // ticks since boot, which Linux shows userspace at 100 a second.
        const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
        const file = await fs.promises.readlink(`/proc/${pid}/exe`);
        await add(pid, Number(boot?.[1]) * 1000 + ticks * 10, 1_010, file);
      } catch {
        // gone, or nothing to read
      }
    return found;
  }
  const out = await (
    process.platform === "win32"
      ? askOS("powershell", [
          "-NoProfile",
          "-Command",
          `${dotNetOnly}foreach ($id in ${pids.join(",")}) { try { $p = [Diagnostics.Process]::GetProcessById($id); '{0}|{1}|{2}' -f $id, ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds(), [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($p.MainModule.FileName)) } catch {} }; exit 0`,
        ])
      : askOS("ps", ["-o", "pid=,lstart=,comm=", "-p", pids.join(",")])
  ).catch(() => "");
  for (const line of out.split(/\r?\n/)) {
    if (process.platform === "win32") {
      const [pid, at, file] = line.split("|");
      await add(Number(pid), Number(at), 0, Buffer.from(file ?? "", "base64").toString("utf16le"));
    } else {
      // `lstart` in the C locale's form, in UTC: "Sat Nov  7 13:26:09 2026".
      const m = /^\s*(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
      if (m !== null) await add(Number(m[1]), Date.parse(`${m[2]} GMT`), 1_000, m[3]!);
    }
  }
  return found;
};

// The processes of group `pgid`, each as `startsOf` reads it.  Linux reads
// /proc, others ask `ps`; Windows has no groups.  Nothing here fails.
export const membersOf = async (
  pgid: number,
): Promise<ReadonlyArray<Started & { readonly pid: number }>> => {
  if (process.platform === "win32") return [];
  let pids: ReadonlyArray<number>;
  if (process.platform === "linux") {
    const found: Array<number> = [];
    for (const name of await fs.promises.readdir("/proc").catch(() => [] as Array<string>)) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const stat = await fs.promises.readFile(`/proc/${name}/stat`, "utf8");
        // Field 5, after the command name, which may hold spaces.
        if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]) === pgid)
          found.push(Number(name));
      } catch {
        // gone
      }
    }
    pids = found;
  } else {
    const out = await askOS("ps", ["-A", "-o", "pid=,pgid="]).catch(() => "");
    pids = out.split(/\r?\n/).flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
      return m !== null && Number(m[2]) === pgid ? [Number(m[1])] : [];
    });
  }
  if (pids.length === 0) return [];
  return [...(await startsOf(pids))].map(([pid, started]) => ({ pid, ...started }));
};

// An AppImage runs from a mount named anew at every run
// (`/tmp/.mount_<name><random>/…`), so its binary is the same program at
// another path each time.
const appImageMount = /\/\.mount_[^/]+\//;

/** Whether two resolved binary paths are one program, an AppImage's mounts apart included. */
export const sameImage = (a: string, b: string) =>
  a === b || a.replace(appImageMount, "/.mount_/") === b.replace(appImageMount, "/.mount_/");

// Whether `pid` is still the daemon that wrote a discovery file naming it
// with `startedAt`, its runtime's own start by its own clock in whole epoch
// milliseconds: it runs `image`, resolved, and the OS's reading of its
// start is no later than that plus a tenth of a second for two clocks read
// apart.  No lower bound: no process that started earlier can hold the PID
// now.  Any other `startedAt` matches nothing.  A wall-clock step since the
// start moves Linux's reading: forward, the real daemon fails the check and
// the user ends it by hand; backward, a stranger's window grows by the
// step.
export const isDaemon = async (pid: number, startedAt: string, image: string) => {
  if (!/^\d+$/.test(startedAt) || !Number.isSafeInteger(pid) || pid <= 0) return false;
  const seen = (await startsOf([pid])).get(pid);
  return seen !== undefined && sameImage(seen.image, image) && seen.at <= Number(startedAt) + 100;
};

/**
 * A check of whether the daemon a discovery file names, `pid` with
 * `startedAt` as `isDaemon` reads them, has ended: no process has the
 * PID, or the one that has it started later, a stranger that got it.  A
 * process the OS refuses a signal to runs, and so does a zombie, until its
 * parent reaps it.  When the OS can't say when `pid` started, or
 * `startedAt` isn't a time, it hasn't ended.  A running PID's start costs a
 * process to read (on Windows a PowerShell call of about a second), so each
 * check reads it once per `pid` and `startedAt`, whatever the OS answered.
 */
export const endedCheck = () => {
  const starts = new Map<string, Promise<boolean>>();
  return async (pid: number, startedAt: string): Promise<boolean> => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    try {
      process.kill(pid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EPERM") return true;
    }
    if (!/^\d+$/.test(startedAt)) return false;
    const key = `${pid} ${startedAt}`;
    const known = starts.get(key);
    if (known !== undefined) return known;
    const read = startsOf([pid]).then((seen) => {
      const at = seen.get(pid)?.at;
      return at !== undefined && at > Number(startedAt) + 100;
    });
    starts.set(key, read);
    return read;
  };
};
