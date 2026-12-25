// scripts/install.sh, the Linux one-liner old Arroxy's users have
// (`curl -fsSL https://raw.githubusercontent.com/<repo>/main/scripts/install.sh | sh`),
// run as a user pipes it into `sh`, against stand-ins for the release:
// `curl` serves the release's files from a folder and `uname` answers as
// an x86_64 Linux does.

import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";

const script = fs.readFileSync(path.join(import.meta.dirname, "install.sh"), "utf8");
const APPIMAGE = "Arroxy-linux-x64.AppImage";

const write = (file: string, text: string, mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};

// A user's home and a release whose SHA256SUMS lists `listed` for the
// AppImage; `run` pipes the script into `sh` with the given options.
const setUp = (listed?: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-install-sh-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const served = path.join(dir, "served");
  const appImage = "#!/bin/sh\necho the app\n";
  const sum = crypto.createHash("sha256").update(appImage).digest("hex");
  write(path.join(served, "releases/latest/download", APPIMAGE), appImage);
  write(
    path.join(served, "releases/latest/download/SHA256SUMS"),
    `${listed ?? sum}  ${APPIMAGE}\n`,
  );
  write(path.join(served, "main/packages/shell/assets/icon.png"), "icon");
  const bin = path.join(dir, "bin");
  // `curl --proto-redir =https -fsSL <url> -o <file>`, for the repo's pages and files.
  write(
    path.join(bin, "curl"),
    `#!/bin/sh
[ "$1 $2 $3 $5" = "--proto-redir =https -fsSL -o" ] || exit 2
url=$4; out=$6
case "$url" in
  https://github.com/Arroxy/Arroxy/*) f="${served}/\${url#https://github.com/Arroxy/Arroxy/}" ;;
  https://raw.githubusercontent.com/Arroxy/Arroxy/*) f="${served}/\${url#https://raw.githubusercontent.com/Arroxy/Arroxy/}" ;;
  *) exit 22 ;;
esac
[ -f "$f" ] || exit 22
cp "$f" "$out"
`,
    0o755,
  );
  write(
    path.join(bin, "uname"),
    '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n',
    0o755,
  );
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  const pipe = (input: string, ...options: ReadonlyArray<string>) =>
    spawnSync("sh", ["-s", "--", ...options], {
      input,
      encoding: "utf8",
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    });
  const run = (...options: ReadonlyArray<string>) => pipe(script, ...options);
  return { home, appImage, pipe, run };
};

it.runIf(process.platform !== "win32")(
  "install.sh puts the release's AppImage under the user's home with the `arroxy` command and an applications-menu entry its window groups under, and --uninstall takes them away with what the app and old Arroxy left",
  () => {
    const { home, appImage, run } = setUp();
    const data = path.join(home, ".local/share");
    // What old Arroxy's script left: its menu entry and its icon.
    const left = [
      path.join(data, "applications/arroxy.desktop"),
      path.join(data, "icons/hicolor/256x256/apps/arroxy.png"),
    ];
    for (const f of left) write(f, "old Arroxy's");
    const installed = run();
    expect(installed.status, installed.stderr).toBe(0);
    const file = path.join(data, "arroxy/Arroxy.AppImage");
    const command = path.join(home, ".local/bin/arroxy");
    const entry = path.join(data, "applications/com.arroxy.app.desktop");
    expect({
      app: fs.readFileSync(file, "utf8"),
      runnable: (fs.statSync(file).mode & 0o111) !== 0,
      command: fs.realpathSync(command) === fs.realpathSync(file),
      exec: /^Exec=(.*)$/m.exec(fs.readFileSync(entry, "utf8"))?.[1],
      // The class the app's window takes from its id (identity.ts).
      windowClass: /^StartupWMClass=(.*)$/m.exec(fs.readFileSync(entry, "utf8"))?.[1],
      icon: fs.existsSync(path.join(data, "icons/hicolor/512x512/apps/arroxy.png")),
      oldLeft: left.filter((f) => fs.existsSync(f)),
    }).toEqual({
      app: appImage,
      runnable: true,
      command: true,
      exec: `${file} %U`,
      windowClass: "com.arroxy.app",
      icon: true,
      oldLeft: [],
    });

    // Start at login, as the app writes it.
    const autostart = path.join(home, ".config/autostart/com.arroxy.app.desktop");
    write(autostart, "[Desktop Entry]");
    const written = path.join(data, "arroxy-core/shell/login-entry");
    write(written, autostart);
    for (const f of left) write(f, "old Arroxy's");
    const removed = run("--uninstall");
    expect(removed.status, removed.stderr).toBe(0);
    expect(
      [file, command, entry, autostart, written, ...left].filter(
        (f) => fs.lstatSync(f, { throwIfNoEntry: false }) !== undefined,
      ),
    ).toEqual([]);
  },
);

it.runIf(process.platform !== "win32")(
  "install.sh installs nothing when the AppImage it downloaded isn't the one SHA256SUMS lists",
  () => {
    const { home, run } = setUp("0".repeat(64));
    const ran = run();
    expect({ failed: ran.status !== 0, said: /Checksum mismatch/.test(ran.stderr) }).toEqual({
      failed: true,
      said: true,
    });
    expect(fs.readdirSync(home)).toEqual([]);
  },
);

it.runIf(process.platform !== "win32")(
  "install.sh cut short on its way changes nothing, in its middle as in its last line",
  () => {
    const { home, pipe, run } = setUp();
    const last = script.lastIndexOf("{ main");
    const cuts = [0.25, 0.5, 0.75, 0.95].map((part) => Math.floor(script.length * part));
    for (const at of cuts) pipe(script.slice(0, script.lastIndexOf("\n", at)));
    expect(fs.readdirSync(home)).toEqual([]);

    // A cut that lost its options would install where it was asked to uninstall.
    for (let at = last; at < script.trimEnd().length; at++)
      pipe(script.slice(0, at), "--uninstall");
    expect(fs.readdirSync(home)).toEqual([]);
    expect(run().status).toBe(0);
    for (let at = last; at < script.trimEnd().length; at++)
      pipe(script.slice(0, at), "--uninstall");
    expect(fs.existsSync(path.join(home, ".local/share/arroxy/Arroxy.AppImage"))).toBe(true);
  },
);
