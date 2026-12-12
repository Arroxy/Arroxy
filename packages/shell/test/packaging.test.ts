// What the packages must hold, whatever the packager's defaults do.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os_ from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import type { Configuration } from "electron-builder";
import { feedOf } from "@arroxy/core/update";
import { expect, it } from "vitest";
import { FLATPAK_COMMAND } from "@arroxy/os/installKind";
import { configuration } from "../package/config.ts";
import { stageFlatpak } from "../package/flatpak.ts";
import { type Os, packagesOf } from "../package/packages.ts";
import { notarize, notaryOptions, releaseRefusal, withReleaseSigning } from "../package/signing.ts";
import { APP_ID, APP_NAME } from "../src/identity.ts";

const buildScript = path.join(import.meta.dirname, "..", "package", "build.ts");

// The configuration of the build of `os` in `arches`, as build.ts makes it.
const config = (os: Os, arches: ReadonlyArray<string>) =>
  configuration(
    "/app",
    "/out",
    "https://feed.test/",
    undefined,
    arches.flatMap((a) => packagesOf(os, a)),
    "/tools",
  );

// The packager's options of its own for each target that has them; an
// archive (zip) has none.
const ownOptions: { readonly [target: string]: keyof Configuration } = {
  nsis: "nsis",
  portable: "portable",
  dmg: "dmg",
  AppImage: "appImage",
};

// The files the build of `os` in `arches` makes, each named as the packager
// names it: the target's own `artifactName`, else its OS's, else the
// configuration's (electron-builder 26.18.0,
// `PlatformPackager.artifactPatternConfig`, which `ArchiveTarget` gives the
// options `config[<target>]`, none for a zip), with `${arch}`
// as each architecture's name, as `config.ts` uses it only where the packager names it so.
// The packager's `dir`, the unpacked app, is no file: the files are those
// of the packages build.ts makes from it (`madeFrom`).
const filesOf = (os: Os, ...arches: ReadonlyArray<string>) => {
  const c = config(os, arches);
  const named = (key: keyof Configuration | undefined) =>
    key === undefined
      ? undefined
      : (c[key] as { artifactName?: string } | null | undefined)?.artifactName;
  const targets = (c[os]?.target ?? []) as ReadonlyArray<{
    readonly target: string;
    readonly arch: ReadonlyArray<string>;
  }>;
  return targets
    .flatMap(({ target, arch }) =>
      arch.map((a) =>
        target === "dir"
          ? packagesOf(os, a)
              .filter((p) => p.madeFrom === "unpacked")
              .map((p) => p.file)
          : [(named(ownOptions[target]) ?? named(os) ?? c.artifactName)?.replaceAll("${arch}", a)],
      ),
    )
    .flat();
};

it("registers the app's id for the installer, and names the Linux binary other than the command so an installer never links the GUI binary as `arroxy`", () => {
  const c = config("linux", ["x64"]);
  expect(c.appId).toBe("com.arroxy.app");
  expect(c.linux?.executableName).not.toBe("arroxy");
});

it("each OS's build makes the files a release lists for it, named the same in every release, and one build makes both of macOS's architectures", () => {
  expect({
    "win x64": filesOf("win", "x64"),
    "mac x64": filesOf("mac", "x64"),
    "mac arm64": filesOf("mac", "arm64"),
    "linux x64": filesOf("linux", "x64"),
  }).toEqual({
    // The names on the releases so far, which links to the newest one
    // follow.
    "win x64": ["Arroxy-win-x64-Setup.exe", "Arroxy-win-x64-Portable.exe"],
    "mac x64": ["Arroxy-mac-x64.dmg", "Arroxy-mac-x64.zip"],
    "mac arm64": ["Arroxy-mac-arm64.dmg", "Arroxy-mac-arm64.zip"],
    "linux x64": [
      "Arroxy-linux-x64.AppImage",
      "Arroxy-linux-x64.tar.gz",
      "Arroxy-linux-x64.flatpak",
    ],
  });
  // A Mac release's one build of both architectures names its files
  // as the two builds of one would.
  expect(filesOf("mac", "x64", "arm64").toSorted()).toEqual(
    [...filesOf("mac", "x64"), ...filesOf("mac", "arm64")].toSorted(),
  );
});

it("a Windows build without the installer, the portable's alone, still gives the app the feed the installer of its version reads; with the installer, the packager's own file stays", async () => {
  // The feed the core reads from what the app's resources hold after the
  // packager packs `targets` on `os` at a version of `channel` (none for a
  // release); none when there is no file.  The context is hand-written,
  // modeled on electron-builder 26.18.0's `AfterPackContext`: only the
  // fields the hook reads.
  const feedRead = async (os: string, targets: ReadonlyArray<string>, channel: string | null) => {
    const out = fs.mkdtempSync(path.join(os_.tmpdir(), "pack-"));
    fs.mkdirSync(path.join(out, "resources"));
    try {
      const hook = config("win", ["x64"]).afterPack as (c: object) => Promise<void>;
      await hook({
        electronPlatformName: os,
        targets: targets.map((name) => ({ name })),
        appOutDir: out,
        packager: { appInfo: { channel, updaterCacheDirName: "arroxy-app-updater" } },
      });
      const file = path.join(out, "resources", "app-update.yml");
      const feed = fs.existsSync(file)
        ? feedOf(fs.readFileSync(file, "utf8"), "win32", "x64")
        : undefined;
      return feed === undefined ? undefined : `${feed.folder}${feed.file}`;
    } finally {
      fs.rmSync(out, { recursive: true });
    }
  };
  expect({
    "portable, a pre-release": await feedRead("win32", ["portable"], "next"),
    "portable, a release": await feedRead("win32", ["portable"], null),
    "portable and installer": await feedRead("win32", ["nsis", "portable"], "next"),
    linux: await feedRead("linux", ["AppImage"], null),
  }).toEqual({
    // The file the packager names an update's feed after its version's
    // channel (`next.yml` for `0.0.1-next`), as the installer reads.
    "portable, a pre-release": "https://feed.test/next.yml",
    "portable, a release": "https://feed.test/latest.yml",
    // Left to the packager, whose file has every field the updater reads.
    "portable and installer": undefined,
    linux: undefined,
  });
});

it("the Flatpak's launcher runs its command, which starts the app's binary through zypak; it shows the app's icon at the size its folder names and groups the app's window under it; its metainfo names the launcher, Arroxy's licence and the version the build is, which `flatpak list` shows", () => {
  const p = packagesOf("linux", "x64").find((x) => x.name === "flatpak");
  if (p?.install.by !== "installing_with_flatpak") throw new Error("No Flatpak is listed");
  const { install } = p;
  const { id } = install;
  const dir = fs.mkdtempSync(path.join(os_.tmpdir(), "flatpak-"));
  try {
    // The unpacked app, as the packager leaves it, as far as the Flatpak reads it.
    const app = path.join(dir, "linux-unpacked");
    fs.mkdirSync(app);
    fs.writeFileSync(path.join(app, APP_NAME), "the app's binary");
    const files = path.join(dir, "files");
    stageFlatpak(app, install, files, { version: "1.2.3", date: "2026-11-28" });
    const inApp = (file: string) => path.join(files, path.posix.relative("/app", file));
    const share = (...p: ReadonlyArray<string>) => path.join(files, "share", ...p);

    const entry = Object.fromEntries(
      fs
        .readFileSync(share("applications", `${id}.desktop`), "utf8")
        .split("\n")
        .filter((l) => l.includes("=") && !l.includes("["))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    // flatpak runs a launcher's command from the app's `bin`.
    expect(entry["Exec"]?.split(" ")[0]).toBe(path.posix.basename(FLATPAK_COMMAND));
    expect(path.posix.dirname(FLATPAK_COMMAND)).toBe("/app/bin");
    // Passing on its arguments: a client's `--data`, the launcher's links.
    const [exec, wrapper, binary, args] = fs
      .readFileSync(inApp(FLATPAK_COMMAND), "utf8")
      .trim()
      .split("\n")
      .at(-1)!
      .split(" ");
    expect([exec, wrapper, args]).toEqual(["exec", "zypak-wrapper.sh", '"$@"']);
    expect(fs.readFileSync(inApp(binary!), "utf8")).toBe("the app's binary");
    // Windows keeps no execute bits; the Flatpak is built on Linux alone.
    expect(fs.statSync(inApp(FLATPAK_COMMAND)).mode & 0o111).toBe(
      process.platform === "win32" ? 0 : 0o111,
    );
    // The window's class, which Electron takes from the staged app's
    // desktop name (`<APP_ID>.desktop`, bundle.ts).
    expect({ Icon: entry["Icon"], StartupWMClass: entry["StartupWMClass"] }).toEqual({
      Icon: id,
      StartupWMClass: APP_ID,
    });

    // Each icon is the size its folder says, under the launcher's name.
    const sizes = fs.readdirSync(share("icons", "hicolor"));
    expect(sizes).not.toHaveLength(0);
    expect(
      sizes.map((s) => {
        const png = fs.readFileSync(share("icons", "hicolor", s, "apps", `${id}.png`));
        return [s, `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`];
      }),
    ).toEqual(sizes.map((s) => [s, s]));

    const metainfo = fs.readFileSync(share("metainfo", `${id}.metainfo.xml`), "utf8");
    expect({
      id: /<id>(.*)<\/id>/.exec(metainfo)?.[1],
      launchable: /<launchable type="desktop-id">(.*)<\/launchable>/.exec(metainfo)?.[1],
      // What software centres show as Arroxy's licence: the LICENSE file's.
      licence: /<project_license>(.*)<\/project_license>/.exec(metainfo)?.[1],
      // `flatpak list` reads its Version column from the newest release here.
      releases: [...metainfo.matchAll(/<release version="([^"]*)" date="([^"]*)"\/>/g)].map((m) => [
        m[1],
        m[2],
      ]),
    }).toEqual({
      id,
      launchable: `${id}.desktop`,
      licence: "AGPL-3.0-or-later",
      releases: [["1.2.3", "2026-11-28"]],
    });
    // What flatpak reads for `flatpak list`: the same component, as a collection.
    const collection = zlib
      .gunzipSync(fs.readFileSync(share("app-info", "xmls", `${id}.xml.gz`)))
      .toString("utf8");
    expect(collection).toMatch(/^<\?xml [^>]*\?>\n<components [^>]*origin="flatpak">\n<component /);
    expect(collection).toContain('<release version="1.2.3" date="2026-11-28"/>');
    expect(collection.match(/<\?xml/g)).toHaveLength(1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("a release's Mac build is set to sign with the hardened runtime, notarize, sign its DMG and fail if it can't sign; a plain build never signs, not even with an identity the keychain holds", () => {
  const release = configuration(
    "/app",
    "/out",
    "https://feed.test/",
    undefined,
    packagesOf("mac", "arm64"),
    "/tools",
    true,
  );
  expect(release.mac).toMatchObject({
    forceCodeSigning: true,
    hardenedRuntime: true,
    notarize: true,
  });
  expect(release.mac?.identity).toBeUndefined();
  expect(release.dmg?.sign).toBe(true);
  const plain = config("mac", ["arm64"]);
  expect(plain.mac?.identity).toBeNull();
  expect(plain.mac?.forceCodeSigning).toBeUndefined();
  expect(plain.dmg?.sign).toBe(false);
});

it("a release build refuses to start without every key its OS signs with, naming each one missing: the Mac's certificate and API key, the Flatpak repo's key; Windows needs none", () => {
  expect(releaseRefusal("mac", { CSC_LINK: "p12", CSC_KEY_PASSWORD: "" })).toBe(
    "a release build signs its packages; missing: CSC_KEY_PASSWORD, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER",
  );
  expect(releaseRefusal("linux", {})).toBe(
    "a release build signs its packages; missing: FLATPAK_GPG_PRIVATE_KEY",
  );
  expect(releaseRefusal("win", {})).toBeUndefined();
  // build.ts refuses with that message rather than build unsigned.
  const built = spawnSync(
    process.execPath,
    [buildScript, "--platform", "linux", "--arch", "x64", "--release", "--tools", "/tools"],
    { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "" } },
  );
  expect({ status: built.status, stderr: built.stderr }).toEqual({
    status: 2,
    stderr: "build: a release build signs its packages; missing: FLATPAK_GPG_PRIVATE_KEY\n",
  });
});

it("a release build refuses to start without the published tools list its packages carry, rather than carry one that names no tool", () => {
  const built = spawnSync(
    process.execPath,
    [buildScript, "--platform", "linux", "--arch", "x64", "--release"],
    { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", FLATPAK_GPG_PRIVATE_KEY: "k" } },
  );
  expect({ status: built.status, stderr: built.stderr }).toEqual({
    status: 2,
    stderr: "build: a release's packages carry the published tools list: pass --tools <folder>\n",
  });
});

it("a Windows package carries the shell's native module it's given, a Windows release refuses to start without one, and no build takes a module file that isn't there", () => {
  const given = configuration(
    "/app",
    "/out",
    "https://feed.test/",
    "/out/arroxy.exe",
    packagesOf("win", "x64"),
    "/tools",
    true,
    "/native/session.node",
  );
  expect(given.extraResources).toContainEqual({ from: "/native/session.node", to: "session.node" });
  expect(JSON.stringify(config("win", ["x64"]).extraResources)).not.toContain("session.node");
  const build = (args: ReadonlyArray<string>) => {
    const built = spawnSync(
      process.execPath,
      [buildScript, "--platform", "win", "--arch", "x64", ...args],
      { encoding: "utf8", env: { PATH: process.env["PATH"] ?? "" } },
    );
    return { status: built.status, stderr: built.stderr };
  };
  expect(build(["--release", "--tools", "/tools"])).toEqual({
    status: 2,
    stderr:
      "build: a Windows release carries the shell's native module: pass --session <file> (packages/shell/native/build.ts builds it)\n",
  });
  const missing = path.join(os_.tmpdir(), "arroxy-no-such-module", "session.node");
  expect(build(["--session", missing])).toEqual({
    status: 2,
    stderr: `build: the native module --session names isn't there: ${missing}\n`,
  });
});

it("a release's Mac build gives the packager the API key as a file only its user reads, and removes it even when the build fails", async () => {
  const text = "-----BEGIN PRIVATE KEY-----\nk\n-----END PRIVATE KEY-----\n";
  const env: NodeJS.ProcessEnv = {
    CSC_LINK: "p12",
    CSC_KEY_PASSWORD: "pw",
    APPLE_API_KEY: text,
    APPLE_API_KEY_ID: "ID",
    APPLE_API_ISSUER: "issuer",
  };
  const seen: Array<{ text: string; mode: number }> = [];
  await expect(
    withReleaseSigning("mac", env, () => {
      const key = env["APPLE_API_KEY"] ?? "";
      seen.push({ text: fs.readFileSync(key, "utf8"), mode: fs.statSync(key).mode & 0o777 });
      return Promise.reject(new Error("the build broke"));
    }),
  ).rejects.toThrow("the build broke");
  // Windows keeps no Unix mode (Node reports a writable file as 0o666);
  // a Mac release is built only on macOS.
  expect(seen).toEqual([{ text, mode: process.platform === "win32" ? 0o666 : 0o600 }]);
  expect(fs.existsSync(env["APPLE_API_KEY"] ?? "")).toBe(false);
});

// The release keys live only in CI; a Mac that holds the Developer ID
// identity in a keychain and a saved notarytool profile proves a build locally
// without a copy of either key.
it("a release's Mac build signs with a keychain's identity and a saved notarytool profile where it has none of CI's keys, and refuses naming what it lacks", () => {
  expect(
    releaseRefusal("mac", {
      CSC_NAME: "Name (TEAM)",
      APPLE_KEYCHAIN_PROFILE: "profile",
    }),
  ).toBeUndefined();
  expect(releaseRefusal("mac", { CSC_NAME: "Name (TEAM)" })).toBe(
    "a release build signs its packages; missing: APPLE_KEYCHAIN_PROFILE",
  );
  // Any of CI's keys means CI's rule: a half-set CI environment is never
  // completed by a local identity.
  expect(
    releaseRefusal("mac", { CSC_LINK: "p12", CSC_NAME: "n", APPLE_KEYCHAIN_PROFILE: "p" }),
  ).toBe(
    "a release build signs its packages; missing: CSC_KEY_PASSWORD, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER",
  );
  // The notary's options: the saved profile (in the keychain given, if any), or the API key's file.
  expect(notaryOptions({ APPLE_KEYCHAIN_PROFILE: "profile" }, "/unused")).toEqual([
    "--keychain-profile",
    "profile",
  ]);
  expect(
    notaryOptions(
      { APPLE_KEYCHAIN_PROFILE: "profile", APPLE_KEYCHAIN: "/k.keychain-db" },
      "/unused",
    ),
  ).toEqual(["--keychain-profile", "profile", "--keychain", "/k.keychain-db"]);
  expect(
    notaryOptions({ APPLE_API_KEY_ID: "ID", APPLE_API_ISSUER: "issuer" }, "/tmp/key.p8"),
  ).toEqual(["--key", "/tmp/key.p8", "--key-id", "ID", "--issuer", "issuer"]);
  // The API key wins where both are set, as for the packager.
  expect(
    notaryOptions(
      { APPLE_KEYCHAIN_PROFILE: "profile", APPLE_API_KEY_ID: "ID", APPLE_API_ISSUER: "issuer" },
      "/tmp/key.p8",
    ),
  ).toEqual(["--key", "/tmp/key.p8", "--key-id", "ID", "--issuer", "issuer"]);
});

// Bug: a release build gave up on notarytool's first answer that wasn't
// Accepted, even when the submit never reached Apple (NSURLErrorDomain
// -1009 while the network was up), leaving a signed DMG unnotarized that a
// by-hand retry got accepted at once.  The answers below are hand-written,
// modeled on that build's: no status when Apple never answered, an id once
// the upload went through, and Apple's verdict as `status`.
it("a release's DMG is submitted again while Apple gives notarytool no answer, waits on a submission that went through, and fails at once on Apple's verdict", async () => {
  type Answer = { readonly status: number; readonly stdout: string };
  const notarizing = async (dmg: string, answers: Array<Answer>) => {
    const calls: Array<string> = [];
    const pauses: Array<number> = [];
    const run = (cmd: string, args: ReadonlyArray<string>) => {
      calls.push([cmd, ...args.slice(0, 3)].join(" "));
      return answers.shift() ?? { status: 0, stdout: "" };
    };
    const ended = await notarize(dmg, ["--keychain-profile", "p"], run, async (ms) => {
      pauses.push(ms);
    }).then(
      () => "accepted",
      (e: Error) => e.message,
    );
    return { calls, pauses, ended };
  };
  const offline = { status: 69, stdout: "" };
  const accepted = (id: string) => ({ status: 0, stdout: `{"id":"${id}","status":"Accepted"}` });

  // Offline, then uploaded with the wait cut off, then Apple's acceptance.
  expect(
    await notarizing("/a.dmg", [offline, { status: 69, stdout: '{"id":"s1"}' }, accepted("s1")]),
  ).toEqual({
    calls: [
      "xcrun notarytool submit /a.dmg",
      "xcrun notarytool submit /a.dmg",
      "xcrun notarytool wait s1",
      "xcrun stapler staple /a.dmg",
    ],
    pauses: [30_000, 30_000],
    ended: "accepted",
  });
  // Apple's own verdict is never retried: its log is shown and the build fails.
  expect(
    await notarizing("/b.dmg", [{ status: 0, stdout: '{"id":"s2","status":"Invalid"}' }]),
  ).toMatchObject({
    calls: ["xcrun notarytool submit /b.dmg", "xcrun notarytool log s2"],
    ended: expect.stringMatching(/^notarizing \/b\.dmg: Invalid/),
  });
  // Apple never answering gives up after five submits.
  const silent = await notarizing(
    "/c.dmg",
    Array.from({ length: 9 }, () => offline),
  );
  expect(silent.calls).toEqual(Array.from({ length: 5 }, () => "xcrun notarytool submit /c.dmg"));
  expect(silent.ended).toMatch(/^notarizing \/c\.dmg: no answer/);
});

it("a release's Mac build with a keychain's identity writes no key file, and gives the packager the identity and profile it was given", async () => {
  const env: NodeJS.ProcessEnv = {
    CSC_NAME: "Name (TEAM)",
    APPLE_KEYCHAIN_PROFILE: "p",
  };
  const seen: Array<NodeJS.ProcessEnv> = [];
  await withReleaseSigning("mac", env, () => {
    seen.push({ ...env });
    return Promise.resolve({ files: [], unpacked: [] as ReadonlyArray<string> });
  }).catch(() => undefined);
  // `unpacked` empty: the Mac check then fails, after the build ran as given.
  expect(seen).toEqual([{ CSC_NAME: "Name (TEAM)", APPLE_KEYCHAIN_PROFILE: "p" }]);
});
