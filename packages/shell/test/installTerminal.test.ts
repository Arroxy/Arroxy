import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { commandLine } from "@arroxy/os/commandLine";
import { afterEach, expect, it } from "vitest";
import {
  installCommandOf,
  type Launch,
  openInstallTerminal,
  type TerminalHost,
  thisComputer,
} from "../src/installTerminal.ts";

const made: Array<string> = [];
afterEach(() => {
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const folder = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-terminal-test-"));
  made.push(d);
  return d;
};

// A computer where `started` answers whether each program it is asked to
// start starts, recording each.
const host = (
  platform: NodeJS.Platform,
  env: TerminalHost["env"] = {},
  started: (l: Launch) => boolean = () => true,
) => {
  const tried: Array<Launch> = [];
  const h: TerminalHost = {
    platform,
    env,
    tmp: () => fs.mkdtempSync(path.join(folder(), "script-")),
    start: (l) => {
      tried.push(l);
      return Promise.resolve(started(l));
    },
  };
  return { h, tried };
};

// Hand-written, shaped as the core's queue record carries the offer to install
// the tool in a visible terminal on the notice about it, beside its Set up
// again (packages/core/src/front.ts); the queue's own actions carry only offers,
// such as a found tool to use.
const queue = {
  _tag: "queue",
  actions: [
    { code: "use_found_tool", params: { tool: "ffmpeg", path: "/opt/homebrew/bin/ffmpeg" } },
  ],
  notices: [
    {
      code: "manifest_stale",
      actions: [],
    },
    {
      code: "tool_blocked",
      tool: "yt-dlp",
      actions: [
        { code: "retry_tool", params: { tool: "yt-dlp" } },
        {
          code: "install_tool",
          params: { tool: "yt-dlp", manager: "homebrew", command: "brew install yt-dlp" },
        },
      ],
    },
  ],
};

it("Install runs only the command the queue record offers for that tool, and nothing for a tool it offers none for", () => {
  expect(installCommandOf(queue, "yt-dlp")).toBe("brew install yt-dlp");
  expect(installCommandOf(queue, "ffmpeg")).toBeUndefined();
  expect(installCommandOf(undefined, "yt-dlp")).toBeUndefined();
});

it("on macOS Terminal opens the command's script in a new window, and an open that fails answers false and leaves no script", async () => {
  const mac = host("darwin");
  expect(await openInstallTerminal("brew install yt-dlp", mac.h)).toBe(true);
  const script = mac.tried[0]?.args.at(-1) ?? "";
  expect(mac.tried.map((l) => [l.file, ...l.args])).toEqual([
    ["/usr/bin/open", "-a", "Terminal", script],
  ]);
  // Terminal runs a `.command` file only when it may be run; Windows,
  // where this test may run too, keeps no execute bit.
  expect(script).toMatch(/\.command$/);
  expect(fs.statSync(script).mode & 0o700).toBe(process.platform === "win32" ? 0o600 : 0o700);

  const failed = host("darwin", {}, () => false);
  expect(await openInstallTerminal("brew install yt-dlp", failed.h)).toBe(false);
  expect(fs.existsSync(path.dirname(failed.tried[0]?.args.at(-1) ?? ""))).toBe(false);
});

it("on Windows PowerShell runs the command in a console of its own that stays open", async () => {
  const win = host("win32", { ComSpec: "C:\\Windows\\system32\\cmd.exe" });
  expect(await openInstallTerminal("winget install --id yt-dlp.yt-dlp -e", win.h)).toBe(true);
  const [first] = win.tried;
  expect(first?.file).toBe("C:\\Windows\\system32\\cmd.exe");
  expect(first?.args).toContain("-NoExit");
  const ran = Buffer.from(first?.args.at(-1) ?? "", "base64").toString("utf16le");
  expect(ran.split("\n")).toContain("winget install --id yt-dlp.yt-dlp -e");
});

it("on Linux the user's default terminal opens the script, else the first desktop terminal there that starts, and with none Install answers false and leaves no script", async () => {
  const bin = folder();
  const program = (name: string) => {
    fs.writeFileSync(path.join(bin, name), "", { mode: 0o755 });
    return path.join(bin, name);
  };
  const env = { PATH: bin };
  // Each terminal gets the shell and the script as the last two words,
  // so a temporary folder mounted noexec still runs it.
  const ran = (tried: ReadonlyArray<Launch>) => tried.map((l) => [l.file, ...l.args.slice(-2)]);

  const gnome = program("gnome-terminal");
  const konsole = program("konsole");
  const desktop = host("linux", env, (l) => l.file === konsole);
  expect(await openInstallTerminal("sudo apt install ffmpeg", desktop.h)).toBe(true);
  const script = desktop.tried[0]?.args.at(-1) ?? "";
  expect(script).not.toBe("");
  expect(ran(desktop.tried)).toEqual([
    [gnome, "/bin/sh", script],
    [konsole, "/bin/sh", script],
  ]);

  const chosen = program("x-terminal-emulator");
  const debian = host("linux", env);
  expect(await openInstallTerminal("sudo apt install ffmpeg", debian.h)).toBe(true);
  expect(debian.tried.map((l) => l.file)).toEqual([chosen]);

  const none = host("linux", env, () => false);
  expect(await openInstallTerminal("sudo apt install ffmpeg", none.h)).toBe(false);
  expect(none.tried).toHaveLength(3);
  expect(fs.existsSync(path.dirname(none.tried[0]?.args.at(-1) ?? ""))).toBe(false);
});

it("the terminal shows the command as typed, runs it, then hands the window to the user's shell, and the script is gone", async () => {
  const windows = process.platform === "win32";
  const command = commandLine([process.execPath, "-e", "console.log('installed')"]);
  const shell = path.join(folder(), "user-shell");
  fs.writeFileSync(shell, "#!/bin/sh\necho 'your shell'\n", { mode: 0o755 });
  // A Linux runner may have no terminal: one stands in, as test 4's do.
  const bin = folder();
  fs.writeFileSync(path.join(bin, "xterm"), "", { mode: 0o755 });
  const here = host(process.platform, { ...process.env, PATH: bin, ComSpec: "cmd.exe" });
  expect(await openInstallTerminal(command, here.h)).toBe(true);
  const [launch] = here.tried;
  const out = windows
    ? // -NoExit is what keeps it open there; without it the run ends.
      execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", launch?.args.at(-1) ?? ""],
        { encoding: "utf8" },
      )
    : execFileSync("/bin/sh", [launch?.args.at(-1) ?? ""], {
        encoding: "utf8",
        env: { ...process.env, SHELL: shell },
      });
  expect(out.trim().split(/\r?\n/)).toEqual([
    `${windows ? ">" : "$"} ${command}`,
    "installed",
    ...(windows ? [] : ["your shell"]),
  ]);
  // Windows' script goes encoded, with no file.
  const scriptFolder = windows ? undefined : path.dirname(launch?.args.at(-1) ?? "");
  expect(scriptFolder !== undefined && fs.existsSync(scriptFolder)).toBe(false);
});

it("a terminal program that can't be started, or that hands the script on and fails, counts as not opened", async () => {
  const { start } = thisComputer();
  const node = (code: number) => ({
    file: process.execPath,
    args: ["-e", `process.exit(${code})`],
    waits: true,
  });
  expect(await start(node(1))).toBe(false);
  expect(await start(node(0))).toBe(true);
  // A missing file, and ones the OS refuses to run, which Node throws for at
  // once rather than emitting: a path through a file (ENOTDIR), and an empty
  // file, as a broken download (ENOEXEC, or a bad .exe on Windows; Linux
  // hands that one to /bin/sh, which starts it).
  const refused = path.join(folder(), process.platform === "win32" ? "refused.exe" : "refused");
  fs.writeFileSync(refused, "");
  fs.chmodSync(refused, 0o755);
  const files = [path.join(folder(), "no-terminal"), path.join(refused, "terminal")];
  for (const file of process.platform === "linux" ? files : [...files, refused])
    expect(await start({ file, args: [] }), file).toBe(false);
});
