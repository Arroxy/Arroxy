// yt-dlp's releases as the tools list takes them: which stable is the newest,
// and one release's pin and source, as `pins.json` and `sources.json` would
// hold them, read from what upstream publishes with no one in between.
//
// What is trusted is `yt-dlp-signing-key.asc`, the public key yt-dlp signs each
// release's checksums with (its repository's `public.key`, fingerprint AC0C
// BBE6 848D 6A87 3464 AF4E 57CF 6593 3B5A 7581): every build's SHA-256 comes
// from a `SHA2-256SUMS` that key signed.  A release signed with any other key
// is refused, so if upstream changes its key, updates stop until the new one is
// committed here.  The signature names no version, so an old release's files
// put under a new tag would pass: `update.ts cache` asks each build its version.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import type { Platform } from "../../packages/manifest/src/manifest.ts";
import type { Pin } from "./stage.ts";
import type { SourceItem, Sources } from "./sources.ts";

const REPO = "https://github.com/yt-dlp/yt-dlp";
const RAW = "https://raw.githubusercontent.com/yt-dlp/yt-dlp";
const KEY = path.join(import.meta.dirname, "yt-dlp-signing-key.asc");
const run = promisify(execFile);

/** A stable's version, `YYYY.MM.DD`, with a further number for a second one that day. */
const isStable = (v: string) => /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(v);

/**
 * Upstream's newest stable, from where its `releases/latest` page leads,
 * which counts against no API limit.  Nightlies are another repository's.
 */
export const newestStable = async (latest = `${REPO}/releases/latest`): Promise<string> => {
  const res = await fetch(latest, { method: "HEAD", redirect: "manual" });
  const version = res.headers.get("location")?.split("/releases/tag/")[1];
  if (version === undefined || !isStable(version))
    throw new Error(`${latest} leads to no stable release: HTTP ${res.status}`);
  return version;
};

// An armored key's bytes, which gpgv's keyring takes: the base64 between the
// armor's blank line and its checksum.
const dearmored = (armored: string) =>
  Buffer.from(armored.split(/\r?\n\r?\n/)[1]?.split(/\r?\n[=-]/)[0] ?? "", "base64");

/** Throws unless `sig` is a signature of `bytes` by the key at `key`. */
export const checkSignature = async (bytes: Uint8Array, sig: Uint8Array, key = KEY) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-dlp-sums-"));
  try {
    const at = (name: string, data: Uint8Array) => {
      fs.writeFileSync(path.join(dir, name), data);
      return path.join(dir, name);
    };
    // gpgv, not gpg: it trusts the one keyring it is given and nothing else.
    await run("gpgv", [
      "--keyring",
      at("key.gpg", dearmored(fs.readFileSync(key, "utf8"))),
      at("sums.sig", sig),
      at("sums", bytes),
    ]);
  } catch (e) {
    throw new Error(
      `yt-dlp's checksums aren't signed by the key in ${path.basename(key)}: ${(e as { stderr?: string }).stderr?.trim() || e}`,
      { cause: e },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** Where a release is read from; a test gives its own. */
export interface Upstream {
  readonly get: (url: string) => Promise<Uint8Array>;
  readonly commitOf: (version: string) => Promise<string>;
}

export const upstream: Upstream = {
  get: async (url) => {
    const res = await fetch(url, { redirect: "follow" });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  },
  commitOf: async (version) => {
    const { stdout } = await run("git", [
      "ls-remote",
      `${REPO}.git`,
      `refs/tags/${version}`,
      `refs/tags/${version}^{}`,
    ]);
    // An annotated tag's own line comes first, then the commit it names.
    const commit = stdout.trim().split("\n").at(-1)?.split("\t")[0] ?? "";
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`yt-dlp has no tag ${version}`);
    return commit;
  },
};

// The lists that pin the packages the builds Arroxy takes bundle, each with the
// hashes of its files, in `bundle/requirements/` of upstream's repository.  One
// that upstream adds for those builds is missed until it is named here.
const REQUIREMENTS = [
  "default",
  "curl-cffi",
  "linux",
  "macos",
  "macos-curl_cffi",
  "win-x64-pyinstaller",
];

/** Each package a requirements list pins by version, as `<name>==<version>`, with its hashes. */
export const requirementsIn = (text: string): ReadonlyMap<string, ReadonlySet<string>> => {
  const found = new Map<string, Set<string>>();
  let hashes: Set<string> | undefined;
  for (const line of text.split("\n")) {
    const at = /^[A-Za-z0-9._-]+==[A-Za-z0-9.!+_-]+/.exec(line)?.[0];
    if (at !== undefined) found.set(at, (hashes = found.get(at) ?? new Set()));
    else if (/^\S/.test(line)) hashes = undefined;
    for (const [, hash] of line.matchAll(/--hash=sha256:([0-9a-f]{64})/g))
      if (hash !== undefined) hashes?.add(hash);
  }
  return found;
};

/** yt-dlp's entry in `pins.json`. */
export interface YtdlpPin {
  readonly version: string;
  readonly platforms?: { readonly [P in Platform]?: Pin };
}

/**
 * yt-dlp `version`'s pin and source, made from the repository's own (`pin` and
 * `source`), which say which file each platform takes and what a build keeps:
 * the same files of `version`'s release, each at the SHA-256 its signed
 * checksums give; and as source yt-dlp's repository at the version's tag, the
 * source distribution of every package `REQUIREMENTS` pin, whatever its
 * licence, so a newly pinned copyleft one is there too, each at a hash that
 * tag pins, and the parts `source` names from anywhere else, as they stand.
 * Throws when a file, a checksum or the signature isn't there.
 */
export const releaseOf = async <P extends YtdlpPin>(
  version: string,
  pin: P,
  source: Sources[string],
  from: Upstream = upstream,
): Promise<{ readonly pin: P; readonly source: Sources[string] }> => {
  if (!isStable(version)) throw new Error(`${version} isn't a stable yt-dlp's version`);
  const text = async (url: string) => new TextDecoder().decode(await from.get(url));
  const release = `${REPO}/releases/download/${version}`;
  const sums = await from.get(`${release}/SHA2-256SUMS`);
  await checkSignature(sums, await from.get(`${release}/SHA2-256SUMS.sig`));
  const hashes = new Map(
    new TextDecoder()
      .decode(sums)
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+\*?/))
      .map(([hash, name]) => [name, hash] as const),
  );
  const platforms = Object.fromEntries(
    Object.entries(pin.platforms ?? {}).map(([platform, p]) => [
      platform,
      {
        ...p,
        assets: p.assets.map((asset) => {
          const name = "url" in asset ? path.posix.basename(new URL(asset.url).pathname) : "";
          const sha256 = hashes.get(name);
          if (sha256 === undefined || !/^[0-9a-f]{64}$/.test(sha256))
            throw new Error(`yt-dlp ${version} has no signed checksum for ${platform}'s ${name}`);
          return { ...asset, url: `${release}/${name}`, sha256 };
        }),
      },
    ]),
  );

  const commit = await from.commitOf(version);
  const bundled = new Map<string, Set<string>>();
  for (const list of await Promise.all(
    REQUIREMENTS.map((f) => text(`${RAW}/${commit}/bundle/requirements/${f}.txt`)),
  ))
    for (const [at, found] of requirementsIn(list))
      bundled.set(at, new Set([...(bundled.get(at) ?? []), ...found]));
  if (bundled.size === 0) throw new Error(`yt-dlp ${version} pins no package it bundles`);
  const packages = await Promise.all(
    [...bundled]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(async ([at, pinned]) => {
        const [name, v] = at.split("==");
        const { urls } = JSON.parse(await text(`https://pypi.org/pypi/${name}/${v}/json`)) as {
          readonly urls: ReadonlyArray<{
            readonly packagetype: string;
            readonly url: string;
            readonly digests: { readonly sha256: string };
          }>;
        };
        const sdist = urls.find((u) => u.packagetype === "sdist" && pinned.has(u.digests.sha256));
        if (sdist === undefined)
          throw new Error(`PyPI has no source of ${at} that yt-dlp ${version} pins`);
        return {
          url: sdist.url,
          sha256: sdist.digests.sha256,
          path: path.posix.basename(new URL(sdist.url).pathname),
        };
      }),
  );
  const elsewhere = source.items.filter(
    (item: SourceItem) =>
      !("git" in item && item.git === `${REPO}.git`) &&
      !("url" in item && new URL(item.url).host === "files.pythonhosted.org"),
  );
  return {
    pin: { ...pin, version, platforms },
    source: {
      version,
      note: `yt-dlp's repository at its ${version} tag: bundle/ and .github/workflows/build.yml are the recipe, and bundle/requirements/ pins each package the builds bundle, by hash. The source distribution of each of those packages, as PyPI serves it. yt-dlp's README says its PyInstaller builds, as a whole, come under GPL-3.0-or-later.`,
      items: [{ git: `${REPO}.git`, commit, path: "yt-dlp" }, ...packages, ...elsewhere],
    },
  };
};
