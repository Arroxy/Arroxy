import { expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { daemonEnvironment } from "../src/environment.ts";
import { launchFor, openFile, runLaunch, xdgType, xdgTypesAsOpener } from "../src/opening.ts";

it("a launcher is read by its own exit: a file no app takes rejects, a launcher that can't start rejects", async () => {
  const node = process.execPath;
  await expect(
    runLaunch({ command: node, args: ["-e", "process.exit(0)"], reads: true }),
  ).resolves.toBeUndefined();
  await expect(
    runLaunch({ command: node, args: ["-e", "process.exit(1)"], reads: true }),
  ).rejects.toThrow("exited 1");
  // Explorer and rundll32 exit with codes that say nothing about the file.
  await expect(
    runLaunch({ command: node, args: ["-e", "process.exit(1)"], reads: false }),
  ).resolves.toBeUndefined();
  await expect(
    runLaunch({ command: "arroxy-no-such-launcher", args: [], reads: true }),
  ).rejects.toThrow("ENOENT");
});

it("on Windows the path reaches the launcher as one literal argument, brackets and all", () => {
  const f = "C:\\Users\\a\\Downloads\\Title [abc].mp4";
  expect(launchFor("win32", "start", f, {})).toEqual({
    command: "C:\\Windows\\System32\\rundll32.exe",
    args: ["shell32.dll,ShellExec_RunDLL", f],
    reads: false,
  });
  expect(launchFor("win32", "reveal", f, {})).toEqual({
    command: "C:\\Windows\\explorer.exe",
    args: [`/select,"${f}"`],
    reads: false,
    verbatim: true,
  });
});

it("with no display, Linux has no launcher to start or reveal with, instead of xdg-open's fallbacks", () => {
  for (const verb of ["start", "reveal"] as const) {
    expect(launchFor("linux", verb, "/home/a/clip.mp4", {})).toBeInstanceOf(Error);
    expect(launchFor("linux", verb, "/home/a/clip.mp4", { DISPLAY: "" })).toBeInstanceOf(Error);
  }
  expect(launchFor("linux", "start", "/home/a/clip.mp4", { WAYLAND_DISPLAY: "wayland-0" })).toEqual(
    {
      command: "xdg-open",
      args: ["/home/a/clip.mp4"],
      reads: true,
    },
  );
  expect(launchFor("linux", "reveal", "/home/a/clip.mp4", { DISPLAY: ":0" })).toEqual({
    command: "xdg-open",
    args: ["/home/a"],
    reads: true,
  });
});

// Bug: the app's core, started from a desktop session, was given its bus and
// desktop but not its display, so on Linux it opened no download.
it.each([
  ["a Wayland", { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0", XDG_SESSION_TYPE: "wayland" }],
  [
    "an X11",
    { DISPLAY: ":0", XAUTHORITY: "/run/user/1000/gdm/Xauthority", XDG_SESSION_TYPE: "x11" },
  ],
] as const)(
  "a core the app starts in %s session opens files on its display, and one under another home, a dev or test core's, opens nothing there",
  (_, session) => {
    for (const [k, v] of Object.entries(session)) vi.stubEnv(k, v);
    try {
      const own = daemonEnvironment(os.homedir(), "linux");
      expect(own).toMatchObject(session);
      expect(launchFor("linux", "start", "/home/a/clip.mp4", own)).toEqual({
        command: "xdg-open",
        args: ["/home/a/clip.mp4"],
        reads: true,
      });
      const dev = daemonEnvironment(path.join(os.tmpdir(), "dev-home"), "linux");
      expect(launchFor("linux", "start", "/home/a/clip.mp4", dev)).toBeInstanceOf(Error);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

// Hand-written, modeled on xdg-mime: its answer on stdout and its exit code.
it.skipIf(process.platform === "win32")(
  "the type is xdg-mime's answer, lowercased; no answer or a failure rejects",
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-xdg-"));
    const was = process.env["PATH"];
    const desktop = process.env["XDG_CURRENT_DESKTOP"];
    // The generic route, whatever desktop runs the test.
    process.env["XDG_CURRENT_DESKTOP"] = "X-Generic";
    try {
      const stub = (body: string) => {
        fs.writeFileSync(path.join(dir, "xdg-mime"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        process.env["PATH"] = `${dir}${path.delimiter}${was}`;
      };
      stub('echo "Text/X-ShellScript"');
      await expect(xdgType("/a/notes.txt")).resolves.toBe("text/x-shellscript");
      stub("exit 0");
      await expect(xdgType("/a/notes.txt")).rejects.toThrow("exited 0");
      stub("echo text/plain; exit 4");
      await expect(xdgType("/a/notes.txt")).rejects.toThrow("exited 4");
      // A desktop whose xdg-open types its own way: no answer is asked for.
      stub('echo "text/plain"');
      process.env["XDG_CURRENT_DESKTOP"] = "XFCE";
      await expect(xdgType("/a/notes.txt")).rejects.toThrow("its own way");
    } finally {
      process.env["PATH"] = was;
      if (desktop === undefined) delete process.env["XDG_CURRENT_DESKTOP"];
      else process.env["XDG_CURRENT_DESKTOP"] = desktop;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

// Bug: in the Flatpak, Open only ever showed a download's folder.  The `gio`
// is hand-written, modeled on GLib 2.84's `gio info`.
it.skipIf(process.platform === "win32")(
  "in the Flatpak, a video, song, picture or document opens, and a file the computer may type by what a site wrote in it, or that its app could run, is shown in its folder",
  async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-gio-")));
    const was = process.env["PATH"];
    process.env["PATH"] = `${dir}${path.delimiter}${was}`;
    try {
      const open = async (name: string, type: string, holds = "") => {
        fs.writeFileSync(
          path.join(dir, "gio"),
          `#!/bin/sh\nprintf 'uri: file://%s\\nattributes:\\n  standard::content-type: ${type}\\n' "$4"\n`,
          { mode: 0o755 },
        );
        const file = path.join(dir, name);
        fs.writeFileSync(file, holds);
        return openFile(file, {
          typeOf: (target) => xdgType(target, (f) => f === "/.flatpak-info"),
          start: () => Promise.resolve(),
          reveal: () => Promise.resolve(),
        });
      };
      expect(await open("Title [id].mp4", "video/mp4")).toBe("opened");
      expect(await open("song.opus", "audio/x-opus+ogg", "OggS\0")).toBe("opened");
      expect(await open("cover.jpg", "image/jpeg")).toBe("opened");
      expect(await open("talk.en.srt", "application/x-subrip")).toBe("opened");
      expect(await open("cover.jxl", "image/jxl")).toBe("shown");
      expect(await open("lyrics.lrc", "text/plain")).toBe("shown");
      // Several types claim these names, so an older computer goes by the contents.
      expect(await open("song.ogg", "audio/ogg", "import QtQuick 2.0\nItem {}")).toBe("shown");
      expect(await open("README first.mp4", "video/mp4")).toBe("shown");
      expect(await open("notes.txt", "application/x-shellscript")).toBe("shown");
    } finally {
      process.env["PATH"] = was;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

// Which desktops' xdg-open types a file with the library xdg-mime types it
// with, as xdg-utils (e6236d6, 2026-11) routes them: its `detectDE` reads the
// environment and files named here, `open_*` picks the desktop's opener and
// `info_*` its typing.
it.each([
  ["KDE", { XDG_CURRENT_DESKTOP: "KDE" }, [], true],
  ["GNOME", { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }, [], true],
  ["Cinnamon", { XDG_CURRENT_DESKTOP: "X-Cinnamon" }, [], true],
  ["Budgie", { XDG_CURRENT_DESKTOP: "Budgie:GNOME" }, [], true],
  ["MATE", { XDG_CURRENT_DESKTOP: "MATE" }, [], true],
  ["LXQt, whose qtxdg-mat types and opens", { XDG_CURRENT_DESKTOP: "LXQt" }, [], true],
  ["no desktop found, the generic route", {}, [], true],
  ["Xfce, whose exo-open opens", { XDG_CURRENT_DESKTOP: "XFCE" }, [], false],
  ["Xfce named by the session only", { DESKTOP_SESSION: "xfce" }, [], false],
  ["LXDE, whose pcmanfm opens", { XDG_CURRENT_DESKTOP: "LXDE" }, [], false],
  ["Deepin, whose dde-open opens", { XDG_CURRENT_DESKTOP: "DDE" }, [], false],
  ["Enlightenment", { XDG_CURRENT_DESKTOP: "ENLIGHTENMENT" }, [], false],
  [
    "the first desktop of a list that xdg-utils knows",
    { XDG_CURRENT_DESKTOP: "XFCE:GNOME" },
    [],
    false,
  ],
  [
    "a desktop override, which an older xdg-utils ignores",
    { XDG_UTILS_OVERRIDE_DE: "generic", XDG_CURRENT_DESKTOP: "XFCE" },
    [],
    false,
  ],
  [
    "a desktop override for xdg-open alone",
    { XDG_UTILS_OPEN_OVERRIDE_DE: "kde", XDG_CURRENT_DESKTOP: "GNOME" },
    [],
    false,
  ],
  [
    "a desktop override for xdg-mime alone",
    { XDG_UTILS_MIME_OVERRIDE_DE: "generic", XDG_CURRENT_DESKTOP: "KDE" },
    [],
    false,
  ],
  [
    "Flatpak, whose portal opens, over any desktop",
    { XDG_CURRENT_DESKTOP: "KDE" },
    ["/.flatpak-info"],
    false,
  ],
  ["Toolbx, whose portal opens", { XDG_CURRENT_DESKTOP: "GNOME" }, ["/run/.toolboxenv"], false],
] as const)("xdg-mime's type is the opener's on %s", (_, env, files, same) => {
  expect(xdgTypesAsOpener(env, (f) => (files as ReadonlyArray<string>).includes(f))).toBe(same);
});
