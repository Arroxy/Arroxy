// The lowest macOS a release's Mac packages run on.  GitHub's Macs differ
// in Xcode and SDK, and a build on a newer one could ask for a newer macOS
// than Arroxy promises: the package would open here and on no older Mac, so
// nothing else would show it.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PRODUCT_NAME } from "../../packages/shell/src/identity.ts";
import { MACOS_NEEDED } from "../channels.ts";
import type { PackageRow } from "./record.ts";

const above = (a: string, b: string): boolean =>
  a.localeCompare(b, "en", { numeric: true }) > 0 && !a.startsWith(`${b}.0`);

const LC_VERSION_MIN_MACOSX = 0x24;
const LC_BUILD_VERSION = 0x32;

/**
 * The lowest macOS each architecture of the Mach-O file `b` says it runs on
 * (`undefined` for one that doesn't say), or none when it isn't such a file.
 * Laid out as Apple's `mach-o/loader.h` and `mach-o/fat.h` say; 64-bit only,
 * as macOS runs nothing else.
 */
const lowestIn = (b: Buffer): ReadonlyArray<string | undefined> => {
  if (b.length < 32) return [];
  const universal = b.readUInt32BE(0);
  // `fat_arch`, or `fat_arch_64`, whose offsets are 64 bits wide.
  if (universal === 0xcafebabe || universal === 0xcafebabf)
    return Array.from({ length: b.readUInt32BE(4) }, (_, i) => {
      const at =
        universal === 0xcafebabf
          ? Number(b.readBigUInt64BE(8 + i * 32 + 8))
          : b.readUInt32BE(8 + i * 20 + 8);
      return lowestIn(b.subarray(at))[0];
    });
  if (b.readUInt32LE(0) !== 0xfeedfacf) return [];
  let at = 32;
  for (let n = b.readUInt32LE(16); n > 0; n--) {
    const command = b.readUInt32LE(at);
    if (command === LC_BUILD_VERSION || command === LC_VERSION_MIN_MACOSX) {
      const v = b.readUInt32LE(at + (command === LC_BUILD_VERSION ? 12 : 8));
      return [`${v >>> 16}.${(v >>> 8) & 255}${(v & 255) === 0 ? "" : `.${v & 255}`}`];
    }
    at += b.readUInt32LE(at + 4);
  }
  return [undefined];
};

/**
 * What in the unpacked app at `app` asks for a newer macOS than Arroxy
 * promises (`MACOS_NEEDED`), one sentence each: its Info.plist, or any
 * program or library in it.  One that doesn't say, or an app with no
 * program, is a problem too.
 */
export const tooNew = (app: string): ReadonlyArray<string> => {
  const plist = fs.readFileSync(path.join(app, "Contents", "Info.plist"), "utf8");
  const said = /<key>LSMinimumSystemVersion<\/key>\s*<string>([\d.]+)<\/string>/.exec(plist)?.[1];
  const found = fs
    .readdirSync(app, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .flatMap((f) => {
      const file = path.join(f.parentPath, f.name);
      return lowestIn(fs.readFileSync(file)).map((v) => [path.relative(app, file), v] as const);
    });
  if (found.length === 0) return ["it holds no program"];
  return [["Contents/Info.plist", said] as const, ...found].flatMap(([what, v]) =>
    v === undefined
      ? [`${what} doesn't say which macOS it needs`]
      : above(v, MACOS_NEEDED.version)
        ? [`${what} needs macOS ${v}, and Arroxy promises ${MACOS_NEEDED.version}`]
        : [],
  );
};

/**
 * What keeps the Mac `packages` in `folder` from running on the oldest macOS
 * Arroxy promises, whichever Mac built them: `tooNew` of each architecture's
 * zip, which holds the same app as its DMG.  An architecture with no zip, or
 * one that can't be unpacked, is a problem; no Mac package at all is none.
 */
export const macosProblems = (
  folder: string,
  packages: ReadonlyArray<PackageRow>,
): ReadonlyArray<string> => {
  const macs = packages.filter((p) => p.os === "mac");
  return [...new Set(macs.map((p) => p.arch))].flatMap((arch) => {
    const zip = macs.find((p) => p.arch === arch && p.name === "zip")?.file;
    if (zip === undefined) return [`no ${arch} Mac package is one the gate can open`];
    const to = fs.mkdtempSync(path.join(os.tmpdir(), "gate-macos-"));
    try {
      const out = spawnSync("tar", ["-xf", path.join(folder, zip), "-C", to], { encoding: "utf8" });
      if (out.status !== 0) return [`${zip} can't be unpacked: ${(out.stderr ?? "").trim()}`];
      return tooNew(path.join(to, `${PRODUCT_NAME}.app`)).map((why) => `${zip}: ${why}`);
    } catch (e) {
      return [`${zip}'s app can't be read: ${(e as Error).message}`];
    } finally {
      fs.rmSync(to, { recursive: true, force: true });
    }
  });
};
