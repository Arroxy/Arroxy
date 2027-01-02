// Run by the Windows uninstaller on the app's own binary as Node
// (package/installer.nsh): takes the `arroxy` command and its PATH entry, and
// what told the browsers where Arroxy is, away with the app's own code, so each
// rule exists once (`retireCommand`, `retireBrowsers`).
import * as os from "node:os";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { allDone } from "./allDone.ts";
import { retireBrowsers } from "./browsers.ts";
import { appFolder, retireCommand } from "./command.ts";

const about = { home: os.homedir(), platform: process.platform, env: process.env };
const folder = appFolder(userDataFolder(about.platform, about.env, about.home));
await allDone([retireCommand(about), retireBrowsers({ ...about, folder })]);
