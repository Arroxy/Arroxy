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
//     [--mirror <url>] [--previous <folder> [--pull <tool>@<version>,…] [--as-listed <tool>,…]]
//     [--hosts <url>,…]
//   … --unsigned --public-key <public.pem> … in place of --key
//
// `--unsigned` writes the list with no signature, for publish.ts to sign once
// its builds are tested, so a build never holds the key; `--public-key` is then
// the key `--previous`'s list is checked with.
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
// versions it must not carry, for a build back to a version it didn't list,
// as it never carries one that list says was withdrawn.
// Each archive and source file is named by all its bytes come from
// (`inputs.ts`), and one that list names is taken from the folder rather
// than built, so a publish that bumps one tool builds only that tool.
// Before anything is fetched, each source part it will pack is checked
// (`checkParts`), so a part that can't be fetched fails it in minutes.
// Archives pack side by side, one per core, as many as libuv's threads
// allow (`UV_THREADPOOL_SIZE`, which update.ts sets); sources after them,
// one at a time.
// `--as-listed` names tools built for none of the platforms and carried as
// that list names them: those `taken-down.json` names, and every tool a run
// that updates one tool leaves alone (update.ts).
//
// A tool with a source in `--sources` (one whose builds' licence is
// copyleft) gets its Corresponding Source packed beside its builds as
// `<tool>-<version>-source-<key>.tar` and listed as the version's `source`
// (`sources.ts`), unless `--quick`: a dev or CI cache serves no one.  A
// tool's `licence` (SPDX) is listed with it, and one under a GPL, LGPL or
// MPL with no `source` fails the build.
//
// An asset's `into` is the folder of the build it unpacks into, so one
// build can be put together from several upstream parts, as gallery-dl's
// is: a Python runtime, with gallery-dl's wheel and its dependencies'
// unpacked where that runtime looks for modules (wheels are zips).  A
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
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";
import {
  type Build,
  decodeList,
  encodeList,
  isHost,
  isRegion,
  type Platform,
  platforms,
  type Manifest,
  type Version,
} from "../../packages/manifest/src/manifest.ts";
import { sign } from "../../packages/manifest/src/sign.ts";
import { launch } from "../launch.ts";
import { packTarBr } from "../../packages/manifest/src/tar.ts";
import { inputsName, treeHash } from "./inputs.ts";
import { fetched } from "./fetch.ts";
import {
  consentAddingOnly,
  servedFiles,
  servedSources,
  withdrawnIn,
  withPrevious,
} from "./previous.ts";
import { type PublishedParts, publishedParts } from "./published.ts";
import { ordersOf } from "./orders.ts";
import { refusedPatterns } from "./refused.ts";
import {
  buildsOf,
  checkParts,
  isCopyleft,
  packSource,
  partOf,
  type SourceOf,
  type Sources,
  sourceName,
  withSources,
} from "./sources.ts";
import { type Pin, printHashes, stageBuild } from "./stage.ts";
import { deployArgs, scriptSource, stageScript } from "./workspace.ts";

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
    "as-listed": { type: "string" },
    unsigned: { type: "boolean", default: false },
    "public-key": { type: "string" },
    hosts: { type: "string" },
  },
});
const privateKey = args.key === undefined ? undefined : fs.readFileSync(args.key, "utf8");
if (
  (privateKey === undefined) !== args.unsigned ||
  args.unsigned !== (args["public-key"] !== undefined) ||
  args.out === undefined ||
  !/^https?:\/\//.test(args["base-url"] ?? "")
) {
  console.error(
    "usage: build.ts --key <private.pem> | --unsigned --public-key <public.pem> --out <folder> --base-url <http(s) url> […]",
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
const asListed = args["as-listed"]?.split(",") ?? [];
if (asListed.length > 0 && args.previous === undefined) {
  console.error("--as-listed carries tools from --previous's list, which it needs");
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(out, ".work-"));

const sha256 = (file: string) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const { mirror } = args;
const pinned = !args["print-hashes"];
const download = async (url: string, to: string) =>
  fs.writeFileSync(
    to,
    await fetched(url, async (a) => Buffer.from(await a.arrayBuffer()), { mirror, pinned }),
  );

const licenceOf = (licence: string | undefined) => (licence === undefined ? {} : { licence });

// Where Arroxy's own recipe is, for SOURCES.txt.  It names no commit of
// Arroxy's, so a source file changes only when its pins do.
const recipe =
  "Arroxy repacks each build with scripts/tools/build.ts from the pins in scripts/tools/pins.json, in Arroxy's repository.";
// The same for a script of Arroxy's own, which it builds rather than
// repacks: from the folder its source part unpacks to.
const workspaceRecipe = (workspace: string, entry: string) =>
  `Arroxy builds it with scripts/tools/build.ts from the pin in scripts/tools/pins.json, in Arroxy's repository (scripts/tools/workspace.ts): pnpm deploy --prod --config.node-linker=hoisted of ${workspace} writes package.json, pnpm-lock.yaml and src/${entry}.ts as the first part holds them, and installs the packages that lockfile pins in node_modules; then src/${entry}.ts with its types stripped (Node's module.stripTypeScriptTypes) is ${entry}.mjs, beside node_modules, a package.json of {"type":"module"}, Arroxy's LICENSE as LICENSE.txt and THIRD_PARTY_NOTICES.txt, the licence and notice files of each package in node_modules.`;

// Stages a workspace pin's archive in `<here>/stage` and its own source in
// `<here>/own`.
const buildWorkspace = (tool: string, pin: WorkspacePin, here: string) => {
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
  const own = path.join(here, "own");
  scriptSource({ deployed, entry: pin.entry, licence, to: own });
  return { stage, own };
};

if (args["print-hashes"]) {
  for (const [tool, pinned] of Object.entries(pins)) {
    if (asListed.includes(tool) || pinned.workspace !== undefined) continue;
    for (const platform of platforms) {
      const pin = pinned.platforms?.[platform];
      if (pin === undefined || !wanted.has(platform)) continue;
      const here = path.join(work, tool, platform);
      await printHashes({ pin, here, download, label: `${tool} ${platform}` });
    }
    for (const item of pinned.source?.items ?? [])
      if ("url" in item) {
        const file = path.join(work, tool, item.path);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await download(item.url, file);
        console.log(`${sha256(file)}  ${item.url}`);
      }
  }
  fs.rmSync(work, { recursive: true, force: true });
  process.exit(0);
}

const packing = args.quick ? "quick" : "best";
const publicKey =
  privateKey === undefined
    ? fs.readFileSync(args["public-key"] ?? "", "utf8")
    : crypto.createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
// The files the hosts serve already, taken rather than built again.
const served =
  args.previous === undefined
    ? { take: () => undefined, listed: () => undefined }
    : servedFiles(path.resolve(args.previous), publicKey, out);
const take = served.take;
// The parts of a tool's source the hosts serve already, each tool's read once.
const partsServed = new Map<string, PublishedParts>();
const published = (tool: string): PublishedParts => {
  const known = partsServed.get(tool);
  if (known !== undefined) return known;
  const parts = publishedParts(
    args.previous === undefined ? [] : servedSources(path.resolve(args.previous), publicKey, tool),
  );
  partsServed.set(tool, parts);
  return parts;
};
// A file just built, its hash and size.  One the served list names under
// the same name must be the same bytes: if not, something its bytes come
// from is missing from its name (`inputs.ts`), and a later build would take
// the old file for the new.
const made = (name: string) => {
  const f = { sha256: sha256(path.join(out, name)), size: fs.statSync(path.join(out, name)).size };
  const listed = served.listed(name);
  if (listed !== undefined && listed !== f.sha256)
    throw new Error(
      `${name} built to other bytes than the hosts' list names under that name: what changed isn't in its name (inputs.ts)`,
    );
  return f;
};

// An archive's name: its tool, version and platform, and all its bytes
// come from besides the recipe, Arroxy's added files by their content.
const archiveName = (tool: string, version: string, platform: Platform, pin: Pin) =>
  inputsName(`${tool}-${version}-${platform}`, ".tar.br", {
    // `env` goes to the list only, not the archive.
    pin: { ...pin, env: undefined },
    added: Object.fromEntries(
      Object.entries(pin.add ?? {}).map(([inTool, from]) => [
        inTool,
        treeHash(path.join(root, from)),
      ]),
    ),
    packing,
  });

// Runs at most `n` jobs at once, the rest in the order given.
const pool = (n: number) => {
  let free = n;
  const waiting: Array<() => void> = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await job();
    } finally {
      const go = waiting.shift();
      if (go === undefined) free++;
      else go();
    }
  };
};
// Brotli packs one archive on one thread, so archives pack side by side,
// one per core, as far as libuv's pool, which runs them, has threads:
// update.ts gives it one per core.
const packs = pool(
  Math.min(os.availableParallelism(), Number(process.env["UV_THREADPOOL_SIZE"] ?? 4) || 4),
);

// Each tool's entry, in the pins' order; its builds and source fill in as
// they are taken or made.
interface Entry {
  readonly version: string;
  readonly licence?: string;
  readonly builds: { [P in Platform]?: Build };
  source?: { readonly name: string; readonly sha256: string; readonly size: number };
}
const entries = new Map<string, Entry>();
const toBuild: Array<{ tool: string; platform: Platform; pin: Pin; name: string }> = [];
const toPack: Array<SourceOf> = [];
const workspaces: Array<
  [
    string,
    WorkspacePin & { readonly version: string; readonly licence?: string; readonly note?: string },
  ]
> = [];

for (const [tool, pinned] of Object.entries(pins)) {
  if (asListed.includes(tool)) continue;
  if (pinned.workspace !== undefined && pinned.entry !== undefined && pinned.files !== undefined) {
    workspaces.push([
      tool,
      { ...pinned, workspace: pinned.workspace, entry: pinned.entry, files: pinned.files },
    ]);
    continue;
  }
  if (!args.quick && pinned.source === undefined && isCopyleft(pinned.licence ?? ""))
    throw new Error(`${tool} comes under ${pinned.licence}, yet sources.json has no source for it`);
  const entry: Entry = {
    builds: {},
    version: pinned.version,
    ...licenceOf(pinned.licence),
  };
  entries.set(tool, entry);
  const pinnedPlatforms = pinned.platforms ?? {};
  const names = Object.fromEntries(
    Object.entries(pinnedPlatforms).map(([platform, pin]) => [
      platform,
      archiveName(tool, pinned.version, platform as Platform, pin),
    ]),
  ) as { [P in Platform]?: string };
  for (const platform of platforms) {
    const pin = pinnedPlatforms[platform];
    const name = names[platform];
    if (pin === undefined || name === undefined || !wanted.has(platform)) continue;
    const taken = take(name);
    if (taken === undefined) toBuild.push({ tool, platform, pin, name });
    else {
      console.error(`${tool} ${platform}: ${name}, as the hosts serve it`);
      entry.builds[platform] = buildOf(name, taken, pin);
    }
  }
  if (pinned.source === undefined || args.quick) continue;
  const source: SourceOf = {
    tool,
    version: pinned.version,
    ...licenceOf(pinned.licence),
    pin: pinned.source,
    builds: buildsOf(pinnedPlatforms, (platform) => names[platform] ?? ""),
    recipe,
  };
  const name = sourceName(source);
  const taken = take(name);
  if (taken === undefined) toPack.push(source);
  else {
    console.error(`${tool} source: ${name}, as the hosts serve it`);
    entry.source = { name, ...taken };
  }
}

function buildOf(
  name: string,
  f: { readonly sha256: string; readonly size: number },
  pin: { readonly files: Pin["files"]; readonly env?: Pin["env"] },
): Build {
  return {
    url: `${baseUrl}/${name}`,
    sha256: f.sha256,
    size: f.size,
    files: pin.files,
    ...(pin.env === undefined ? {} : { env: pin.env }),
  };
}

// Before anything is fetched or built: each source this build packs can be
// fetched, so one that can't costs minutes, not the builds' hour.  Asked once
// each: `checkParts` asks again itself.
const reach = (url: string) =>
  fetched(url, async (a) => a.body?.cancel(), {
    mirror,
    pinned,
    rounds: 1,
    headers: { range: "bytes=0-0" },
  });
const unreachable = (
  await Promise.allSettled(
    [
      ...toPack.map((s) => ({ tool: s.tool, pin: s.pin })),
      ...workspaces.flatMap(([tool, p]) => {
        const pin = pins[tool]?.source;
        return args.quick || pin === undefined || !isCopyleft(p.licence ?? "")
          ? []
          : [{ tool, pin }];
      }),
    ].map(({ tool, pin }) => {
      const items = pin.items.filter((item) => !published(tool).has(partOf(tool, item)));
      return checkParts({ tool, pin: { ...pin, items }, reach });
    }),
  )
).flatMap((r) => (r.status === "rejected" ? [String((r.reason as Error).message)] : []));
if (unreachable.length > 0) {
  fs.rmSync(work, { recursive: true, force: true });
  console.error(`${unreachable.join("\n")}\nnothing was fetched or built`);
  process.exit(1);
}

const packed: Array<Promise<void>> = [];
// A script of Arroxy's own is built to see what it is made of: what pnpm
// deploy installs is pinned by the lockfile, not by any file read before.
for (const [tool, pinned] of workspaces) {
  const here = path.join(work, tool);
  const { stage, own } = buildWorkspace(tool, pinned, here);
  const name = inputsName(`${tool}-${pinned.version}-any`, ".tar.br", {
    stage: treeHash(stage),
    packing,
  });
  const entry: Entry = {
    builds: {},
    version: pinned.version,
    ...licenceOf(pinned.licence),
  };
  entries.set(tool, entry);
  const whenPacked = (() => {
    const taken = take(name);
    if (taken !== undefined) {
      console.error(`${tool}: ${name}, as the hosts serve it`);
      return Promise.resolve(taken);
    }
    return packs(async () => {
      console.error(`${tool}: packing ${name}`);
      await packTarBr(stage, path.join(out, name), packing, true);
      return made(name);
    });
  })();
  packed.push(
    whenPacked.then((f) => {
      const build = buildOf(name, f, pinned);
      for (const platform of platforms) if (wanted.has(platform)) entry.builds[platform] = build;
    }),
  );
  if (args.quick || !isCopyleft(pinned.licence ?? "")) continue;
  const source: SourceOf = {
    tool,
    version: pinned.version,
    ...licenceOf(pinned.licence),
    pin: { note: pinned.note ?? "", items: pins[tool]?.source?.items ?? [] },
    builds: Object.fromEntries(platforms.map((p) => [p, { archive: name, assets: [], added: {} }])),
    recipe: workspaceRecipe(pinned.workspace, pinned.entry),
    own: {
      folder: own,
      what: `Arroxy's package ${pinned.workspace}, as pnpm deploy writes it, what the archive is built from: its package.json with each dependency's version, pnpm-lock.yaml, which pins every package it installs, src/${pinned.entry}.ts and Arroxy's LICENSE`,
    },
  };
  const sourceFile = sourceName(source);
  const taken = take(sourceFile);
  if (taken === undefined) toPack.push(source);
  else {
    console.error(`${tool} source: ${sourceFile}, as the hosts serve it`);
    entry.source = { name: sourceFile, ...taken };
  }
}
let missingHashes = false;
for (const { tool, platform, pin, name } of toBuild) {
  const here = path.join(work, tool, platform);
  const stage = await stageBuild({ pin, here, root, download, label: `${tool} ${platform}` });
  // Every TODO hash is said before the build fails; nothing more is packed.
  if (stage === undefined || missingHashes) {
    missingHashes = true;
    continue;
  }
  const entry = entries.get(tool)!;
  packed.push(
    packs(async () => {
      console.error(`${tool} ${platform}: packing ${name}`);
      await packTarBr(stage, path.join(out, name), packing, !platform.startsWith("win32"));
      fs.rmSync(here, { recursive: true, force: true });
      entry.builds[platform] = buildOf(name, made(name), pin);
    }),
  );
}
if (missingHashes) {
  fs.rmSync(work, { recursive: true, force: true });
  console.error("pins.json has TODO hashes; fill them in and run again");
  process.exit(1);
}
await Promise.all(packed);
// One at a time, after the archives: packing a source runs git and svn,
// which hold up everything else in this process while they run.
for (const source of toPack) {
  const made = await packSource({
    ...source,
    work: fs.mkdtempSync(path.join(work, `${source.tool}-source-`)),
    out,
    download,
    published: published(source.tool),
    log: (line) => console.error(line),
  });
  const entry = entries.get(source.tool);
  if (entry !== undefined) entry.source = made;
}
fs.rmSync(work, { recursive: true, force: true });

const built: Record<string, { versions: Array<Version>; licence?: string }> = Object.fromEntries(
  Object.keys(pins).flatMap((tool) => {
    const e = entries.get(tool);
    if (e === undefined) return [];
    // Platforms in the list's order, whatever order they were made in.
    const builds = Object.fromEntries(
      platforms.flatMap((p) => (e.builds[p] === undefined ? [] : [[p, e.builds[p]]])),
    );
    return [
      [
        tool,
        {
          versions: [
            {
              version: e.version,
              platforms: builds,
              ...(e.source === undefined
                ? {}
                : {
                    source: {
                      url: `${baseUrl}/${e.source.name}`,
                      sha256: e.source.sha256,
                      size: e.source.size,
                    },
                  }),
            },
          ],
          ...licenceOf(e.licence),
        },
      ],
    ];
  }),
);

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
const withdrawn =
  args.previous === undefined ? [] : withdrawnIn(path.resolve(args.previous), publicKey);
const now = Date.now();
const manifest: Manifest = {
  format: 1,
  sequence: Math.floor(now / 1000),
  expires: new Date(now + 30 * 86_400_000).toISOString(),
  hosts,
  tools:
    args.previous === undefined
      ? built
      : withPrevious({
          dir: path.resolve(args.previous),
          publicKey,
          built,
          pulled: [...(args.pull?.split(",") ?? []), ...withdrawn],
          asListed,
          out,
          baseUrl,
        }),
  refused: refusedPatterns(),
  orders: ordersOf(),
  consentRegions:
    args.previous === undefined
      ? consentRegions
      : consentAddingOnly(path.resolve(args.previous), publicKey, consentRegions),
  ...(withdrawn.length === 0 ? {} : { withdrawn }),
};
const bytes = encodeList(manifest);
const decoded = decodeList(bytes);
if (decoded._tag === "bad" || decoded.list.hosts.join() !== hosts.join())
  throw new Error("the list doesn't decode to the hosts it was built with");
fs.writeFileSync(path.join(out, "manifest.json"), bytes);
if (privateKey !== undefined)
  fs.writeFileSync(path.join(out, "manifest.json.sig"), sign(bytes, privateKey));
console.error(`wrote ${path.join(out, "manifest.json")}`);
