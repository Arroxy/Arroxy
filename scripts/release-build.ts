// The release build's steps, each run by a job of a release workflow
// for the release gate: every package a release lists, built on
// its OS's runner from one commit, waits with what the gate needs beside
// it as the files of one draft release, which the gate runner downloads.
// A draft makes no tag and publishes nothing.  On GitHub
// (`.github/workflows/release.yml`) the build signs, and a release's draft
// is the one the maintainer publishes once the gate passed; the private
// Forgejo's `release.yml` makes keyless dry runs until the history rewrite
// (`release-host.ts` speaks to either).  Forgejo 15 has no API for a run's
// Actions artifacts, so they can't be where the files wait.
//
//   node scripts/release-build.ts draft [<prefix>] [--version <v>] [--feed <url>]
//       makes the run's draft release of the checked-out commit and sets
//       `id=<its id>` in the step's outputs: `v<version>` once published
//       for a GitHub build naming the shipping feed, after checking no such
//       tag exists; `<prefix><run number>`
//       otherwise (`release-build-` by default, the mutation run's
//       `mutants-`).  On GitHub it first fetches the tools list
//       (scripts/tools/shipped.ts) and refuses one a release can't carry,
//       then puts it on the draft; for a release's own draft it also
//       refuses a commit whose contract isn't the one `released.json`
//       saved (contract-check `--released`), that has no saved database of
//       the version's (saved-databases.ts `--released`), no release notes
//       for it (release-notes.ts `check <version>`), a text that waits for
//       its translation (i18n.ts `check --release`) or a README that shows
//       an older Arroxy or is behind in a language (readme-check.ts
//       `--release`), which needs the install
//   node scripts/release-build.ts tools <folder>
//       writes the tools folder this run's packages carry from the list
//       on the draft RELEASE_ID names, with `shipped.json`'s key
//   node scripts/release-build.ts build [--release --tools <folder>] [--session <file>] --version <v> [--feed <url>] --out <folder>
//       builds this OS's packages (packages/shell/package/packages.ts) for
//       every architecture the table lists, in one build, naming `--feed` as their feed
//       (build.ts's default without it), and stages what goes on the draft
//       in <folder>/draft.  `--release` is build.ts's release mode, which
//       signs with the keys in the environment, checks what it signed as
//       macOS will, and carries the tools folder `--tools` names; Windows
//       packages carry the shell's native module `--session` names, which a
//       Windows release must
//   node scripts/release-build.ts upload <folder>
//       puts every file in <folder> on the draft RELEASE_ID names
//   node scripts/release-build.ts session <file>
//       writes to <file> the shell's native module, `session.node`, which
//       GitHub's session job built and put on the draft RELEASE_ID names
//       for the Windows build, the only one whose packages carry it
//   node scripts/release-build.ts sums
//       merges the draft's per-OS sums into `SHA256SUMS` and `SHA256SUMS-gate`
//       and deletes the parts and the native module; on GitHub only: on
//       Forgejo the gate merges a dry run's parts once downloaded, and the
//       module goes to the Windows build as an artifact of the run
//       (.forgejo/workflows/release.yml says why)
//   node scripts/release-build.ts publish-check <tag> <commit> <folder>
//       on GitHub, with the commit and the folder the gate tested: that
//       the release or draft names that commit and holds exactly the files
//       `SHA256SUMS` lists and itself, each with GitHub's digest equal to
//       the gate's, and that each feed file names only files beside it
//       (`feedProblems`), and that old Arroxy's updater can take it: a stable
//       version above 0.7.4 that each feed file gives, with each listed
//       file's own size and SHA-512 (`oldArroxyProblems`); once published,
//       also that it is immutable and that
//       `gh release verify` and `verify-asset` attest it and each file
//   node scripts/release-build.ts feed <tag> [--dry-run]
//       on GitHub, once release <tag> is a full one, not a pre-release:
//       checks it is immutable and, unless the workflow was started by
//       hand, not older than the one the feed holds, downloads each file
//       `SHA256SUMS` lists, checks it against the sums and GitHub's
//       attestation, checks the feed files name only files beside them,
//       and puts them in the update feed's store (`FEED_URL` and
//       `FEED_STORE_TOKEN` in the environment): first the Flatpak repo,
//       unpacked, at its `flatpak/`, with the descriptors that install
//       from it, then every other file but the redirect for old Arroxy's
//       repo, installers included, the feed files last; then checks the
//       feed serves each file as put.  With `--dry-run` it needs neither
//       variable and puts nothing: it names each file it would put, in
//       order, and whether the feed serves the same bytes now
//   node scripts/release-build.ts channels <tag>
//       on GitHub, once release <tag> is published: checks it is
//       immutable and GitHub attests its `SHA256SUMS`, then writes Scoop's
//       manifest and Homebrew's cask from it (scripts/channels.ts) in the
//       bucket and the tap beside the release's repository, with
//       `PUBLISH_TOKEN`, which may write only those
//
// On the draft: each package's file, its `.blockmap` and its OS's feed
// file (`latest*.yml`), and from the Linux job the Flatpak's repo as
// `Arroxy-flatpak-repo.tar` and, in a release, the summary that sends old
// Arroxy's Flatpak installs here as `Arroxy-flatpak-redirect.tar`, listed
// in `SHA256SUMS` as `sha256sum` prints and checks them: the files a
// release publishes.  Beside them, for the gate
// only and listed in `SHA256SUMS-gate`, from the Linux job:
// `journey.mjs`, the journey bundle that speaks this commit's contract
// (packages/journey/build.ts), `packages.json`, this commit's package
// table, which the gate judges this commit's update answers by, and each
// package's install, uninstall and left scripts
// (packages/shell/package/install.ts), by which the gate installs it; on
// GitHub, the tools list the packages carry and its signature.
// `publish-check` refuses a draft that still holds them.  Until `sums`, a
// GitHub build's draft also holds `session.node`, the Windows packages'
// native module, listed in neither sums.
//
// The steps read the host, the repository, the token and the run from the
// environment a GitHub or Forgejo job gives them (`GITHUB_TOKEN` passed
// in).  Only `build` and a release's `draft` need the packages' install;
// the other steps run without it, so nothing this file imports at its top
// may need it.

import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  FLATPAK_REDIRECT,
  FLATPAK_REPO,
  repoDescriptors,
} from "../packages/shell/package/flatpak.ts";
import { RELEASE_FEED } from "../packages/shell/package/config.ts";
import type { Script, Scripts } from "../packages/shell/package/install.ts";
import { type Os, type Package, PACKAGES } from "../packages/shell/package/packages.ts";
import { PRODUCT_NAME } from "../packages/shell/src/identity.ts";
import { caskVersion, homebrewCask, refuseOlder, scoopManifest, wingetLocale } from "./channels.ts";
import { git } from "./git.ts";
import { type Asset, type Release, releaseHost } from "./release-host.ts";
import { httpRun, servedHost, store } from "./tools/hosts.ts";
import * as tools from "./tools/shipped.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

/**
 * The draft's layout, which the gate runner reads by these names: the
 * draft's tag is `DRAFT` and the run's number; `SUMS` lists the files a
 * release publishes and `GATE_SUMS` the rest; `JOURNEY` is the journey bundle,
 * `TABLE` the package table as JSON, and `scriptFile` names a package's
 * scripts.
 */
export const DRAFT = "release-build-";
/**
 * The shell's native module on a GitHub build's draft, from its build until
 * `sums`: an input of the Windows packages, which carry it inside, so it
 * ships on its own neither in a release nor in the gate's files.
 */
export const SESSION_MODULE = "session.node";
export const SUMS = "SHA256SUMS";
export const GATE_SUMS = "SHA256SUMS-gate";
export const JOURNEY = "journey.mjs";
export const TABLE = "packages.json";
export const TOOLS_LIST = `tools-${tools.LIST}`;
export const TOOLS_SIG = `tools-${tools.SIG}`;
/**
 * The Linux build's signed Flatpak repo, `repo/` in a tar, which the feed
 * step serves at the feed's `flatpak/` beside its descriptors.
 */
export const FLATPAK_REPO_TAR = "Arroxy-flatpak-repo.tar";
/**
 * A release's summary for old Arroxy's Flatpak repo (flatpak.ts
 * `buildRedirect`), `repo/summary*` and `repo/summaries/` in a tar, which
 * the maintainer puts over the old repo's own to send its installs here.
 */
export const FLATPAK_REDIRECT_TAR = "Arroxy-flatpak-redirect.tar";
/**
 * The draft's file holding the `which` script, in `shell`, of the package
 * whose file is `file`: `<file>.<which>.sh`, or `.ps1` for PowerShell's.
 */
export const scriptFile = (file: string, which: keyof Scripts, shell: Script["shell"]) =>
  `${file}.${which}.${shell === "bash" ? "sh" : "ps1"}`;

/** Whether `name` is an update feed's file, `latest.yml` or a channel's, per OS. */
const isFeedFile = (name: string) => /^(latest|beta)(-[a-z]+)?\.yml$/.test(name);

/**
 * The files of one build's output `listing` that go on the draft: each of
 * `packages`' files, which must be there, its `.blockmap` where the
 * packager wrote one, and the feed file.
 */
export const shipped = (
  packages: ReadonlyArray<Package>,
  listing: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const there = new Set(listing);
  const missing = packages.filter((p) => !there.has(p.file)).map((p) => p.file);
  if (missing.length > 0) throw new Error(`the build made no ${missing.join(", ")}`);
  return [
    ...packages.flatMap((p) => [p.file, `${p.file}.blockmap`].filter((f) => there.has(f))),
    ...listing.filter(isFeedFile),
  ];
};

/**
 * Puts in `draft` the files only the gate reads that come from this commit
 * rather than one OS's build: `journey`, the journey bundle, as `JOURNEY`,
 * the package table as `TABLE`, and each package's scripts by
 * `scriptFile`.  Answers their sums for `GATE_SUMS`.
 */
export const stageGate = async (draft: string, journey: string) => {
  fs.copyFileSync(journey, path.join(draft, JOURNEY));
  fs.writeFileSync(path.join(draft, TABLE), `${JSON.stringify(PACKAGES, null, 2)}\n`);
  const names = [JOURNEY, TABLE];
  // Here rather than at the top: the scripts read the shell's workspace
  // packages, and only the build's job installs them.
  const { scriptsOf } = await import("../packages/shell/package/install.ts");
  for (const p of PACKAGES) {
    const scripts = scriptsOf(p);
    if (scripts === undefined) continue;
    for (const [which, script] of Object.entries(scripts) as Array<[keyof Scripts, Script]>) {
      const name = scriptFile(p.file, which, script.shell);
      fs.writeFileSync(path.join(draft, name), script.text);
      names.push(name);
    }
  }
  return Promise.all(
    names.map(async (name) => ({ name, sha256: await sha256Of(path.join(draft, name)) })),
  );
};

/**
 * Whether `version` is one a release is built as: plain x.y.z.  A suffix
 * would make the packager name an update channel the core then reads.
 */
export const isReleaseVersion = (version: string) => /^\d+\.\d+\.\d+$/.test(version);

/** Sums as `sha256sum` prints them, one `<hex>  <name>` line per file, by name. */
export const sumsText = (sums: ReadonlyArray<{ readonly name: string; readonly sha256: string }>) =>
  [...sums]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((s) => `${s.sha256}  ${s.name}\n`)
    .join("");

/** One `sha256sum` line per file of a sums text, by name. */
export const parseSums = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => {
        const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(l);
        if (m === null) throw new Error(`not a sums line: ${l}`);
        return [m[2] ?? "", m[1] ?? ""] as const;
      }),
  );

/** Several sums files as one; refuses a name two of them list. */
export const mergeSums = (texts: ReadonlyArray<string>): string => {
  const sums = texts.flatMap((t) => [...parseSums(t)].map(([name, sha256]) => ({ name, sha256 })));
  const names = new Set<string>();
  for (const s of sums) {
    if (names.has(s.name)) throw new Error(`two builds list ${s.name}`);
    names.add(s.name);
  }
  return sumsText(sums);
};

/**
 * The draft's sums, `SUMS` and `GATE_SUMS`, each merged from its per-OS
 * parts among `names` (`SHA256SUMS.<os>`), which `text` reads, and the
 * parts' names.  Throws as `mergeSums` does.
 */
export const mergedSums = async (
  names: ReadonlyArray<string>,
  text: (name: string) => Promise<string> | string,
) => {
  const partsOf = (name: string) => names.filter((n) => n.startsWith(`${name}.`));
  const merged = new Map<string, string>();
  for (const name of [SUMS, GATE_SUMS])
    merged.set(name, mergeSums(await Promise.all(partsOf(name).map(text))));
  return { merged, parts: [SUMS, GATE_SUMS].flatMap(partsOf) };
};

const sha512Of = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash("sha512");
    fs.createReadStream(file)
      .on("data", (b) => hash.update(b))
      .on("end", () => resolve(hash.digest("base64")))
      .on("error", reject);
  });

const sha256Of = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", (b) => hash.update(b))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });

// The OS as the packager names it.
const hostOs = (): Os => {
  const os = ({ win32: "win", darwin: "mac", linux: "linux" } as const)[
    process.platform as "win32" | "darwin" | "linux"
  ];
  if (os === undefined) throw new Error(`no packages for ${process.platform}`);
  return os;
};

// Runs a script of this repo; answers whether it succeeded.
const run = (args: ReadonlyArray<string>) =>
  spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" }).status === 0;

const build = async (argv: ReadonlyArray<string>) => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      version: { type: "string" },
      feed: { type: "string" },
      out: { type: "string" },
      tools: { type: "string" },
      session: { type: "string" },
      release: { type: "boolean", default: false },
    },
  });
  const { version, out } = values;
  if (version === undefined || !isReleaseVersion(version) || out === undefined)
    throw new Error(
      "usage: release-build.ts build [--release --tools <folder>] [--session <file>] --version <x.y.z> [--feed <url>] --out <folder>",
    );
  // A runner that sets ARROXY_CI_MIRROR fetches Electron and the
  // packager's tools through it, as scripts/ci-package.sh does; the
  // packages' pinned hashes still decide what is built.
  const mirror = process.env.ARROXY_CI_MIRROR;
  if (mirror !== undefined && mirror !== "")
    Object.assign(process.env, {
      ELECTRON_MIRROR: `${mirror}/github.com/electron/electron/releases/download/`,
      ELECTRON_BUILDER_BINARIES_MIRROR: `${mirror}/github.com/electron-userland/electron-builder-binaries/releases/download/`,
      ELECTRON_BUILDER_BINARIES_ALLOW_HTTP: "true",
    });
  const os = hostOs();
  const mine = PACKAGES.filter((p) => p.os === os);
  const arches = [...new Set(mine.map((p) => p.arch))];
  const draft = path.join(out, "draft");
  fs.rmSync(draft, { recursive: true, force: true });
  fs.mkdirSync(draft, { recursive: true });
  // One build of every architecture, so a Mac release's one feed file
  // lists both (build.ts).
  const folder = path.join(out, "release");
  const args = ["packages/shell/package/build.ts", "--platform", os, "--arch", arches.join(",")];
  args.push(
    "--version",
    version,
    "--out",
    folder,
    ...(values.feed === undefined ? [] : ["--feed", values.feed]),
    ...(values.tools === undefined ? [] : ["--tools", path.resolve(values.tools)]),
    ...(values.session === undefined ? [] : ["--session", path.resolve(values.session)]),
  );
  if (values.release) args.push("--release");
  if (!run(args)) throw new Error(`the ${os} build failed`);
  const sums = [];
  for (const name of shipped(mine, fs.readdirSync(folder))) {
    fs.copyFileSync(path.join(folder, name), path.join(draft, name));
    sums.push({ name, sha256: await sha256Of(path.join(folder, name)) });
  }
  const repo = path.join(folder, FLATPAK_REPO);
  if (os === "linux" && fs.existsSync(repo)) {
    // GNU tar's: the same repo makes the same tar.
    const tar = path.join(draft, FLATPAK_REPO_TAR);
    const made = spawnSync(
      "tar",
      [
        "--sort=name",
        "--owner=0",
        "--group=0",
        "--numeric-owner",
        "--mtime=@0",
        `--transform=s,^${FLATPAK_REPO},repo,`,
        "-C",
        path.dirname(repo),
        "-cf",
        tar,
        FLATPAK_REPO,
      ],
      { stdio: "inherit" },
    );
    if (made.status !== 0) throw new Error("the Flatpak repo's tar failed");
    sums.push({ name: FLATPAK_REPO_TAR, sha256: await sha256Of(tar) });
  }
  const redirect = path.join(folder, FLATPAK_REDIRECT);
  if (os === "linux" && fs.existsSync(redirect)) {
    const tar = path.join(draft, FLATPAK_REDIRECT_TAR);
    const summaries = fs
      .readdirSync(redirect)
      .filter((n) => n.startsWith("summary") || n === "summaries");
    const made = spawnSync(
      "tar",
      [
        "--sort=name",
        "--owner=0",
        "--group=0",
        "--numeric-owner",
        "--mtime=@0",
        "--transform=s,^,repo/,",
        "-C",
        redirect,
        "-cf",
        tar,
        ...summaries,
      ],
      { stdio: "inherit" },
    );
    if (made.status !== 0) throw new Error("the Flatpak redirect's tar failed");
    sums.push({ name: FLATPAK_REDIRECT_TAR, sha256: await sha256Of(tar) });
  }
  const gate = [];
  if (os === "linux") {
    const journey = path.join(out, "journey");
    if (!run(["packages/journey/build.ts", journey, version]))
      throw new Error("the journey bundle's build failed");
    gate.push(...(await stageGate(draft, path.join(journey, "journey.mjs"))));
  }
  writeSumsParts(draft, os, sums, gate);
};

/**
 * Writes in `draft` one OS's part of `SUMS` and of `GATE_SUMS`, which
 * `sums` merges (or, on Forgejo, the gate), leaving out a part that would
 * list nothing, since GitHub refuses a file of no bytes: a build with no
 * gate-only files, as macOS's and Windows's have none, writes no gate part.  A missing part merges as an empty one.
 */
export const writeSumsParts = (
  draft: string,
  os: string,
  sums: ReadonlyArray<{ readonly name: string; readonly sha256: string }>,
  gate: ReadonlyArray<{ readonly name: string; readonly sha256: string }>,
) => {
  for (const [name, part] of [
    [SUMS, sums],
    [GATE_SUMS, gate],
  ] as const)
    if (part.length > 0) fs.writeFileSync(path.join(draft, `${name}.${os}`), sumsText(part));
};

// File `name` of the draft RELEASE_ID names, which the job `maker` put there.
const fromDraft = async (name: string, maker: string) => {
  const host = releaseHost();
  const release = Number(need("RELEASE_ID"));
  const a = (await host.assets(release)).find((x) => x.name === name);
  if (a === undefined) throw new Error(`the draft has no ${name}: its ${maker} made none`);
  return host.read(release, a);
};

// Writes into <folder> the tools folder this run's packages carry: the
// list the draft step put on the draft, with `shipped.json`'s key.
const toolsStep = async (folder: string) =>
  tools.writeTools(folder, {
    bytes: await fromDraft(TOOLS_LIST, "draft step"),
    sig: await fromDraft(TOOLS_SIG, "draft step"),
    publicKey: tools.readShipped().publicKey,
  });

// Writes to <file> the native module the session job put on the draft.
const sessionStep = async (file: string) => {
  const bytes = await fromDraft(SESSION_MODULE, "session job");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
};

const need = (name: string): string => {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`${name} is not set: run this in a CI job`);
  return v;
};

const upload = async (
  folder: string,
  host = releaseHost(),
  release = Number(need("RELEASE_ID")),
) => {
  const put = async (name: string) => {
    await host.upload(release, name, path.join(folder, name));
    console.log(`release-build: ${name} is on the draft`);
  };
  // The packages side by side, a few at most.  The rest one by one beside
  // them: they are many and small, and GitHub refuses more than 80 new files
  // a minute, from all the build's jobs together.
  const big = (name: string) => fs.statSync(path.join(folder, name)).size > 1_000_000;
  const names = fs.readdirSync(folder).sort();
  const inTurn = async () => {
    for (const name of names.filter((n) => !big(n))) await put(name);
  };
  await Promise.all([inTurn(), ...names.filter(big).map(put)]);
};

/**
 * Merges the sums of draft `release`, once every build is on it, and
 * deletes what only the builds needed: the per-OS parts and
 * `SESSION_MODULE`, so the draft holds only its layout's files.  Run again,
 * it finds nothing left to do.
 */
export const sums = async (host = releaseHost(), release = Number(need("RELEASE_ID"))) => {
  const assets = await host.assets(release);
  const byName = new Map(assets.map((a) => [a.name, a]));
  const { merged, parts } = await mergedSums([...byName.keys()], async (name) =>
    new TextDecoder().decode(await host.read(release, byName.get(name) as Asset)),
  );
  if (parts.length === 0 && byName.has(SUMS))
    console.log("release-build: the sums are merged already");
  else {
    const folder = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? tmpdir(), "sums-"));
    try {
      for (const [name, text] of merged) fs.writeFileSync(path.join(folder, name), text);
      await upload(folder, host, release);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  }
  for (const name of [...parts, SESSION_MODULE]) {
    const asset = byName.get(name);
    if (asset !== undefined) await host.remove(release, asset);
  }
};

/**
 * The tag a draft is made for, and whether the draft is a release's.  On GitHub, a build naming the shipping
 * feed (no `feed`) is a release's: its draft gets tag `v<version>` only
 * when published, so no tag exists before the gate passes.  Every
 * other draft is its run's, `<prefix><run>`, and is never published:
 * Forgejo's keyless dry runs, the gate's parent and own-feed builds, the
 * mutation run's.
 */
export const draftTag = (o: {
  readonly github: boolean;
  readonly prefix: string;
  readonly run: string;
  readonly version?: string | undefined;
  readonly feed?: string | undefined;
}): { readonly tag: string; readonly release: boolean } =>
  o.github && o.prefix === DRAFT && o.version !== undefined && (o.feed ?? "") === ""
    ? { tag: `v${o.version}`, release: true }
    : { tag: `${o.prefix}${o.run}`, release: false };

const draft = async (argv: ReadonlyArray<string>) => {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { version: { type: "string" }, feed: { type: "string" } },
  });
  const prefix = positionals[0] ?? DRAFT;
  if (!/^[a-z-]+-$/.test(prefix))
    throw new Error(`a draft's prefix is words and dashes ending in one: ${prefix}`);
  if (values.version !== undefined && !isReleaseVersion(values.version))
    throw new Error(`not a release version: ${values.version}`);
  const host = releaseHost();
  // The checkout is the commit built: the dispatched one on Forgejo, the
  // `commit` input on GitHub, which the workflow checked `main` holds.
  const commit = git(["rev-parse", "HEAD"], root).trim();
  const { tag, release } = draftTag({
    github: host.github,
    prefix,
    run: need("GITHUB_RUN_NUMBER"),
    version: values.version,
    feed: values.feed,
  });
  // One draft per version, so the one the gate tests is the one published.
  if (release && ((await host.tagExists(tag)) || (await host.byTag(tag)) !== undefined))
    throw new Error(`${tag} exists or has a draft: delete its draft to build the version again`);
  // A release's packages carry its saved contract (contract-check) and
  // the tools list; GitHub's builds all sign, so each carries the list,
  // fetched once here so every OS's packages carry the same one.
  // The install's code never sees the job's token.
  const { GITHUB_TOKEN: _, ...env } = process.env;
  if (
    release &&
    spawnSync(process.execPath, ["scripts/contract-check.ts", "--released"], {
      cwd: root,
      stdio: "inherit",
      env,
    }).status !== 0
  )
    throw new Error("this commit's contract isn't the one released.json saved");
  // Its users' databases run this commit's migrations, which only a saved
  // database keeps from being edited later (saved-databases.ts).
  if (
    release &&
    spawnSync(
      process.execPath,
      ["scripts/saved-databases.ts", "--released", values.version ?? ""],
      { cwd: root, stdio: "inherit", env },
    ).status !== 0
  )
    throw new Error(`${tag}'s database isn't saved; the reason is above`);
  // The version's notes are what What's new shows its users, so a release
  // with none is refused before anything is built.
  if (
    release &&
    spawnSync(process.execPath, ["scripts/release-notes.ts", "check", values.version ?? ""], {
      cwd: root,
      stdio: "inherit",
      env,
    }).status !== 0
  )
    throw new Error(`the release notes check refused ${tag}; its reason is above`);
  // Changes land in English and their translations follow, so this is what
  // keeps a release from shipping while one still waits.
  if (
    release &&
    spawnSync(process.execPath, ["scripts/i18n.ts", "check", "--release"], {
      cwd: root,
      stdio: "inherit",
      env,
    }).status !== 0
  )
    throw new Error(`${tag}'s translations aren't finished; the reason is above`);
  // The README is the page most people meet Arroxy on, and nothing else
  // notices a picture of an older one.
  if (
    release &&
    spawnSync(process.execPath, ["scripts/readme-check.ts", "--release", values.version ?? ""], {
      cwd: root,
      stdio: "inherit",
      env,
    }).status !== 0
  )
    throw new Error(`the README isn't ready for ${tag}; the reason is above`);
  const carried = host.github ? await tools.fetchCarried(tools.readShipped()) : undefined;
  if (carried !== undefined) {
    const problems = tools.carriedProblems(
      carried.list,
      Date.now(),
      release ? values.version : undefined,
    );
    if (problems.length > 0) throw new Error(problems.join("; "));
  }
  const id = await host.draft({
    tag,
    commit,
    name: release ? `${PRODUCT_NAME} ${values.version}` : tag,
    body: release
      ? "Built and waiting for the release gate."
      : "A CI run's files. Never published.",
  });
  if (carried !== undefined) {
    const folder = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? root, "tools-"));
    fs.writeFileSync(path.join(folder, TOOLS_LIST), carried.bytes);
    fs.writeFileSync(path.join(folder, TOOLS_SIG), carried.sig);
    const gate = [];
    for (const name of [TOOLS_LIST, TOOLS_SIG])
      gate.push({ name, sha256: await sha256Of(path.join(folder, name)) });
    fs.writeFileSync(path.join(folder, `${GATE_SUMS}.tools`), sumsText(gate));
    await upload(folder, host, id);
  }
  fs.appendFileSync(need("GITHUB_OUTPUT"), `id=${id}\n`);
  console.log(`release-build: draft ${tag} (${id}) on ${commit}`);
};

/**
 * What keeps a draft's `assets` from being published as the release the
 * gate tested: `sums`, the `SUMS` text it tested, with `sumsSha256` that
 * text's own hash.  The draft must hold exactly those files and `SUMS`,
 * each with the host's digest equal to what the gate hashed, so a file
 * changed or added between the gate and Publish is caught.  One sentence
 * per problem; none means it may be published.
 */
export const publishProblems = (
  assets: ReadonlyArray<Asset>,
  sums: string,
  sumsSha256: string,
): ReadonlyArray<string> => {
  const tested = new Map([...parseSums(sums), [SUMS, sumsSha256]]);
  const problems: Array<string> = [];
  for (const a of assets) {
    const want = tested.get(a.name);
    if (want === undefined) problems.push(`${a.name} isn't a file the gate tested: delete it`);
    else if (a.sha256 === undefined) problems.push(`${a.name} has no digest on the draft`);
    else if (a.sha256 !== want) problems.push(`${a.name} isn't the file the gate tested`);
  }
  const there = new Set(assets.map((a) => a.name));
  for (const name of tested.keys()) if (!there.has(name)) problems.push(`${name} is missing`);
  return problems;
};

// `gh release verify` checks the release's attestation, which GitHub
// makes when it locks an immutable release; `verify-asset` that each file
// is one it attests.
const ghVerify = (repo: string, tag: string, files: ReadonlyArray<string>) => {
  const gh = (args: ReadonlyArray<string>) =>
    spawnSync("gh", [...args, "--repo", repo], { stdio: "inherit" }).status === 0;
  const failed = [
    ...(gh(["release", "verify", tag]) ? [] : [tag]),
    ...files.filter((f) => !gh(["release", "verify-asset", tag, f])),
  ];
  if (failed.length > 0) throw new Error(`GitHub doesn't attest ${failed.join(", ")}`);
};

const publishCheck = async (argv: ReadonlyArray<string>) => {
  const [tag, commit, folder] = argv;
  if (tag === undefined || commit === undefined || folder === undefined || argv.length !== 3)
    throw new Error(
      "usage: release-build.ts publish-check <tag> <commit> <folder the gate tested>",
    );
  const host = releaseHost();
  if (!host.github) throw new Error("publish-check reads GitHub's releases");
  const r = await host.byTag(tag);
  if (r === undefined) throw new Error(`no release or draft is tagged ${tag}`);
  // The tag is made at the draft's commit on Publish, and anyone who may
  // write the repository can change that commit until then.
  if (r.commit !== commit)
    throw new Error(`${tag} names ${r.commit}, not ${commit}, which the gate tested`);
  const text = fs.readFileSync(path.join(folder, SUMS), "utf8");
  const listed = new Set(parseSums(text).keys());
  const feeds = feedsIn(folder, listed);
  const hashes = new Map<string, { size: number; sha512: string }>();
  for (const name of new Set([...feeds.values()].flatMap((t) => filesListed(t).map((e) => e.name))))
    if (listed.has(name))
      hashes.set(name, {
        size: fs.statSync(path.join(folder, name)).size,
        sha512: await sha512Of(path.join(folder, name)),
      });
  const problems = [
    ...publishProblems(await host.assets(r.id), text, await sha256Of(path.join(folder, SUMS))),
    ...feedProblems(feeds, listed),
    ...portableProblems(feeds, listed),
    ...oldArroxyProblems(feeds, tag.replace(/^v/, ""), (n) => hashes.get(n)),
  ];
  const what = r.draft ? `don't publish ${tag}` : `${tag} isn't what the gate tested`;
  if (problems.length > 0) throw new Error(`${what}:\n  ${problems.join("\n  ")}`);
  if (r.draft) {
    console.log(`release-build: draft ${tag} holds exactly the files the gate tested; publish it`);
    return;
  }
  if (!r.immutable) throw new Error(`${tag} is published but not immutable`);
  ghVerify(need("GITHUB_REPOSITORY"), tag, [
    path.join(folder, SUMS),
    ...[...parseSums(text).keys()].map((name) => path.join(folder, name)),
  ]);
  console.log(`release-build: ${tag} is published, immutable and attested`);
};

/**
 * What keeps the files `feeds` (name to text) from serving updates from
 * the feed alone: each file a feed file names (`url:`, `path:`) must be a
 * bare name among `files`, so it resolves beside the feed file, on the
 * feed's own host, whatever happens to the release's.
 */
export const feedProblems = (
  feeds: ReadonlyMap<string, string>,
  files: ReadonlySet<string>,
): ReadonlyArray<string> =>
  [...feeds].flatMap(([feed, text]) =>
    [...text.matchAll(/^[\s-]*(?:url|path):\s*['"]?([^'"\s]+)/gm)]
      .map((m) => m[1] ?? "")
      .filter((name) => name.includes("/") || !files.has(name))
      .map((name) => `${feed} names ${name}, which isn't a file beside it on the feed`),
  );

/**
 * The portable file among `files` that no feed file lists, so the portable
 * version could offer its new file to no one.  A new release's check alone:
 * releases up to 1.3.0 list none, and one of them can still go back on the
 * feed.
 */
const portableProblems = (
  feeds: ReadonlyMap<string, string>,
  files: ReadonlySet<string>,
): ReadonlyArray<string> =>
  PACKAGES.filter((p) => p.name === "portable" && files.has(p.file))
    .filter((p) => ![...feeds.values()].some((t) => filesListed(t).some((f) => f.name === p.file)))
    .map((p) => `no feed file lists ${p.file}`);

/**
 * What keeps old Arroxy from being stranded by the release: its updater (0.7.4
 * and after) reads the newest release's feed files off GitHub, takes only a
 * stable version above its own, and downloads what each file names, checking
 * its SHA-512.  So each of `feeds` (name to text) must give the release's
 * `version`, a stable one above 0.7.4, and each file it lists must be among
 * the files with the size and SHA-512 (base64) `bytes` answers for it.
 */
export const oldArroxyProblems = (
  feeds: ReadonlyMap<string, string>,
  version: string,
  bytes: (name: string) => { readonly size: number; readonly sha512: string } | undefined,
): ReadonlyArray<string> => {
  const above = version
    .split(".")
    .map(Number)
    .reduce<number>((d, n, i) => d || n - [0, 7, 4][i]!, 0);
  const shared =
    isReleaseVersion(version) && above > 0
      ? []
      : [`${version} isn't a stable version above 0.7.4, which old Arroxy would take`];
  // Each OS 0.7.4 shipped for reads its own feed file, and fails with none.
  const missing = OLD_ARROXY_FEEDS.filter((f) => !feeds.has(f)).map(
    (f) => `${f} is missing, which old Arroxy reads`,
  );
  const each = [...feeds].flatMap(([feed, text]) => {
    const said = /^version:\s*(\S+)/m.exec(text)?.[1];
    const listed = filesListed(text);
    return [
      ...(said === version ? [] : [`${feed} says version ${said ?? "nothing"}, not ${version}`]),
      ...(listed.length > 0 ? [] : [`${feed} lists no file`]),
      ...listed.flatMap(({ name, sha512, size }) => {
        if (sha512 === undefined || size === undefined)
          return [`${feed} gives ${name} no ${sha512 === undefined ? "SHA-512" : "size"}`];
        const real = bytes(name);
        if (real === undefined) return [`${feed} names ${name}, which the release doesn't hold`];
        return [
          ...(real.sha512 === sha512
            ? []
            : [`${feed} gives ${name} another SHA-512 than its bytes have`]),
          ...(Number(size) === real.size
            ? []
            : [`${feed} gives ${name} the size ${size}, not ${real.size}`]),
        ];
      }),
    ];
  });
  return [...shared, ...missing, ...each];
};

/** The feed files old Arroxy's updater reads, one per OS it shipped for. */
const OLD_ARROXY_FEEDS = ["latest.yml", "latest-linux.yml", "latest-mac.yml"];

/**
 * The entries of a feed's `files:` list and of its `portable:` one
 * (packages/shell/package/feed.ts), each with the `sha512` and `size`
 * it gives, in whatever order its fields come.
 */
export const filesListed = (
  text: string,
): ReadonlyArray<{ name: string; sha512?: string; size?: string }> => {
  const out: Array<{ name: string; sha512?: string; size?: string }> = [];
  let inFiles = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      inFiles = /^(files|portable):\s*$/.test(line);
      continue;
    }
    if (!inFiles) continue;
    const url = /^\s*-\s+url:\s*['"]?([^'"\s]+)/.exec(line);
    if (url !== null) out.push({ name: url[1]! });
    const field = /^\s+(sha512|size):\s*['"]?([^'"\s]+)/.exec(line);
    const last = out.at(-1);
    if (field !== null && last !== undefined) last[field[1] as "sha512" | "size"] = field[2]!;
  }
  return out;
};

/** The feed files among `folder`'s files `names`, with their text. */
const feedsIn = (folder: string, names: Iterable<string>) =>
  new Map(
    [...names]
      .filter(isFeedFile)
      .map((n) => [n, fs.readFileSync(path.join(folder, n), "utf8")] as const),
  );

/**
 * The Flatpak repo's files (`repo/…`, and the descriptors beside it) that
 * go up to the feed, in order: what a client reads first, the summary, its
 * index and their signatures, after every object and ref they name, and the
 * descriptors, which name the repo, last.  OSTree's own working files, such
 * as its lock and `tmp/`, stay behind.
 */
export const flatpakOrder = (names: Iterable<string>): ReadonlyArray<string> => {
  const served = (n: string) =>
    !n.startsWith("repo/") ||
    /^repo\/(config$|summary|summaries\/|objects\/|refs\/heads\/|deltas\/|delta-indexes\/)/.test(n);
  const rank = (n: string) =>
    !n.startsWith("repo/")
      ? 3
      : /^repo\/(summary|summaries\/|config$)/.test(n)
        ? 2
        : n.startsWith("repo/refs/")
          ? 1
          : 0;
  return [...names]
    .filter(served)
    .toSorted((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
};

// Every file under `dir`, as a path relative to it with `/` between parts.
const filesUnder = (dir: string): ReadonlyArray<string> =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));

/**
 * The release's files that go up to the feed's root, in order (`feedOrder`):
 * all but the Flatpak's tars, the repo's unpacked under `flatpak/` and the
 * redirect for the old repo's host.
 */
export const feedFiles = (names: Iterable<string>): ReadonlyArray<string> =>
  feedOrder([...names].filter((n) => n !== FLATPAK_REPO_TAR && n !== FLATPAK_REDIRECT_TAR));

/**
 * The order a release's files go up to the feed: the feed files
 * (`latest*.yml`) after every file they name.
 */
export const feedOrder = (names: Iterable<string>): ReadonlyArray<string> => {
  const all = [...names].toSorted();
  return [...all.filter((n) => !isFeedFile(n)), ...all.filter(isFeedFile)];
};

/**
 * Release `tag`, as the host has it (`r`).  Throws unless the update feed,
 * which holds version `held` (undefined where it holds none), takes it: a
 * published, immutable one, never a pre-release, which on the feed would
 * reach every Flatpak at once.  An older one than `held` it takes only
 * `byHand`, the way back from a bad release: one made full again later must
 * not take users back by itself.
 */
export const feedRelease = (
  tag: string,
  r: Release | undefined,
  held: string | undefined,
  byHand: boolean,
): Release => {
  if (r === undefined || r.draft) throw new Error(`${tag} isn't published`);
  if (r.prerelease)
    throw new Error(`${tag} is a pre-release: the feed takes it once it is a full release`);
  if (!r.immutable) throw new Error(`${tag} isn't immutable`);
  if (!byHand) refuseOlder("the feed", held, tag.slice(1));
  return r;
};

/** The update feed's address, as the hosts take one: with no slash at its end. */
const feedUrl = RELEASE_FEED.replace(/\/$/, "");

/** The version the update feed serves, if it serves one. */
const feedHolds = async (): Promise<string | undefined> => {
  const bytes = await servedHost(feedUrl).get("latest.yml");
  if (bytes === undefined) return undefined;
  const version = /^version: (\S+)$/m.exec(new TextDecoder().decode(bytes))?.[1];
  if (version === undefined) throw new Error(`${RELEASE_FEED}latest.yml names no version`);
  return version;
};

// The update feed is the store the `feed` environment names (its key
// can push code to every Windows and AppImage install), filled only from a
// release it takes (`feedRelease`), whose files GitHub attests and
// `SUMS` lists.  What its web server must do: serve each file as stored,
// with no compression, and let clients keep none but a Flatpak object,
// which is named by its content's hash (or a commit's signatures by that
// commit's) and so never changes; every other name keeps its bytes only
// until the next release.
const feed = async (argv: ReadonlyArray<string>) => {
  const [tag, flag] = argv;
  const dryRun = flag === "--dry-run";
  if (tag === undefined || argv.length !== (dryRun ? 2 : 1) || !/^v\d+\.\d+\.\d+$/.test(tag))
    throw new Error("usage: release-build.ts feed v<x.y.z> [--dry-run]");
  const host = releaseHost();
  if (!host.github) throw new Error("the feed is filled from GitHub's releases");
  const byHand = process.env["GITHUB_EVENT_NAME"] === "workflow_dispatch";
  // By hand even a feed whose files can't be read is filled again.
  const held = byHand ? undefined : await feedHolds();
  const r = feedRelease(tag, await host.byTag(tag), held, byHand);
  const assets = new Map((await host.assets(r.id)).map((a) => [a.name, a]));
  const folder = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? root, "feed-"));
  const fetchFile = async (name: string) => {
    const a = assets.get(name);
    if (a === undefined) throw new Error(`${tag} has no ${name}`);
    const bytes = await host.read(r.id, a);
    fs.writeFileSync(path.join(folder, name), bytes);
    return crypto.createHash("sha256").update(bytes).digest("hex");
  };
  await fetchFile(SUMS);
  const listed = parseSums(fs.readFileSync(path.join(folder, SUMS), "utf8"));
  for (const [name, sha256] of listed)
    if ((await fetchFile(name)) !== sha256) throw new Error(`${name} isn't the file ${SUMS} lists`);
  ghVerify(need("GITHUB_REPOSITORY"), tag, [
    path.join(folder, SUMS),
    ...[...listed.keys()].map((name) => path.join(folder, name)),
  ]);
  const names = new Set(listed.keys());
  const bad = feedProblems(feedsIn(folder, names), names);
  if (bad.length > 0) throw new Error(bad.join("\n"));
  // Each file's name on the feed and its place here, in the order they go up.
  const files: Array<readonly [string, string]> = [];
  if (listed.has(FLATPAK_REPO_TAR)) {
    const flatpak = path.join(folder, "flatpak");
    fs.mkdirSync(flatpak);
    const unpacked = spawnSync("tar", ["-xf", path.join(folder, FLATPAK_REPO_TAR), "-C", flatpak], {
      stdio: "inherit",
    });
    if (unpacked.status !== 0) throw new Error(`${FLATPAK_REPO_TAR} doesn't unpack`);
    for (const [name, text] of repoDescriptors(RELEASE_FEED))
      fs.writeFileSync(path.join(flatpak, name), text);
    for (const name of flatpakOrder(filesUnder(flatpak)))
      files.push([`flatpak/${name}`, path.join(flatpak, name)]);
  }
  for (const name of feedFiles(listed.keys())) files.push([name, path.join(folder, name)]);
  if (dryRun) {
    let same = 0;
    for (const [name, file] of files) {
      const bytes = fs.readFileSync(file);
      const served = await servedHost(feedUrl).get(name);
      const now = served === undefined ? "new" : bytes.equals(served) ? "as served now" : "changed";
      if (now === "as served now") same++;
      console.log(`release-build: would put ${name}, ${bytes.length} bytes: ${now}`);
    }
    console.log(
      `release-build: a rehearsal, so nothing was put: ${files.length} files would go up, ${same} of them as the feed serves them now`,
    );
    return;
  }
  // The address every package names, the Flatpak bundle's remote among
  // them (build.ts), so the files go where the installs look.
  if (need("FEED_URL").replace(/\/*$/, "/") !== RELEASE_FEED)
    throw new Error(`FEED_URL isn't ${RELEASE_FEED}, the feed the release's packages name`);
  const feedStore = store({
    url: feedUrl,
    run: httpRun({ url: feedUrl, token: need("FEED_STORE_TOKEN") }),
  });
  for (const [name, file] of files) {
    await feedStore.put(name, fs.readFileSync(file));
    console.log(`release-build: ${name} is on the feed`);
  }
  // As installs fetch them: the store checked each file's bytes as it
  // took them, and this checks what the web server in front gives out.
  for (const [name, file] of files) {
    const served = await feedStore.served(name);
    if (served === undefined || !Buffer.from(served).equals(fs.readFileSync(file)))
      throw new Error(`${RELEASE_FEED}${name} doesn't serve the file put there`);
  }
  console.log(`release-build: the feed serves all ${files.length} files as put`);
};

// Writes `file` in `repo` on GitHub, as `text` makes it from what is
// there (undefined where there is none), and pushes it unless it is
// unchanged; `text` may refuse by throwing.  The token goes in an
// environment variable git reads, never on a command line.
const writeRepoFile = (
  repo: string,
  file: string,
  text: (was: string | undefined) => string,
  message: string,
) => {
  const auth = Buffer.from(`x-access-token:${need("PUBLISH_TOKEN")}`).toString("base64");
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? root, "channel-"));
  const run = (...args: ReadonlyArray<string>) => {
    const r = spawnSync("git", ["-C", dir, ...args], { env, stdio: "inherit" });
    if (r.status !== 0)
      throw new Error(
        `git ${args.find((a) => !a.startsWith("-") && !a.includes("="))} in ${repo} failed`,
      );
  };
  run("clone", "-q", "--depth", "1", `https://github.com/${repo}.git`, ".");
  const at = path.join(dir, file);
  const was = fs.existsSync(at) ? fs.readFileSync(at, "utf8") : undefined;
  const now = text(was);
  if (now === was) return console.log(`release-build: ${repo} already has ${file}`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, now);
  run("add", file);
  run(
    "-c",
    "user.name=arroxy-release-bot",
    "-c",
    "user.email=release@arroxy.local",
    "commit",
    "-q",
    "-m",
    message,
  );
  run("push", "-q", "origin", "HEAD");
  console.log(`release-build: ${repo} has ${file} for ${message}`);
};

// Scoop's bucket and Homebrew's tap, from a published, immutable release
// whose `SUMS` GitHub attests (channels.ts), and the licence of this
// checkout, which is the release's commit.
const channels = async (argv: ReadonlyArray<string>) => {
  const [tag] = argv;
  if (tag === undefined || argv.length !== 1 || !/^v\d+\.\d+\.\d+$/.test(tag))
    throw new Error("usage: release-build.ts channels v<x.y.z>");
  const host = releaseHost();
  if (!host.github) throw new Error("the channels are filled from GitHub's releases");
  const r = await host.byTag(tag);
  if (r === undefined || r.draft) throw new Error(`${tag} isn't published`);
  if (!r.immutable) throw new Error(`${tag} isn't immutable`);
  const asset = (await host.assets(r.id)).find((a) => a.name === SUMS);
  if (asset === undefined) throw new Error(`${tag} has no ${SUMS}`);
  const folder = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP ?? root, "channels-"));
  const sumsFile = path.join(folder, SUMS);
  fs.writeFileSync(sumsFile, await host.read(r.id, asset));
  const repo = need("GITHUB_REPOSITORY");
  ghVerify(repo, tag, [sumsFile]);
  const { license } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as {
    license?: unknown;
  };
  if (typeof license !== "string") throw new Error("package.json names no licence");
  const release = {
    version: tag.slice(1),
    repo,
    sums: parseSums(fs.readFileSync(sumsFile, "utf8")),
  };
  // Both made and checked once before either is written, so a release
  // missing a file one needs, or a cask Ruby can't read, leaves both
  // channels as they were.
  scoopManifest({}, release, license);
  // WinGet's job sets these in the manifest wingetcreate writes.
  const locale = wingetLocale(release, license);
  if (process.env["GITHUB_OUTPUT"] !== undefined)
    fs.appendFileSync(process.env["GITHUB_OUTPUT"], `winget=${JSON.stringify(locale)}\n`);
  const cask = path.join(folder, "arroxy.rb");
  fs.writeFileSync(cask, homebrewCask(release));
  if (spawnSync("ruby", ["-c", cask], { stdio: "inherit" }).status !== 0)
    throw new Error("the cask isn't valid Ruby");
  const owner = repo.split("/")[0] ?? "";
  const message = `arroxy: ${release.version}`;
  writeRepoFile(
    `${owner}/scoop-bucket`,
    "bucket/arroxy.json",
    (was) => {
      const held = was === undefined ? {} : (JSON.parse(was) as Record<string, unknown>);
      refuseOlder("Scoop's bucket", held["version"] as string | undefined, release.version);
      return `${JSON.stringify(scoopManifest(held, release, license), null, 2)}\n`;
    },
    message,
  );
  writeRepoFile(
    `${owner}/homebrew-arroxy`,
    "Casks/arroxy.rb",
    (was) => {
      refuseOlder(
        "Homebrew's tap",
        was === undefined ? undefined : caskVersion(was),
        release.version,
      );
      return homebrewCask(release);
    },
    message,
  );
};

if (
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  const [command, ...rest] = process.argv.slice(2);
  const steps: Record<string, () => Promise<void>> = {
    draft: () => draft(rest),
    build: () => build(rest),
    tools: () => toolsStep(path.resolve(rest[0] ?? "")),
    upload: () => upload(path.resolve(rest[0] ?? "")),
    session: () => sessionStep(path.resolve(rest[0] ?? "")),
    sums: () => sums(),
    "publish-check": () => publishCheck(rest),
    feed: () => feed(rest),
    channels: () => channels(rest),
  };
  const step = steps[command ?? ""];
  if (step === undefined) {
    process.stderr.write(
      "usage: release-build.ts draft [<prefix>] [--version x.y.z] [--feed <url>] | tools <folder> | build … | upload <folder> | session <file> | sums | publish-check <tag> <commit> <folder> | feed <tag> [--dry-run] | channels <tag>\n",
    );
    process.exit(2);
  }
  try {
    await step();
  } catch (e) {
    process.stderr.write(`release-build: ${(e as Error).message}\n`);
    process.exit(1);
  }
}
