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

// Gives the bin of the drive `root` this size, in MB, on a machine thrown away
// afterwards.
const binOf = (root: string, mb: number) => {
  const volume = /\{[0-9a-f-]+\}/i.exec(
    execFileSync("mountvol.exe", [root, "/L"], { encoding: "utf8" }),
  )![0];
  const key = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume`;
  for (const [name, value] of Object.entries({ MaxCapacity: mb, NukeOnDelete: 0 }))
    execFileSync(
      "reg.exe",
      ["add", `${key}\\${volume}`, "/v", name, "/t", "REG_DWORD", "/d", String(value), "/f"],
      { stdio: "ignore" },
    );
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
  // policy, and there the user may too (scripts/ci-hosted.sh), and each is thrown away afterwards, while a test
  // killed halfway elsewhere would leave the policy on, and what a person then
  // deletes would be gone for good.
  it.runIf(process.env["RUNNER_ENVIRONMENT"] === "github-hosted")(
    "leaves a file where it is while the user's policy turns the bin off",
    async () => {
      const file = path.join(fs.realpathSync.native(tempFolder("recycle")), "Kept.mp4");
      fs.writeFileSync(file, "kept");
      binOffByPolicy();
      expect(await binLimit(path.parse(file).root)).toBe("trash_off");
      expect(await recycleBin(file)).toBe("no_trash");
      expect(fs.readFileSync(file, "utf8")).toBe("kept");
    },
  );

  // The shell keeps a bin's size for as long as its process lives, and deletes
  // for good what is over it.  On GitHub's own machines alone, as above.
  it.runIf(process.env["RUNNER_ENVIRONMENT"] === "github-hosted")(
    "takes a file its bin was only just made big enough for",
    async () => {
      const folder = fs.realpathSync.native(tempFolder("recycle"));
      const files = ["Small.mp4", "Big.mp4"].map((n) => path.join(folder, n));
      fs.writeFileSync(files[0]!, "small");
      fs.writeFileSync(files[1]!, Buffer.alloc(8 * 1024 * 1024));
      binOf(path.parse(folder).root, 3);
      expect(await recycleBin(files[0]!)).toBe("trashed");
      binOf(path.parse(folder).root, 500);
      expect(await recycleBin(files[1]!)).toBe("trashed");
      expect(files.map((f) => fs.existsSync(binned(f)?.data ?? ""))).toEqual([true, true]);
    },
  );

  // One PowerShell takes them all, so nothing of one file may reach the next.
  it("takes several files asked for at once, each answered for itself, whatever letters its name has", async () => {
    const folder = fs.realpathSync.native(tempFolder("recycle"));
    const files = ["Ж 日本 ’1’.mp4", "Gone.mp4", "$(exit) $HOME; 'two'.mp4"].map((n) =>
      path.join(folder, n),
    );
    for (const f of [files[0]!, files[2]!]) fs.writeFileSync(f, path.basename(f));
    const answers = await Promise.allSettled(files.map((f) => recycleBin(f)));
    const held = files.map((f) => binned(f));
    onTestFinished(() => {
      for (const h of held)
        for (const f of h === undefined ? [] : [h.data, h.info]) fs.rmSync(f, { force: true });
    });
    expect(answers).toMatchObject([
      { status: "fulfilled", value: "trashed" },
      { status: "rejected" },
      { status: "fulfilled", value: "trashed" },
    ]);
    expect(held.map((h) => h !== undefined && fs.readFileSync(h.data, "utf8"))).toEqual([
      path.basename(files[0]!),
      false,
      path.basename(files[2]!),
    ]);
  });

  // Some versions' shell deletes a longer one for good and answers success, and
  // every one's takes the file `Foo` for `Foo.`.
  it("takes a path as long as the shell holds, and leaves a longer one and a name that ends in a dot where they are", async () => {
    const folder = fs.realpathSync.native(tempFolder("recycle"));
    const long = (length: number) => path.join(folder, "n".repeat(length - folder.length - 1));
    // Written as they are, which Windows does only past this prefix.
    const as = (file: string) => `\\\\?\\${file}`;
    const files = [long(259), long(260), path.join(folder, "Foo."), path.join(folder, "Foo")];
    for (const f of files) fs.writeFileSync(as(f), f);
    // Before the temp folder's own removal, which can't name `Foo.`.
    onTestFinished(() => fs.rmSync(as(files[2]!), { force: true }));
    const answers: Array<string> = [];
    for (const f of files.slice(0, 3)) answers.push(await recycleBin(f));
    const held = binned(files[0]!);
    onTestFinished(() => {
      for (const f of held === undefined ? [] : [held.data, held.info])
        fs.rmSync(f, { force: true });
    });
    expect(answers).toEqual(["trashed", "no_trash", "no_trash"]);
    expect(held !== undefined && fs.readFileSync(held.data, "utf8")).toBe(files[0]);
    for (const f of files.slice(1)) expect(fs.readFileSync(as(f), "utf8")).toBe(f);
  });

  it("fails when the shell moves nothing", async () => {
    const file = path.join(fs.realpathSync.native(tempFolder("recycle")), "Gone.mp4");
    // ERROR_FILE_NOT_FOUND, from the shell itself.
    await expect(recycleBin(file)).rejects.toThrow("SHFileOperation: 2");
  });
});
