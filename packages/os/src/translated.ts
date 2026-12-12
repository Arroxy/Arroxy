// Whether this process runs translated from another processor's code, as an
// x64 program does under Rosetta on an Apple Silicon Mac or under Windows'
// emulation on a Windows on Arm PC, which makes its first start slow
// (`startSeconds`, contract/handshake).  Read once, from the OS, since a
// process never starts or stops being translated.
//
// Windows tells a translated process nothing itself: `process.arch` is x64,
// and `PROCESSOR_ARCHITECTURE` and the processor queries answer for the
// processor the program was built for.  The machine's own architecture is in
// the system environment the registry holds.

import { spawnSync } from "node:child_process";

/** How the OS is asked: a program of this OS and its arguments, and what it printed, none when it failed. */
type Ask = (program: "sysctl" | "reg", args: ReadonlyArray<string>) => string | undefined;

/** What `runsTranslated` reads, as a test sets it. */
export interface Host {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly ask: Ask;
}

const run = (file: string, args: ReadonlyArray<string>): string | undefined => {
  const out = spawnSync(file, [...args], { encoding: "utf8", timeout: 2000, windowsHide: true });
  return out.status === 0 ? out.stdout : undefined;
};

const thisHost: Host = {
  platform: process.platform,
  arch: process.arch,
  ask: (program, args) =>
    run(
      program === "sysctl"
        ? "/usr/sbin/sysctl"
        : `${process.env["SystemRoot"] ?? process.env["windir"] ?? "C:\\Windows"}\\System32\\reg.exe`,
      args,
    ),
};

let seen: boolean | undefined;

/** Whether this process is translated; false where the OS can't say. */
export const runsTranslated = (host?: Host): boolean => {
  if (host === undefined && seen !== undefined) return seen;
  const { platform, arch, ask } = host ?? thisHost;
  const translated =
    platform === "darwin"
      ? ask("sysctl", ["-n", "sysctl.proc_translated"])?.trim() === "1"
      : // Only an x64 program is translated on Windows on Arm, the one build shipped.
        platform === "win32" && arch === "x64"
        ? /PROCESSOR_ARCHITECTURE\s+REG_SZ\s+ARM64\b/i.test(
            ask("reg", [
              "query",
              "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment",
              "/v",
              "PROCESSOR_ARCHITECTURE",
            ]) ?? "",
          )
        : false;
  if (host === undefined) seen = translated;
  return translated;
};
