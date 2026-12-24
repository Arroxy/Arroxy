// Windows' real Recycle Bin, which every other test replaces with its own:
// a removed result's file must land where Explorer can restore it, never be
// deleted for good.  The test takes its own file back out of the bin.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { onTestFinished } from "vitest";
import { tempFolder } from "@arroxy/dev/temp";
import { binLimit, recycleBin } from "../src/host.ts";

// The Recycle Bin's own record of a file it holds: `$I…` beside the file's
// `$R…`, in the user's folder under the drive's `$Recycle.Bin`.  Since
// Windows 10 it is version 2: the version, the size and the deletion time
// (8 bytes each), the path's length in characters, then the path in UTF-16.
// Paths compare in any case, as Windows' do.
const binned = (file: string) => {
  const bin = path.join(path.parse(file).root, "$Recycle.Bin");
  for (const user of fs.readdirSync(bin)) {
    let names: Array<string>;
    try {
      names = fs.readdirSync(path.join(bin, user));
    } catch {
      continue; // another user's
    }
    for (const name of names.filter((n) => n.startsWith("$I"))) {
      const info = fs.readFileSync(path.join(bin, user, name));
      if (info.length < 28 || info.readBigInt64LE(0) !== 2n) continue;
      const was = info.toString("utf16le", 28, 28 + 2 * (info.readInt32LE(24) - 1));
      if (was.toLowerCase() === file.toLowerCase())
        return {
          info: path.join(bin, user, name),
          data: path.join(bin, user, `$R${name.slice(2)}`),
        };
    }
  }
  return undefined;
};

// Turns the bin off by the user's policy until the test ends; a computer that
// has the policy set already keeps it as it is.
const binOffByPolicy = () => {
  const value = [
    String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Policies\Explorer`,
    "/v",
    "NoRecycleFiles",
  ];
  const reg = (...args: ReadonlyArray<string>) =>
    execFileSync("reg.exe", args, { stdio: ["ignore", "ignore", "pipe"] });
  try {
    reg("query", ...value);
  } catch {
    onTestFinished(() => void reg("delete", ...value, "/f"));
    reg("add", ...value, "/t", "REG_DWORD", "/d", "1", "/f");
  }
};

describe.runIf(process.platform === "win32")("Windows' Recycle Bin", () => {
  it("takes a file Explorer can restore", async () => {
    // Its long path, as the bin records it, though the temp folder's may be
    // a short one (`RUNNER~1`).
    const file = path.join(fs.realpathSync.native(tempFolder("recycle")), "One.mp4");
    fs.writeFileSync(file, "one");
    expect(await binLimit(path.parse(file).root)).toBeGreaterThan(3);
    expect(await recycleBin(file)).toBe("trashed");
    const held = binned(file);
    onTestFinished(() => {
      if (held === undefined) return;
      fs.rmSync(held.data, { force: true });
      fs.rmSync(held.info, { force: true });
    });
    expect(fs.existsSync(file)).toBe(false);
    expect(held).toBeDefined();
    expect(fs.readFileSync(held!.data, "utf8")).toBe("one");
  });

  // With this policy the shell deletes the file for good and reports success.
  // On GitHub's own machines alone: Windows lets only an administrator set the
  // policy, as their user is, and each is thrown away afterwards, while a test
  // killed halfway elsewhere would leave the policy on, and what a person then
  // deletes would be gone for good.
  it.runIf(process.env["RUNNER_ENVIRONMENT"] === "github-hosted")(
    "leaves a file where it is while the user's policy turns the bin off",
    async () => {
      const file = path.join(fs.realpathSync.native(tempFolder("recycle")), "Kept.mp4");
      fs.writeFileSync(file, "kept");
      binOffByPolicy();
      expect(await binLimit(path.parse(file).root)).toBeUndefined();
      expect(await recycleBin(file)).toBe("no_trash");
      expect(fs.readFileSync(file, "utf8")).toBe("kept");
    },
  );

  it("fails when the shell moves nothing", async () => {
    const file = path.join(fs.realpathSync.native(tempFolder("recycle")), "Gone.mp4");
    // ERROR_FILE_NOT_FOUND, from the shell itself.
    await expect(recycleBin(file)).rejects.toThrow("SHFileOperation: 2");
  });
});
