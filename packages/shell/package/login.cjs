// What a login's launch agent runs (login-agent.plist), in the bundle's
// Contents/Resources, on the bundle's own program in Node mode: macOS may
// refuse an agent an app registers any code but that app's own, a shell for a
// script included.  Opens the bundle as LaunchServices opens an app, in the
// background and hidden, with `--hidden`, and ends.  So the agent's job is
// never the app itself, which unregistering the agent, as turning Start at
// login off does, would end without its Quit.  An Arroxy that runs or is
// starting is left alone: macOS runs this as the agent is registered too,
// where opening the app again would show its window, and at a login macOS may
// be reopening it itself.  Never `open -n`: two that start together after a
// restart can both take the lock an ended one left, and both run.

"use strict";
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const app = path.resolve(process.execPath, "../../..");
// Node mode is this program's alone, not the app's it opens.
const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
// A login that can't tell opens Arroxy all the same.
const running = () => {
  try {
    const list = execFileSync("/usr/bin/lsappinfo", ["list"], {
      encoding: "utf8",
      env,
      timeout: 5000,
    });
    return list.includes(`bundle path="${app}"`);
  } catch {
    return false;
  }
};
if (!running())
  execFileSync("/usr/bin/open", ["-g", "-j", "-a", app, "--args", "--hidden"], { env });
