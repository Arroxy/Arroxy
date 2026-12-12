// The packages a release lists, one row each: what the packager builds
// (config.ts, build.ts), the file each one is on the release, how a user
// installs and removes it, and how it should take an update.  The packaged
// journeys read it to install each package as its user does and to check
// the update answer its core gives.

import * as path from "node:path";
import { fileURLToPath } from "node:url";
// Relative, not `@arroxy/os`: the release jobs that hold keys load this through
// release-build.ts with no install.
import { FLATPAK_ID } from "../../os/src/installKind.ts";
import { APP_NAME, PRODUCT_NAME } from "../src/identity.ts";

/** An OS as the packager and `build.ts` name it. */
export type Os = "win" | "mac" | "linux";

/**
 * How a user installs a package, as steps a journey can follow.  `app` is
 * the binary the user then starts, relative to where the install put it.
 */
export type Install =
  // Run the file.  Unattended, with `silent` and then the folder to install
  // into as `/D=<folder>`, last and unquoted (NSIS's); `app` is in that folder.
  | { readonly by: "running"; readonly silent: ReadonlyArray<string>; readonly app: string }
  // Open the disk image and copy `bundle` from it into Applications; `app`
  // is relative to Applications.
  | { readonly by: "copying_from_disk_image"; readonly bundle: string; readonly app: string }
  // Unpack the archive into any folder, where it makes one folder of its
  // own; `app` is relative to the folder unpacked into.
  | { readonly by: "unpacking"; readonly app: string }
  // Make the file executable and run it where it is.
  | { readonly by: "making_executable" }
  // Put the file in any folder and run it there.
  | { readonly by: "placing" }
  // `flatpak install --user` the file, which installs the Flatpak `id`;
  // `app` is its binary inside the sandbox.
  | { readonly by: "installing_with_flatpak"; readonly id: string; readonly app: string }
  // No one installs it by hand: the updater's file, which it unpacks over
  // the installed bundle.
  | { readonly by: "updater" };

/** How a user removes a package. */
export type Uninstall =
  // Run `file` in the install's folder, unattended with `silent`.
  | { readonly by: "running"; readonly file: string; readonly silent: ReadonlyArray<string> }
  // Delete what the install put there: the bundle, the folder or the file.
  | { readonly by: "deleting" }
  // `flatpak uninstall --user` the Flatpak `id`.
  | { readonly by: "uninstalling_with_flatpak"; readonly id: string };

/**
 * How an install of the package, installed as `install` says, should take
 * a newer release its feed lists (ARCHITECTURE.md, Updates, "The core's
 * record reports the available update"): `from_app`, `link`, the download
 * link, or the package manager's `command`.  That rule's fourth way, moving
 * Arroxy into Applications, is no package's here, since a disk image's
 * install copies the bundle there.  Written from that text, never read from
 * the core, which the journeys check against it.
 */
export type UpdateAnswer = "from_app" | "link" | { readonly command: string };

/** A target of the packager's that makes a package's file. */
export type Target = "nsis" | "portable" | "dmg" | "zip" | "AppImage";

/** One package a release lists. */
export type Package = {
  // What `build.ts --target` takes.
  readonly name: "installer" | "portable" | "dmg" | "zip" | "appimage" | "tar.gz" | "flatpak";
  readonly os: Os;
  readonly arch: "x64" | "arm64";
  // The file on the release, named the same in every release, so a link
  // to the newest release's file never changes.
  readonly file: string;
  readonly install: Install;
  readonly uninstall: Uninstall;
  readonly update: UpdateAnswer;
  // The app runs from a copy it unpacks or mounts afresh at each start,
  // with the feed it was built with, so a test can't point it at a feed
  // of its own.
  readonly sealed?: true;
  // CI builds a newer release of it for a feed of the update journeys'
  // own (scripts/ci-package.sh), which they install it from.
  readonly feedBuild?: true;
} &
  // The packager makes its file,
  (
    | { readonly target: Target; readonly madeFrom?: undefined }
    // or build.ts makes it from the app the packager leaves unpacked (the
    // Flatpak, flatpak.ts; the tar.gz, tarGz.ts).
    | { readonly madeFrom: "unpacked"; readonly target?: undefined }
  );

const BUNDLE = `${PRODUCT_NAME}.app`;
// A macOS bundle, from its disk image or the updater's zip.  It updates
// from the app once in Applications with release 1's Developer ID
// signature; the unsigned builds before then get the link, so no
// journey reads its answer on them.
const mac = (arch: Package["arch"]): ReadonlyArray<Package> => [
  {
    name: "dmg",
    os: "mac",
    target: "dmg",
    arch,
    file: `Arroxy-mac-${arch}.dmg`,
    install: {
      by: "copying_from_disk_image",
      bundle: BUNDLE,
      app: path.posix.join(BUNDLE, "Contents", "MacOS", PRODUCT_NAME),
    },
    uninstall: { by: "deleting" },
    update: "from_app",
  },
  {
    name: "zip",
    os: "mac",
    target: "zip",
    arch,
    file: `Arroxy-mac-${arch}.zip`,
    install: { by: "updater" },
    uninstall: { by: "deleting" },
    update: "from_app",
  },
];

// Linux's tar.gz (tarGz.ts): the app in a folder named as the file, less
// `.tar.gz`, where `app` is the launcher the user starts.
const tarGz = (arch: Package["arch"]): Package => {
  const file = `Arroxy-linux-${arch}.tar.gz`;
  return {
    name: "tar.gz",
    os: "linux",
    madeFrom: "unpacked",
    arch,
    file,
    install: { by: "unpacking", app: path.posix.join(file.slice(0, -".tar.gz".length), APP_NAME) },
    uninstall: { by: "deleting" },
    update: "link",
  };
};

// Where the Flatpak puts the unpacked app.
const FLATPAK_APP = "/app/main";

/** Every package a release lists. */
export const PACKAGES: ReadonlyArray<Package> = [
  {
    name: "installer",
    os: "win",
    target: "nsis",
    arch: "x64",
    file: "Arroxy-win-x64-Setup.exe",
    install: { by: "running", silent: ["/S"], app: `${PRODUCT_NAME}.exe` },
    uninstall: { by: "running", file: `Uninstall ${PRODUCT_NAME}.exe`, silent: ["/S"] },
    update: "from_app",
    feedBuild: true,
  },
  // Unpacks the app into a temporary folder of its own at each start; its
  // `app-update.yml` is packed into the `.exe` (config.ts).
  {
    name: "portable",
    os: "win",
    target: "portable",
    arch: "x64",
    file: "Arroxy-win-x64-Portable.exe",
    install: { by: "placing" },
    uninstall: { by: "deleting" },
    update: "link",
    sealed: true,
  },
  ...mac("x64"),
  ...mac("arm64"),
  {
    name: "appimage",
    os: "linux",
    target: "AppImage",
    arch: "x64",
    file: "Arroxy-linux-x64.AppImage",
    install: { by: "making_executable" },
    uninstall: { by: "deleting" },
    update: "from_app",
    sealed: true,
    feedBuild: true,
  },
  tarGz("x64"),
  {
    name: "flatpak",
    os: "linux",
    madeFrom: "unpacked",
    arch: "x64",
    file: "Arroxy-linux-x64.flatpak",
    install: {
      by: "installing_with_flatpak",
      id: FLATPAK_ID,
      app: path.posix.join(FLATPAK_APP, APP_NAME),
    },
    uninstall: { by: "uninstalling_with_flatpak", id: FLATPAK_ID },
    update: { command: `flatpak update ${FLATPAK_ID}` },
  },
];

/**
 * The packages of `os` and `arch` a build makes, or the one of them
 * `name` names.  None when the table has none such.
 */
export const packagesOf = (os: string, arch: string, name?: string): ReadonlyArray<Package> =>
  PACKAGES.filter((p) => p.os === os && p.arch === arch && (name === undefined || p.name === name));

// `node packages/shell/package/packages.ts feed-builds <os> <arch>` prints
// the names of the packages of that OS and architecture CI builds a newer
// release of for the update journeys' feed (`feedBuild`), one per line.
if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]) &&
  process.argv[2] === "feed-builds"
)
  for (const p of packagesOf(process.argv[3] ?? "", process.argv[4] ?? ""))
    if (p.feedBuild === true) process.stdout.write(`${p.name}\n`);
