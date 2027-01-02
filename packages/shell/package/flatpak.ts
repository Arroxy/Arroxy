// The Flatpak (build.ts): the app the packager leaves unpacked, put in a
// Flatpak of old Arroxy's id on the Electron base app, which brings zypak,
// and bundled into one file a user installs with `flatpak install --user`.
// Built with Flatpak's own build commands, which need the runtime, its SDK
// and the base app installed (scripts/ci-package.sh), but no
// flatpak-builder: the app is already built.
//
// Layout under `/app`: the unpacked app in the folder of the binary the
// package names (packages.ts), `bin/arroxy.sh` (the command,
// FLATPAK_COMMAND), and the launcher, its icon and the metainfo under
// `share/`, by the names Flatpak exports them by: the id's.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
// Relative, not `@arroxy/os`, as packages.ts imports it: the release
// workflows load release-build.ts, which reads this, with no install.
import { FLATPAK_COMMAND, FLATPAK_ID } from "../../os/src/installKind.ts";
import { MIME_LINE } from "../src/torrentKinds.ts";
import type { Install, Package } from "./packages.ts";

const run = promisify(execFile);

// What the sandbox lets the app reach: old Arroxy's but the keyring, which
// the core never reads, as no browser's sign-ins come over, and with
// the tray.  Its data stays in the sandbox's own data folder, which
// `XDG_DATA_HOME` names there.
const PERMISSIONS = [
  "--share=network",
  "--share=ipc",
  "--socket=wayland",
  "--socket=fallback-x11",
  "--device=dri",
  "--filesystem=xdg-download",
  "--filesystem=xdg-videos",
  "--filesystem=xdg-music",
  "--talk-name=org.freedesktop.Notifications",
  // The tray, through which the app keeps running with its window closed
  // on a Linux status area: without the watcher's name the sandbox's bus
  // proxy hides it, the shell sees no tray (`linuxShowsTray`), and closing
  // the window quits the app and stops its downloads.  The name reaches
  // only the tray watcher on the session bus.
  "--talk-name=org.kde.StatusNotifierWatcher",
  // logind on the system bus, whose delay lock lets the app hold a shutdown
  // or reboot until the daemon has drained (`powerMonitor`, sessionEnd.ts):
  // without the name the lock is never taken.  It reaches only logind.
  "--system-talk-name=org.freedesktop.login1",
];

// The runtime, and the base app whose files start the Flatpak's.  Old
// Arroxy's, which installs keep: a newer one is a release's decision.
const RUNTIME = "org.freedesktop.Platform";
const SDK = "org.freedesktop.Sdk";
const BASE = "org.electronjs.Electron2.BaseApp";
const VERSION = "25.08";
// Where a user's flatpak finds the runtime when they install the file.
const RUNTIME_REPO = "https://dl.flathub.org/repo/flathub.flatpakrepo";
// The branch old Arroxy's Flatpak was on: flatpak keeps each branch of an
// app as an install of its own, so a release on another one isn't its update.
const BRANCH = "master";

const ARCH = { x64: "x86_64", arm64: "aarch64" } as const;

// The Flatpak's own files, beside this module.
const own = path.join(import.meta.dirname, "flatpak");
// The app's icon, one size, which desktops scale (hicolor).
const ICON = path.join(import.meta.dirname, "..", "assets", "icon.png");
const ICON_SIZE = 512;

/**
 * Writes the files of the Flatpak `install` names into `files`, its
 * `/app`: the unpacked app in `app`, where its binary is `install.app`,
 * the command, the launcher, the icon and the metainfo, which names the
 * build's `release`: `flatpak list` shows the version the metainfo's
 * releases give.  `files` may already hold the base app's.  With
 * `torrents`, the launcher says the app opens magnet links and torrent files.
 */
export const stageFlatpak = (
  app: string,
  install: Extract<Install, { readonly by: "installing_with_flatpak" }>,
  files: string,
  release: { readonly version: string; readonly date: string },
  torrents: boolean,
) => {
  const { id } = install;
  const into = (...p: ReadonlyArray<string>) => {
    const file = path.join(files, ...p);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return file;
  };
  const inApp = (absolute: string) => into(path.posix.relative("/app", absolute));
  fs.cpSync(app, inApp(path.posix.dirname(install.app)), {
    recursive: true,
    verbatimSymlinks: true,
  });
  // Electron's single-instance lock lives in TMPDIR, and each run of a
  // Flatpak has a /tmp of its own: the app's runtime folder is the one
  // its runs share, so a second start hands over to the first.
  // Chromium draws on Wayland only where XDG_SESSION_TYPE says so, else on
  // X11, which the sandbox isn't given beside Wayland (`fallback-x11`): the
  // app would end for want of a display wherever its starter names no type,
  // as an agent app's MCP server may, or says `tty`, as a compositor started
  // from a console does.  Flatpak binds the socket at its usual name even
  // when no variable names it.
  fs.writeFileSync(
    inApp(FLATPAK_COMMAND),
    [
      "#!/bin/sh",
      'export TMPDIR="${XDG_RUNTIME_DIR}/app/${FLATPAK_ID}"',
      'if [ -z "$DISPLAY" ] && [ -S "${XDG_RUNTIME_DIR}/${WAYLAND_DISPLAY:-wayland-0}" ]; then',
      "  export XDG_SESSION_TYPE=wayland",
      "fi",
      `exec zypak-wrapper.sh ${install.app} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const launcher = fs.readFileSync(path.join(own, `${id}.desktop`), "utf8");
  fs.writeFileSync(
    into("share", "applications", `${id}.desktop`),
    torrents ? `${launcher.trimEnd()}\nMimeType=${MIME_LINE}\n` : launcher,
  );
  const metainfo = fs
    .readFileSync(path.join(own, `${id}.metainfo.xml`), "utf8")
    .replace(
      "</description>",
      `</description>\n\n  <releases>\n    <release version="${release.version}" date="${release.date}"/>\n  </releases>`,
    );
  fs.writeFileSync(into("share", "metainfo", `${id}.metainfo.xml`), metainfo);
  // What flatpak reads of an installed app (its version for `flatpak list`,
  // its listing in software centres) is this AppStream collection, which a
  // build made by flatpak-builder gets from `appstreamcli compose`: the
  // metainfo's component, as a collection of its own.
  fs.writeFileSync(
    into("share", "app-info", "xmls", `${id}.xml.gz`),
    zlib.gzipSync(
      `<?xml version="1.0" encoding="UTF-8"?>\n<components version="0.16" origin="flatpak">\n${metainfo.replace(/^<\?xml[^>]*\?>\s*/, "")}</components>\n`,
    ),
  );
  fs.copyFileSync(
    ICON,
    into("share", "icons", "hicolor", `${ICON_SIZE}x${ICON_SIZE}`, "apps", `${id}.png`),
  );
};

/**
 * The public half of the key that signs the repo (signing.ts), as old
 * Arroxy committed it: what an install trusts, carried by the bundle and
 * the repo's descriptors.
 */
export const REPO_KEY = path.join(own, "repo-key.asc");

/**
 * Where the update feed at `feed` serves the Flatpak's repo:
 * a release's bundle names it as its origin, so an install of the file
 * takes updates from it, and a release's `feed` step fills it.
 */
export const repoUrl = (feed: string) => `${feed.replace(/\/+$/, "")}/flatpak/repo/`;

// The key's packets, as the armor's base64 body holds them: what a
// descriptor's `GPGKey` carries.
const keyBase64 = () =>
  fs
    .readFileSync(REPO_KEY, "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Za-z0-9+/]+=*$/.test(l))
    .join("");

/**
 * The files beside the repo at `feed`'s `flatpak/`, by name: the
 * `.flatpakref` a user installs from (`flatpak install --user <url>`),
 * which adds the repo as the app's origin, and the `.flatpakrepo` that
 * adds the repo alone, each with the key that signs it, as old Arroxy
 * published them.
 */
export const repoDescriptors = (feed: string): ReadonlyMap<string, string> => {
  const url = repoUrl(feed);
  const key = keyBase64();
  return new Map([
    [
      "arroxy.flatpakrepo",
      [
        "[Flatpak Repo]",
        "Title=Arroxy",
        `Url=${url}`,
        "Homepage=https://arroxy.com/",
        "Comment=Arroxy's own Flatpak repository",
        "Description=Updates for the Arroxy Flatpak, published with every release.",
        `GPGKey=${key}`,
        "",
      ].join("\n"),
    ],
    [
      `${FLATPAK_ID}.flatpakref`,
      [
        "[Flatpak Ref]",
        "Title=Arroxy",
        `Name=${FLATPAK_ID}`,
        `Branch=${BRANCH}`,
        `Url=${url}`,
        "SuggestRemoteName=arroxy",
        "Homepage=https://arroxy.com/",
        `RuntimeRepo=${RUNTIME_REPO}`,
        "IsRuntime=false",
        `GPGKey=${key}`,
        "",
      ].join("\n"),
    ],
  ]);
};

/**
 * The folder under a build's `out` that holds the Flatpak's repo: the
 * commit the bundle was made from, and the repo's summary, which a user's
 * `flatpak update` reads once the repo is published. Each build
 * starts it empty (build.ts).
 */
export const FLATPAK_REPO = "flatpak-repo";

/**
 * Builds the Flatpak package `p` (packages.ts) from the unpacked app in
 * `app` into `out`, working in a folder of its own there that it removes,
 * and exports it into `out`'s FLATPAK_REPO, as the app's `version`. `sign` are flatpak's options
 * that sign the commit and the summary (signing.ts); empty, it signs nothing.
 * A signed build's bundle names `origin`, the repo's address, with the key,
 * so an install of the file takes the repo's updates.
 */
export const buildFlatpak = async (
  p: Package,
  app: string,
  out: string,
  sign: ReadonlyArray<string>,
  version: string,
  torrents: boolean,
  origin?: string,
) => {
  const { install } = p;
  if (install.by !== "installing_with_flatpak") throw new Error(`${p.name} is no Flatpak`);
  const { id } = install;
  const arch = `--arch=${ARCH[p.arch]}`;
  const work = fs.mkdtempSync(path.join(out, ".flatpak-"));
  const build = path.join(work, "build");
  const repo = path.join(out, FLATPAK_REPO);
  const flatpak = (...args: ReadonlyArray<string>) => run("flatpak", args);
  try {
    await flatpak(
      "build-init",
      arch,
      `--base=${BASE}`,
      `--base-version=${VERSION}`,
      build,
      id,
      SDK,
      RUNTIME,
      VERSION,
    );
    stageFlatpak(
      app,
      install,
      path.join(build, "files"),
      { version, date: new Date().toISOString().slice(0, 10) },
      torrents,
    );
    await flatpak(
      "build-finish",
      `--command=${path.posix.basename(FLATPAK_COMMAND)}`,
      ...PERMISSIONS,
      build,
    );
    // Its check of the icons runs unsandboxed: they are the app's own, and
    // CI's unprivileged container can make no sandbox (bubblewrap's
    // namespaces).
    await flatpak("build-export", arch, "--disable-sandbox", ...sign, repo, build, BRANCH);
    await flatpak(
      "build-update-repo",
      ...sign,
      "--title=Arroxy",
      `--default-branch=${BRANCH}`,
      repo,
    );
    await flatpak(
      "build-bundle",
      arch,
      `--runtime-repo=${RUNTIME_REPO}`,
      ...(sign.length > 0 && origin !== undefined
        ? [`--repo-url=${origin}`, `--gpg-keys=${REPO_KEY}`]
        : []),
      repo,
      path.join(out, p.file),
      id,
      BRANCH,
    );
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};

// Where old Arroxy's Flatpaks were installed from, and still update from.
const OLD_REPO = "https://antonio-orionus.github.io/Arroxy/flatpak/repo/";

/** The folder under a build's `out` that `buildRedirect` writes. */
export const FLATPAK_REDIRECT = "flatpak-redirect";

/**
 * Writes into `out`'s FLATPAK_REDIRECT a summary for OLD_REPO that sends
 * every flatpak updating from it to `to` (`xa.redirect-url`), signed by
 * `sign` (as `buildFlatpak`'s), with the old repo's refs, so its installs
 * keep trusting it and find the new repo on their next update.  It fetches
 * from OLD_REPO only what the summary is made from: each ref's commit and
 * its `metadata` file, under the old summary's signature by REPO_KEY.  Of
 * what it leaves, `summary*` and `summaries/` replace the old repo's.
 */
export const buildRedirect = async (out: string, sign: ReadonlyArray<string>, to: string) => {
  const repo = path.join(out, FLATPAK_REDIRECT);
  fs.rmSync(repo, { recursive: true, force: true });
  const ostree = (...args: ReadonlyArray<string>) => run("ostree", [...args, `--repo=${repo}`]);
  await ostree("init", "--mode=archive-z2");
  await ostree(
    "remote",
    "add",
    "--set=gpg-verify=false",
    "--set=gpg-verify-summary=true",
    `--gpg-import=${REPO_KEY}`,
    "old",
    OLD_REPO,
  );
  const refs = (await ostree("remote", "refs", "old")).stdout
    .split("\n")
    .filter((line) => line.startsWith("old:"))
    .map((line) => line.slice("old:".length));
  if (refs.length === 0) throw new Error(`${OLD_REPO} lists no refs`);
  for (const ref of refs) {
    await ostree("pull", "--mirror", "--commit-metadata-only", "old", ref);
    await ostree("pull", "--mirror", "--subpath=/metadata", "old", ref);
  }
  await run("flatpak", [
    "build-update-repo",
    ...sign,
    "--no-update-appstream",
    "--title=Arroxy",
    `--redirect-url=${to}`,
    repo,
  ]);
  const summary = (await ostree("summary", "--view")).stdout;
  if (!summary.includes(`xa.redirect-url: '${to}'`))
    throw new Error(`the redirect summary doesn't send flatpak to ${to}`);
};

// `node packages/shell/package/flatpak.ts refs` prints what the build needs
// installed, one ref per line, for flatpak's own install.
if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) &&
  process.argv[2] === "refs"
)
  for (const ref of [RUNTIME, SDK, BASE]) process.stdout.write(`${ref}//${VERSION}\n`);
