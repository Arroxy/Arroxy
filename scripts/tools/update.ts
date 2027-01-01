// Keeps the published tools list on yt-dlp's and gallery-dl's newest stables
// (`UPDATED`) with no person in between: the steps of
// `.github/workflows/tools.yml`, one command for each, in the order it runs
// them.  Only `sign` sees a key.
//
//   look     what there is to do: runs to start, or this run's own change, or a
//            list to renew because it expires soon or a host serves another one
//   build    the builds, and the list to publish if every release passes, on
//            the list served now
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
// A run changes one thing, so that one that fails holds back no other, and a
// release's failing test says what it can't run.  Such runs go one after another
// (the workflow's group `tools-one`), and each reads the served list only as its
// turn comes, so the list that goes out is the very one its tests ran on.
//
// What a run is asked for is `WHAT`.  Two only start others: `newest`, one for
// each of `UPDATED` upstream has a newer stable of, and `everything`, one for
// each tool as the pins have it and one for the settings.  Three make one
// change, a `Change`: `tool` (`TOOL`, one of the pins', or several, with commas
// between, for takedowns lifted together), `settings` (main's
// refused sites, order of downloaders and consent places) and `move` (`HOSTS`).
// The rest build nothing: `withdraw`, `block`, `restore`, `takedown`, and
// `renew`, which `look` turns `newest` into; or `served` (what is out is tested,
// and nothing changes).
//
// `ASKED` says for whom: `hour`, by the hourly look, may only bring a newer
// version; `hand` also builds a listed version again, and publishes only from
// main's newest commit, so that a run started again, or one that waited long,
// brings nothing old back.

import { execFileSync, spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  decodeList,
  droppedPlaces,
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
import { LIST, servedHost, serves, SIG } from "./hosts.ts";
import {
  blocked,
  type Change,
  filesOf,
  LIFE_MS,
  onHosts,
  publish,
  restored,
  revise,
  takeDown,
  toolHosts,
  withdrawn,
} from "./publish.ts";
import { type Carried, fetchCarried, KEY, readShipped } from "./shipped.ts";
import { mainSettings, type Settings } from "./settings.ts";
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
/** A list with less left than this is renewed though a run is at work on it. */
const URGENT_MS = 5 * DAY_MS;

const here = (name: string) => path.join(import.meta.dirname, name);
const json = <T>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");
type Pins = { readonly [tool: string]: UpstreamPin };
/** The version to build of the tool a run updates; none for another change. */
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

/**
 * Whether `version` is newer than every one of `tool` `list` names.  Only
 * versions of `UPDATED`'s tools can be told older from newer: another tool's is
 * new when the list doesn't name it, since main pins what it means.
 */
export const isNew = (list: Manifest, tool: string, version: string): boolean =>
  everyVersion(list.tools[tool] ?? { versions: [] }).every((v) =>
    UPDATED[tool] === undefined ? v.version !== version : compareVersions(version, v.version) > 0,
  );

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
  // Still newer than what every core falls back to: the one that led is, and
  // one that came after a version for every core isn't.
  const isOver = (g: Gated) =>
    UPDATED[tool] === undefined ? g.after === undefined : compareVersions(g.version, under) > 0;
  const [versions, gated] = isNew(before, tool, next.version)
    ? [
        is.versions,
        (was.gated ?? [])
          .filter(isOver)
          .slice(0, 1)
          .map((g) => ({ ...g, after: next.version })),
      ]
    : [inPlace(was.versions), inPlace(was.gated ?? [])];
  return { versions, ...(gated.length === 0 ? {} : { gated }) };
};

/**
 * The list to test, and to publish if every release passes: `before` with
 * `tool` as `built`, which `build.ts` made on it, has it; anything else main has
 * changed since waits for a run of its own.  Every version `before` gates stays
 * gated.  A version `before` already lists takes its new builds in its place,
 * for the same cores; a changed build of a gated one leads for the cores that
 * one is for; any other new one leads for all, the gated one before it stays
 * listed to fall back to while it is newer than what every core falls back to.
 */
export const proposed = (before: Manifest, built: Manifest, tool: string): Manifest => {
  const { gated: _, ...is } = built.tools[tool]!;
  const next = before.tools[tool] === undefined ? is : { ...is, ...updated(tool, before, is) };
  return {
    ...before,
    sequence: built.sequence,
    expires: built.expires,
    tools: { ...before.tools, [tool]: next },
  };
};

/**
 * `list` without the versions of `tool` that `gone` names, whose files no host
 * has any more; without the tool, when it leaves none that every core may run,
 * or none at all of one only newer cores have.
 */
export const without = (list: Manifest, tool: string, gone: ReadonlyArray<string>): Manifest => {
  const { [tool]: was, ...others } = list.tools;
  if (was === undefined || gone.length === 0) return list;
  const { gated = [], ...rest } = was;
  const versions = was.versions.filter((v) => !gone.includes(v.version));
  const left = gated
    .filter((g) => !gone.includes(g.version))
    .map(({ after, ...g }) => (after === undefined || gone.includes(after) ? g : { ...g, after }));
  if (versions.length === 0 && (was.versions.length > 0 || left.length === 0))
    return { ...list, tools: others };
  return {
    ...list,
    tools: {
      ...others,
      [tool]: { ...rest, versions, ...(left.length === 0 ? {} : { gated: left }) },
    },
  };
};

/** `before` with main's settings; throws when they leave out a place it asks in. */
export const withSettings = (before: Manifest, main: Settings): Manifest => {
  const left = droppedPlaces(before.consentRegions, main.consentRegions);
  if (left.length > 0)
    throw new Error(`the served list asks in ${left.join(", ")}, which main's settings leave out`);
  return { ...before, ...main };
};

// `after` as the list that follows `before` at `nowMs`.
const following = (before: Manifest, after: Manifest, nowMs: number): Manifest => ({
  ...after,
  sequence: Math.max(Math.floor(nowMs / 1000), before.sequence + 1),
  expires: new Date(nowMs + LIFE_MS).toISOString(),
});

/** What a release's tests said of the new version, on every system: absent for no verdict. */
export type Verdicts = ReadonlyMap<string, boolean>;

/**
 * `next`, a list `proposed` made on `before`, as the tests of each release
 * allow it, `verdicts` by release: as it is when all pass.  A tool's new version
 * that fails with an older release, when it is all that `next` changes, is gated to the first release on which it and every later one passes,
 * and `versions` stays as `before` has it: empty for a tool `before` doesn't name,
 * as an older release shows each tool it is given and never sets up one it
 * doesn't know.  Answers undefined when no one may be given `next`:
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
  if (tool === undefined || others.length > 0) return undefined;
  const is = next.tools[tool];
  if (is === undefined) return undefined;
  const was = before.tools[tool] ?? { ...is, versions: [] };
  const { versions, gated: held = [] } = is;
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

// The names of `files` that none of `hosts` serves; throws when one doesn't
// answer, which says nothing.
const lacking = async (
  hosts: ReadonlyArray<string>,
  files: ReturnType<typeof filesOf>,
): Promise<ReadonlySet<string>> => {
  const missing = await Promise.all(
    [...files].map(async ([name, f]) => {
      const held = await Promise.all(hosts.map((h) => serves(h, name, f.size)));
      return held.includes(true) ? [] : [name];
    }),
  );
  return new Set(missing.flat());
};
const filesOfTool = (list: Manifest, tool: string) =>
  new Map([...filesOf(list)].filter(([, f]) => f.tool === tool));
const filesIn = (v: Version) =>
  [...Object.values(v.platforms), ...(v.source === undefined ? [] : [v.source])].map((f) =>
    path.posix.basename(new URL(f.url).pathname),
  );

/**
 * Builds the list to test (`proposed`), with each tool of `builds` at its
 * version, and the builds no host serves yet, into `out`, over `carried`, the
 * list served now.  An older version of such a tool whose files no host has any
 * more, as after a takedown is lifted, goes from the list.
 */
const build = async (o: {
  readonly builds: Builds;
  readonly carried: Carried;
  readonly publicKey: string;
  readonly out: string;
}): Promise<Manifest> => {
  const { builds } = o;
  const { list } = o.carried;
  const tools = Object.keys(builds);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tools-update-"));
  const pins = json<Pins>(here("pins.json"));
  const sources = json<Sources>(here("sources.json"));
  const files = new Map([...filesOf(list)].filter(([, f]) => tools.includes(f.tool)));
  const missing = await lacking(list.hosts, files);
  const gone = Object.fromEntries(
    Object.entries(builds).map(([tool, version]) => [
      tool,
      everyVersion(list.tools[tool] ?? { versions: [] })
        .filter((v) => v.version !== version && filesIn(v).some((name) => missing.has(name)))
        .map((v) => v.version),
    ]),
  );
  const pulled = Object.entries(gone).flatMap(([tool, all]) => all.map((v) => `${tool}@${v}`));
  const releases = await Promise.all(
    Object.entries(builds).map(async ([tool, version]) => {
      const [pin, source] = [pins[tool]!, sources[tool]];
      const release =
        version === pin.version
          ? { pin, source }
          : await UPDATED[tool]!.releaseOf(version, pin, source!);
      return [tool, release] as const;
    }),
  );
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
  for (const [name, f] of files) {
    if (missing.has(name)) continue;
    const bytes = await download(list, name, f.sha256);
    if (bytes === undefined) console.error(`no host serves ${name} intact`);
    else fs.writeFileSync(path.join(previous, name), bytes);
  }
  const others = Object.keys(list.tools).filter((t) => !tools.includes(t));
  await new Promise<void>((resolve, reject) =>
    spawn(
      process.execPath,
      [
        here("build.ts"),
        "--unsigned",
        "--public-key",
        at("key.pub", o.publicKey),
        "--pins",
        at("pins.json", Object.fromEntries(releases.map(([tool, r]) => [tool, r.pin]))),
        "--sources",
        at(
          "sources.json",
          Object.fromEntries(
            releases.flatMap(([tool, r]) => (r.source === undefined ? [] : [[tool, r.source]])),
          ),
        ),
        "--out",
        o.out,
        "--base-url",
        list.hosts[0]!,
        "--hosts",
        list.hosts.join(),
        "--previous",
        previous,
        ...(others.length === 0 ? [] : ["--as-listed", others.join()]),
        ...(pulled.length === 0 ? [] : ["--pull", pulled.join()]),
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
  // Those a host serves already need no carrying from job to job.
  for (const name of fs.readdirSync(previous))
    if (name !== LIST) fs.rmSync(path.join(o.out, name), { force: true });
  fs.rmSync(work, { recursive: true, force: true });
  const built = listIn(o.out);
  return tools.reduce((l, tool) => proposed(without(l, tool, gone[tool]!), built, tool), list);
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
 * `list`, as some release is given it, for that release's tests: each tool
 * `pins` names that it isn't given stands among the versions taken back, by
 * which the tests go without the tool (`goesWithout`, packages/dev), as the
 * release does.  Otherwise a tool taken back, or held for a later release,
 * would fail every other tool's new version.
 */
export const told = (
  list: Manifest,
  pins: { readonly [tool: string]: { readonly version: string } },
): Manifest => {
  const lacks = Object.entries(pins).flatMap(([tool, { version }]) =>
    list.tools[tool] === undefined ? [`${tool}@${version}`] : [],
  );
  // An older withdrawal of one it is given would excuse a missing build.
  const was = (list.withdrawn ?? []).filter((w) => list.tools[w.split("@")[0]!] === undefined);
  return { ...list, withdrawn: [...new Set([...was, ...lacks])] };
};

/**
 * Those of `builds` that `list` gives none of `releases` first, which is what
 * their tests run (`cache`): passing says nothing of such a build.
 */
export const untested = (
  list: Manifest,
  releases: ReadonlyArray<string>,
  builds: Builds,
): ReadonlyArray<string> =>
  Object.entries(builds).flatMap(([tool, version]) =>
    releases.some((r) => forCore(list, r).tools[tool]?.versions[0]?.version === version)
      ? []
      : [`${tool} ${version}`],
  );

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
  const list = told(forCore(builtList(folder), release), json<Pins>(here("pins.json")));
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
    const gets = tools[tool]?.versions[0];
    if (gets?.version !== built) {
      console.error(
        `Arroxy ${release} gets ${tool} ${gets?.version ?? "not at all"}, not the ${built} built`,
      );
      continue;
    }
    const { version, platforms } = gets;
    const says = UPDATED[tool]?.says;
    const b = platforms[platform];
    if (says === undefined || b === undefined) continue;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tool-version-"));
    await unpackTarBr(path.join(out, path.posix.basename(b.url)), dir);
    const [file, ...args] = says;
    const said = execFileSync(path.join(dir, b.files[file]!), args, { encoding: "utf8" }).trim();
    fs.rmSync(dir, { recursive: true, force: true });
    if (said !== upstreamOf(version))
      throw new Error(`the build listed as ${tool} ${version} says it is ${said}`);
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
 * every platform, that it found one of in `before`, gated versions aside: no
 * published Arroxy may stumble over a list made after it.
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

const api = async (at: string, post?: unknown) => {
  const token = process.env["GITHUB_TOKEN"];
  const res = await fetch(`https://api.github.com/repos/${need("GITHUB_REPOSITORY")}${at}`, {
    headers: {
      accept: "application/vnd.github+json",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(60_000),
    ...(post === undefined ? {} : { method: "POST", body: JSON.stringify(post) }),
  });
  if (!res.ok) throw new Error(`GitHub ${at}: HTTP ${res.status}`);
  return res.status === 204 ? undefined : ((await res.json()) as unknown);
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

// The titles of this workflow's runs that wait or work, but this one: the
// workflow's `run-name`, `tools: <what> <tool>`.
const goingRuns = async (): Promise<ReadonlyArray<string>> => {
  const { workflow_runs } = (await api("/actions/workflows/tools.yml/runs?per_page=50")) as {
    readonly workflow_runs: ReadonlyArray<{
      readonly id: number;
      readonly status: string;
      readonly display_title: string;
    }>;
  };
  return workflow_runs
    .filter((r) => r.status !== "completed" && r.id !== Number(need("GITHUB_RUN_ID")))
    .map((r) => r.display_title.trim());
};
/** The title `tools.yml` gives a run that makes one change. */
const titleOf = (what: string, tool = "") => `tools: ${what} ${tool}`.trim();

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
// What a run that changes one thing is asked to change, but a tool's version.
const changeAsked = (): "tool" | "settings" | "move" => {
  const what = need("WHAT");
  if (what !== "tool" && what !== "settings" && what !== "move")
    throw new Error(`${what} makes no change of its own`);
  return what;
};
const byHand = (): boolean => {
  const asked = need("ASKED");
  if (asked !== "hour" && asked !== "hand") throw new Error(`ASKED is ${asked}`);
  return asked === "hand";
};
// What `look` found to build, for the jobs after it.
const buildsAsked = (): Builds => {
  const builds = JSON.parse(need("BUILDS")) as Builds;
  const count = Object.keys(builds).length;
  if (changeAsked() === "tool" ? count === 0 || (count > 1 && !byHand()) : count > 0)
    throw new Error(`BUILDS isn't what ${need("WHAT")} builds: ${need("BUILDS")}`);
  return builds;
};
const toolAsked = (): readonly [tool: string, version: string] => {
  const [one] = Object.entries(buildsAsked());
  if (one === undefined) throw new Error("BUILDS names no tool");
  return one;
};
const named = (builds: Builds) =>
  Object.entries(builds)
    .map(([tool, version]) => `${tool} ${version}`)
    .join(" and ");
const versionsAsked = () => need("VERSIONS").split(",");
// Read strictly: a file that doesn't parse as the tools' names would otherwise
// turn every takedown off.
const takenDownIn = (text: string): ReadonlyArray<string> => {
  const { tools } = JSON.parse(text) as { readonly tools?: unknown };
  if (!Array.isArray(tools) || !tools.every((t) => typeof t === "string"))
    throw new Error('taken-down.json must be {"tools": [<tool>, …]}');
  return tools as ReadonlyArray<string>;
};
// The tools main says are taken down now, not at this run's commit, which may
// be hours old.  What takes back goes on by its own commit's when GitHub
// doesn't answer: nothing may stop it.
const takenDownTools = async (urgent = false): Promise<ReadonlyArray<string>> => {
  try {
    const { content } = (await api("/contents/scripts/tools/taken-down.json?ref=main")) as {
      readonly content: string;
    };
    return takenDownIn(Buffer.from(content, "base64").toString("utf8"));
  } catch (e) {
    if (!urgent) throw e;
    console.error(`taken-down.json as this run has it: ${e instanceof Error ? e.message : e}`);
    return takenDownIn(fs.readFileSync(here("taken-down.json"), "utf8"));
  }
};
// Why nothing may be published now, if so.
const heldNow = (nowMs: number) => {
  const hold = process.env["TOOLS_HOLD"];
  return isHeld(hold, nowMs) ? `publishing is held until ${hold}` : undefined;
};
/**
 * Throws in a run asked for by hand unless it runs main's newest commit: an
 * older one, as of a run started again, would bring back the builds or the
 * settings main had then.
 */
const onMainsTip = async () => {
  if (!byHand()) return;
  const { sha } = (await api("/commits/main")) as { readonly sha: string };
  if (sha !== need("GITHUB_SHA"))
    throw new Error(`main is at ${sha} by now, not at ${need("GITHUB_SHA")}: start a new run`);
};
// The version a run of `tool` builds.
const versionOf = async (list: Manifest, tool: string, pins: Pins): Promise<string> => {
  const pinned = pins[tool]?.version;
  if (pinned === undefined) throw new Error(`pins.json pins no ${tool}`);
  const updates = UPDATED[tool];
  if (updates !== undefined && list.tools[tool] !== undefined)
    return target(list, tool, await updates.newestStable(), pinned);
  if (list.withdrawn?.includes(`${tool}@${pinned}`) === true)
    throw new Error(`${tool} ${pinned}, which pins.json pins, was withdrawn`);
  return pinned;
};

// What a run says when another list came between its build and its end.  The next
// look starts an hourly one again; one asked for by hand ends red.
const overtaken = (by: number) => {
  const why = `list ${by} was published meanwhile: nothing published`;
  if (byHand()) throw new Error(`${why}, start it again`);
  console.error(`${why}, the next look starts again`);
};

const commands: Readonly<Record<string, (args: Record<string, string>) => Promise<void>>> = {
  look: async () => {
    const what = need("WHAT");
    const change = what === "tool" || what === "settings" || what === "move";
    if (!change && what !== "newest" && what !== "everything") return output({ what, go: "false" });
    const nowMs = Date.now();
    const { list, bytes, sig } = await fetchCarried(readShipped());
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
    // The releases' tests need every tool, so while one is down nothing is built.
    const down = await takenDownTools();
    const held = heldNow(nowMs);
    const pins = json<Pins>(here("pins.json"));

    if (change) {
      await onMainsTip();
      if (down.length > 0) throw new Error(`${down.join(", ")} is taken down: lift that first`);
      if (held !== undefined && byHand()) throw new Error(held);
      if (held !== undefined) return stop(held);
      const builds: Record<string, string> = {};
      if (what === "tool")
        for (const tool of need("TOOL").split(","))
          builds[tool] = await versionOf(list, tool, pins);
      // Two at once only when neither can be tested without the other.
      if (Object.keys(builds).length > 1)
        for (const tool of Object.keys(builds))
          if ((await lacking(list.hosts, filesOfTool(list, tool))).size === 0)
            throw new Error(`the hosts have every file of ${tool}: give it a run of its own`);
      if (!byHand() && Object.entries(builds).some(([tool, v]) => !isNew(list, tool, v)))
        return stop(`${named(builds)} is listed`);
      console.error(what === "tool" ? `to build: ${named(builds)}` : `to change: ${what}`);
      return output({
        what,
        go: "true",
        builds: JSON.stringify(builds),
        releases: JSON.stringify(
          releases.map((r) => ({ release: r, ref: r === candidate ? "" : `refs/tags/v${r}` })),
        ),
      });
    }

    const start = async (of: "tool" | "settings", tool = "") => {
      console.error(`starting ${titleOf(of, tool)}`);
      await api("/actions/workflows/tools.yml/dispatches", {
        ref: "main",
        inputs: { what: of, tool, candidate, asked: what === "everything" ? "hand" : "hour" },
      });
    };
    if (what === "everything") {
      if (down.length > 0) throw new Error(`${down.join(", ")} is taken down: lift that first`);
      if (held !== undefined && byHand()) throw new Error(held);
      if (held !== undefined) return stop(held);
      const sources = json<Sources>(here("sources.json"));
      const parts = (tool: string) => sources[tool]?.items.length ?? 0;
      if (!isDeepStrictEqual(withSettings(list, mainSettings()), list)) await start("settings");
      // The quickest to build first.  Nothing rests on the order.
      for (const tool of Object.keys(pins).toSorted((a, b) => parts(a) - parts(b)))
        await start("tool", tool);
      return output({ what, go: "false" });
    }

    const refused = async (tool: string, version: string) => {
      const { artifacts } = (await api(
        `/actions/artifacts?name=${refusalOf(tool, version, newest)}`,
      )) as { readonly artifacts: ReadonlyArray<{ readonly expired: boolean }> };
      return artifacts.some((a) => !a.expired);
    };
    // One upstream that doesn't answer keeps no other tool, nor the list's
    // renewal, waiting; with nothing else to do, the look fails for it.
    const unread: Array<unknown> = [];
    const going = await goingRuns();
    const not: Array<string> = [];
    let started = 0;
    for (const tool of Object.keys(UPDATED)) {
      let version: string;
      try {
        version = await versionOf(list, tool, pins);
      } catch (e) {
        console.log(`::warning::${tool}: ${e instanceof Error ? e.message : String(e)}`);
        unread.push(e);
        continue;
      }
      const why = !isNew(list, tool, version)
        ? `${tool} ${version} is listed`
        : down.length > 0
          ? `${down.join(", ")} is taken down, so ${tool} ${version} can't be tested`
          : held !== undefined
            ? `${held}, and ${tool} ${version} waits for that`
            : going.includes(titleOf("tool", tool))
              ? `a run is at ${tool}`
              : (await refused(tool, version))
                ? `${tool} ${version} was refused with Arroxy ${newest} within the last day`
                : undefined;
      if (why !== undefined) not.push(why);
      else {
        await start("tool", tool);
        started++;
      }
    }
    const others: Array<string> = [];
    const same = async (url: string, name: string, as: Uint8Array) =>
      sha256((await servedHost(url).get(name)) ?? new Uint8Array()) === sha256(as);
    for (const url of list.hosts)
      if (!(await same(url, LIST, bytes)) || !(await same(url, SIG, sig))) others.push(url);
    const due = renewal(list, others, nowMs);
    // A renewal voids the build of a run at work, which renews the list itself
    // when it publishes.
    const atWork = started > 0 || going.some((t) => /^tools: (?:tool|settings|move)\b/.test(t));
    if (due !== undefined && held === undefined) {
      if (!atWork || Date.parse(list.expires) - nowMs < URGENT_MS) {
        console.error(due);
        return output({ what: "renew", go: "false" });
      }
      not.push(`${due}, which waits for a run at work`);
    }
    if (started === 0 && unread.length > 0) throw unread[0];
    stop(`${not.join(", ") || "nothing else to do"}, good until ${list.expires}`);
  },
  // Answers no `go` when the list would be as it is, and no file it names had
  // to be made again.
  build: async ({ out: to = "" }) => {
    const change = changeAsked();
    const shipped = readShipped();
    const carried = await fetchCarried(shipped);
    const { list } = carried;
    const out = path.resolve(to);
    fs.mkdirSync(out, { recursive: true });
    let next: Manifest;
    if (change === "tool") {
      const builds = buildsAsked();
      next = await build({ builds, carried, publicKey: shipped.publicKey, out });
    } else if (change === "settings") next = withSettings(list, mainSettings());
    else {
      const hosts = need("HOSTS").split(",");
      next = onHosts(list, hosts);
      // Other hosts hold none of them.
      for (const [name, f] of filesOf(list)) {
        const bytes = await download(list, name, f.sha256);
        if (bytes === undefined) throw new Error(`no host serves ${name} intact`);
        fs.writeFileSync(path.join(out, name), bytes);
      }
    }
    const as = (l: Manifest) => ({ ...l, sequence: 0, expires: "" });
    const files = filesOf(next);
    if (
      isDeepStrictEqual(as(next), as(list)) &&
      !fs.readdirSync(out).some((name) => files.has(name))
    ) {
      console.error("the list has it all already: nothing to publish");
      return output({ go: "false" });
    }
    const made = encodeList(following(list, next, Date.now()));
    fs.writeFileSync(path.join(out, LIST), made);
    output({ go: "true", base: String(list.sequence), sha256: sha256(made) });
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
    // The hour's runs build a tool's new version, for Windows too.
    if (builds === 0 && !byHand())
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
      overtaken(list.sequence);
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
    const names = asked.map((a) => a.release);
    const unseen = untested(builtList(folder), names, builds);
    if (unseen.length > 0)
      throw new Error(
        `no release tested is given ${unseen.join(" and ")}: name the one it is for as the candidate`,
      );
    const allowed = flagged ? undefined : placed(list, builtList(folder), verdicts);
    // What an older release would keep may be gone, as after a takedown.
    const gone = await lacking(
      list.hosts,
      new Map(
        Object.keys(allowed === undefined ? {} : builds)
          .flatMap((tool) => [...filesOfTool(allowed!, tool)])
          .filter(([name]) => !fs.existsSync(path.join(folder, name))),
      ),
    );
    const next = gone.size > 0 ? undefined : allowed;
    if (next === undefined) {
      const why = flagged
        ? "Defender flags a Windows file of the new build"
        : gone.size > 0
          ? `an older release's tests fail with ${named(builds)}, and no host has what it would keep, ${[...gone].join(", ")}`
          : `the newest release's tests, or an older one's of a change that can't be held back from it, fail with ${named(builds) || need("WHAT")}`;
      if (byHand()) throw new Error(`${why}: not published`);
      console.error(`${why}: not published`);
      const [tool, version] = toolAsked();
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
    for (const release of names) {
      const [had, has] = [list, next].map((l) => forCore(l, release).tools);
      for (const tool of Object.keys(had!))
        if (has![tool] === undefined)
          console.log(`::warning::Arroxy ${release} goes on without ${tool}, which it had`);
    }
    const after = encodeList(next);
    for (const { release } of asked) await readBy(path.join(releases, release), bytes, after);
    fs.writeFileSync(path.join(folder, LIST), after);
    output({ go: "true", sha256: sha256(after) });
  },
  sign: async ({ folder = "" }) => {
    const what = need("WHAT");
    const takenDown = await takenDownTools(!["tool", "settings", "move"].includes(what));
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
        await revise({
          ...o,
          urgent: true,
          lost: true,
          change: (list) => withdrawn(list, versionsAsked()),
        });
        return;
      case "block":
        await revise({
          ...o,
          urgent: true,
          lost: true,
          change: (list) => blocked(list, versionsAsked()),
        });
        return;
      case "restore":
        await revise({ ...o, change: (list) => restored(list, versionsAsked()) });
        return;
      case "takedown":
        // A new list first, so a build made before the takedown publishes nothing.
        await revise({ ...o, lost: true, change: (list) => list });
        return takeDown(o, takenDown);
      case "renew":
      case "tool":
      case "settings":
      case "move": {
        const held = heldNow(Date.now());
        if (held !== undefined && what !== "renew" && byHand()) throw new Error(held);
        if (held !== undefined) return console.error(held);
        if (what === "renew") {
          await revise({ ...o, change: (list) => list });
          return;
        }
        await onMainsTip();
        const change = ((): Change => {
          if (what !== "tool") return { _tag: what };
          return { _tag: "tool", builds: buildsAsked(), again: byHand() };
        })();
        const done = await publish({
          ...o,
          folder: path.resolve(folder),
          sha256: need("LIST_SHA256"),
          base: Number(need("BASE")),
          change,
        });
        if (done._tag === "overtaken") overtaken(done.by);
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
