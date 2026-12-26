// Builds the Windows `arroxy` command's launcher (launcher.cs) with
// the C# compiler every Windows has with .NET Framework 4, so the build
// needs nothing installed.  The app ships one build in its resources.
//
//   node packages/shell/launcher/build.ts <out.exe> [version]

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { fileDetails } from "../package/fileDetails.ts";

const source = fileURLToPath(new URL("launcher.cs", import.meta.url));

// The launcher's details as C#, which the compiler writes into the file.
const detailsSource = (version: string) => {
  const d = fileDetails(version, "Arroxy command");
  const attributes = {
    AssemblyProduct: d.product,
    AssemblyCompany: d.company,
    AssemblyTitle: d.description,
    AssemblyFileVersion: d.version,
    AssemblyInformationalVersion: d.version,
  };
  return `using System.Reflection;\n${Object.entries(attributes)
    .map(([name, value]) => `[assembly: ${name}(${JSON.stringify(value)})]\n`)
    .join("")}`;
};

/** Compiles the launcher of Arroxy `version` to `out`; Windows only. */
export const buildLauncher = async (out: string, version: string = APP_VERSION) => {
  const windir = process.env["SystemRoot"] ?? process.env["windir"] ?? "C:\\Windows";
  const csc = ["Framework64", "Framework"]
    .map((f) => path.join(windir, "Microsoft.NET", f, "v4.0.30319", "csc.exe"))
    .find((f) => fs.existsSync(f));
  if (csc === undefined) throw new Error(`No .NET Framework 4 C# compiler in ${windir}`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const attributes = detailsSource(version);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-launcher-"));
  const details = path.join(work, "details.cs");
  fs.writeFileSync(details, attributes);
  await new Promise<void>((resolve, reject) =>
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
        details,
      ],
      { windowsHide: true },
      (e, stdout) => (e === null ? resolve() : reject(new Error(`${e.message}\n${stdout}`))),
    ),
  ).finally(() =>
    // A scanner may still hold the file the compiler read, which `rmSync` fails
    // on at once; one left in the temporary folder is no failed build.
    fs.promises.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined),
  );
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
)
  await buildLauncher(path.resolve(process.argv[2] ?? "arroxy.exe"), process.argv[3]);
