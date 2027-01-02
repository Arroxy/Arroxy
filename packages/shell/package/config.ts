// The packager's configuration (build.ts): one place says what the packages
// hold, so a test can say what they must.

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { Configuration } from "electron-builder";
import { RELEASE_FEED } from "../../core/src/feeds.ts";
import { APP_ID, APP_NAME, LOGIN_AGENT, MAC_COMMAND, PRODUCT_NAME } from "../src/identity.ts";
import { MAC_KINDS } from "../src/torrentKinds.ts";
import { SESSION_MODULE } from "../src/sessionBlock.ts";
import type { Reporting } from "../src/reporting.ts";
import type { Os, Package, Target } from "./packages.ts";

// The version of the Electron this repo pins: the staged app names none.
const electronVersion = () =>
  (
    JSON.parse(
      readFileSync(createRequire(import.meta.url).resolve("electron/package.json"), "utf8"),
    ) as { version: string }
  ).version;

// The packages of `os` among `packages`, as the packager's targets, each
// with the architectures it is built for: a package made from the unpacked
// app needs the packager's `dir`, which leaves it.
const targetsOf = (packages: ReadonlyArray<Package>, os: Os) => {
  const arches = new Map<Target | "dir", Array<Package["arch"]>>();
  for (const p of packages) {
    const target = p.target ?? "dir";
    const known = arches.get(target) ?? [];
    if (p.os === os && !known.includes(p.arch)) arches.set(target, [...known, p.arch]);
  }
  return [...arches].map(([target, arch]) => ({ target, arch }));
};

// The targets with options of their own.  The packager takes a target's
// file name from its own options, else from its OS's, which is where an
// archive's (zip) goes, as it has none.
const ownOptions: ReadonlySet<Target> = new Set(["nsis", "portable", "dmg", "AppImage"]);

// The targets whose packager names each architecture, in an
// `artifactName`'s `${arch}`, as the table does (`Arch[arch]`: `x64`,
// `arm64`).  Not AppImage's, whose `${arch}` is `x86_64` for x64
// (electron-builder 26.18.0, `getArtifactArchName`, as for rpm and
// flatpak), nor NSIS's, which given several makes one more installer for
// all of them (`NsisTarget.finishBuild`).
const archNamed: ReadonlySet<Target> = new Set(["dmg", "zip"]);

// `packages`' files named as one `artifactName` option, none when there are
// none: one package's file, or one package's in several architectures, of
// a target in `archNamed`, as the packager's pattern, its file with
// `${arch}` where each names its own.
const named = (packages: ReadonlyArray<Package>, why: string) => {
  const [first] = packages;
  if (first === undefined) return {};
  if (packages.length === 1) return { artifactName: first.file };
  const pattern = first.file.replaceAll(first.arch, "${arch}");
  const one =
    new Set(packages.map((p) => p.arch)).size === packages.length &&
    packages.every(
      (p) =>
        p.target !== undefined &&
        archNamed.has(p.target) &&
        p.name === first.name &&
        p.file === pattern.replaceAll("${arch}", p.arch),
    );
  if (!one) throw new Error(`${why}: ${packages.map((p) => p.file).join(", ")}`);
  return { artifactName: pattern };
};

// The file name of `target`'s package among `packages`, for its own options.
const fileOf = (packages: ReadonlyArray<Package>, target: Target) =>
  named(
    packages.filter((p) => p.target === target),
    `One build makes one file of ${target}'s package per architecture`,
  );

// The file name of the package of `os` among `packages` that has no
// options of its own, for the OS's options, which can name only one.
const osFileOf = (packages: ReadonlyArray<Package>, os: Os) =>
  named(
    packages.filter((p) => p.os === os && p.target !== undefined && !ownOptions.has(p.target)),
    `Only one package of ${os}, in one or more architectures, can take its name from ${os}'s options`,
  );

/**
 * The folder the packager leaves the app unpacked in under `out`, built
 * for `os` and `arch` (electron-builder 26.18.0, `PlatformPackager`'s
 * `computeAppOutDir`: an architecture other than x64 named, and on macOS
 * no `-unpacked`).
 */
export const unpackedFolder = (out: string, os: Os, arch: string) =>
  path.join(out, `${os}${arch === "x64" ? "" : `-${arch}`}${os === "mac" ? "" : "-unpacked"}`);

/** The script NSIS's installer and uninstaller include (`nsis.include`). */
export const NSIS_INCLUDE = path.join(import.meta.dirname, "installer.nsh");

/** The feed a CI, dev or dry-run build names, which no one serves. */
export const UNPUBLISHED_FEED = "https://updates.arroxy.invalid/";

export { RELEASE_FEED } from "../../core/src/feeds.ts";

/**
 * The addresses a build carries, from its environment: `ARROXY_REPORTS_URL`,
 * the collector its app sends usage reports to, and `ARROXY_FEEDBACK_URL`,
 * the intake its feedback goes to.  `release.yml` passes them from the
 * repository's Actions variables of the same names, never from the source:
 * a fork inherits the source but no variable, so its app sends Arroxy's
 * makers nothing.  Only a release that names the shipping feed takes them,
 * each on its own, one unset or empty left out; every other build carries
 * none, so a dry run's release, a CI package and a dev app never reach
 * either.  Throws on an address that isn't https.
 */
export const reportingFor = (
  release: boolean,
  feed: string,
  env: Readonly<Record<string, string | undefined>>,
): Reporting => {
  if (!release || feed !== RELEASE_FEED) return {};
  const address = (name: string) => {
    const value = env[name]?.trim();
    if (value === undefined || value === "") return undefined;
    if (!URL.canParse(value) || new URL(value).protocol !== "https:")
      throw new Error(`${name} isn't an https address: ${value}`);
    return value;
  };
  const reportsUrl = address("ARROXY_REPORTS_URL");
  const feedbackUrl = address("ARROXY_FEEDBACK_URL");
  return {
    ...(reportsUrl === undefined ? {} : { reportsUrl }),
    ...(feedbackUrl === undefined ? {} : { feedbackUrl }),
  };
};

/**
 * The packager's configuration for the app staged in `app`, writing
 * `packages` (packages.ts) to `out`, in one or more architectures each.
 * A `release` build signs its Mac packages or fails: the app with
 * the hardened runtime, notarized and stapled, and the DMG, from the
 * certificate and API key the environment gives the packager (signing.ts).
 * A Windows build carries the shell's native module from `session`, if given.
 * With `torrents`, once a release serves them, the Mac app says that it opens
 * magnet links and torrent files, without which macOS lets nobody choose it;
 * Windows and an AppImage's desktop hear it from the app, once the person
 * asks (src/opener.ts).
 */
export const configuration = (
  app: string,
  out: string,
  feed: string,
  launcher: string | undefined,
  packages: ReadonlyArray<Package>,
  tools: string,
  release = false,
  session?: string,
  torrents = false,
): Configuration => ({
  appId: APP_ID,
  electronVersion: electronVersion(),
  productName: PRODUCT_NAME,
  directories: { app, output: out },
  // The daemon runs on the app's own binary in Node mode: the fuse stays on.
  electronFuses: { runAsNode: true },
  // The daemon and the `arroxy` command run the bundles as files.
  asar: false,
  // A release's two Mac apps side by side, each unpacked, signed, notarized
  // and stapled before its own zip and disk image are made, since each mostly
  // waits for Apple.  Both still end in one feed file (electron-builder
  // 26.18.0, `Packager.doBuild`; it makes disk images one at a time, behind
  // `withToolsetLock`).  Another OS's build has one architecture.
  concurrency: { jobs: 2 },
  // The packager writes `app-update.yml` from this into the unpacked app's
  // resources before any target packs it (electron-builder 26.18.0,
  // `PublishManager`'s after-pack step): on Linux whatever the targets, so
  // the unpacked app the tar.gz is made from has it; on macOS when the
  // build makes the dmg or the zip; on Windows only when it makes the NSIS installer, so a Windows build
  // without it, the portable's alone, is given the file at the same step
  // (`afterPack`).
  publish: { provider: "generic", url: feed },
  afterPack: async ({ electronPlatformName, targets, appOutDir, packager }) => {
    // The packager's own test (`isSuitableWindowsTarget`).
    if (electronPlatformName !== "win32" || targets.some((t) => t.name.startsWith("nsis"))) return;
    // The fields the packager writes for an unsigned build: a pre-release's
    // `channel` too, which names the feed's file the core reads (update.ts).
    const { channel, updaterCacheDirName } = packager.appInfo;
    writeFileSync(
      path.join(appOutDir, "resources", "app-update.yml"),
      [
        "provider: generic",
        `url: ${feed}`,
        ...(channel === null ? [] : [`channel: ${channel}`]),
        `updaterCacheDirName: ${updaterCacheDirName}`,
        "",
      ].join("\n"),
    );
  },
  // The tools list a user's core trusts (scripts/tools/shipped.ts; main.ts).
  extraResources: [
    { from: tools, to: "tools" },
    ...(launcher === undefined ? [] : [{ from: launcher, to: "arroxy.exe" }]),
    // The shell's native module, where the build has one (sessionBlock.ts).
    ...(session === undefined ? [] : [{ from: session, to: SESSION_MODULE }]),
  ],
  win: {
    target: targetsOf(packages, "win"),
    icon: path.join(app, "assets", "icon.png"),
  },
  // Each start unpacks the app into a folder of its own in the launcher's
  // temporary folder, which that start's launcher deletes before it
  // unpacks and once its app ends (electron-builder 26.18.0,
  // `portable.nsi`; `true` sets no `UNPACK_DIR_NAME`, `NsisTarget`).  The
  // default, one name for every start of a build, has a second start,
  // whose app hands over to the first and ends, delete the files the
  // first runs from.  What a launcher can't delete, because a process of
  // the app still maps it, the next start removes (leftovers.ts).
  portable: { unpackDirName: true, ...fileOf(packages, "portable") },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    // Never `deleteAppDataOnUninstall`: its folders include
    // `%APPDATA%\<productName>`, old Arroxy's folder (identity.ts,
    // PRODUCT_NAME).
    ...fileOf(packages, "nsis"),
    // An uninstall takes the `arroxy` command away.
    include: NSIS_INCLUDE,
  },
  mac: {
    // Without a release, no identity: the packager would otherwise sign
    // with any it finds in the keychain, and skip signing silently with none.
    ...(release
      ? { forceCodeSigning: true, hardenedRuntime: true, notarize: true }
      : { identity: null }),
    // Chromium's language data, which the signer would otherwise sign file by
    // file, some 670 calls an app, one after another.  It is no code, so it
    // needs no signature of its own: the seal of the bundle around it covers
    // each file, and a changed one still fails `codesign --verify`.
    signIgnore: ["\\.pak$"],
    target: targetsOf(packages, "mac"),
    icon: path.join(app, "assets", "icon.png"),
    category: "public.app-category.utilities",
    // The `arroxy` command inside the bundle, which the Homebrew cask links
    // into its bin folder (scripts/channels.ts) and an agent host can run.
    extraResources: [
      // `extraResources` lands in `Contents/Resources`, MAC_COMMAND's first part.
      { from: fileURLToPath(new URL("arroxy.sh", import.meta.url)), to: MAC_COMMAND[1] },
      // What the launch agent below runs: it opens the app hidden.
      { from: fileURLToPath(new URL("login.cjs", import.meta.url)), to: "login.cjs" },
    ],
    // `extraFiles` lands in `Contents`: the launch agent a login starts the
    // app hidden by (loginItem.ts, LOGIN_AGENT).
    extraFiles: [
      {
        from: fileURLToPath(new URL("login-agent.plist", import.meta.url)),
        to: `Library/LaunchAgents/${LOGIN_AGENT}`,
      },
    ],
    extendInfo: {
      // Starts out of the Dock; `inDock` (main.ts) decides when it enters.
      LSUIElement: true,
      NSBluetoothAlwaysUsageDescription:
        "Arroxy uses Bluetooth so you can sign in to Explore with a security key (passkey).",
      ...(torrents ? MAC_KINDS : {}),
    },
    ...osFileOf(packages, "mac"),
  },
  dmg: { writeUpdateInfo: false, sign: release, ...fileOf(packages, "dmg") },
  linux: {
    target: targetsOf(packages, "linux"),
    icon: path.join(app, "assets", "icon.png"),
    // Not `arroxy`: an installer links its executable into the PATH, and the
    // command there is the CLI's shim, never the GUI binary.
    executableName: APP_NAME,
    // The launcher is `<APP_ID>.desktop`, as the staged `desktopName` names
    // it, so the window, whose class Electron takes from that name, groups
    // under it and the desktop's portal knows the app.
    syncDesktopName: true,
    category: "Network",
    ...osFileOf(packages, "linux"),
  },
  appImage: fileOf(packages, "AppImage"),
  // The AppImage's static runtime, which needs no libfuse2, missing
  // from Ubuntu 24.04 on (only fuse3's fusermount3), since the old runtime
  // needs FUSE 2, which would mean telling users to install it; a beta of
  // electron-builder 26.18.0's and its default from v27, rechecked at that
  // upgrade.  With it the menu entry passes no `--no-sandbox`, which the
  // legacy toolset's passed everywhere, so only the launcher (AppRun)
  // drops Chromium's sandbox, where `unshare -Ur true` fails: Ubuntu 24.04
  // on still runs without it, other systems keep it (ARCHITECTURE.md,
  // Updates).  Its filesystem is zstd's, not gzip's, so the first update
  // from a legacy build downloads nearly the whole file.
  toolsets: { appimage: "1.0.3" },
});
