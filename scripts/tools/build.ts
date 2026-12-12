// Builds a tools list and its builds: each pinned upstream asset downloaded,
// checked against its pinned SHA-256 and unpacked, or the files of a pinned
// git commit, cut down to the files the tool runs, repacked as a deterministic `.tar.br`, and listed in a
// manifest signed with the given key, with the
// sites Arroxy refuses (`refusedPatterns`): the dev tools cache, and
// the list publish.ts publishes.  It unpacks upstream archives with the
// OS's `unzip` or `bsdtar` and `tar`, and fetches sources with `git` and
// `svn`, so it runs in the Linux dev sandbox or a Linux CI runner, never on
// a Mac that might run what it fetches.  It runs nothing it downloads.
//
//   node scripts/tools/build.ts --key <private.pem> --out <folder> --base-url <url>
//     [--pins scripts/tools/pins.json] [--sources scripts/tools/sources.json]
//     [--platforms linux-x64,...] [--print-hashes] [--quick]
//     [--mirror <url>] [--previous <folder> [--pull <tool>@<version>,…] [--taken-down <tool>,…]]
//     [--hosts <url>,…]
//
// Without `--key`, the key is the PEM in `ARROXY_TOOLS_KEY`, as CI's
// secret gives it, so it never lands in a file.
// `--base-url` is the http(s) address the archives will be served from
// (the list's URLs), and `--hosts` the folders that serve the next list
// and every archive, which every build but a `--quick` one names: a
// dev cache names none, so a core on it never looks for a newer list, and
// a released list with none would end its cores' list updates for good.  A kept symlink that is absolute or leads out of
// the tool's folder, or any symlink in a Windows package, fails the build, as
// the reader would refuse it.  A pin whose hash is TODO fails the build;
// `--quick` packs with fast compression, for a dev or CI cache only tests
// unpack; a release build leaves it off.
// `--print-hashes` prints each asset's and each source tarball's hash
// instead of checking, to fill the pins and the sources from a download made
// in the sandbox; a bumped tool's source takes its new `version` first.
// `--mirror` fetches each asset through a read-through cache that serves
// https://<host>/<path> at <url>/<host>/<path>, as CI's runners have; the
// pinned hash still decides, so the cache can't change what is built. A
// workspace pin's `pnpm deploy` reads npm's registry through it too.
// `--previous` is an earlier build's folder, its signed list and archives
// as the hosts serve them, which `previous.ts` carries the older version
// of each tool from, checked by `--key`'s public half; `--pull` names the
// versions it must not carry, for a build back to a version it didn't list.
// `--taken-down` names tools built for none of the platforms and carried as
// that list names them (publish.ts passes `taken-down.json`'s).
// publish.ts runs it with only the variables its `BUILD_ENV` names: one this
// script or what it runs needs goes there.
//
// A tool with a source in `--sources` (one whose builds' licence is
// copyleft) gets its Corresponding Source packed beside its builds as
// `<tool>-<version>-source.tar` and listed as the version's `source`
// (`sources.ts`), unless `--quick`: a dev or CI cache serves no one.  A
// tool's `licence` (SPDX) is listed with it, and one under a GPL, LGPL or
// MPL with no `source` fails the build.
//
// An asset's `into` is the folder of the build it unpacks into, so one
// build can be put together from several upstream parts, as gallery-dl's
// for an Intel Mac and Linux on arm64 is: python-build-standalone's
// runtime, with the package from gallery-dl's commit and its dependencies'
// wheels unpacked into its site-packages, where an installer would put
// them (wheels are zips; a commit's files are as git archives them).  A
// pin's `drop` takes out of what `keep` kept what the tool never runs,
// such as the runtime's Tk and pip.
//
// A pin's `add` copies files of Arroxy's own into the tool beside upstream's
// (yt-dlp's site-proof provider), so the two are listed and updated
// together.  A tool pinned by `workspace` is Arroxy's own script, built from
// a package of this repository and the packages its lockfile pins (the
// `bgutils` minter): `pnpm deploy` copies its production dependencies,
// its entry has its types stripped to `<entry>.mjs`, and the one archive,
// plain JavaScript with its packages' notices, is listed for every
// platform; under a copyleft licence, its source is what that archive is
// built from (`workspace.ts`).

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";
import {
  type Build,
  decodeList,
  encodeList,
  isHost,
  isInsidePath,
  isRegion,
  type Platform,
  platforms,
  type Manifest,
  type Version,
} from "../../packages/manifest/src/manifest.ts";
import { sign } from "../../packages/manifest/src/sign.ts";
import { launch } from "../launch.ts";
import { packTarBr } from "../../packages/manifest/src/tar.ts";
import { consentAddingOnly, withPrevious } from "./previous.ts";
import { ordersOf } from "./orders.ts";
import { refusedPatterns } from "./refused.ts";
import {
  archiveCommit,
  type Asset,
  buildsOf,
  fetchCommit,
  isCopyleft,
  packSource,
  type Sources,
  withSources,
} from "./sources.ts";
import { mirrored as mirroredBy } from "./mirror.ts";
import { deployArgs, scriptSource, stageScript } from "./workspace.ts";

interface Pin {
  readonly assets: ReadonlyArray<Asset>;
  readonly strip?: number; // leading folders to drop, as tar's --strip-components
  readonly keep: ReadonlyArray<string>; // paths, `*` within the last part; "." keeps all
  readonly drop?: ReadonlyArray<string>; // of what `keep` kept, matched as it matches
  readonly files: { readonly [name: string]: string };
  readonly env?: { readonly [k: string]: string };
  readonly add?: { readonly [inTool: string]: string }; // from the repository's root
}
interface WorkspacePin {
  readonly workspace: string; // the package's folder
  readonly entry: string; // its script, under `src/`, without `.ts`
  readonly files: { readonly [name: string]: string };
}
type Pins = {
  readonly [tool: string]: {
    readonly version: string;
    readonly licence?: string; // SPDX
    readonly note?: string;
    readonly platforms?: { readonly [P in Platform]?: Pin };
  } & Partial<WorkspacePin>;
};
const root = path.resolve(import.meta.dirname, "../..");

const { values: args } = parseArgs({
  options: {
    key: { type: "string" },
    out: { type: "string" },
    pins: { type: "string", default: path.join(import.meta.dirname, "pins.json") },
    sources: { type: "string", default: path.join(import.meta.dirname, "sources.json") },
    "base-url": { type: "string" },
    platforms: { type: "string" },
    "print-hashes": { type: "boolean", default: false },
    quick: { type: "boolean", default: false },
    mirror: { type: "string" },
    previous: { type: "string" },
    pull: { type: "string" },
    "taken-down": { type: "string" },
    hosts: { type: "string" },
  },
});
const privateKey =
  args.key === undefined ? process.env["ARROXY_TOOLS_KEY"] : fs.readFileSync(args.key, "utf8");
// Kept from the processes it runs.
delete process.env["ARROXY_TOOLS_KEY"];
if (
  privateKey === undefined ||
  args.out === undefined ||
  !/^https?:\/\//.test(args["base-url"] ?? "")
) {
  console.error(
    "usage: build.ts --key <private.pem> --out <folder> --base-url <http(s) url> […], or the key in ARROXY_TOOLS_KEY",
  );
  process.exit(2);
}
const out = path.resolve(args.out);
const baseUrl = (args["base-url"] ?? "").replace(/\/$/, "");
const wanted = new Set(args.platforms?.split(",") ?? platforms);
const hosts = (args.hosts?.split(",") ?? []).map((h) => h.replace(/\/$/, ""));
if (!hosts.every(isHost) || (hosts.length === 0 && !args.quick && !args["print-hashes"])) {
  console.error(
    "--hosts takes http(s) folders, without a query, and only --quick may leave it out",
  );
  process.exit(2);
}
const pins = withSources(
  JSON.parse(fs.readFileSync(args.pins, "utf8")) as Pins,
  JSON.parse(fs.readFileSync(args.sources, "utf8")) as Sources,
);
const takenDown = args["taken-down"]?.split(",") ?? [];
if (takenDown.length > 0 && args.previous === undefined) {
  console.error("--taken-down carries tools from --previous's list, which it needs");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(out, ".work-"));

const sha256 = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const mirrored = (url: string) => mirroredBy(args.mirror, url);

const download = async (url: string, to: string) => {
  const res = await fetch(mirrored(url), { redirect: "follow" });
  if (!res.ok || res.body === null) throw new Error(`${url}: HTTP ${res.status}`);
  fs.writeFileSync(to, Buffer.from(await res.arrayBuffer()));
};

const unpack = (archive: string, into: string) => {
  fs.mkdirSync(into, { recursive: true });
  if (archive.endsWith(".zip")) {
    try {
      execFileSync("unzip", ["-q", archive, "-d", into], { stdio: "inherit" });
    } catch {
      execFileSync("bsdtar", ["-xf", archive, "-C", into], { stdio: "inherit" });
    }
  } else if (archive.endsWith(".whl"))
    // A wheel is a zip: its files go where an installer would put them.
    execFileSync("unzip", ["-q", archive, "-d", into], { stdio: "inherit" });
  else if (archive.endsWith(".tar.xz"))
    execFileSync("tar", ["-xJf", archive, "-C", into], { stdio: "inherit" });
  else if (/\.(?:tar\.gz|tgz)$/.test(archive))
    execFileSync("tar", ["-xzf", archive, "-C", into], { stdio: "inherit" });
  else if (archive.endsWith(".tar"))
    execFileSync("tar", ["-xf", archive, "-C", into], { stdio: "inherit" });
  else if (/\.(?:gz|bz2|xz|7z|rar)$/.test(archive))
    throw new Error(`unknown archive type: ${archive}`);
  // A bare executable, as gallery-dl's builds are: kept under its own name.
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
// archives them.  With `--print-hashes` a download's hash is printed
// instead, and a commit, which pins its own files, is skipped.  Answers
// false for a download pinned with no hash yet.
const fetchAsset = async (asset: Asset, i: number, here: string, raw: string, label: string) => {
  if (asset.into !== undefined && !isInsidePath(asset.into))
    throw new Error(`${label}: asset folder outside: ${asset.into}`);
  const into = path.join(raw, asset.into ?? ".");
  fs.mkdirSync(here, { recursive: true });
  if ("git" in asset) {
    if (args["print-hashes"]) return true;
    if (asset.paths.length === 0 || !asset.paths.every(isInsidePath))
      throw new Error(`${label}: ${asset.git} names no paths inside it`);
    console.error(`${label}: ${asset.git} ${asset.commit}`);
    const repo = fetchCommit(here, asset.git, asset.commit, (line) => console.error(line));
    const tar = path.join(here, `${i}.tar`);
    archiveCommit(repo, asset.commit, "", tar, asset.paths);
    unpack(tar, into);
    return true;
  }
  const file = path.join(here, `${i}-${path.basename(new URL(asset.url).pathname)}`);
  console.error(`${label}: ${asset.url}`);
  await download(asset.url, file);
  const got = sha256(file);
  if (args["print-hashes"]) {
    console.log(`${got}  ${asset.url}`);
    return true;
  }
  if (asset.sha256 === "TODO") {
    console.error(`  no pinned hash; it is ${got}`);
    return false;
  }
  if (got !== asset.sha256) throw new Error(`${asset.url}: SHA-256 ${got}, pinned ${asset.sha256}`);
  unpack(file, into);
  return true;
};

const list: Record<string, { versions: Array<Version>; licence?: string }> = {};
const licenceOf = (licence: string | undefined) => (licence === undefined ? {} : { licence });

// Where Arroxy's own recipe is, for SOURCES.txt.  It names no commit of
// Arroxy's, so a source file changes only when its pins do: the hosts serve
// one file under each name.
const recipe =
  "Arroxy repacks each build with scripts/tools/build.ts from the pins in scripts/tools/pins.json, in Arroxy's repository.";
// The same for a script of Arroxy's own, which it builds rather than
// repacks: from the folder its source part unpacks to.
const workspaceRecipe = (workspace: string, entry: string) =>
  `Arroxy builds it with scripts/tools/build.ts from the pin in scripts/tools/pins.json, in Arroxy's repository (scripts/tools/workspace.ts): pnpm deploy --prod --config.node-linker=hoisted of ${workspace} writes package.json, pnpm-lock.yaml and src/${entry}.ts as the first part holds them, and installs the packages that lockfile pins in node_modules; then src/${entry}.ts with its types stripped (Node's module.stripTypeScriptTypes) is ${entry}.mjs, beside node_modules, a package.json of {"type":"module"}, Arroxy's LICENSE as LICENSE.txt and THIRD_PARTY_NOTICES.txt, the licence and notice files of each package in node_modules.`;
const sourceOf = (
  source: { readonly name: string; readonly sha256: string; readonly size: number } | undefined,
) =>
  source === undefined
    ? {}
    : { source: { url: `${baseUrl}/${source.name}`, sha256: source.sha256, size: source.size } };
let missingHashes = false;

// Builds a workspace pin's archive once, in `here`.
const buildWorkspace = async (tool: string, version: string, pin: WorkspacePin, here: string) => {
  const stage = path.join(here, "stage");
  const deployed = path.join(here, "deployed");
  const pkg = JSON.parse(
    fs.readFileSync(path.join(root, pin.workspace, "package.json"), "utf8"),
  ) as { readonly name: string };
  const deploy = launch("pnpm", deployArgs({ name: pkg.name, deployed, mirror: args.mirror }));
  execFileSync(deploy.file, deploy.args, { cwd: root, stdio: "inherit", shell: deploy.shell });
  const licence = path.join(root, "LICENSE");
  stageScript({ deployed, entry: pin.entry, licence, stage });
  for (const rel of Object.values(pin.files))
    if (!fs.statSync(path.join(stage, rel), { throwIfNoEntry: false })?.isFile())
      throw new Error(`${tool}: no ${rel} in the build`);
  const name = `${tool}-${version}-any.tar.br`;
  await packTarBr(stage, path.join(out, name), args.quick ? "quick" : "best", true);
  const own = path.join(here, "own");
  scriptSource({ deployed, entry: pin.entry, licence, to: own });
  return {
    build: {
      url: `${baseUrl}/${name}`,
      sha256: sha256(path.join(out, name)),
      size: fs.statSync(path.join(out, name)).size,
      files: pin.files,
    } satisfies Build,
    own,
    archive: name,
  };
};

for (const [tool, pinned] of Object.entries(pins)) {
  if (takenDown.includes(tool)) continue;
  const builds: { [P in Platform]?: Build } = {};
  if (pinned.workspace !== undefined && pinned.entry !== undefined && pinned.files !== undefined) {
    if (args["print-hashes"]) continue;
    const here = path.join(work, tool);
    const { build, own, archive } = await buildWorkspace(
      tool,
      pinned.version,
      { workspace: pinned.workspace, entry: pinned.entry, files: pinned.files },
      here,
    );
    for (const platform of platforms) if (wanted.has(platform)) builds[platform] = build;
    const source =
      args.quick || !isCopyleft(pinned.licence ?? "")
        ? undefined
        : await packSource({
            tool,
            version: pinned.version,
            ...licenceOf(pinned.licence),
            pin: { note: pinned.note ?? "", items: pinned.source?.items ?? [] },
            builds: Object.fromEntries(
              platforms.map((p) => [p, { archive, assets: [], added: {} }]),
            ),
            recipe: workspaceRecipe(pinned.workspace, pinned.entry),
            own: {
              folder: own,
              what: `Arroxy's package ${pinned.workspace}, as pnpm deploy writes it, what the archive is built from: its package.json with each dependency's version, pnpm-lock.yaml, which pins every package it installs, src/${pinned.entry}.ts and Arroxy's LICENSE`,
            },
            work: fs.mkdtempSync(path.join(work, `${tool}-source-`)),
            out,
            download,
            log: (line) => console.error(line),
          });
    list[tool] = {
      versions: [{ version: pinned.version, platforms: builds, ...sourceOf(source) }],
      ...licenceOf(pinned.licence),
    };
    continue;
  }
  if (!args.quick && pinned.source === undefined && isCopyleft(pinned.licence ?? ""))
    throw new Error(`${tool} comes under ${pinned.licence}, yet sources.json has no source for it`);
  for (const platform of platforms) {
    const pin = pinned.platforms?.[platform];
    if (pin === undefined || !wanted.has(platform)) continue;
    const here = path.join(work, tool, platform);
    const raw = path.join(here, "raw");
    for (const [i, asset] of pin.assets.entries())
      if (!(await fetchAsset(asset, i, here, raw, `${tool} ${platform}`))) missingHashes = true;
    if (args["print-hashes"] || missingHashes) continue;
    const stage = path.join(here, "stage");
    fs.mkdirSync(stage);
    keep(stripped(raw, pin.strip ?? 0), pin.keep, stage);
    drop(stage, pin.drop ?? []);
    for (const [inTool, from] of Object.entries(pin.add ?? {})) {
      if (!isInsidePath(inTool)) throw new Error(`added file outside: ${inTool}`);
      fs.cpSync(path.join(root, from), path.join(stage, inTool), { recursive: true });
    }
    for (const rel of Object.values(pin.files))
      if (!fs.statSync(path.join(stage, rel), { throwIfNoEntry: false })?.isFile())
        throw new Error(`${tool} ${platform}: no ${rel} among the kept files`);
    const name = `${tool}-${pinned.version}-${platform}.tar.br`;
    await packTarBr(
      stage,
      path.join(out, name),
      args.quick ? "quick" : "best",
      !platform.startsWith("win32"),
    );
    builds[platform] = {
      url: `${baseUrl}/${name}`,
      sha256: sha256(path.join(out, name)),
      size: fs.statSync(path.join(out, name)).size,
      files: pin.files,
      ...(pin.env === undefined ? {} : { env: pin.env }),
    };
  }
  if (args["print-hashes"]) {
    for (const item of pinned.source?.items ?? [])
      if ("url" in item) {
        const file = path.join(work, tool, item.path);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await download(item.url, file);
        console.log(`${sha256(file)}  ${item.url}`);
      }
    continue;
  }
  if (missingHashes) continue;
  const source =
    pinned.source === undefined || args.quick
      ? undefined
      : await packSource({
          tool,
          version: pinned.version,
          ...licenceOf(pinned.licence),
          pin: pinned.source,
          builds: buildsOf(tool, pinned.version, pinned.platforms ?? {}),
          recipe,
          work: fs.mkdtempSync(path.join(work, `${tool}-source-`)),
          out,
          download,
          log: (line) => console.error(line),
        });
  list[tool] = {
    versions: [
      {
        version: pinned.version,
        platforms: builds,
        ...sourceOf(source),
      },
    ],
    ...licenceOf(pinned.licence),
  };
}
fs.rmSync(work, { recursive: true, force: true });
if (args["print-hashes"]) process.exit(0);
if (missingHashes) {
  console.error("pins.json has TODO hashes; fill them in and run again");
  process.exit(1);
}

// The places beyond the core's own where it asks before it reports, which
// only ever grows: every list carries them all (`consentAddingOnly`).
const consentRegions: ReadonlyArray<string> = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "consent-regions.json"), "utf8"),
);
// A code a core would skip when it reads the list never reaches a signature.
const unreadable = consentRegions.filter(
  (r) => !isRegion(r) || consentRegions.indexOf(r) !== consentRegions.lastIndexOf(r),
);
if (unreadable.length > 0) {
  console.error(`consent-regions.json: not two capitals each, once: ${unreadable.join(", ")}`);
  process.exit(1);
}
const publicKey = crypto.createPublicKey(privateKey).export({ type: "spki", format: "pem" });

const now = Date.now();
const manifest: Manifest = {
  format: 1,
  sequence: Math.floor(now / 1000),
  expires: new Date(now + 30 * 86_400_000).toISOString(),
  hosts,
  tools:
    args.previous === undefined
      ? list
      : withPrevious({
          dir: path.resolve(args.previous),
          publicKey: publicKey.toString(),
          built: list,
          pulled: args.pull?.split(",") ?? [],
          takenDown,
          out,
          baseUrl,
        }),
  refused: refusedPatterns(),
  orders: ordersOf(),
  consentRegions:
    args.previous === undefined
      ? consentRegions
      : consentAddingOnly(path.resolve(args.previous), publicKey.toString(), consentRegions),
};
const bytes = encodeList(manifest);
const decoded = decodeList(bytes);
if (decoded._tag === "bad" || decoded.list.hosts.join() !== hosts.join())
  throw new Error("the list doesn't decode to the hosts it was built with");
fs.writeFileSync(path.join(out, "manifest.json"), bytes);
fs.writeFileSync(path.join(out, "manifest.json.sig"), sign(bytes, privateKey));
console.error(`wrote ${path.join(out, "manifest.json")}`);
