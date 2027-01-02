import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { decodeList, encodeList, forCore, type Manifest, refuses } from "../src/manifest.ts";
import { packEntries, packTarBr, unpackTarBr } from "../src/tar.ts";

// Each test's folders, deleted after the file.  Not @arroxy/dev/temp, which
// depends on this package.
const made: Array<string> = [];
const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-manifest-"));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
// Links exist only in Linux's and macOS's tools packages: Windows' hold
// none, the reader refuses every link there, and Windows keeps a link's
// target with its own separators, which the packer refuses.
const posixLinks = process.platform !== "win32";
const sha = "a".repeat(64);

const list = (sequence: number, expires = "2099-01-01T00:00:00Z"): Manifest => ({
  format: 1,
  sequence,
  expires,
  hosts: [],
  consentRegions: [],
  extensionStores: [],
  tools: {
    "yt-dlp": {
      versions: [
        {
          version: "2026.10.26",
          platforms: {
            "linux-x64": {
              url: "https://example.test/yt-dlp.tar.br",
              sha256: sha,
              size: 10,
              files: { "yt-dlp": "yt-dlp_linux" },
            },
          },
        },
      ],
    },
  },
  refused: [],
  orders: {},
});

describe("the list", () => {
  // A core's versions of yt-dlp, from a list of `versions` and `gated`.
  const seenBy = (core: string, versions: ReadonlyArray<string>, gated: ReadonlyArray<object>) => {
    const l = list(1);
    const v = l.tools["yt-dlp"]!.versions[0]!;
    const tool = {
      versions: versions.map((version) => ({ ...v, version })),
      gated: gated.map((g) => ({ ...v, ...g })) as never,
    };
    const decoded = decodeList(encodeList({ ...l, tools: { "yt-dlp": tool } }));
    if (decoded._tag === "bad") throw new Error(decoded.why);
    return forCore(decoded.list, core).tools["yt-dlp"]?.versions.map((x) => x.version);
  };
  it("gives a core the gated versions it meets every condition of, and none with a condition it doesn't know", () => {
    const gated = [
      { version: "6", if: { core: "1.0.1", channel: "nightly" } },
      { version: "5", if: { core: "1.10.0" } },
      { version: "4", if: { core: "1.0.1" } },
      { version: "3", if: {} },
      { version: "2", if: { core: "soon" } },
      { version: "1", if: { core: "1.0.1" }, after: 0 },
    ];
    const seen = (core: string) => seenBy(core, ["0"], gated);
    for (const core of ["1.0.0", "1.0.1-rc.1", "0.0.0-next", "dev"])
      expect(seen(core), core).toEqual(["0"]);
    for (const core of ["1.0.1", "1.1.0-rc.1", "1.9.0"])
      expect(seen(core), core).toEqual(["4", "0"]);
    expect(seen("2.0.0")).toEqual(["5", "4", "0"]);
  });
  it("skips a model it can't use whole, and never the list for it", () => {
    const name = `en.${sha.slice(0, 8)}.gz`;
    const good = {
      does: "speech",
      name: "tinyasr",
      by: "Someone",
      licence: "Apache-2.0",
      marks: { en: { mark: "good", wrong: 8 }, xx: { mark: "splendid" } },
      needs: { hear: { en: { pack: name } } },
      files: { [name]: { sha256: sha, size: 10 } },
    };
    const models = {
      good,
      // A file under a name that another version could have too, one that
      // leaves the folder, and one `needs` names that isn't listed.
      unnamed: { ...good, files: { "en.gz": { sha256: sha, size: 10 } }, needs: {} },
      outside: { ...good, files: { [`../${name}`]: { sha256: sha, size: 10 } }, needs: {} },
      lacking: { ...good, files: {} },
      newer: { ...good, does: "voices" },
    };
    const decoded = decodeList(encodeList({ ...list(1), models } as never));
    if (decoded._tag === "bad") throw new Error(decoded.why);
    expect(decoded.list.models).toEqual({ good: { ...good, marks: { en: good.marks.en } } });
    expect(Object.keys(decoded.list.tools)).toEqual(["yt-dlp"]);
  });
  it("puts a gated version below the one it comes after, and before every version once that one is gone", () => {
    const gated = [{ version: "2", if: { core: "1.0.1" }, after: "3" }];
    expect(seenBy("1.0.1", ["3", "1"], gated)).toEqual(["3", "2", "1"]);
    expect(seenBy("1.0.1", ["1"], gated)).toEqual(["2", "1"]);
    expect(seenBy("1.0.0", ["3", "1"], gated)).toEqual(["3", "1"]);
  });
  it("names a tool with gated versions alone to the cores that meet them, and to no other", () => {
    const gated = [{ version: "2", if: { core: "1.0.1" } }];
    expect(seenBy("1.0.1", [], gated)).toEqual(["2"]);
    expect(seenBy("1.0.0", [], gated)).toBeUndefined();
  });

  it("skips unknown tools, platforms, fields, stores, builds missing what a download needs and refused patterns that are empty or don't compile", () => {
    const raw = {
      format: 1,
      sequence: 7,
      expires: "2099-01-01T00:00:00Z",
      later: "a field from a newer list",
      tools: {
        ffmpeg: {
          versions: [
            {
              version: "8.0",
              platforms: {
                "linux-x64": {
                  url: "https://example.test/f.tar.br",
                  sha256: sha,
                  size: 5,
                  files: { ffmpeg: "bin/ffmpeg", ffprobe: "bin/ffprobe" },
                  env: { LD_LIBRARY_PATH: "${dir}/lib" },
                  extra: true,
                },
                "haiku-x64": {
                  url: "https://example.test/h",
                  sha256: sha,
                  size: 1,
                  files: { a: "a" },
                },
                "win32-x64": {
                  url: "https://example.test/w",
                  sha256: "nope",
                  size: 1,
                  files: { a: "a" },
                },
                "darwin-arm64": {
                  url: "https://example.test/d",
                  sha256: sha,
                  size: 1,
                  files: { a: "../a" },
                },
              },
            },
          ],
        },
        mystery: "not a tool",
      },
      extensionStores: ["opera", "edge", 7, "firefox", "https://store.test"],
      refused: ["refused\\.test", 7, "", "broken\\.(?:test", "artstation\\.com/learning/courses"],
    };
    const d = decodeList(new TextEncoder().encode(JSON.stringify(raw)));
    expect(d).toEqual({
      _tag: "ok",
      list: {
        format: 1,
        sequence: 7,
        expires: "2099-01-01T00:00:00Z",
        hosts: [],
        consentRegions: [],
        extensionStores: ["firefox", "edge"],
        tools: {
          ffmpeg: {
            versions: [
              {
                version: "8.0",
                platforms: {
                  "linux-x64": {
                    url: "https://example.test/f.tar.br",
                    sha256: sha,
                    size: 5,
                    files: { ffmpeg: "bin/ffmpeg", ffprobe: "bin/ffprobe" },
                    env: { LD_LIBRARY_PATH: "${dir}/lib" },
                  },
                },
              },
            ],
          },
        },
        refused: ["refused\\.test", "artstation\\.com/learning/courses"],
        orders: {},
      },
    });
    // The orders a list carries are kept as written, an object whatever it
    // holds, since the core reads the entries one by one; any other value
    // leaves the list with none.
    const orders = { x: { item: { anonymous: ["new-downloader"], mystery: 1 } }, "": 7 };
    expect(decodeList(new TextEncoder().encode(JSON.stringify({ ...list(1), orders })))).toEqual({
      _tag: "ok",
      list: { ...list(1), orders },
    });
    for (const bad of [[], "x", 7, null])
      expect(
        decodeList(new TextEncoder().encode(JSON.stringify({ ...list(1), orders: bad }))),
      ).toEqual({ _tag: "ok", list: list(1) });
    // An older list, made before sites were refused, refuses none.
    const { refused: _, ...older } = list(1);
    expect(decodeList(new TextEncoder().encode(JSON.stringify(older)))).toEqual({
      _tag: "ok",
      list: list(1),
    });
  });

  it("refuses a list without its envelope", () => {
    expect(decodeList(new TextEncoder().encode("{}"))._tag).toBe("bad");
    expect(decodeList(new TextEncoder().encode('{"format":1,"sequence":1}'))._tag).toBe("bad");
    expect(decodeList(new TextEncoder().encode("not json"))._tag).toBe("bad");
  });
});

describe("the sites it refuses", () => {
  it("copies yt-dlp's DRM list from the version Arroxy pins, each of its example links refused", () => {
    const tools = path.join(import.meta.dirname, "..", "..", "..", "scripts", "tools");
    const read = (f: string) => JSON.parse(fs.readFileSync(path.join(tools, f), "utf8"));
    const copy = read("refused.json") as {
      readonly "yt-dlp": {
        readonly version: string;
        readonly patterns: ReadonlyArray<string>;
        readonly examples: ReadonlyArray<string>;
      };
    };
    const pins = read("pins.json") as { readonly "yt-dlp": { readonly version: string } };
    // Upstream's, without the `-2` of a changed build of Arroxy's own.
    expect(copy["yt-dlp"].version).toBe(pins["yt-dlp"].version.replace(/-\d+$/, ""));
    // 2026.12.12: KnownDRMIE's 46 patterns and its tests' 53 links.
    expect([copy["yt-dlp"].patterns.length, copy["yt-dlp"].examples.length]).toEqual([46, 53]);
    const refused = refuses(copy["yt-dlp"].patterns);
    expect(copy["yt-dlp"].examples.filter((l) => !refused(l))).toEqual([]);
    for (const link of [
      "https://www.youtube.com/watch?v=aaaaaaaaaaa",
      "https://www.artstation.com/artwork/abc",
      "https://plus.rtl.de/podcast/abc",
    ])
      expect([link, refused(link)]).toEqual([link, false]);
  });
});

describe("the archive", () => {
  // Links as Linux's tools packages hold them, which Windows' never do.
  const folder = (links: boolean) => {
    const src = tmp();
    fs.mkdirSync(path.join(src, "_internal", "deep"), { recursive: true });
    fs.writeFileSync(path.join(src, "tool"), "#!/bin/sh\n", { mode: 0o755 });
    fs.writeFileSync(path.join(src, "_internal", "deep", "data.bin"), crypto.randomBytes(70_000));
    fs.writeFileSync(path.join(src, `${"n".repeat(90)}.txt`), "x");
    fs.mkdirSync(path.join(src, "d".repeat(80)));
    fs.writeFileSync(path.join(src, "d".repeat(80), `${"f".repeat(60)}.so.1`), "lib");
    if (links) {
      fs.symlinkSync(`${"f".repeat(60)}.so.1`, path.join(src, "d".repeat(80), "lib.so"));
      fs.symlinkSync("../tool", path.join(src, "_internal", "tool"));
    }
    return src;
  };
  const packTwiceAndUnpack = async (src: string) => {
    const out = tmp();
    await packTarBr(src, path.join(out, "a.tar.br"));
    fs.utimesSync(path.join(src, "tool"), 1, 1);
    await packTarBr(src, path.join(out, "b.tar.br"));
    expect(fs.readFileSync(path.join(out, "a.tar.br"))).toEqual(
      fs.readFileSync(path.join(out, "b.tar.br")),
    );
    const dest = tmp();
    await unpackTarBr(path.join(out, "a.tar.br"), dest);
    return dest;
  };

  it.runIf(posixLinks)("packs links as links and unpacks them", async () => {
    const dest = await packTwiceAndUnpack(folder(true));
    expect(fs.readlinkSync(path.join(dest, "d".repeat(80), "lib.so"))).toBe(
      `${"f".repeat(60)}.so.1`,
    );
    expect(fs.readFileSync(path.join(dest, "d".repeat(80), "lib.so"), "utf8")).toBe("lib");
    expect(fs.readFileSync(path.join(dest, "_internal", "tool"), "utf8")).toBe("#!/bin/sh\n");
  });

  it.each([
    [
      "an absolute path",
      [{ path: "/tmp/evil", kind: "file", executable: false, from: new Uint8Array(1) }],
      /refused path/,
    ],
    [
      "a .. step",
      [{ path: "a/../../evil", kind: "file", executable: false, from: new Uint8Array(1) }],
      /refused path/,
    ],
    ["a link pointing out", [{ path: "out", kind: "symlink", target: "../.." }], /refused link/],
    ["an absolute link", [{ path: "out", kind: "symlink", target: "/etc" }], /refused link/],
    [
      "a write through links that lead out",
      [
        { path: "a", kind: "dir" },
        { path: "a/b", kind: "dir" },
        { path: "a/b/escaped", kind: "dir" },
        { path: "a/b/s", kind: "symlink", target: "../.." },
        { path: "a/b/t", kind: "symlink", target: "s/.." },
        { path: "a/b/t/escaped/f", kind: "file", executable: false, from: new Uint8Array(1) },
      ],
      /refused link/,
    ],
    [
      "a write through a link that stays inside",
      [
        { path: "d", kind: "dir" },
        { path: "l", kind: "symlink", target: "d" },
        { path: "l/f", kind: "file", executable: false, from: new Uint8Array(1) },
      ],
      posixLinks ? /isn't a folder/ : /refused link/,
    ],
    ["a link to its own folder", [{ path: "up", kind: "symlink", target: "." }], /refused link/],
    [
      "a link that climbs after descending",
      [{ path: "t", kind: "symlink", target: "s/.." }],
      /refused link/,
    ],
    [
      "a file written twice",
      [
        { path: "same", kind: "file", executable: false, from: new Uint8Array(1) },
        { path: "same", kind: "file", executable: false, from: new Uint8Array(1) },
      ],
      // Never written over.
      /EEXIST/,
    ],
  ] as const)("refuses %s", async (_, entries, error) => {
    const out = tmp();
    const archive = path.join(out, "bad.tar.br");
    await packEntries(entries, archive);
    const dest = path.join(tmp(), "dest");
    fs.mkdirSync(dest);
    await expect(unpackTarBr(archive, dest)).rejects.toThrow(error);
    expect(fs.readdirSync(path.dirname(dest))).toEqual(["dest"]);
  });

  it.runIf(!posixLinks)("refuses every link on Windows, a safe one included", async () => {
    const archive = path.join(tmp(), "link.tar.br");
    await packEntries(
      [
        { path: "f.so.1", kind: "file", executable: false, from: new Uint8Array(1) },
        { path: "lib.so", kind: "symlink", target: "f.so.1" },
      ],
      archive,
    );
    const dest = path.join(tmp(), "dest");
    fs.mkdirSync(dest);
    await expect(unpackTarBr(archive, dest)).rejects.toThrow(/refused link: lib.so -> f.so.1/);
  });
});
