// Packages the app for one OS, in one or more architectures:
//
//   node packages/shell/package/build.ts --platform win|mac|linux --arch x64|arm64[,...]
//        [--target <package>] [--version <v>] [--out <folder>] [--feed <url>]
//        [--release --tools <folder>] [--session <file>]
//
// It builds every package of that OS and those architectures packages.ts
// lists, or the one `--target` names: Windows x64 an NSIS installer and the portable, macOS a
// disk image and the zip the updater reads, Linux an AppImage and, from the
// unpacked app the packager leaves, a tar.gz (tarGz.ts) and the Flatpak
// (flatpak.ts).
// Architectures built in one call share one feed file: a Mac release built
// as `--arch x64,arm64` has one `latest-mac.yml` listing both zips, where
// two calls would each write one listing only their own.
// The feed the app checks is `--feed`, else for a `--release` build the
// one the release fills (`RELEASE_FEED`), else one no one serves; a
// journey points an installed app's `app-update.yml` at a test feed.  Every package carries a tools list:
// the one `--tools` names (a release's), else one made for this build that
// names no tool (scripts/tools/shipped.ts).
// A build is unsigned unless `--release`: then it signs what its OS
// signs, from the keys the environment gives it, or fails (signing.ts), and
// carries the tools list `--tools` names and, on Windows, the shell's
// native module `--session` names (packages/shell/native/), or refuses.
// A release that names the shipping feed also carries the report and
// feedback addresses the environment gives it (config.ts, `reportingFor`),
// and its log says which; given none it still builds, as a fork's does.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Arch, build, Platform } from "electron-builder";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { writeTools } from "../../../scripts/tools/shipped.ts";
import { buildLauncher } from "../launcher/build.ts";
import { offInRelease } from "@arroxy/contract/areas";
import { bundle } from "./bundle.ts";
import { listPortable } from "./feed.ts";
import {
  configuration,
  RELEASE_FEED,
  reportingFor,
  UNPUBLISHED_FEED,
  unpackedFolder,
} from "./config.ts";
import { buildFlatpak, buildRedirect, FLATPAK_REDIRECT, FLATPAK_REPO, repoUrl } from "./flatpak.ts";
import { type Os, packagesOf } from "./packages.ts";
import { releaseRefusal, withReleaseSigning } from "./signing.ts";
import { buildTarGz } from "./tarGz.ts";

const root = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const { values } = parseArgs({
  options: {
    platform: { type: "string" },
    arch: { type: "string" },
    target: { type: "string" },
    version: { type: "string", default: APP_VERSION },
    out: { type: "string", default: path.join(root, "out", "packages") },
    feed: { type: "string" },
    release: { type: "boolean", default: false },
    tools: { type: "string" },
    session: { type: "string" },
  },
});
// A release names the feed it ships on unless told another, such as a
// dry run's; every other build names one no one serves.
const feed = values.feed ?? (values.release ? RELEASE_FEED : UNPUBLISHED_FEED);
const hostPlatform: Partial<Record<NodeJS.Platform, string>> = {
  win32: "win",
  darwin: "mac",
  linux: "linux",
};
const platform = values.platform ?? hostPlatform[process.platform];
const arches = [...new Set((values.arch ?? process.arch).split(","))];
const target = { win: Platform.WINDOWS, mac: Platform.MAC, linux: Platform.LINUX }[platform ?? ""];
const perArch = arches.map((a) => packagesOf(platform ?? "", a, values.target));
if (
  target === undefined ||
  arches.some((a) => a !== "x64" && a !== "arm64") ||
  perArch.some((p) => p.length === 0)
) {
  const names = [
    ...new Set(arches.flatMap((a) => packagesOf(platform ?? "", a)).map((p) => p.name)),
  ];
  process.stderr.write(
    `usage: build.ts --platform win|mac|linux --arch x64|arm64[,...] [--target ${names.join("|") || "<package>"}] [--release --tools <folder>] [--session <file>]\n`,
  );
  process.exit(2);
}
// The shell's native module that `--session` names, built beforehand
// by native/build.ts: Windows packages carry it, and a release's must.
const session =
  platform === "win" && values.session !== undefined ? path.resolve(values.session) : undefined;
const refusal =
  session !== undefined && !fs.existsSync(session)
    ? `the native module --session names isn't there: ${session}`
    : !values.release
      ? undefined
      : values.tools === undefined
        ? "a release's packages carry the published tools list: pass --tools <folder>"
        : platform === "win" && session === undefined
          ? "a Windows release carries the shell's native module: pass --session <file> (packages/shell/native/build.ts builds it)"
          : releaseRefusal(platform as Os, process.env);
if (refusal !== undefined) {
  process.stderr.write(`build: ${refusal}\n`);
  process.exit(2);
}
const packages = perArch.flat();
const reporting = reportingFor(values.release, feed, process.env);
if (values.release)
  for (const [what, address] of [
    ["usage reports", reporting.reportsUrl],
    ["feedback", reporting.feedbackUrl],
  ])
    console.log(
      `build: the packages naming ${feed} ${address === undefined ? `carry no address for ${what}, so their app sends none` : `send ${what} to ${address}`}`,
    );
// No package says it opens torrents before a release serves them.
const torrents = !offInRelease.includes("torrents");
const staged = path.join(root, "out", "app");
const out = path.resolve(values.out);
// The build itself, its Flatpaks signed with flatpak's options `flatpakSigning`.
const make = async (flatpakSigning: ReadonlyArray<string>) => {
  await bundle(staged, values.version, reporting);
  const tools = values.tools === undefined ? path.join(out, "tools") : path.resolve(values.tools);
  if (values.tools === undefined) writeTools(tools);
  const launcher = platform === "win" ? path.join(out, "arroxy.exe") : undefined;
  if (launcher !== undefined) await buildLauncher(launcher, values.version);
  const run = () =>
    build({
      targets: target.createTarget(
        undefined,
        ...arches.map((a) => (a === "x64" ? Arch.x64 : Arch.arm64)),
      ),
      config: configuration(
        staged,
        out,
        feed,
        launcher,
        packages,
        tools,
        values.release,
        session,
        torrents,
      ),
      publish: "never",
    });
  // On Windows NSIS's compiler now and then can't open the installer it
  // writes ("Can't open output file"): the final pass rewrites the Setup.exe
  // the uninstaller pass just ran, which a scanner or the OS may still hold
  // (electron-builder's issue 5005).  The build starts over once, on
  // that error alone, and says so, so its frequency shows.  The packager's
  // error carries the compiler's output.
  let files: ReadonlyArray<string>;
  try {
    files = await run();
  } catch (e) {
    if (platform !== "win" || !String(e).includes("Can't open output file")) throw e;
    process.stderr.write("build: NSIS couldn't open its output file; building again\n");
    files = await run();
  }
  const portable = packages.find((p) => p.name === "portable");
  if (portable !== undefined) await listPortable(out, portable.file);
  // The repo holds this build's Flatpaks alone, whatever an earlier build left in `out`.
  fs.rmSync(path.join(out, FLATPAK_REPO), { recursive: true, force: true });
  for (const p of packages) {
    if (p.madeFrom !== "unpacked") continue;
    const app = unpackedFolder(out, p.os, p.arch);
    if (p.name === "tar.gz") await buildTarGz(p, app, out);
    else await buildFlatpak(p, app, out, flatpakSigning, values.version, torrents, repoUrl(feed));
  }
  // A release's build that names the shipping feed also makes the summary
  // that sends old Arroxy's installs to its repo: only it is signed with
  // the key they trust and sends them where releases go.
  fs.rmSync(path.join(out, FLATPAK_REDIRECT), { recursive: true, force: true });
  if (values.release && feed === RELEASE_FEED && fs.existsSync(path.join(out, FLATPAK_REPO)))
    await buildRedirect(out, flatpakSigning, repoUrl(feed));
  return { files, unpacked: arches.map((a) => unpackedFolder(out, platform as Os, a)) };
};
await (values.release ? withReleaseSigning(platform as Os, process.env, make) : make([]));
