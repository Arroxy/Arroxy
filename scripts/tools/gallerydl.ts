// gallery-dl's releases as the tools list takes them, as `ytdlp.ts` does
// yt-dlp's: which stable is the newest, and one release's pin and source.
//
// What is trusted is `gallery-dl-signing-key.asc`, the public key of its author
// (fingerprint 3E09 F590 8333 DD83 DBDC E737 5680 CA38 9D36 5A88), which signs
// each release's `SHA256SUMS` on Codeberg, where gallery-dl is developed, and
// the release's tag.  A release signed with any other key is refused.  The
// names it signs carry the version, so an old release's files under a new tag
// are refused too.
//
// A release changes two files: the wheel, the same on every platform, and the
// source archive packed beside the builds.  Both are fetched from PyPI, which
// has the very files the author signed.  The Python they run on and the
// packages they need stay as `pins.json` has them.

import * as path from "node:path";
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
import type { Sources } from "./sources.ts";

const REPO = "https://codeberg.org/mikf/gallery-dl";
const KEY = path.join(import.meta.dirname, "gallery-dl-signing-key.asc");

const isStable = (v: string) => /^\d+\.\d+\.\d+$/.test(v);

/** Upstream's newest stable. */
export const newestStable = async (latest = `${REPO}/releases/latest`): Promise<string> =>
  (await latestTag(latest, (tag) => tag.startsWith("v") && isStable(tag.slice(1)))).slice(1);

/**
 * gallery-dl `version`'s pin and source, made from the repository's own: each
 * platform's wheel and the source archive replaced by the version's, at the
 * SHA-256 its signed checksums give, and all else as it stands.  Throws when a
 * file, a checksum or the signature isn't there, or `pin` or `source` has none
 * to replace.
 */
export const releaseOf = async <P extends UpstreamPin>(
  version: string,
  pin: P,
  source: Sources[string],
  from: Get = get,
): Promise<Release<P>> => {
  if (!isStable(version)) throw new Error(`${version} isn't a stable gallery-dl's version`);
  const release = `${REPO}/releases/download/v${version}`;
  const sums = await from(`${release}/SHA256SUMS`);
  await checkSignature(sums, await from(`${release}/SHA256SUMS.sig`), KEY);
  const hashes = hashesIn(sums);
  const files = await pypiFiles("gallery-dl", version, from);
  const signed = (name: string) => {
    const sha256 = hashes.get(name);
    if (sha256 === undefined) throw new Error(`gallery-dl ${version} has no signed ${name}`);
    const file = files.find((f) => f.digests.sha256 === sha256);
    if (file === undefined) throw new Error(`PyPI doesn't have the ${name} its author signed`);
    return { url: file.url, sha256 };
  };
  const archive = `gallery_dl-${version}.tar.gz`;
  const [wheel, sdist] = [signed(`gallery_dl-${version}-py3-none-any.whl`), signed(archive)];
  // `all` with its one item `is` takes replaced by `by`.
  const replaced = <A>(all: ReadonlyArray<A>, is: (a: A) => boolean, by: object, where: string) => {
    if (all.filter(is).length !== 1) throw new Error(`${where} doesn't name one gallery-dl`);
    return all.map((a) => (is(a) ? { ...a, ...by } : a));
  };
  const named = (a: object, pattern: RegExp) =>
    "url" in a && pattern.test(path.posix.basename(new URL(String(a.url)).pathname));
  return {
    pin: {
      ...pin,
      version,
      platforms: Object.fromEntries(
        Object.entries(pin.platforms ?? {}).map(([platform, p]) => [
          platform,
          {
            ...p,
            assets: replaced(
              p.assets,
              (a) => named(a, /^gallery_dl-.*\.whl$/),
              wheel,
              `${platform}'s pin`,
            ),
          },
        ]),
      ),
    },
    source: {
      ...source,
      version,
      items: replaced(
        source.items,
        (i) => named(i, /^gallery_dl-.*\.tar\.gz$/),
        { ...sdist, path: archive },
        "the source",
      ),
    },
  };
};
