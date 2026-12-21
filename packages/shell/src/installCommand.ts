// Run by the Windows installer on the app's own binary as Node
// (package/installer.nsh): puts the `arroxy` command on the PATH as the
// app's start does, so a terminal and an agent have it before the app ever
// opens, with the app's own code, so the rule exists once (`serveCommand`'s
// `atStart`: never over another `arroxy`, and not when the user removed it).
// The shim's line for an app that has moved is in English until the app's
// first start writes it again in the user's language.
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { appFolder, serveCommand } from "./command.ts";

const dataFolder = userDataFolder(process.platform, process.env, os.homedir());
// Beside this file in the package's `resources/app/dist`; the launcher in `resources`.
const dist = path.dirname(fileURLToPath(import.meta.url));
await serveCommand({
  packaged: true,
  runtime: process.execPath,
  entry: path.join(dist, "cli.js"),
  launcher: path.join(dist, "..", "..", "arroxy.exe"),
  dataFolder,
  folder: appFolder(dataFolder),
  env: process.env,
  home: os.homedir(),
  platform: process.platform,
}).atStart();
