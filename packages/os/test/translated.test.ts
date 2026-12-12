// `runsTranslated` from `@arroxy/os/translated`: whether the OS says this
// process runs translated, on a Mac under Rosetta and on a Windows on Arm PC.
// The OS's answers are hand-written in the shape the real programs print:
// `sysctl -n sysctl.proc_translated` prints 1 or 0, and `reg query` prints
// the value under its key (read from a Windows 11 ARM64 machine running an
// x64 Node, which saw `process.arch` x64 and PROCESSOR_ARCHITECTURE AMD64).
// Windows CI runs on x64 PCs, so only a run of this function in an x64 Node on
// a Windows on Arm machine, done by hand, checks the real registry read.

import { expect, it } from "vitest";
import { runsTranslated } from "../src/translated.ts";

const registry = (machine: string) =>
  `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment\r\n    PROCESSOR_ARCHITECTURE    REG_SZ    ${machine}\r\n\r\n`;

const host = (platform: NodeJS.Platform, arch: string, answer: string | undefined) => {
  const asked: Array<string> = [];
  return {
    asked,
    host: {
      platform,
      arch,
      ask: (program: "sysctl" | "reg") => (asked.push(program), answer),
    },
  };
};

it.each([
  ["a Mac under Rosetta", "darwin", "x64", "1\n", true],
  ["a Mac running natively", "darwin", "arm64", "0\n", false],
  ["an x64 program on a Windows on Arm PC", "win32", "x64", registry("ARM64"), true],
  ["an x64 program on an x64 Windows PC", "win32", "x64", registry("AMD64"), false],
  ["an Arm program on a Windows on Arm PC", "win32", "arm64", registry("ARM64"), false],
  ["Windows whose registry can't be read", "win32", "x64", undefined, false],
  ["Linux", "linux", "x64", "ARM64", false],
] as const)(
  "reads %s as translated or not as the OS says",
  (_, platform, arch, answer, expected) => {
    const { host: h } = host(platform, arch, answer);
    expect(runsTranslated(h)).toBe(expected);
  },
);

it("asks Windows only for a program that could be translated", () => {
  const arm = host("win32", "arm64", registry("ARM64"));
  runsTranslated(arm.host);
  expect(arm.asked).toEqual([]);
});
