// Hand-written, modeled on what an AppImage's runtime and launcher hand the
// app: `APPIMAGE` its own file, `APPDIR` the mount its binary runs from,
// `ARGV0` the name it was started by, and `--no-sandbox` first where the
// system gives Chromium no sandbox.

import { expect, it } from "vitest";
import { commandArgs } from "../src/appImageCommand.ts";

it("an AppImage started as old Arroxy's `arroxy` link runs the CLI with the user's arguments, and started any other way, or another AppImage's variables inherited, is the app", () => {
  const appImage = "/home/u/Applications/Arroxy.AppImage";
  const mount = "/tmp/.mount_ArroxyAbC";
  const bin = `${mount}/arroxy-app`;
  const run = { APPIMAGE: appImage, APPDIR: mount };
  const started = (env: NodeJS.ProcessEnv, args: ReadonlyArray<string>, execPath = bin) =>
    commandArgs(env, [execPath, ...args], execPath);
  expect({
    byName: started({ ...run, ARGV0: "arroxy" }, ["task", "list"]),
    byPath: started({ ...run, ARGV0: "/home/u/.local/bin/arroxy" }, ["--help"]),
    noSandbox: started({ ...run, ARGV0: "arroxy" }, ["--no-sandbox", "--help"]),
    bare: started({ ...run, ARGV0: "arroxy" }, []),
    fromItsMenu: started({ ...run, ARGV0: appImage }, ["--no-sandbox"]),
    anotherName: started({ ...run, ARGV0: "arroxy-old" }, ["--help"]),
    noRuntimeName: started(run, ["--help"]),
    // A terminal opened from another AppImage's app hands its variables on,
    // here to an installed Arroxy's command.
    anotherAppImagesTerminal: started(
      { APPIMAGE: "/home/u/Code.AppImage", APPDIR: "/tmp/.mount_CodeXyZ", ARGV0: "arroxy" },
      ["--help"],
      "/opt/Arroxy/arroxy-app",
    ),
    notAnAppImage: started({ ARGV0: "arroxy" }, ["--help"]),
  }).toEqual({
    byName: ["task", "list"],
    byPath: ["--help"],
    noSandbox: ["--help"],
    bare: [],
    fromItsMenu: undefined,
    anotherName: undefined,
    noRuntimeName: undefined,
    anotherAppImagesTerminal: undefined,
    notAnAppImage: undefined,
  });
});

it("an AppImage whose file is itself called `arroxy` runs the CLI only with a user's arguments, and one a client or a login opens hidden is the app under any name", () => {
  const mount = "/tmp/.mount_arroxyAbC";
  const bin = `${mount}/arroxy-app`;
  const file = "/opt/arroxy/arroxy";
  const started = (argv0: string, args: ReadonlyArray<string>, appImage = file) =>
    commandArgs({ APPIMAGE: appImage, APPDIR: mount, ARGV0: argv0 }, [bin, ...args], bin);
  expect({
    withArguments: started("arroxy", ["task", "list"]),
    fromAFileManager: started(file, ["--no-sandbox"]),
    fromAMenuThroughItsLink: started("arroxy", []),
    hidden: started(file, ["--hidden", "--data", "/d"]),
    hiddenWithNoSandbox: started(file, ["--no-sandbox", "--hidden"]),
    atADownload: started(file, ["--download=t_1"]),
    linkHidden: started("arroxy", ["--hidden"], "/home/u/Applications/Arroxy.AppImage"),
  }).toEqual({
    withArguments: ["task", "list"],
    fromAFileManager: undefined,
    fromAMenuThroughItsLink: undefined,
    hidden: undefined,
    hiddenWithNoSandbox: undefined,
    atADownload: undefined,
    linkHidden: undefined,
  });
});
