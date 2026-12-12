// The tar.gz build.ts makes from the unpacked app: a user unpacks it
// and starts its launcher, which runs the app's binary beside it.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import * as zlib from "node:zlib";
import { expect, it, onTestFinished } from "vitest";
import { packagesOf } from "../package/packages.ts";
import { buildTarGz } from "../package/tarGz.ts";

const run = promisify(execFile);

const script = (file: string, body: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
};

// The tar.gz built from an unpacked app, as the packager leaves it: a
// stand-in binary, named as the package's app, that prints its arguments
// one a line, and a resource.
const built = async () => {
  const p = packagesOf("linux", "x64").find((x) => x.name === "tar.gz");
  if (p?.install.by !== "unpacking") throw new Error("No tar.gz is listed");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-targz-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, "linux-unpacked");
  script(path.join(app, path.posix.basename(p.install.app)), `printf '%s\\n' "$@"`);
  fs.writeFileSync(path.join(app, "resources.pak"), "resources");
  const out = path.join(dir, "out");
  fs.mkdirSync(out);
  await buildTarGz(p, app, out);
  return { app, dir, install: p.install, archive: path.join(out, p.file) };
};

// A file root owns with its setuid bit set, which every Linux and macOS
// system has, for a `chrome-sandbox` of root's that the test, run by any
// account, can link to: Chromium reads the helper through links.
const setuidOfRoot = () => {
  const found = ["/usr/bin/su", "/bin/su", "/usr/bin/passwd", "/usr/bin/sudo"].find((f) => {
    const s = fs.statSync(f, { throwIfNoEntry: false });
    return s !== undefined && s.uid === 0 && (s.mode & 0o4000) !== 0;
  });
  if (found === undefined) throw new Error("No setuid file of root's on this system");
  return found;
};

// The launcher is a POSIX shell script; tar.gz is Linux's alone, and macOS
// runs the same script, so these tests run wherever there is /bin/sh.
it.runIf(process.platform !== "win32")(
  "the tar.gz's launcher, wherever it is linked from, starts the app with the user's arguments, dropping Chromium's sandbox only where user namespaces are refused and no setuid chrome-sandbox of root's stands in, and never in Node mode, and leaves the unpacked app as it was",
  async () => {
    const { app, dir, install, archive } = await built();
    // Unpacked into a folder of the user's, as packages.ts says.
    const home = path.join(dir, "home");
    fs.mkdirSync(home);
    await run("tar", ["-xzf", archive, "-C", home]);
    const launcher = path.join(home, install.app);
    // A link to it in a folder of the user's own on the PATH.
    const link = path.join(dir, "bin", "arroxy-app");
    fs.mkdirSync(path.dirname(link));
    fs.symlinkSync(launcher, link);
    // A stand-in `unshare` first on the PATH, which answers as the system would.
    const stand = path.join(dir, "stand-in");
    // The helper beside the app's binary, as the user left it.
    const helper = path.join(path.dirname(launcher), "chrome-sandbox");
    const ownSetuid = path.join(dir, "own-setuid");
    script(ownSetuid, "exit 0");
    // Run as root, as CI's Linux is, the file would be root's.  Before the
    // mode, since a change of owner clears the setuid bit.
    if (process.getuid?.() === 0) fs.chownSync(ownSetuid, 65534, 65534);
    fs.chmodSync(ownSetuid, 0o4755);
    const helpers = {
      "a setuid one of root's": setuidOfRoot(),
      "one of root's, not setuid": "/bin/sh",
      "a setuid one of another account's": ownSetuid,
    };
    const started = async (o: {
      readonly from: string;
      readonly refused: boolean;
      readonly node?: true;
      readonly helper?: keyof typeof helpers;
    }) => {
      fs.rmSync(helper, { force: true });
      if (o.helper !== undefined) fs.symlinkSync(helpers[o.helper], helper);
      script(path.join(stand, "unshare"), `exit ${o.refused ? 1 : 0}`);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: `${stand}${path.delimiter}${process.env["PATH"] ?? ""}`,
      };
      delete env["ELECTRON_RUN_AS_NODE"];
      return (
        await run(o.from, ["--x", "a b"], {
          env: o.node === true ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env,
        })
      ).stdout;
    };
    expect({
      allowed: await started({ from: launcher, refused: false }),
      refused: await started({ from: launcher, refused: true }),
      "refused, through a link": await started({ from: link, refused: true }),
      "refused, in Node mode": await started({ from: launcher, refused: true, node: true }),
      "refused, beside a setuid chrome-sandbox of root's": await started({
        from: link,
        refused: true,
        helper: "a setuid one of root's",
      }),
      "refused, beside a chrome-sandbox of root's that isn't setuid": await started({
        from: launcher,
        refused: true,
        helper: "one of root's, not setuid",
      }),
      "refused, beside a setuid chrome-sandbox of another account's": await started({
        from: launcher,
        refused: true,
        helper: "a setuid one of another account's",
      }),
    }).toEqual({
      allowed: "--x\na b\n",
      refused: "--no-sandbox\n--x\na b\n",
      "refused, through a link": "--no-sandbox\n--x\na b\n",
      // Electron's Node mode refuses --no-sandbox ("bad option").
      "refused, in Node mode": "--x\na b\n",
      // Chromium starts its sandbox through the helper.
      "refused, beside a setuid chrome-sandbox of root's": "--x\na b\n",
      // Chromium would stop at once, as with no helper.
      "refused, beside a chrome-sandbox of root's that isn't setuid": "--no-sandbox\n--x\na b\n",
      "refused, beside a setuid chrome-sandbox of another account's": "--no-sandbox\n--x\na b\n",
    });
    // The Flatpak packs the same unpacked app, binary and all.
    expect(fs.readdirSync(app).toSorted()).toEqual(
      [path.posix.basename(install.app), "resources.pak"].toSorted(),
    );
  },
);

// A ustar header's fields: name at 0, mode at 100, uid at 108 and gid at
// 116 in octal, size at 124, user and group names at 265 and 297 (POSIX
// pax, "ustar Interchange Format").
const entries = (archive: string) => {
  const tar = zlib.gunzipSync(fs.readFileSync(archive));
  const text = (at: number, length: number) =>
    tar
      .subarray(at, at + length)
      .toString("latin1")
      .replace(/\0.*$/s, "");
  const octal = (at: number, length: number) => Number.parseInt(text(at, length).trim(), 8);
  const found = [];
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    found.push({
      name: text(at, 100),
      mode: octal(at + 100, 8) & 0o7777,
      owner: [octal(at + 108, 8), octal(at + 116, 8), text(at + 265, 32), text(at + 297, 32)],
    });
    at += 512 + Math.ceil(octal(at + 124, 12) / 512) * 512;
  }
  return found;
};

it.runIf(process.platform !== "win32")(
  "the tar.gz's files are root's, so no account of the build's owns what a user unpacks as root, and its launcher anyone may run",
  async () => {
    const { install, archive } = await built();
    const files = entries(archive).filter((e) => !e.name.startsWith("PaxHeader"));
    expect(files.length).toBeGreaterThan(0);
    expect(new Set(files.map((e) => `${e.owner[0]} ${e.owner[1]}`))).toEqual(new Set(["0 0"]));
    expect(files.flatMap((e) => e.owner.slice(2)).filter((n) => n !== "" && n !== "root")).toEqual(
      [],
    );
    expect(files.find((e) => e.name === install.app)?.mode).toBe(0o755);
  },
);
