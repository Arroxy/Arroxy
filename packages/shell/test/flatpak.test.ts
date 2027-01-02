// The Flatpak's command (`stageFlatpak`), run with a stand-in for the base
// app's `zypak-wrapper.sh` that prints what the app would start with.  The
// sandboxes are hand-written, modeled on what flatpak 1.16 gives one:
// Wayland's socket in the runtime folder, and DISPLAY only where there is
// no Wayland.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { FLATPAK_COMMAND, FLATPAK_ID } from "@arroxy/os/installKind";
import { stageFlatpak } from "../package/flatpak.ts";

it.skipIf(process.platform === "win32")(
  "the Flatpak's command starts the app on the desktop its sandbox has, Wayland also when its starter doesn't name the session's type, as an agent app may",
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-fp-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const app = path.join(dir, "app");
    fs.mkdirSync(app);
    const files = path.join(dir, "files");
    stageFlatpak(
      app,
      { by: "installing_with_flatpak", id: FLATPAK_ID, app: "/app/main/arroxy-app" },
      files,
      { version: "1.0.0", date: "2026-01-01" },
      false,
    );
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, "zypak-wrapper.sh"),
      '#!/bin/sh\necho "type=$XDG_SESSION_TYPE args=$*"\n',
      { mode: 0o755 },
    );
    // The command in a sandbox whose runtime folder holds Wayland's `socket`.
    const started = async (env: Record<string, string>, socket?: string) => {
      const runtime = fs.mkdtempSync(path.join(dir, "r"));
      const server = net.createServer();
      if (socket !== undefined)
        await new Promise<void>((ok) => server.listen(path.join(runtime, socket), ok));
      const run = spawnSync(
        path.join(files, path.posix.relative("/app", FLATPAK_COMMAND)),
        ["--hidden"],
        {
          encoding: "utf8",
          env: { PATH: `${bin}:/usr/bin:/bin`, XDG_RUNTIME_DIR: runtime, FLATPAK_ID, ...env },
        },
      );
      server.close();
      return run.stdout;
    };
    const on = (type: string) => `type=${type} args=/app/main/arroxy-app --hidden\n`;
    expect({
      "nothing named": await started({}, "wayland-0"),
      "a console's type": await started(
        { WAYLAND_DISPLAY: "wayland-1", XDG_SESSION_TYPE: "tty" },
        "wayland-1",
      ),
      "X11 alone": await started({ DISPLAY: ":99", XDG_SESSION_TYPE: "x11" }),
    }).toEqual({
      "nothing named": on("wayland"),
      "a console's type": on("wayland"),
      "X11 alone": on("x11"),
    });
  },
);

it("the Flatpak's launcher says it opens magnet links and torrent files only where torrents are served", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-fp-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, "app");
  fs.mkdirSync(app);
  const launcher = (torrents: boolean) => {
    const files = path.join(dir, `files-${torrents}`);
    stageFlatpak(
      app,
      { by: "installing_with_flatpak", id: FLATPAK_ID, app: "/app/main/arroxy-app" },
      files,
      { version: "1.0.0", date: "2026-01-01" },
      torrents,
    );
    const text = fs.readFileSync(
      path.join(files, "share", "applications", `${FLATPAK_ID}.desktop`),
      "utf8",
    );
    return text.split("\n").filter((l) => /^(MimeType|Exec)=/.test(l));
  };
  expect([launcher(false), launcher(true)]).toEqual([
    ["Exec=arroxy.sh %U"],
    ["Exec=arroxy.sh %U", "MimeType=x-scheme-handler/magnet;application/x-bittorrent;"],
  ]);
});
