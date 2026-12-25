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
import * as path from "node:path";
import { promisify } from "node:util";
import type { SourceItem, Sources } from "./sources.ts";
import {
  checkSignature,
  get,
  type Get,
  hashesIn,
  latestTag,
  pypiFiles,
  type Release,
  type UpstreamPin,
} from "./upstream.ts";

const REPO = "https://github.com/yt-dlp/yt-dlp";
const RAW = "https://raw.githubusercontent.com/yt-dlp/yt-dlp";
const KEY = path.join(import.meta.dirname, "yt-dlp-signing-key.asc");
const run = promisify(execFile);

/** A stable's version, `YYYY.MM.DD`, with a further number for a second one that day. */
const isStable = (v: string) => /^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(v);

/** Upstream's newest stable.  Nightlies are another repository's. */
export const newestStable = (latest = `${REPO}/releases/latest`): Promise<string> =>
  latestTag(latest, isStable);

/** Where a release is read from; a test gives its own. */
export interface Upstream {
  readonly get: Get;
  readonly commitOf: (version: string) => Promise<string>;
}

export const upstream: Upstream = {
  get,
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
export const releaseOf = async <P extends UpstreamPin>(
  version: string,
  pin: P,
  source: Sources[string],
  from: Upstream = upstream,
): Promise<Release<P>> => {
  if (!isStable(version)) throw new Error(`${version} isn't a stable yt-dlp's version`);
  const text = async (url: string) => new TextDecoder().decode(await from.get(url));
  const release = `${REPO}/releases/download/${version}`;
  const sums = await from.get(`${release}/SHA2-256SUMS`);
  await checkSignature(sums, await from.get(`${release}/SHA2-256SUMS.sig`), KEY);
  const hashes = hashesIn(sums);
  const platforms = Object.fromEntries(
    Object.entries(pin.platforms ?? {}).map(([platform, p]) => [
      platform,
      {
        ...p,
        assets: p.assets.map((asset) => {
          const name = "url" in asset ? path.posix.basename(new URL(asset.url).pathname) : "";
          const sha256 = hashes.get(name);
          if (sha256 === undefined)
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
        const [name = "", v = ""] = at.split("==");
        const urls = await pypiFiles(name, v, from.get);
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
