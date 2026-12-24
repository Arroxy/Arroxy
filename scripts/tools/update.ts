// Keeps the published tools list on yt-dlp's newest stable with no person in
// between: the steps of `.github/workflows/tools.yml`, one command for each, in
// the order it runs them.  Only `sign` sees a key.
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
// The list served now is the one record of what is published.  The version
// `pins.json` pins is what the repository's own tests run on; every publish
// takes the newest of that one, the served one and upstream's, never one
// withdrawn, so an old pin takes no one back (`target`).
//
// What a run is asked for is `WHAT`: `newest` (yt-dlp alone, everything else as
// the served list has it), `everything` (each tool as the pins have it, with
// main's order of downloaders, refused sites and consent places), `withdraw`,
// `block`, `restore` or `takedown`; `look` turns `newest` into `renew` when the
// list is all there is to publish.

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
import { compareVersions, newestOf } from "./versions.ts";
import { newestStable, releaseOf, type YtdlpPin } from "./ytdlp.ts";

const YTDLP = "yt-dlp";
const DAY_MS = 86_400_000;
/** A list with less left than this is published again as it is: half its term. */
export const RENEW_MS = 15 * DAY_MS;
/** The longest a hold may last, so one forgotten can't stop updates for good. */
export const HOLD_MS = 2 * DAY_MS;

const here = (name: string) => path.join(import.meta.dirname, name);
const json = <T>(file: string) => JSON.parse(fs.readFileSync(file, "utf8")) as T;
const sha256 = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");
type Pins = { readonly [tool: string]: YtdlpPin };

/** The yt-dlp a list published now should lead with: the newest known, but never one withdrawn. */
export const target = (list: Manifest, upstream: string, pinned: string): string => {
  const known = [upstream, pinned, ...everyVersion(list.tools[YTDLP]!).map((v) => v.version)];
  const newest = newestOf(known.filter((v) => list.withdrawn?.includes(`${YTDLP}@${v}`) !== true));
  if (newest === undefined) throw new Error("every known yt-dlp was withdrawn");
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

/** Whether `version` is newer than every yt-dlp `list` names. */
export const isNew = (list: Manifest, version: string): boolean =>
  everyVersion(list.tools[YTDLP]!).every((v) => compareVersions(version, v.version) > 0);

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

/**
 * The list to test, and to publish if every release passes: `built`, which
 * `build.ts` made on `before`, with every version `before` gates still gated.
 * With `alone`, only yt-dlp's new version is taken from `built`: anything else
 * main has changed since waits for a run asked for it.  A yt-dlp `before`
 * already lists takes its new builds in its place, for the same cores; a new one
 * leads for all, the gated one before it stays listed to fall back to while it
 * is newer than what every core falls back to.
 */
export const proposed = (before: Manifest, built: Manifest, alone: boolean): Manifest => {
  const [is, was] = [built.tools[YTDLP]!, before.tools[YTDLP]!];
  const next = is.versions[0]!;
  const inPlace = <V extends Version>(all: ReadonlyArray<V>) =>
    all.map((v) => (v.version === next.version ? { ...v, ...next } : v));
  const under = is.versions[1]?.version ?? "0";
  const [versions, gated] = isNew(before, next.version)
    ? [
        is.versions,
        (was.gated ?? [])
          .filter((g) => compareVersions(g.version, under) > 0)
          .slice(0, 1)
          .map((g) => ({ ...g, after: next.version })),
      ]
    : [inPlace(was.versions), inPlace(was.gated ?? [])];
  const { gated: _, ...rest } = alone ? was : is;
  const tool: Tool = { ...rest, versions, ...(gated.length === 0 ? {} : { gated }) };
  return alone
    ? {
        ...before,
        sequence: built.sequence,
        expires: built.expires,
        tools: { ...before.tools, [YTDLP]: tool },
      }
    : { ...built, tools: { ...built.tools, [YTDLP]: tool } };
};

/** What a release's tests said of the new version, on every system: absent for no verdict. */
export type Verdicts = ReadonlyMap<string, boolean>;

/**
 * `next`, a list `proposed` made on `before`, as the tests of each release
 * allow it, `verdicts` by release: as it is when all pass.  A new yt-dlp that
 * fails with an older release, when it is all that `next` changes, is gated to
 * the first release on which it and every later one passes, and `versions`
 * stays as `before` has it.  Answers undefined when no one may be given `next`:
 * the newest release fails, or an older one does and something other than
 * yt-dlp's new version may be why.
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
  const was = before.tools[YTDLP]!;
  const version = next.tools[YTDLP]!.versions[0]!;
  const rest = (l: Manifest) => ({
    ...l,
    sequence: 0,
    expires: "",
    tools: { ...l.tools, [YTDLP]: 0 },
  });
  if (
    from === undefined ||
    !isNew(before, version.version) ||
    !isDeepStrictEqual(rest(before), rest(next))
  )
    return undefined;
  const gated = [{ ...version, if: { core: from } }, ...(was.gated ?? []).slice(0, 1)];
  return { ...next, tools: { ...next.tools, [YTDLP]: { ...was, gated } } };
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
 * `version` is the yt-dlp to build.
 */
const build = async (o: {
  readonly what: "newest" | "everything";
  readonly version: string;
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
  const asListed = alone ? Object.keys(list.tools).filter((t) => t !== YTDLP) : [];
  const { pin, source } =
    o.version === pins[YTDLP]!.version || asListed.includes(YTDLP)
      ? { pin: pins[YTDLP]!, source: sources[YTDLP]! }
      : await releaseOf(o.version, pins[YTDLP]!, sources[YTDLP]!);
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
        at("pins.json", { ...(alone ? {} : pins), [YTDLP]: pin }),
        "--sources",
        at("sources.json", { ...(alone ? {} : sources), [YTDLP]: source }),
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
  const bytes = encodeList(proposed(list, listIn(o.out), alone));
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
 * fixture site serves them and signed with a key made here; and checks that
 * yt-dlp's build is the version it is listed as, which upstream's signature
 * doesn't say.
 */
const cache = async (folder: string, out: string, release: string, platform: Platform) => {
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

  const { version, platforms } = tools[YTDLP]!.versions[0]!;
  const b = platforms[platform]!;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-dlp-version-"));
  await unpackTarBr(path.join(out, path.posix.basename(b.url)), dir);
  const says = execFileSync(path.join(dir, b.files[YTDLP]!), ["--ignore-config", "--version"], {
    encoding: "utf8",
  }).trim();
  fs.rmSync(dir, { recursive: true, force: true });
  if (says !== version) throw new Error(`the build listed as yt-dlp ${version} says it is ${says}`);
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
 * The releases a new yt-dlp is tested with, oldest first, of `published`: the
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
const refusalOf = (version: string, release: string) => `refused-${version}-on-${release}`;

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
    const version = target(
      list,
      await newestStable(),
      json<Pins>(here("pins.json"))[YTDLP]!.version,
    );
    const stop = (why: string) => {
      console.error(why);
      output({ what, go: "false" });
    };
    // A candidate, main's own code under the version it will be released as,
    // tells whether a yt-dlp waits for that release.
    const candidate = process.env["CANDIDATE"] ?? "";
    if (candidate !== "" && !/^\d+\.\d+\.\d+$/.test(candidate))
      throw new Error(`a candidate is a version, x.y.z: ${candidate}`);
    const releases = [
      ...testedReleases(await publishedReleases()),
      ...(candidate === "" ? [] : [candidate]),
    ];
    const newest = releases.at(-1);
    if (newest === undefined) throw new Error("no release is published to test with");
    const refused = async () => {
      if (process.env["GITHUB_EVENT_NAME"] !== "schedule") return false;
      const { artifacts } = (await api(
        `/actions/artifacts?name=${refusalOf(version, newest)}`,
      )) as { readonly artifacts: ReadonlyArray<{ readonly expired: boolean }> };
      return artifacts.some((a) => !a.expired);
    };
    // The releases' tests need every tool, so while one is down nothing is built.
    const down = takenDownTools();
    if (what === "everything" && down.length > 0)
      throw new Error(`${down.join(", ")} is taken down: lift that first`);
    // Why not to build a newer version, which leaves the list to be renewed.
    const not = !isNew(list, version)
      ? `yt-dlp ${version} is listed`
      : down.length > 0
        ? `${down.join(", ")} is taken down, so yt-dlp ${version} can't be tested`
        : (await refused())
          ? `yt-dlp ${version} was refused with Arroxy ${newest} within the last day`
          : undefined;
    const builds = what === "everything" || not === undefined;
    const why = builds ? `to build: yt-dlp ${version}` : renewal(list, others, nowMs);
    if (why === undefined) return stop(`nothing to do: ${not}, good until ${list.expires}`);
    if (isHeld(process.env["TOOLS_HOLD"], nowMs))
      return stop(`${why}, but publishing is held until ${process.env["TOOLS_HOLD"]}`);
    const going = await goingRun(nowMs);
    if (going !== undefined) return stop(`${why}, and run ${going} is at it`);
    console.error(why);
    if (!builds) return output({ what: "renew", go: "false" });
    output({
      what,
      go: "true",
      version,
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
      version: need("VERSION"),
      carried,
      publicKey: shipped.publicKey,
      out: path.resolve(out ?? ""),
      pull: process.env["VERSIONS"] ?? "",
      hosts: movedTo(what),
    });
    output({ base: String(carried.list.sequence), sha256: made });
  },
  cache: async ({ folder, out, release }) =>
    cache(
      path.resolve(folder ?? ""),
      path.resolve(out ?? ""),
      release ?? "",
      `${process.platform}-${process.arch}` as Platform,
    ),
  unpack: async ({ folder = "", out = "" }) => {
    const builds = await unpackWindows(builtList(folder), folder, path.resolve(out));
    // Such a run builds a new yt-dlp, for Windows too.
    if (builds === 0 && need("WHAT") === "newest")
      throw new Error("the build holds no Windows file of the new yt-dlp to scan");
    output({ builds: String(builds) });
  },
  // `verdicts` holds a file for each release and system, `<release>_<system>`,
  // saying `success` or `failure`, and `defender`, saying `clean` or `flagged`;
  // `releases` a checkout of each, by version.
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
      return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
    };
    const flagged = flaggedIn(verdictOf("defender"));
    const verdicts = new Map<string, boolean>();
    for (const { release } of asked)
      for (const system of systems) {
        const verdict = verdictOf(`${release}_${system}`);
        if (verdict !== "success" && verdict !== "failure")
          throw new Error(
            `no verdict from Arroxy ${release}'s tests on ${system}: this says nothing of yt-dlp, and the next look tries again`,
          );
        console.error(`Arroxy ${release} on ${system}: ${verdict}`);
        verdicts.set(release, (verdicts.get(release) ?? true) && verdict === "success");
      }
    const next = flagged ? undefined : placed(list, builtList(folder), verdicts);
    if (next === undefined) {
      const everything = need("WHAT") === "everything";
      const why = flagged
        ? "Defender flags a Windows file of a new build"
        : everything
          ? "a release fails with a list that changes more than yt-dlp"
          : `yt-dlp ${need("VERSION")} fails the newest release's tests`;
      if (everything) throw new Error(`${why}: not published`);
      console.error(`${why}: not published`);
      return output({ go: "false", refused: refusalOf(need("VERSION"), asked.at(-1)!.release) });
    }
    const only = next.tools[YTDLP]!.gated?.find((g) => g.version === need("VERSION"))?.if;
    // Shown on the run's page, since the run is green.
    if (only !== undefined)
      console.log(
        `::warning::yt-dlp ${need("VERSION")} goes only to Arroxy with ${JSON.stringify(only)}: an older release's tests failed`,
      );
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
        const done = await publish({
          ...o,
          folder: path.resolve(folder),
          sha256: need("LIST_SHA256"),
          base: Number(need("BASE")),
          ...(what === "newest" ? { only: { tool: YTDLP, version: need("VERSION") } } : {}),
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
