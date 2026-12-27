import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { scriptsOf } from "../packages/shell/package/install.ts";
import { PACKAGES } from "../packages/shell/package/packages.ts";
import {
  feedFiles,
  flatpakOrder,
  feedProblems,
  feedRelease,
  mergeSums,
  oldArroxyProblems,
  publishProblems,
  SESSION_MODULE,
  shipped,
  stageGate,
  sums as sumsStep,
  sumsText,
  writeSumsParts,
} from "./release-build.ts";
import type { Asset, ReleaseHost } from "./release-host.ts";

// Hand-written build output folders, one per OS's build, modeled on what
// electron-builder 26 leaves beside the packages: its debug files, the
// unpacked app, on Windows the command's launcher build.ts writes there,
// and blockmaps only for the targets it writes them for (none on Linux,
// none for the Windows portable).
const outputs = [
  {
    os: "win",
    output: [
      "Arroxy-win-x64-Portable.exe",
      "Arroxy-win-x64-Setup.exe",
      "Arroxy-win-x64-Setup.exe.blockmap",
      "arroxy.exe",
      "builder-debug.yml",
      "builder-effective-config.yaml",
      "latest.yml",
      "win-unpacked",
    ],
    onRelease: [
      "Arroxy-win-x64-Portable.exe",
      "Arroxy-win-x64-Setup.exe",
      "Arroxy-win-x64-Setup.exe.blockmap",
      "latest.yml",
    ],
  },
  {
    os: "linux",
    output: [
      "Arroxy-linux-x64.AppImage",
      "Arroxy-linux-x64.flatpak",
      "Arroxy-linux-x64.tar.gz",
      "builder-debug.yml",
      "latest-linux.yml",
      "linux-unpacked",
    ],
    onRelease: [
      "Arroxy-linux-x64.AppImage",
      "Arroxy-linux-x64.flatpak",
      "Arroxy-linux-x64.tar.gz",
      "latest-linux.yml",
    ],
  },
  // One build of both architectures (build.ts --arch x64,arm64), one feed.
  {
    os: "mac",
    output: [
      ...["x64", "arm64"].flatMap((arch) => [
        `Arroxy-mac-${arch}.dmg`,
        `Arroxy-mac-${arch}.dmg.blockmap`,
        `Arroxy-mac-${arch}.zip`,
        `Arroxy-mac-${arch}.zip.blockmap`,
      ]),
      "builder-debug.yml",
      "latest-mac.yml",
      "mac",
      "mac-arm64",
    ],
    onRelease: [
      ...["x64", "arm64"].flatMap((arch) => [
        `Arroxy-mac-${arch}.dmg`,
        `Arroxy-mac-${arch}.dmg.blockmap`,
        `Arroxy-mac-${arch}.zip`,
        `Arroxy-mac-${arch}.zip.blockmap`,
      ]),
      "latest-mac.yml",
    ],
  },
];

describe("the release build", () => {
  it.each(outputs)(
    "puts each $os package, its blockmap where the packager wrote one, and the feed file on the release, and nothing else the build left",
    ({ os, output, onRelease }) => {
      expect(
        shipped(
          PACKAGES.filter((p) => p.os === os),
          output,
        ).toSorted(),
      ).toEqual(onRelease.toSorted());
    },
  );

  it("puts beside the journey bundle and the package table each package's install, node, uninstall and left scripts, in its OS's shell, every one listed in the gate's sums", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy draft "));
    onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
    const journey = path.join(folder, "bundle.mjs");
    fs.writeFileSync(journey, "// a journey bundle\n");
    const draft = path.join(folder, "draft");
    fs.mkdirSync(draft);

    const gate = sumsText(await stageGate(draft, journey));

    // The updater's zip, which no one installs by hand, has none.
    const scripts = PACKAGES.filter((p) => p.install.by !== "updater").flatMap((p) =>
      (["install", "node", "uninstall", "left"] as const).map((w) => ({
        name: `${p.file}.${w}.${p.os === "win" ? "ps1" : "sh"}`,
        text: scriptsOf(p)![w].text,
      })),
    );
    const onDraft = fs.readdirSync(draft);
    expect(onDraft.toSorted()).toEqual(
      ["journey.mjs", "packages.json", ...scripts.map((s) => s.name)].toSorted(),
    );
    const read = (name: string) => fs.readFileSync(path.join(draft, name), "utf8");
    expect(read("journey.mjs")).toBe("// a journey bundle\n");
    expect(Object.fromEntries(scripts.map((s) => [s.name, read(s.name)]))).toEqual(
      Object.fromEntries(scripts.map((s) => [s.name, s.text])),
    );
    expect(gate).toBe(
      sumsText(
        onDraft.map((name) => ({
          name,
          sha256: crypto
            .createHash("sha256")
            .update(fs.readFileSync(path.join(draft, name)))
            .digest("hex"),
        })),
      ),
    );
  });

  // Bug: a macOS or Windows build has no file for the gate alone, so its gate
  // part listed nothing and was a file of no bytes, which GitHub refuses
  // ("422 Validation Failed"), failing the build's upload.
  it.each([
    ["a macOS build, whose gate part lists nothing", "mac", false],
    ["a Linux build, whose gate part lists its journey", "linux", true],
  ])("writes one OS's sums parts, leaving out a part that lists nothing: %s", (_, os_, gated) => {
    const draft = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-parts-"));
    onTestFinished(() => fs.rmSync(draft, { recursive: true, force: true }));
    const pkg = { name: `Arroxy-${os_}.pkg`, sha256: "a".repeat(64) };
    const journey = { name: "journey.mjs", sha256: "b".repeat(64) };
    writeSumsParts(draft, os_, [pkg], gated ? [journey] : []);
    const parts = {
      [`SHA256SUMS.${os_}`]: sumsText([pkg]),
      ...(gated ? { [`SHA256SUMS-gate.${os_}`]: sumsText([journey]) } : {}),
    };
    expect(
      Object.fromEntries(
        fs.readdirSync(draft).map((n) => [n, fs.readFileSync(path.join(draft, n), "utf8")]),
      ),
    ).toEqual(parts);
  });

  it("merges a GitHub draft's sums once every build is on it, leaving neither the per-OS parts nor the Windows build's native module, and finds nothing to do when run again", async () => {
    // One draft in memory, holding what the session job and each build's
    // upload leave there (release.yml).
    const files = new Map<string, Uint8Array>();
    let next = 1;
    const ids = new Map<string, number>();
    const put = (name: string, text: string | Uint8Array) => {
      files.set(name, typeof text === "string" ? new TextEncoder().encode(text) : text);
      ids.set(name, next++);
    };
    const host: ReleaseHost = {
      github: true,
      draft: () => Promise.reject(new Error("unused")),
      byTag: () => Promise.reject(new Error("unused")),
      tagExists: () => Promise.reject(new Error("unused")),
      assets: async () =>
        [...files].map(([name, bytes]): Asset => ({
          id: ids.get(name) ?? 0,
          name,
          size: bytes.length,
        })),
      upload: async (_release, name, file) => put(name, fs.readFileSync(file)),
      read: async (_release, asset) => files.get(asset.name) ?? new Uint8Array(),
      remove: async (_release, asset) => void files.delete(asset.name),
      drop: () => Promise.reject(new Error("unused")),
    };
    const sum = (name: string) =>
      sumsText([{ name, sha256: crypto.createHash("sha256").update(name).digest("hex") }]);
    put(SESSION_MODULE, "MZ");
    for (const [os, file] of [
      ["win", "Arroxy-win-x64-Setup.exe"],
      ["mac", "Arroxy-mac-arm64.dmg"],
      ["linux", "Arroxy-linux-x64.AppImage"],
    ] as const) {
      put(file, file);
      put(`SHA256SUMS.${os}`, sum(file));
      // Only Linux has a gate part: a build writes none on macOS or Windows.
      if (os === "linux") put(`SHA256SUMS-gate.${os}`, sum("journey.mjs"));
    }
    put("journey.mjs", "journey.mjs");
    const left = [
      "Arroxy-linux-x64.AppImage",
      "Arroxy-mac-arm64.dmg",
      "Arroxy-win-x64-Setup.exe",
      "SHA256SUMS",
      "SHA256SUMS-gate",
      "journey.mjs",
    ];

    await sumsStep(host, 1);
    expect([...files.keys()].toSorted()).toEqual(left);
    expect(new TextDecoder().decode(files.get("SHA256SUMS"))).toBe(
      mergeSums(
        ["Arroxy-linux-x64.AppImage", "Arroxy-mac-arm64.dmg", "Arroxy-win-x64-Setup.exe"].map(sum),
      ),
    );
    expect(new TextDecoder().decode(files.get("SHA256SUMS-gate"))).toBe(sum("journey.mjs"));

    const merged = new Map(files);
    await sumsStep(host, 1);
    expect(files).toEqual(merged);
  });

  describe("before Publish", () => {
    const hash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
    const [exe, yml] = [hash("exe"), hash("yml")];
    const sums = sumsText([
      { name: "Arroxy-win-x64-Setup.exe", sha256: exe },
      { name: "latest.yml", sha256: yml },
    ]);
    const tested = [
      { id: 1, name: "Arroxy-win-x64-Setup.exe", size: 3, sha256: exe },
      { id: 2, name: "latest.yml", size: 3, sha256: yml },
      { id: 3, name: "SHA256SUMS", size: sums.length, sha256: hash(sums) },
    ];

    it.each([
      {
        change: "a file the gate didn't test",
        assets: [...tested, { id: 4, name: "journey.mjs", size: 1, sha256: hash("j") }],
        problem: "journey.mjs isn't a file the gate tested: delete it",
      },
      {
        change: "a package changed since",
        assets: tested.map((a) => (a.id === 1 ? { ...a, sha256: hash("other") } : a)),
        problem: "Arroxy-win-x64-Setup.exe isn't the file the gate tested",
      },
      {
        change: "the sums changed since",
        assets: tested.map((a) => (a.id === 3 ? { ...a, sha256: hash("other") } : a)),
        problem: "SHA256SUMS isn't the file the gate tested",
      },
      {
        change: "a file missing",
        assets: tested.filter((a) => a.id !== 2),
        problem: "latest.yml is missing",
      },
      {
        change: "a file the host keeps no digest of",
        assets: tested.map((a) => (a.id === 1 ? { id: a.id, name: a.name, size: a.size } : a)),
        problem: "Arroxy-win-x64-Setup.exe has no digest on the draft",
      },
    ])("refuses a draft with $change", ({ assets, problem }) => {
      expect(publishProblems(assets, sums, hash(sums))).toEqual([problem]);
    });
  });
  it("the update feed takes a full release, never a pre-release, and an older one than it holds only by hand", () => {
    const release = {
      id: 9,
      tag: "v1.3.1",
      draft: false,
      prerelease: false,
      commit: "0".repeat(40),
      immutable: true,
    };
    const takes = (held: string, byHand: boolean, r = release) =>
      feedRelease(r.tag, r, held, byHand);
    const pre = { ...release, prerelease: true };
    expect(() => takes("1.3.0", false, pre)).toThrow("v1.3.1 is a pre-release");
    expect(() => takes("1.3.0", true, pre)).toThrow("v1.3.1 is a pre-release");
    expect(() => takes("1.10.0", false)).toThrow("the feed holds 1.10.0, newer than 1.3.1");
    expect(() => takes("1.10.0", true)).not.toThrow();
    expect(() => takes("1.3.0", false)).not.toThrow();
    // A run that failed half-way runs again.
    expect(() => takes("1.3.1", false)).not.toThrow();
  });

  it("never puts either Flatpak tar at the feed's root", () => {
    expect(
      feedFiles([
        "Arroxy-linux-x64.flatpak",
        "Arroxy-flatpak-repo.tar",
        "Arroxy-flatpak-redirect.tar",
        "latest-linux.yml",
      ]),
    ).toEqual(["Arroxy-linux-x64.flatpak", "latest-linux.yml"]);
  });
  it("fills the Flatpak repo with its objects and refs before the summary and index that name them, the index after the summaries it names, its descriptors last, and leaves OSTree's own working files behind", () => {
    // Hand-written, modeled on the repo `flatpak build-export` and
    // `flatpak build-update-repo` (flatpak 1.16) write: the index
    // (`summary.idx`) names the per-arch summaries under `summaries/`.
    const objects = ["repo/objects/0a/1b.commit", "repo/objects/ff/ee.filez"];
    const refs = ["repo/refs/heads/app/io.github.antonio_orionus.Arroxy/x86_64/master"];
    const summaries = ["repo/summaries/aa.gz", "repo/summaries/aa.sig"];
    const index = ["repo/summary", "repo/summary.idx", "repo/summary.idx.sig", "repo/summary.sig"];
    const descriptors = ["arroxy.flatpakrepo", "io.github.antonio_orionus.Arroxy.flatpakref"];
    const config = ["repo/config"];
    const working = ["repo/.lock", "repo/tmp/cache/x", "repo/state/y"];
    const order = flatpakOrder(
      [
        ...descriptors,
        ...index,
        ...summaries,
        ...config,
        ...refs,
        ...objects,
        ...working,
      ].toReversed(),
    );
    const at = (names: ReadonlyArray<string>) => names.map((n) => order.indexOf(n));
    expect(order.toSorted()).toEqual(
      [...objects, ...refs, ...config, ...summaries, ...index, ...descriptors].toSorted(),
    );
    expect(Math.max(...at(objects))).toBeLessThan(Math.min(...at(refs)));
    expect(Math.max(...at(refs))).toBeLessThan(Math.min(...at([...config, ...summaries])));
    expect(Math.max(...at(summaries))).toBeLessThan(Math.min(...at(index)));
    expect(Math.max(...at(index))).toBeLessThan(Math.min(...at(descriptors)));
  });
  it("refuses a feed file naming anything but a file beside it on the feed, so updates never depend on the release's host", () => {
    // Hand-written on electron-builder 26's latest.yml for an NSIS build.
    const feed = (url: string, at: string) =>
      `version: 1.2.0\nfiles:\n  - url: ${url}\n    sha512: AAAA\n    size: 3\npath: ${at}\nsha512: AAAA\nreleaseDate: '2026-11-18T07:00:00.000Z'\n`;
    const files = new Set(["Arroxy-win-x64-Setup.exe", "latest.yml"]);
    const exe = "Arroxy-win-x64-Setup.exe";
    expect(feedProblems(new Map([["latest.yml", feed(exe, exe)]]), files)).toEqual([]);
    const away = `https://github.com/o/r/releases/download/v1.2.0/${exe}`;
    expect(feedProblems(new Map([["latest.yml", feed(away, exe)]]), files)).toEqual([
      `latest.yml names ${away}, which isn't a file beside it on the feed`,
    ]);
    expect(feedProblems(new Map([["latest.yml", feed(exe, "Arroxy-Setup.exe")]]), files)).toEqual([
      "latest.yml names Arroxy-Setup.exe, which isn't a file beside it on the feed",
    ]);
  });
});

describe("what old Arroxy needs of a release's feed", () => {
  // Hand-written on electron-builder 26's latest.yml for an NSIS build.
  const exe = "Arroxy-win-x64-Setup.exe";
  const feed = (version: string, sha512 = "AAAA", size = 3) =>
    `version: ${version}\nfiles:\n  - url: ${exe}\n    sha512: ${sha512}\n    size: ${size}\npath: ${exe}\nsha512: ${sha512}\nreleaseDate: '2026-11-18T07:00:00.000Z'\n`;
  const bytes = (name: string) =>
    name === exe || name === "second.zip" ? { size: 3, sha512: "AAAA" } : undefined;
  const ALL = ["latest.yml", "latest-linux.yml", "latest-mac.yml"];
  const problems = (text: string, version = "1.0.0", only: ReadonlyArray<string> = ALL) =>
    oldArroxyProblems(new Map(only.map((n) => [n, text])), version, bytes);
  // What latest.yml alone is told, the others being the same text.
  const first = (text: string) => problems(text).filter((p) => p.startsWith("latest.yml"));

  it("names a feed that gives another version, a SHA-512 or a size that isn't its file's, a file the release lacks, or a field it gives none of, whatever order the fields come in and whichever entry is wrong", () => {
    expect(first(feed("1.0.1"))).toEqual(["latest.yml says version 1.0.1, not 1.0.0"]);
    expect(first(feed("1.0.0", "BBBB"))).toEqual([
      `latest.yml gives ${exe} another SHA-512 than its bytes have`,
    ]);
    expect(first(feed("1.0.0", "AAAA", 9))).toEqual([`latest.yml gives ${exe} the size 9, not 3`]);
    expect(first(feed("1.0.0").replaceAll(exe, "gone.exe"))).toEqual([
      "latest.yml names gone.exe, which the release doesn't hold",
    ]);
    const reordered = `version: 1.0.0\nfiles:\n  - url: ${exe}\n    size: 3\n    sha512: AAAA\n  - url: second.zip\n    size: 3\n    sha512: ZZZZ\n`;
    expect(first(reordered)).toEqual([
      "latest.yml gives second.zip another SHA-512 than its bytes have",
    ]);
    expect(first(`version: 1.0.0\nfiles:\n  - url: ${exe}\n    sha512: AAAA\n`)).toEqual([
      `latest.yml gives ${exe} no size`,
    ]);
  });
});
