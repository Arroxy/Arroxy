// Builds the Windows `arroxy` command's launcher (launcher.cs) with
// the C# compiler every Windows has with .NET Framework 4, so the build
// needs nothing installed.  The app ships one build in its resources.
//
//   node packages/shell/launcher/build.ts <out.exe>

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("launcher.cs", import.meta.url));

/** Compiles the launcher to `out`; Windows only. */
export const buildLauncher = (out: string) => {
  const windir = process.env["SystemRoot"] ?? process.env["windir"] ?? "C:\\Windows";
  const csc = ["Framework64", "Framework"]
    .map((f) => path.join(windir, "Microsoft.NET", f, "v4.0.30319", "csc.exe"))
    .find((f) => fs.existsSync(f));
  if (csc === undefined)
    return Promise.reject(new Error(`No .NET Framework 4 C# compiler in ${windir}`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  return new Promise<void>((resolve, reject) =>
    execFile(
      csc,
      [
        "/nologo",
        "/optimize+",
        "/warnaserror+",
        "/target:exe",
        // The relay's JSON reader, part of .NET Framework 4.
        "/reference:System.Web.Extensions.dll",
        `/out:${out}`,
        source,
      ],
      { windowsHide: true },
      (e, stdout) => (e === null ? resolve() : reject(new Error(`${e.message}\n${stdout}`))),
    ),
  );
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
)
  await buildLauncher(path.resolve(process.argv[2] ?? "arroxy.exe"));
