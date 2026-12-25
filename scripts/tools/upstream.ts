// What the readers of upstreams' releases share (`ytdlp.ts`, `gallerydl.ts`):
// which release is the newest, and what its author signed.

import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import type { Platform } from "../../packages/manifest/src/manifest.ts";
import type { Sources } from "./sources.ts";
import type { Pin } from "./stage.ts";

/** An entry of `pins.json` for a tool built from upstream's files. */
export interface UpstreamPin {
  readonly version: string;
  readonly platforms?: { readonly [P in Platform]?: Pin };
}

/** A release's entries for `pins.json` and `sources.json`. */
export interface Release<P extends UpstreamPin = UpstreamPin> {
  readonly pin: P;
  readonly source: Sources[string];
}

/** Reads `url` whole; throws on any answer but its bytes. */
export type Get = (url: string) => Promise<Uint8Array>;

export const get: Get = async (url) => {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

/**
 * The tag of the release a repository's `releases/latest` page leads to, which
 * counts against no API limit; throws unless `isStable` takes it.
 */
export const latestTag = async (
  latest: string,
  isStable: (tag: string) => boolean,
): Promise<string> => {
  const res = await fetch(latest, { method: "HEAD", redirect: "manual" });
  const tag = res.headers.get("location")?.split("/releases/tag/")[1];
  if (tag === undefined || !isStable(tag))
    throw new Error(`${latest} leads to no stable release: HTTP ${res.status}`);
  return tag;
};

const run = promisify(execFile);

// An armored key's bytes, which gpgv's keyring takes: the base64 between the
// armor's blank line and its checksum.
const dearmored = (armored: string) =>
  Buffer.from(armored.split(/\r?\n\r?\n/)[1]?.split(/\r?\n[=-]/)[0] ?? "", "base64");

/** Throws unless `sig` is a signature of `bytes` by the key in the file `key`. */
export const checkSignature = async (bytes: Uint8Array, sig: Uint8Array, key: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upstream-sums-"));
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
      `the checksums aren't signed by the key in ${path.basename(key)}: ${(e as { stderr?: string }).stderr?.trim() || e}`,
      { cause: e },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** The SHA-256 of each file a list as `sha256sum` writes it names, by its name. */
export const hashesIn = (sums: Uint8Array): ReadonlyMap<string, string> =>
  new Map(
    new TextDecoder()
      .decode(sums)
      .trim()
      .split("\n")
      .map((line) => line.trim().split(/\s+\*?/))
      .flatMap(([hash = "", name = ""]) =>
        /^[0-9a-f]{64}$/.test(hash) ? [[name, hash] as const] : [],
      ),
  );

/** A file of a package's version on PyPI. */
export interface PypiFile {
  readonly packagetype: string;
  readonly url: string;
  readonly digests: { readonly sha256: string };
}

/** The files PyPI has of `name` at `version`. */
export const pypiFiles = async (
  name: string,
  version: string,
  from: Get,
): Promise<ReadonlyArray<PypiFile>> =>
  (
    JSON.parse(
      new TextDecoder().decode(await from(`https://pypi.org/pypi/${name}/${version}/json`)),
    ) as { readonly urls: ReadonlyArray<PypiFile> }
  ).urls;
