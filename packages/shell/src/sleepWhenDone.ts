// Sleep when done, the app's side (ARCHITECTURE.md, Waits, "Sleep when
// done"): the core decides when the queue is done and counts down; the app
// on the core's computer holds off idle sleep while the queue's record
// says `keepAwake`, and at `sleepAt` sends `sleep`, putting the computer to
// sleep only once the core took it.  So the computer sleeps only while
// Sleep when done is on, and a Cancel from any client before then wins.
// It also tells the core while a video plays in the app, which the core
// can't see.

import { osProgram } from "@arroxy/os/processes";

/** What the sleeper reads of the queue's record. */
export interface SleepSeen {
  readonly whenDone?: string;
  readonly sleepAt?: string;
  readonly keepAwake?: true;
}

/** How the sleeper reaches the core. */
export interface SleepCore {
  readonly call: (method: string, payload: unknown) => Promise<unknown>;
}

export interface SleeperDeps {
  readonly now: () => number;
  /** Runs `f` after `ms`; the function it returns cancels it. */
  readonly after: (ms: number, f: () => void) => () => void;
  /** Holds off the computer's idle sleep, or lets it go. */
  readonly awake: (on: boolean) => void;
  /** Puts the computer to sleep; rejects with why it couldn't. */
  readonly sleep: () => Promise<void>;
  /** The computer couldn't be put to sleep. */
  readonly failed: (why: string) => void;
  /** The countdown to sleep began. */
  readonly soon: () => void;
  /** Sleep when done went off while the app had no core. */
  readonly wentOff: () => void;
}

const queueEdit = (patch: object) => ({ batch: [{ ref: { _tag: "queue" }, patch }] });
// The core's clock and this one may differ by a moment: a sleep sent just
// before the core's `sleepAt` is sent again this long after.
const AGAIN_MS = 1000;

export const makeSleeper = (deps: SleeperDeps) => {
  let core: SleepCore | undefined;
  let held = false;
  // Whether Sleep when done is on, and whether it was when the core was lost.
  let on = false;
  let lostOn = false;
  // The countdown's end, its timer, and an end this computer slept before.
  let at: string | undefined;
  let cancel: (() => void) | undefined;
  let slept: string | undefined;
  // The pages a video plays in.
  const playing = new Set<unknown>();

  const hold = (want: boolean) => {
    if (want !== held) deps.awake((held = want));
  };
  const edit = (patch: object) => core?.call("edit", queueEdit(patch));
  const timer = (ms: number) => {
    cancel = deps.after(ms, () => {
      cancel = undefined;
      void send();
    });
  };
  const stop = () => {
    cancel?.();
    cancel = undefined;
  };
  const send = async () => {
    try {
      const r = (await edit({ sleep: true })) as
        | {
            readonly results: ReadonlyArray<{
              readonly skipped: ReadonlyArray<{ readonly params?: { readonly why?: unknown } }>;
            }>;
          }
        | undefined;
      if (r === undefined) return;
      const skipped = r.results[0]?.skipped ?? [];
      if (skipped.some((k) => k.params?.why === "too_soon") && at !== undefined)
        return timer(AGAIN_MS);
      // Not taken otherwise, as when turned off a moment before: the core's
      // next record says what now.
      if (skipped.length !== 0) return;
    } catch {
      // Planned again from the next record, whatever it says.
      at = undefined;
      return;
    }
    await deps
      .sleep()
      .catch((e: unknown) => deps.failed(e instanceof Error ? e.message : String(e)));
  };
  const plan = (sleepAt: string | undefined) => {
    if (sleepAt === at) return;
    at = sleepAt;
    stop();
    if (sleepAt === undefined || sleepAt === slept) return;
    timer(Math.max(0, Date.parse(sleepAt) - deps.now()));
    deps.soon();
  };
  return {
    /** The session's core, or undefined once it closed. */
    connect: (c: SleepCore | undefined) => {
      core = c;
      if (c === undefined) {
        lostOn ||= on;
        on = false;
        hold(false);
        plan(undefined);
      } else if (playing.size > 0) void edit({ playing: true })?.catch(() => {});
    },
    /** Each queue record the session's watch sends. */
    queue: (q: SleepSeen) => {
      on = q.whenDone !== undefined;
      if (lostOn && !on) deps.wentOff();
      lostOn = false;
      hold(q.keepAwake === true);
      plan(q.sleepAt);
    },
    /**
     * The computer goes to sleep, or wakes, by itself or by the person's
     * hand.  A countdown that ran then is over: whoever wakes the computer
     * is at it.
     */
    interrupted: () => {
      if (at === undefined) return;
      slept = at;
      stop();
      void edit({ whenDone: null })?.catch(() => {});
    },
    /** Whether a video plays in `page`, any value that stands for it. */
    playing: (page: unknown, plays: boolean) => {
      const before = playing.size > 0;
      if (plays) playing.add(page);
      else playing.delete(page);
      const now = playing.size > 0;
      if (now !== before) void edit({ playing: now ? true : null })?.catch(() => {});
    },
  };
};

// Each platform's call that puts the computer to sleep, each program by its
// full path, so no folder on a PATH stands in for it, and tried in order
// while the one before isn't there:
// - macOS: `pmset sleepnow` (man pmset).
// - Windows: powrprof's SetSuspendState(FALSE, FALSE, FALSE), which asks for
//   sleep, not hibernation, after enabling the SeShutdownPrivilege its
//   remarks require; through PowerShell, which every Windows has.  Computers
//   with Modern Standby are reported to hibernate instead, which keeps what
//   is open as well.  It prints why it couldn't, in the computer's language.
// - Linux: logind's Manager.Suspend over the system bus, `interactive`
//   false so polkit never prompts, by gdbus (GLib, which the Flatpak's
//   runtime has; the Flatpak may talk to org.freedesktop.login1) or by
//   busctl (systemd, beside logind).
const windowsSleep = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ArroxySleep {
  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  struct Privilege { public int Count; public long Luid; public int Attributes; }
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool LookupPrivilegeValue(string system, string name, out long luid);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref Privilege state, int length, IntPtr previous, IntPtr returned);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  [DllImport("powrprof.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.U1)]
  static extern bool SetSuspendState([MarshalAs(UnmanagedType.U1)] bool hibernate, [MarshalAs(UnmanagedType.U1)] bool force, [MarshalAs(UnmanagedType.U1)] bool wakeupEventsDisabled);
  public static int Sleep() {
    IntPtr token;
    Privilege p;
    p.Count = 1;
    p.Attributes = 2;
    if (!OpenProcessToken(GetCurrentProcess(), 0x28, out token)) return Marshal.GetLastWin32Error();
    if (!LookupPrivilegeValue(null, "SeShutdownPrivilege", out p.Luid)) return Marshal.GetLastWin32Error();
    if (!AdjustTokenPrivileges(token, false, ref p, 0, IntPtr.Zero, IntPtr.Zero)) return Marshal.GetLastWin32Error();
    return SetSuspendState(false, false, false) ? 0 : Math.Max(Marshal.GetLastWin32Error(), 1);
  }
}
'@
$why = [ArroxySleep]::Sleep()
if ($why -ne 0) { [Console]::Out.WriteLine((New-Object ComponentModel.Win32Exception $why).Message) }
exit $why`;

const LOGIND = ["org.freedesktop.login1", "/org/freedesktop/login1"] as const;

const sleepCommands = (
  platform: string,
): ReadonlyArray<readonly [string, ReadonlyArray<string>]> => {
  if (platform === "darwin") return [["/usr/bin/pmset", ["sleepnow"]]];
  if (platform === "win32")
    return [
      [
        osProgram("powershell"),
        [
          "-NoProfile",
          "-NonInteractive",
          "-EncodedCommand",
          Buffer.from(windowsSleep, "utf16le").toString("base64"),
        ],
      ],
    ];
  const suspend = "org.freedesktop.login1.Manager";
  return [
    [
      "/usr/bin/gdbus",
      [
        "call",
        "--system",
        "--dest",
        LOGIND[0],
        "--object-path",
        LOGIND[1],
        "--method",
        `${suspend}.Suspend`,
        "false",
      ],
    ],
    ["/usr/bin/busctl", ["call", ...LOGIND, suspend, "Suspend", "b", "false"]],
  ];
};

/**
 * Puts this computer to sleep; rejects with what the command said of why it
 * couldn't.  `run` rejects as Node's promised `execFile` does, with code
 * `ENOENT` where there is no such program.
 */
export const sleepNow = async (
  platform: string,
  run: (file: string, args: ReadonlyArray<string>) => Promise<unknown>,
): Promise<void> => {
  let why = "";
  for (const [file, args] of sleepCommands(platform)) {
    try {
      return void (await run(file, args));
    } catch (error) {
      const e = error as { code?: unknown; stdout?: string; stderr?: string };
      // Its error's message is the whole command line; PowerShell's own errors
      // come as XML.
      why =
        [e.stdout, e.stderr]
          // gdbus puts the error's D-Bus name before logind's own words.
          .map((s) => s?.trim().replace(/^Error: GDBus\.Error:[\w.]+: /, "") ?? "")
          .find((s) => /^[^#]/.test(s)) ?? `${file}: ${String(e.code)}`;
      if (e.code !== "ENOENT") break;
    }
  }
  throw new Error(why);
};
