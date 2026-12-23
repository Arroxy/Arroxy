// The Linux package's AppImage, as CI builds it (ARROXY_PACKAGE names its
// folder), started the way old Arroxy's install script left it on a
// user's PATH: a link named `arroxy` (`appImageCommand.ts`).

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import { appFolder } from "../src/command.ts";
import { APP_NAME } from "../src/identity.ts";
import { opensWindow } from "../../../scripts/app-window.ts";

opensWindow(import.meta.filename);

const run = promisify(execFile);

it.runIf(process.platform === "linux")(
  "the AppImage started as `arroxy`, in a terminal with no display, is the command: it prints its version, answers with the command's exit code, and leaves the app's profile unmade",
  async () => {
    const pack = process.env["ARROXY_PACKAGE"];
    if (pack === undefined) throw new Error("ARROXY_PACKAGE names the built package's folder");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-appimage-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const appImage = path.join(dir, "Arroxy.AppImage");
    fs.copyFileSync(path.join(pack, "Arroxy-linux-x64.AppImage"), appImage);
    fs.chmodSync(appImage, 0o755);
    // No FUSE in CI: the AppImage is unpacked and its launcher run with what
    // its runtime would set, the name the user typed included.
    await run(appImage, ["--appimage-extract"], { cwd: dir });
    const home = path.join(dir, "home");
    fs.mkdirSync(home);
    const { DISPLAY: _d, WAYLAND_DISPLAY: _w, XDG_CONFIG_HOME: _c, ...env } = process.env;
    // `--no-sandbox` first, as the launcher puts it where the system gives
    // Chromium no sandbox, and as CI's root needs.
    const root = path.join(dir, "squashfs-root");
    // The app the command opens only ends: the real one, where the system can
    // mount it, starts and makes the very profile looked for below.
    const opened = path.join(dir, "stand-in");
    fs.writeFileSync(opened, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const command = (args: ReadonlyArray<string>) =>
      run(path.join(root, "AppRun"), ["--no-sandbox", ...args], {
        cwd: dir,
        env: {
          ...env,
          HOME: home,
          ARROXY_DATA: path.join(dir, "data"),
          APPIMAGE: opened,
          APPDIR: root,
          ARGV0: "arroxy",
        },
      }).then(
        ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
        (e: { code: number; stdout: string; stderr: string }) => ({
          code: e.code,
          stdout: e.stdout,
          stderr: e.stderr,
        }),
      );
    expect(await command(["--version"])).toEqual({
      code: 0,
      stdout: expect.stringMatching(/^arroxy v\d+\.\d+\.\d+\S*\n$/),
      // Electron may log before the main script runs, such as a missing
      // D-Bus, but never sets up its display platform.
      stderr: expect.not.stringMatching(/platform failed to initialize|Missing X server/i),
    });
    // No core, and no display for the app the command opens: the CLI's own
    // answer, to open Arroxy, and its exit code reach the caller.
    expect(await command(["task", "list"])).toEqual({
      code: 4,
      stdout: "",
      stderr: expect.stringContaining("no desktop session was found"),
    });
    // Neither the app's profile in its data folder nor Electron's default.
    expect(
      [appFolder(path.join(dir, "data")), path.join(home, ".config")].filter(fs.existsSync),
    ).toEqual([]);
  },
);

// The built AppImage copied into a folder of the test's own.
const builtAppImage = () => {
  const pack = process.env["ARROXY_PACKAGE"];
  if (pack === undefined) throw new Error("ARROXY_PACKAGE names the built package's folder");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-appimage-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const appImage = path.join(dir, "Arroxy.AppImage");
  fs.copyFileSync(path.join(pack, "Arroxy-linux-x64.AppImage"), appImage);
  fs.chmodSync(appImage, 0o755);
  return { dir, appImage };
};

// Ubuntu 24.04 on ships no libfuse2, and the legacy runtime stopped there
// with "dlopen(): error loading libfuse.so.2".
it.runIf(process.platform === "linux")("the AppImage's runtime needs no libfuse2", async () => {
  const { appImage } = builtAppImage();
  // The runtime is the file's head, before the app's filesystem, which
  // starts where the runtime itself says.
  const offset = Number((await run(appImage, ["--appimage-offset"])).stdout.trim());
  expect(offset).toBeGreaterThan(0);
  expect(fs.readFileSync(appImage).subarray(0, offset).includes("libfuse.so.2")).toBe(false);
});

// A menu entry that passes `--no-sandbox` drops Chromium's sandbox even
// where the system gives one; only where user namespaces are refused, as
// on Ubuntu 24.04 on, may it go.
it.runIf(process.platform === "linux")(
  "the AppImage's menu entry leaves dropping the sandbox to its launcher, which drops it only where user namespaces are refused",
  async () => {
    const { dir, appImage } = builtAppImage();
    await run(appImage, ["--appimage-extract"], { cwd: dir });
    const root = path.join(dir, "squashfs-root");
    const entries = fs.readdirSync(root).filter((f) => f.endsWith(".desktop"));
    expect(entries).toHaveLength(1);
    const exec = fs
      .readFileSync(path.join(root, entries[0]!), "utf8")
      .split("\n")
      .filter((l) => l.startsWith("Exec="));
    expect(exec).toHaveLength(1);
    expect(exec[0]).not.toMatch(/--no-sandbox/);
    // The launcher, beside a stand-in app that prints its arguments and a
    // stand-in `unshare` that answers as the system would: AppRun finds
    // both in APPDIR, which it puts first on PATH.
    const stand = path.join(dir, "stand-in");
    fs.mkdirSync(stand);
    fs.copyFileSync(path.join(root, "AppRun"), path.join(stand, "AppRun"));
    const script = (name: string, body: string) =>
      fs.writeFileSync(path.join(stand, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    script(APP_NAME, 'echo "$@"');
    const started = async (refused: boolean) => {
      script("unshare", `exit ${refused ? 1 : 0}`);
      return (
        await run(path.join(stand, "AppRun"), ["--x"], {
          env: { ...process.env, APPDIR: stand, APPIMAGE: appImage },
        })
      ).stdout;
    };
    expect([await started(false), await started(true)]).toEqual(["--x\n", "--no-sandbox --x\n"]);
  },
);
