import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { macosProblems, tooNew } from "./macos.ts";

/**
 * A 64-bit Mach-O program that needs macOS `major`.`minor`, or doesn't say:
 * hand-written, laid out as Apple's `mach-o/loader.h` says, with a command
 * before the one that names the version.
 */
const program = (major?: number, minor = 0) => {
  const b = Buffer.alloc(80);
  b.writeUInt32LE(0xfeedfacf, 0);
  b.writeUInt32LE(major === undefined ? 1 : 2, 16);
  b.writeUInt32LE(0x1b, 32); // LC_UUID
  b.writeUInt32LE(24, 36);
  b.writeUInt32LE(0x32, 56); // LC_BUILD_VERSION
  b.writeUInt32LE(24, 60);
  b.writeUInt32LE(1, 64);
  b.writeUInt32LE(((major ?? 0) << 16) | (minor << 8), 68);
  return b;
};

/** `programs` in one universal file, as Apple's `mach-o/fat.h` lays it out, with offsets of 32 or 64 bits. */
const universal = (bits: 32 | 64, ...programs: ReadonlyArray<Buffer>) => {
  const [magic, entry] = bits === 64 ? [0xcafebabf, 32] : [0xcafebabe, 20];
  const head = Buffer.alloc(8 + programs.length * entry);
  head.writeUInt32BE(magic, 0);
  head.writeUInt32BE(programs.length, 4);
  let at = head.length;
  for (const [i, p] of programs.entries()) {
    if (bits === 64) head.writeBigUInt64BE(BigInt(at), 8 + i * entry + 8);
    else head.writeUInt32BE(at, 8 + i * entry + 8);
    at += p.length;
  }
  return Buffer.concat([head, ...programs]);
};

/** An unpacked app whose Info.plist says `plist` and whose library is `library`. */
const app = (plist: string, library: Buffer) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gate-macos-test-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
  const write = (file: string, data: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), data);
  };
  write(
    "Contents/Info.plist",
    `<plist><dict><key>LSMinimumSystemVersion</key>\n<string>${plist}</string></dict></plist>`,
  );
  write("Contents/MacOS/App", program(13));
  write("Contents/Frameworks/lib.dylib", library);
  return folder;
};

it.each<[string, string, Buffer, ReadonlyArray<RegExp>]>([
  ["the promised macOS throughout", "13.0", program(13), []],
  ["a newer one in its Info.plist", "14.0", program(13), [/Info\.plist needs macOS 14\.0/]],
  ["a newer one in a library", "13.0", program(26), [/lib\.dylib needs macOS 26\.0/]],
  ["a newer minor one in a library", "13.0", program(13, 3), [/lib\.dylib needs macOS 13\.3/]],
  [
    "a newer one in half a universal library",
    "13.0",
    universal(32, program(13), program(15)),
    [/lib\.dylib needs macOS 15\.0/],
  ],
  [
    "a newer one in half a universal library with 64-bit offsets",
    "13.0",
    universal(64, program(13), program(15)),
    [/lib\.dylib needs macOS 15\.0/],
  ],
  ["a version one library doesn't state", "13.0", program(), [/lib\.dylib doesn't say/]],
])(
  "a Mac app that needs %s has a problem for each part older Macs can't run",
  (_, plist, library, said) => {
    const problems = tooNew(app(plist, library));
    expect(problems).toHaveLength(said.length);
    for (const [i, s] of said.entries()) expect(problems[i]).toMatch(s);
  },
);

it("a Mac package the gate can't open is a problem, never passed over", () => {
  const mac = (name: string, arch: string) => ({
    name,
    arch,
    os: "mac",
    file: `none-${arch}.${name}`,
    install: { by: "updater" },
  });
  const packages = [mac("dmg", "x64"), mac("dmg", "arm64"), mac("zip", "arm64")];
  expect(macosProblems(os.tmpdir(), packages)).toEqual([
    expect.stringMatching(/no x64 Mac package/),
    expect.stringMatching(/none-arm64\.zip can't be unpacked/),
  ]);
});
