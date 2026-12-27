// The Corresponding Source of the tools Arroxy's hosts serve under a
// copyleft licence: for each such tool, `sources.json` names every part of
// the source of the builds `pins.json` pins, each pinned (a git commit, a
// tarball's SHA-256 or a Subversion revision), with the version it is the
// source of, and `packSource` fetches them into one uncompressed
// `<tool>-<version>-source-<key>.tar` with a SOURCES.txt that says what each part
// is, where it came from and which builds it is the source of.  build.ts
// lists that tar as the version's `source`, and publish.ts serves it beside
// the builds.  It runs git and svn on what they fetch, never anything
// fetched.
//
// Run as a script, it reads a checkout of BtbN/FFmpeg-Builds, whose Windows
// and Linux builds Arroxy repacks, and prints `sources.json`'s items for every
// dependency its scripts pin to a commit, as text, never running them:
//
//   node scripts/tools/sources.ts btbn <FFmpeg-Builds checkout> [--platforms a,b]
//
// What it can't pin from the text (a tag, a Subversion revision, a download
// a script makes beyond its repository) goes to stderr, for pinning by hand.

import { execFile, execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs, promisify } from "node:util";
import * as zlib from "node:zlib";
import { type Platform, platforms } from "../../packages/manifest/src/manifest.ts";
import { packTar } from "../../packages/manifest/src/tar.ts";
import { inputsName, treeHash } from "./inputs.ts";
import {
  type Part as PackedPart,
  type PublishedParts,
  publishedParts,
  wayLine,
} from "./published.ts";

interface Part {
  readonly path: string;
  readonly platforms?: ReadonlyArray<Platform>;
  readonly note?: string; // what else a reader should know of it, such as how it was pinned
  readonly bestMatch?: string; // why it is the closest source found, not the exact one
}
export interface GitItem extends Part {
  readonly git: string;
  readonly commit: string;
  readonly submodules?: true | ReadonlyArray<string>;
  readonly paths?: ReadonlyArray<string>; // only these, for a build that uses only them
}
/**
 * One part of a tool's source: a git repository at a full commit, archived
 * to unpack into the folder `path` (a relative path, as where a build put
 * it inside another part) as `<path>.tar.gz`, `/` written `+`, with its
 * submodules (all when `submodules` is true, else the ones named, each with
 * all of its own) as parts of their own that unpack into it, or only the
 * files and folders `paths` names, when the build uses only them; a tarball kept
 * as it is, named `path` (one file name), fetched from a host that serves
 * it itself (`Asset`); or a Subversion tree at a
 * revision, packed the way a repository is, as `<path>.tar`; or crates
 * (`CratesItem`).  `platforms`
 * names the builds it is the source of; without it, every build.
 * SOURCES.txt gives a part's `note` under it, and says a part with
 * `bestMatch` is the closest source found rather than the exact one, and
 * why.
 */
export type SourceItem =
  | GitItem
  | (Part & { readonly url: string; readonly sha256: string })
  | (Part & { readonly svn: string; readonly rev: string })
  | CratesItem;
/**
 * Rust crates as crates.io serves them, each `<name> <version> <sha256>`
 * as a Cargo.lock lists it, kept as they are in the folder `path`, packed
 * as `<path>.tar`.
 */
export interface CratesItem extends Part {
  readonly crates: ReadonlyArray<string>;
}

/**
 * One upstream part of a build, unpacked into the build's folder `into`
 * (its root when absent): a file pinned by its SHA-256, fetched from a host
 * that serves it itself, never a redirector that draws a mirror per fetch
 * (one drawn mirror can fail the build), or the files and
 * folders `paths` names of a git repository at a full commit, as the
 * commit holds them.
 */
export type Asset =
  | { readonly url: string; readonly sha256: string; readonly into?: string }
  | {
      readonly git: string;
      readonly commit: string;
      readonly paths: ReadonlyArray<string>;
      readonly into?: string;
    };

/** A tool's source as `sources.json` pins it; `note` says where its recipe is. */
export interface SourcePin {
  readonly note: string;
  readonly items: ReadonlyArray<SourceItem>;
}

/** `sources.json`: each tool's source, with the version it is the source of. */
export interface Sources {
  readonly [tool: string]: SourcePin & { readonly version: string };
}

/**
 * `pins` (`pins.json`) with each tool's `source` from `sources`, the one
 * place a source is pinned: a pin holding a `source` of its own throws, so
 * none is silently overridden.  A source for a version or a tool `pins`
 * doesn't pin throws too: its parts are another build's, so a tool bumped
 * without its source fails here rather than ship with the old one.
 */
export const withSources = <P extends { readonly version: string }>(
  pins: { readonly [tool: string]: P },
  sources: Sources,
): { readonly [tool: string]: P & { readonly source?: SourcePin } } => {
  for (const [tool, pin] of Object.entries(pins))
    if ("source" in pin)
      throw new Error(`the pins hold ${tool}'s source, which only the sources may`);
  for (const [tool, { version }] of Object.entries(sources))
    if (pins[tool]?.version !== version)
      throw new Error(
        pins[tool] === undefined
          ? `the sources have ${tool}'s source, yet the pins pin no ${tool}`
          : `the sources have ${tool} ${version}'s source, yet the pins pin ${tool} ${pins[tool].version}`,
      );
  return Object.fromEntries(
    Object.entries(pins).map(([tool, pin]) => {
      const source = sources[tool];
      return [
        tool,
        source === undefined ? pin : { ...pin, source: { note: source.note, items: source.items } },
      ];
    }),
  );
};

/** One platform's build, as SOURCES.txt describes it. */
export interface BuildOf {
  readonly archive: string; // Arroxy's archive's file name
  readonly assets: ReadonlyArray<string>; // the upstream files it repacks; none when built from the parts
  readonly added: { readonly [inTool: string]: string }; // Arroxy's files, by their path in the repository
}

/**
 * Whether builds under `licence` (SPDX) must be served with their source:
 * any GPL, LGPL or MPL, of any version.
 */
export const isCopyleft = (licence: string) => /GPL|MPL/i.test(licence);

/**
 * How `packSource` turns what it fetched into a part.  Raise it with a change
 * after which the same pins should pack to other bytes, such as files that were
 * left out: parts packed another way are then not taken from a published source
 * file but fetched and packed anew.
 */
const WAY = 1;

/** GitHub takes release files under 2 GiB, so a source file must be smaller. */
export const MAX_SOURCE_BYTES = 2 ** 31;

const isName = (s: string) => /^[A-Za-z0-9._+-]+$/.test(s) && s !== "." && s !== "..";
const isCommit = (s: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);
const sha256Of = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", (c) => h.update(c))
      .on("end", () => resolve(h.digest("hex")))
      .on("error", reject);
  });

// Gzips `from` to `to` at a fixed level, with the header's mtime 0 and its
// OS byte "unknown", so the bytes depend on neither the machine nor git.
const gzip = async (from: string, to: string) => {
  await pipeline(
    fs.createReadStream(from),
    zlib.createGzip({ level: 9 }),
    fs.createWriteStream(to),
  );
  const fd = fs.openSync(to, "r+");
  try {
    fs.writeSync(fd, Buffer.from([255]), 0, 1, 9);
  } finally {
    fs.closeSync(fd);
  }
};

const git = (cwd: string, args: ReadonlyArray<string>) =>
  execFileSync("git", ["-c", "advice.detachedHead=false", ...args], {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });

// A submodule's url, which `.gitmodules` may give relative to its parent's.
const resolveUrl = (url: string, parent: string) =>
  url.startsWith("./") || url.startsWith("../")
    ? new URL(url, `${parent.replace(/\/+$/, "")}/`).href.replace(/\/$/, "")
    : url;

// The submodules `commit` records in `repo`, fetched from `url`: each
// gitlink in its tree with the url `.gitmodules` gives its path.
const submodulesOf = (repo: string, commit: string, url: string) => {
  const links = git(repo, ["ls-tree", "-r", "-z", commit])
    .split("\0")
    .flatMap((line) => {
      const m = /^160000 commit ([0-9a-f]+)\t(.+)$/.exec(line);
      return m?.[1] === undefined || m[2] === undefined ? [] : [{ commit: m[1], path: m[2] }];
    });
  if (links.length === 0) return [];
  const config = git(repo, [
    "config",
    "--blob",
    `${commit}:.gitmodules`,
    "-z",
    "--get-regexp",
    "^submodule\\..*\\.(path|url)$",
  ]);
  const byName = new Map<string, { path?: string; url?: string }>();
  for (const entry of config.split("\0")) {
    const m = /^submodule\.(.+)\.(path|url)\n(.*)$/s.exec(entry);
    if (m?.[1] === undefined || m[3] === undefined) continue;
    const s = byName.get(m[1]) ?? {};
    if (m[2] === "path") s.path = m[3];
    else s.url = m[3];
    byName.set(m[1], s);
  }
  return links.map((l) => {
    const sub = [...byName.values()].find((s) => s.path === l.path);
    if (sub?.url === undefined) throw new Error(`${url}: .gitmodules names no url for ${l.path}`);
    return { ...l, url: resolveUrl(sub.url, url) };
  });
};

// Runs `attempt` and returns what it returns; one that throws is tried
// again, `rounds` times in all, `pause` ms times the round apart, as
// servers and networks fail now and then (BtbN's builds retry too), and the
// last failure is thrown.
const inRounds = <T>(
  failed: string,
  log: (l: string) => void,
  attempt: () => T,
  rounds = 3,
  pause = 15_000,
): T => {
  for (let round = 1; ; round++) {
    try {
      return attempt();
    } catch (e) {
      if (round >= rounds) throw e;
      const why = (e instanceof Error ? e.message : String(e))
        .split("\n")
        .filter((l) => l.trim() !== "")
        .pop();
      log(`  ${failed} (${why?.trim()}); trying again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause * round);
    }
  }
};

/**
 * How long `fetchCommit` lets git fetch: over http(s) git gives up on a
 * server that sends less than a byte a second for `stallSeconds`, any
 * fetch is killed past `callMs` whatever its transport, and a failed fetch
 * is tried `rounds` times in all, `pauseMs` times the round apart.
 */
export interface FetchLimits {
  readonly stallSeconds: number;
  readonly callMs: number;
  readonly rounds: number;
  readonly pauseMs: number;
}
// A publish's: a stall of a minute, as svn's; a call of 10 minutes, as
// svn's, which a commit alone fetches well within and the fall-back's whole
// repository too on a runner's network; three rounds.
const FETCH_LIMITS: FetchLimits = {
  stallSeconds: 60,
  callMs: 10 * 60_000,
  rounds: 3,
  pauseMs: 15_000,
};

/**
 * Fetches `commit` from `url` into a new repository in `work` and returns
 * its folder: by its id alone, as most servers allow, else everything the
 * server has, in rounds, each into a repository of its own, within
 * `limits`.  A fetch stopped by them isn't followed by the fetch of
 * everything, which would stop the same way.  Throws when the server has no
 * such commit, or the last round fails.
 */
export const fetchCommit = (
  work: string,
  url: string,
  commit: string,
  log: (l: string) => void,
  limits: FetchLimits = FETCH_LIMITS,
) => {
  if (!isCommit(commit)) throw new Error(`${url}: ${commit} isn't a full commit`);
  let repo = "";
  const fetch = (args: ReadonlyArray<string>) => {
    try {
      execFileSync(
        "git",
        [
          "-c",
          "http.lowSpeedLimit=1",
          "-c",
          `http.lowSpeedTime=${limits.stallSeconds}`,
          "fetch",
          "-q",
          "--no-tags",
          ...args,
        ],
        {
          cwd: repo,
          stdio: ["ignore", "ignore", "pipe"],
          timeout: limits.callMs,
          killSignal: "SIGKILL",
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        },
      );
    } catch (e) {
      const { stderr, signal } = e as { stderr?: unknown; signal?: unknown };
      if (signal !== null && signal !== undefined)
        throw new Stopped(`${url}: the fetch ran past ${limits.callMs / 1000} s`);
      if (/too slow/i.test(String(stderr)))
        throw new Stopped(
          `${url}: the server sent less than a byte a second for ${limits.stallSeconds} s`,
        );
      throw e;
    }
  };
  inRounds(
    `${url}: fetch failed`,
    log,
    () => {
      // A round stopped partway leaves git's lock files behind.
      if (repo !== "") fs.rmSync(repo, { recursive: true, force: true });
      repo = fs.mkdtempSync(path.join(work, "git-"));
      git(repo, ["init", "-q"]);
      try {
        fetch(["--depth", "1", url, commit]);
      } catch (e) {
        if (e instanceof Stopped) throw e;
        log(`  ${url} didn't send ${commit} alone; fetching all of it`);
        fetch([url, "+refs/*:refs/fetched/*"]);
      }
    },
    limits.rounds,
    limits.pauseMs,
  );
  if (git(repo, ["cat-file", "-t", commit]).trim() !== "commit")
    throw new Error(`${url}: ${commit} isn't a commit`);
  return repo;
};

// A fetch `FetchLimits` stopped.
class Stopped extends Error {}

/**
 * Writes `commit` of the fetched `repo` (`fetchCommit`) to `tar`, each path
 * under `prefix`, only `only`'s files and folders when it names any: every
 * file as the commit holds it, byte for byte.  The commit's own
 * .gitattributes would have `git archive` leave some out (export-ignore),
 * fill in others (export-subst, ident) or convert them (line endings,
 * filters, encodings), and the machine's git config would set line endings
 * and modes, so the same pin would pack differently by where and how it was
 * fetched.
 */
export const archiveCommit = (
  repo: string,
  commit: string,
  prefix: string,
  tar: string,
  only: ReadonlyArray<string> = [],
) => {
  const attributes = path.resolve(
    repo,
    git(repo, ["rev-parse", "--git-path", "info/attributes"]).trim(),
  );
  fs.mkdirSync(path.dirname(attributes), { recursive: true });
  fs.writeFileSync(
    attributes,
    "* -export-ignore -export-subst -text -eol -ident -filter -working-tree-encoding\n",
  );
  git(repo, [
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.eol=lf",
    "-c",
    "tar.umask=0022",
    "archive",
    "--format=tar",
    `--prefix=${prefix}`,
    "-o",
    tar,
    commit,
    ...(only.length === 0 ? [] : ["--", ...only]),
  ]);
};

// svn's arguments and options for one call on a public repository.  Some
// public servers ask every client for a login and take `anonymous` with no
// password (svn.xvid.org): svn sends that login only to a server that asks
// for one, and keeps none.  The call fails when an http(s) server sends
// nothing for a minute, and is killed past ten minutes, so a stalled server
// can't hold the job; keywords ($Date$) are filled in alike on any machine.
const svnCall = (args: ReadonlyArray<string>) =>
  [
    [
      "--non-interactive",
      "--username",
      "anonymous",
      "--password",
      "",
      "--no-auth-cache",
      "--config-option",
      "servers:global:http-timeout=60",
      ...args,
    ],
    {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      timeout: 10 * 60_000,
      killSignal: "SIGKILL",
      env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
    },
  ] as const;

// Runs svn once (`svnCall`) and returns what it prints.
const svn = (args: ReadonlyArray<string>) => {
  const [argv, options] = svnCall(args);
  return execFileSync("svn", argv, { ...options, stdio: ["ignore", "pipe", "inherit"] });
};

interface Packed {
  readonly file: string;
  readonly what: string;
  readonly platforms?: ReadonlyArray<Platform>;
  readonly note?: string;
  readonly bestMatch?: string;
}

// A crate `<name> <version> <sha256>` (`CratesItem`): its file and where
// crates.io serves it.
const crateOf = (tool: string, crate: string) => {
  const m = /^([A-Za-z0-9_-]+) ([0-9A-Za-z.+-]+) ([0-9a-f]{64})$/.exec(crate);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined)
    throw new Error(`${tool}: crate ${crate} isn't <name> <version> <sha256>`);
  const file = `${m[1]}-${m[2]}.crate`;
  return { file, url: `https://static.crates.io/crates/${m[1]}/${file}`, sha256: m[3] };
};

/**
 * The file `packSource` packs `item` of `tool`'s source as, and what
 * SOURCES.txt says of it: all its bytes come from, so that a part published
 * under the same words is the same part (`published.ts`).
 */
export const partOf = (tool: string, item: SourceItem): PackedPart => {
  const base = item.path.replace(/\//g, "+");
  if ("git" in item) {
    const { paths: only = [], submodules } = item;
    const what = [
      `git repository ${item.git}`,
      `commit ${item.commit}`,
      ...(only.length === 0 ? [] : [`only ${only.join(", ")}`]),
      ...(submodules === undefined
        ? []
        : [
            submodules === true
              ? "with all its submodules"
              : `with its submodules ${submodules.join(", ")}`,
          ]),
    ].join(", ");
    return { file: `${base}.tar.gz`, what };
  }
  if ("crates" in item)
    return {
      file: `${base}.tar`,
      what: [
        "crates as https://static.crates.io/crates/<name>/<name>-<version>.crate serves them, each checked against its SHA-256:",
        ...item.crates.map((crate) => {
          const { file, sha256 } = crateOf(tool, crate);
          return `    ${file} ${sha256}`;
        }),
      ].join("\n"),
    };
  if ("url" in item) return { file: item.path, what: `${item.url}, SHA-256 ${item.sha256}` };
  return { file: `${base}.tar`, what: `Subversion ${item.svn}, revision ${item.rev}` };
};

/** What a tool's source file is packed from (`packSource`). */
export interface SourceOf {
  readonly tool: string;
  readonly version: string;
  readonly licence?: string;
  readonly pin: SourcePin;
  readonly builds: { readonly [P in Platform]?: BuildOf };
  readonly recipe: string; // where Arroxy's own build recipe is
  readonly own?: { readonly folder: string; readonly what: string };
}

/**
 * The name `packSource` gives the source file of `o`:
 * `<tool>-<version>-source-<key>.tar`, keyed by all it is packed from
 * (`inputsName`).
 */
export const sourceName = (o: SourceOf): string =>
  inputsName(`${o.tool}-${o.version}-source`, ".tar", {
    licence: o.licence,
    pin: o.pin,
    builds: o.builds,
    recipe: o.recipe,
    own: o.own === undefined ? undefined : { what: o.own.what, tree: treeHash(o.own.folder) },
  });

/**
 * Fetches each part of `pin` into `work`, or takes it from `published` when
 * that holds the very one pinned, then packs them and a SOURCES.txt
 * into `<out>/<name>`, `sourceName`'s, deterministically, and returns
 * its name, SHA-256 and size.  `own` is a folder of Arroxy's own source,
 * packed first as `<tool>.tar`, for a tool Arroxy writes.  Throws, writing
 * no tar, when a part isn't pinned, a tarball or crate isn't the one
 * pinned, a commit isn't on its server, or the tar would reach
 * `MAX_SOURCE_BYTES`.
 */
export const packSource = async (
  o: SourceOf & {
    readonly work: string;
    readonly out: string;
    readonly download: (url: string, to: string) => Promise<void>;
    readonly published?: PublishedParts;
    readonly log?: (line: string) => void;
  },
): Promise<{ readonly name: string; readonly sha256: string; readonly size: number }> => {
  const log = o.log ?? (() => {});
  const stage = path.join(o.work, "stage");
  fs.mkdirSync(stage, { recursive: true });
  const parts: Array<Packed> = [];
  const add = (part: Packed) => {
    if (part.file === "SOURCES.txt")
      throw new Error(
        `${o.tool}: a source part is named SOURCES.txt, which says what the parts are`,
      );
    if (parts.some((p) => p.file === part.file))
      throw new Error(`${o.tool}: two source parts are named ${part.file}`);
    parts.push(part);
  };

  const archiveGit = async (
    url: string,
    commit: string,
    prefix: string,
    base: string,
    submodules: true | ReadonlyArray<string> | undefined,
    platforms: ReadonlyArray<Platform> | undefined,
    what: string,
    only: ReadonlyArray<string> = [],
  ) => {
    log(`${o.tool} source: ${url} ${commit}`);
    const repo = fetchCommit(o.work, url, commit, log);
    const file = `${base}.tar.gz`;
    add({
      file,
      what,
      ...(platforms === undefined ? {} : { platforms }),
    });
    const tar = path.join(o.work, `${base}.tar`);
    archiveCommit(repo, commit, prefix, tar, only);
    // Gzipped here rather than by git, whose gzip changed with its version.
    await gzip(tar, path.join(stage, file));
    fs.rmSync(tar);
    const subs =
      submodules === undefined
        ? []
        : submodulesOf(repo, commit, url).filter(
            (s) => submodules === true || submodules.includes(s.path),
          );
    if (Array.isArray(submodules))
      for (const p of submodules)
        if (!subs.some((s) => s.path === p))
          throw new Error(`${url} at ${commit} has no submodule ${p}`);
    fs.rmSync(repo, { recursive: true, force: true });
    for (const s of subs)
      await archiveGit(
        s.url,
        s.commit,
        `${prefix}${s.path}/`,
        `${base}+${s.path.replace(/\//g, "+")}`,
        true,
        platforms,
        `git repository ${s.url}, commit ${s.commit}, submodule ${s.path} of ${file}`,
      );
  };

  if (o.own !== undefined) {
    const file = `${o.tool}.tar`;
    add({ file, what: o.own.what });
    await packTar(o.own.folder, path.join(stage, file), `${o.tool}/`);
  }
  for (const item of o.pin.items) {
    const first = parts.length;
    await packItem(item);
    const at = parts[first];
    if (at !== undefined)
      parts[first] = {
        ...at,
        ...(item.note === undefined ? {} : { note: item.note }),
        ...(item.bestMatch === undefined ? {} : { bestMatch: item.bestMatch }),
      };
  }

  async function packItem(item: SourceItem) {
    if (
      !("url" in item || "crates" in item ? isName(item.path) : item.path.split("/").every(isName))
    )
      throw new Error(`${o.tool}: source part ${item.path} isn't a name it can take`);
    if ("git" in item && !isCommit(item.commit))
      throw new Error(`${o.tool}: ${item.git} is pinned to ${item.commit}, not a full commit`);
    if ("svn" in item && !/^\d+$/.test(item.rev))
      throw new Error(`${o.tool}: ${item.svn} is pinned to ${item.rev}, not a revision`);
    const platforms = item.platforms;
    const base = item.path.replace(/\//g, "+");
    const { file, what } = partOf(o.tool, item);
    const part = { file, what, ...(platforms === undefined ? {} : { platforms }) };
    const taken = (await o.published?.take(part, stage)) ?? [];
    if (taken.length > 0) {
      log(`${o.tool} source: ${file}, as the hosts serve it`);
      for (const { file, what } of taken) add({ ...part, file, what });
      return;
    }
    if ("git" in item) {
      await archiveGit(
        item.git,
        item.commit,
        `${item.path}/`,
        base,
        item.submodules,
        platforms,
        what,
        item.paths,
      );
    } else if ("crates" in item) {
      log(`${o.tool} source: ${item.crates.length} crates`);
      const tree = path.join(o.work, `crates-${base}`);
      fs.mkdirSync(tree);
      for (const crate of item.crates) {
        const { file, url, sha256 } = crateOf(o.tool, crate);
        const to = path.join(tree, file);
        await o.download(url, to);
        const got = await sha256Of(to);
        if (got !== sha256) throw new Error(`${url}: SHA-256 ${got}, pinned ${sha256}`);
      }
      add(part);
      await packTar(tree, path.join(stage, file), `${item.path}/`);
      fs.rmSync(tree, { recursive: true, force: true });
    } else if ("url" in item) {
      log(`${o.tool} source: ${item.url}`);
      const to = path.join(stage, item.path);
      await o.download(item.url, to);
      const got = await sha256Of(to);
      if (got !== item.sha256)
        throw new Error(`${item.url}: SHA-256 ${got}, pinned ${item.sha256}`);
      add(part);
    } else {
      log(`${o.tool} source: ${item.svn} r${item.rev}`);
      const at = `${item.svn}@${item.rev}`;
      // An external is fetched at its own HEAD, not at the revision pinned.
      const externals = inRounds(`${at}: svn propget failed`, log, () =>
        svn(["propget", "-R", "svn:externals", "-r", item.rev, at]),
      );
      if (externals.trim() !== "")
        throw new Error(
          `${item.svn} at revision ${item.rev} has svn:externals, which no revision pins`,
        );
      const tree = path.join(o.work, `svn-${base}`);
      // Line endings alike on any machine; a failed round's partial tree
      // goes before the next, as svn exports into no folder that exists.
      inRounds(`${at}: svn export failed`, log, () => {
        fs.rmSync(tree, { recursive: true, force: true });
        svn([
          "export",
          "--quiet",
          "--ignore-externals",
          "--native-eol",
          "LF",
          "-r",
          item.rev,
          at,
          tree,
        ]);
      });
      add(part);
      await packTar(tree, path.join(stage, file), `${item.path}/`);
      fs.rmSync(tree, { recursive: true, force: true });
    }
  }

  // Platforms that share an archive, as a script's one archive does, are
  // said once.
  const builds = new Map<string, { platforms: Array<string>; b: BuildOf }>();
  for (const [platform, b] of Object.entries(o.builds)) {
    const same = builds.get(b.archive);
    if (same === undefined) builds.set(b.archive, { platforms: [platform], b });
    else same.platforms.push(platform);
  }
  const text = [
    `The source of ${o.tool} ${o.version} as Arroxy's tools hosts serve it.`,
    ...(o.licence === undefined ? [] : [`Its builds come under ${o.licence}.`]),
    "",
    o.pin.note,
    "",
    "Arroxy's builds",
    ...[...builds.values()].flatMap(({ platforms, b }) => [
      `  ${platforms.join(", ")}: ${b.archive}, ${b.assets.length === 0 ? "built from the parts below" : "repacked from"}`,
      ...b.assets.map((a) => `    ${a}`),
      ...Object.entries(b.added).map(
        ([inTool, from]) =>
          `    with ${inTool} added from ${from} in Arroxy's repository, as source`,
      ),
    ]),
    o.recipe,
    "",
    "The parts",
    wayLine(WAY),
    "Unpack every part into one folder: a repository's submodules are parts of",
    "their own that unpack into its folder.",
    "",
    ...parts.flatMap((p) => [
      p.file,
      `  ${p.what}`,
      `  The source of ${p.platforms === undefined ? "every build" : `the builds for ${p.platforms.join(", ")}`}`,
      ...(p.note === undefined ? [] : [`  ${p.note}`]),
      ...(p.bestMatch === undefined
        ? []
        : [`  The closest source found, not the exact one: ${p.bestMatch}`]),
    ]),
    "",
  ].join("\n");
  fs.writeFileSync(path.join(stage, "SOURCES.txt"), text);
  const name = sourceName(o);
  const tar = path.join(o.work, name);
  await packTar(stage, tar);
  const size = fs.statSync(tar).size;
  if (size >= MAX_SOURCE_BYTES)
    throw new Error(`${name} is ${size} bytes; the hosts take files under 2 GiB`);
  fs.renameSync(tar, path.join(o.out, name));
  fs.rmSync(stage, { recursive: true, force: true });
  return { name, sha256: await sha256Of(path.join(o.out, name)), size };
};

/** The parts of the source files `tars` that a new one may take (`published.ts`). */
export const partsOf = (tars: ReadonlyArray<string>): PublishedParts => publishedParts(tars, WAY);

const execFileAsync = promisify(execFile);

/**
 * Checks that each part of `pin` can be fetched, so a source that can't
 * fails a publish before its builds rather than after them: a repository's
 * server answers for it (`git ls-remote`; only the fetch finds whether it
 * still has the commit), a Subversion tree has the revision pinned, asked
 * with the login `packSource` uses, and `reach`, which throws when it
 * can't, gets each tarball and crate.  Up to 16 parts are checked at once,
 * and the parts that fail are checked again after the rest, up to three
 * times in all, as servers and networks fail now and then.  Throws naming
 * every part that can't be fetched.
 */
export const checkParts = async (o: {
  readonly tool: string;
  readonly pin: SourcePin;
  readonly reach: (url: string) => Promise<void>;
}): Promise<void> => {
  const git = (url: string) => () =>
    execFileAsync("git", ["ls-remote", url, "HEAD"], {
      timeout: 2 * 60_000,
      killSignal: "SIGKILL",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  const svnInfo = (url: string, rev: string) => () => {
    const [argv, options] = svnCall(["info", "-r", rev, `${url}@${rev}`]);
    return execFileAsync("svn", argv, { ...options, timeout: 2 * 60_000 });
  };
  const checks = o.pin.items.flatMap(
    (item): ReadonlyArray<{ part: string; check: () => Promise<unknown> }> => {
      if ("git" in item) return [{ part: `${item.path}: ${item.git}`, check: git(item.git) }];
      if ("url" in item)
        return [{ part: `${item.path}: ${item.url}`, check: () => o.reach(item.url) }];
      if ("crates" in item)
        return item.crates.map((crate) => ({
          part: `${item.path}: crate ${crate}`,
          check: () => o.reach(crateOf(o.tool, crate).url),
        }));
      return [
        {
          part: `${item.path}: Subversion ${item.svn} r${item.rev}`,
          check: svnInfo(item.svn, item.rev),
        },
      ];
    },
  );
  const why: Array<string | undefined> = [];
  let left = checks.map((c, i) => ({ ...c, i }));
  for (let pass = 1; pass <= 3 && left.length > 0; pass++) {
    const failed: typeof left = [];
    let next = 0;
    const worker = async () => {
      for (let k = next++; k < left.length; k = next++) {
        const c = left[k]!;
        try {
          await c.check();
          why[c.i] = undefined;
        } catch (e) {
          const { stderr: said, killed } = e as { stderr?: unknown; killed?: unknown };
          const text =
            killed === true
              ? "no answer in 2 minutes"
              : typeof said === "string" && said.trim() !== ""
                ? said
                : e instanceof Error
                  ? e.message
                  : String(e);
          why[c.i] = `${c.part}: ${text.trim().replace(/\s*\n\s*/g, " / ")}`;
          failed.push(c);
        }
      }
    };
    await Promise.all(Array.from({ length: 16 }, worker));
    left = failed;
  }
  const lines = why.filter((w) => w !== undefined);
  if (lines.length > 0)
    throw new Error(`${o.tool}'s source can't be fetched:\n  ${lines.join("\n  ")}`);
};

/**
 * The builds SOURCES.txt names for a tool's pins: every platform they pin,
 * whichever a run builds, in the list's platform order rather than the
 * pins', as the source file is one per version and a run of some platforms,
 * or of pins written in another order, must pack the same bytes.  Each is
 * the archive `archiveOf` names for its platform, repacked from its assets.
 */
export const buildsOf = (
  pins: {
    readonly [P in Platform]?: {
      readonly assets: ReadonlyArray<Asset>;
      readonly add?: { readonly [inTool: string]: string };
    };
  },
  archiveOf: (platform: Platform) => string,
): { [P in Platform]?: BuildOf } =>
  Object.fromEntries(
    platforms.flatMap((platform) => {
      const pin = pins[platform];
      return pin === undefined
        ? []
        : [
            [
              platform,
              {
                archive: archiveOf(platform),
                assets: pin.assets.map((a) =>
                  "url" in a
                    ? a.url
                    : `git repository ${a.git}, commit ${a.commit}, only ${a.paths.join(", ")}`,
                ),
                added: pin.add ?? {},
              },
            ],
          ];
    }),
  );

/** What a BtbN checkout's scripts pin, and what needs pinning by hand. */
export interface Btbn {
  readonly items: ReadonlyArray<GitItem>;
  readonly byHand: ReadonlyArray<string>;
}

// Options of `git submodule update` that take a value as the next word.
const VALUED = new Set([
  "--depth",
  "--filter",
  "--jobs",
  "-j",
  "--reference",
  "--reference-if-able",
]);

/**
 * Reads every script under `<checkout>/scripts.d` as text and returns a git
 * item for each repository it pins to a full commit, once per repository
 * and commit, named for its script (and its number, for a script's second
 * or third repository), with the submodules its download fetches.  A
 * repository's mirror is used where the script names an https one, as the
 * build fetched it from there (the commit pins the content either way); any
 * other, such as git://, which a network that lets only HTTPS out can't
 * reach, gives way to the repository.  Every tag, Subversion revision and
 * other download is left to `byHand`.
 */
export const btbnItems = (checkout: string, platforms?: ReadonlyArray<Platform>): Btbn => {
  const root = path.join(checkout, "scripts.d");
  const scripts = (fs.readdirSync(root, { recursive: true }) as Array<string>)
    .filter((f) => f.endsWith(".sh"))
    .sort();
  const items: Array<GitItem> = [];
  const byHand: Array<string> = [];
  for (const rel of scripts) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    const vars = new Map<string, string>();
    for (const m of text.matchAll(/^SCRIPT_([A-Z]+?)(\d*)="?([^"\n]*)"?\s*$/gm))
      if (m[1] !== undefined && m[3] !== undefined) vars.set(`${m[1]}${m[2] ?? ""}`, m[3]);
    const download = /^ffbuild_dockerdl\(\)\s*\{\n([\s\S]*?)^\}/m.exec(text)?.[1] ?? "";
    const name = path.basename(rel, ".sh").replace(/^\d+-/, "");
    for (const n of ["", "2", "3", "4"]) {
      const repo = vars.get(`REPO${n}`);
      if (repo === undefined) continue;
      const mirror = vars.get(`MIRROR${n}`);
      const url = mirror?.startsWith("https://") === true ? mirror : repo;
      const rev = vars.get(`REV${n}`);
      const commit = vars.get(`COMMIT${n}`) ?? "";
      if (rev !== undefined) {
        byHand.push(`${rel}: Subversion ${repo} at revision ${rev}`);
        continue;
      }
      if (!isCommit(commit)) {
        byHand.push(`${rel}: ${repo} at ${commit === "" ? "nothing pinned" : `tag ${commit}`}`);
        continue;
      }
      if (items.some((i) => i.git === url && i.commit === commit)) continue;
      let p = n === "" ? name : `${name}-${n}`;
      while (items.some((i) => i.path === p)) p = `${p}-${n === "" ? "1" : n}`;
      // The script's own repository is the one its submodule update runs in.
      const update = n === "" ? /git submodule update([^\n"]*)/.exec(download)?.[1] : undefined;
      const words = update?.trim().split(/\s+/) ?? [];
      const named = words.filter(
        (w, i) => !w.startsWith("-") && !VALUED.has(words[i - 1] ?? "") && w !== "",
      );
      items.push({
        git: url,
        commit,
        path: p,
        ...(update === undefined ? {} : { submodules: named.length === 0 ? true : named }),
        ...(platforms === undefined ? {} : { platforms }),
      });
    }
    for (const line of download.split("\n")) {
      const l = line.trim();
      if (
        l === "" ||
        /^(?:default_dl\b|true$|return 0$|#)/.test(l) ||
        /git-mini-clone|git (?:-C \S+ )?(?:clone|checkout)|git submodule update|git fetch --unshallow|\bsvn\b.*\bcheckout\b/.test(
          l,
        ) ||
        /^echo "(?:rm -rf [^"]*|cd [^"&]*|autoreconf -i)"$/.test(l)
      )
        continue;
      byHand.push(`${rel}: its download also runs ${l}`);
    }
    for (const m of text.matchAll(/^.*(?:\b(?:cargo|wget|pip3?)\s|\bcurl\s+-).*$/gm))
      if (!download.includes(m[0])) byHand.push(`${rel}: its build runs ${m[0].trim()}`);
  }
  return { items, byHand };
};

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { platforms: { type: "string" } },
  });
  const [what, checkout] = positionals;
  if (what !== "btbn" || checkout === undefined) {
    console.error("usage: sources.ts btbn <FFmpeg-Builds checkout> [--platforms a,b]");
    process.exit(2);
  }
  const { items, byHand } = btbnItems(
    checkout,
    values.platforms?.split(",") as ReadonlyArray<Platform> | undefined,
  );
  console.log(JSON.stringify(items, null, 2));
  for (const line of byHand) console.error(`pin by hand: ${line}`);
}
