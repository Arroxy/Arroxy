// What a release build signs with. The keys live only in the release
// workflow's environment, which hands them to build.ts as variables; a
// release build missing any its OS needs fails before it builds anything,
// and one whose packages macOS would refuse fails after, so no release
// ships unsigned or unnotarized by accident. Windows ships unsigned in
// release 1.
//
// macOS: `CSC_LINK` (the Developer ID certificate, a base64 .p12) and
// `CSC_KEY_PASSWORD`, which the packager signs with, and the App Store
// Connect API key: `APPLE_API_KEY` (the .p8's text), `APPLE_API_KEY_ID`
// and `APPLE_API_ISSUER`. The packager (electron-builder 26.18.0,
// `MacTargetHelper.getNotarizeOptions`) and `notarytool` read the key from a
// file, so the key's text goes to a file of this build's own. The packager
// signs, notarizes and staples the app before it packs the zip and the
// DMG, and signs the DMG; the DMG is notarized and stapled here.
//
// A Mac that holds the Developer ID identity in a keychain and a saved
// notarytool profile (`xcrun notarytool store-credentials`) can build
// without a copy of either key, to prove a build locally: `CSC_NAME` names
// the identity without its "Developer ID Application:" prefix, which the
// packager refuses, as "Name (TEAMID)", found in the keychains on the search
// list, and `APPLE_KEYCHAIN_PROFILE` the profile (in `APPLE_KEYCHAIN`, when
// given). It applies only where none of the CI keys above is set. The
// identity's keychain must be unlocked before the build: a locked one asks
// for a password nobody answers.
//
// Linux: `FLATPAK_GPG_PRIVATE_KEY`, the armored key that signs the Flatpak
// repo's commits and summary, which a user's `flatpak update` checks. It
// is old Arroxy's, which its Flatpak users' remote trusts and which is
// never rotated: a key of any other fingerprint is refused. It goes into a
// GnuPG home of this build's own.

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Os } from "./packages.ts";

// The fingerprint of Arroxy's Flatpak repo key (old Arroxy's
// `flatpak/repo-signing-key.asc`).
const FLATPAK_KEY = "8642E4452F20EE8839F793E42D646B18033C11D3";

const NEEDED: { readonly [os in Os]: ReadonlyArray<string> } = {
  mac: ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"],
  win: [],
  linux: ["FLATPAK_GPG_PRIVATE_KEY"],
};

const LOCAL_MAC = ["CSC_NAME", "APPLE_KEYCHAIN_PROFILE"];
const given = (env: NodeJS.ProcessEnv, name: string) => (env[name] ?? "") !== "";

// Whether a Mac build signs with a keychain's identity: it is given one and
// none of CI's keys, which then decide alone.
const keychainSigning = (os_: Os, env: NodeJS.ProcessEnv) =>
  os_ === "mac" &&
  !NEEDED.mac.some((name) => given(env, name)) &&
  LOCAL_MAC.some((name) => given(env, name));

/**
 * Why a release build of `os_` can't sign with `env`: the variables it
 * lacks or leaves empty. Undefined when it has them all.
 */
export const releaseRefusal = (os_: Os, env: NodeJS.ProcessEnv) => {
  const needed = keychainSigning(os_, env) ? LOCAL_MAC : NEEDED[os_];
  const missing = needed.filter((name) => !given(env, name));
  return missing.length === 0
    ? undefined
    : `a release build signs its packages; missing: ${missing.join(", ")}`;
};

/** What a build made: the packager's files, and the folders it left the app unpacked in. */
export interface Built {
  readonly files: ReadonlyArray<string>;
  readonly unpacked: ReadonlyArray<string>;
}

/**
 * Runs `build` as a release build of `os_`, signed with the keys in `env`,
 * the build's own environment. It refuses without them (`releaseRefusal`).
 * On macOS it writes the API key to a file only this user reads, which
 * `APPLE_API_KEY` then names for the packager, and after `build` notarizes
 * and staples the DMGs it made and fails unless macOS accepts every app and
 * DMG. On Linux it gives `build` flatpak's options that sign with the
 * Flatpak key. The keys' files are removed however it ends.
 */
export const withReleaseSigning = async (
  os_: Os,
  env: NodeJS.ProcessEnv,
  build: (flatpakSigning: ReadonlyArray<string>) => Promise<Built>,
) => {
  const refusal = releaseRefusal(os_, env);
  if (refusal !== undefined) throw new Error(refusal);
  if (os_ === "win") return void (await build([]));
  // os.tmpdir(): gpg-agent's socket goes in the GnuPG home, and a socket's
  // path is limited to about 100 bytes.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-signing-"));
  try {
    if (os_ === "linux") {
      importFlatpakKey(folder, env["FLATPAK_GPG_PRIVATE_KEY"] ?? "");
      await build([`--gpg-sign=${FLATPAK_KEY}`, `--gpg-homedir=${folder}`]);
      return;
    }
    const key = path.join(folder, "key.p8");
    if (!keychainSigning(os_, env)) {
      fs.writeFileSync(key, env["APPLE_API_KEY"] ?? "", { mode: 0o600 });
      env["APPLE_API_KEY"] = key;
    }
    const built = await build([]);
    const dmgs = built.files.filter((f) => f.endsWith(".dmg"));
    // Side by side, since each one mostly waits for Apple.  All end before a
    // failure is told: the key's file is removed after it.
    const notarized = await Promise.allSettled(
      dmgs.map((dmg) => notarize(dmg, notaryOptions(env, key))),
    );
    const failed = notarized.flatMap((r) => (r.status === "rejected" ? [r.reason as Error] : []));
    if (failed.length > 0) throw new Error(failed.map((e) => e.message).join("\n"));
    checkMac(built.unpacked, dmgs);
  } finally {
    if (os_ === "linux") spawnSync("gpgconf", ["--homedir", folder, "--kill", "gpg-agent"]);
    fs.rmSync(folder, { recursive: true, force: true });
  }
};

/**
 * notarytool's options for the credentials `env` holds: the saved profile
 * (`APPLE_KEYCHAIN_PROFILE`, in the keychain `APPLE_KEYCHAIN` names when
 * given), or the API key at `keyFile` with its ID and issuer.
 */
export const notaryOptions = (env: NodeJS.ProcessEnv, keyFile: string): ReadonlyArray<string> =>
  // As the packager picks: any API key variable means the API key.
  !NEEDED.mac.some((name) => name.startsWith("APPLE_API") && given(env, name)) &&
  given(env, "APPLE_KEYCHAIN_PROFILE")
    ? [
        "--keychain-profile",
        env["APPLE_KEYCHAIN_PROFILE"] ?? "",
        ...(given(env, "APPLE_KEYCHAIN") ? ["--keychain", env["APPLE_KEYCHAIN"] ?? ""] : []),
      ]
    : [
        "--key",
        keyFile,
        "--key-id",
        env["APPLE_API_KEY_ID"] ?? "",
        "--issuer",
        env["APPLE_API_ISSUER"] ?? "",
      ];

// Imports the armored `key` into the GnuPG home `home`, refusing any but
// Arroxy's Flatpak key.
const importFlatpakKey = (home: string, key: string) => {
  const gpg = (args: ReadonlyArray<string>, input?: string) =>
    spawnSync("gpg", ["--homedir", home, "--batch", ...args], { input, encoding: "utf8" });
  const imported = gpg(["--import"], key);
  if (imported.status !== 0)
    throw new Error(`gpg can't import the Flatpak key: ${imported.stderr}`);
  const listed = gpg(["--list-secret-keys", "--with-colons"]).stdout ?? "";
  const fingerprints = [...listed.matchAll(/^fpr:(?:[^:]*:){8}([0-9A-F]+):/gm)].map((m) => m[1]);
  if (!fingerprints.includes(FLATPAK_KEY))
    throw new Error(
      `FLATPAK_GPG_PRIVATE_KEY holds ${fingerprints.join(", ") || "no secret key"}, not Arroxy's Flatpak key ${FLATPAK_KEY}`,
    );
};

/** How a command ran: its exit status and what it printed to stdout. */
export interface Ran {
  readonly status: number | null;
  readonly stdout: string;
}
export type Run = (cmd: string, args: ReadonlyArray<string>) => Promise<Ran>;
const spawnRun: Run = (cmd, args) =>
  new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (stdout += text));
    // A command that can't start has no status, as one a signal ended.
    child.on("error", () => resolve({ status: null, stdout }));
    child.on("close", (status) => resolve({ status, stdout }));
  });

const SUBMITS = 5;
const SUBMIT_PAUSE = 30_000;

/**
 * Notarizes `dmg` with notarytool's key options `notary`, then staples its
 * ticket, which Apple may publish a little after it accepts the DMG.  An
 * answer with no status, where notarytool never heard back from Apple (as
 * with NSURLErrorDomain -1009 while the network is up), is tried again, up
 * to five times 30 s apart: uploaded again, or, once an upload went through
 * and only its wait was cut off, waited on by its id.  Apple's own verdict
 * is never tried again.  `run` runs a command and `pause` waits; a test
 * gives its own.
 */
export const notarize = async (
  dmg: string,
  notary: ReadonlyArray<string>,
  run: Run = spawnRun,
  pause: (ms: number) => Promise<unknown> = sleep,
) => {
  const answered = { "--timeout": "1h", "--output-format": "json" };
  let id: string | undefined;
  let done: Ran = { status: null, stdout: "" };
  let status: string | undefined;
  for (let tries = 1; ; tries++) {
    done = await run("xcrun", [
      "notarytool",
      ...(id === undefined ? ["submit", dmg, ...notary, "--wait"] : ["wait", id, ...notary]),
      ...Object.entries(answered).flat(),
    ]);
    id = /"id"\s*:\s*"([^"]*)"/.exec(done.stdout)?.[1] ?? id;
    status = /"status"\s*:\s*"([^"]*)"/.exec(done.stdout)?.[1];
    if (status !== undefined || tries === SUBMITS) break;
    await pause(SUBMIT_PAUSE);
  }
  if (done.status !== 0 || status !== "Accepted") {
    if (id !== undefined)
      process.stdout.write((await run("xcrun", ["notarytool", "log", id, ...notary])).stdout);
    throw new Error(`notarizing ${dmg}: ${status ?? "no answer"}\n${done.stdout}`);
  }
  for (let tries = 1; ; tries++) {
    const stapled = await run("xcrun", ["stapler", "staple", dmg]);
    process.stdout.write(stapled.stdout);
    if (stapled.status === 0) return;
    if (tries === 6) throw new Error(`stapling ${dmg} failed`);
    await pause(10_000);
  }
};

// What macOS will make of a release's Mac packages: each app in the
// `unpacked` folders signed and accepted by Gatekeeper as a notarized
// Developer ID app, each DMG signed and accepted for opening, and each
// one's ticket stapled, so they open offline.
const checkMac = (unpacked: ReadonlyArray<string>, dmgs: ReadonlyArray<string>) => {
  const apps = unpacked.flatMap((d) =>
    fs
      .readdirSync(d)
      .filter((f) => f.endsWith(".app"))
      .map((f) => path.join(d, f)),
  );
  if (apps.length === 0) throw new Error(`the Mac build left no app in ${unpacked.join(", ")}`);
  const checks: ReadonlyArray<ReadonlyArray<string>> = [
    ...apps.flatMap((app) => [
      ["codesign", "--verify", "--deep", "--strict", "--verbose=2", app],
      ["spctl", "--assess", "--type", "execute", "--verbose", app],
      ["xcrun", "stapler", "validate", app],
    ]),
    ...dmgs.flatMap((dmg) => [
      ["codesign", "--verify", "--strict", "--verbose=2", dmg],
      ["spctl", "--assess", "--type", "open", "--context", "context:primary-signature", dmg],
      ["xcrun", "stapler", "validate", dmg],
    ]),
  ];
  const failed = checks.filter(
    ([cmd = "", ...args]) => spawnSync(cmd, args, { stdio: "inherit" }).status !== 0,
  );
  if (failed.length > 0)
    throw new Error(
      `macOS refuses what the build made: ${failed.map((c) => c.join(" ")).join("; ")}`,
    );
};
