// The older half of a new tools list: each tool's version the last
// list named after the new one (`newestTwo`), with its archives, so the
// hosts keep serving what a computer that can't set the new version up
// still runs, and its source.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  decodeList,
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

/**
 * `built`'s tools, each followed by the version `dir`'s list carries for
 * it, never one `pulled` names (`<tool>@<version>`): `newestTwo` can't
 * tell a build back to a version that list didn't name from a release.
 * Each tool `takenDown` names (its files are off the hosts, and it
 * stays listed so installed copies keep running) is carried exactly as
 * that list names it, copying nothing; `built` must not name it.
 * `dir` holds an earlier build as the hosts serve it: its signed
 * `manifest.json` and `.sig`, and its archives and source files by their
 * urls' file names.
 * Throws unless that list is signed by `publicKey`, names each taken-down
 * tool, and each carried archive and source file is there and is the one it
 * names; they are copied into `out` only once all check, and listed at
 * `baseUrl`.  A tool keeps `built`'s licence.
 */
export const withPrevious = (o: {
  readonly dir: string;
  readonly publicKey: string;
  readonly built: Manifest["tools"];
  readonly pulled?: ReadonlyArray<string>;
  readonly takenDown?: ReadonlyArray<string>;
  readonly out: string;
  readonly baseUrl: string;
}): Manifest["tools"] => {
  const served = signedList(o.dir, o.publicKey).tools;
  const takenDown = Object.fromEntries(
    (o.takenDown ?? []).map((tool) => {
      const listed = served[tool];
      if (listed === undefined) throw new Error(`${o.dir}: its list doesn't name ${tool}`);
      if (o.built[tool] !== undefined) throw new Error(`${tool} is taken down, yet built`);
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
  return { ...carried, ...takenDown };
};
