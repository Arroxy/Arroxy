// CI, after the packages are installed: puts Electron's binary where the
// `electron` package expects it, for the black-box run on Electron and the
// shell's journeys.  The package's own install script does it where it can
// (a runner that sets ARROXY_CI_MIRROR is read from it); on Windows its zip
// reader has no native binding for the runner, so the zip is fetched
// here, checked against the SHA-256 the package pins in `checksums.json`,
// and unpacked by Windows' own `tar`.
//
//   node scripts/ci-electron.ts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";

const require = createRequire(path.resolve("packages/shell/package.json"));
const mirror = process.env["ARROXY_CI_MIRROR"];
if (mirror !== undefined && mirror !== "")
  process.env["ELECTRON_MIRROR"] = `${mirror}/github.com/electron/electron/releases/download/`;

if (process.platform !== "win32") {
  execFileSync(process.execPath, [require.resolve("electron/install.js")], { stdio: "inherit" });
} else {
  const root = path.dirname(require.resolve("electron/package.json"));
  const { version } = require("electron/package.json") as { version: string };
  const name = `electron-v${version}-win32-${process.arch}.zip`;
  const base =
    process.env["ELECTRON_MIRROR"] ?? "https://github.com/electron/electron/releases/download/";
  const response = await fetch(`${base}v${version}/${name}`);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const pinned = (require("electron/checksums.json") as Record<string, string>)[name];
  const got = createHash("sha256").update(zip).digest("hex");
  if (got !== pinned) throw new Error(`${name} is not the file the package pins (${got})`);
  const file = path.join(process.env["RUNNER_TEMP"] ?? process.env["TEMP"] ?? ".", name);
  fs.writeFileSync(file, zip);
  const dist = path.join(root, "dist");
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(dist);
  const tar = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-xf", file, "-C", dist], { stdio: "inherit" });
  fs.writeFileSync(path.join(root, "path.txt"), "electron.exe");
}
