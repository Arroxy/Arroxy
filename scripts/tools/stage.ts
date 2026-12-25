// How build.ts stages a tool's archive from its pin, before packing it:
// each upstream asset fetched, checked against its pinned hash and unpacked
// or a commit's files archived, then cut down to the files the tool runs,
// with Arroxy's own added.  The bytes of an archive come from this module
// and the packer (`tar.ts`) alone, so `inputs.ts` hashes these and not
// build.ts: a change to how a stage is made goes here.

import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { isInsidePath } from "../../packages/manifest/src/manifest.ts";
import { archiveCommit, type Asset, fetchCommit } from "./sources.ts";

/** One platform's pin of a tool in `pins.json`. */
export interface Pin {
  readonly assets: ReadonlyArray<Asset>;
  readonly strip?: number; // leading folders to drop, as tar's --strip-components
  readonly keep: ReadonlyArray<string>; // paths, `*` within the last part; "." keeps all
  readonly drop?: ReadonlyArray<string>; // of what `keep` kept, matched as it matches
  readonly files: { readonly [name: string]: string };
  readonly env?: { readonly [k: string]: string };
  readonly add?: { readonly [inTool: string]: string }; // from the repository's root
}

/** Writes the file at `url` to `to`, throwing when it can't. */
export type Download = (url: string, to: string) => Promise<void>;

const sha256 = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// Runs `file` and waits for it, so the archives packing meanwhile keep on.
const run = (file: string, argv: ReadonlyArray<string>, cwd?: string) =>
  new Promise<void>((resolve, reject) =>
    spawn(file, argv, { stdio: "inherit", cwd })
      .on("error", reject)
      .on("exit", (code, signal) =>
        code === 0 ? resolve() : reject(new Error(`${file} ${argv.join(" ")}: ${signal ?? code}`)),
      ),
  );

const unpack = async (archive: string, into: string) => {
  fs.mkdirSync(into, { recursive: true });
  // Named from the folder it unpacks in: the tar Git brings to Windows takes
  // what stands before a colon, as in `D:\…`, for another computer's name.
  const untar = (how: string) =>
    run("tar", [how, path.relative(into, archive).replaceAll("\\", "/")], into);
  if (archive.endsWith(".zip")) {
    try {
      await run("unzip", ["-q", archive, "-d", into]);
    } catch {
      await run("bsdtar", ["-xf", archive, "-C", into]);
    }
  } else if (archive.endsWith(".whl"))
    // A wheel is a zip: its files go where an installer would put them.
    await run("unzip", ["-q", archive, "-d", into]);
  else if (archive.endsWith(".tar.xz")) await untar("-xJf");
  else if (/\.(?:tar\.gz|tgz)$/.test(archive)) await untar("-xzf");
  else if (archive.endsWith(".tar")) await untar("-xf");
  else if (/\.(?:gz|bz2|xz|7z|rar)$/.test(archive))
    throw new Error(`unknown archive type: ${archive}`);
  // A bare executable: kept under its own name.
  else {
    const to = path.join(into, path.basename(archive).replace(/^\d+-/, ""));
    fs.copyFileSync(archive, to);
    fs.chmodSync(to, 0o755);
  }
};

// The folder `strip` leading folders down, each the only entry of its parent.
const stripped = (dir: string, strip: number): string => {
  let d = dir;
  for (let i = 0; i < strip; i++) {
    const entries = fs.readdirSync(d);
    if (entries.length !== 1 || entries[0] === undefined)
      throw new Error(`${d} doesn't hold one folder to strip`);
    d = path.join(d, entries[0]);
  }
  return d;
};

// The names in `root`'s folder of `pattern` that its last part matches,
// `*` standing for any run of characters; at least one.
const matching = (root: string, pattern: string) => {
  if (!isInsidePath(pattern)) throw new Error(`pattern outside: ${pattern}`);
  const dir = path.dirname(pattern);
  const re = new RegExp(
    `^${path
      .basename(pattern)
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")}$`,
  );
  const names = fs
    .readdirSync(path.join(root, dir), { withFileTypes: true })
    .filter((d) => re.test(d.name))
    .map((d) => d.name);
  if (names.length === 0) throw new Error(`nothing matches ${pattern}`);
  return { dir, names };
};

// Copies what `keep` names from `root` into `stage`, links kept as links.
const keep = (root: string, patterns: ReadonlyArray<string>, stage: string) => {
  for (const p of patterns) {
    if (p === ".") {
      fs.cpSync(root, stage, { recursive: true, verbatimSymlinks: true });
      continue;
    }
    const { dir, names } = matching(root, p);
    fs.mkdirSync(path.join(stage, dir), { recursive: true });
    for (const n of names)
      fs.cpSync(path.join(root, dir, n), path.join(stage, dir, n), {
        recursive: true,
        verbatimSymlinks: true,
      });
  }
};

// Removes what `drop` names from `stage`, each pattern matched as `keep`
// matches it, so a pattern that no longer matches fails the build rather
// than ship what it meant to leave out.
const drop = (stage: string, patterns: ReadonlyArray<string>) => {
  for (const p of patterns) {
    const { dir, names } = matching(stage, p);
    for (const n of names) fs.rmSync(path.join(stage, dir, n), { recursive: true });
  }
};

// Puts a pinned asset's files into `raw`, under its `into`: a download
// checked against its SHA-256 and unpacked, or a commit's files as git
// archives them.  With `print`, a download's hash is printed instead, and
// a commit, which pins its own files, is skipped.  Answers false for a
// download pinned with no hash yet.
const fetchAsset = async (
  asset: Asset,
  i: number,
  here: string,
  raw: string,
  label: string,
  download: Download,
  print = false,
) => {
  if (asset.into !== undefined && !isInsidePath(asset.into))
    throw new Error(`${label}: asset folder outside: ${asset.into}`);
  const into = path.join(raw, asset.into ?? ".");
  fs.mkdirSync(here, { recursive: true });
  if ("git" in asset) {
    if (print) return true;
    if (asset.paths.length === 0 || !asset.paths.every(isInsidePath))
      throw new Error(`${label}: ${asset.git} names no paths inside it`);
    console.error(`${label}: ${asset.git} ${asset.commit}`);
    const repo = fetchCommit(here, asset.git, asset.commit, (line) => console.error(line));
    const tar = path.join(here, `${i}.tar`);
    archiveCommit(repo, asset.commit, "", tar, asset.paths);
    await unpack(tar, into);
    return true;
  }
  const file = path.join(here, `${i}-${path.basename(new URL(asset.url).pathname)}`);
  console.error(`${label}: ${asset.url}`);
  await download(asset.url, file);
  const got = sha256(file);
  if (print) {
    console.log(`${got}  ${asset.url}`);
    return true;
  }
  if (asset.sha256 === "TODO") {
    console.error(`  no pinned hash; it is ${got}`);
    return false;
  }
  if (got !== asset.sha256) throw new Error(`${asset.url}: SHA-256 ${got}, pinned ${asset.sha256}`);
  await unpack(file, into);
  return true;
};

/**
 * Fetches `pin`'s assets into `<here>/raw` and stages the tool in
 * `<here>/stage`, which it returns: `strip` leading folders down, what
 * `keep` names less what `drop` does, then each `add` copied from under
 * `root`.  Answers undefined, staging nothing, when an asset is pinned with
 * no hash yet (TODO), after saying its hash.  Throws when an asset isn't
 * the one pinned, a pattern matches nothing or a listed file isn't staged.
 */
export const stageBuild = async (o: {
  readonly pin: Pin;
  readonly here: string;
  readonly root: string; // the repository's, which `add` names files under
  readonly download: Download;
  readonly label: string;
}): Promise<string | undefined> => {
  const raw = path.join(o.here, "raw");
  let fetched = true;
  for (const [i, asset] of o.pin.assets.entries())
    if (!(await fetchAsset(asset, i, o.here, raw, o.label, o.download))) fetched = false;
  if (!fetched) return undefined;
  const stage = path.join(o.here, "stage");
  fs.mkdirSync(stage);
  keep(stripped(raw, o.pin.strip ?? 0), o.pin.keep, stage);
  drop(stage, o.pin.drop ?? []);
  for (const [inTool, from] of Object.entries(o.pin.add ?? {})) {
    if (!isInsidePath(inTool)) throw new Error(`added file outside: ${inTool}`);
    fs.cpSync(path.join(o.root, from), path.join(stage, inTool), { recursive: true });
  }
  for (const rel of Object.values(o.pin.files))
    if (!fs.statSync(path.join(stage, rel), { throwIfNoEntry: false })?.isFile())
      throw new Error(`${o.label}: no ${rel} among the kept files`);
  fs.rmSync(raw, { recursive: true, force: true });
  return stage;
};

/** Prints the hash of each of `pin`'s downloads, to fill the pins with. */
export const printHashes = async (o: {
  readonly pin: Pin;
  readonly here: string;
  readonly download: Download;
  readonly label: string;
}): Promise<void> => {
  for (const [i, asset] of o.pin.assets.entries())
    await fetchAsset(asset, i, o.here, path.join(o.here, "raw"), o.label, o.download, true);
};
