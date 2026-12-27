// Keeps the published tools list on yt-dlp's and gallery-dl's newest stables
// (`UPDATED`) with no person in between: the steps of
// `.github/workflows/tools.yml`, one command for each, in the order it runs
// them.  Only `sign` sees a key.
//
//   look     what there is to do: a newer stable to build, or a list to renew
//            because it expires soon or a host serves another one
//   build    the builds, and the list to publish if every release passes, on
//            the list served now (`proposed`)
//   cache    a tools cache for this computer of what that list gives a release,
//            for that release's own real-tool tests (ARROXY_DEV_TOOLS)
//   unpack   the Windows files of the new builds, for Microsoft Defender's scan
//            (scripts/defender.ps1)
//   place    the list to sign, from what that scan and the tests of each
//            release said: which Arroxy may run the new version (`placed`)
//   sign     signs that list and publishes it; or, with nothing built, signs
//            the served one again: renewed, or with a version taken back, kept
//            out or let in again; or takes a tool's files down
//
// And one for `.github/workflows/tools-intel.yml`, which tests what is out:
//
//   served   the list served now, in place of a build's, and the newest release
//
// The list served now is the one record of what is published.  The version
// `pins.json` pins is what the repository's own tests run on; every publish
// takes the newest of that one, the served one and upstream's, never one
// withdrawn, so an old pin takes no one back (`target`).
//
// A run updates one tool, so that a release's failing test says which one it
// can't run.  With more than one thing to do, a look takes one by lot, so that
// one that fails every time, such as a release its author didn't sign, keeps
// neither the other tool nor the list's renewal waiting for long.
//
// What a run is asked for is `WHAT`: `newest` (one of `UPDATED` alone, everything
// else as the served list has it), `everything` (each tool as the pins have it, with
// main's order of downloaders, refused sites and consent places), `withdraw`,
// `block`, `restore`, `takedown` or `served` (what is out is tested, and
// nothing changes); `look` turns `newest` into `renew` when it takes the list's
// renewal.

import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  decodeList,
  encodeList,
  everyVersion,
  forCore,
  type Gated,
  type Manifest,
  type Platform,
  type Tool,
  type Version,
} from "../../packages/manifest/src/manifest.ts";
import { generateKeys, sign as signBytes } from "../../packages/manifest/src/sign.ts";
import { unpackTarBr } from "../../packages/manifest/src/tar.ts";
import { LIST, servedHost, SIG } from "./hosts.ts";
import {
  blocked,
  filesOf,
  publish,
  restored,
  revise,
  takeDown,
  toolHosts,
  withdrawn,
} from "./publish.ts";
import { type Carried, fetchCarried, KEY, readShipped } from "./shipped.ts";
import type { Sources } from "./sources.ts";
import { compareVersions, newestOf, upstreamOf } from "./versions.ts";
import * as galleryDl from "./gallerydl.ts";
import type { Release, UpstreamPin } from "./upstream.ts";
import * as ytDlp from "./ytdlp.ts";

/**
 * The tools a new stable of which is published as it comes out: how each one's
 * newest stable and a release's entries are read from upstream, and the command
 * that makes a build say its version, whose
 * first word names a file of the build.
 */
const UPDATED: {
  readonly [tool: string]: {
    readonly newestStable: () => Promise<string>;
    readonly releaseOf: (
      version: string,
      pin: UpstreamPin,
      source: Sources[string],
    ) => Promise<Release>;
    readonly says: readonly [file: string, ...args: ReadonlyArray<string>];
  };
} = {
  "yt-dlp": { ...ytDlp, says: ["yt-dlp", "--ignore-config", "--version"] },
  "gallery-dl": { ...galleryDl, says: ["python", "-I", "-m", "gallery_dl", "--version"] },
};
const DAY_MS = 86_400_000;
/** A list with less left than this is published again as it is: half its term. */
export const RENEW_MS = 15 * DAY_MS;
/** The longest a hold may last, so one forgotten can't stop updates for good. */
export const HOLD_MS = 2 * DAY_MS;

const here = (name: string) => path.join(import.meta.dirname, name);
const json = <T>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");
type Pins = { readonly [tool: string]: UpstreamPin };
/** The version to build of each tool a run updates. */
type Builds = Readonly<Record<string, string>>;

/** The version of `tool` a list published now should lead with: the newest known, but never one withdrawn. */
export const target = (list: Manifest, tool: string, upstream: string, pinned: string): string => {
  const known = [upstream, pinned, ...everyVersion(list.tools[tool]!).map((v) => v.version)];
  const newest = newestOf(known.filter((v) => list.withdrawn?.includes(`${tool}@${v}`) !== true));
  if (newest === undefined) throw new Error(`every known ${tool} was withdrawn`);
  return newest;
};

/**
 * Whether automatic publishing is held at `nowMs` by `hold`, the time
 * `TOOLS_HOLD` gives for a release gate to finish on the list it started with.
 * A withdrawal is never held.  Throws on a hold too long or that is no time.
 */
export const isHeld = (hold: string | undefined, nowMs: number): boolean => {
  if (hold === undefined || hold === "") return false;
  const until = Date.parse(hold);
  if (Number.isNaN(until)) throw new Error(`TOOLS_HOLD isn't a time: ${hold}`);
  if (until - nowMs > HOLD_MS) throw new Error(`TOOLS_HOLD is over two days away: ${hold}`);
  return nowMs < until;
};

/** Whether `version` is newer than every one of `tool` `list` names. */
export const isNew = (list: Manifest, tool: string, version: string): boolean =>
  everyVersion(list.tools[tool]!).every((v) => compareVersions(version, v.version) > 0);

/**
 * Why to sign the served list again as it is, in words for the run's log; none
 * when there is no need.  `others` are the hosts that serve another list, as
 * after a publish cut short or a withdrawal while one was down.
 */
export const renewal = (
  list: Manifest,
  others: ReadonlyArray<string>,
  nowMs: number,
): string | undefined => {
  if (Date.parse(list.expires) - nowMs < RENEW_MS) return `the list expires ${list.expires}`;
  if (others.length > 0) return `${others.join(", ")} serves another list than ${list.sequence}`;
  return undefined;
};

// What stays gated behind a new version that is gated itself: the one that led,
// to fall back to, and those for other cores than it, which some of them may
// have nothing newer than.
const behind = (was: Tool): ReadonlyArray<Gated> =>
  (was.gated ?? []).filter((g, i, [leads]) => i === 0 || !isDeepStrictEqual(g.if, leads!.if));

// `tool` as a list made on one that has it as `was` lists it, from `is`, what
// the build made of it: every version `was` gates still gated, and a changed
// build of the one that leads for the cores it is for gated as that one is,
// since it is the same upstream version that broke something in the others.
const updated = (tool: string, before: Manifest, is: Tool): Pick<Tool, "versions" | "gated"> => {
  const was = before.tools[tool]!;
  const next = is.versions[0]!;
  const [leads] = was.gated ?? [];
  if (
    leads !== undefined &&
    leads.after === undefined &&
    isNew(before, tool, next.version) &&
    upstreamOf(leads.version) === upstreamOf(next.version)
  )
    return { versions: was.versions, gated: [{ ...next, if: leads.if }, ...behind(was)] };
  const inPlace = <V extends Version>(all: ReadonlyArray<V>) =>
    all.map((v) => (v.version === next.version ? { ...v, ...next } : v));
  const under = is.versions[1]?.version ?? "0";
  const [versions, gated] = isNew(before, tool, next.version)
    ? [
        is.versions,
        (was.gated ?? [])
          .filter((g) => compareVersions(g.version, under) > 0)
          .slice(0, 1)
          .map((g) => ({ ...g, after: next.version })),
      ]
    : [inPlace(was.versions), inPlace(was.gated ?? [])];
  return { versions, ...(gated.length === 0 ? {} : { gated }) };
};

/**
 * The list to test, and to publish if every release passes: `built`, which
 * `build.ts` made on `before`, with every version `before` gates still gated.
 * With `alone`, only that tool's new version is taken from `built`: anything
 * else main has changed since waits for a run asked for it.  A version `before`
 * already lists takes its new builds in its place, for the same cores; a changed
 * build of a gated one leads for the cores that one is for; any other new one
 * leads for all, the gated one before it stays listed to fall back to while it
 * is newer than what every core falls back to.
 */
export const proposed = (before: Manifest, built: Manifest, alone?: string): Manifest => {
  const tools = Object.fromEntries(
    (alone === undefined ? Object.keys(UPDATED) : [alone])
      .filter((tool) => built.tools[tool] !== undefined && before.tools[tool] !== undefined)
      .map((tool) => {
        const { gated: _, ...rest } = (alone === undefined ? built : before).tools[tool]!;
        return [tool, { ...rest, ...updated(tool, before, built.tools[tool]!) }];
      }),
  );
  return alone === undefined
    ? { ...built, tools: { ...built.tools, ...tools } }
    : {
        ...before,
        sequence: built.sequence,
        expires: built.expires,
        tools: { ...before.tools, ...tools },
      };
};

/** What a release's tests said of the new version, on every system: absent for no verdict. */
export type Verdicts = ReadonlyMap<string, boolean>;

/**
 * `next`, a list `proposed` made on `before`, as the tests of each release
 * allow it, `verdicts` by release: as it is when all pass.  A new version of one
 * of `UPDATED` that fails with an older release, when it is all that `next`
 * changes, is gated to the first release on which it and every later one passes,
 * and `versions` stays as `before` has it.  Answers undefined when no one may be given `next`:
 * the newest release fails, or an older one does and something other than
 * that one new version may be why.
 */
export const placed = (
  before: Manifest,
  next: Manifest,
  verdicts: Verdicts,
): Manifest | undefined => {
  const releases = [...verdicts.keys()].sort(compareVersions);
  if (releases.length === 0) throw new Error("no release tested the list");
  const failed = releases.findLastIndex((r) => verdicts.get(r) === false);
  if (failed === -1) return next;
  const from = releases[failed + 1];
  const [tool, ...others] = Object.keys(next.tools).filter(
    (t) => !isDeepStrictEqual(before.tools[t], next.tools[t]),
  );
  const was = tool === undefined ? undefined : before.tools[tool];
  if (tool === undefined || others.length > 0 || was === undefined || UPDATED[tool] === undefined)
    return undefined;
  const { versions, gated: held = [] } = next.tools[tool]!;
  const already = held.find((v) => isNew(before, tool, v.version));
  const version = already ?? versions[0]!;
  const rest = (l: Manifest) => ({
    ...l,
    sequence: 0,
    expires: "",
    tools: { ...l.tools, [tool]: 0 },
  });
  if (
    from === undefined ||
    !isNew(before, tool, version.version) ||
    !isDeepStrictEqual(rest(before), rest(next))
  )
    return undefined;
  // Never for an older core than it was held back to: that one's tests ran
  // without it.
  const least = already?.if["core"] ?? from;
  const core = compareVersions(least, from) > 0 ? least : from;
  const gated = [{ ...version, if: { core } }, ...behind(was)];
  return { ...next, tools: { ...next.tools, [tool]: { ...was, gated } } };
};

/**
 * Whether Defender flags a Windows file of the new builds, by the scan's
 * verdict, `clean` or `flagged`; throws on any other, so that a scan that gave
 * none publishes nothing.
 */
export const flaggedIn = (verdict: string): boolean => {
  if (verdict !== "clean" && verdict !== "flagged")
    throw new Error(
      "Defender couldn't be asked: this says nothing of the tools, and the next look tries again",
    );
  return verdict === "flagged";
};

const download = async (list: Manifest, name: string, want: string) => {
  for (const host of list.hosts) {
    const bytes = await servedHost(host)
      .get(name)
      .catch(() => undefined);
    if (bytes !== undefined && sha256(bytes) === want) return bytes;
  }
  return undefined;
};

/**
 * Builds the list to test (`proposed`) and the builds no host serves yet into
 * `out`, over `carried`, the list served now, and answers the list's SHA-256.
 * `builds` are the versions to build of `UPDATED`'s tools: with `newest` one, and
 * every other tool stays as listed; with `everything` all, beside the pins.
 */
const build = async (o: {
  readonly what: "newest" | "everything";
  readonly builds: Builds;
  readonly carried: Carried;
  readonly publicKey: string;
  readonly out: string;
  readonly pull: string;
  readonly hosts: ReadonlyArray<string>; // to move the list to; none to stay
}) => {
  const { list } = o.carried;
  const hosts = o.hosts.length === 0 ? list.hosts : o.hosts;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tools-update-"));
  const pins = json<Pins>(here("pins.json"));
  const sources = json<Sources>(here("sources.json"));
  const alone = o.what === "newest";
  const asListed = alone ? Object.keys(list.tools).filter((t) => o.builds[t] === undefined) : [];
  const made = await Promise.all(
    Object.entries(o.builds).map(async ([tool, version]) => {
      const [pin, source] = [pins[tool]!, sources[tool]!];
      const release =
        version === pin.version
          ? { pin, source }
          : await UPDATED[tool]!.releaseOf(version, pin, source);
      return [tool, release] as const;
    }),
  );
  const each = (part: "pin" | "source") =>
    Object.fromEntries(made.map(([tool, release]) => [tool, release[part]]));
  const at = (name: string, value: unknown) => {
    fs.writeFileSync(
      path.join(work, name),
      typeof value === "string" ? value : JSON.stringify(value),
    );
    return path.join(work, name);
  };
  const previous = path.join(work, "previous");
  fs.mkdirSync(previous);
  fs.writeFileSync(path.join(previous, LIST), o.carried.bytes);
  fs.writeFileSync(path.join(previous, SIG), o.carried.sig);
  for (const [name, f] of filesOf(list)) {
    if (asListed.includes(f.tool)) continue;
    const bytes = await download(list, name, f.sha256);
    if (bytes === undefined) console.error(`no host serves ${name} intact`);
    else fs.writeFileSync(path.join(previous, name), bytes);
  }
  fs.mkdirSync(o.out, { recursive: true });
  await new Promise<void>((resolve, reject) =>
    spawn(
      process.execPath,
      [
        here("build.ts"),
        "--unsigned",
        "--public-key",
        at("key.pub", o.publicKey),
        "--pins",
        at("pins.json", { ...(alone ? {} : pins), ...each("pin") }),
        "--sources",
        at("sources.json", { ...(alone ? {} : sources), ...each("source") }),
        "--out",
        o.out,
        "--base-url",
        hosts[0]!,
        "--hosts",
        hosts.join(),
        "--previous",
        previous,
        ...(asListed.length === 0 ? [] : ["--as-listed", asListed.join()]),
        ...(o.pull === "" ? [] : ["--pull", o.pull]),
      ],
      {
        stdio: "inherit",
        // A thread for each archive it packs at once, one per core, and a few
        // for its file reads; libuv starts 4.
        env: { ...process.env, UV_THREADPOOL_SIZE: String(os.availableParallelism() + 4) },
      },
    )
      .on("error", reject)
      .on("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`build.ts failed: exit ${code}`)),
      ),
  );
  for (const [name, f] of filesOf(list)) {
    const file = path.join(o.out, name);
    // Those a host serves already need no carrying from job to job; other hosts
    // hold none of them.
    if (o.hosts.length === 0) {
      if (fs.existsSync(path.join(previous, name))) fs.rmSync(file, { force: true });
    } else if (!fs.existsSync(file)) {
      const bytes = await download(list, name, f.sha256);
      if (bytes !== undefined) fs.writeFileSync(file, bytes);
    }
  }
  fs.rmSync(work, { recursive: true, force: true });
  const bytes = encodeList(
    proposed(list, listIn(o.out), alone ? Object.keys(o.builds)[0] : undefined),
  );
  fs.writeFileSync(path.join(o.out, LIST), bytes);
  return sha256(bytes);
};

const listIn = (folder: string): Manifest => {
  const decoded = decodeList(fs.readFileSync(path.join(folder, LIST)));
  if (decoded._tag === "bad") throw new Error(`the list in ${folder} is ${decoded.why}`);
  return decoded.list;
};
// The list the build job made, by the hash that job gave (`LIST_SHA256`), not
// by where it lies: the jobs that test run others' code, which could replace a
// run's files.  The list's own hashes bind the builds.
const builtList = (folder: string): Manifest => {
  if (sha256(fs.readFileSync(path.join(folder, LIST))) !== need("LIST_SHA256"))
    throw new Error("the list isn't the one the build made");
  return listIn(folder);
};

/**
 * Writes into `out` what `ARROXY_DEV_TOOLS` names: the version of each tool
 * the built list gives Arroxy `release` on `platform`, from `folder` or the
 * hosts, each byte the one that will be published, listed where the tests'
 * fixture site serves them and signed with a key made here; and checks that each
 * of `builds` the release gets says it is that version, which upstream's
 * signature may not.
 */
const cache = async (
  folder: string,
  out: string,
  release: string,
  platform: Platform,
  builds: Builds,
) => {
  const list = forCore(builtList(folder), release);
  fs.mkdirSync(out, { recursive: true });
  const tools: Record<string, Tool> = {};
  for (const [tool, { versions }] of Object.entries(list.tools)) {
    const { version, platforms } = versions[0]!;
    const b = platforms[platform];
    if (b === undefined) continue;
    const name = path.posix.basename(new URL(b.url).pathname);
    const own = path.join(folder, name);
    const bytes = fs.existsSync(own) ? fs.readFileSync(own) : await download(list, name, b.sha256);
    if (bytes === undefined || sha256(bytes) !== b.sha256)
      throw new Error(`${name} isn't the file the list names`);
    fs.writeFileSync(path.join(out, name), bytes);
    const url = `http://fixture.test/tools/${name}`;
    tools[tool] = { versions: [{ version, platforms: { [platform]: { ...b, url } } }] };
  }
  const keys = generateKeys();
  const bytes = encodeList({ ...list, hosts: [], tools });
  fs.writeFileSync(path.join(out, LIST), bytes);
  fs.writeFileSync(path.join(out, SIG), signBytes(bytes, keys.privateKey));
  fs.writeFileSync(path.join(out, KEY), keys.publicKey);

  for (const [tool, built] of Object.entries(builds)) {
    const { version, platforms } = tools[tool]!.versions[0]!;
    if (version !== built) {
      console.error(`Arroxy ${release} gets ${tool} ${version}, not the ${built} built`);
      continue;
    }
    const b = platforms[platform]!;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-version-"));
    await unpackTarBr(path.join(out, path.posix.basename(b.url)), dir);
    const [file, ...args] = UPDATED[tool]!.says;
    const says = execFileSync(path.join(dir, b.files[file]!), args, { encoding: "utf8" }).trim();
    fs.rmSync(dir, { recursive: true, force: true });
    if (says !== upstreamOf(version))
      throw new Error(`the build listed as ${tool} ${version} says it is ${says}`);
  }
};

/**
 * Unpacks into `out`, a folder for each, every Windows build of the built list
 * that `folder` holds, which are those no host serves yet, and answers how
 * many there are.
 */
export const unpackWindows = async (list: Manifest, folder: string, out: string) => {
  let count = 0;
  for (const [tool, t] of Object.entries(list.tools))
    for (const { version, platforms } of everyVersion(t)) {
      const b = platforms["win32-x64"];
      if (b === undefined) continue;
      const archive = path.join(folder, path.posix.basename(new URL(b.url).pathname));
      if (!fs.existsSync(archive)) continue;
      if (sha256(fs.readFileSync(archive)) !== b.sha256)
        throw new Error(`${archive} isn't the file the list names`);
      const to = path.join(out, `${tool}-${version}`);
      fs.mkdirSync(to, { recursive: true });
      await unpackTarBr(archive, to);
      count++;
    }
  return count;
};

/**
 * Throws unless the list reader of the release checked out at `release` takes
 * `after` as newer than `before` and finds in it a version of every tool, for
 * every platform, that it found one of in `before`: no published Arroxy may
 * stumble over a list made after it.
 */
export const readBy = async (release: string, before: Uint8Array, after: Uint8Array) => {
  const reader = (await import(
    pathToFileURL(path.join(release, "packages/manifest/src/manifest.ts")).href
  )) as Pick<
    typeof import("../../packages/manifest/src/manifest.ts"),
    "decodeList" | "isNewer" | "buildsFor" | "platforms"
  >;
  const [was, is] = [before, after].map((bytes) => reader.decodeList(bytes));
  if (was?._tag !== "ok" || is?._tag !== "ok") throw new Error(`${release} can't read the list`);
  const verdict = reader.isNewer(is.list, was.list, Date.now());
  if (verdict !== "newer") throw new Error(`${release} takes the list as ${verdict}`);
  for (const tool of Object.keys(was.list.tools))
    for (const platform of reader.platforms)
      if (
        reader.buildsFor(was.list, tool, platform).length > 0 &&
        reader.buildsFor(is.list, tool, platform).length === 0
      )
        throw new Error(`${release} finds no ${tool} for ${platform} in the list`);
};

// ---- GitHub, for the steps' own questions.

const api = async (at: string) => {
  const token = process.env["GITHUB_TOKEN"];
  const res = await fetch(`https://api.github.com/repos/${need("GITHUB_REPOSITORY")}${at}`, {
    headers: {
      accept: "application/vnd.github+json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${at}: HTTP ${res.status}`);
  return (await res.json()) as unknown;
};

/**
 * The releases a new version is tested with, oldest first, of `published`: the
 * first, which reads `versions` alone, and the newest three.  One between them
 * takes what its neighbours on both sides pass.
 */
export const testedReleases = (published: ReadonlyArray<string>): ReadonlyArray<string> => {
  const all = [...new Set(published)].sort(compareVersions);
  return [...new Set([...all.slice(0, 1), ...all.slice(-3)])];
};

const publishedReleases = async () =>
  (
    (await api("/releases?per_page=100")) as ReadonlyArray<{
      readonly tag_name: string;
      readonly draft: boolean;
    }>
  ).flatMap(({ tag_name, draft }) => {
    const version = /^v([1-9]\d*\.\d+\.\d+)$/.exec(tag_name)?.[1];
    return draft || version === undefined ? [] : [version];
  });

/** The artifact that says a version failed the newest release's tests or Defender's scan; it lasts a day, then both run again. */
const refusalOf = (tool: string, version: string, release: string) =>
  `refused-${tool}-${version}-on-${release}`;

// Another run of this workflow started before this one that may still publish:
// one older than three hours waits for a runner GitHub doesn't have, and a new
// run may get one first.
const goingRun = async (nowMs: number) => {
  const runs = (await api("/actions/workflows/tools.yml/runs?per_page=30")) as {
    readonly workflow_runs: ReadonlyArray<{
      readonly id: number;
      readonly status: string;
      readonly created_at: string;
    }>;
  };
  return runs.workflow_runs.find(
    (r) =>
      r.id < Number(need("GITHUB_RUN_ID")) &&
      r.status !== "completed" &&
      nowMs - Date.parse(r.created_at) < 3 * 3_600_000,
  )?.id;
};

const need = (name: string) => {
  const v = process.env[name];
  if (v === undefined || v === "") throw new Error(`update.ts needs ${name} set`);
  return v;
};
const output = (values: Readonly<Record<string, string>>) => {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}\n`);
  process.stdout.write(lines.join(""));
  if (process.env["GITHUB_OUTPUT"] !== undefined)
    fs.appendFileSync(process.env["GITHUB_OUTPUT"], lines.join(""));
};
// The hosts HOSTS moves the list to, in order: with every tool built, never by
// an update of one.
const movedTo = (what: string): ReadonlyArray<string> => {
  const hosts = process.env["HOSTS"] ?? "";
  if (hosts !== "" && what !== "everything") throw new Error("HOSTS goes with everything");
  return hosts === "" ? [] : hosts.split(",");
};
// What `look` found to build, for the jobs after it.
const buildsAsked = (): Builds => {
  const builds = JSON.parse(need("BUILDS")) as Builds;
  const tools = Object.keys(builds);
  if (tools.length === 0 || !tools.every((t) => Object.hasOwn(UPDATED, t)))
    throw new Error(`BUILDS names no tool to update: ${need("BUILDS")}`);
  if (need("WHAT") === "newest" && tools.length > 1) throw new Error("newest updates one tool");
  return builds;
};
const named = (builds: Builds) =>
  Object.entries(builds)
    .map(([tool, version]) => `${tool} ${version}`)
    .join(" and ");
const versionsAsked = () => need("VERSIONS").split(",");
// Read strictly: a file that doesn't parse as the tools' names would otherwise
// turn every takedown off.
const takenDownTools = (): ReadonlyArray<string> => {
  const { tools } = json<{ readonly tools?: unknown }>(here("taken-down.json"));
  if (!Array.isArray(tools) || !tools.every((t) => typeof t === "string"))
    throw new Error('taken-down.json must be {"tools": [<tool>, …]}');
  return tools as ReadonlyArray<string>;
};

const commands: Readonly<Record<string, (args: Record<string, string>) => Promise<void>>> = {
  look: async () => {
    const what = need("WHAT");
    if (what !== "newest" && what !== "everything") return output({ what, go: "false" });
    const nowMs = Date.now();
    const { list, bytes, sig } = await fetchCarried(readShipped());
    const same = async (url: string, name: string, as: Uint8Array) =>
      sha256((await servedHost(url).get(name)) ?? new Uint8Array()) === sha256(as);
    const others: Array<string> = [];
    for (const url of list.hosts)
      if (!(await same(url, LIST, bytes)) || !(await same(url, SIG, sig))) others.push(url);
    const stop = (why: string) => {
      console.error(why);
      output({ what, go: "false" });
    };
    // A candidate, main's own code under the version it will be released as,
    // tells whether a version waits for that release.
    const candidate = process.env["CANDIDATE"] ?? "";
    if (candidate !== "" && !/^\d+\.\d+\.\d+$/.test(candidate))
      throw new Error(`a candidate is a version, x.y.z: ${candidate}`);
    const releases = [
      ...testedReleases(await publishedReleases()),
      ...(candidate === "" ? [] : [candidate]),
    ];
    const newest = releases.at(-1);
    if (newest === undefined) throw new Error("no release is published to test with");
    const refused = async (tool: string, version: string) => {
      if (process.env["GITHUB_EVENT_NAME"] !== "schedule") return false;
      const { artifacts } = (await api(
        `/actions/artifacts?name=${refusalOf(tool, version, newest)}`,
      )) as { readonly artifacts: ReadonlyArray<{ readonly expired: boolean }> };
      return artifacts.some((a) => !a.expired);
    };
    // The releases' tests need every tool, so while one is down nothing is built.
    const down = takenDownTools();
    if (what === "everything" && down.length > 0)
      throw new Error(`${down.join(", ")} is taken down: lift that first`);
    // One upstream that doesn't answer keeps no other tool, nor the list's
    // renewal, waiting; with nothing else to do, the look fails for it.
    const pins = json<Pins>(here("pins.json"));
    const unread: Array<unknown> = [];
    const newestKnown: Record<string, string> = {};
    for (const [tool, { newestStable }] of Object.entries(UPDATED))
      try {
        newestKnown[tool] = target(list, tool, await newestStable(), pins[tool]!.version);
      } catch (e) {
        if (what === "everything") throw e;
        console.log(`::warning::${tool}: ${e instanceof Error ? e.message : String(e)}`);
        unread.push(e);
      }
    const not: Array<string> = [];
    const todo: Array<{ readonly why: string; readonly builds?: Builds }> = [];
    if (what === "everything")
      todo.push({ why: `to build: ${named(newestKnown)}`, builds: newestKnown });
    for (const [tool, version] of what === "everything" ? [] : Object.entries(newestKnown)) {
      const why = !isNew(list, tool, version)
        ? `${tool} ${version} is listed`
        : down.length > 0
          ? `${down.join(", ")} is taken down, so ${tool} ${version} can't be tested`
          : (await refused(tool, version))
            ? `${tool} ${version} was refused with Arroxy ${newest} within the last day`
            : undefined;
      if (why === undefined)
        todo.push({ why: `to build: ${tool} ${version}`, builds: { [tool]: version } });
      else not.push(why);
    }
    const due = what === "everything" ? undefined : renewal(list, others, nowMs);
    if (due !== undefined) todo.push({ why: due });
    const next = todo[Math.floor(Math.random() * todo.length)];
    if (next === undefined && unread.length > 0) throw unread[0];
    if (next === undefined)
      return stop(`nothing to do: ${not.join(", ")}, good until ${list.expires}`);
    const { why, builds } = next;
    if (todo.length > 1) console.error(`one by lot of: ${todo.map((t) => t.why).join("; ")}`);
    if (isHeld(process.env["TOOLS_HOLD"], nowMs))
      return stop(`${why}, but publishing is held until ${process.env["TOOLS_HOLD"]}`);
    const going = await goingRun(nowMs);
    if (going !== undefined) return stop(`${why}, and run ${going} is at it`);
    console.error(why);
    if (builds === undefined) return output({ what: "renew", go: "false" });
    output({
      what,
      go: "true",
      builds: JSON.stringify(builds),
      releases: JSON.stringify(
        releases.map((r) => ({ release: r, ref: r === candidate ? "" : `refs/tags/v${r}` })),
      ),
    });
  },
  build: async ({ out }) => {
    const what = need("WHAT");
    if (what !== "newest" && what !== "everything") throw new Error(`${what} builds nothing`);
    const shipped = readShipped();
    const carried = await fetchCarried(shipped);
    const made = await build({
      what,
      builds: buildsAsked(),
      carried,
      publicKey: shipped.publicKey,
      out: path.resolve(out ?? ""),
      pull: process.env["VERSIONS"] ?? "",
      hosts: movedTo(what),
    });
    output({ base: String(carried.list.sequence), sha256: made });
  },
  served: async ({ folder = "" }) => {
    const { list, bytes } = await fetchCarried(readShipped());
    const release = testedReleases(await publishedReleases()).at(-1);
    if (release === undefined) throw new Error("no release is published to test with");
    const { tools } = forCore(list, release);
    const gets = Object.entries(tools).map(([tool, t]) => [tool, t.versions[0]!.version]);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, LIST), bytes);
    console.error(`Arroxy ${release} gets ${named(Object.fromEntries(gets))}`);
    output({ release, sha256: sha256(bytes) });
  },
  cache: async ({ folder, out, release }) =>
    cache(
      path.resolve(folder ?? ""),
      path.resolve(out ?? ""),
      release ?? "",
      `${process.platform}-${process.arch}` as Platform,
      // Of what is out already, the tests alone say whether it runs.
      need("WHAT") === "served" ? {} : buildsAsked(),
    ),
  unpack: async ({ folder = "", out = "" }) => {
    const builds = await unpackWindows(builtList(folder), folder, path.resolve(out));
    // Such a run builds a tool's new version, for Windows too.
    if (builds === 0 && need("WHAT") === "newest")
      throw new Error("the build holds no Windows file of the new version to scan");
    output({ builds: String(builds) });
  },
  // `verdicts` holds a file for each release and system, `<release>_<system>`,
  // saying `success` or `failure`, and `defender`, saying `clean` or `flagged`,
  // each with the hash of the list it is of: a run started again builds its list
  // anew, beside what its earlier attempt left.  `releases` holds a checkout of
  // each, by version.
  place: async ({ folder = "", verdicts: said = "", releases = "" }) => {
    const { list, bytes } = await fetchCarried(readShipped());
    if (String(list.sequence) !== need("BASE")) {
      console.error(`list ${list.sequence} was published meanwhile: the next look starts again`);
      return output({ go: "false" });
    }
    const asked = JSON.parse(need("RELEASES")) as ReadonlyArray<{ readonly release: string }>;
    const systems = need("SYSTEMS").split(",");
    const verdictOf = (name: string) => {
      const file = path.join(said, name);
      if (!fs.existsSync(file)) return "";
      const [verdict = "", list] = fs.readFileSync(file, "utf8").trim().split(" ");
      return list === need("LIST_SHA256") ? verdict : "";
    };
    const flagged = flaggedIn(verdictOf("defender"));
    const verdicts = new Map<string, boolean>();
    for (const { release } of asked)
      for (const system of systems) {
        const verdict = verdictOf(`${release}_${system}`);
        if (verdict !== "success" && verdict !== "failure")
          throw new Error(
            `no verdict from Arroxy ${release}'s tests on ${system}: this says nothing of the tools, and the next look tries again`,
          );
        console.error(`Arroxy ${release} on ${system}: ${verdict}`);
        verdicts.set(release, (verdicts.get(release) ?? true) && verdict === "success");
      }
    const builds = buildsAsked();
    const next = flagged ? undefined : placed(list, builtList(folder), verdicts);
    if (next === undefined) {
      const everything = need("WHAT") === "everything";
      const why = flagged
        ? "Defender flags a Windows file of a new build"
        : everything
          ? "a release fails with a list that changes more than one tool's version"
          : `${named(builds)} fails the newest release's tests`;
      if (everything) throw new Error(`${why}: not published`);
      console.error(`${why}: not published`);
      const [[tool, version]] = Object.entries(builds) as [[string, string]];
      return output({ go: "false", refused: refusalOf(tool, version, asked.at(-1)!.release) });
    }
    for (const [tool, version] of Object.entries(builds)) {
      const only = next.tools[tool]!.gated?.find((g) => g.version === version)?.if;
      // Shown on the run's page, since the run is green.
      if (only !== undefined)
        console.log(
          `::warning::${tool} ${version} goes only to Arroxy with ${JSON.stringify(only)}: an older release's tests fail with it`,
        );
    }
    const after = encodeList(next);
    for (const { release } of asked) await readBy(path.join(releases, release), bytes, after);
    fs.writeFileSync(path.join(folder, LIST), after);
    output({ go: "true", sha256: sha256(after) });
  },
  sign: async ({ folder = "" }) => {
    const what = need("WHAT");
    const takenDown = takenDownTools();
    const o = {
      hosts: toolHosts({
        storeUrl: need("STORE_URL"),
        storeToken: need("STORE_TOKEN"),
        githubRepo: need("TOOLS_REPO"),
        githubTag: need("TOOLS_TAG"),
        githubToken: need("TOOLS_GITHUB_TOKEN"),
      }),
      privateKey: need("ARROXY_TOOLS_KEY"),
      publicKey: readShipped().publicKey,
      takenDown,
      log: (line: string) => console.error(line),
    };
    switch (what) {
      case "withdraw":
        await revise({ ...o, urgent: true, change: (list) => withdrawn(list, versionsAsked()) });
        return;
      case "block":
        await revise({ ...o, urgent: true, change: (list) => blocked(list, versionsAsked()) });
        return;
      case "restore":
        await revise({ ...o, change: (list) => restored(list, versionsAsked()) });
        return;
      case "takedown":
        // A new list first, so a build made before the takedown publishes nothing.
        await revise({ ...o, change: (list) => list });
        return takeDown(o, takenDown);
      case "renew":
      case "newest":
      case "everything": {
        if (isHeld(process.env["TOOLS_HOLD"], Date.now()))
          return console.error(`held until ${process.env["TOOLS_HOLD"]}: nothing published`);
        if (what === "renew") {
          await revise({ ...o, change: (list) => list });
          return;
        }
        const [[tool, version]] = Object.entries(buildsAsked()) as [[string, string]];
        const done = await publish({
          ...o,
          folder: path.resolve(folder),
          sha256: need("LIST_SHA256"),
          base: Number(need("BASE")),
          ...(what === "newest" ? { only: { tool, version } } : {}),
          moveHosts: movedTo(what).length > 0,
        });
        if (done._tag === "overtaken")
          console.error(`list ${done.by} was published meanwhile: the next look starts again`);
        return;
      }
      default:
        throw new Error(`WHAT is ${what}`);
    }
  },
};

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      folder: { type: "string" },
      out: { type: "string" },
      verdicts: { type: "string" },
      release: { type: "string" },
      releases: { type: "string" },
    },
  });
  const command = commands[positionals[0] ?? ""];
  if (command === undefined) {
    console.error(
      `usage: update.ts ${Object.keys(commands).join("|")}; its header says what each does`,
    );
    process.exit(2);
  }
  await command(values as Record<string, string>).catch((e: unknown) => {
    console.error(`update.ts ${positionals[0]}: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
