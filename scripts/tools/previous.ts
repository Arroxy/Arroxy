// The older half of a new tools list: each tool's version the last
// list named after the new one (`newestTwo`), with its archives, so the
// hosts keep serving what a computer that can't set the new version up
// still runs, and its source; and the files of the newer half the hosts
// already serve, which a build takes rather than builds (`servedFiles`).

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  decodeList,
  everyVersion,
  droppedPlaces,
  fileOf,
  type Manifest,
  newestTwo,
} from "../../packages/manifest/src/manifest.ts";
import { verify } from "../../packages/manifest/src/sign.ts";

const sha256 = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** The list `dir` holds, which must be signed by `publicKey`. */
const signedList = (dir: string, publicKey: string): Manifest => {
  const bytes = fs.readFileSync(path.join(dir, "manifest.json"));
  if (!verify(bytes, fs.readFileSync(path.join(dir, "manifest.json.sig")), publicKey))
    throw new Error(`${dir}: its list isn't signed by the build's key`);
  const decoded = decodeList(bytes);
  if (decoded._tag === "bad") throw new Error(`${dir}: its list is ${decoded.why}`);
  return decoded.list;
};

/**
 * The files a new build takes from `dir` (as `withPrevious` takes it)
 * rather than build.  `take(name)` copies the file `name` into `out` and
 * answers its hash and size when `dir`'s list, signed by `publicKey`, names
 * a file of that name and `dir` holds it with the hash listed; otherwise it
 * copies nothing and answers undefined.  `listed(name)` is the hash that
 * list gives the name, if any.  A name stands for what the file is built
 * from (`inputs.ts`), so a listed one is the file a build of the same
 * inputs makes.  Throws unless that list is signed by `publicKey`.
 */
export const servedFiles = (
  dir: string,
  publicKey: string,
  out: string,
): {
  readonly take: (name: string) => { readonly sha256: string; readonly size: number } | undefined;
  readonly listed: (name: string) => string | undefined;
} => {
  const listed = new Map(
    Object.values(signedList(dir, publicKey).tools).flatMap((t) =>
      everyVersion(t).flatMap((v) =>
        [...Object.values(v.platforms), ...(v.source === undefined ? [] : [v.source])].map(
          (f) => [fileOf(f.url), f.sha256] as const,
        ),
      ),
    ),
  );
  return {
    take: (name) => {
      const from = path.join(dir, name);
      const hash = listed.get(name);
      if (hash === undefined || !fs.existsSync(from) || sha256(from) !== hash) return undefined;
      fs.copyFileSync(from, path.join(out, name));
      return { sha256: hash, size: fs.statSync(from).size };
    },
    listed: (name) => listed.get(name),
  };
};

/**
 * The source files of `tool` that `dir`'s list, signed by `publicKey`, names
 * and `dir` holds as listed, its newest version's first.
 */
export const servedSources = (
  dir: string,
  publicKey: string,
  tool: string,
): ReadonlyArray<string> => {
  const t = signedList(dir, publicKey).tools[tool];
  return (t === undefined ? [] : everyVersion(t)).flatMap(({ source }) => {
    if (source === undefined) return [];
    const file = path.join(dir, fileOf(source.url));
    return fs.existsSync(file) && sha256(file) === source.sha256 ? [file] : [];
  });
};

/**
 * `regions`, the consent regions a new list carries, once `dir`'s list
 * (signed by `publicKey`) is known to leave none out: a list only ever adds
 * a place where the core asks before it reports, so no update makes a core
 * send where an earlier one asked.  Throws naming the places left out.
 */
export const consentAddingOnly = (
  dir: string,
  publicKey: string,
  regions: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const left = droppedPlaces(signedList(dir, publicKey).consentRegions, regions);
  if (left.length > 0)
    throw new Error(`${dir}: its list asks in ${left.join(", ")}, which the new list leaves out`);
  return regions;
};

/** The versions `dir`'s list, signed by `publicKey`, says were withdrawn. */
export const withdrawnIn = (dir: string, publicKey: string): ReadonlyArray<string> =>
  signedList(dir, publicKey).withdrawn ?? [];
/** The `models` the list `dir` serves names, for the next list to name too. */
export const modelsIn = (dir: string, publicKey: string): Pick<Manifest, "models"> => {
  const { models } = signedList(dir, publicKey);
  return models === undefined ? {} : { models };
};

/**
 * `built`'s tools, each followed by the version `dir`'s list carries for
 * it, never one `pulled` names (`<tool>@<version>`): `newestTwo` can't
 * tell a build back to a version that list didn't name from a release.
 * Each tool `asListed` names is carried exactly as that list names it,
 * copying nothing; `built` must not name it.
 * `dir` holds an earlier build as the hosts serve it: its signed
 * `manifest.json` and `.sig`, and its archives and source files by their
 * urls' file names.
 * Throws unless that list is signed by `publicKey`, names each `asListed`
 * tool, and each carried archive and source file is there and is the one it
 * names; they are copied into `out` only once all check, and listed at
 * `baseUrl`.  A tool keeps `built`'s licence.
 */
export const withPrevious = (o: {
  readonly dir: string;
  readonly publicKey: string;
  readonly built: Manifest["tools"];
  readonly pulled?: ReadonlyArray<string>;
  readonly asListed?: ReadonlyArray<string>;
  readonly out: string;
  readonly baseUrl: string;
}): Manifest["tools"] => {
  const served = signedList(o.dir, o.publicKey).tools;
  const asListed = Object.fromEntries(
    (o.asListed ?? []).map((tool) => {
      const listed = served[tool];
      if (listed === undefined) throw new Error(`${o.dir}: its list doesn't name ${tool}`);
      if (o.built[tool] !== undefined) throw new Error(`${tool} is carried as listed, yet built`);
      return [tool, listed];
    }),
  );
  // A file of `tool`'s version `version` the served list names, checked,
  // listed at `baseUrl`, and copied into `out` once every file checks.
  const copies: Array<string> = [];
  const carry = <F extends { readonly url: string; readonly sha256: string }>(
    tool: string,
    version: string,
    f: F,
  ): F => {
    const name = fileOf(f.url);
    const from = path.join(o.dir, name);
    if (!fs.existsSync(from))
      throw new Error(`no host serves ${name} intact: --pull ${tool}@${version} leaves it out`);
    if (sha256(from) !== f.sha256)
      throw new Error(`${o.dir}: ${name} isn't the file its list names`);
    copies.push(name);
    return { ...f, url: `${o.baseUrl}/${name}` };
  };
  const carried = Object.fromEntries(
    Object.entries(
      newestTwo(
        o.built,
        Object.fromEntries(
          Object.entries(served).map(([tool, t]) => [
            tool,
            { versions: t.versions.filter((v) => !o.pulled?.includes(`${tool}@${v.version}`)) },
          ]),
        ),
      ),
    ).map(([tool, t]) => [
      tool,
      {
        ...t,
        versions: t.versions.map((v, i) =>
          i === 0
            ? v
            : {
                ...v,
                platforms: Object.fromEntries(
                  Object.entries(v.platforms).map(([platform, b]) => [
                    platform,
                    carry(tool, v.version, b),
                  ]),
                ),
                ...(v.source === undefined ? {} : { source: carry(tool, v.version, v.source) }),
              },
        ),
      },
    ]),
  );
  for (const name of copies) fs.copyFileSync(path.join(o.dir, name), path.join(o.out, name));
  return { ...carried, ...asListed };
};
