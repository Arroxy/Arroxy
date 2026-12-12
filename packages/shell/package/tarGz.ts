// The tar.gz (build.ts): the app the packager leaves unpacked, in a
// folder named as the package's `app` says, its binary renamed by
// `TARBALL_BINARY_SUFFIX` and a launcher in its place.  The launcher drops
// Chromium's sandbox where the system refuses user namespaces and no setuid
// helper stands in, as the AppImage's own launcher does (ARCHITECTURE.md, Updates, "Chromium's
// sandbox is dropped only where a probe finds it blocked"), so every path
// to the app's name, a user's shortcut, a login item an older build wrote
// or a link on the PATH, starts the app wherever it can run.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import * as zlib from "node:zlib";
// Relative, not `@arroxy/os`, as packages.ts imports it.
import { TARBALL_BINARY_SUFFIX } from "../../os/src/installKind.ts";
import type { Package } from "./packages.ts";

// The launcher, which starts `binary` beside it, wherever a link to it
// sits.  The user-namespace probe is the AppImage's (electron-builder
// 26.18.0's AppRun).  Where it fails, Chromium falls back to the setuid
// helper `chrome-sandbox` beside the binary, which it takes, as `stat`
// sees it through links, when root owns it and its setuid bit is set, and
// otherwise stops at once; a user who unpacked as root and made it so
// (chmod 4755) keeps the sandbox.  Node mode, as an `arroxy` command from
// before the launcher runs it, refuses `--no-sandbox` ("bad option") and
// needs no sandbox, so it goes straight to the binary.
const launcher = (binary: string) => `#!/bin/sh
# Starts Arroxy, without Chromium's sandbox where this system refuses the
# user namespaces it needs and no setuid chrome-sandbox of root's stands in,
# where it would otherwise stop at once.
here=$(dirname "$(readlink -f "$0")")
if [ -z "$ELECTRON_RUN_AS_NODE" ] && ! unshare -Ur true 2>/dev/null &&
  [ -z "$(find -L "$here/chrome-sandbox" -prune -user 0 -perm -4000 2>/dev/null)" ]; then
  exec "$here/${binary}" --no-sandbox "$@"
fi
exec "$here/${binary}" "$@"
`;

const exited = (child: ReturnType<typeof spawn>) =>
  new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`)),
    );
  });

/**
 * Builds the tar.gz package `p` (packages.ts) from the unpacked app in
 * `app` into `out`, working on a copy in a folder of its own there that it
 * removes, so the Flatpak, made from the same folder, keeps its binary.
 * It compresses at the level the packager's archives take
 * (`ELECTRON_BUILDER_COMPRESSION_LEVEL`, which scripts/ci-package.sh sets),
 * else at the highest.
 */
export const buildTarGz = async (p: Package, app: string, out: string) => {
  if (p.install.by !== "unpacking") throw new Error(`${p.name} is no tar.gz`);
  const folder = path.posix.dirname(p.install.app);
  const name = path.posix.basename(p.install.app);
  const binary = `${name}${TARBALL_BINARY_SUFFIX}`;
  const work = fs.mkdtempSync(path.join(out, ".tar.gz-"));
  try {
    const into = path.join(work, folder);
    fs.cpSync(app, into, { recursive: true, verbatimSymlinks: true });
    fs.renameSync(path.join(into, name), path.join(into, binary));
    fs.writeFileSync(path.join(into, name), launcher(binary));
    // Whatever the build's umask, as the packager's own files.
    fs.chmodSync(path.join(into, name), 0o755);
    const level = Number(process.env["ELECTRON_BUILDER_COMPRESSION_LEVEL"] ?? 9);
    // Owned by root, as the packager's archive named no owner: a user who
    // unpacks it as root gets files no other account can change.
    const tar = spawn(
      "tar",
      ["--owner=0", "--group=0", "--numeric-owner", "-cf", "-", "-C", work, folder],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    await Promise.all([
      pipeline(
        tar.stdout,
        zlib.createGzip({ level }),
        fs.createWriteStream(path.join(out, p.file)),
      ),
      exited(tar),
    ]);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};
