import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  buildSources,
  decodeList,
  encodeList,
  isNewer,
  listSources,
  type Manifest,
  newestTwo,
  refuses,
} from "../src/manifest.ts";
import { generateKeys, sign, verify } from "../src/sign.ts";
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
  it("skips unknown tools, platforms, fields, builds missing what a download needs and refused patterns that are empty or don't compile", () => {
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

  it("keeps a version's source and a tool's licence, skipping either when it doesn't read, never the version or the tool", () => {
    const one = list(1).tools["yt-dlp"]?.versions[0];
    const source = { url: "https://example.test/yt-dlp-source.tar", sha256: sha, size: 3 };
    const raw = (src: unknown, licence: unknown) => ({
      ...list(1),
      tools: { "yt-dlp": { versions: [{ ...one, source: src }], licence } },
    });
    const decoded = (src: unknown, licence: unknown) =>
      decodeList(new TextEncoder().encode(JSON.stringify(raw(src, licence))));
    expect(decoded(source, "GPL-3.0-or-later")).toEqual({
      _tag: "ok",
      list: {
        ...list(1),
        tools: {
          "yt-dlp": { versions: [{ ...one, source }], licence: "GPL-3.0-or-later" },
        },
      },
    });
    for (const [src, licence] of [
      [{ ...source, sha256: "nope" }, 7],
      [{ ...source, url: "file:///etc/passwd" }, ""],
      [{ ...source, size: 0 }, "GPL-2.0-only; rm -rf"],
    ])
      expect(decoded(src, licence)).toEqual({ _tag: "ok", list: list(1) });
  });

  it("skips a tool or version whose name isn't one folder name", () => {
    const one = list(1).tools["yt-dlp"]?.versions[0];
    const raw = {
      ...list(1),
      tools: {
        "../evil": { versions: [one] },
        ".": { versions: [one] },
        "yt-dlp": { versions: [{ ...one, version: ".." }, { ...one, version: "a/b" }, one] },
      },
    };
    const d = decodeList(new TextEncoder().encode(JSON.stringify(raw)));
    expect(d).toEqual({ _tag: "ok", list: list(1) });
  });

  // The places where the core asks before it reports, beyond its own.
  it("reads the consent regions as two-letter capitals, once each, and skips what isn't one", () => {
    const decoded = (consentRegions: unknown) =>
      decodeList(new TextEncoder().encode(JSON.stringify({ ...list(1), consentRegions })));
    expect(decoded(["BR", "JP", "BR", "br", "BRA", 7, ""])).toEqual({
      _tag: "ok",
      list: { ...list(1), consentRegions: ["BR", "JP"] },
    });
    // Not an array, as an older list's missing field: none.
    expect(decoded("BR")).toEqual({ _tag: "ok", list: list(1) });
    const { consentRegions: _, ...older } = list(1);
    expect(decodeList(new TextEncoder().encode(JSON.stringify(older)))).toEqual({
      _tag: "ok",
      list: list(1),
    });
    const kept = decodeList(encodeList({ ...list(1), consentRegions: ["BR", "JP"] }));
    expect(kept).toMatchObject({ _tag: "ok", list: { consentRegions: ["BR", "JP"] } });
  });

  it("refuses a list without its envelope", () => {
    expect(decodeList(new TextEncoder().encode("{}"))._tag).toBe("bad");
    expect(decodeList(new TextEncoder().encode('{"format":1,"sequence":1}'))._tag).toBe("bad");
    expect(decodeList(new TextEncoder().encode("not json"))._tag).toBe("bad");
  });

  it("is newer only by a higher sequence that hasn't expired", () => {
    const now = Date.parse("2026-11-06T00:00:00Z");
    expect(isNewer(list(2), list(1), now)).toBe("newer");
    expect(isNewer(list(1), list(1), now)).toBe("same");
    expect(isNewer(list(1), list(2), now)).toBe("older");
    expect(isNewer(list(3, "2026-11-01T00:00:00Z"), list(2), now)).toBe("expired");
  });

  it("names its hosts, skipping any that isn't an http(s) folder; the next list is its file on each host, a build its own url then its file on each host, each address once; a list from before hosts names none", () => {
    const decoded = decodeList(
      new TextEncoder().encode(
        JSON.stringify({
          ...list(1),
          hosts: [
            "https://tools.example.test",
            "https://example.test/releases/download/tools",
            // The build's own folder: its address is tried once.
            "https://example.test",
            "ftp://example.test",
            "https://example.test/slash/",
            "https://example.test?q=1",
            "not a url",
            7,
          ],
        }),
      ),
    );
    if (decoded._tag !== "ok") throw new Error(decoded.why);
    expect(decoded.list.hosts).toEqual([
      "https://tools.example.test",
      "https://example.test/releases/download/tools",
      "https://example.test",
    ]);
    expect(listSources(decoded.list)).toEqual([
      "https://tools.example.test/manifest.json",
      "https://example.test/releases/download/tools/manifest.json",
      "https://example.test/manifest.json",
    ]);
    const build = decoded.list.tools["yt-dlp"]!.versions[0]!.platforms["linux-x64"]!;
    expect(buildSources(decoded.list, build)).toEqual([
      "https://example.test/yt-dlp.tar.br",
      "https://tools.example.test/yt-dlp.tar.br",
      "https://example.test/releases/download/tools/yt-dlp.tar.br",
    ]);
    // A list from before hosts has none: only each build's own url.
    const { hosts: _, ...older } = list(1);
    const old = decodeList(new TextEncoder().encode(JSON.stringify(older)));
    expect(old._tag === "ok" && old.list.hosts).toEqual([]);
  });

  it("names each built tool's new version, then the version the last list named after it, or its newest when it didn't name it, so a build back to an older version pulls the newer ones, and drops a tool no longer built", () => {
    const v = (version: string) => ({ version, platforms: {} });
    expect(
      newestTwo(
        {
          "yt-dlp": { versions: [v("3")] },
          ffmpeg: { versions: [v("7")] },
          aria2: { versions: [v("1")] },
          bgutils: { versions: [v("6")] },
        },
        {
          "yt-dlp": { versions: [v("2"), v("1")] },
          // 7 pulled: built back to 6, which the list named after it.
          bgutils: { versions: [v("7"), v("6"), v("5")] },
          // The same version built again keeps the one before it.
          ffmpeg: { versions: [v("7"), v("6")] },
          "gallery-dl": { versions: [v("1")] },
        },
      ),
    ).toEqual({
      "yt-dlp": { versions: [v("3"), v("2")] },
      ffmpeg: { versions: [v("7"), v("6")] },
      aria2: { versions: [v("1")] },
      bgutils: { versions: [v("6"), v("5")] },
    });
  });

  it("checks a signature over the exact bytes", () => {
    const keys = generateKeys();
    const bytes = encodeList(list(1));
    const sig = sign(bytes, keys.privateKey);
    expect(verify(bytes, sig, keys.publicKey)).toBe(true);
    const changed = Buffer.from(bytes);
    changed[10] = (changed[10] ?? 0) ^ 1;
    expect(verify(changed, sig, keys.publicKey)).toBe(false);
    expect(verify(bytes, sig, generateKeys().publicKey)).toBe(false);
    expect(verify(bytes, new TextEncoder().encode("garbage"), keys.publicKey)).toBe(false);
  });
});

describe("the sites it refuses", () => {
  it("refuses a link from its scheme, after an optional www., a path-scoped pattern only on its path", () => {
    // Patterns as yt-dlp's `unsupported.py` writes them.
    const refused = refuses([
      "refused\\.test",
      "artstation\\.com/learning/courses",
      "plus\\.rtl\\.de(?!/podcast/)",
      "(?:[\\w.]+\\.)?disneyplus\\.com",
    ]);
    for (const link of [
      "https://refused.test/d/abc",
      "http://www.refused.test/d/abc",
      "https://www.artstation.com/learning/courses/dqQ/a-course",
      "https://plus.rtl.de/video-tv/",
      "https://hsesn.apps.disneyplus.com/",
    ])
      expect([link, refused(link)]).toEqual([link, true]);
    for (const link of [
      "https://www.artstation.com/artwork/abc",
      "https://plus.rtl.de/podcast/abc",
      "https://store.refused.test/d/abc",
      "https://example.org/?next=https://refused.test/d/abc",
      "https://example.org/?next=https://www.artstation.com/learning/courses/x",
      "ftp://refused.test/d/abc",
    ])
      expect([link, refused(link)]).toEqual([link, false]);
    expect(refuses([])("https://refused.test/d/abc")).toBe(false);
  });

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
    expect(copy["yt-dlp"].version).toBe(pins["yt-dlp"].version);
    // 2026.11.23: KnownDRMIE's 46 patterns and its tests' 53 links.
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

  it("packs the same folder to the same bytes and unpacks it whole", async () => {
    const src = folder(false);
    const dest = await packTwiceAndUnpack(src);
    const data = path.join("_internal", "deep", "data.bin");
    expect(fs.readFileSync(path.join(dest, data))).toEqual(fs.readFileSync(path.join(src, data)));
    // Windows keeps only whether a file is read-only.
    expect(fs.statSync(path.join(dest, "tool")).mode & 0o777).toBe(
      process.platform === "win32" ? 0o666 : 0o755,
    );
  });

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

  // Bug: a stopped tool setup left its unpack writing into the folder the
  // next start deletes.
  it("stops when its signal aborts, writing nothing more", async () => {
    const out = tmp();
    await packTarBr(folder(false), path.join(out, "a.tar.br"));
    const dest = tmp();
    const stop = new AbortController();
    stop.abort();
    await expect(unpackTarBr(path.join(out, "a.tar.br"), dest, stop.signal)).rejects.toThrow(
      /abort/i,
    );
    expect(fs.readdirSync(dest)).toEqual([]);
  });

  it("rejects an archive it can't read, without crashing", async () => {
    const dest = tmp();
    await expect(unpackTarBr(path.join(dest, "missing.tar.br"), dest)).rejects.toThrow(/ENOENT/);
    const garbage = path.join(tmp(), "garbage.tar.br");
    fs.writeFileSync(garbage, "not brotli at all");
    await expect(unpackTarBr(garbage, dest)).rejects.toThrow(/Decompression failed/);
  });

  it.runIf(posixLinks)("refuses to pack a link the reader would refuse", async () => {
    const src = tmp();
    fs.symlinkSync("/etc/passwd", path.join(src, "abs"));
    await expect(packTarBr(src, path.join(tmp(), "x.tar.br"))).rejects.toThrow(/link/);
  });

  it.runIf(posixLinks)("refuses every link in a Windows package, a safe one included", async () => {
    const src = folder(true);
    await expect(packTarBr(src, path.join(tmp(), "w.tar.br"), "quick", false)).rejects.toThrow(
      /refused link/,
    );
  });
});
