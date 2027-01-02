// What the packages must hold, whatever the packager's defaults do.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os_ from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { configuration } from "../package/config.ts";
import { type Os, packagesOf } from "../package/packages.ts";
import { notarize, notaryOptions, releaseRefusal, withReleaseSigning } from "../package/signing.ts";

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
    const run = async (cmd: string, args: ReadonlyArray<string>) => {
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

it("the Mac app says it opens magnet links and torrent files only where torrents are served, and no Windows installer or AppImage ever takes them", () => {
  const said = (torrents: boolean) => {
    const c = configuration(
      "/app",
      "/out",
      "https://feed.test/",
      undefined,
      [],
      "/tools",
      false,
      undefined,
      torrents,
    );
    const info = c.mac?.extendInfo as Record<string, unknown>;
    return {
      mac: [info["CFBundleURLTypes"], info["CFBundleDocumentTypes"]],
      // The packager's own, which its Windows installer and an AppImage's entry would take for Arroxy.
      packagers: [c, c.win, c.nsis, c.mac, c.linux].filter(
        (o) => o && ("fileAssociations" in o || "protocols" in o || "mimeTypes" in o),
      ),
    };
  };
  expect(said(false)).toEqual({ mac: [undefined, undefined], packagers: [] });
  expect(said(true)).toMatchObject({
    mac: [[{ CFBundleURLSchemes: ["magnet"] }], [{ LSHandlerRank: "Alternate" }]],
    packagers: [],
  });
});
