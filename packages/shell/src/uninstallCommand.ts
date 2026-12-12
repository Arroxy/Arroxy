// Run by the Windows uninstaller on the app's own binary as Node
// (package/installer.nsh): takes the `arroxy` command and its PATH entry
// away with the app's own code, so the rule exists once (`retireCommand`).
import * as os from "node:os";
import { retireCommand } from "./command.ts";

await retireCommand({ home: os.homedir(), platform: process.platform, env: process.env });
